'use strict';
const _reqHeroCurrentStats = () => require('./hero-current-stats');
const _reqDeityState = () => require('./deity-state');

// A loop is a sequence of separately observed, legal turns. This module never
// forecasts a future shop, generated card, combat result, or SendOption.
const ROUTES = Object.freeze({
  'pirate-dragon-spell-scaling': { core: 'BG27_005', spell: null, legacySpell: 'EBG_Spell_014' },
  'aberration-deity-spell-scaling': { core: 'BG36_108', cores:['BG36_108','BG36_111'], spell: null },
  'elemental-azerite-shop-scaling': { core:'BG28_707',cores:['BG28_707','BG28_707_G'],spell:null, payoffZone:'shop' },
  // The observed Elemental target is the retained absorption payoff.
  'elemental-arcane-absorption': { core: null, spell: 'BG35_911' },
  'observed-permanent-stat-growth': { core: null, spell: null },
  'observed-tribal-battlecry-growth': { recipients: 'tribalBattlecryExpected' },
  'observed-automatic-gem-growth': { recipients: 'automaticGemExpected' },
  'observed-battlecry-callback-growth': { recipients:'battlecryCallbacksExpected',callbacks:true },
  'observed-activate-stat-growth': { recipients: 'activationGrowthExpected', activation:true },
  'observed-hero-current-stat-growth': { recipients:'heroStatsExpected',heroPower:true },
  'observed-magnetic-base-growth': {magnetic:true},
  'observed-guide-spell-growth': {recipients:'guideSpellExpected'},
  'observed-quilboar-choose-one-growth': {recipients:'resourceGrowthExpected'},
});

const idOf = entity => entity?.id ?? entity?.entityId;
const growthRulesIdentity=(snapshot,context)=>snapshot.capacityRules?.rulesVersion||context.patch
  ?JSON.stringify({capacity:snapshot.capacityRules?.rulesVersion||null,patch:context.patch||null,mode:context.mode||null}):null;
const base = cardId => typeof cardId === 'string' ? cardId.replace(/_G$/, '') : '';
const stat = (entity, key) => {
  const value = entity?.tags?.[key] ?? entity?.[key === 'ATK' ? 'attack' : 'health'];
  return Number.isFinite(value) ? value : null;
};
const boardStats = board => (board || []).map(entity => ({
  entityId: idOf(entity), cardId:entity.cardId, attack: stat(entity, 'ATK'), health: stat(entity, 'HEALTH'),
})).filter(row => row.entityId != null && row.attack != null && row.health != null);
const sameAction = (a, b) => !!a && !!b && a.kind === b.kind
  && a.entityId === b.entityId && (a.target == null || a.target === b.target);
const firstIsLegal = (first, legal) => (legal || []).some(action => first.kind === action.kind
  && first.entityId === action.entityId
  && (first.optionIndex == null || first.optionIndex === action.optionIndex)
  && (first.target == null || action.target === first.target
    || (action.targets || []).includes(first.target)));

function isRouteCast(step,routeId){
  const route=ROUTES[routeId];
  if(route?.heroPower)return step.growthRouteIds?.includes(routeId)
    &&_reqHeroCurrentStats().growthRecipients(step).length>0;
  if(routeId==='observed-automatic-gem-growth')return step.kind==='play'&&step.growthRouteIds?.includes(routeId)
    &&step.automaticGemExpected?.status==='known'&&step.automaticGemExpected.sourceEntityId===step.entityId
    &&step.automaticGemExpected.sourceCardId===step.cardId&&step.automaticGemExpected.recipients?.length>0;
  if(route?.callbacks)return ['play','activate'].includes(step.kind)&&step.growthRouteIds?.includes(routeId)
    &&step.battlecryCallbacksExpected?.schemaVersion===1;
  if(route?.activation)return step.kind==='activate'&&step.growthRouteIds?.includes(routeId)
    &&step.activationGrowthExpected?.sourceEntityId===step.entityId
    &&step.activationGrowthExpected.sourceCardId===step.cardId&&step.activationGrowthExpected.recipients?.length>0
    &&(step.activation?.kind==='buff-friendly-minion'
      ||Boolean(step.seasonActivationExpected?.boardGems)
      ||step.activation?.kind==='demons-consume-tavern'
        &&step.consumeActivationExpected?.sourceEntityId===step.entityId
        &&step.consumeActivationExpected.sourceCardId===step.cardId
        &&step.consumeActivationExpected.selection==='deterministic'&&!!step.consumeActivationExpected.after
      ||step.activation?.kind==='replay-rally'&&!!step.rallyReplayExpected?.after
        &&step.rallyReplayExpected.sourceEntityId===step.entityId&&step.rallyReplayExpected.sourceCardId===step.cardId
        &&step.rallyReplayExpected.targetEntityId===step.target);
  if(step.kind!=='play')return false;
  if(route?.spell)return base(step.cardId)===route.spell;
  if(route?.core)return base(step.cardId)===route.legacySpell
    ||step.spellSource==='tavern'&&step.growthRouteIds?.includes(routeId);
  return step.growthRouteIds?.includes(routeId);
}

function observedGain(before, after, limits = null) {
  const current = new Map(boardStats(after).map(row => [row.entityId, row]));
  let delta = 0, compared = 0;
  for (const old of before || []) {
    const now = current.get(old.entityId);
    if (!now || old.attack == null || old.health == null || old.cardId&&old.cardId!==now.cardId) continue;
    const limit=limits?.find(row=>row.entityId===old.entityId);
    const attackGain=Math.max(0,now.attack-old.attack),healthGain=Math.max(0,now.health-old.health);
    delta += limit ? Math.min(attackGain,limit.attack)+Math.min(healthGain,limit.health)
      : now.attack + now.health - old.attack - old.health;
    compared++;
  }
  return compared ? Math.max(0, delta) : null;
}

function closedSaleProof(line,snapshot) {
 const proof=line.foundationProof;
 if(!proof?.closed||proof.steps?.length!==line.steps.length||proof.boardMax!==7
   ||!Number.isSafeInteger(proof.handMax)||proof.handMax<1||proof.handMax!==(snapshot.handMax??10)
   ||proof.initial?.gold!==snapshot.gold||proof.initial?.boardSize!==snapshot.board.length
   ||proof.initial?.handSize!==snapshot.hand.length)return false;
 let gold=proof.initial.gold;
 for(const step of proof.steps){
  if(!step.known||![step.cost,step.gainGold,step.gold,step.boardSize,step.handSize].every(Number.isFinite)
    ||step.cost<0||step.gold<0||step.boardSize<0||step.boardSize>proof.boardMax
    ||step.handSize<0||step.handSize>proof.handMax||gold-step.cost+step.gainGold!==step.gold)return false;
  gold=step.gold;
 }
 const last=proof.steps.at(-1);
 return line.board?.length===last.boardSize&&last.boardSize>=snapshot.board.length;
}
function routeLine(line, snapshot, {cardFor} = {}) {
  const magnetic=require('./magnetic-merge');
  const magneticCast=line?.steps?.at(-1);
  const magneticRecipients=magneticCast?.magneticExpected&&magnetic.observedBaseGrowth(magneticCast,snapshot,{cardFor});
  const magneticPrefix=line?.searchStatus==='model_boundary'&&magneticRecipients?.length
    &&line.growthRouteIds?.includes('observed-magnetic-base-growth');
  const guideCast=line?.steps?.at(-1),guide=guideCast?.guideSpellExpected;
  const guidePrefix=line?.searchStatus==='model_boundary'&&guide?.schemaVersion===1
    &&guide.scope==='known-prefix-only'&&guide.sourceEntityId===guideCast.entityId
    &&guide.sourceCardId===guideCast.cardId&&guide.targetId===guideCast.target
    &&guide.recipients?.some(r=>r.zone==='board')
    &&line.growthRouteIds?.includes('observed-guide-spell-growth');
  const quillCast=line?.steps?.at(-1),quill=quillCast?.resourceGrowthExpected?.quilboar;
  const quillPrefix=line?.searchStatus==='model_boundary'&&quill?.schemaVersion===1
    &&quill.scope==='known-prefix'&&quill.sourceEntityId===quillCast.entityId
    &&quill.sourceCardId===quillCast.cardId&&quill.recipients?.length>0
    &&line.growthRouteIds?.includes('observed-quilboar-choose-one-growth');
  if (!line || !Number.isFinite(line.score) || line.score <= 0
    || line.searchStatus !== 'complete'&&!magneticPrefix&&!guidePrefix&&!quillPrefix || !Array.isArray(line.steps)
    || !line.steps.length || line.steps.some(step => !(snapshot.engineLifecycle?['sell','buy','play','activate','heroPower']:['buy','play','heroPower']).includes(step.kind))
    || line.completion?.closed === false || line.completion?.obligations?.length
    || line.foundationProof?.closed === false) return null;
  if(line.steps.some(step=>step.kind==='sell')&&!closedSaleProof(line,snapshot))return null;
  const duration = line.estimatedDurationMs ?? line.durationMs;
  const timeFits=Number.isFinite(snapshot.remainingMs)?duration+600<=snapshot.remainingMs
    :snapshot.engineLifecycle&&(line.knownGrowthPrefix===true||magneticPrefix||guidePrefix||quillPrefix)&&duration<=6000
      &&!line.steps.some(step=>step.kind==='sell'||step.sacrificesFriendly);
  if (!Number.isFinite(duration) || duration<=0 || !timeFits
    || !firstIsLegal(line.steps[0], snapshot.legal)) return null;
  if(snapshot.engineLifecycle&&!snapshot.legal.some(a=>require('../actions').matchesLegalAction(line.steps[0],a)))return null;
  const routes=line.growthRouteIds||[],combined='observed-battlecry-callback-growth';
  for (const routeId of routes.includes(combined)?[combined,...routes.filter(r=>r!==combined)]:routes) {
    const route = ROUTES[routeId];
    if (!route) continue;
    const cast = line.steps.find(step => isRouteCast(step,routeId));
    if(routeId==='observed-guide-spell-growth'&&!['known-cast-chain','known-prefix-only'].includes(cast?.guideSpellExpected?.scope))continue;
    const boundRecipients=route.heroPower?_reqHeroCurrentStats().growthRecipients(cast)
      :route.callbacks?require('./battlecry-callback-receipt').growthRecipients(cast?.battlecryCallbacksExpected)
      :route.magnetic?magneticRecipients:route.recipients?retainedRecipients(cast?.[route.recipients]?.recipients)
      ?.filter(r=>routeId!=='observed-guide-spell-growth'||r.zone==='board'):null;
    const core = (snapshot.board || []).find(entity => route.activation?idOf(entity)===cast?.entityId
      :route.recipients||route.magnetic?boundRecipients?.some(r=>r.entityId===idOf(entity)&&r.cardId===entity.cardId)
      :route.core
      ? (route.cores||[route.core]).includes(base(entity.cardId))
        && !entity.tags?.SILENCED && !entity.silenced
        && (routeId!=='aberration-deity-spell-scaling'
          || cast?.spellGrowthExpected?.sources?.some(source=>source.entityId===idOf(entity)))
      : idOf(entity) === cast?.target);
    if (!core || !cast || !route.core&&!route.recipients&&!route.magnetic&&cast.target == null) continue;
    if(snapshot.engineLifecycle&&(line.steps.some(s=>s.kind==='sell'&&s.entityId===idOf(core))
      ||!line.board?.some(e=>idOf(e)===idOf(core)&&e.cardId===core.cardId)))continue;
    if (routeId === 'aberration-deity-spell-scaling'
      && (!_reqDeityState().deityReady(snapshot.deity)
        || cast.spellGrowthExpected?.deity?.playerEntityId !== snapshot.deity.playerEntityId
        || !cast.spellGrowthExpected?.sources?.some(source => source.entityId === idOf(core)))) continue;
    const source = [...(route.heroPower?snapshot.heroPowers||[]:[]),...(route.activation||route.callbacks&&cast.kind==='activate'?snapshot.board||[]:[]),...(snapshot.hand || []), ...(snapshot.shop || [])]
      .find(entity => idOf(entity) === cast.entityId
        && (!route.spell || base(entity.cardId) === route.spell)
        &&(!cast.cardId||entity.cardId===cast.cardId));
    if (!source) continue;
    if(route.payoffZone==='shop'&&!cast.shopGrowthExpected?.recipients?.length)continue;
    const recipients=route.recipients||route.magnetic?boundRecipients:route.payoffZone==='shop'?cast.shopGrowthExpected?.recipients||[]
      :routeId==='aberration-deity-spell-scaling'?(cast.spellGrowthExpected?.recipients||cast.spellGrowthExpected?.sources||[]):null;
    if(recipients?.some(r=>!Number.isFinite(r.attack)||!Number.isFinite(r.health)||r.attack<0||r.health<0))continue;
    const payoffBefore=recipients?(route.payoffZone==='shop'?snapshot.shop||[]:snapshot.board||[])
      .filter(e=>recipients.some(r=>r.entityId===idOf(e)&&r.cardId===e.cardId)):snapshot.board;
    const payoffAfter=route.payoffZone==='shop'?line.shop:line.board;
    const gain = observedGain(boardStats(payoffBefore), payoffAfter,recipients);
    if (gain == null || gain <= 0) continue;
    return { routeId, coreEntityId: idOf(core), coreCardId: core.cardId,
      sourceEntityId: cast.entityId,
      payoffZone:route.payoffZone||'board', payoffEntityId: cast.target, sourceZone: (snapshot.hand || []).some(e => idOf(e) === cast.entityId)
        ? 'hand' : route.heroPower?'heroPower':route.activation?'board':'shop', knownStatGain: gain, line };
  }
  return null;
}

function reconcileGrowthLoop(previous, snapshot, plan, {cardFor} = {}) {
  const reasons = [];
  if (!snapshot.gameId || !Number.isInteger(snapshot.round))
    return { intent: null, preferredPlan: null, reasons: ['identity-unknown'] };
  if(snapshot.engineLifecycle&&previous&&(previous.gameId!==snapshot.gameId
    ||previous.rulesVersion!==snapshot.rulesVersion||snapshot.round>previous.expiresRound))
    return {intent:null,preferredPlan:null,reasons:['identity-or-expiry-changed']};
  let intent = previous && previous.gameId === snapshot.gameId
    && snapshot.round <= previous.expiresRound ? { ...previous } : null;
  if (previous && !intent) reasons.push('game-or-window-changed');
  if (intent && !(snapshot[intent.coreZone||'board'] || []).some(e => idOf(e) === intent.coreEntityId
    && e.cardId === intent.coreCardId)) {
    intent = null;
    reasons.push('core-lost');
  }
  if (intent?.pendingObservation) {
    const gain = intent.pendingObservation.payoffZone==='shop'
      ? observedGain(intent.pendingObservation.shop,snapshot.shop,intent.pendingObservation.limits)
      : observedGain(intent.pendingObservation.board, snapshot.board,intent.pendingObservation.limits);
    if (gain != null && gain > 0) {
      intent.confirmedCycles = (intent.confirmedCycles || 0) + 1;
      intent.observedGains = [...(intent.observedGains || []), gain].slice(-3);
      if(snapshot.engineLifecycle)intent.expiresRound=snapshot.round+2;
      reasons.push('receipt-and-stat-gain-observed');
    } else reasons.push(gain == null ? 'stat-observation-unavailable' : 'receipt-without-attributable-gain');
    intent.pendingObservation = null;
  }
  // Survival decisions keep priority. No loop asks for blind refreshes.
  const safeWindow = snapshot.health > 10
    && (!Number.isFinite(snapshot.survivalTurns) || snapshot.survivalTurns >= 2);
  const combat = plan?.combatRerank;
  // A complete combat comparison is part of the selected score. A known
  // lethal-risk rejection cannot be overturned by a growth preference.
  const combatVeto = combat && !combat.skipped && combat.chosen === null;
  const rankedLines = (plan?.lines || []).map((line, index) => combat && !combat.skipped
    && Number.isFinite(combat.lines?.[index]?.total)
    ? { ...line, score:combat.lines[index].total } : line);
  const available = !combatVeto
    ? rankedLines.map(line => routeLine(line, snapshot,{cardFor})).filter(Boolean) : [];
  const selectedLine=rankedLines.find(line=>line.steps?.length===plan?.steps?.length
    &&line.steps.every((step,i)=>sameAction(step,plan.steps[i])))
    ||rankedLines.find(line=>!plan?.steps&&line.score===plan?.score)||plan;
  const immediate=require('./immediate-plan');
  // Continuing an unknown tail does not change the current first inputs.
  // Track their separately modeled, fully closed prefix without crediting
  // anything beyond it. A different target/action cannot borrow this proof.
  const selectedPrefix=selectedLine?.searchStatus==='model_boundary'&&available.find(({line})=>line.knownGrowthPrefix
    &&line.steps.length<selectedLine?.steps?.length
    &&line.steps.every((step,i)=>['kind','entityId','cardId','optionIndex','target','position','subOptionIndex','subOptionCardId']
      .every(key=>(step[key]??null)===(selectedLine.steps[i][key]??null))));
  for(const row of available)row.survivalComparison=immediate.compareImmediatePlans(row.line,selectedPrefix?.line||selectedLine,snapshot.board);
  const alreadySelected=row=>row.line.steps.length===selectedLine?.steps?.length
    &&row.line.steps.every((step,i)=>['kind','entityId','cardId','target','position','subOptionIndex','subOptionCardId']
      .every(key=>(step[key]??null)===(selectedLine.steps[i][key]??null)));
  // A shop buff pays off in combat only after a known purchase/deployment.
  // Low life removes future continuity credit, not executable current growth.
  const eligible=available.filter(row=>safeWindow||row.payoffZone==='board'&&(row.survivalComparison.preferred||alreadySelected(row)));
  const continuityRank=row=>{
    const repeated=intent?.routeId===row.routeId&&intent.coreEntityId===row.coreEntityId
      &&(intent.confirmedCycles||0)>0;
    return repeated?1:0;
  };
  eligible.sort((a,b)=>!safeWindow
    ?b.survivalComparison.chosen.value-a.survivalComparison.chosen.value||b.knownStatGain-a.knownStatGain
    :b.line.score-a.line.score||Number(alreadySelected(b))-Number(alreadySelected(a))
     ||continuityRank(b)-continuityRank(a)||b.knownStatGain-a.knownStatGain);
  const preferred = eligible.includes(selectedPrefix)&&selectedPrefix
    ||eligible[0] || null;
  if (!preferred) {
    reasons.push(combatVeto ? 'combat-rejected-all-lines'
      : safeWindow ? 'no-closed-observed-resource' : 'survival-priority');
    return { intent, preferredPlan: null, reasons, alternatives: [] };
  }
  const continuity = intent?.routeId === preferred.routeId && intent.coreEntityId === preferred.coreEntityId;
  // Preserve the chosen first input on equal terminal value. A route's gain
  // can be larger only because its first cast consumes a later automatic use.
  const currentScore=plan?.score??0;
  const promote = preferred===selectedPrefix|| (safeWindow?(plan?.firstAction&&!alreadySelected(preferred)
    ?preferred.line.score>currentScore+1e-5:preferred.line.score>=currentScore)
    :preferred.survivalComparison.preferred||alreadySelected(preferred));
  const nextIntent = {
    ...(snapshot.engineLifecycle?{strictReceipts:true,rulesVersion:snapshot.rulesVersion}:{}),
    gameId: snapshot.gameId, routeId: preferred.routeId,
    coreEntityId: preferred.coreEntityId, coreCardId: preferred.coreCardId,
    sourceEntityId: preferred.sourceEntityId, payoffEntityId: preferred.payoffEntityId,payoffZone:preferred.payoffZone,
    createdRound: continuity ? intent.createdRound : snapshot.round,
    expiresRound: snapshot.engineLifecycle&&continuity?intent.expiresRound:snapshot.round + 2, confirmedCycles: continuity ? intent.confirmedCycles || 0 : 0,
    observedGains: continuity ? intent.observedGains || [] : [],
    ...(snapshot.engineLifecycle?{receiptIds:continuity?intent.receiptIds||[]:[]}:{}),
    pendingObservation: continuity ? intent.pendingObservation || null : null,
  };
  reasons.push(promote ? preferred===selectedPrefix?'known-growth-prefix-tracked-with-selected-plan'
    :safeWindow?'closed-growth-cycle-selected':'immediate-growth-for-survival' : 'local-plan-higher');
  // A prefix of the already selected boundary line is tracking evidence,
  // not a competing plan. Returning it here discarded the planner's later
  // deployment/slot closure even though execution already observes the tail.
  return { intent:promote ? nextIntent : intent, trackingPlan:promote?preferred.line:null,
    preferredPlan: promote&&preferred!==selectedPrefix ? preferred.line : null, reasons,
    alternatives: available.map(row => ({ routeId: row.routeId, sourceZone: row.sourceZone,
      firstAction: row.line.steps[0], score: row.line.score, knownStatGain: row.knownStatGain,
      survivalComparison:row.survivalComparison })) };
}

function retainedRecipients(rows){return rows?.flatMap(r=>!r.retained?[r]:
 [r.retained.attack,r.retained.health].every(n=>Number.isSafeInteger(n)&&n>=0)&&r.retained.attack+r.retained.health>0
  ?[{...r,attack:r.retained.attack,health:r.retained.health}]:[]);}
function markGrowthLoopAction(intent, action, plan, board, round, shop=[]) {
  if (!intent || !action || !plan?.growthRouteIds?.includes(intent.routeId)
    || !sameAction(action, plan.steps?.[0])) return intent;
  const cast = plan.steps.find(step => isRouteCast(step,intent.routeId));
  if (!cast) return intent;
  const route=ROUTES[intent.routeId];
  const boardLimits=route?.heroPower?_reqHeroCurrentStats().growthRecipients(cast)
    :route?.callbacks?require('./battlecry-callback-receipt').growthRecipients(cast.battlecryCallbacksExpected).filter(r=>r.zone==='board')
    :route?.recipients?retainedRecipients(cast[route.recipients]?.recipients):intent.routeId==='aberration-deity-spell-scaling'
    ? cast.spellGrowthExpected?.recipients||cast.spellGrowthExpected?.sources : null;
  return { ...intent, pendingAction: {
    kind: action.kind, entityId: action.entityId, cardId:action.cardId??null,target: action.target ?? null,
    isCast: action.kind === cast.kind && action.entityId === cast.entityId,
    round, board: boardStats(board).filter(e=>!boardLimits||boardLimits.some(r=>r.entityId===e.entityId&&r.cardId===e.cardId)),
    ...(boardLimits?{limits:boardLimits.map(r=>({...r}))}:{}),
    ...(intent.payoffZone==='shop'?{shop:boardStats(shop).filter(e=>cast.shopGrowthExpected?.recipients?.some(r=>r.entityId===e.entityId&&r.cardId===e.cardId)),limits:cast.shopGrowthExpected.recipients.map(r=>({...r})),payoffZone:'shop'}:{}),
  } };
}

function prepareGrowthLoopAction(previous,action,snapshot,actionAttemptId,evidence){
  if(!actionAttemptId||!snapshot.gameId||!Number.isInteger(snapshot.round)||snapshot.phase!=='recruit'
    ||!evidence?.recipients?.length||!ROUTES[evidence.routeId])return previous;
  const route=ROUTES[evidence.routeId],zone=evidence.payoffZone||'board';
  // Receipt collection measures the current before/after gain even when a
  // bound aura's later retention is unknown. Planning still uses the retained
  // filter above; an observed current gain must not become permanent growth.
  const recipients=(evidence.routeId==='observed-guide-spell-growth'?evidence.recipients:retainedRecipients(evidence.recipients))
    // A known zero retained contribution is a temporary combat buff, not a
    // compounding loop. Its normal action receipt still observes the effect.
    .filter(r=>!(r.retained?.attack===0&&r.retained?.health===0))
    .map(r=>({...r,zone:r.zone||zone}));
  if(recipients.some(r=>!['board','hand','shop'].includes(r.zone)))return previous;
  const before=recipients.flatMap(r=>boardStats(snapshot[r.zone]).filter(e=>e.entityId===r.entityId&&e.cardId===r.cardId).map(e=>({...e,zone:r.zone})));
  if(new Set(recipients.map(r=>r.entityId)).size!==recipients.length
    ||before.length!==recipients.length
    ||recipients.some(r=>![r.attack,r.health].every(n=>Number.isSafeInteger(n)&&n>=0)
      ||!(snapshot[r.zone]||[]).some(e=>idOf(e)===r.entityId&&e.cardId===r.cardId))
    ||recipients.reduce((n,r)=>n+r.attack+r.health,0)<=0)return previous;
  let core=(snapshot.board||[]).find(e=>route.core?(route.cores||[route.core]).includes(base(e.cardId))
    :route.activation?idOf(e)===action.entityId:recipients.some(r=>r.entityId===idOf(e)&&r.cardId===e.cardId));
  let coreZone='board';
  if(!core&&(evidence.routeId==='observed-guide-spell-growth'||route.callbacks)){
    core=(snapshot.hand||[]).find(e=>recipients.some(r=>r.zone==='hand'&&r.entityId===idOf(e)&&r.cardId===e.cardId));coreZone='hand';
  }
  if(!core)return previous;
  const deity=evidence.deity;
  if(deity&&(!_reqDeityState().deityReady(snapshot.deity)
    ||snapshot.playerId!=null&&snapshot.deity.playerId!==snapshot.playerId
    ||['playerEntityId','playerId','cardId','dbfId','attack','health'].some(k=>snapshot.deity[k]!==deity.before[k])
    ||![deity.attack,deity.health].every(n=>Number.isSafeInteger(n)&&n>=0)))return previous;
  const continuity=previous?.gameId===snapshot.gameId&&previous.routeId===evidence.routeId
    &&previous.coreEntityId===idOf(core)&&previous.coreCardId===core.cardId;
  return {...(continuity?previous:{}),gameId:snapshot.gameId,rulesVersion:snapshot.rulesVersion??null,routeId:evidence.routeId,
    coreEntityId:idOf(core),coreCardId:core.cardId,coreZone,sourceEntityId:action.entityId,
    createdRound:continuity?previous.createdRound:snapshot.round,expiresRound:snapshot.round+2,
    strictReceipts:true,confirmedCycles:continuity?previous.confirmedCycles||0:0,
    observedGains:continuity?previous.observedGains||[]:[],receiptIds:continuity?previous.receiptIds||[]:[],
    pendingObservation:null,payoffZone:zone,pendingAction:{kind:action.kind,entityId:action.entityId,
      cardId:action.cardId,target:action.target??null,position:action.position??null,isCast:true,
      round:snapshot.round,turn:snapshot.turn,gameId:snapshot.gameId,contextVersion:snapshot.contextVersion,
      rulesVersion:snapshot.rulesVersion??null,playerId:snapshot.playerId??null,
      actionAttemptId,scope:evidence.scope||'deterministic-current-state-forecast',payoffZone:zone,
      ...(evidence.retention?{retention:evidence.retention}:{}),
      limits:structuredClone(recipients),recipientBefore:before,
      ...(deity?{deityExpected:structuredClone(deity)}:{}),
      owners:recipients.map(r=>({entityId:r.entityId,zone:r.zone,
        controller:(snapshot[r.zone]||[]).find(e=>idOf(e)===r.entityId)?.tags?.CONTROLLER??null})),
      board:before.filter(r=>r.zone==='board'),shop:before.filter(r=>r.zone==='shop')}};
}

function measureGrowthZones(pending,current){
 const entries=[],zones={};
 const measure=(zone,entityId,predicted,gain,valid)=>{
  const z=zones[zone]??={predictedStatGain:0,observedStatGain:null,expectedRecipients:0,observedRecipients:0,coverage:'partial'};
  z.predictedStatGain+=predicted;z.expectedRecipients++;
  if(valid){z.observedStatGain=(z.observedStatGain??0)+gain;z.observedRecipients++;}
  entries.push({zone,entityId,predictedStatGain:predicted,observedStatGain:valid?gain:null,observed:valid});
 };
 for(const limit of pending.limits){
  const old=pending.recipientBefore.find(r=>r.entityId===limit.entityId&&r.zone===limit.zone),
   row=(current[limit.zone]||[]).find(r=>idOf(r)===limit.entityId&&r.cardId===limit.cardId),
   owner=pending.owners.find(r=>r.entityId===limit.entityId&&r.zone===limit.zone)?.controller;
  const a=stat(row,'ATK'),h=stat(row,'HEALTH');
  const valid=!!old&&!!row&&owner!=null&&row.tags?.CONTROLLER===owner&&row.tags.CARDTYPE==='MINION'
    &&row.tags.ZONE===(limit.zone==='hand'?'HAND':'PLAY')&&[a,h,old.attack,old.health].every(n=>Number.isSafeInteger(n)&&n>=0);
  const gain=valid?Math.min(limit.attack,Math.max(0,a-old.attack))+Math.min(limit.health,Math.max(0,h-old.health)):0;
  measure(limit.zone,limit.entityId,limit.attack+limit.health,gain,valid);
 }
 if(pending.deityExpected){
  const e=pending.deityExpected,now=current.deity,valid=_reqDeityState().deityReady(now)
   &&['playerEntityId','playerId','cardId','dbfId'].every(k=>now[k]===e.before[k]);
  const gain=valid?Math.min(e.attack,Math.max(0,now.attack-e.before.attack))+Math.min(e.health,Math.max(0,now.health-e.before.health)):0;
  measure('deity',e.before.playerEntityId,e.attack+e.health,gain,valid);
 }
 for(const z of Object.values(zones))z.coverage=z.observedRecipients===z.expectedRecipients?'complete':'partial';
 const complete=entries.every(e=>e.observed),known=entries.filter(e=>e.observed),gain=known.length?known.reduce((n,e)=>n+e.observedStatGain,0):null;
 return {complete,gain,zones,entries};
}

function recordGrowthLoopReceipt(intent, action, receipt) {
  const pending = intent?.pendingAction;
  if (!pending || !sameAction(pending, action)) return intent;
  if(pending.actionAttemptId&&pending.actionAttemptId!==receipt.actionAttemptId)
    return {...intent,lastReceipt:'attempt-not-current'};
  const next = { ...intent, pendingAction: null };
  const observation=status=>({...next,lastReceipt:status,pendingObservation:null,lastObservation:{
    actionAttemptId:receipt.actionAttemptId,routeId:intent.routeId,kind:action.kind,sourceEntityId:action.entityId,
    cardId:action.cardId,coreEntityId:intent.coreEntityId,round:pending.round,
    payoffZone:pending.payoffZone||'board',scope:pending.scope||'legacy-unbounded',status,
    predictedStatGain:Array.isArray(pending.limits)?pending.limits.reduce((n,r)=>n+r.attack+r.health,0)+(pending.deityExpected?(pending.deityExpected.attack+pending.deityExpected.health):0):null,
    observedStatGain:null,actorConfidence:'unknown',...(pending.retention?{retention:pending.retention}:{}),
    ...(pending.limits?.some(r=>r.retained&&[r.retained.attack,r.retained.health].some(n=>n==null))
      ?{retainedStatGain:null,retainedGainStatus:'unverified',gainScope:'current-before-after-only'}:{}),
    ...(pending.awaitingLateEffect?{supersedesStatus:'effect-unconfirmed',originalReceiptPreserved:true}: {})}});
  if(intent.strictReceipts){
    if((pending.cardId??null)!==(action.cardId??null)||(pending.target??null)!==(action.target??null)
      ||pending.actionAttemptId&&(pending.position??null)!==(action.position??null)
      ||receipt.receiptLevel!=='sendOption'||!receipt.actionAttemptId)
      return pending.actionAttemptId?observation('identity-or-receipt-unconfirmed'):{...next,lastReceipt:'identity-or-receipt-unconfirmed'};
    if(intent.receiptIds?.includes(receipt.actionAttemptId))return {...next,lastReceipt:'duplicate-receipt'};
    next.receiptIds=[...(intent.receiptIds||[]),receipt.actionAttemptId].slice(-128);
  }
  if (receipt.result !== 'ok') return pending.actionAttemptId?observation('failed'):{ ...next, lastReceipt: 'failed' };
  if (pending.isCast) {
    if (receipt.effectStatus !== 'confirmed') {
      if(!pending.actionAttemptId)return { ...next, lastReceipt: 'effect-unconfirmed' };
      const result=observation('effect-unconfirmed'),current=receipt.growthSnapshot;
      // Preserve only a known sent attempt in its original recruit context.
      // An unconfirmed effect is not a completed receipt and is not deduped as one.
      if(current&&current.phase==='recruit'&&current.gameId===pending.gameId&&current.round===pending.round
        &&current.turn===pending.turn&&current.contextVersion===pending.contextVersion
        &&(current.playerId??null)===(pending.playerId??null)
        &&(current.rulesVersion??null)===pending.rulesVersion){
        result.pendingAction={...pending,awaitingLateEffect:true};result.receiptIds=intent.receiptIds||[];
      }
      return result;
    }
    if(pending.actionAttemptId){
      const current=receipt.growthSnapshot;
      if(!current||current.phase!=='recruit'||current.gameId!==pending.gameId||current.round!==pending.round
        ||current.turn!==pending.turn||current.contextVersion!==pending.contextVersion
        ||(current.playerId??null)!==(pending.playerId??null)
        ||(current.rulesVersion??null)!==pending.rulesVersion)return observation('observation-context-changed');
      if(pending.recipientBefore){
        const measured=measureGrowthZones(pending,current),{complete,gain}=measured;
        const out=observation(gain>0?complete?'observed':'partially-observed':gain==null?'stat-observation-unavailable':'no-complete-attributable-gain');
        Object.assign(out.lastObservation,{observedStatGain:gain,coverage:complete?'complete':'partial',zoneBreakdown:measured.zones,recipients:measured.entries});
        if(complete&&gain>0){out.confirmedCycles=(intent.confirmedCycles||0)+1;out.observedGains=[...(intent.observedGains||[]),gain].slice(-3);out.expiresRound=current.round+2;}
        return out;
      }
      const rows=current[pending.payoffZone||'board']||[],before=pending.payoffZone==='shop'?pending.shop:pending.board;
      const afterStats=boardStats(rows);
      const complete=before.length===pending.limits.length&&before.every(old=>afterStats.some(e=>e.entityId===old.entityId&&e.cardId===old.cardId))
        &&pending.owners.every(old=>old.controller!=null&&rows.some(e=>idOf(e)===old.entityId&&e.tags?.CONTROLLER===old.controller));
      const gain=observedGain(before,rows,pending.limits),result=observation(complete&&gain>0?'observed':gain==null?'stat-observation-unavailable':'no-complete-attributable-gain');
      result.lastObservation.observedStatGain=gain;result.lastObservation.coverage=complete?'complete':'partial';
      if(complete&&gain>0){result.confirmedCycles=(intent.confirmedCycles||0)+1;
        result.observedGains=[...(intent.observedGains||[]),gain].slice(-3);result.expiresRound=current.round+2;}
      return result;
    }
    return { ...next, lastReceipt: 'confirmed-awaiting-stat-observation',
      pendingObservation: { board: pending.board, round: pending.round,limits:pending.limits,
        ...(pending.payoffZone==='shop'?{shop:pending.shop,limits:pending.limits,payoffZone:'shop'}:{}) } };
  }
  return { ...next, lastReceipt: 'resource-acquired-awaiting-fresh-options' };
}

module.exports = { ROUTES,growthRulesIdentity, reconcileGrowthLoop, markGrowthLoopAction,prepareGrowthLoopAction,
  recordGrowthLoopReceipt, routeLine, observedGain };
