'use strict';
const _modUtil = require('node:util');
const _reqThresholdKeywords = () => require('./threshold-keywords');
const _reqTripleReward = () => require('./triple-reward');
const powerActivity=require('../data/current-hero-power');
const { copyEligibility, copyAcquisition } = require('./copy-eligibility');
const POWER = 'BG31_HERO_005p';
const KEYS = ['TAUNT', 'DIVINE_SHIELD', 'VENOMOUS', 'POISONOUS', 'REBORN', 'WINDFURY', 'STEALTH'];
const BOUNDARY = 'zerek-summoned-copy-requires-fresh-state';

function observedTarget(target, playerId) {
  const t = target?.tags;
  return target?.cardId && t?.CARDTYPE === 'MINION' && t.CONTROLLER === playerId
    && t.ZONE === 'PLAY' && Number.isInteger(t.ZONE_POSITION) && t.ZONE_POSITION > 0
    && Number.isFinite(t.ATK) && t.ATK >= 0 && Number.isFinite(t.HEALTH) && t.HEALTH > 0
    && Number(t.DAMAGE || 0) === 0 && !t.CANT_BE_TARGETED_BY_HERO_POWERS;
}
function expectation(power, target, ctx, cost, cards) {
  if (!observedTarget(target, ctx.playerId)) return null;
  if (copyEligibility(target,cards).golden == null) return null;
  const merge=copyAcquisition({ ...target, id: 'zerek-new-copy' },ctx,cards).completes
    ?summonedMerge(power,target,ctx,cards):null;
  if(merge&&merge.status!=='modeled')return null;
  const threshold=_reqThresholdKeywords(),state=threshold.knownState(threshold.inspect(target,ctx));
  return { powerEntityId: power.id, targetEntityId: target.id, targetCardId: target.cardId,
    playerId: ctx.playerId, powerCost: cost, attack: target.tags.ATK, health: target.tags.HEALTH,
    premium: Number(target.tags.PREMIUM || 0), tier: target.tags.TECH_LEVEL ?? null,
    keywords: Object.fromEntries(KEYS.map(k => [k, !!target.tags[k]])),...(state?{thresholdShield:state}:{}),...(merge?{triple:merge.expected}:{}) };
}
function summonedMerge(power,target,ctx,cards){
 const copy=require('./minion-copy'),life=require('./hero-current-stats'),incoming=copy.projectSummonedCopy(target,{source:power,
  entityId:`zerek-copy:${power.id}:${target.id}`,controller:ctx.playerId,position:ctx.board.length+1}),layered={...ctx,flags:{...ctx.flags}};
 copy.projectCopiedAbilities(target,incoming,ctx,cards);
 copy.applyCopiedLayers(layered,incoming,target.id,{stats:life.temporaryStatMarks(ctx),keywords:life.temporaryKeywordMarks(ctx)});
 return _reqTripleReward().forecastGeneratedTriple(target.cardId,layered,cards,{scope:'zerek-copied-summon',
  sourceEntityId:power.id,sourceCardId:POWER,targetEntityId:target.id,owner:ctx.playerId,incoming});
}
function targetMatches(target, expected) {
  const threshold=_reqThresholdKeywords();
  return !!(observedTarget(target, expected?.playerId) && target.id === expected.targetEntityId
    && target.cardId === expected.targetCardId && target.tags.ATK === expected.attack
    && target.tags.HEALTH === expected.health && Number(target.tags.PREMIUM || 0) === expected.premium
    && KEYS.every(k => !!target.tags[k] === expected.keywords[k])
    &&(!expected.thresholdShield||_modUtil.isDeepStrictEqual(expected.thresholdShield,threshold.knownState(threshold.inspect(target)))));
}
function actionStillValid(state, action) {
  const expected = action.zerekCopyExpected, playerId = state.humanPlayer()?.playerId;
  const raw=state.entities.get(action.entityId),power=raw&&(state.currentEntity?.(raw)??raw),
    board=state.minionsOf(playerId,'PLAY').map(raw=>{const e=state.currentEntity?.(raw)??raw;
      return _reqThresholdKeywords().IDS.has(e.cardId)?{...e,enchantments:state.enchantmentsOn?.(e.id)??e.enchantments}:e;});
  const gold = state.snapshot()?.me?.gold;
  return !!expected && action.cardId === POWER && expected.powerEntityId === action.entityId
    && action.target === expected.targetEntityId && playerId === expected.playerId
    && power?.cardId === POWER && power.tags?.CONTROLLER === playerId
    && power.tags.CARDTYPE === 'HERO_POWER' && power.tags.ZONE === 'PLAY'
    && !power.tags.EXHAUSTED && powerActivity.disabled(power)!==true && board.length < 7
    && (power.tags.COST == null ? 0 : power.tags.COST) === expected.powerCost
    && Number.isFinite(gold) && gold >= expected.powerCost
    && targetMatches(board.find(e => e.id === action.target), expected);
}
function saleRefill({ brain, ctx, state, legal, plan }) {
  if (plan.steps?.length !== 2 || plan.steps[0].kind !== 'sell' || ctx.board.length !== 7) return false;
  const [sale, power] = plan.steps;
  if (power.kind !== 'heroPower' || power.cardId !== POWER || !power.zerekCopyExpected) return false;
  const parent={...ctx,board:ctx.board.filter(e=>e.id!==sale.entityId),steps:[sale]};
  const candidate = buildZerekCandidates({ brain, ctx, state, legal, durationMs: brain.actionDuration('heroPower') })
    .find(c => c.action.target === power.target
      && _modUtil.isDeepStrictEqual(c.actionForState(parent)?.zerekCopyExpected, power.zerekCopyExpected));
  // A merged copy becomes a hand resource, not the immediate seventh body.
  return !!candidate&&candidate.validate(parent)&&!power.zerekCopyExpected.triple;
}
function buildZerekCandidates({ brain, ctx, state, legal, durationMs }) {
  if (brain.experiment?.zerekCopy === false) return [];
  const profile = require('../data/effects').effectProfile(POWER, brain.cards);
  if (!profile || profile.executionReady === false || profile.resources?.gold !== 0) return [];
  const season = require('../data/season-card-data').seasonCardData(state.parser?.clientBuild);
  const cards = season ? { getCard: id => season.card(id) } : brain.cards;
  const live = legal.find(a => a.kind === 'heroPower' && a.cardId === POWER);
  // PowerParser retains the error but older live recordings omit errorParam.
  // Only this text-verified one-copy power supplies the missing one-slot fact;
  // a different explicit quantity or error remains unsupported.
  const blocked = state.parser?.options?.list.filter(o => o.cardId === POWER
    && o.type === 'POWER' && o.error === 'REQ_NUM_MINION_SLOTS'
    && (o.errorParam == null ? profile.resources.boardSlots === 1 : Number(o.errorParam) === 1)) || [];
  if (!live && (ctx.board.length !== 7 || blocked.length !== 1)) return [];
  const raw=state.entities.get(live?.entityId??blocked[0].entityId),power=raw&&(state.currentEntity?.(raw)??raw);
  if (power?.cardId !== POWER || power.tags?.CARDTYPE !== 'HERO_POWER' || power.tags.ZONE !== 'PLAY'
    || power.tags.CONTROLLER !== ctx.playerId || power.tags.EXHAUSTED || powerActivity.disabled(power)===true) return [];
  const cost = power.tags.COST == null ? profile.resources.gold : power.tags.COST;
  if (!Number.isFinite(cost) || cost < 0 || cost > ctx.gold) return [];
  if (!live && (!legal.some(a => a.kind === 'sell') || !Number.isFinite(ctx.recruitRemainingMs)
    || ctx.recruitRemainingMs < durationMs + brain.actionDuration('sell') + 2000)) return [];
  const targets = live ? ctx.board.filter(e => live.targets.includes(e.id)) : ctx.board;
  return targets.flatMap(target => {
    const expected = expectation(power, target, ctx, cost, cards);
    if (!expected) return [];
    // Heuristic reserve through the opening, as for Reno. This is an explicit
    // opportunity-cost policy, not a measured probability or quality label.
    if (ctx.round < 6 && ctx.health > 20 && Number(target.tags.TECH_LEVEL || 0) < 4) return [];
    const copyModel=require('./minion-copy'),copied=copyModel.projectSummonedCopy(target,{source:power,
      entityId:`zerek-copy:${power.id}:${target.id}`,controller:ctx.playerId,position:ctx.board.length < 7 ? ctx.board.length + 1 : 7});
    copyModel.projectCopiedAbilities(target,copied,ctx,cards);
    const action = { ...(live || { kind: 'heroPower', entityId: power.id, cardId: POWER }),
      target: target.id, zerekCopyExpected: expected,
      reason: `${live ? '' : '腾位后'}使用克隆展览，复制${brain.card(target.cardId)?.name || target.cardId}的当前属性和效果，收到新场面后重算` };
    return [{ action, cost, utility: 0, durationMs, addBoard: copied, terminal: true,
      modelBoundary: BOUNDARY, saleFollowUp: !live,
      actionForState:node=>{const current={...ctx,...node},bound=expectation(power,current.board.find(e=>e.id===target.id),current,cost,cards);
        return bound?{...action,zerekCopyExpected:bound}:null;},
      validate: node => node.board.length < 7 && targetMatches(node.board.find(e => e.id === target.id), expected)
        && (live || node.steps?.some(s => s.kind === 'sell')),
      apply: (draft,node) => { const current = draft.board.find(e => e.id === target.id);
        if (!targetMatches(current, expected)) return false;
        const parent={...ctx,...node};
        if(copyAcquisition({...current,id:'zerek-new-copy'},parent,cards).completes){
          const merge=summonedMerge(power,parent.board.find(e=>e.id===target.id),parent,cards);
          if(merge.status!=='modeled')return false;
          const consumed=new Set([...merge.expected.owned.map(e=>e.id),copied.id]);
          draft.board=draft.board.filter(e=>!consumed.has(e.id)).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
          draft.hand=[...draft.hand.filter(e=>!consumed.has(e.id)),structuredClone(merge.golden)];
          _reqTripleReward().applyMergedLayers(draft,merge);
          draft.flags={...draft.flags,tripleObservationRequired:{sourceId:copied.id}};
          return;
        }
        const life=require('./hero-current-stats'),previous={stats:life.temporaryStatMarks(draft),keywords:life.temporaryKeywordMarks(draft)},
          next=copyModel.projectSummonedCopy(current,{source:power,entityId:copied.id,controller:ctx.playerId,position:draft.board.length});
        copyModel.projectCopiedAbilities(current,next,draft,cards);
        draft.board = draft.board.map(e => e.id === copied.id ? next : e);
        copyModel.applyCopiedLayers(draft,next,current.id,previous);
      } }];
  });
}
function verifyZerekCopy(action, before, after) {
  const old = before?.zerekBoardRows, now = after?.zerekBoardRows;
  const source = before?.entity, target = before?.targetEntity;
  if (action.cardId !== POWER || source?.id !== action.entityId || source.cardId !== POWER
    || source.cardType !== 'HERO_POWER' || source.zone !== 'PLAY' || !target
    || target.controller !== source.controller || target.cardType !== 'MINION' || target.zone !== 'PLAY'
    || !Array.isArray(old) || !Array.isArray(now) || !old.some(e => e.id === action.target)
    || !Number.isFinite(before.gold) || !Number.isFinite(after.gold)
    || !Number.isFinite(target.attack) || !Number.isFinite(target.health)) return 'unobserved';
  const expectedCost = action.zerekCopyExpected?.powerCost ?? (source.cost == null ? 0 : source.cost);
  if (!Number.isFinite(expectedCost) || expectedCost < 0 || after.gold < before.gold - expectedCost) return 'unobserved';
  const oldIds = new Set(old.map(e => e.id)), keyword = k => String(k).toLowerCase().replace('divine_shield', 'divineShield');
  const threshold=_reqThresholdKeywords(),targetState=threshold.knownState(target.thresholdShield),
    expectedState=action.zerekCopyExpected?.thresholdShield;
  if(expectedState&&!_modUtil.isDeepStrictEqual(expectedState,targetState))return 'unobserved';
  const same = e => e.cardId === target.cardId && e.controller === target.controller && e.zone === 'PLAY'
    && e.cardType === 'MINION' && e.attack >= target.attack && e.health >= target.health
    && Number(e.premium || 0) === Number(target.premium || 0)
    && KEYS.every(k => !target[keyword(k)] || e[keyword(k)] === true)
    &&(!targetState||_modUtil.isDeepStrictEqual(targetState,threshold.knownState(e.thresholdShield)));
  const matches=now.filter(e=>!oldIds.has(e.id)&&same(e));
  if(action.zerekCopyExpected?.triple){
    const bodies=after.zerekIdentity?.bodies||[],departed=bodies.filter(e=>!oldIds.has(e.id)&&e.cardId===target.cardId
      &&e.controller===source.controller&&['SETASIDE','GRAVEYARD','REMOVEDFROMGAME'].includes(e.zone));
    const identity=observeCopyIdentity(action,before,after,departed);action.zerekCopyReceipt=identity;
    if(identity.status!=='confirmed-source-linked-copy')return 'unobserved';
    const receipt=_reqTripleReward().summonedTripleAcquisitionReceipt(action.zerekCopyExpected.triple,
      before.zerekTripleState,after.zerekTripleState,identity);
    if(receipt.status!=='confirmed')return 'unobserved';
    const golden=bodies.find(e=>e.id===receipt.entityId),arrived=golden?.transitions.some(t=>t.to==='HAND'&&t.initial
      &&t.channel==='PowerTaskList'&&t.causes?.some(f=>f.frameId===identity.frameId));
    if(!arrived)return 'unobserved';
    action.tripleAcquisitionReceipt=receipt;return 'confirmed';
  }
  if(!now.some(e=>e.id===target.id&&e.cardId===target.cardId)||!matches.length)return 'unobserved';
  action.zerekCopyReceipt=observeCopyIdentity(action,before,after,matches);
  return action.zerekCopyReceipt.status==='awaiting-source-frame'?'unobserved':'confirmed';
}
function observeCopyIdentity(action,before,after,matches){
 const p=before.zerekIdentity,q=after.zerekIdentity,a=p?.watermark,b=q?.watermark,owner=before.entity.controller,
  partial=reason=>({status:'observed-current-copy; source-link-unobserved',reason,candidateEntityIds:matches.map(e=>e.id),trainingLabel:false});
 if(!a||!b||p.lost||q.lost||a.streamId!==b.streamId||a.epoch!==b.epoch
  ||!_modUtil.isDeepStrictEqual(p.context,q.context))return partial('copy-identity-stream-unobserved');
 const isRoot=f=>f.frameId>a.frameSequence&&f.channel==='PowerTaskList'&&['POWER','PLAY'].includes(f.type)
  &&f.entityId===action.entityId&&f.cardId===POWER&&f.owner===owner&&[null,0,action.target].includes(f.targetId);
 if(q.open.some(isRoot))return {status:'awaiting-source-frame',trainingLabel:false};
 const roots=q.frames.filter(f=>isRoot(f)&&f.completed),births=new Map();
 for(const body of q.bodies){
  if(p.entityIds.includes(body.id)||!matches.some(e=>e.id===body.id)||body.created?.complete!==true
   ||body.created.channel!=='PowerTaskList'||body.created.cardId!==body.cardId)continue;
  for(const root of roots){const birth=body.transitions.find(t=>{
   const leaf=t.causes?.at(-1),identity=body.creationIdentity,fromThisSource=leaf?.frameId===root.frameId
    ||leaf?.entityId===action.entityId&&leaf.cardId===POWER
    ||identity.creatorCurrent&&identity.creator===action.entityId
    ||identity.copiedFromCurrent&&identity.copiedFrom===action.target;
   const targetLinked=root.targetId===action.target||identity.copiedFromCurrent&&identity.copiedFrom===action.target
    ||leaf?.entityId===action.entityId&&leaf.cardId===POWER&&leaf.targetId===action.target;
   return fromThisSource&&targetLinked&&t.initial&&t.to==='PLAY'&&t.cardId===body.cardId&&t.channel==='PowerTaskList'
    &&t.line>=root.line&&t.line<=root.completedAtSource.line&&body.created.line>=root.line
    &&body.created.line<=root.completedAtSource.line&&t.causes?.some(f=>f.frameId===root.frameId);
  });
   if(birth){
    // The enclosing PLAY and its nested POWER may both include the same applied birth.
    const key=`${body.id}:${birth.line}`,previous=births.get(key);
    if(!previous||root.line>previous.root.line)births.set(key,{body,root,birth});
   }
  }
 }
 if(births.size!==1)return partial('unique-closed-source-linked-copy-birth-unobserved');
 const {body,root,birth}=births.values().next().value;
 return {status:'confirmed-source-linked-copy',sourceEntityId:action.entityId,sourceCardId:POWER,
  fromEntityId:action.target,entityId:body.id,cardId:body.cardId,frameId:root.frameId,
  evidence:{streamId:b.streamId,epoch:b.epoch,sourceLine:root.line,completionLine:root.completedAtSource.line,birthLine:birth.line},
  attributeScope:'actual current copy appearance linked to accepted source/target; inherited duration unverified',trainingLabel:false};
}
module.exports = { POWER, BOUNDARY, targetMatches, actionStillValid, saleRefill, buildZerekCandidates, verifyZerekCopy };
