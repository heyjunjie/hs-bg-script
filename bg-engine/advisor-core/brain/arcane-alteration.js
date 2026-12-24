'use strict';
const _reqCopyEligibility = () => require('./copy-eligibility');

const POWER = 'TB_BaconShop_HP_052';
const BUDDY = 'TB_BaconShop_HERO_58_Buddy';
const BOUNDARY = 'arcane-random-replacement-requires-fresh-options';
const plainText = card => String(card?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
function modifierSources(ctx) {
  return (ctx.board || []).filter(e => [BUDDY, BUDDY + '_G'].includes(e.cardId)
    && e.tags?.CONTROLLER === ctx.playerId && e.tags.ZONE === 'PLAY' && e.tags.CARDTYPE === 'MINION'
    && require('../data/observed-values').active(e));
}

function tierModifier(ctx, cards) {
  const buddies = modifierSources(ctx);
  if (!buddies.length) return { gain: 0, source: null };
  if (buddies.length !== 1) return null; // Multiple aura stacking is not established.
  const unit = buddies[0], golden = unit.cardId === BUDDY + '_G';
  const card = cards?.getCard?.(unit.cardId, false);
  if (card?.set !== 'Battlegrounds' || card.type !== 'Minion'
    || plainText(card) !== `“奥术变易”会将牌随机替换为高${golden ? '两' : '一'}级的牌。`) return null;
  return { gain: golden ? 2 : 1, source: { entityId: unit.id, cardId: unit.cardId } };
}

function committedCore(unit, brain) {
  return (brain.compositions || []).some(c => c.phase === 'committed'
    && (c.ownedCore || []).some(x => x === unit.cardId || x?.cardId === unit.cardId
      || x?.cardIds?.includes(unit.cardId)));
}

function sourceDescription(unit, row, ctx, brain, modifier) {
  const tags = unit.tags || {}, card = brain.card(unit.cardId);
  const expectedType = tags.CARDTYPE === 'MINION' ? 'Minion' : 'Battleground_spell';
  if (tags.ZONE !== (row === 'hand' ? 'HAND' : 'PLAY') || !Number.isInteger(tags.CONTROLLER)
    || !Number.isInteger(ctx.playerId) || !Number.isInteger(ctx.botPlayerId)
    || tags.CONTROLLER !== (row === 'shop' ? ctx.botPlayerId : ctx.playerId)
    || !['MINION', 'BATTLEGROUND_SPELL'].includes(tags.CARDTYPE)
    || row === 'board' && tags.CARDTYPE !== 'MINION'
    || !Number.isInteger(tags.ZONE_POSITION) || tags.ZONE_POSITION <= 0
    || !Number.isInteger(tags.TECH_LEVEL) || tags.TECH_LEVEL < 1 || tags.TECH_LEVEL > 7
    || card?.set !== 'Battlegrounds' || card.type !== expectedType
    || Number(tags.PREMIUM) === 1 || card.premium === true
    || tags.CARDTYPE === 'MINION' && _reqCopyEligibility().copyEligibility(unit,brain.cards).golden === true
    || [BUDDY, BUDDY + '_G'].includes(unit.cardId)) return null;
  const resultTier = tags.TECH_LEVEL + modifier.gain;
  // No invented clamping above six for a buddy modifier. Same-tier seven is
  // still expressible when the live target actually carries that tier.
  if (modifier.gain && resultTier > 6) return null;
  return { sourceId: unit.id, sourceCardId: unit.cardId, row, controller: tags.CONTROLLER,
    zone: tags.ZONE, position: tags.ZONE_POSITION, cardType: tags.CARDTYPE,
    sourceTier: tags.TECH_LEVEL, resultTier, modifier: modifier.source,
    sourceStats: tags.CARDTYPE === 'MINION' ? [tags.ATK, tags.HEALTH] : null,
    tierGain: modifier.gain, powerCost: 0, modelBoundary: BOUNDARY };
}

// These are this game's observed card identities, NOT the current pool or
// the random result distribution. Their body values only justify a bounded
// risk comparison; nothing here becomes a projected replacement entity.
function observedBodyPrior(ctx, brain, tier) {
  const ids = new Set([...(ctx.shopSeen || []), ...(ctx.shop || []).map(e => e.cardId)]);
  return [...ids].flatMap(id => {
    const card = brain.card(id);
    if (card?.set !== 'Battlegrounds' || card.type !== 'Minion' || card.premium
      || card.techLevel !== tier || !Number.isFinite(card.attack)
      || !Number.isFinite(card.health) || card.health <= 0) return [];
    const body = { id: -1, cardId: id, tags: { ZONE: 'PLAY', CARDTYPE: 'MINION',
      ATK: card.attack, HEALTH: card.health, TECH_LEVEL: tier, PREMIUM: 0,
      ...Object.fromEntries((card.mechanics || []).map(key => [key, 1])) } };
    const value = brain.boardKeepValue(body, ctx);
    return Number.isFinite(value) ? [{ cardId: id, value }] : [];
  });
}

function observedSpellPrior(ctx,brain,tier){
  const seen=new Set();
  return [...(ctx.hand||[]),...(ctx.shop||[])].flatMap(e=>{
    if(seen.has(e.cardId)||e.tags?.CARDTYPE!=='BATTLEGROUND_SPELL'||e.tags.TECH_LEVEL!==tier
      ||!['HAND','PLAY'].includes(e.tags.ZONE))return [];
    seen.add(e.cardId);
    const card=brain.card(e.cardId);
    if(card?.type!=='Battleground_spell'||card.set!=='Battlegrounds')return [];
    const assessment=brain.purchaseAssessment(e,ctx,0);
    return Number.isFinite(assessment?.value)?[{cardId:e.cardId,value:assessment.value}]:[];
  });
}

function chooseArcaneTarget({ targets, ctx, brain }) {
  const fail = reason => ({ target: null, supported: false, reason });
  if (brain.experiment?.arcaneReplacement === false) return fail('已关闭奥术变易换牌策略');
  const modifier = tierModifier(ctx, brain.cards);
  if (!modifier) return fail('奥术变易的多重魔枢领主或改变后的效果尚缺规则证据');
  const candidates = [], protectedTargets = [];
  for (const row of ['shop', 'board', 'hand']) for (const unit of ctx[row] || []) {
    if (!targets.includes(unit.id)) continue;
    const expected = sourceDescription(unit, row, ctx, brain, modifier);
    if (!expected) { protectedTargets.push({ entityId: unit.id, reason: '目标类型、位置、等级或效果边界未知' }); continue; }
    const triple = unit.tags.CARDTYPE === 'MINION' && (ctx.copies?.(unit.cardId) || 0) >= 2;
    const heldCombat = row === 'hand' && require('../data/card-behaviors').shouldPreserveInHand(unit.cardId,ctx.board,id=>brain.card(id));
    if (triple || heldCombat || committedCore(unit, brain) || brain.freezePlan?.entityId === unit.id) {
      protectedTargets.push({ entityId: unit.id, reason: triple ? '已有三连目标' : '保留已承诺的成长或冻结目标' }); continue;
    }
    if (row === 'shop') {
      const cost = Number.isFinite(unit.tags.COST) ? unit.tags.COST : brain.card(unit.cardId)?.cost;
      if (!Number.isFinite(cost)) continue;
      const assessment = brain.purchaseAssessment(unit, ctx, cost);
      if (assessment.worth || !Number.isFinite(assessment.value)) {
        protectedTargets.push({ entityId: unit.id, reason: '当前已值得购买' }); continue;
      }
      candidates.push({ entityId: unit.id, cardId: unit.cardId, row, expected,
        retainedOfferValue: assessment.value, informationOnly: true,
        value: Math.min(0.18, 0.08 + Math.max(0, -assessment.value) * 0.05) });
    } else {
      const spell=unit.tags.CARDTYPE==='BATTLEGROUND_SPELL';
      const retentionValue = spell?brain.purchaseAssessment(unit,ctx,0)?.value:brain.boardKeepValue(unit, ctx),
        prior = spell?observedSpellPrior(ctx,brain,expected.resultTier):observedBodyPrior(ctx, brain, expected.resultTier);
      if (!Number.isFinite(retentionValue) || prior.length < 2) continue;
      const potentialReplacementValue = prior.reduce((sum, p) => sum + p.value, 0) / prior.length;
      const riskCharge = Math.max(0.2, potentialReplacementValue * 0.3);
      const margin = potentialReplacementValue - retentionValue - riskCharge;
      if (!(margin > 0.1)) continue;
      candidates.push({ entityId: unit.id, cardId: unit.cardId, row, expected,
        retentionValue, potentialReplacementValue, riskCharge,
        priorCardIds: prior.map(p => p.cardId), preservesEnchantments: false,
        informationOnly: false, value: Math.min(0.6, margin * 0.2) });
    }
  }
  candidates.sort((a, b) => b.value - a.value || a.entityId - b.entityId);
  const best = candidates[0];
  return { target: best?.entityId ?? null, supported: !!best,
    ...(best ? { replacementExpected: best.expected } : { reason: '没有值得承担换牌损失的合法目标' }),
    audit: { cardId: POWER, policy: 'arcane-observed-card-replacement', selectedTarget: best?.entityId ?? null,
      informationOnly: best?.informationOnly ?? null,
      evidence: 'observed-card-value-prior-not-result-distribution',
      candidates: candidates.map(({ expected, ...entry }) => entry), protectedTargets,
      modelBoundary: BOUNDARY } };
}

function replacementSourceStillValid(node, expected) {
  const source = (node[expected.row] || []).find(e => e.id === expected.sourceId);
  const modifiers = modifierSources(node);
  const modifierValid = expected.modifier ? modifiers.length === 1
    && modifiers[0].id === expected.modifier.entityId && modifiers[0].cardId === expected.modifier.cardId
    && expected.tierGain === (modifiers[0].cardId === BUDDY + '_G' ? 2 : 1)
    : modifiers.length === 0 && expected.tierGain === 0;
  return !!source && source.cardId === expected.sourceCardId && source.tags?.ZONE === expected.zone
    && source.tags.CONTROLLER === expected.controller && source.tags.CARDTYPE === expected.cardType
    && source.tags.TECH_LEVEL === expected.sourceTier && source.tags.ZONE_POSITION === expected.position
    && (!expected.sourceStats || source.tags.ATK === expected.sourceStats[0]
      && source.tags.HEALTH === expected.sourceStats[1])
    && Number(source.tags.PREMIUM) !== 1
    && _reqCopyEligibility().copyEligibility(source).golden !== true
    && modifierValid;
}

// Keep the existing target policy's risk-adjusted option in the common
// terminal ledger. This is one chance to observe a different offer/body;
// it never creates its unknown identity, stats, owned cards or gold.
function opportunityValue(assessment) {
  if(assessment?.row==='shop'&&assessment.informationOnly===true&&Number.isFinite(assessment.retainedOfferValue))
    return Math.min(.18,.08+Math.max(0,-assessment.retainedOfferValue)*.05);
  if(['board','hand'].includes(assessment?.row)&&assessment.informationOnly===false
    &&[assessment.retentionValue,assessment.potentialReplacementValue,assessment.riskCharge].every(Number.isFinite)
    &&assessment.riskCharge===Math.max(.2,assessment.potentialReplacementValue*.3)) {
    const margin=assessment.potentialReplacementValue-assessment.retentionValue-assessment.riskCharge;
    if(margin>.1)return Math.min(.6,margin*.2);
  }
  return null;
}
function pendingBound(ctx,entry,cards) {
  const expected=entry?.replacementExpected,assessment=entry?.assessment,proof=entry?.powerSource,
    source=(ctx.heroPowers||[]).find(e=>(e.id??e.entityId)===entry?.sourceEntityId&&e.cardId===POWER),
    profile=require('../data/effects').effectProfile(POWER,cards),value=opportunityValue(assessment);
  return entry?.kind==='arcane-replacement-option'&&entry.sourceCardId===POWER&&source&&source.used!==true
    &&profile?.executionReady===true&&proof?.entityId===entry.sourceEntityId&&proof.cardId===POWER
    &&proof.controller===ctx.playerId&&proof.zone==='PLAY'&&proof.cardType==='HERO_POWER'
    &&Number.isFinite(proof.cost)&&proof.cost>=0&&expected?.powerCost===proof.cost
    &&expected?.modelBoundary===BOUNDARY&&assessment?.entityId===expected.sourceId
    &&assessment.cardId===expected.sourceCardId&&assessment.row===expected.row
    &&Number.isFinite(value)&&value>0&&entry.value===value&&assessment.value===value
    &&replacementSourceStillValid(ctx,expected);
}
function pendingEntry(ctx,candidate,cards) {
  const action=candidate.action,option=candidate.arcaneOpportunity;
  if(action?.kind!=='heroPower'||action.cardId!==POWER||candidate.terminal!==true||!option
    ||candidate.cost!==option.powerSource?.cost||action.target!==action.replacementExpected?.sourceId)return null;
  const entry={sourceEntityId:action.entityId,sourceCardId:POWER,kind:'arcane-replacement-option',
    value:opportunityValue(option.assessment),currentGoldGain:0,
    replacementExpected:structuredClone(action.replacementExpected),...structuredClone(option),
    basis:'existing-observed-target-policy; conditional-risk-adjusted-option-not-realized-gain',
    conditions:['observe-actual-replacement-and-fresh-options','replan-before-purchase-or-second-use']};
  return pendingBound(ctx,entry,cards)?entry:null;
}

function captureArcaneReplacement(state,action,cardFor,entity){
 if(typeof cardFor!=='function'||!state.parser?.lifeResourceLedger)return null;
 const owner=state.humanPlayer?.()?.playerId,bot=state.botPlayer?.()?.playerId,
  rows=[...state.entities.values()].filter(e=>e.tags.CARDTYPE==='MINION'&&(e.tags.CONTROLLER===owner||e.id===action.target)),
  identity=require('../life-resource-events').captureIdentityFrames(state,rows.map(e=>({...entity(e.id),
   arcaneReplacementChanges:structuredClone(e.arcaneReplacementChanges||[])}))),
  triple=require('./triple-reward').captureGeneratedAcquisition(state,cardFor),definitions={};
 for(const row of triple.rows){
  if(row.card)definitions[row.cardId]=row.card;
  const form=require('../data/card-catalog.json').records[row.cardId]?.identity;
  for(const id of [form?.normalId,form?.goldenId])if(id){const c=cardFor(id);if(c)definitions[id]=c;}
 }
 const copy=e=>({id:e.id,cardId:e.cardId,tags:{...e.tags}}),own=[...state.entities.values()].filter(e=>e.tags.CONTROLLER===owner&&e.tags.CARDTYPE==='MINION');
 return {identity,generated:triple,definitions,context:{playerId:owner,heroCardId:triple.heroCardId},
  tripleState:{board:own.filter(e=>e.tags.ZONE==='PLAY').map(copy),hand:own.filter(e=>e.tags.ZONE==='HAND').map(copy),
   shop:[...state.entities.values()].filter(e=>e.tags.CONTROLLER===bot&&e.tags.ZONE==='PLAY').map(copy)}};
}
function transformedMerge(action,before,after){
 const p=before?.arcaneReplacementProof,q=after?.arcaneReplacementProof,e=action.replacementExpected,
  b=p?.identity,a=q?.identity,no={status:'unobserved'};
 if(!b||!a||e.cardType!=='MINION'||!['board','hand'].includes(e.row)||b.lost||a.lost
  ||b.context.gameId!==a.context.gameId||b.context.turn!==a.context.turn||b.context.playerId!==a.context.playerId
  ||b.watermark.streamId!==a.watermark.streamId||b.watermark.epoch!==a.watermark.epoch)return no;
 const row=a.bodies.find(r=>r.id===action.target),roots=a.frames.filter(f=>f.frameId>b.watermark.frameSequence
  &&f.cardId===POWER&&f.entityId===action.entityId&&f.targetId===action.target&&f.owner===e.controller
  &&['PLAY','POWER'].includes(f.type)&&f.channel==='PowerTaskList'&&f.completed);
 for(const root of roots){
  const end=root.completedAtSource?.line,change=row?.arcaneReplacementChanges?.find(c=>c.frameId===root.frameId
   &&c.sourceEntityId===action.entityId&&c.sourceCardId===POWER&&c.owner===e.controller&&c.from===e.sourceCardId
   &&c.to===row.cardId&&c.to!==c.from&&c.line>root.line&&c.line<end);
  if(!change)continue;
  const current=q.generated.rows.find(r=>r.id===action.target),definition=q.definitions[change.to],
   fixed=require('../data/card-catalog.json').records[change.to];
  if(!current?.definitionBound||!fixed||fixed.printed.rawTags?.TECH_LEVEL!==e.resultTier
   ||!_reqCopyEligibility().copyEligibility(current,id=>q.definitions[id]).eligible)continue;
  const old=new Map([...p.tripleState.board,...p.tripleState.hand].map(r=>[r.id,r])),
   sourceCause=z=>z.channel==='PowerTaskList'&&z.line>root.line&&z.line<end&&z.causes?.some(f=>f.frameId===root.frameId
    &&f.entityId===action.entityId&&f.cardId===POWER&&f.owner===e.controller),
   departures=q.generated.rows.flatMap(r=>{
    const prior=old.get(r.id);if(!prior||r.cardId!==change.to||!['SETASIDE','GRAVEYARD','REMOVEDFROMGAME'].includes(r.tags.ZONE))return [];
    const z=r.zoneTransitions?.find(z=>z.cardId===change.to&&z.from===prior.tags.ZONE
     &&['SETASIDE','GRAVEYARD','REMOVEDFROMGAME'].includes(z.to)&&sourceCause(z)&& (r.id!==action.target||z.line>change.line));
    return z?[{id:r.id,line:z.line}]:[];
   }),oldIds=new Set(b.entityIds),goldens=q.generated.rows.filter(r=>!oldIds.has(r.id)&&r.definitionBound
    &&r.tags.ZONE==='HAND'&&r.tags.PREMIUM===1&&r.card?.battlegroundsNormalDbfId===definition.dbfId
    &&r.tagSnapshot?.complete&&r.tagSnapshot.channel==='PowerTaskList'
    &&r.zoneTransitions?.some(z=>z.initial&&z.to==='HAND'&&sourceCause(z)&&departures.every(d=>d.line<z.line))
    &&['BACON_TRIPLED_BASE_MINION_ID','BACON_TRIPLED_BASE_MINION_ID2','BACON_TRIPLED_BASE_MINION_ID3']
      .filter(k=>r.tags[k]===definition.dbfId).length>=_reqCopyEligibility().requiredCopies(p.context,{cardId:change.to},id=>q.definitions[id]));
  if(goldens.length!==1)continue;
  const proof={status:'confirmed-source-linked-transformation',sourceEntityId:action.entityId,sourceCardId:POWER,
   entityId:action.target,previousCardId:change.from,cardId:change.to,goldenEntityId:goldens[0].id,consumedIds:departures.map(d=>d.id)},
   receipt=require('./triple-reward').transformedTripleAcquisitionReceipt(p.tripleState,q.tripleState,proof,
    id=>q.definitions[id]||p.definitions[id],p.context);
  if(receipt.status==='confirmed')return {...receipt,sourceFrameId:root.frameId};
 }
 return no;
}

function verifyArcaneReplacement(action, before, after) {
  const expected = action.replacementExpected, source = before?.targetEntity;
  const a = before?.replacementRows, b = after?.replacementRows;
  if (!expected || !source || !Array.isArray(a) || !Array.isArray(b)
    || expected.modelBoundary !== BOUNDARY || action.target !== expected.sourceId
    || source.id !== expected.sourceId || source.cardId !== expected.sourceCardId
    || !['board','shop','hand'].includes(expected.row)
    || expected.zone !== (expected.row === 'hand' ? 'HAND' : 'PLAY')
    || source.controller !== expected.controller || source.zone !== expected.zone
    || source.cardType !== expected.cardType || source.tier !== expected.sourceTier
    || source.position !== expected.position || before.entity?.id !== action.entityId
    || expected.sourceStats && (source.attack !== expected.sourceStats[0] || source.health !== expected.sourceStats[1])
    || before.entity?.cardId !== POWER
    || !Number.isFinite(expected.powerCost) || expected.powerCost < 0
    || (Number.isFinite(before.entity.cost) ? before.entity.cost : 0) !== expected.powerCost
    || !Number.isFinite(before.gold) || after?.gold !== before.gold - expected.powerCost) return 'unobserved';
  if (!a.some(e => e.id === source.id && e.row === expected.row
    && e.cardId === source.cardId && e.controller === source.controller)
    || expected.row !== 'shop' && source.controller !== before.entity.controller
    || expected.row === 'shop' && source.controller === before.entity.controller) return 'unobserved';
  const modifiers = a.filter(e => e.row === 'board' && [BUDDY, BUDDY + '_G'].includes(e.cardId)
    && e.controller === before.entity.controller && e.zone === 'PLAY' && e.cardType === 'MINION'
    && !e.silenced && !e.dormant);
  const buddy = expected.modifier && modifiers.length === 1 && modifiers.find(e => e.id === expected.modifier.entityId
    && e.cardId === expected.modifier.cardId);
  const gain = buddy ? (buddy.cardId === BUDDY + '_G' ? 2 : buddy.cardId === BUDDY ? 1 : null) : 0;
  if (expected.modifier && !buddy || !expected.modifier && modifiers.length || expected.tierGain !== gain
    || expected.resultTier !== source.tier + gain) return 'unobserved';
  const merge=transformedMerge(action,before,after);
  if(merge.status==='confirmed'){action.tripleAcquisitionReceipt=merge;return 'confirmed';}
  if(a.length!==b.length)return 'unobserved';
  const replacement = b.filter(e => e.row === expected.row && e.controller === expected.controller
    && e.zone === expected.zone && e.position === expected.position
    && e.cardType === expected.cardType && e.tier === expected.resultTier);
  if (replacement.length !== 1) return 'unobserved';
  const next = replacement[0];
  if (!Number.isInteger(next.id) || typeof next.cardId !== 'string' || !next.cardId) return 'unobserved';
  if (next.id === source.id && next.cardId === source.cardId) return 'unobserved';
  if (next.id !== source.id && (a.some(e => e.id === next.id) || b.some(e => e.id === source.id))) return 'unobserved';
  const fields = ['id', 'cardId', 'row', 'controller', 'zone', 'position', 'cardType', 'tier'];
  const unchanged = a.filter(e => e.id !== source.id).every(old => {
    const current = b.find(e => e.id === old.id);
    return current && fields.every(field => current[field] === old[field]);
  });
  return unchanged ? 'confirmed' : 'unobserved';
}

module.exports = { POWER, BOUNDARY, captureArcaneReplacement, chooseArcaneTarget, replacementSourceStillValid, verifyArcaneReplacement,pendingEntry,pendingBound };
