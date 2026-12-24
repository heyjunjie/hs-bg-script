'use strict';
const _reqSimulator = () => require('../simulator');
const _reqBoardValue = () => require('./board-value');
const _reqDeityState = () => require('./deity-state');
const _reqCombatResources = () => require('../engine/combat-resources');

// Combat strength of a planned board, measured by the battle simulator against
// the most recently seen boards of living opponents. The heuristic board value
// is uncalibrated utility; this gives the recruit planner a grounded signal of
// "does this change beat more of the lobby". Opponent boards are from earlier
// rounds, so absolute odds are optimistic; only differences between candidate
// boards of the same turn are used.

const { buildBattleInput, simulateSync } = _reqSimulator();
const { score } = require('../data/combat-score');
const { ForecastBudgetExceeded } = require('./decision-budget');
const crypto = require('crypto');
const { completedIterations, validOdds } = require('./combat-quality');
const combatSpellQuality = () => require('./season15/combat-spell-quality');

const NEXT_OPPONENT_WEIGHT = 2;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
}
const inputKey = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
// Retain the existing export, but never equate different keywords/card text
// identities/counters with a board that happens to have the same base stats.
const boardKey = board => inputKey(board);
const cacheScopes = new WeakMap();
function bindCache(cache, cards, simulate) {
  const engine = _reqSimulator().getEngine();
  const scope = [cards, cards.cache, cards.cacheDbfId, cards.cardsSource?.sha256, simulate, engine];
  const previous = cacheScopes.get(cache);
  if (!previous || scope.some((item, i) => item !== previous[i])) cache.clear();
  cacheScopes.set(cache, scope);
}
function usableResult(raw, simulations) {
  if (!raw || raw.complete === false || raw.aborted || raw.deadlineExceeded || raw.stoppedEarly
    || completedIterations(raw) !== simulations
    || (raw.simulationsRun != null && raw.simulationsRun !== simulations)) return false;
  const odds = { won: raw.wonPercent, tied: raw.tiedPercent, lost: raw.lostPercent };
  return validOdds(odds) && ['won', 'tied', 'lost'].every(k =>
    Math.abs(odds[k] - 100 * raw[k] / simulations) < 0.11)
    && ['averageDamageWon', 'averageDamageLost'].every(k => Number.isFinite(raw[k]) && raw[k] >= 0)
    && Number.isFinite(raw.lostLethalPercent) && raw.lostLethalPercent >= 0
    && raw.lostLethalPercent <= raw.lostPercent;
}

function opponentSide(record, info) {
  return {
    handAcquisitionRawHealth:Number.isSafeInteger(info?.health)&&info.health>=0?info.health:null,
    hero: { cardId: record.heroCardId, tier: info?.tier ?? record.tier ?? 1,
      health: info?.health ?? 30, armor: info?.armor ?? 0,
      healthKnown: Number.isFinite(info?.health) && Number.isFinite(info?.armor) },
    board: record.board || [],
    hand: [],
    // Opponent records do not save a hand. Preserve an observed incomplete
    // hand; no empty placeholder, including a legacy record, proves complete.
    handKnown: record.handKnown === false ? false : null,
    heroPowers: record.heroPowers || [],
    auras: record.auras || [],
    globalInfo: record.globalInfo || {},
    globalInfoKnown: record.globalInfoKnown,
    globalInfoKnownFields: record.globalInfoKnownFields,
    deity:record.deity??null,
    combatSecrets: record.combatSecrets || [],
    combatSecretsUnknown: record.combatSecretsUnknown || [],
    trinkets: record.trinkets || [],
    questRewards: record.questRewards || [],
    questRewardEntities: record.questRewardEntities,
    questEntities: record.questEntities || [],
  };
}

function projectedPlayer(self, board, projection, state, me, cards) {
  const virtualIds=new Map();let nextVirtualId=0;
  // The combat hand begins after unused recruit Spellcraft has expired.
  const combatHand=hand=>state.phase==='recruit'?require('../data/current-spellcraft').nextTurn({hand}).hand:hand;
  let observedHandContext;
  const handLayer=(entity,converted)=>{
    const undead=require('./undead-player-bonus'),marker=undead.boundHandLayer(entity);
    if(entity.currentUndeadPlayerBonus){
      if(marker)converted.currentUndeadPlayerBonus=structuredClone(marker);
      return;
    }
    const raw=state.entities?.get(entity.id??entity.entityId);
    if(entity.projectionOnly||raw?.cardId!==entity.cardId||raw.tags?.ZONE!=='HAND'||raw.tags.CONTROLLER!==me.playerId)return;
    const cardFor=id=>cards.getCard(id,false);
    observedHandContext??={gameId:state.gameId,turn:state.turn,phase:state.phase,playerId:me.playerId,
      undeadPlayerBonus:undead.observe(state,cardFor),typeModifiers:require('../data/current-effective-races').fromState(state)};
    const layer=undead.layerFor(raw,observedHandContext,cardFor);
    if(layer.status==='known')converted.currentUndeadPlayerBonus={schemaVersion:1,status:'bound',attack:layer.attack,health:layer.health,scope:'current-own-player-aura'};
  };
  const observeId=id=>{if(Number.isSafeInteger(id)&&id>nextVirtualId)nextVirtualId=id;};
  for(const id of state.entities?.keys?.()||[])observeId(id);
  for(const record of state.opponentBoards?.values?.()||[])for(const e of record.board||[])observeId(e.entityId??e.id);
  for(const e of [...board,...(projection?.hand||[])])observeId(e.entityId??e.id);
  const virtualId=key=>{if(!virtualIds.has(key))virtualIds.set(key,++nextVirtualId);return virtualIds.get(key);};
  const convert=(entity, modeled=false,hand=false)=>{
    const key=entity.id??entity.entityId,synthetic=modeled&&entity.projectionOnly===true&&typeof key==='string',
      counters=synthetic?(entity.tags?require('./planning-state').projectPlanningCounters([entity])[0]:structuredClone(entity)):null,
      converted=synthetic?{...counters,entityId:virtualId(key),...(entity.tags?{cardType:entity.tags.CARDTYPE,
        maxHealth:counters.health,health:Number.isSafeInteger(counters.damage)&&counters.damage>=0?counters.health-counters.damage:null,maxAttack:counters.attack,
        ...Object.fromEntries(require('../data/current-bonus-keywords').entriesForBuild(state.parser?.clientBuild)
          .map(([field,tag])=>[field,require('../data/observed-values').present(entity.tags[tag])]))}:{}),
        friendly:true,projectionOnly:true,projectionEntityKey:key}
        :entity.tags?state.toBoardEntity(entity,true):structuredClone(entity);
    // Model identities are private to this combat input. Do not fabricate a
    // client visibility snapshot or turn a virtual ID into an input actor.
    if(synthetic){
      delete converted.currentMinionEvidence;delete converted.currentCastEvidence;
      if(entity.tags?.CARDTYPE==='MINION'){
        const activity=require('../data/current-activity');
        converted.silenced=activity.read(entity,'SILENCED').value;
        converted.dormant=activity.read(entity,'DORMANT').value;
      }
    }
    if(converted.entityId==null) converted.entityId=entity.id;
    if(modeled&&entity.projectionOnly&&entity.tags?.CARDTYPE==='MINION'&&!hand){
      const binding=require('./spell-siphon').currentBattleScars(entity,me.playerId,id=>cards.getCard(id,false));
      if(binding){
        converted.currentCombatBattleScarsBinding={...structuredClone(binding),carrierEntityId:converted.entityId};
        converted.controller=entity.tags.CONTROLLER;
      }
    }
    if(modeled && Object.hasOwn(entity,'enchantments')) {
      if(!Array.isArray(entity.enchantments)) throw Error('unknown-projected-attachments');
      converted.enchantments=structuredClone(entity.enchantments);
    }
    // The completed recruit transition already applied gains and removals.
    // SDK initialization must not infer those same auras from missing marks.
    if(modeled&&!hand)converted.recruitBoardStatsAreTotals=true;
    if(modeled&&entity.magneticAttachments?.length){
      converted.enchantments=[...(converted.enchantments||[]),...entity.magneticAttachments.filter(e=>e.projectionOnly).map(e=>{
        const donor=cards.getCard(e.sourceCardId,false),dbf=donor?.enchantmentDbfId??donor?.tags?.UNKNOWN_2787,
          mark=dbf!=null?cards.getCard(dbf,false):null;
        if(!mark?.id)throw Error('unmodeled-projected-magnetic-enchantment');
        return {cardId:mark.id,originEntityId:donor.dbfId,projectionOnly:true,
          tagScriptDataNum1:e.attack,tagScriptDataNum2:e.health};
      })];
    }
    delete converted.currentUndeadPlayerBonus;
    if(hand)handLayer(entity,converted);
    const historyLayer=require('../data/history-self-scaling').boundLayer(entity);
    delete converted.currentHistorySelfScalingLayer;
    delete converted.currentHistorySelfScalingCreationParameters;
    if(historyLayer){
      converted.currentHistorySelfScalingLayer={...structuredClone(historyLayer),entityId:converted.entityId};
      if(entity.currentHistorySelfScalingCreationParameters)
        converted.currentHistorySelfScalingCreationParameters=structuredClone(entity.currentHistorySelfScalingCreationParameters);
    }
    const bait=require('./demon-bait-growth');
    if(bait.BATTLECRY_IDS.has(entity.cardId))converted.currentDemonBaitBattlecryDuration=entity.cardId==='BG35_150_G'?3:
      entity.tags?bait.battlecrySource(entity,{playerId:me.playerId},cards)?.duration??null:
      Object.hasOwn(entity,'currentDemonBaitBattlecryDuration')?entity.currentDemonBaitBattlecryDuration:entity.scriptDataNum1??null;
    return converted;
  };
  if(projection===undefined) return {...self,gameId:state.gameId,playerId:me.playerId,
    handAcquisitionRawHealth:Number.isSafeInteger(self.hero?.health)&&self.hero.health>=0?self.hero.health:null,board:board.map(e=>convert(e)),hand:combatHand(self.hand||[]).map(e=>convert(e,false,true))};
  if(projection?.schemaVersion!==1 || projection.scope!=='modeled-recruit-side'
    || projection.status!=='modeled' || !Array.isArray(projection.hand)) throw Error('unavailable-combat-projection');
  for(const [field,value] of Object.entries({gameId:state.gameId,turn:state.turn,
    playerId:me.playerId,stateRevision:state.parser?.options?.seq}))
    if(projection[field]!=null && projection[field]!==value) throw Error('stale-combat-projection');
  const ids=new Set(board.map(e=>String(e.id??e.entityId)));
  const hand=projection.hand.map(entity=>{
    const id=entity?.id??entity?.entityId;
    if(id==null || ids.has(String(id)) || typeof entity.cardId!=='string' || !entity.cardId
      || entity.unknown===true) throw Error('unknown-or-duplicate-projected-hand');
    ids.add(String(id));
    const definition=typeof cards.getCard==='function'?cards.getCard(entity.cardId,false):null,
      isMinion=definition?.type==='Minion'||entity.tags?.CARDTYPE==='MINION';
    if(typeof cards.getCard==='function' && !definition?.id)
      throw Error('unmodeled-projected-hand-card');
    if(isMinion&&entity.tags && (!Number.isFinite(entity.tags.ATK)
      || entity.tags.ATK<0 || !Number.isFinite(entity.tags.HEALTH) || entity.tags.HEALTH<=0))
      throw Error('unknown-projected-minion-stats');
    const converted=convert(entity,true,true);
    if(isMinion&&(!Number.isFinite(converted.attack)||converted.attack<0||!Number.isFinite(converted.health)||converted.health<0))
      throw Error('unknown-projected-hand-stats');
    return converted;
  });
  const player={...self,gameId:state.gameId,playerId:me.playerId,board:board.map(e=>convert(e,true)),hand:combatHand(hand)};
  if(Object.hasOwn(projection,'demonBaitInventory'))player.demonBaitInventory=structuredClone(projection.demonBaitInventory);
  for(const field of ['combatSecrets','combatSecretsUnknown'])
    if(Object.hasOwn(projection,field))player[field]=structuredClone(projection[field]);
  if(Object.hasOwn(projection,'deity')){
    if(!_reqDeityState().deitySecrets(projection.deity).length)throw Error('unknown-projected-deity');
    player.deity=structuredClone(projection.deity);
  }
  for(const field of ['heroPowers','trinkets','questEntities','questRewardEntities']) if(Object.hasOwn(projection,field)) {
    if(!Array.isArray(projection[field])) throw Error('unknown-projected-side-array');
    player[field]=structuredClone(projection[field]);
  }
  if(Object.hasOwn(projection,'questRewardEntities')) {
    if(player.questRewardEntities.some(e=>!e?.cardId)) throw Error('unknown-projected-quest-reward');
    player.questRewards=player.questRewardEntities.map(e=>e.cardId);
  }
  if(Object.hasOwn(projection,'rawHealth')){
    if(!Number.isFinite(projection.rawHealth)||projection.rawHealth<=0)throw Error('unavailable-combat-hero-health');
    player.hero={...player.hero,health:projection.rawHealth,healthKnown:true};
  }
  if(Object.hasOwn(projection,'armor')){
    if(!Number.isFinite(projection.armor)||projection.armor<0)throw Error('unavailable-combat-hero-armor');
    player.hero={...player.hero,armor:projection.armor};
  }
  if(Object.hasOwn(projection,'tier')) {
    if(!Number.isInteger(projection.tier)||projection.tier<1) throw Error('unknown-projected-tier');
    player.hero={...player.hero,tier:projection.tier};
  }
  if(Object.hasOwn(projection,'globalInfo')) {
    const partial=projection.globalInfoKnown===false&&require('./global-info-state').fields(projection).length>0;
    if(projection.globalInfoKnown!==true&&!partial || !projection.globalInfo || typeof projection.globalInfo!=='object'
      || Array.isArray(projection.globalInfo)) throw Error('unknown-projected-global-info');
    player.globalInfo=partial?{...self.globalInfo,...require('./global-info-state').select(projection)}:structuredClone(projection.globalInfo);
    player.globalInfoKnown=projection.globalInfoKnown;
    if(partial)player.globalInfoKnownFields=[...new Set([...(self.globalInfoKnownFields??[]),...require('./global-info-state').fields(projection)])];
  }
  player.handAcquisitionRawHealth=Number.isSafeInteger(player.hero?.health)&&player.hero.health>=0?player.hero.health:null;
  return player;
}

function bindCombatGemQuality(player, strength, cards) {
  if (!strength) return;
  const gem=cards.getCard?.('BG20_GEM',false),
    // The fixed initialization adds this reward again before combat. Feed
    // the observed total in its original, pre-reward coordinate.
    reward=(player.questRewardEntities||[]).filter(e=>(e.cardId??e.CardId)==='BG27_Reward_815').length,
    attack=strength.attack-(gem?.scriptNums?.[0]??gem?.tags?.TAG_SCRIPT_DATA_NUM_1)-reward,
    health=strength.health-(gem?.scriptNums?.[1]??gem?.tags?.TAG_SCRIPT_DATA_NUM_2)-reward;
  if(![attack,health].every(n=>Number.isSafeInteger(n)&&n>=0))return;
  player.globalInfo={...player.globalInfo,BloodGemAttackBonus:attack,BloodGemHealthBonus:health};
  player.globalInfoKnownFields=[...new Set([...(player.globalInfoKnownFields??[]),'BloodGemAttackBonus','BloodGemHealthBonus'])];
}

/**
 * @returns null when no opponent board is known yet; otherwise
 *   { opponents, score(boardEntities, deadline) -> number|null }
 */
function makeCombatScorer({ state, cards, simulate = simulateSync, simulations = 200, maxOpponents = 3,
  maxAgeTurns = 8, nextOpponentOnly = false, recentFallback = false, recruitContext = null, cache = new Map(), now = Date.now } = {}) {
  if (!state?.opponentBoards?.size || !cards || typeof state.buildSide !== 'function') return null;
  if (!Number.isSafeInteger(simulations) || simulations < 1) return null;
  const me = state.humanPlayer?.();
  if (!me) return null;
  const known = new Map((state.opponents?.() || []).map(o => [o.playerId, o]));
  const eligibleOpponent = (pid,record) => {
    const info = known.get(pid);
    if (!info) return false;
    if (!info.dead) return true;
    return pid===state.nextOpponentId && record.observedAfterElimination===true
      && record.tier===info.tier; // Ghost combat replaces the original hero with Kel'Thuzad.
  };
  const eligible = [...state.opponentBoards.entries()]
    .filter(([pid, r]) => eligibleOpponent(pid,r) && r.board?.length && r.turn<=state.turn && state.turn - r.turn <= maxAgeTurns)
    // The known next opponent first, then the most recently seen boards.
    .sort((a, b) => (b[0] === state.nextOpponentId) - (a[0] === state.nextOpponentId) || b[1].turn - a[1].turn);
  let records = eligible.filter(([pid]) => !nextOpponentOnly || pid===state.nextOpponentId).slice(0, maxOpponents);
  let alternate=nextOpponentOnly&&recentFallback
    ?eligible.find(([pid,r])=>pid!==state.nextOpponentId&&state.turn-r.turn<=2):null;
  let opponentFallback=null,comparisonBound=false;
  // Lock the actual comparison cohort for the baseline and every planned
  // line. A historical side supplies no model for next-opponent survival.
  const selectAlternate=reason=>{
    if(!alternate||opponentFallback||comparisonBound)return false;
    records=[alternate];
    simulations=Math.min(simulations,24);
    opponentFallback={reason,playerId:alternate[0],seenTurn:alternate[1].turn};
    return true;
  };
  // An aberration opponent with missing own Deity counters is not a zero-stat opponent.
  const deityUnknown=([,r])=>r.board.some(e=>cards.getCard?.(e.cardId,false)?.races?.includes('ABERRATION'))
    &&!r.board.some(e=>cards.getCard?.(e.cardId,false)?.mechanics?.includes('BACON_OLD_GOD'))
    &&!_reqDeityState().deitySecrets(r.deity).length;
  try {
    if(alternate&&deityUnknown(alternate))alternate=null;
    if(!records.length&&!selectAlternate('next-opponent-snapshot-unavailable'))return null;
    if(records.some(deityUnknown)&&!selectAlternate('next-opponent-deity-unobserved'))return null;
  }catch(_){return null;}
  let self;
  try { self = state.buildSide(me.playerId, state.myHero(), true, state.entities.get(me.entityId)); }
  catch { return null; }
  const game = typeof state.game === 'function' ? state.game() : null;
  const buildInputs=(player,iterationLimit)=>records.map(([pid,r])=>buildBattleInput(player,opponentSide(r,known.get(pid)),
    {turn:state.turn,simulations:Math.min(simulations,iterationLimit),maxMs:200,game,cards,availableRaces:recruitContext?.availableRaces}));
  let failure=null, precomputedRaw=null;
  const scoringPlayer = (board, projection) => {
    const player = projectedPlayer(self, board, projection, state, me, cards);
    const context = projection?.endTurnState ?? recruitContext;
    if (player.board.some(e => require('../engine/adapters/engine-hand-arrival-adapter').LAST_TAVERN_COPY_IDS.has(e.cardId))) {
      const last = context && require('./sdk-end-turn').lastEndTurnSpell(context, cards);
      player.globalInfo = {...player.globalInfo, LastTavernSpellCardId: last ?? null};
    }
    const ending = projection?.endTurnState;
    bindCombatGemQuality(player, Object.hasOwn(ending ?? {}, 'bloodGemStats') ? ending.bloodGemStats : recruitContext?.bloodGemStats, cards);
    return player;
  };
  const comparisonInputs = (player, iterationLimit=Infinity) => {
    try {
      return buildInputs(player,iterationLimit);
    } catch (error) {
      if (!error.message.startsWith('unknown-current-combat-input:opponentBoard:') || !selectAlternate(error.message)) throw error;
      return buildInputs(player,iterationLimit);
    }
  };
  const fail=(reason,observationBoundary=false)=>{failure={reason,...(observationBoundary?{observationBoundary:true}:{})};return null;};
  const evaluate = (board, deadline = Infinity, projection, resolvedEnding=null, iterationLimit=Infinity) => {
    // Hash exactly what this adapter supplies to the selected simulator, with
    // scenario order and weights. The time allowance is an execution budget,
    // not a different game state; only fully completed results are reusable.
    failure=null;
    let inputs, weights, k, ending=null, effectiveHealth=null, deityWeight=0, nextRecruitContext=null, goldCapContext=null;
    try {
      bindCache(cache, cards, simulate);
      if(recruitContext){
        ending=resolvedEnding??require('./combat-ending').projectCombatEnding(board,projection,recruitContext,cards,
          {allowBranches:true,maxSamples:simulations,forecastBudget:{now,deadline}});
        if(['admissible','enumerated','sampled'].includes(ending.status)){
          const branches=[];
          const sampled=ending.status==='sampled';
          // Split the existing simulation allowance across sampled inputs.
          const branchLimit=sampled?Math.floor(simulations/ending.branches.length):iterationLimit;
          for(const branch of ending.branches){
            const detail=evaluate(branch.board,deadline,branch.projection,branch,branchLimit);
            if(!detail)return null;
            branches.push(detail);
          }
          if(sampled||ending.status==='enumerated'){
            const weightKey=sampled?'sampleWeight':'probability',weights=ending.branches.map(b=>b[weightKey]),
              mean=read=>branches.reduce((n,b,i)=>n+weights[i]*read(b),0),
              vector=key=>branches[0][key].map((_,i)=>mean(b=>b[key][i])),range=read=>({min:Math.min(...branches.map(read)),max:Math.max(...branches.map(read))}),
              scenarios=branches[0].scenarios.map((scenario,i)=>{
                const lossProbability=mean(b=>b.scenarios[i].lossProbability);
                const lethalKnown=branches.every(b=>b.scenarios[i].lostLethalProbability!=null);
                return {...scenario,scope:sampled?'sampled-end-turn-opponent-simulation':'enumerated-end-turn-opponent-simulation',lossProbability,
                  ...(sampled?{iterations:branches.reduce((n,b)=>n+b.scenarios[i].iterations,0)}:{}),
                  effectiveHealth:branches.every(b=>b.scenarios[i].effectiveHealth===scenario.effectiveHealth)?scenario.effectiveHealth:null,
                  lostLethalProbability:lethalKnown?mean(b=>b.scenarios[i].lostLethalProbability):null,
                  // Damage is conditional on losing, rather than a uniform
                  // mean of per-world conditional damage values.
                  averageDamageLost:lossProbability>0?mean(b=>b.scenarios[i].lossProbability*b.scenarios[i].averageDamageLost)/lossProbability:0,
                  lossProbabilityRange:range(b=>b.scenarios[i].lossProbability),
                  lostLethalProbabilityRange:lethalKnown?range(b=>b.scenarios[i].lostLethalProbability):null,endTurnProbabilitiesKnown:!sampled};
              }),dividend=key=>({...branches[0][key],value:mean(b=>b[key].value),
                scenarioValues:branches[0][key].scenarioValues.map((_,i)=>mean(b=>b[key].scenarioValues[i])),
                scenarios:branches[0][key].scenarios.map((_,i)=>({status:sampled?'sampled-end-turn-expectation':'conditional-end-turn-expectation',
                  branches:branches.map((b,j)=>({[weightKey]:weights[j],detail:b[key].scenarios[i]}))})),
                certainty:sampled?'sampled-end-turn-estimate':'conditional-fixed-sdk-end-turn-expectation',actualGainConfirmed:false});
            return {value:mean(b=>b.value),scenarioScores:vector('scenarioScores'),combatScores:vector('combatScores'),scenarios,
              endTurnProjection:ending.evidence,retainedGrowth:dividend('retainedGrowth'),futureResources:dividend('futureResources'),
              conditionalCombatIncome:dividend('conditionalCombatIncome'),
              valueRange:range(b=>b.value),rangeBasis:sampled?'range across sampled end-turn inputs':'conditional simulation estimates; not confidence intervals',
              endTurnBranches:branches.map((b,i)=>({...b,[weightKey]:weights[i]})),
              selection:sampled?'sample-weighted-end-turn-estimate':'complete-fixed-sdk-end-turn-expectation',probabilitiesKnown:!sampled};
          }
          const selected=branches.reduce((a,b)=>a.value<=b.value?a:b),range=values=>({min:Math.min(...values),max:Math.max(...values)}),
            scenarios=selected.scenarios.map((scenario,i)=>({...scenario,scope:'admissible-end-turn-opponent-range',
              effectiveHealth:branches.every(b=>b.scenarios[i].effectiveHealth===scenario.effectiveHealth)?scenario.effectiveHealth:null,
              lossProbability:null,lostLethalProbability:null,averageDamageLost:null,
              lossProbabilityRange:range(branches.map(b=>b.scenarios[i].lossProbability)),
              lostLethalProbabilityRange:branches.every(b=>b.scenarios[i].lostLethalProbability!=null)
                ?range(branches.map(b=>b.scenarios[i].lostLethalProbability)):null,
              averageDamageLostRange:range(branches.map(b=>b.scenarios[i].averageDamageLost)),
              endTurnProbabilitiesKnown:false}));
          return {...selected,scenarios,endTurnProjection:ending.evidence,
            valueRange:range(branches.map(b=>b.value)),endTurnBranches:branches,
            rangeBasis:'conditional simulation estimates; not confidence intervals',
            selection:'minimum-complete-admissible-outcome',probabilitiesKnown:false};
        }
        if(ending.status!=='modeled')return fail('end-turn-projection:'+ending.reason,ending.status==='observation-boundary');
        board=ending.board;projection=ending.projection;
      }
      const player = scoringPlayer(board, projection);
      const endTurnState=projection?.endTurnState;
      if(player.hero?.healthKnown!==false&&Number.isFinite(player.hero?.health)&&Number.isFinite(player.hero.armor))
        effectiveHealth=player.hero.health+player.hero.armor;
      if(_reqDeityState().deityReady(player.deity))
        deityWeight=_reqBoardValue().deityAssetWeight(board,{...recruitContext,cards,playerId:me.playerId});
      inputs=comparisonInputs(player,iterationLimit);
      const side=inputs[0]?.playerBoard, clientBuild=inputs[0]?.gameState.clientBuild,
        mode=inputs[0]?.gameState.battlegroundMode, timewarpQuality=side&&combatSpellQuality().supported(inputs[0]),
        fixedSpellUse=side&&clientBuild===260747&&require('./season15/combat-produced-spells').supports(inputs[0]),
        survivingMission=side&&clientBuild===260747&&mode==='solo'
          &&side.board.some(({cardId})=>cardId==='BG30_103'||cardId==='BG30_103_G'),
        deferredShop=side&&clientBuild===260747&&require('./season15/combat-deferred-shop').supports(inputs[0]),
        retainedHandGrowth=side&&clientBuild===260747&&mode==='solo'&&side.player.handKnown===true
          &&_reqCombatResources().hasHandStatGrowth(side.board,side.player.hand,clientBuild),
        producedMinionUse=side&&clientBuild===260747&&mode==='solo'&&side.player.handKnown===true
          &&_reqCombatResources().hasHandProducer(side.board,side.player.trinkets,clientBuild);
      if(side&&(_reqCombatResources().hasBloodGemProducer(side.board,side.player.trinkets,clientBuild)
        ||timewarpQuality||retainedHandGrowth||deferredShop||fixedSpellUse||survivingMission||producedMinionUse)){
        const hand=projection?.hand??recruitContext?.hand??self.hand??[];
        nextRecruitContext={...recruitContext,...endTurnState,board,
          hand:retainedHandGrowth||fixedSpellUse||producedMinionUse?hand.map(unit=>{
            if(unit.tags)return unit;
            const entity=state.entities?.get(unit.entityId);
            return entity?.cardId===unit.cardId&&entity.tags.CONTROLLER===me.playerId&&entity.tags.ZONE==='HAND'
              ?state.currentEntity?.(entity)??entity:unit;
          }):hand,
          trinkets:projection?.trinkets??recruitContext?.trinkets??self.trinkets,
          questEntities:projection?.questEntities??recruitContext?.questEntities??self.questEntities,
          questRewardEntities:projection?.questRewardEntities??recruitContext?.questRewardEntities??self.questRewardEntities,
          gameId:state.gameId,turn:state.turn,phase:state.phase??recruitContext?.phase,playerId:me.playerId,
          handMax:side.player.handMax,
          maxTavernTier:recruitContext?.maxTavernTier??game?.maxTavernTier,
          bloodGemStats: endTurnState&&Object.hasOwn(endTurnState,'bloodGemStats')?endTurnState.bloodGemStats
            :recruitContext?.bloodGemStats??require('./gem-transfer-model').observedBloodGemStats(state,cards)};
        if(timewarpQuality||retainedHandGrowth||deferredShop||fixedSpellUse||survivingMission||producedMinionUse)Object.assign(nextRecruitContext,{
          globalInfo:require('./global-info-state').select(player),globalInfoKnown:true,
          mode,clientBuild,tier:player.hero.tier,cards,
        });
        if(deferredShop)nextRecruitContext.demonBaitInventory=projection?.demonBaitInventory
          ??recruitContext?.demonBaitInventory??self.demonBaitInventory;
      }
      if(inputs[0]?.gameState.clientBuild===260747&&side?.board.some(row=>_reqCombatResources().season15GoldCapTrigger(row.cardId))){
        const economy=require('./economy-investment');
        goldCapContext={
          goldCap:endTurnState&&Object.hasOwn(endTurnState,'goldCap')?endTurnState.goldCap
            :recruitContext?.goldCap??economy.observedGoldCap(state),
          observedRecruitBaseGold:recruitContext?.observedRecruitBaseGold
            ??state.snapshot?.()?.me?.resourceState?.current?.resources?.RESOURCES
            ??state.entities.get(me.entityId)?.tags?.RESOURCES??null,
          projectedRecruitBaseGold:endTurnState?.projectedRecruitBaseGold??recruitContext?.projectedRecruitBaseGold??null,
        };
      }
      comparisonBound=true;
      weights=records.map(([pid])=>pid===state.nextOpponentId?NEXT_OPPONENT_WEIGHT:1);
      k = `combat-input/v2:${inputKey({ gameId: state.gameId, turn: state.turn, weights,ending:ending?.evidence,deityWeight,effectiveHealth,
        opponents: records.map(([pid, r]) => ({ playerId: pid, seenTurn: r.turn })), inputs,
        ...(goldCapContext?{goldCapContext}:{}),
        nextRecruitUse:nextRecruitContext&&Object.fromEntries(['phase','handMax','boardMax','bloodGemStats','board','hand','trinkets','flags','globalInfo','globalInfoKnownFields',
          'temporaryHeroKeywords','questEntities','questRewardEntities','goldCap','observedRecruitBaseGold','projectedRecruitBaseGold','scheduledGold',
          'refreshEntity','freeRefreshCount','buyCost','demonBaitInventory','shopRaceBuffs','health','shop','tier','maxTavernTier']
          .map(key=>[key,nextRecruitContext[key]])),
        combatOutcomePending:projection?.endTurnState?.scheduledGold?.combatOutcomePending??recruitContext?.scheduledGold?.combatOutcomePending??[] })}`;
    } catch(error) { return fail(error instanceof ForecastBudgetExceeded?'timeout':'combat-input:'+error.message,error.sdkBoundary===true); }
    if (cache.has(k)) {
      const stored = cache.get(k);
      return typeof stored === 'number' ? { value: stored, scenarioScores: null } : stored;
    }
    const scenarioScores = [],scenarios=[],combatScores=[],retainedValues=[],retainedScenarios=[],resourceValues=[],resourceScenarios=[],incomeValues=[],incomeScenarios=[];
    const combatIncomeBank=projection?.endTurnState?.scheduledGold??recruitContext?.scheduledGold;
    for (const [scenario,input] of inputs.entries()) {
      if (now() >= deadline) return fail('timeout');
      let raw;
      try {
        const precomputed = precomputedRaw?.size ? precomputedRaw.get(inputKey(input)) : null;
        input.options.maxAcceptableDuration = Math.max(1, Math.min(200, deadline - now()));
        raw = precomputed ?? simulate(input, cards, { deadline,retentionTrace:effectiveHealth!=null,resourceTrace:effectiveHealth!=null });
      } catch(error) { return fail('combat-simulation:'+error.message,error.sdkBoundary===true); }
      const iterations=input.options.numberOfSimulations;
      if (!usableResult(raw, iterations)) return fail('incomplete-simulation');
      const next=records[scenario][0]===state.nextOpponentId;
      const lostLethal=effectiveHealth==null?null:raw.lostLethalPercent;
      scenarios.push({scope:'observed-opponent-simulation',gameId:state.gameId??null,turn:state.turn,
        opponentId:records[scenario][0],seenTurn:records[scenario][1].turn,
        ageRounds:Math.ceil(state.turn/2)-Math.ceil(records[scenario][1].turn/2),
        next,iterations,
        effectiveHealth, observedAfterElimination:records[scenario][1].observedAfterElimination===true,
        lossProbability:raw.lostPercent/100,lostLethalProbability:lostLethal==null?null:lostLethal/100,
        averageDamageLost:raw.averageDamageLost,calibrated:false});
      const combat=score({ won: raw.wonPercent, lost: raw.lostPercent,
        avgDamageWon: raw.averageDamageWon, avgDamageLost: raw.averageDamageLost,
        lostLethal });
      const retained=retainedDividend(effectiveHealth==null?null:raw.combatRetention,input,cards,iterations);
      const resources=resourceDividend(effectiveHealth==null?null:raw.combatResources,input,cards,iterations,deityWeight,nextRecruitContext,goldCapContext,{now,deadline});
      const income=next?require('./combat-outcome-income').conditionalDividend(
        combatIncomeBank,
        {won:raw.wonPercent/100,tied:raw.tiedPercent/100},
        {gameId:state.gameId,turn:state.turn,phase:state.phase,playerId:me.playerId})
        :{expectedGold:0,pendingCount:0,unpricedCount:combatIncomeBank?.combatOutcomePending?.length??0,
          basis:'historical-opponent-cannot-price-next-combat-income'},
        incomeValue=income?require('./value-ledger').goldUtility(income.expectedGold)*.8:0;
      incomeValues.push(incomeValue);incomeScenarios.push({...income,value:incomeValue,discount:.8,
        certainty:'conditional-observed-opponent-simulation',calibrated:false,currentGoldGain:0,actualGainConfirmed:false});
      combatScores.push(combat);retainedValues.push(retained.value);retainedScenarios.push(retained);
      resourceValues.push(resources.value);resourceScenarios.push(resources);
      // Recruit reranking weights the combat score by1.5. Divide here so the
      // separate one-cycle dividend is counted once on the board-value scale.
      // No growth-horizon multiplier and no overlap with Roaring/start buffs.
      scenarioScores.push(combat+(retained.value+resources.value+incomeValue)/1.5);
    }
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const mean=values=>values.reduce((sum,item,i)=>sum+weights[i]*item,0)/weightSum;
    const retainedValue=mean(retainedValues),resourceValue=mean(resourceValues);
    // The income belongs to the identified next combat, even when the board
    // comparison also includes historical sides.
    const incomeValue=incomeValues.reduce((sum,item)=>sum+item,0);
    const value=mean(combatScores)+(retainedValue+resourceValue+incomeValue)/1.5;
    const result = { value, scenarioScores,scenarios,combatScores,endTurnProjection:ending?.evidence??null,
      conditionalCombatIncome:{scenarioValues:incomeValues,value:incomeValue,
        scenarios:incomeScenarios,currentGoldGain:0,actualGainConfirmed:false},
      retainedGrowth:{value:retainedValue,scenarioValues:retainedValues,scenarios:retainedScenarios,
        owner:retainedScenarios.some(s=>s.scope==='selected-combat-original-recipients-and-attached-history')
          ?'selected-combat-original-recipients-and-attached-history':'selected-permanent-combat-original-recipients',
        unpriced:[...new Set(retainedScenarios.flatMap(s=>s.unpriced||[]))],
        certainty:'conditional-observed-opponent-simulation',actualGainConfirmed:false},
      futureResources:{value:resourceValue,scenarioValues:resourceValues,scenarios:resourceScenarios,
        owner:_reqCombatResources().resourceScope(inputs[0].playerBoard.board,inputs[0].playerBoard.player.hand,
         inputs[0].playerBoard.player.questRewards),
        certainty:'conditional-observed-opponent-simulation',actualGainConfirmed:false} };
    cache.set(k, result);
    return result;
  };
  return {
    get failure(){return failure;},
    get opponentFallback(){return opponentFallback;},
    get opponents(){return records.map(([pid,r])=>({playerId:pid,seenTurn:r.turn,size:r.board.length,next:pid===state.nextOpponentId}));},
    prepareBatchItems(boards = [], batchDeadline = now() + 1800) {
      if (recruitContext || !Array.isArray(boards) || !boards.length) return null;
      const items = [], seen = new Set();
      for (const board of boards) {
        if (now() >= batchDeadline) break;
        try {
          const player = scoringPlayer(board);
          const trace = player.hero?.healthKnown !== false && Number.isFinite(player.hero?.health)
            && Number.isFinite(player.hero?.armor);
          for (const input of comparisonInputs(player)) {
            const batchKey = inputKey(input);
            if (seen.has(batchKey)) continue;
            seen.add(batchKey);
            input.options.maxAcceptableDuration = Math.max(1, Math.min(200, batchDeadline - now()));
            items.push({ batchKey, input, retentionTrace: trace, resourceTrace: trace });
          }
          comparisonBound = true;
        } catch (_) { /* A board without usable observations is handled by the normal scoring path. */ }
      }
      if (!items.length) return null;
      return {
        items,
        apply(raws = []) {
          if (!precomputedRaw) precomputedRaw = new Map();
          for (let i = 0; i < items.length; i += 1) {
            if (usableResult(raws[i], simulations)) precomputedRaw.set(items[i].batchKey, raws[i]);
          }
        },
      };
    },
    score(board, deadline = Infinity, projection) { return evaluate(board, deadline, projection)?.value ?? null; },
    scoreDetail: evaluate,
  };
}

function resourceDividend(trace,input,cards,simulations,deityWeight,nextRecruitContext,goldCapContext,forecastBudget){
 const api=_reqCombatResources(),rewards=input.playerBoard.player.questRewards,
  refreshGift=api.hasFreeRefreshGift(input.playerBoard.board,rewards),
  handProducer=api.hasHandProducer(input.playerBoard.board,input.playerBoard.player.trinkets,input.gameState.clientBuild),
  shopGrowth=input.playerBoard.board.some(e=>api.SHOP_IDS.has(e.cardId)),baitStock=api.hasDemonBaitStock(input.playerBoard.board),
  scheduledDeathrattle=api.hasScheduledDeathrattle(input.playerBoard.board,input.playerBoard.player.hand),
  lockboxDeathrattle=api.hasLockboxDeathrattle(input.playerBoard.board,input.playerBoard.player.hand),
  current=input.gameState.clientBuild===260747&&input.gameState.battlegroundMode==='solo',
  clientBuild=current?input.gameState.clientBuild:null,
  handKnown=input.playerBoard.player.handKnown===true,
  handStatGrowth=handKnown&&api.hasHandStatGrowth(input.playerBoard.board,input.playerBoard.player.hand,clientBuild),
  handCapacityObserved=input.playerBoard.player.handMax!=null,
  deity=deityWeight>0?api.storedDeity(input.playerBoard.secrets):null,
  piper=current&&input.playerBoard.board.some(e=>api.season15TimewarpedPiperIds.has(e.cardId)),
  training=current&&require('../data/season15-demon-hunter-training').bind(input.playerBoard.player,cards),
  portal=current&&require('../data/season15-bloodfury').bind(input.playerBoard.player,cards),
  deferredShop=current&&require('./season15/combat-deferred-shop'),
  timewarpQuality=combatSpellQuality().supported(input);
 const hasDeferredShop=deferredShop&&deferredShop.supports(input);
 const otherResources=handProducer||refreshGift||shopGrowth||baitStock||deity||scheduledDeathrattle||handStatGrowth||lockboxDeathrattle;
 if(!otherResources&&!goldCapContext&&!training&&!portal&&!piper&&!timewarpQuality&&!hasDeferredShop)return {value:0,status:'not-applicable'};
 const missingTrace={value:0,status:'unmodeled',unpriced:['combat-production-quantity-or-current-hand-unbound']};
 if(trace?.schemaVersion!==1||trace.scope!==api.resourceScope(input.playerBoard.board,input.playerBoard.player.hand,rewards,clientBuild)||trace.actualGainConfirmed!==false
  ||trace.sourceSha256!==cards.cardsSource?.sha256||trace.iterations!==simulations
  ||!Array.isArray(trace.samples)||trace.samples.length!==simulations)return missingTrace;
 const goldCapacity=goldCapContext?require('./economy-investment').combatGoldCapCredit(trace.samples,
   input.playerBoard.board.flatMap(({entityId,cardId})=>{
    const trigger=api.season15GoldCapTrigger(cardId);
    return trigger?[{entityId,cardId,trigger}]:[];
   }),goldCapContext):null;
 const trainingOpportunity=training?require('../data/season15-demon-hunter-training').summarize(training,trace.samples):null;
 const portalOpportunity=portal?require('../data/season15-bloodfury').summarize(portal,trace.samples):null;
 const quality=timewarpQuality?combatSpellQuality().summarize(trace.samples,input):null,
  tavernUse=combatSpellQuality().tavernUse(nextRecruitContext,cards,trace.samples,quality?.tavernSpell),
  gemQualityOutcomes=quality?.bloodGem?combatSpellQuality().gemOutcomes(trace.samples,quality.bloodGem,api.isBloodGemKind):[],
  gemQualityUse=gemQualityOutcomes.length?conditionalBloodGemUse(nextRecruitContext,cards,gemQualityOutcomes,simulations,{qualityOnly:true}):null,
  qualityValue=tavernUse.value+(gemQualityUse?.value??0),
  qualityUnpriced=[...tavernUse.unpriced,...(gemQualityUse?.unpriced??[]),
   ...Object.entries(quality??{}).filter(([,row])=>row.status==='unmodeled').map(([family])=>`combat-${family}-quality-triggers-unbound`)],
  piperSamples=piper?trace.samples.map(sample=>sample.nextRecruitPossible===true?sample.piperQualityIncreases:[]):null,
  piperQuality=piperSamples?.every(Array.isArray)?{
   expectedAttack:piperSamples.flat().reduce((total,event)=>total+event.attack,0)/simulations,expectedHealth:0,
   samples:piperSamples,actualGainConfirmed:false,
  }:null,
  retainedGrowthUse=current&&handStatGrowth
   ?require('./season15/combat-recruit-hand').retainedGrowthUse(nextRecruitContext,cards,trace.samples,forecastBudget):null,
  deferredRefreshUse=hasDeferredShop?deferredShop.summarize(input,cards,trace.samples,nextRecruitContext):null,
  progressDetail={...(trainingOpportunity?{demonHunterTraining:trainingOpportunity}:{}),
   ...(portalOpportunity?{bloodfury:portalOpportunity}:{}),...(piperQuality?{timewarpedPiperQuality:piperQuality}:{}),
   ...(retainedGrowthUse?{heldGrowthUse:retainedGrowthUse}:{}),
   ...(deferredRefreshUse?{deferredRefreshUse}:{}),
   ...(quality?{timewarpQuality:{...quality,tavernUse,gemUse:gemQualityUse,value:qualityValue,actualGainConfirmed:false}}:{})};
 const independentValue=(goldCapacity?.value??0)+qualityValue+(retainedGrowthUse?.value??0)+(deferredRefreshUse?.value??0),
  independentUnpriced=[...qualityUnpriced,...(retainedGrowthUse?.unpriced??[]),...(deferredRefreshUse?.unpriced??[])];
 const unavailable={...missingTrace,...progressDetail,value:independentValue,
  ...(independentValue>0?{status:'modeled-partial',nextRecruitObservationRequired:true}:{}),
  ...(goldCapacity?{goldCapacity,currentGoldGain:0}:{}),unpriced:[...missingTrace.unpriced,...independentUnpriced]};
 const capacityUnpriced=goldCapacity&&goldCapacity.conditionalNextRecruitBaseGold===null;
 if(!otherResources)return {value:independentValue,status:capacityUnpriced||piper&&!piperQuality||independentUnpriced.length?'modeled-partial':'modeled-conditional',
   ...(goldCapacity?{goldCapacity}:{}),...progressDetail,currentGoldGain:0,nextRecruitObservationRequired:true,
   ...(capacityUnpriced||independentUnpriced.length?{unpriced:[...independentUnpriced,
    ...(capacityUnpriced?['combat-gold-cap-or-next-recruit-base-unobserved']:[])]}:{})};
 const attributedSubset=trace.samples.some(sample=>sample.nextRecruitPossible===true&&sample.resourceCoverage==='attributed-subset');
 const fixedSpellSamples=current?new Array(trace.samples.length):null;
 const producedMinionSamples=current?new Array(trace.samples.length):null;
 const growingOozeSamples=current?new Array(trace.samples.length):null;
 let count=0,butcheringCount=0,choiceSpells=0,goldenTouchSpells=0,mysticEssenceSpells=0,randomTavernSpells=0,fixedSpells=0,fixedRallySpells=0,minorTimewarpSpells=0,missionPrizes=0,bounties=0,spellcraftArrivals=0,
  missionTriples=0,growingOozes=0,invocationSpells=0,sampledTavernSpells=0,
  bloodGems=0,freeRefreshes=0,volumizerQualityValue=0,shopAttack=0,shopHealth=0,shopKnownEvents=0,baitStockValue=0;
 const deityIncrease={attack:0,health:0};
 const heldGrowth=new Map();
 let deityKnown=true,deityValue=0,scheduledGold=0,unknownScheduledDeathrattles=0;
 let lockboxUnits=0,lockboxGoldens=0,lockboxUnobserved=lockboxDeathrattle&&!handKnown;
 const drust=handKnown&&input.playerBoard.board.some(e=>e.cardId==='BG32_324'||e.cardId==='BG32_324_G'),
  butcheringUse=drust?conditionalButcheringUse(input,cards):null;
 const baitIncrements=[0,0,0],baitStockUnmodeledSources=new Map(),baitStockOpportunities=[],
  shopUnmodeledSources=new Map(),sources=new Map(),qualityOpportunities=[],bloodGemOutcomes=new Map(),
  unpriced=new Set(['random-identity-body-and-next-use','other-combat-resource-producers',...independentUnpriced]),
  initialIds=new Set([...input.playerBoard.board,...input.playerBoard.player.hand].map(e=>e.entityId));
 for(const [sampleIndex,sample] of trace.samples.entries()){
  if(refreshGift&&(!Number.isSafeInteger(sample.freeRefreshes)||sample.freeRefreshes<0))return unavailable;
  if(sample.nextRecruitPossible!==true)continue;
  if(lockboxDeathrattle&&handKnown){
   const chest=sample.lockbox;
   if(!chest?.known)lockboxUnobserved=true;
   else{
    lockboxUnits+=require('./spend-chest').lockboxDelta(chest);
    lockboxGoldens+=chest.retainedGolden;
   }
  }
  if(handStatGrowth){
   if(!Array.isArray(sample.retainedHandGrowth))return unavailable;
   for(const event of sample.retainedHandGrowth){
    const {entityId,cardId,sourceCardId,attack,health}=event,key=entityId+':'+cardId,
     growth=heldGrowth.get(key)??{entityId,cardId,attack:0,health:0,sourceCardIds:new Set()};
    growth.attack+=attack;growth.health+=health;growth.sourceCardIds.add(sourceCardId);
    heldGrowth.set(key,growth);
   }
  }
  if(deity){
   const gain=sample.deityIncrease;
   if(gain&&[gain.attack,gain.health].every(n=>Number.isSafeInteger(n)&&n>=0)){
    deityIncrease.attack+=gain.attack;
    deityIncrease.health+=gain.health;
    deityValue+=Math.sqrt((deity.attack+gain.attack)*(deity.health+gain.health))-Math.sqrt(deity.attack*deity.health);
   }else deityKnown=false;
  }
  if(refreshGift)freeRefreshes+=sample.freeRefreshes;
  if(scheduledDeathrattle){
   if(!Array.isArray(sample.scheduledDeathrattles))return unavailable;
   for(const trigger of sample.scheduledDeathrattles){
    if(trigger.amount===null){unknownScheduledDeathrattles++;continue;}
    scheduledGold+=trigger.amount;
   }
  }
  if(shopGrowth){
   if(!Array.isArray(sample.shopIncrements))return unavailable;
   for(const delta of sample.shopIncrements){
    if(!api.SHOP_IDS.has(delta.sourceCardId))return unavailable;
    if(delta.status==='unmodeled'){
     const reason=delta.reason??'current-shop-deathrattle-parameters-unobserved';unpriced.add(reason);
     shopUnmodeledSources.set(delta.sourceEntityId,{entityId:delta.sourceEntityId,cardId:delta.sourceCardId,reason});continue;
    }
    if(!Number.isSafeInteger(delta.attack)||!Number.isSafeInteger(delta.health))return unavailable;
    shopKnownEvents++;
    shopAttack+=delta.attack;shopHealth+=delta.health;
   }
  }
  if(baitStock){
   if(!Array.isArray(sample.baitStockIncrements))return unavailable;
   const increment=[0,0,0];
   for(const row of sample.baitStockIncrements){
    if(!api.BAIT_IDS.has(row.sourceCardId))return unavailable;
    if(row.status==='unmodeled'){
     const reason=row.reason??'demon-bait-battlecry-current-duration-unobserved';unpriced.add(reason);
     baitStockUnmodeledSources.set(row.sourceEntityId,{entityId:row.sourceEntityId,cardId:row.sourceCardId,reason});continue;
    }
    if(row.status!=='known'||row.delta?.length!==3||!row.delta.every(n=>Number.isSafeInteger(n)&&n>=0))return unavailable;
    for(let i=0;i<3;i++)increment[i]+=row.delta[i];
   }
   for(let i=0;i<3;i++)baitIncrements[i]+=increment[i];
   if(increment.some(n=>n>0)){
    const opportunity=conditionalBaitStockUse(input,cards,increment);
    baitStockValue+=opportunity.value/simulations;baitStockOpportunities.push(opportunity);
    if(opportunity.reason)unpriced.add(opportunity.reason);
   }
  }
  // An independent shop delta does not make an unseen hand/capacity known.
  if(!handKnown)continue;
  if(!Array.isArray(sample.resources)||new Set(sample.resources.map(e=>e.entityId)).size!==sample.resources.length)return unavailable;
  let attack=0,health=0,newGems=0;const qualityIds=[];
  for(const e of sample.resources){
   if(initialIds.has(e.entityId)||!api.matchesHandProducer(e,input.gameState.clientBuild)||!Number.isSafeInteger(e.entityId)||e.entityId<=0)return unavailable;
   sources.set(e.sourceCardId,(sources.get(e.sourceCardId)||0)+1/simulations);
   if(e.kind===api.MYSTIC_KIND){mysticEssenceSpells++;continue;}
   if(e.kind===api.BOUNTY_KIND){bounties++;continue;}
   if(api.isBloodGemKind(e.kind)){newGems++;continue;}
   if(e.kind===api.FIXED_SPELL_KIND||e.kind===api.FIXED_RALLY_SPELL_KIND||e.kind===api.INVOCATION_HAND_KIND){
    if(e.kind===api.FIXED_SPELL_KIND)fixedSpells++;
    else if(e.kind===api.FIXED_RALLY_SPELL_KIND)fixedRallySpells++;
    else invocationSpells++;
    if(fixedSpellSamples)(fixedSpellSamples[sampleIndex]??=[]).push(e);
    continue;
   }
   if(e.kind===api.MISSION_PRIZE_KIND){missionPrizes++;continue;}
   if(e.kind===api.MISSION_TRIPLE_REWARD_KIND){missionTriples++;continue;}
   if(e.cardId==='BG36_305'&&(e.kind===api.FIXED_RALLY_MINION_KIND||e.kind===api.FIXED_MINION_KIND)){
    growingOozes++;
    if(growingOozeSamples){
     const drop=growingOozeSamples[sampleIndex]??={arrivals:[],retainedHand:sample.retainedHand,growth:sample.retainedHandGrowth};
     drop.arrivals.push(e);
    }
    continue;
   }
   if(e.kind===api.LAST_TAVERN_COPY_KIND){
    if(e.cardId!==input.playerBoard.player.globalInfo.LastTavernSpellCardId)return unavailable;
    fixedSpells++;continue;
   }
   if(e.kind===api.SAMPLED_TAVERN_SPELL_KIND){
    sampledTavernSpells++;
    if(fixedSpellSamples)(fixedSpellSamples[sampleIndex]??=[]).push(e);
    continue;
   }
   if(e.kind===api.RANDOM_SPELL){
    if(e.resourceFamily==='spellcraft'){
     spellcraftArrivals++;
     unpriced.add('combat-produced-spellcraft-next-recruit-lifetime-unobserved');
    }else randomTavernSpells++;
    continue;
   }
   const c=cards.getCard(e.cardId,false);
   const butchering=e.kind==='drustfallen-butchering',choice=e.kind===api.CHOICE_KIND,goldenTouch=e.kind===api.PARROT_KIND,
    spell=c?.type==='Battleground_spell'||c?.type==='Spell';
   if(e.kind===api.TIMEWARP_MINOR_KIND&&spell){minorTimewarpSpells++;continue;}
   if(c?.set!=='Battlegrounds'||choice&&!c.mechanics?.includes('CHOOSE_ONE')
    ||(butchering?!require('./butchering').definition(c):goldenTouch?!spell:c.type!=='Minion'&&!(choice&&spell)))return unavailable;
   if(butchering){butcheringCount++;continue;}
   if(goldenTouch){goldenTouchSpells++;continue;}
   if(choice&&spell){choiceSpells++;continue;}
   count++;
   const projectedVolumizer=e.kind==='magnetic-volumizer'&&current&&nextRecruitContext&&sample.retainedHand;
   if(producedMinionSamples&&c.type==='Minion'&&(e.kind!=='magnetic-volumizer'||projectedVolumizer)){
    const drop=producedMinionSamples[sampleIndex]??={arrivals:[],retainedHand:sample.retainedHand,growth:sample.retainedHandGrowth};
    drop.arrivals.push(e);
   }
   if(e.kind==='magnetic-volumizer'&&!projectedVolumizer){
    const quality=require('./volumizer-first-use').retainedQuality(e,cards);
    if(quality){attack+=quality[0];health+=quality[1];qualityIds.push(e.entityId);}
    else unpriced.add('volumizer-current-global-quality-unobserved');
   }
  }
  if(newGems){
   const hand=sample.retainedGemHand??sample.hoggyBankHand,key=`${newGems}:${hand?.size}:${hand?.otherGems}:${hand?.handMax}`,
    outcome=bloodGemOutcomes.get(key)??{newGems,hand,count:0};
   outcome.count++;bloodGemOutcomes.set(key,outcome);bloodGems+=newGems;
  }
  if(attack||health){const opportunity=volumizerQualityUse(input,cards,attack,health);
   volumizerQualityValue+=opportunity.value/simulations;qualityOpportunities.push({...opportunity,entityIds:qualityIds,attack,health});
   if(!opportunity.hosts.length)unpriced.add('volumizer-next-use-host-unbound');
  }
 }
 const attributedCount=handProducer&&!handKnown?null:count/simulations,
  expectedCount=attributedSubset?null:attributedCount,unit=require('./minion-acquisition-native').unnamedAssetValue(1),
  quantityValue=attributedCount==null?null:unit*attributedCount,
  producedMinionUse=producedMinionSamples?.some(Boolean)
   ?require('./season15/combat-produced-minions').conditionalUse(nextRecruitContext,cards,producedMinionSamples,unit,forecastBudget):null,
  producedSpellOptions={chooseOne:choiceSpells/simulations,goldenTouch:goldenTouchSpells/simulations,
   ...(bounties?{bounty:bounties/simulations}:{}),
   ...(mysticEssenceSpells?{mysticEssence:mysticEssenceSpells/simulations}:{}),
   ...(randomTavernSpells||sampledTavernSpells?{randomTavern:(randomTavernSpells+sampledTavernSpells)/simulations}:{}),
   ...(missionPrizes?{darkmoonPrize:missionPrizes/simulations}:{}),
   ...(fixedSpells?{fixedDeathrattle:fixedSpells/simulations}:{}),
   ...(fixedRallySpells?{fixedRally:fixedRallySpells/simulations}:{}),
   ...(invocationSpells?{elementalInvocation:invocationSpells/simulations}:{}),
   ...(minorTimewarpSpells?{minorTimewarp:minorTimewarpSpells/simulations}:{})},
  pricedSpellCount=fixedSpells+fixedRallySpells+invocationSpells,
  fixedSpellUse=fixedSpellSamples&&(pricedSpellCount||sampledTavernSpells)
   ?require('./season15/combat-produced-spells').conditionalUse(nextRecruitContext,cards,fixedSpellSamples,quality?.tavernSpell,unit,forecastBudget,
    trace.samples.map(sample=>sample.retainedHand)):null,
  missionPrizeUse=missionPrizes
   ?require('./season15/brann-prize').retainedUse(nextRecruitContext,cards,trace.samples,unit,forecastBudget):null,
  producedSpellValue=(fixedSpellUse?.value??0)+(missionPrizeUse?.value??0)+unit*(producedSpellOptions.chooseOne+producedSpellOptions.goldenTouch+
   (producedSpellOptions.mysticEssence??0)+(producedSpellOptions.randomTavern??0)+pricedSpellCount/simulations
   +(producedSpellOptions.darkmoonPrize??0)+(producedSpellOptions.bounty??0)+(producedSpellOptions.minorTimewarp??0)),
  expectedButcheringSpells=handKnown?butcheringCount/simulations:null,
  butcheringValue=butcheringUse?butcheringUse.unit*expectedButcheringSpells:0,
  expectedFreeRefreshes=freeRefreshes/simulations,refreshUnit=0.1,refreshValue=expectedFreeRefreshes*refreshUnit,
  shopIncrement={attack:shopAttack/simulations,health:shopHealth/simulations},
  shopValue=shopGrowth?require('./shop-race-buff-ledger').refreshUseValue(shopIncrement.attack,shopIncrement.health):0,
  knownBaitStockIncrement=baitIncrements.map(n=>n/simulations),baitStockKnown=baitStockUnmodeledSources.size===0;
 if(refreshGift)unpriced.add('next-recruit-free-refresh-use-and-value-uncalibrated');
 const bloodGemUse=bloodGems?conditionalBloodGemUse(nextRecruitContext,cards,[...bloodGemOutcomes.values()],simulations):null;
 for(const reason of bloodGemUse?.unpriced??[])unpriced.add(reason);
 const bloodGemValue=bloodGemUse?.value??0;
 const tripleOption=missionTriples?require('./triple-reward').rewardOption('triple-discover',{
  tier:nextRecruitContext?.tier,maxTavernTier:nextRecruitContext?.maxTavernTier,
 }):null;
 const missionTripleReward=tripleOption?{...tripleOption,expectedCount:missionTriples/simulations,
  value:tripleOption.optionValue*missionTriples/simulations,currentGoldGain:0,actualGainConfirmed:false}:null;
 const growingOozeUse=growingOozeSamples?.some(Boolean)
  ?require('./season15/growing-ooze').retainedUse(nextRecruitContext,cards,growingOozeSamples,unit,forecastBudget):null;
 const growingOozeReward=growingOozes?{expectedCount:growingOozes/simulations,value:unit*growingOozes/simulations+(growingOozeUse?.value??0),
  ...(growingOozeUse?{use:growingOozeUse}:{}),actualGainConfirmed:false,scope:'conditional retained discard resource'}:null;
 if(handProducer&&!handKnown)unpriced.add('combat-production-quantity-or-current-hand-unbound');
 if(attributedSubset)unpriced.add('combat-unattributed-hand-producers');
 if(shopGrowth)unpriced.add('next-recruit-shop-selection-use-and-persistent-installation-unobserved');
 if(baitStock)unpriced.add('later-refresh-bait-slots-and-next-recruit-shop-buffs-unpriced');
 if(capacityUnpriced)unpriced.add('combat-gold-cap-or-next-recruit-base-unobserved');
 if(deity&&!deityKnown)unpriced.add('combat-stored-deity-result-unobserved');
 if(unknownScheduledDeathrattles)unpriced.add('combat-deathrattle-scheduled-gold-amount-unobserved');
 if(lockboxUnobserved)unpriced.add('combat-lockbox-countdown-or-reward-unobserved');
 if(heldGrowth.size&&!retainedGrowthUse)unpriced.add('combat-held-growth-next-recruit-use-unpriced');
 for(const reason of producedMinionUse?.unpriced??[])unpriced.add(reason);
 if(pricedSpellCount||sampledTavernSpells){
  if(!fixedSpellUse?.opportunities.length)unpriced.add('combat-fixed-spell-next-recruit-parameters-and-use-unpriced');
  for(const reason of fixedSpellUse?.unpriced??[])unpriced.add(reason);
 }
 if(minorTimewarpSpells)unpriced.add('combat-minor-timewarp-spell-next-recruit-use-unobserved');
 if(missionPrizes>(missionPrizeUse?.pricedCount??0))unpriced.add('combat-mission-darkmoon-prize-next-recruit-use-unpriced');
 if(missionTripleReward)unpriced.add('combat-mission-triple-reward-choices-unobserved');
 if(missionTripleReward&&!missionTripleReward.optionValue)unpriced.add('combat-mission-triple-reward-tier-unobserved');
 for(const reason of growingOozeUse?.unpriced??[])unpriced.add(reason);
 if(bounties)unpriced.add('combat-bounty-identity-and-next-recruit-use-unobserved');
 const deityDividend=deityKnown?deityValue*deityWeight/simulations:0;
 const expectedScheduledGold=scheduledGold/simulations,scheduledGoldValue=require('./value-ledger').goldUtility(expectedScheduledGold)*.8;
 const lockboxValue=lockboxUnobserved?0:lockboxUnits*unit/simulations;
 return {value:(quantityValue??0)+(producedMinionUse?.value??0)+volumizerQualityValue+independentValue+refreshValue+shopValue+baitStockValue+butcheringValue+producedSpellValue+deityDividend+bloodGemValue+scheduledGoldValue+lockboxValue
  +(missionTripleReward?.value??0)+(growingOozeReward?.value??0),quantityValue,qualityValue:volumizerQualityValue,qualityOpportunities,
  ...(goldCapacity?{goldCapacity,currentGoldGain:0}:{}),...progressDetail,
  ...(deity?{deityValue:deityDividend,expectedDeityIncrease:deityKnown?
   {attack:deityIncrease.attack/simulations,health:deityIncrease.health/simulations}:null,deityValueBasis:'surviving-combat-stored-deity-increment'}:{}),
  ...(producedSpellValue?{producedSpellOptions,producedSpellValue}:{}),
  ...(fixedSpellUse?{fixedSpellUse}:{}),
  ...(missionPrizeUse?.opportunities.length?{missionPrizeUse}:{}),
  ...(producedMinionUse?{producedMinionUse}:{}),
  ...(missionTripleReward?{missionTripleReward}:{}),...(growingOozeReward?{growingOozeReward}:{}),
  ...(spellcraftArrivals?{expectedSpellcraftArrivals:spellcraftArrivals/simulations}:{}),
  ...(bloodGemUse?{expectedBloodGems:bloodGems/simulations,bloodGemUse,bloodGemValue}:{}),
  ...(input.playerBoard.board.some(e=>e.cardId==='BG32_324'||e.cardId==='BG32_324_G')?{
   expectedButcheringSpells,butcheringValue,butcheringUse}:{}),
  status:piper&&!piperQuality||independentUnpriced.length||fixedSpellUse?.unpriced.length||producedMinionUse?.unpriced.length||shopUnmodeledSources.size||baitStockUnmodeledSources.size
   ||handProducer&&!handKnown||attributedSubset||!deityKnown||unknownScheduledDeathrattles||lockboxUnobserved||capacityUnpriced
   ||missionTripleReward||growingOozeReward
   ?'modeled-partial':'modeled-conditional',expectedCount,unit,sourceCounts:[...sources],iterations:simulations,
  ...(attributedSubset?{resourceCoverage:'attributed-subset',attributedExpectedCount:attributedCount}:{}),
  ...(scheduledDeathrattle?{expectedScheduledGold,scheduledGoldValue,unknownScheduledDeathrattles,currentGoldGain:0}:{}),
  ...(lockboxDeathrattle?{lockboxValue,expectedChestGoldens:lockboxUnobserved?null:lockboxGoldens/simulations}:{}),
  ...(handStatGrowth?{expectedHeldGrowth:[...heldGrowth.values()].map(({attack,health,sourceCardIds,...target})=>
   ({...target,attack:attack/simulations,health:health/simulations,sourceCardIds:[...sourceCardIds]}))}:{}),
  ...(refreshGift?{expectedFreeRefreshes,refreshValue,refreshUnit,refreshValueBasis:'bounded-uncalibrated-option-prior'}:{}),
  ...(shopGrowth?{shopIncrement,shopValue,shopValueStatus:shopUnmodeledSources.size?(shopKnownEvents?'modeled-partial':'unmodeled'):'modeled-conditional',
   ...(shopUnmodeledSources.size?{shopUnmodeledSources:[...shopUnmodeledSources.values()]}:{}),
   shopValueBasis:'existing-uncalibrated-conditional-future-shop-weight',shopValueCalibrated:false,actualGainConfirmed:false}:{}),
  ...(baitStock?{knownBaitStockIncrement,expectedBaitStockIncrement:baitStockKnown?knownBaitStockIncrement:null,baitStockKnown,
   baitStockValue,baitStockOpportunities,baitStockUnmodeledSources:[...baitStockUnmodeledSources.values()],
   baitStockValueBasis:'existing-bounded-feed-option-marginal-first-refresh',baitStockValueCalibrated:false,actualGainConfirmed:false}:{}),
  conditions:['observed-opponent-scenario','actual-selected-SDK-producer-trigger',
   ...(baitStock?['next-recruit-refresh-and-current-demon-retained']:[]),
   ...(handKnown&&handProducer?[handCapacityObserved?'observed-current-hand-capacity':'assumed-sdk-default-hand-capacity','still-held-after-combat']:[]),
   'player-survives-combat'],
  unpriced:[...unpriced],nextRecruitObservationRequired:true};
}

function conditionalBloodGemUse(context,cards,outcomes,simulations,{qualityOnly=false}={}){
 const result={value:0,opportunities:[],unpriced:[],
  scope:qualityOnly?'conditional combat gem quality on retained gems and current targets'
   :'conditional marginal use of new combat-retained gems; current quality and retained targets only',actualGainConfirmed:false};
 if(!Number.isSafeInteger(context?.handMax)||context.handMax<=0)return {...result,unpriced:['combat-blood-gem-hand-capacity-unbound']};
 if(!context.bloodGemStats)return {...result,unpriced:['combat-blood-gem-quality-unobserved']};
 const expired=require('./hero-current-stats').expireTurnEffects({...context,cards},{cards});
 if(expired.status!=='modeled')return {...result,unpriced:expired.unknown};
 if(expired.startEvents?.length)return {...result,unpriced:['combat-blood-gem-next-recruit-start-effects-unbound']};
 const ctx={...expired.nextState,resourceGemQualityAdjustment:null},cardFor=id=>cards.getCard(id,false),
  quality=require('./hand-gem-strength').inspect(ctx,cardFor);
 if(quality.status!=='known')return {...result,unpriced:quality.reasons};
 const evaluate=_reqBoardValue().evaluateBoardTempo,baseline={tempo:evaluate(ctx.board,ctx)},
  estimate=require('./activation-gem-payout').primaryUseEstimate,uses=new Map();
 const quote=(count,attack=0,health=0)=>{
  const key=`${count}:${attack}:${health}`;
  if(!uses.has(key))uses.set(key,estimate(ctx,count,{attack:quality.strength.attack+attack,health:quality.strength.health+health},
   baseline,{cardFor,gem:true,currentRecruit:false}));
  return uses.get(key);
 };
 for(const {newGems,hand,count,attack,health} of outcomes){
  if(!hand||hand.handMax!==ctx.handMax||!Number.isSafeInteger(hand.otherGems)||hand.otherGems<0
   ||hand.size>ctx.handMax||newGems+hand.otherGems>hand.size){
   result.unpriced.push('combat-blood-gem-retained-hand-unbound');continue;
  }
  const total=hand.otherGems+newGems;
  if(qualityOnly&&!total){
   result.unpriced.push('combat-blood-gem-next-recruit-use-unobserved');continue;
  }
  const existing=quote(qualityOnly?total:hand.otherGems),withNew=quote(total,attack,health),probability=count/simulations,
   marginalValue=Math.max(0,withNew.value-existing.value);
  if(!withNew.targetEntityIds.length)result.unpriced.push('combat-blood-gem-retained-target-unbound');
  result.value+=probability*marginalValue;
  result.opportunities.push({probability,newGems,otherGems:hand.otherGems,handSize:hand.size,handMax:ctx.handMax,
   targetEntityIds:withNew.targetEntityIds,existingUseValue:existing.value,combinedUseValue:withNew.value,marginalValue,
   ...(hand.coverage?{resourceCoverage:hand.coverage}:{}),
   ...(qualityOnly?{attack,health}:{})});
 }
 result.unpriced=[...new Set(result.unpriced)];
 return {...result,strength:quality.strength};
}

function conditionalButcheringUse(input,cards){
 // Value an actual retained spell under the same future-use prior formerly
 // used for the coarse count. A current type pair indicates a sacrifice
 // and another beneficiary. The next recruit still owns all costs/stats.
 const {board,player}=input.playerBoard,engine=_reqSimulator().getEngine();
 const targets=board.filter(entity=>engine.effectiveTribes?.bound&&entity.dormant!==true&&entity.health>0
  &&engine.effectiveTribes.read(entity,player,input.gameState.anomalies||[],cards)?.some(r=>r===engine.Race.UNDEAD||r===engine.Race.ALL));
 return {unit:targets.length>=2?.5:0,currentTargets:targets.map(entity=>entity.entityId),
  scope:'conditional use of retained Butchering; no projected recruit growth',calibrated:false};
}

function conditionalBaitStockUse(input,cards,increment){
 const hero=input.playerBoard.player,stock=hero.demonBaitInventory,
  opportunity={value:0,increment:[...increment],actualGainConfirmed:false};
 if(!increment[0])return {...opportunity,reason:'bait-stock-first-refresh-increment-empty'};
 if(!stock)return {...opportunity,reason:'current-feed-stock-unobserved'};
 const engine=_reqSimulator().getEngine(),
  hosts=input.playerBoard.board.filter(e=>engine.effectiveTribes?.bound&&e.dormant===false&&e.health>0&&Number.isFinite(e.attack)&&Number.isFinite(e.maxHealth)
   &&engine.effectiveTribes.read(e,hero,input.gameState.anomalies||[],cards).some(r=>r===engine.Race.DEMON||r===engine.Race.ALL));
 if(!hosts.length)return {...opportunity,reason:'bait-stock-next-use-demon-unbound'};
 const expected={context:{playerId:stock.owner},attackLowerBound:2,healthLowerBound:2,
  recipients:hosts.map(e=>({id:e.entityId,cardId:e.cardId,attack:e.attack,health:e.maxHealth,
   keywords:Object.fromEntries(['DIVINE_SHIELD','WINDFURY','REBORN','TAUNT','VENOMOUS','POISONOUS'].map((key,i)=>[
    key,e[['divineShield','windfury','reborn','taunt','venomous','poisonous'][i]]]))}))},
  option=require('./demon-bait-growth').option,
  before=option({...expected,countLowerBound:Math.min(3,stock.queue[0])},cards),
  after=option({...expected,countLowerBound:Math.min(3,stock.queue[0]+increment[0])},cards);
 if(!before||!after)return {...opportunity,reason:'bait-stock-growth-value-unavailable'};
 return {...opportunity,value:Math.max(0,after.value-before.value),hosts:hosts.map(e=>e.entityId),
  currentStockEntityId:stock.entityId,currentFirstStock:stock.queue[0],pricedFirstStock:Math.min(3,stock.queue[0]+increment[0]),
  scope:'conditional marginal feed growth at the first future refresh; no current stats, shop identities or later-slot price'};
}

function volumizerQualityUse(input,cards,attack,health){
 // Only the incremental quality of the newly produced, still-held resources
 // is owned here. Printed bodies, first-use increments and current inventory
 // keep their separate owners. A future magnetic opportunity is not Options.
 const board=input.playerBoard.board,hero=input.playerBoard.player,
  engine=_reqSimulator().getEngine(),
  hosts=board.filter(e=>engine.effectiveTribes?.bound&&e.dormant===false&&e.health>0&&Number.isFinite(e.attack)&&Number.isFinite(e.maxHealth)
   &&engine.effectiveTribes.read(e,hero,input.gameState.anomalies||[],cards).some(r=>r===engine.Race.MECH||r===engine.Race.ALL));
 return conditionalVolumizerQualityUse(board,hosts,attack,health,{cards,turn:input.options?.turn});
}
function conditionalVolumizerQualityUse(board,hosts,attack,health,context){
 const evaluate=_reqBoardValue().evaluateBoardValue,baseline=evaluate(board,context).tempo;
 let value=0;
 for(const host of hosts){const next=board.map(e=>e!==host?e:e.tags
   ?{...e,tags:{...e.tags,ATK:e.tags.ATK+attack,HEALTH:e.tags.HEALTH+health}}
   :{...e,attack:e.attack+attack,maxAttack:e.maxAttack+attack,health:e.health+health,maxHealth:e.maxHealth+health}),
  tempo=evaluate(next,context).tempo;
  if(Number.isFinite(tempo)&&Number.isFinite(baseline))value=Math.max(value,(tempo-baseline)*.5);
 }
 return {value,hosts:hosts.map(e=>e.entityId??e.id),discount:.5,scope:'conditional incremental quality use on a retained current Mech; no first-use growth, base body, repeated horizon or execution authority'};
}

function retainedDividend(trace,input,cards,simulations){
 const unavailable={value:0,status:'unmodeled'};
 if(!['cthun-awakening-original-recipients','selected-permanent-combat-original-recipients','selected-combat-original-recipients-and-attached-history'].includes(trace?.scope)||trace.actualGainConfirmed!==false
  ||trace.sourceSha256!==cards.cardsSource?.sha256||trace.iterations!==simulations
  ||!Array.isArray(trace.samples)||trace.samples.length!==simulations)return unavailable;
 const originals=new Map(input.playerBoard.board.map(e=>[e.entityId,e])),expected=new Map(),unpriced=new Set(),
  keywords=new Map(),slots=new Map();let value=0;
 for(const sample of trace.samples){
  for(const reason of sample.unpriced||[])unpriced.add(reason);
  if(sample.nextRecruitPossible!==true)continue;
  for(const gain of sample.retainedSlots||[]){
   const {entityId,cardId,slot,before,after}=gain,unit=originals.get(entityId);
   if(unit?.cardId!==cardId||unit['scriptDataNum'+slot]!==before)continue;
   const key=entityId+':'+slot,row=slots.get(key)??{entityId,cardId,slot,before,expectedIncrease:0};
   row.expectedIncrease+=(after-before)/simulations;
   slots.set(key,row);
  }
  for(const gain of sample.keywordRecipients||[]){
   if(originals.get(gain.entityId)?.cardId!==gain.cardId)continue;
   const row=keywords.get(gain.entityId)||{entityId:gain.entityId,cardId:gain.cardId,probabilities:{}};
   for(const keyword of gain.keywords)row.probabilities[keyword]=(row.probabilities[keyword]??0)+1/simulations;
   keywords.set(gain.entityId,row);
  }
  for(const gain of sample.recipients){const original=originals.get(gain.entityId);
   if(original?.cardId!==gain.cardId)continue;
   const marginal=_reqBoardValue().projectedBodyIncrement(original,gain.attack,gain.health,{cards,boardSize:originals.size});
   if(marginal==null)continue;value+=marginal*.5/simulations;
   const previous=expected.get(gain.entityId)||{entityId:gain.entityId,cardId:gain.cardId,attack:0,health:0};
   previous.attack+=gain.attack/simulations;previous.health+=gain.health/simulations;expected.set(gain.entityId,previous);
  }
 }
 return {value,status:unpriced.size?'partially-modeled-conditional':'modeled-conditional',scope:trace.scope,unpriced:[...unpriced],
  iterations:simulations,recipients:[...expected.values()],firstBattle:trace.firstBattle,
  ...(slots.size?{retainedSlots:[...slots.values()]}:{}),
  ...(keywords.size?{keywordRecipients:[...keywords.values()]}:{}),
  conditions:['observed-opponent-scenario','actual-sdk-gain-to-original-recipient',
   trace.scope==='selected-combat-original-recipients-and-attached-history'
    ?'permanent-effect-or-original-attached-global-history-layer':'intrinsic-permanent-or-active-retention-provider','player-survives-combat'],
  nextRecruitObservationRequired:true};
}

// Choice evaluation reuses exactly the production battle scorer. Compare the
// same board/hand with and without the new passive, so the known reward body's
// value remains owned by discovery deployment instead of being paid twice.
function makeTrinketChoiceOpportunity({state,cards,context,choice,deadline=Date.now()+1000}={}){
 if(choice?.cardId!=='BG35_MagicItem_740'||(context.trinkets||[]).some(e=>e.cardId===choice.cardId))return null;
 const id=choice.id??choice.entityId,card=cards?.getCard?.(choice.cardId,false),
  attack=card?.tags?.TAG_SCRIPT_DATA_NUM_1,health=card?.tags?.TAG_SCRIPT_DATA_NUM_2;
 if(!Number.isSafeInteger(id)||!Number.isSafeInteger(attack)||!Number.isSafeInteger(health))return null;
 const scorer=makeCombatScorer({state,cards,simulations:24,maxOpponents:1});
 if(!scorer)return null;
 const trinket={entityId:id,cardId:choice.cardId,scriptDataNum1:attack,scriptDataNum2:health},
  initial={...context,stateRevision:state.parser?.options?.seq},project=require('./planning-state').projectCombatState;
 return (board,hand)=>{
  const node={...initial,board,hand,steps:[]},base=project(node,initial),
   after=project({...node,trinkets:[...(initial.trinkets||[]),trinket]},initial),
   beforeScore=scorer.scoreDetail(board,deadline,base),afterScore=scorer.scoreDetail(board,deadline,after);
  if(!beforeScore||!afterScore)return null;
  return {value:1.5*(afterScore.value-beforeScore.value),status:'modeled-conditional',
   combatDelta:1.5*(afterScore.combatScores[0]-beforeScore.combatScores[0]),
   retainedGrowthDelta:afterScore.retainedGrowth.value-beforeScore.retainedGrowth.value,
   futureResourcesDelta:afterScore.futureResources.value-beforeScore.futureResources.value,
   retainedGrowth:{value:afterScore.retainedGrowth.value,owner:afterScore.retainedGrowth.owner,
    recipients:afterScore.retainedGrowth.scenarios[0]?.recipients||[],
    certainty:afterScore.retainedGrowth.certainty,nextRecruitObservationRequired:true},
   opponents:scorer.opponents,iterations:24,deathrattleStats:{attack,health},
   scope:'same-terminal-board-with-and-without-offered-trinket',actualGainConfirmed:false};
 };
}

module.exports = { retainedDividend, makeCombatScorer, makeTrinketChoiceOpportunity, boardKey, conditionalVolumizerQualityUse };
