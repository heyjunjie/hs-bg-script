'use strict';

const FORMS = new Map([['BG37_038', 1], ['BG37_038_G', 2]]);
const BUILD = 260747;
const SLOT = 'TAG_SCRIPT_DATA_NUM_1';
const GROSS = 'NUM_RESOURCES_SPENT_THIS_GAME';
const START = new Set(['MAIN_READY', 'MAIN_START_TRIGGERS']);
const { TEMPORARY_KEYWORD_MARKS } = require('../../data/temporary-keyword-marks');
const TEMPLE_FORMS = new Set(['BG37_312','BG37_312_G']);
const NECROMANCER_FORMS = new Set(['BG37_512','BG37_512_G']);
const NECROMANCER_MARKS = new Set(['BG37_512e', 'BG37_512e2']);
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
const ownTurn = turn => Number.isSafeInteger(turn) && turn > 0 && turn % 2 === 1;

function tagCounter(entry, tag, prev, value, {initial,source,game}, keywords) {
  const { cardId, tags } = entry;
  const gameTurn = game?.tags.TURN, gameStep = game?.tags.STEP;
  if (tags.CARDTYPE !== 'MINION' || tags.ZONE !== 'PLAY'
    || tags.DORMANT || tags.SILENCED || initial || source?.channel !== 'PowerTaskList'
    || game?.tags.BACON_IN_COMBAT_PHASE === 1 || !ownTurn(gameTurn)
    || prev === value || (tag !== SLOT && !keywords.includes(tag))) return null;
  const snapshot = entry.tagSnapshot;
  const before = prev ?? (tag !== SLOT && snapshot?.complete && !snapshot.hiddenAt
    && snapshot.cardId === cardId && ['public','local-known'].includes(snapshot.visibility) ? 0 : null);
  return { gameTurn, gameStep, before,
    keyword: tag === SLOT ? null : tag };
}

function tag(entry, key, prev, value, context, keywords) {
  if (!FORMS.has(entry.cardId)) return null;
  const observed = tagCounter(entry,key,prev,value,context,keywords);
  return observed && { ...observed, threshold:entry.tags.TAG_SCRIPT_DATA_NUM_3 };
}

function countPayment(entries, action, owner, playerEntityId, payments) {
  const gold = entries.filter(e => e.actionId === action.actionId && e.owner === owner
    && e.entityId === playerEntityId && e.primary && e.channel === 'PowerTaskList' && e.tag === GROSS);
  if (!gold.length || gold.some((e,i) => !nonnegative(e.prev) || !nonnegative(e.value)
    || e.value <= e.prev || i > 0 && gold[i-1].value !== e.prev)) return null;
  if (payments) payments.push(...gold);
  return gold.at(-1).value-gold[0].prev;
}

function expiry(keyword, evidence, entries, turn) {
  const removed = entries.find(e => e.sequence > keyword.sequence && e.entityId === keyword.entityId
    && e.cardId === keyword.cardId && e.owner === keyword.owner
    && e.tag === keyword.tag && e.prev === 1 && e.value === 0);
  if (removed?.spendKeywordObservation?.gameTurn === evidence.turn + 2 && START.has(removed.spendKeywordObservation.gameStep))
    return { keyword:keyword.tag, attachmentLine:keyword.line, status:'observed-expired', expiryLine:removed.line };
  return { keyword:keyword.tag, attachmentLine:keyword.line,
    status:turn > evidence.turn || removed ? 'expiry-unobserved' : 'pending-next-owner-turn' };
}

function paidCounters(state, owner, observationKey) {
  if ((state.parser?.clientBuild !== BUILD && state.parser?.clientBuild !== 258741) || !Number.isSafeInteger(owner)) return [];
  const ledger = state.parser.lifeResourceLedger(), playerEntityId = state.humanPlayer()?.entityId;
  if (ledger.lost) return [];
  const entries = ledger.events;
  const out = [];
  for (const counter of entries) {
    const proof = counter[observationKey];
    if (!proof || proof.keyword || counter.owner !== owner || !counter.taskBound || counter.actionId == null
      || !nonnegative(counter.prev) || !nonnegative(counter.value)) continue;
    const action = ledger.actions.find(e => e.actionId === counter.actionId && e.owner === owner && e.completed
      && e.channel === 'PowerTaskList' && e.completedAtSource?.line >= counter.line);
    if (!action || counter.line <= action.line) continue;
    const related = entries.filter(e => e.actionId === counter.actionId && e.entityId === counter.entityId
      && e.owner === owner && e.cardId === counter.cardId && e[observationKey]?.gameTurn === proof.gameTurn && e.taskBound);
    if (related.find(e => e.tag === SLOT) !== counter) continue;
    const counters = related.filter(e => e.tag === SLOT);
    if (counters.some((e,i) => (i > 0 && counters[i-1].value !== e.prev)
      || e[observationKey].threshold !== proof.threshold)) continue;
    const payments = [], paid = countPayment(entries, action, owner, playerEntityId, payments), limit = proof.threshold;
    if (!nonnegative(limit) || limit === 0 || counter.prev === 0 || counter.prev > limit || paid == null) continue;
    const running = limit - counter.prev + paid, firings = Math.floor(running / limit);
    const remaining = limit - running % limit;
    if (counters.at(-1).value !== remaining) continue;
    const evidence = { entityId:counter.entityId, cardId:counter.cardId, actionId:action.actionId, turn:proof.gameTurn,
      paidGold:paid, before:counter.prev, after:remaining, threshold:limit,
      ...(action.ordinarySpendKind ? {actionKind:action.ordinarySpendKind, actionEntityId:action.entityId, actionCardId:action.cardId} : {}) };
    out.push({ payments, counter, proof, action, related, entries, firings, evidence });
  }
  return out;
}

function observe(state, owner) {
  const out = [];
  for (const {payments, counter, related, entries, firings, evidence} of paidCounters(state,owner,'spendKeywordObservation')) {
    evidence.expectedKeywords = firings * FORMS.get(counter.cardId);
    const attributed = related.filter(e => e.spendKeywordObservation.keyword && e.spendKeywordObservation.before === 0 && e.value === 1
      && e.causes?.some(f => f.type === 'TRIGGER' && f.entityId === counter.entityId && f.cardId === counter.cardId && f.owner === owner));
    const grants = new Map();
    for (const event of attributed) {
      const payment = payments.findLast(p => p.sequence < event.sequence);
      if (!payment) continue;
      const spent = payment.value - payments[0].prev;
      const earned = Math.floor((evidence.threshold - evidence.before + spent) / evidence.threshold);
      if (grants.size < earned * FORMS.get(counter.cardId)) grants.set(event.tag,event);
    }
    const unique = [...grants.values()];
    out.push({ ...evidence, counterStatus:'confirmed', grantedKeywords:unique.map(e => expiry(e,evidence,entries,state.turn)),
      keywordStatus:evidence.expectedKeywords === unique.length?'confirmed':'identity-unobserved' });
  }
  return out;
}

function activationMarkMove(entry, tag, source, game) {
  return tag==='ZONE' && source?.channel==='PowerTaskList'
    && (NECROMANCER_MARKS.has(entry.cardId)||Object.hasOwn(TEMPORARY_KEYWORD_MARKS,entry.cardId))
    && game?.tags.BACON_IN_COMBAT_PHASE!==1 && ownTurn(game?.tags.TURN)
    ? {turn:game.tags.TURN,step:game.tags.STEP} : null;
}

function observeActivationMarks(state, owner) {
  const receipts={templeKeeperKeywords:[],facelessNecromancerReborn:[]};
  if((state.parser?.clientBuild!==BUILD&&state.parser?.clientBuild!==258741)||!Number.isSafeInteger(owner))return receipts;
  const ledger=state.parser.lifeResourceLedger();
  if(ledger.lost)return receipts;
  const moves=ledger.events.filter(e=>e.activationKeywordMove);
  for(const birth of moves){
    if(birth.value!=='PLAY'||birth.prev==='PLAY'||birth.owner!==owner)continue;
    const mark=state.entities.get(birth.entityId),target=state.entities.get(mark?.tags.ATTACHED);
    if(mark?.cardId!==birth.cardId||mark.tags.CONTROLLER!==owner||target?.tags.CONTROLLER!==owner
      ||target.tags.CARDTYPE!=='MINION'||target.tags.ZONE!=='PLAY')continue;
    const necromancer=NECROMANCER_MARKS.has(birth.cardId);
    const root=birth.causes?.findLast(f=>f.type==='POWER'&&f.entityId===mark.tags.CREATOR&&f.owner===owner
      &&(necromancer?NECROMANCER_FORMS.has(f.cardId):TEMPLE_FORMS.has(f.cardId)&&f.targetId===target.id));
    if(!root)continue;
    const removed=moves.find(e=>e.sequence>birth.sequence&&e.entityId===birth.entityId&&e.cardId===birth.cardId
      &&e.owner===owner&&e.prev==='PLAY'&&e.value!=='PLAY');
    const expired=removed?.activationKeywordMove.turn===birth.activationKeywordMove.turn+2
      &&START.has(removed.activationKeywordMove.step)&&['SETASIDE','REMOVEDFROMGAME','GRAVEYARD'].includes(removed.value);
    const keyword=necromancer?'REBORN':TEMPORARY_KEYWORD_MARKS[birth.cardId],actual=state.currentEntity(target).tags[keyword];
    const rows=necromancer?receipts.facelessNecromancerReborn:receipts.templeKeeperKeywords;
    rows.push({sourceId:root.entityId,sourceCardId:root.cardId,targetId:target.id,markId:birth.entityId,keyword,
      ...(necromancer?{discardedEntityId:root.targetId}:{}),
      status:expired?'observed-expired':removed||state.turn>=birth.activationKeywordMove.turn+2?'expiry-unobserved':'pending-next-owner-turn',
      ...(expired?{expiryLine:removed.line,keywordStillPresent:nonnegative(actual)?actual>0:null}:{})});
  }
  return receipts;
}

module.exports = { observe, tag, tagCounter, countPayment, paidCounters, FORMS, GROSS, TEMPORARY_KEYWORD_MARKS, NECROMANCER_MARKS, activationMarkMove, observeActivationMarks };
