'use strict';
const _reqBrainShopRaceBuffLedger = () => require('./brain/shop-race-buff-ledger');
const _reqDataCurrentVisibleState = () => require('./data/current-visible-state');
const _reqBrainElementalTurnProgress = () => require('./brain/elemental-turn-progress');
const _reqBrainTavernSpellTurnProgress = () => require('./brain/tavern-spell-turn-progress');
const _reqBrainTurnGoldSpend = () => require('./brain/season15/turn-gold-spend');
const _reqBrainPirateTurnPurchases = () => require('./brain/pirate-turn-purchases');
const _reqBrainDemonBaitGrowth = () => require('./brain/demon-bait-growth');
const _reqBrainTribalBattlecry = () => require('./brain/tribal-battlecry');
const _reqBrainPurchaseTrinketResources = () => require('./brain/purchase-trinket-resources');
const _reqBrainTrinketSpecialists = () => require('./brain/trinket-specialists');
const _reqBrainDeityState = () => require('./brain/deity-state');
const _reqDataSeason15Timewarp = () => require('./data/season15-timewarp');

// 在 PowerParser 的实体表之上推导酒馆战棋局面：自己、商店、对手、战斗阵容。

const { EventEmitter } = require('events');
const { PowerParser } = require('./power-parser');
const { globalInfoFor, trinketsOf, questsOf, gameInfo, knownGlobalInfoFields, currentCounter, heroPowerState } = require('./bg-extras');
const { combatAssociation } = require('./brain/combat-quality');
const { observedScriptCounters } = require('./data/observed-counters');
const { projectCardState } = require('./data/live-card-state');
const { contextForState: memoryContextForState, currentReadScope, withReadScope } = require('./data/memory-game-binding');
const { isPurePermanentStatEnchantment } = require('./data/enchantment-filter');
const rowsOf = s => (typeof s?.activeRows === 'function' ? s.activeRows() : [...s.entities.values()]);

const MINION = 'MINION';
const HERO = 'HERO';
const HERO_POWER = 'HERO_POWER';
const ENCHANTMENT = 'ENCHANTMENT';
// Applied PowerTaskList drops this observed latch after the last death
// resolution, before any winning hero attack or combat-copy cleanup.
const COMBAT_BOARD_ACTIVE_TAG = '3534';

const isBob = cardId => /^TB_BaconShopBob/.test(cardId || '');
const num = v => (typeof v === 'number' ? v : 0);

// 37.2 applied PowerTaskList frames expose two different Mission slot layouts.
const MISSION_COUNTDOWNS = new Map([
  ['BG30_103', ['survive-combat', null]],
  ['BG36_763', ['damage-dealt', 'scriptDataNum2']],
  ['BG37_001', ['cards-bought', 'scriptDataNum2']],
  ['BG37_008', ['attacks-received', 'scriptDataNum2']],
  ['BG37_037', ['spells-cast-on-this', 'scriptDataNum2']],
  ['BG37_042', ['friendly-minions-died', 'scriptDataNum3']],
  ['BG37_170', ['mechs-magnetized-to-this', 'scriptDataNum2']],
  ['BG37_180', ['friendly-divine-shields-lost', 'scriptDataNum2']],
  ['BG37_324', ['damage-dealt', 'scriptDataNum2']],
  ['BG37_400', ['fill-warband', null]],
  ['BG37_516', ['cards-added-to-hand', 'scriptDataNum2']],
  ['BG37_863', ['damage-received', 'scriptDataNum2']],
  ['BG37_886', ['friendly-bonus-keywords-gained', 'scriptDataNum2']],
]);

function observedMission(entity, counters) {
  if (currentCounter(entity, 'BACON_MISSION') !== 1) return null;
  const cardId = (entity.cardId || '').replace(/_G$/, '');
  const alternate = currentCounter(entity, 'USE_ALTERNATE_CARD_TEXT');
  const { scriptDataNum1: first, scriptDataNum2: second } = counters;
  const state = pending => alternate === 1 ? 'completed' : alternate === 0 || pending ? 'pending' : 'observed';
  if (cardId === 'BG35_814') return {
    state: state(second === 0), condition: 'reach-attack', threshold: first, currentAttack: entity.live.current.attack,
  };
  if (cardId === 'BG37_314') return {
    state: state(false), condition: 'end-turn-attack', threshold: first, currentAttack: entity.live.current.attack,
  };
  const countdown = MISSION_COUNTDOWNS.get(cardId);
  if (countdown) {
    const [condition, thresholdSlot] = countdown;
    return { state: state(first > 0), condition, remaining: first, threshold: counters[thresholdSlot] ?? null };
  }
  return { state: 'observed' };
}

const choiceIdentity = c => JSON.stringify({ id: c.id, type: c.type, player: c.player,
  playerId: c.playerId, taskList: c.taskList, countMin: c.countMin, countMax: c.countMax,
  source: c.source, sourceEntityId: c.sourceEntityId, sourcePlayerId: c.sourcePlayerId,
  entities: c.entities || c.entityRefs });
const sameChoiceScope = (choice, packet) => !!packet
  && ['id', 'type', 'player', 'playerId', 'taskList', 'source', 'sourceEntityId', 'sourcePlayerId']
    .every(k => (choice[k] ?? null) === (packet[k] ?? null))
  && (packet.gameId == null || packet.gameId === choice.gameId)
  && (packet.turn == null || packet.turn === choice.turn);
const currentChoice = (state, choice) => !!choice
  && choice.gameId === state.gameId && choice.turn === state.turn;

function createLocalChoice(state, packet, playerId, phase) {
  const now = Date.now(), parser = state.parser;
  return {
    id: packet.id, type: packet.type, entityIds: [], choicesComplete: !!packet.complete,
    since: now, gsMark: parser.gsPowerLines, taskList: packet.taskList,
    taskListReachedAt: packet.taskList && parser.currentTaskListId >= packet.taskList ? now : null,
    choicesCompleteAt: packet.complete ? now : null,
    turn: state.turn, phase, gameId: state.gameId, player: packet.player, playerId,
    countMin: packet.countMin, countMax: packet.countMax, countsObserved:packet.countsObserved===true,
  };
}

function fillLocalChoice(choice, packet) {
  Object.assign(choice, {
    entityIds: packet.entities.map(e => e.id),
    cardIds: packet.entities.map(e => e.cardId),
    entityRefs: structuredClone(packet.entities),
    source: packet.source || '',
    sourceEntityId: packet.sourceEntityId ?? null,
    sourcePlayerId: packet.sourcePlayerId ?? null,
    countsObserved:choice.countsObserved||packet.countsObserved===true,
    choicesComplete: !!packet.complete,
    choicesCompleteAt: packet.complete ? choice.choicesCompleteAt ?? Date.now() : null,
  });
}

class BgState extends EventEmitter {
  constructor() {
    super();
    this.parser = new PowerParser();
    this.resetGame();
    this.shopRaceBuffLedger=new (_reqBrainShopRaceBuffLedger().ShopRaceBuffLedger)();
    const p = this.parser;
    p.on('taskList', id => {
      const choice = this.pendingChoice;
      if (choice && choice.taskList && id >= choice.taskList && choice.taskListReachedAt == null) {
        choice.taskListReachedAt = Date.now();
        // Choice announcements can precede the TURN tag for the phase they
        // belong to. Bind the choice to the current turn when its task list
        // arrives, not when the announcement is first parsed.
        choice.turn = this.turn;
      }
    });
    p.on('taskListEnd', id => {
      const choice = this.pendingChoice;
      if (choice?.choicesComplete && choice.taskList === id && p.completedTaskLists.has(id))
        this.emit('choiceReady', choice);
    });
    p.on('createGame', () => {this.resetGame();_reqBrainShopRaceBuffLedger().hydrate(this).reset(true);});
    p.on('gameType', t => {
      this.isBattlegrounds = /BATTLEGROUNDS/.test(t);
      this.hydrateGameSnapshot(p.entities.get(p.gameEntityId));
    });
    p.on('gameSnapshot',entity=>this.hydrateGameSnapshot(entity));
    p.on('tagChange', ev => {this.onTagChange(ev);_reqBrainShopRaceBuffLedger().hydrate(this).tag(ev,this);_reqBrainElementalTurnProgress().turn(this,ev);_reqBrainTavernSpellTurnProgress().turn(this,ev);_reqBrainPirateTurnPurchases().turn(this,ev);_reqBrainPirateTurnPurchases().tag(this,ev);});
    p.on('blockStart', b => this.onBlockStart(b));
    p.on('blockStartDetail', b => {
      const combat=this.lastCombat,shot=require('./brain/tavern-projectile').observeShot(this,b,combat);
      if(shot)(combat.tavernProjectileShots??=[]).push(shot);
    });
    p.on('blockStartDetail', b => _reqBrainShopRaceBuffLedger().hydrate(this).start(b,this));
    p.on('blockStartDetail', b => _reqBrainDemonBaitGrowth().start(b,this));
    p.on('blockStartDetail', b => _reqBrainTribalBattlecry().observeMrrgltonPlay(b,this));
    p.on('blockStartDetail', b => _reqBrainElementalTurnProgress().start(this,b));
    p.on('blockEndDetail', b => _reqBrainElementalTurnProgress().end(this,b));
    p.on('taskListEnd', id => _reqBrainElementalTurnProgress().finishPlayTask(this,id));
    p.on('blockStartDetail', b => _reqBrainTavernSpellTurnProgress().start(this,b));
    p.on('blockEndDetail', b => _reqBrainTavernSpellTurnProgress().end(this,b));
    p.on('blockStartDetail', b => _reqBrainPirateTurnPurchases().start(this,b));
    p.on('blockEndDetail', b => _reqBrainPirateTurnPurchases().end(this,b));
    p.on('blockStartDetail', b => _reqBrainPurchaseTrinketResources().onBlockStart(this,b));
    p.on('tagChange', ev => _reqBrainPurchaseTrinketResources().onTag(this,ev));
    p.on('tagChange', ev => { if(ev.tag==='TURN')_reqBrainTurnGoldSpend().onTurn(this,ev); });
    p.on('blockEndDetail', b => _reqBrainPurchaseTrinketResources().onBlockEnd(this,b));
    p.on('blockStartDetail', b => require('./brain/hookfang-discovery').observeGoldenPlay(b,this));
    p.on('blockEnd', () => {
      _reqBrainShopRaceBuffLedger().hydrate(this).end(this);
      _reqBrainDemonBaitGrowth().end(this);
      if (this.terminalAttack && p.blockDepth < this.terminalAttack.depth) this.finishTerminalAttack(true);
    });
    p.on('choicesUpdated', c => this.onChoices(c));
    this.on('phase', phase => {
      const choice = this.pendingChoice;
      if (!choice) return;
      // Mulligan choices can be logged just before BEGIN_MULLIGAN reaches the
      // state machine. Hold them while idle, then promote them when the phase
      // arrives. General choices can outlive a phase transition while their
      // task list and choice UI are still being processed, so retain them until
      // the game confirms a choice or the turn actually advances.
      if (choice.type === 'MULLIGAN' && choice.phase === 'awaitingHeroSelect' && phase === 'heroSelect') {
        choice.phase = 'heroSelect';
      } else if (choice.type !== 'MULLIGAN') {
        if (phase === 'over') this.pendingChoice = null;
        else if (['heroSelect', 'recruit', 'combat'].includes(phase)) choice.phase = phase;
      } else if (choice.phase !== phase) {
        this.pendingChoice = null;
      }
    });
    // 待选的选项（选英雄、发现、饰品、三连奖励……）：客户端发出选择后清掉
    p.on('choices', c => {
      const deferred = [this.deferredTrinketChoice, ...(this.deferredTrinketQueue || [])].filter(Boolean);
      const previous = this.choiceHistory.get(c.id) ?? deferred.find(item => item.id === c.id) ?? null;
      this.choiceReplay = previous ? { announcement: c, previous } : null;
      if (previous) {
        // A header has no source/options yet. Hold it until the entire repeated
        // offer can be compared, retaining the first submission and conflicts.
        if (this.pendingChoice?.id === c.id) this.pendingChoice = null;
        return;
      }
      const me = this.humanPlayer();
      const isMine = me && c.player === me.name;
      // Start-of-turn discovers (e.g. Book of Medivh) arrive after TURN moved
      // to the odd recruit turn but before STEP=MAIN_ACTION, while phase
      // still reads combat. The game waits for them, so they must register.
      const startOfTurn = this.phase === 'combat' && this.turn % 2 === 1;
      const choicePhase = c.type === 'MULLIGAN'
        ? (this.phase === 'heroSelect' || this.phase === 'idle')
        : ['idle', 'heroSelect', 'recruit'].includes(this.phase) || startOfTurn;
      const phase = c.type === 'MULLIGAN' && this.phase === 'idle'
        ? 'awaitingHeroSelect'
        : c.type !== 'MULLIGAN' && this.phase === 'combat'
          ? 'awaitingChoice'
          : c.type !== 'MULLIGAN' && !['recruit', 'combat'].includes(this.phase)
          ? 'awaitingChoice'
          : this.phase;
      this.pendingChoice = isMine && choicePhase ? createLocalChoice(this, c, me.playerId, phase) : null;
    });
    p.on('choicesUpdated', c => {
      const replay = this.choiceReplay;
      if (replay?.announcement === c) {
        if (c.complete) {
          const previous = replay.previous;
          if (previous === this.deferredTrinketChoice || this.deferredTrinketQueue?.includes(previous)) {
            if (choiceIdentity(previous) !== choiceIdentity(c)) previous.offerConflict = true;
            return;
          }
          if (previous.gameId !== this.gameId || previous.turn !== this.turn
            || choiceIdentity(previous) !== choiceIdentity(c)) previous.offerConflict = true;
          if (!previous.offerConflict && !previous.clientSent && !previous.authoritativeResult
            && !previous.clientConflict && !previous.resultConflict) this.pendingChoice = previous;
        }
        return;
      }
      if (c.complete && c.source === 'BG30_MagicItem_703t' && this.deferTrinketChoice(c)) return;
      if (this.pendingChoice && this.pendingChoice.id === c.id) {
        fillLocalChoice(this.pendingChoice, c);
        if(c.complete)this.pendingChoice.offerLine??=p.lineNumber-1;
        this.choiceHistory.set(c.id, this.pendingChoice);
        if (c.complete && (!c.taskList || p.completedTaskLists.has(c.taskList)))
          this.emit('choiceReady', this.pendingChoice);
      } else if (c.complete) this.deferTrinketChoice(c);
    });
    p.on('choicesSent', sent => {
      const selectedEntities = (sent.entities || []).filter(Boolean).map(e => e.entityId);
      const choice = this.choiceHistory.get(sent.id);
      if (!currentChoice(this, choice)) return;
      if (choice.clientSent) {
        if (choice.clientSent.type !== sent.type
          || JSON.stringify(choice.clientSent.selectedEntities) !== JSON.stringify(selectedEntities)
          || JSON.stringify(choice.clientSent.selectedReferences) !== JSON.stringify(sent.entities))
          choice.clientConflict = true;
        return;
      }
      if (choice.type !== sent.type) return;
      const pending = this.pendingChoice === choice;
      // The server can finish before its client packet is logged. Bind that
      // late packet to the original offer, never to another pending choice.
      if (!pending && (!sameChoiceScope(choice, choice.authoritativeResult)
        || !sameChoiceScope(choice, p.choiceAnnouncements?.get(sent.id)))) return;
      if (pending && choice.source === _reqDataCurrentVisibleState().TRAVEL_VOUCHER)
        choice.voucherSelection = _reqBrainTrinketSpecialists().travelVoucher.captureSelection(this, choice, selectedEntities);
      if (pending && choice.source === 'BG30_MagicItem_703t')
        choice.cubeSelection = _reqBrainTrinketSpecialists().mysteryCube.captureSelection(this, choice, selectedEntities);
      if (pending) {
        const capture = _reqBrainTrinketSpecialists().oldCandlestick.captureSelection(this, choice, selectedEntities);
        if (capture) choice.candlestickSelection = capture;
        const purchase = require('./brain/trinket-purchase-settlement').capture(this, choice, selectedEntities);
        if (purchase) choice.trinketPurchaseInput = purchase;
      }
      choice.clientSent = { id: sent.id, type: sent.type, selectedEntities,
        selectedReferences: structuredClone(sent.entities) };
      const source = pending && this.entities.get(choice.sourceEntityId);
      if (source?.cardId === choice.source && require('./brain/scout-sale-effect').discoveryFor(source)) {
        const max = this.entities.get(this.humanPlayer()?.entityId)?.tags.MAXHANDSIZE;
        if (Number.isInteger(max) && max > 0) choice.scoutSelectionCapacity = {
          line: p.lineNumber, max,
          held: [...rowsOf(this)].filter(e =>
            e.tags.CONTROLLER === choice.playerId && e.tags.ZONE === 'HAND').length,
        };
      }
      this.emit('choiceSent', { ...choice, selectedEntities, sentChoiceType: sent.type });
      if (pending) this.pendingChoice = null;
    });
    p.on('choicesResolved', result => {
      const choice = this.choiceHistory.get(result.id);
      if (!currentChoice(this, choice) || !result.authoritative) return;
      if (!sameChoiceScope(choice, result)) {
        choice.resultConflict = true;
        return;
      }
      const prior = choice.authoritativeResult;
      if (prior && JSON.stringify(prior) !== JSON.stringify(result)) choice.resultConflict = true;
      choice.authoritativeResult = result;
      choice.authoritativeResultLine ??= p.lineNumber;
      // Authoritative completion closes input even when the client packet is
      // missing; client evidence is still required separately for settlement.
      if (this.pendingChoice === choice) this.pendingChoice = null;
      this.emit('choiceResolved', { ...result, gameId: choice.gameId, turn: choice.turn,
        conflict: !!choice.resultConflict });
    });
  }

  resetGame() {
    _reqBrainShopRaceBuffLedger().hydrate(this)?.reset(false);
    this.choiceHistory = new Map();
    this.lastAppliedTavernCast = null;
    this.choiceReplay = null;
    this.deferredTrinketChoice = null;
    this.deferredTrinketQueue = [];
    this.gameId = null; // Session supplies its stable log/game identity.
    this.memoryGameProof=null;
    this.mrrgltonParameterEpoch=null;
    this.hookfangParameterEpoch=null;
    this.demonBaitObservation={stack:[],events:[]};
    this.memoryEpochBinding=null;
    this.isBattlegrounds = !!(this.parser && /BATTLEGROUNDS/.test(this.parser.gameType || ''));
    this.turn = 0;
    this.phase = 'idle'; // idle | heroSelect | recruit | combat | over
    this.nextOpponentId = null;
    this.opponentBoards = new Map(); // 对手 PLAYER_ID -> 最近一次战斗时的阵容
    this.lastCombat = null;
    this.recruitCombatIncome = [];
    this.recruitCombatBread = [];
    this.terminalAttack = null;
    this.combatCaptured = false;
    this.preCombatDeities = null;
    this.heroChoices = [];
    this.result = null;
    this.shopSeen = new Set(); // 本局商店里出现过的随从，用来推断本局有哪些种族
    this.shopVisitKeys = new Set();
    this.seenShopEntities = new Set();
    this.shopCardCounts = new Map();
    this.observedBuyCost = null;
    this.pirateTurnPurchases = null;
    this.turnGoldSpend = null;
    this.timewarpRecruitHandLimit = null;
    this.lastSpend = 0;
    this.pendingChoice = null;
    if (this.parser) this.emit('reset');
  }

  feed(line) {
    this.parser.feed(line);
    if (this.deferredTrinketChoice) this.openDeferredTrinketChoice();
  }

  hydrateGameSnapshot(entity) {
    if(!this.isBattlegrounds||this.phase!=='idle'||entity?.tagSnapshot?.kind!=='game'||!entity.tagSnapshot.complete)return;
    const {TURN:turn,STEP:step,STATE:state}=entity.tags;
    if(state!=='RUNNING'||!Number.isSafeInteger(turn)||turn<=0)return;
    this.turn=turn;
    if(turn%2===1&&step==='MAIN_ACTION')this.phase='recruit';
    else if(turn%2===0&&['MAIN_START_TRIGGERS','MAIN_START','MAIN_ACTION'].includes(step)){
      this.phase='combat';
      this.combatCaptured=true;
    }
    // A reconstructed phase does not announce a new recruit or combat start.
  }

  deferTrinketChoice(packet) {
    const cube = packet.source === 'BG30_MagicItem_703t';
    const voucher = packet.source === _reqDataCurrentVisibleState().TRAVEL_VOUCHER;
    if (!this.isBattlegrounds || !cube && this.phase !== 'combat' || this.turn % 2 !== 0
      || packet.type !== 'GENERAL'
      || !(packet.taskList > this.parser.currentTaskListId)) return;
    const owner = this.humanPlayer(), source = this.entities.get(packet.sourceEntityId);
    if (!owner || packet.player !== owner.name || packet.playerId !== owner.playerId
      || packet.sourcePlayerId !== owner.playerId
      || !cube && (!packet.source || !Number.isInteger(packet.sourceEntityId) || packet.sourceEntityId <= 0
        || (source && (source.cardId !== packet.source || source.tags.CONTROLLER !== owner.playerId
          || !['PLAY', 'SETASIDE'].includes(source.tags.ZONE))))
      || !packet.entities.length || !packet.entities.every(e=>e.playerId === owner.playerId && e.zone === 'SETASIDE')) return;
    if (cube ? !_reqBrainTrinketSpecialists().mysteryCube.canDefer(this, packet)
      : voucher && !_reqBrainTrinketSpecialists().travelVoucher.canDefer(source, packet)) return;
    // The menu is announced during combat and shown only after its trigger task finishes
    // (either right before TURN advances, as for BG32_HERO_002p/BG30_MagicItem_707, or on TURN+1).
    const deferred = createLocalChoice(this, packet, owner.playerId, 'awaitingChoice');
    fillLocalChoice(deferred, packet);
    deferred.offerLine = this.parser.lineNumber - 1;
    deferred.announcedTurn = this.turn;
    deferred.turn = this.turn + 1;
    deferred.allowSameTurnOnTaskComplete = !cube && !voucher;
    const queued = [this.deferredTrinketChoice, ...(this.deferredTrinketQueue || [])].filter(Boolean);
    if (!queued.some(item => item.id === deferred.id)) {
      if (!this.deferredTrinketChoice) this.deferredTrinketChoice = deferred;
      else (this.deferredTrinketQueue ||= []).push(deferred);
    }
    if (cube && this.pendingChoice?.id === packet.id) {
      this.pendingChoice = null;
      this.choiceHistory.delete(packet.id);
    }
    return true;
  }

  openDeferredTrinketChoice() {
    const active = [this.deferredTrinketChoice, ...(this.deferredTrinketQueue || [])].filter(choice =>
      choice && choice.gameId === this.gameId && this.turn <= choice.turn && this.phase !== 'over');
    const setQueue = list => {
      this.deferredTrinketChoice = list[0] || null;
      this.deferredTrinketQueue = list.slice(1);
    };
    setQueue(active);
    if (this.pendingChoice || !active.length) return;
    const readyIdx = active.findIndex(choice => {
      if (choice.offerConflict) return false;
      const completed = this.parser.completedTaskLists.get(choice.taskList);
      if (!completed || completed.turn !== this.turn) return false;
      if (choice.source !== 'BG30_MagicItem_703t') {
        const src = this.entities.get(choice.sourceEntityId);
        if (!src || src.cardId !== choice.source || src.tags.CONTROLLER !== choice.playerId
          || !['PLAY', 'SETASIDE', 'GRAVEYARD', 'REMOVEDFROMGAME'].includes(src.tags.ZONE)) return false;
      }
      return this.turn === choice.turn
        || (choice.allowSameTurnOnTaskComplete && this.turn === choice.announcedTurn);
    });
    if (readyIdx < 0) return;
    const choice = active[readyIdx];
    choice.turn = this.turn;
    choice.taskListReachedAt = Date.now();
    if (this.phase === 'recruit') choice.phase = this.phase;
    this.choiceHistory.set(choice.id, choice);
    this.pendingChoice = choice;
    setQueue(active.filter((_, idx) => idx !== readyIdx));
    this.emit('choiceReady', choice);
  }

  get entities() { return this.parser.entities; }

  activeRows() {
    return typeof this.parser?.activeEntities === 'function'
      ? this.parser.activeEntities()
      : [...this.entities.values()];
  }

  memoryContext() { return memoryContextForState(this); }

  humanPlayer() { return this.parser?.players ? [...this.parser.players.values()].find(p => p.isHuman) || null : null; }
  botPlayer() { return this.parser?.players ? [...this.parser.players.values()].find(p => !p.isHuman) || null : null; }

  onTagChange({ entity, tag, value, prev }) {
    if (!this.isBattlegrounds) return;
    if(this.parser?.clientBuild===260747||this.parser?.clientBuild===258741){
      if(entity.id===this.parser?.gameEntityId&&tag==='BACON_ALT_TAVERN_IN_PROGRESS'){
        if(value===1)this.recruitGoldAfterMarket=null;
        else if(prev===1)this.recruitGoldAfterMarket={gameId:this.gameId,missing:new Set(['RESOURCES','RESOURCES_USED'])};
      }
      // Current market exit first publishes RESOURCES=0 and RESOURCES_USED=0
      // to clear Chronum, then restores the ordinary recruit total.
      if(this.recruitGoldAfterMarket?.gameId===this.gameId&&entity.id===this.humanPlayer()?.entityId
        &&(tag!=='RESOURCES'||value>0))
        this.recruitGoldAfterMarket.missing.delete(tag);
    }
    if (tag === 'MAXHANDSIZE') _reqDataSeason15Timewarp().observeHandLimit(this, entity, prev, value);
    // The client can publish the final placement on the player's real hero
    // after STATE=COMPLETE. The rank visible at COMPLETE can still be a
    // provisional leaderboard position, so preserve the later correction.
    if (this.phase === 'over' && tag === 'PLAYER_LEADERBOARD_PLACE'
      && entity.id === this.myHero()?.id && Number.isInteger(value)
      && value >= 1 && value <= 8 && this.result && this.result.place !== value) {
      const previousPlace = this.result.place;
      this.result = { ...this.result, place: value };
      this.emit('finalPlace', { place: value, previousPlace,
        heroEntityId: entity.id, evidence: 'post-complete-real-hero-tag' });
    }
    const gameId = this.parser.gameEntityId;
    const attack = this.terminalAttack;
    if (attack && attack.combat.turn === this.turn && entity.id === attack.targetId && ['DAMAGE', 'ARMOR'].includes(tag)) {
      const omittedZero = attack.omittedDefaults.delete(tag);
      const previous = prev === undefined && omittedZero ? 0 : prev;
      if (!Number.isFinite(previous) || !Number.isFinite(value)) {
        attack.incomplete = true;
      } else if (!attack.incomplete) {
        const delta = tag === 'DAMAGE' ? value - previous : previous - value;
        if (delta > 0) {
          attack.combat[attack.field] = (attack.combat[attack.field] || 0) + delta;
          attack.combat.damageEvidence = 'captured-loser-delta-inside-hero-attack';
        }
      }
    }

    // 观察实际买价：随从从商店进手牌前那一次金币花费（英雄技能等会改买价，按钮上的 COST 不可靠）
    if (tag === 'RESOURCES_USED'
      && !_reqDataSeason15Timewarp().marketActive(this)) {
      this.lastSpend = value - (typeof prev === 'number' ? prev : 0);
    } else if (tag === 'ZONE' && value === 'HAND' && prev === 'PLAY' && entity.tags.CARDTYPE === 'MINION' && this.phase === 'recruit') {
      const bot = this.botPlayer();
      if (bot && entity.tags.CONTROLLER === bot.playerId && this.lastSpend >= 0 && this.lastSpend <= 5) {
        this.observedBuyCost = this.lastSpend;
      }
    }

    if (tag === 'NEXT_OPPONENT_PLAYER_ID') {
      const me = this.humanPlayer();
      const myHeroId = me && this.entities.get(me.entityId)?.tags.HERO_ENTITY;
      if (me && (entity.id === me.entityId || entity.id === myHeroId)) this.nextOpponentId = value;
      return;
    }

    if(entity.id===gameId&&tag===COMBAT_BOARD_ACTIVE_TAG&&prev===1&&value===0
      &&entity.tags.BACON_IN_COMBAT_PHASE===1&&entity.tagSources?.[tag]?.channel==='PowerTaskList'){
      const c=this.lastCombat;
      if(c?.turn===this.turn&&c.player.board.length&&c.opponent.board.length
        &&!this.minionsOf(c.player.playerId,'PLAY').length&&!this.minionsOf(c.opponent.playerId,'PLAY').length)
        c.emptyBoardSettlementLine=entity.tagSources[tag].line;
    }

    if (entity.id === gameId && tag === 'TURN') {
      if(this.turn%2===0&&this.lastCombat?.turn===this.turn)
        this.finishCombatWithoutHeroAttack('turn-advanced-without-terminal-evidence');
      const choice = this.pendingChoice;
      const choiceUiWasReady = choice && (!choice.taskList || choice.taskListReachedAt != null);
      if (choiceUiWasReady && choice.type !== 'MULLIGAN' && choice.turn != null && value > choice.turn) {
        this.pendingChoice = null;
        this.emit('choiceExpired', choice);
      }
      this.turn = value;
      this.combatCaptured = false;
      this.preCombatDeities = null;
      return;
    }

    if (entity.id === gameId && tag === 'STEP') {
      if (value === 'BEGIN_MULLIGAN') {
        this.phase = 'heroSelect';
        this.emit('phase', this.phase);
      } else if (value === 'MAIN_ACTION' && this.turn % 2 === 1) {
        this.phase = 'recruit';
        const recruitReturns=require('./brain/combat-growth').observeRecruitReturns(this.lastCombat,this);
        if(recruitReturns.length)this.lastCombat.recruitReturns=recruitReturns;
        this.emit('phase', this.phase);
        this.emit('recruit', this.snapshot());
      } else if (value==='MAIN_END'&&this.phase==='recruit'&&this.turn%2===1) {
        this.recruitCombatIncome=require('./brain/combat-outcome-income').observe(this).filter(e=>e.installationCount===1);
        this.recruitCombatBread=require('./brain/winners-bread').observe(this);
      } else if (this.turn % 2 === 0 && !this.combatCaptured
        && ['MAIN_START_TRIGGERS', 'MAIN_START', 'MAIN_ACTION'].includes(value)) {
        // 对手副本可能在 START_TRIGGERS 后才就位。MAIN_START/MAIN_ACTION
        // 仍先于开战效果，不能等到首击后再把那些效果交给模拟器重放。
        this.captureCombat();
      }
      return;
    }

    if (entity.id === gameId && tag === 'STATE' && value === 'COMPLETE') {
      this.finishCombatWithoutHeroAttack('game-ended-without-combat-terminal-evidence');
      const me = this.humanPlayer();
      const hero = this.myHero();
      this.phase = 'over';
      this.result = {
        place: hero ? num(hero.tags.PLAYER_LEADERBOARD_PLACE) : null,
        playState: me ? this.entities.get(me.entityId)?.tags.PLAYSTATE : null,
      };
      this.emit('phase', this.phase);
      this.emit('gameOver', this.result);
    }
  }

  finishCombatWithoutHeroAttack(unknownEvidence){
    const c=this.lastCombat;
    if(this.terminalAttack?.combat===c) {
      this.finishTerminalAttack(false);
      return;
    }
    if(!c||c.actual)return;
    const tied=Number.isSafeInteger(c.emptyBoardSettlementLine);
    c.actual=tied?'tied':'unknown';
    c.resultEvidence=tied?'observed-empty-boards-at-combat-settlement':unknownEvidence;
    this.emit('combatResult',c);
  }

  finishTerminalAttack(closed) {
    const { combat, field, incomplete } = this.terminalAttack;
    this.terminalAttack = null;
    if (!closed || incomplete) {
      combat[field] = null;
      delete combat.damageEvidence;
    }
    this.emit('combatResult', combat);
  }

  combatHeroId(side) {
    const capturedId = side?.hero?.entityId;
    const captured = this.entities.get(capturedId);
    if (!['SETASIDE', 'REMOVEDFROMGAME', 'GRAVEYARD'].includes(captured?.tags.ZONE)) return capturedId;
    // A combat transformation can retire the opening hero before the final attack.
    const player = this.parser.players.get(side.playerId);
    const current = this.entities.get(this.entities.get(player?.entityId)?.tags.HERO_ENTITY);
    return current?.tags.CARDTYPE === HERO && current.tags.CONTROLLER === side.playerId
      && current.tags.ZONE === 'PLAY' && !isBob(current.cardId) ? current.id : capturedId;
  }

  onBlockStart(block) {
    if (!this.isBattlegrounds || block.type !== 'ATTACK' || this.turn % 2 !== 0) return;
    // 兜底：某些版本 STEP 顺序不同，第一次攻击前补抓阵容
    if (!this.combatCaptured) this.captureCombat();
    // 战斗结束时胜者的英雄攻击败者英雄
    const attacker = this.entities.get(block.entityId);
    const c = this.lastCombat;
    if (attacker && attacker.tags.CARDTYPE === HERO && c && c.turn === this.turn && !c.actual) {
      const mine = this.combatHeroId(c.player);
      const theirs = this.combatHeroId(c.opponent);
      if (attacker.id !== mine && attacker.id !== theirs) return;
      c.actual = attacker.id === mine ? 'won' : 'lost';
      c.resultEvidence = 'captured-hero-attack';
      const targetId = c.actual === 'won' ? theirs : mine;
      const target = this.entities.get(targetId);
      const omittedDefaults = new Set(_reqDataCurrentVisibleState().visible(target, { types:['HERO'], zones:['PLAY'] })
        ? ['DAMAGE','ARMOR'].filter(tag => !Object.hasOwn(target.tags, tag)) : []);
      this.terminalAttack = { combat: c, depth: this.parser.blockDepth,
        targetId, field: c.actual === 'won' ? 'damageDealt' : 'damageTaken', incomplete: false, omittedDefaults };
    }
  }

  onChoices(choices) {
    if (!this.isBattlegrounds || choices.type !== 'MULLIGAN') return;
    this.heroChoices = choices.entities.map(e => e.cardId);
    this.emit('heroChoices', this.heroChoices);
  }

  myHero() {
    const me = this.humanPlayer();
    if (!me) return null;
    const heroId = this.entities.get(me.entityId)?.tags.HERO_ENTITY;
    return heroId ? this.entities.get(heroId) || null : null;
  }

  minionsOf(controller, zone) {
    const out = [];
    for (const e of rowsOf(this)) {
      const t = e.tags;
      if (t.CONTROLLER === controller && t.ZONE === zone && t.CARDTYPE === MINION) out.push(e);
    }
    return out.sort((a, b) => num(a.tags.ZONE_POSITION) - num(b.tags.ZONE_POSITION));
  }

  enchantmentsOn(entityId) {
    const scope=currentReadScope(this), saleTransfer=require('./data/sale-transfer-layer');
    const build=(raw,obs)=>{
      const live=projectCardState(raw,{observation:obs,lightweightEnchantment:true}),
        e=require('./data/current-script-slots').withLive(raw,live),t=e.tags,numbers=_reqDataCurrentVisibleState().memoryNumberView(e);
      const projected = {
        cardId: e.cardId, entityId: e.id, attachedEntityId: t.ATTACHED, originEntityId: num(t.CREATOR), timing: e.id,
        tagScriptDataNum1: Number.isFinite(t.TAG_SCRIPT_DATA_NUM_1)?t.TAG_SCRIPT_DATA_NUM_1:null,
        tagScriptDataNum2: Number.isFinite(t.TAG_SCRIPT_DATA_NUM_2)?t.TAG_SCRIPT_DATA_NUM_2:null,
        ...Object.fromEntries(Array.from({length:4},(_,i)=>['tagScriptDataNum'+(i+3),Number.isFinite(t['TAG_SCRIPT_DATA_NUM_'+(i+3)])?t['TAG_SCRIPT_DATA_NUM_'+(i+3)]:null])),
        duration:null, durationStatus:'unmodeled', sourceTags:{...t},
        ...(e.memoryScriptSlots?{memoryScriptSlots:structuredClone(e.memoryScriptSlots)}:{}),
        ...(numbers?{live:numbers}:{}),
        ...(e.tagSnapshot?{tagSnapshot:structuredClone(e.tagSnapshot)}:{}),
        ...(e.tagSources?{tagSources:structuredClone(e.tagSources)}:{}),
        ...(e.cardText!=null?{cardText:e.cardText}:{}),
      };
      if (e.cardId === 'TB_BaconShopBadsongE') {
        const origin = require('./data/season15-copy-marker').copyOrigin(this,raw);
        if (origin) projected.copyOrigin = origin;
      }
      if (e.cardId === 'BG26_146e2') {
        const layers = require('./brain/inherited-magnetic-end-turn').observedHypnoLayers(raw, this.entities);
        if (layers != null) projected.hypnoLayers = layers;
      }
      if (this.parser?.clientBuild===260747||this.parser?.clientBuild===258741) {
        const fading=require('./brain/season15/timewarp-graverobber');
        if (fading.isMark(e.cardId)) {
          const copy=fading.observedCopy(this,e);
          if (copy) projected.graverobberCopy=copy;
        }
        if (fading.isMark(e.cardId) || e.cardId === 'BG37_321e') {
          projected.duration='until-next-turn';
          projected.durationStatus='bound-card-rule';
        } else if (e.cardId === 'BG37_900e') {
          projected.duration='permanent';
          projected.durationStatus='bound-card-rule';
        }
      }
      if (saleTransfer.rules.has(e.cardId)) {
        const recipient = this.entities.get(t.ATTACHED);
        if (recipient) projected.saleTransfer = saleTransfer.inspect(projected, recipient);
      }
      return projected;
    };
    const obs={gameId:this.gameId,turn:this.turn,phase:this.phase,revision:this.parser?.options?.seq,
      localPlayerId:this.humanPlayer?.()?.playerId??null,memoryContext:memoryContextForState(this)};
    if(scope){
      if(!scope.projectedEnchantmentsByAttached){
        const projected=new Map();
        for(const raw of rowsOf(this))if(raw.tags.CARDTYPE===ENCHANTMENT&&raw.tags.ZONE==='PLAY'
          &&!isPurePermanentStatEnchantment(raw,this)){
          const attached=raw.tags.ATTACHED;
          if(!projected.has(attached))projected.set(attached,[]);
          projected.get(attached).push(build(raw,obs));
        }
        scope.projectedEnchantmentsByAttached=projected;
      }
      return (scope.projectedEnchantmentsByAttached.get(entityId)||[]).slice();
    }
    const out=[];
    for(const raw of rowsOf(this)){
      if(raw.tags.CARDTYPE===ENCHANTMENT&&raw.tags.ATTACHED===entityId&&raw.tags.ZONE==='PLAY'
        &&!isPurePermanentStatEnchantment(raw,this))out.push(build(raw,obs));
    }
    return out;
  }

  heroPowersOf(controller) {
    const out = [];
    for (const e of rowsOf(this)) {
      const t = e.tags;
      if (t.CONTROLLER === controller && t.ZONE === 'PLAY' && t.CARDTYPE === HERO_POWER && e.cardId) out.push(e);
    }
    return out.sort((a, b) => a.id - b.id);
  }

  // 战斗开始时的常驻光环（不占场面、也不在 ZONE=PLAY）。
  //
  // 「拥抱元素」发动后弹出 4 个祈咒，选中的那一张留在 SETASIDE 且
  // START_OF_COMBAT=1（2026-10-20 实测：火焰祈咒 id=483 选中后
  // tag=START_OF_COMBAT value=1，其余三张保持 0 并被移除）。
  // 原来的 heroPowersOf 只看 ZONE=PLAY，选中的祈咒**完全不可见**，
  // 于是"最左边随从攻击力翻倍"这条规则站位时不存在 → 永远按嘲讽前压排，
  // 翻倍打在一个 1/1 上。
  //
  // 两个必须做的过滤（同一局实测出来的）：
  //   · 只认 CARDTYPE=HERO_POWER —— SETASIDE 里还有"战斗开始时"类**随从**
  //     的副本（BG32_330 攻击力 150 也带 START_OF_COMBAT=1），它们不是光环，
  //     混进来会凭空多出一条"最左"规则。
  //   · 同一技能的历史选择不会清零。多个旧实体仍有 soc=1 时，
  //     以服务端选择结果确定当前实体；无法确定时不猜 entityId 最大的一张。
  sideAuras(controller) {
    const groups = new Map();
    const scope=currentReadScope(this);
    let rows=null;
    if(scope){
      if(!scope.sideAurasByController){
        const index=new Map();
        for(const e of rowsOf(this))if(e.tags.CARDTYPE===HERO_POWER&&e.tags.ZONE==='SETASIDE'
          &&e.tags.START_OF_COMBAT===1&&e.cardId){
          const owner=e.tags.CONTROLLER;
          if(!index.has(owner))index.set(owner,[]);index.get(owner).push(e);
        }
        scope.sideAurasByController=index;
      }
      rows=scope.sideAurasByController.get(controller)||[];
    }else{
      rows=rowsOf(this);
    }
    for (const e of rows) {
      const t = e.tags;
      if (t.CONTROLLER !== controller || t.ZONE !== 'SETASIDE' || !e.cardId) continue;
      if (t.CARDTYPE !== HERO_POWER) continue;
      if (t.START_OF_COMBAT !== 1) continue;
      const owner = String(e.cardId).replace(/_t\d+.*$/, '') || e.cardId;
      if(!groups.has(owner))groups.set(owner,[]);groups.get(owner).push(e);
    }
    const active=[];
    for(const [owner,entities]of groups){
      let selected=entities.length===1?entities[0]:null,choiceId=null;
      for(const choice of this.choiceHistory.values()){
        if(choice.gameId!==this.gameId||choice.resultConflict||choice.clientConflict||!choice.authoritativeResult)continue;
        for(const ref of choice.authoritativeResult.entities||[]){
          const e=entities.find(e=>e.id===ref.entityId);if(e){selected=e;choiceId=choice.id;}
        }
      }
      if(selected)active.push({cardId:selected.cardId,entityId:selected.id,owner,
        source:choiceId==null?'single-observed-aura':'authoritative-choice',choiceId});
    }
    return active.sort((a,b)=>a.entityId-b.entityId);
  }

  currentEntity(e,{live=null}={}) {
    if(!e)return e;
    const human=this.humanPlayer?.();
    live=live??projectCardState(e,{observation:{gameId:this.gameId,turn:this.turn,phase:this.phase,revision:this.parser.options?.seq,
      gsMark:this.parser.options?.gsMark,options:this.parser.options,enchantments:this.enchantmentsOn(e.id),enchantmentsTrusted:true,auras:this.sideAuras(e.tags?.CONTROLLER),
      localPlayerId:human?.playerId??null,memoryContext:memoryContextForState(this)}});
    const projected=require('./data/current-script-slots').withLive(e,live);
    if(/^BG37_Giant_894(?:_G)?$/.test(e.cardId||'')){
      const step=require('./brain/season15/timewarp-tribal-play').observedDeathrattleStep(this,e);
      if(step)return {...projected,timewarpDeathrattleStep:step};
    }
    if(e.tags.CARDTYPE!==MINION||!e.tags.DARK_GIFT_ENTITY)return projected;
    const spentDoubleVision=require('./brain/dark-discovery').spentDoubleVision(e,this.entities);
    return spentDoubleVision?{...projected,spentDoubleVision}:projected;
  }

  toBoardEntity(e, friendly) {
    e=typeof this.currentEntity==='function'?this.currentEntity(e):BgState.prototype.currentEntity.call(this,e);
    const t = e.tags;
    const enchantments=e.live.enchantments;
    // localPlayerId 必须传真实值（来自 humanPlayer），否则即使 producer 将来补齐 payload，
    // binding 也永远不会 complete；缺失时保留 null 让它继续被拒绝，不做猜测。
    const human = this.humanPlayer?.();
    const live=e.live;
    const counters=observedScriptCounters(e);
    const mission=observedMission(e,counters);
    if (mission && (this.parser?.clientBuild===260747||this.parser?.clientBuild===258741) && this.parser?.gameType==='GT_BATTLEGROUNDS') {
      const reward=require('./data/season15-mission-rewards').currentMissionReward(e.cardId,counters);
      if (reward) mission.conditionalReward=reward;
      if (friendly && mission.state==='completed' && e.missionHandRewardWindow) {
        const receipt=require('./brain/season15/travel-winner-receipt').receipt(e,human?.playerId,this.entities);
        if (receipt) {
          mission.rewardReceipt=receipt;
          if (reward) reward.actualGainConfirmed=true;
        }
      }
    }
    const missionRewardOrigin = friendly && e.missionHandRewardOrigin
      ? require('./brain/season15/travel-winner-receipt').handOrigin(e,human?.playerId) : null;
    const timewarpPurchaseLock=_reqDataSeason15Timewarp().eternusLock(this,e,enchantments);
    const maxHealth = live.current.maxHealth;
    const bonusKeywords=require('./data/current-bonus-keywords');
    const bonusKeywordKnowledge=bonusKeywords.knowledge(e,this.parser?.clientBuild);
    // DORMANT 的日志观测缺失时，用内存里的实时休眠状态兜底（只补空，不覆盖）。
    const dormantObserved = require('./data/current-activity').read(e,'DORMANT').value;
    const dormantMemory = typeof dormantObserved === 'boolean'
      ? null : require('./data/memory-board').supplement(e.id,
        { cardId: e.cardId ?? null, zone: t.ZONE ?? null,
          controller: Number.isFinite(t.CONTROLLER) ? t.CONTROLLER : null,
          gameId: this.gameId ?? null, turn: this.turn ?? null, phase: this.phase ?? null,
          localPlayerId: human?.playerId ?? null,memoryContext:memoryContextForState(this) });
    return {
      entityId: e.id,
      cardId: e.cardId,
      cardText: t.CARDTEXT ?? null,
      cardType: t.CARDTYPE ?? null,
      zone: t.ZONE ?? null,
      controller: Number.isSafeInteger(t.CONTROLLER) ? t.CONTROLLER : null,
      ...((this.parser?.clientBuild===260747||this.parser?.clientBuild===258741)&&['BG31_HERO_801pt','BG31_HERO_801pt_G'].includes(e.cardId)
        &&[0,1].includes(t.BACON_YAMATO_CANNON)&&_reqDataCurrentVisibleState().currentTag(e,'BACON_YAMATO_CANNON')
        ?{yamatoCannon:t.BACON_YAMATO_CANNON}:{}),
      position: Number.isSafeInteger(t.ZONE_POSITION) ? t.ZONE_POSITION : null,
      silenced: require('./data/current-activity').read(e,'SILENCED').value,
      dormant: typeof dormantObserved === 'boolean' ? dormantObserved
        : (dormantMemory && typeof dormantMemory.dormant === 'boolean' ? dormantMemory.dormant : dormantObserved),
      currentMinionEvidence:require('./data/current-minion-observation').project(e),
      ...(_reqBrainTribalBattlecry().mrrgltonIds.has(e.cardId)?{nativeBattlecryObservation:
        _reqBrainTribalBattlecry().observeKeywordSource(e,this,null).nativeBattlecryObservation}:{}),
      bonusKeywordKnowledge,
      ...(t.ZONE==='HAND'&&require('./brain/undead-player-bonus').boundHandLayer(e)
        ?{currentUndeadPlayerBonus:structuredClone(e.currentUndeadPlayerBonus)}:{}),
      ...(require('./data/history-self-scaling').boundLayer(e)?{
        currentHistorySelfScalingLayer:{...structuredClone(e.currentHistorySelfScalingLayer),entityId:e.id},
        ...(e.currentHistorySelfScalingCreationParameters?{currentHistorySelfScalingCreationParameters:structuredClone(e.currentHistorySelfScalingCreationParameters)}:{})}:{}),
      ...(enchantments.some(m=>['BG36_MidGameEffect_000t28e','BG36_MidGameEffect_000t28te'].includes(m.cardId))?{
        battleScarsObservation:(()=>{
          const keys=['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH','SILENCED','DORMANT','HAS_DARK_GIFT','DARK_GIFT_ENTITY','COPIED_FROM_ENTITY_ID'],
            memory=_reqDataCurrentVisibleState().memoryNumberView(e,keys);
          return {id:e.id,cardId:e.cardId,tags:Object.fromEntries(keys.filter(k=>Object.hasOwn(t,k)).map(k=>[k,t[k]])),
            tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:Object.fromEntries(keys.filter(k=>e.tagSources?.[k]).map(k=>[k,structuredClone(e.tagSources[k])])),
            ...(e.projectionOnly?{projectionOnly:true,projectionFromEntityId:e.projectionFromEntityId}:{}),...(memory?{live:memory}:{})};
        })()
      }:{}),
      attack: live.current.attack,
      health: live.current.health,
      maxHealth,
      taunt: !!t.TAUNT,
      divineShield: !!t.DIVINE_SHIELD,
      poisonous: !!t.POISONOUS,
      venomous: !!t.VENOMOUS,
      reborn: !!t.REBORN,
      windfury: !!t.WINDFURY,
      stealth: !!t.STEALTH,
      ...(Object.hasOwn(bonusKeywordKnowledge,'resilient')?{
        resilient:bonusKeywordKnowledge.resilient?t[bonusKeywords.RESILIENT_TAG]===1:null,
      }:{}),
      friendly,
      enchantments, live,darkGift:require('./brain/dark-discovery').observedGift(e,enchantments),
      ...counters,
      ...(mission ? { mission } : {}),
      ...(missionRewardOrigin ? { missionRewardOrigin } : {}),
      ...(timewarpPurchaseLock ? { timewarpPurchaseLock } : {}),
      tier: live.current.cardTier,
      premium: !!t.PREMIUM,
      missingFields: ['ATK', 'HEALTH'].filter(k => !Number.isFinite(t[k])).concat(live.current.damage==null?['DAMAGE']:[]),
    };
  }

  heroInfo(hero) {
    if (!hero) return null;
    const t = hero.tags;
    const live=projectCardState(hero,{observation:{gameId:this.gameId,turn:this.turn,phase:this.phase,revision:this.parser.options?.seq,
      localPlayerId:this.humanPlayer?.()?.playerId??null,memoryContext:memoryContextForState(this)}});
    return {
      entityId: hero.id,
      cardId: hero.cardId,
      health: live.current.health,
      armor: live.current.armor,
      maxHealth: live.current.maxHealth,
      tier: live.current.tavernTier, live,
      place: num(t.PLAYER_LEADERBOARD_PLACE) || null,
      playerId: num(t.PLAYER_ID) || null,
      healthKnown: Number.isFinite(live.current.health),
      missingFields: [...(!Number.isFinite(live.current.maxHealth)?['HEALTH']:[]),...(!Number.isFinite(live.current.tavernTier)?['PLAYER_TECH_LEVEL']:[])].concat(live.current.damage==null?['DAMAGE']:[],live.current.armor==null?['ARMOR']:[]),
    };
  }

  // 对手：旅店老板名下带 PLAYER_ID 的英雄（排行榜实体）
  opponents() {
    const bot = this.botPlayer();
    const me = this.humanPlayer();
    if (!bot) return [];
    const byPid = new Map();
    for (const e of rowsOf(this)) {
      const t = e.tags;
      if (t.CARDTYPE !== HERO || t.CONTROLLER !== bot.playerId || isBob(e.cardId)) continue;
      const pid = num(t.PLAYER_ID);
      if (!pid || (me && pid === me.playerId)) continue;
      const prev = byPid.get(pid);
      // 优先排行榜上的 SETASIDE 实体，其次取最新的
      const score = (t.ZONE === 'SETASIDE' ? 1e9 : 0) + e.id;
      if (!prev || score > prev.score) byPid.set(pid, { e, score });
    }
    return [...byPid.entries()].map(([pid, { e }]) => {
      const info = this.heroInfo(e);
      const board = this.opponentBoards.get(pid) || null;
      return {
        ...info,
        playerId: pid,
        dead: Number.isFinite(info.health)?info.health<=0:null,
        isNext: pid === this.nextOpponentId,
        lastBoard: board,
      };
    }).sort((a, b) => (a.place || 99) - (b.place || 99));
  }

  handOf(controller) {
    return [...rowsOf(this)]
      .filter(e => e.tags.CONTROLLER === controller && e.tags.ZONE === 'HAND' && e.tags.CARDTYPE !== HERO && e.cardId)
      .sort((a, b) => num(a.tags.ZONE_POSITION) - num(b.tags.ZONE_POSITION))
      .map(e => this.toBoardEntity(e, true));
  }

  // playerEntity：自己一侧是人类玩家实体；对手一侧是战斗时的旅店老板玩家实体（对手的计数挂在它身上）
  buildSide(controller, heroEntity, friendly, playerEntity) {
    const hero = this.heroInfo(heroEntity);
    const handMax = friendly && playerEntity?.tagSources?.MAXHANDSIZE?.channel === 'PowerTaskList'
      && _reqDataCurrentVisibleState().currentTag(playerEntity,'MAXHANDSIZE')
      ? playerEntity.tags.MAXHANDSIZE : null;
    const active = rowsOf(this);
    const quests = questsOf(active, controller,e=>this.currentEntity(e));
    const combatSpells = require('./brain/combat-spell-state').observe(this, controller);
    // CREATE_GAME's Player header binds entity -> PlayerID even when the
    // player entity has no redundant CONTROLLER/PLAYER_ID tag.
    const globalInfo=friendly?require('./bg-extras').currentPlayerGlobals(this,{player:playerEntity,playerId:controller}).globalInfo
      :globalInfoFor(active,playerEntity,false,controller);
    const elementalCount=friendly?_reqBrainElementalTurnProgress().read(this,controller):null;
    if(elementalCount!==null)globalInfo.ElementalsPlayedThisTurn=elementalCount;
    const tavernCount=friendly?_reqBrainTavernSpellTurnProgress().read(this,controller):null;
    if(tavernCount!==null)globalInfo.TavernSpellsCastThisTurn=tavernCount;
    const goldSpent=friendly?_reqBrainTurnGoldSpend().read(this,controller):null;
    if(goldSpent!==null)globalInfo.GoldSpentThisTurn=goldSpent;
    return {
      playerId: controller,
      hero,
      board: this.minionsOf(controller, 'PLAY').map(e => this.toBoardEntity(e, friendly)),
      hand: friendly ? this.handOf(controller) : [],
      ...(Number.isSafeInteger(handMax)&&handMax>0?{handMax}:{}),
      demonBaitInventory: friendly ? _reqBrainDemonBaitGrowth().observe(this,{allowChoicePhase:true}) : null,
      combatSecrets: combatSpells.secrets,
      combatSecretsUnknown: combatSpells.unknown,
      helpfulRefreshObjectives: friendly ? _reqBrainTrinketSpecialists().wisdomSupply.observe(this,controller) : [],
      scheduledStartSecrets: combatSpells.startGrowth,
      ...(friendly&&(this.parser?.clientBuild===260747||this.parser?.clientBuild===258741)?{temporarySpendKeywords:
        require('./brain/season15/temporary-spend-keywords').observe(this,controller),
        ordinarySpendEffects:require('./brain/season15/ordinary-spend-effects').observe(this,controller,{
          current:_reqDataCurrentVisibleState(), readInstallations:require('./brain/random-refresh-shop').captureInstallation}),
        ...require('./brain/season15/temporary-spend-keywords').observeActivationMarks(this,controller)}:{}),
      handKnown: friendly && ![...active].some(e => e.tags.CONTROLLER === controller
        && e.tags.ZONE === 'HAND' && e.tags.CARDTYPE !== HERO && !e.cardId),
      // The extractor omits absent/zero counters and cannot prove completeness.
      globalInfoKnown: false,
      missingFields: (hero?.missingFields || []).map(k => `hero.${k}`),
      // 不占场但影响战斗的光环（拥抱元素选中的祈咒、任务奖励等）：
      // 站位规则必须看得见，否则"最左翻倍"这类效果等于不存在。
      auras: this.sideAuras(controller),
      heroPowers: this.heroPowersOf(controller).map(raw => {
        const hp=this.currentEntity(raw);
        const counters=observedScriptCounters(hp);
        const eternus=hp.cardId==='BG37_HERO_301p',marketComplete=eternus?currentCounter(hp,'USE_ALTERNATE_CARD_TEXT'):null;
        return {
        cardId: hp.cardId,
        entityId: hp.id,
        additionalHeroPowerIndex:currentCounter(hp,'ADDITIONAL_HERO_POWER_INDEX')??null,
        ...(hp.cardId==='BG22_HERO_000p_Alt'?{tavernProjectile:require('./brain/tavern-projectile').observe(this,hp)}:{}),
        ...heroPowerState(hp),
        ...counters,
        ...(eternus?{ openingTimewarp: {
          remainingGold: counters.scriptDataNum1,
          completed: marketComplete===1?true:marketComplete===0||counters.scriptDataNum1>0?false:null,
        }}:{}),
        ...(hp.memoryScriptSlots?{memoryScriptSlots:hp.memoryScriptSlots}:{}),
        ...Object.fromEntries(Array.from({length:6},(_,index)=>[
          index===0?'info':`info${index+1}`,
          counters[`scriptDataNum${index+1}`],
        ])),
        };
      }),
      globalInfo,
      globalInfoKnownFields:[...knownGlobalInfoFields(globalInfo),...(elementalCount!==null?['ElementalsPlayedThisTurn']:[]),
        ...(tavernCount!==null?['TavernSpellsCastThisTurn']:[]),
        ...(goldSpent!==null?['GoldSpentThisTurn']:[]),
        ...(Object.hasOwn(globalInfo,'PiratesBoughtThisTurn')?['PiratesBoughtThisTurn']:[])],
      deity:_reqBrainDeityState().observedDeity(this,{entityId:playerEntity?.id,playerId:controller},{recruitMemory:friendly}),
      trinkets: trinketsOf(active, controller,e=>this.currentEntity(e)),
      questRewards: quests.questRewards,
      questRewardEntities: quests.questRewardEntities,
      questEntities: quests.questEntities,
    };
  }

  game() {
    const entity = this.entities.get(this.parser?.gameEntityId);
    const tags = entity?.tags || {};
    const clientBuild = this.parser?.clientBuild;
    const bonusKeywords = require('./data/current-bonus-keywords');
    const opponents = this.opponents();
    const hero = this.myHero();
    // The live hero tag is the game's authoritative Tavern cap. Some lobbies
    // omit the anomaly ID even though the client still publishes this limit.
    const heroMaxTier = hero?.tags.BACON_MAX_PLAYER_TECH_LEVEL;
    const maxTavernTier = Number.isInteger(heroMaxTier) && heroMaxTier >= 1 && heroMaxTier <= 7
      ? heroMaxTier : null;
    const completeLobby = /BATTLEGROUNDS/.test(this.parser.gameType || '') && !/DUO/.test(this.parser.gameType || '') && opponents.length === 7
      && opponents.every(o => o.healthKnown) && this.heroInfo(hero)?.healthKnown===true;
    const missingFields = ['deity']; // No verified deity input mapping yet.
    if (!Number.isFinite(tags.BACON_GLOBAL_ANOMALY_DBID)) missingFields.push('anomalyDbfId');
    if (maxTavernTier == null) missingFields.push('maxTavernTier');
    if (!Number.isFinite(tags.BACON_COMBAT_DAMAGE_CAP_ENABLED)
      || (tags.BACON_COMBAT_DAMAGE_CAP_ENABLED > 0 && !Number.isFinite(tags.BACON_COMBAT_DAMAGE_CAP))) missingFields.push('damageCap');
    return {
      ...gameInfo(entity),
      ...(clientBuild!=null?{clientBuild}:{}),
      ...((clientBuild===260747||clientBuild===258741)?require('./data/season15-shop-lobby').lobbyFromStock(this.parser):null),
      ...(clientBuild===bonusKeywords.SEASON15_BUILD?{bonusKeywordTags:bonusKeywords.keysForBuild(clientBuild)}:{}),
      mode: /BATTLEGROUNDS/.test(this.parser.gameType || '')
        ? (/DUO/.test(this.parser.gameType) ? 'duos' : 'solo') : null,
      maxTavernTier,
      shopSeen: [...this.shopSeen],
      shopMemory: {
        distinctShops: this.shopVisitKeys.size,
        minionSightings: [...this.shopCardCounts.values()].reduce((total, count) => total + count, 0),
        cards: [...this.shopCardCounts].map(([cardId, count]) => ({ cardId, count }))
          .sort((a, b) => b.count - a.count || a.cardId.localeCompare(b.cardId)),
        basis: 'observed-shop-entities',
      },
      numberOfPlayersAlive: completeLobby
        ? Number(this.heroInfo(hero).health > 0) + opponents.filter(o => o.health > 0).length : null,
      aliveCountSource: completeLobby ? 'complete-solo-leaderboard' : null,
      missingFields,
    };
  }

  trinketPurchaseReceipt(choice) {
    return require('./brain/trinket-purchase-settlement').receipt(this,choice);
  }

  combatGame(game) {
    const pool=require('./data/hdt-pool').observationForState(this);
    return pool?.activeMinionTypes.length?{...game,availableRaces:pool.activeMinionTypes}:game;
  }

  captureCombat() {
    // The hero-selection cleanup can emit MAIN_START_TRIGGERS at turn zero.
    // The first Battlegrounds combat is after the first recruit.
    if(this.turn===0)return;
    const me = this.humanPlayer();
    const bot = this.botPlayer();
    if (this.phase !== 'combat') {
      this.preCombatDeities = {
        player: _reqBrainDeityState().observedDeity(this),
        opponent: bot ? _reqBrainDeityState().observedDeity(this, bot) : null,
      };
      this.phase = 'combat';
      this.emit('phase', this.phase);
    }
    if (!me || !bot) return;
    const lobbyPlayers = this.opponents();
    let oppHero = null;
    for (const e of rowsOf(this)) {
      const t = e.tags;
      if (t.CARDTYPE === HERO && t.CONTROLLER === bot.playerId && t.ZONE === 'PLAY' && !isBob(e.cardId)) {
        if (!oppHero || e.id > oppHero.id) oppHero = e;
      }
    }
    if (!oppHero) return;
    const recruitDeity=this.preCombatDeities?.player;
    const opponentRecruitDeity=this.preCombatDeities?.opponent;
    this.combatCaptured = true;
    const player = this.buildSide(me.playerId, this.myHero(), true, this.entities.get(me.entityId));
    if(_reqBrainDeityState().deitySecrets(recruitDeity).length)player.deity=recruitDeity;
    const opponent = this.buildSide(bot.playerId, oppHero, false, this.entities.get(bot.entityId));
    if(_reqBrainDeityState().deitySecrets(opponentRecruitDeity).length)opponent.deity=opponentRecruitDeity;
    const oppPid = num(oppHero.tags.PLAYER_ID) || this.nextOpponentId;
    opponent.hero.playerId = oppPid;
    // 用排行榜实体上的血量（战斗副本的血量可能是初始值）
    const lb = lobbyPlayers.find(o => o.playerId === oppPid);
    if (lb) {
      opponent.hero.health = lb.health;
      opponent.hero.armor = lb.armor;
      opponent.hero.tier = lb.tier;
    }
    if (oppPid) {
      this.opponentBoards.set(oppPid, {
        turn: this.turn,
        observedAfterElimination: Number.isFinite(opponent.hero.health) && opponent.hero.health <= 0,
        heroCardId: oppHero.cardId,
        tier: opponent.hero.tier,
        board: opponent.board,
        heroPowers: opponent.heroPowers,
        auras: opponent.auras,
        globalInfo: opponent.globalInfo,
        deity:opponent.deity,
        combatSecrets: opponent.combatSecrets,
        combatSecretsUnknown: opponent.combatSecretsUnknown,
        trinkets: opponent.trinkets,
        questRewards: opponent.questRewards,
        questRewardEntities: opponent.questRewardEntities,
        questEntities: opponent.questEntities,
        handKnown: opponent.handKnown,
        globalInfoKnown: opponent.globalInfoKnown,
        globalInfoKnownFields: opponent.globalInfoKnownFields,
        missingFields: opponent.missingFields,
      });
    }
    const game = this.combatGame(this.game());
    const combat = { gameId: this.gameId, turn: this.turn, player, opponent, opponentPlayerId: oppPid, game };
    const combatIncome=this.recruitCombatIncome.filter(e=>e.context.gameId===this.gameId&&e.context.turn===this.turn-1);
    const winnersBread=this.recruitCombatBread.filter(e=>e.context.gameId===this.gameId&&e.context.turn===this.turn-1);
    this.lastCombat = { ...combat, ...combatAssociation(combat),...(combatIncome.length?{combatIncome}:{}),
      ...(winnersBread.length?{winnersBread}:{}) };
    this.emit('combat', this.lastCombat);
  }

  memoryContext() {
    return memoryContextForState(this);
  }

  capacityRules() {
    // The seven-slot rule is scoped to the recognized solo game mode. Hand
    // capacity comes from the current player entity, never a guessed default.
    if (this.parser.gameType !== 'GT_BATTLEGROUNDS') return null;
    const me = this.humanPlayer();
    const handMax = me && this.entities.get(me.entityId)?.tags?.MAXHANDSIZE;
    if (!Number.isInteger(handMax) || handMax <= 0) return null;
    const handSize=[...rowsOf(this)].filter(entity=>entity.tags?.CONTROLLER===me.playerId
      &&entity.tags?.ZONE==='HAND').length;
    if(handSize>handMax)return null;
    const boardSize = this.minionsOf(me.playerId, 'PLAY').length;
    if (boardSize > 7 || boardSize < 7 && this.parser.options?.list?.some(option =>
      option.error === 'REQ_MINION_CAP' && this.entities.get(option.entityId)?.tags?.CARDTYPE === 'MINION')) return null;
    return { boardMax: 7, handMax,
      rulesVersion: `solo-capacity-v1:${this.parser.gameType}:7:${handMax}`,
      sources: { board: 'supported-solo-mode-rule', hand: 'player.MAXHANDSIZE' },
      playerEntityId: me.entityId };
  }

  snapshot() {
   return withReadScope(this, () => {
    const scope = currentReadScope(this);
    const snapKey = `${this.gameId}:${this.turn}:${this.phase}:${this.parser?.gsPowerLines}:${this.parser?.ptlPowerLines}:${this.parser?.options?.seq}`;
    if (scope?.cachedSnapshot && scope.snapshotKey === snapKey) return scope.cachedSnapshot;
    const me = this.humanPlayer();
    const bot = this.botPlayer();
    const hero = this.myHero();
    const playerEnt = me ? this.entities.get(me.entityId) : null;
    const pt = playerEnt ? playerEnt.tags : {};
    const resourceState=projectCardState(playerEnt,{observation:{gameId:this.gameId,turn:this.turn,phase:this.phase,revision:this.parser.options?.seq,localPlayerId:me?.playerId,localPlayerEntityId:me?.entityId,memoryContext:memoryContextForState(this)}});
    const timewarpMarket = _reqDataSeason15Timewarp().readMarket(this);
    const r=resourceState.current.resources;
    const waitingForGold=this.recruitGoldAfterMarket?.gameId===this.gameId&&this.recruitGoldAfterMarket.missing.size>0;
    const gold = !timewarpMarket?.active && !waitingForGold && [r.RESOURCES,r.TEMP_RESOURCES,r.RESOURCES_USED].every(Number.isFinite)
      ? r.RESOURCES+r.TEMP_RESOURCES-r.RESOURCES_USED : null;
    const mine = me ? this.buildSide(me.playerId, hero, true, playerEnt) : {
      hero: null, board: [], hand: [], heroPowers: [], deity:_reqBrainDeityState().observedDeity(this),
    };
    const openingHeroDraft = this.turn <= 1 && require('./brain/season15/hero-draft').observe(this, mine.hero);
    const ownStart=this.turn%2===1&&['MAIN_READY','MAIN_START_TRIGGERS'].includes(this.entities.get(this.parser.gameEntityId)?.tags?.STEP);
    const shop = bot && (this.phase === 'recruit'||ownStart)
      ? [...rowsOf(this)]
        .filter(e => e.tags.CONTROLLER === bot.playerId && e.tags.ZONE === 'PLAY'
          && ['MINION', 'BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))
        .sort((a, b) => num(a.tags.ZONE_POSITION) - num(b.tags.ZONE_POSITION))
        .map(e => ({ ...this.toBoardEntity(e, false), cardType: e.tags.CARDTYPE,
          cost: e.tags.COST, frozen: e.tags.FROZEN === 1 ? true : e.tags.FROZEN === 0 ? false : null }))
      : [];
    const shopKey = shop.map(m => m.entityId).sort((a, b) => a - b).join(',');
    if (shopKey && shop.some(m => !this.seenShopEntities.has(m.entityId))) {
      this.shopVisitKeys.add(shopKey);
    }
    for (const m of shop) {
      if (m.cardType === 'MINION') this.shopSeen.add(m.cardId);
      if (!this.seenShopEntities.has(m.entityId)) {
        this.seenShopEntities.add(m.entityId);
        if (m.cardType === 'MINION') {
          this.shopCardCounts.set(m.cardId, (this.shopCardCounts.get(m.cardId) || 0) + 1);
        }
      }
    }
    const outSnap = {
      isBattlegrounds: this.isBattlegrounds,
      turn: this.turn,
      round: Math.ceil(this.turn / 2),
      phase: this.phase,
      ...(timewarpMarket ? { timewarpMarket } : {}),
      me: { ...mine, gold, resourceState, ...(waitingForGold?{recruitGoldRestoring:true}:{}), name: me ? me.name : null },
      ...(openingHeroDraft ? { openingHeroDraft } : {}),
      shop,
      shopFrozen: shop.length > 0 && shop.every(e => e.frozen === true),
      opponents: this.opponents(),
      nextOpponentId: this.nextOpponentId,
      heroChoices: this.heroChoices,
      game: this.game(),
      capacityRules: this.capacityRules(),
      lastCombat: this.lastCombat,
      result: this.result,
    };
    if (scope && !scope.snapshotKey) { scope.snapshotKey = snapKey; scope.cachedSnapshot = outSnap; }
    return outSnap;
   });
  }
}

module.exports = { BgState };
