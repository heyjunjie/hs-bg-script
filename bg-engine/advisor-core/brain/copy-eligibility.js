'use strict';

// Card IDs can identify a golden form, but a missing suffix proves nothing.
// Keep observed form, merge eligibility and a pending play reward separate.
const TWO_COPY_HERO = 'BG34_HERO_002';
const TWO_COPY_HERO_POWER = 'BG34_HERO_002p';
const TWO_COPY_ANOMALY = 'BG27_Anomaly_301';
const TWO_COPY_ANOMALY_DBF = 102075;
const TWO_COPY_QUEST_REWARD = 'BG24_Reward_350';
const TWO_COPY_TRINKET_PIRATE = 'BG30_MagicItem_439';
const TWO_COPY_DBFS = Object.freeze({
  [TWO_COPY_HERO_POWER]: 126533,
  [TWO_COPY_QUEST_REWARD]: 95867,
  [TWO_COPY_TRINKET_PIRATE]: 112990,
});
const goldenId = id => /_G$|^TB_BaconUps_/.test(id || '');
const plain = text => typeof text === 'string' ? text.replace(/<[^>]*>/g, '').replace(/\s/g, '') : '';
const idOf = entity => entity?.id ?? entity?.entityId;
function battlegroundMinionDefinition(card){
 if(card?.type!=='Minion')return false;
 if(card.set==='Battlegrounds')return true;
 const f=require('../data/card-catalog.json').records[card.id];
 return f?.identity.dbfId===card.dbfId&&f.printed.type==='MINION'&&f.availability.mode==='battlegrounds'
  &&String(card.set).toUpperCase()===f.printed.set;
}
function definition(entity, cards) {
  const card = typeof cards === 'function' ? cards(entity?.cardId) : cards?.getCard?.(entity?.cardId, false);
  return card?.id === entity?.cardId ? card : null;
}
function courierGoldenNoReward(entity) {
  const tags=entity?.tags, id=idOf(entity);
  if(tags?.PREMIUM!==1||![132923,132924].includes(tags.CREATOR_DBID)||!tags.CREATOR)return false;
  return !!entity.enchantments?.some(mark=>{
    const m=mark.sourceTags;
    return mark.cardId==='TB_BaconShopBadsongE'&&mark.attachedEntityId===id&&m?.ATTACHED===id
      &&m.ZONE==='PLAY'&&m.CARDTYPE==='ENCHANTMENT'&&m.PREMIUM===1&&m.CONTROLLER===tags.CONTROLLER
      &&m.CREATOR===tags.CREATOR&&m.CREATOR_DBID===tags.CREATOR_DBID;
  });
}
function copyEligibility(entity, cards) {
  const card = definition(entity, cards), tags = entity?.tags || {};
  const type = tags.CARDTYPE ?? entity?.cardType;
  const minion = type != null ? type === 'MINION' : card?.type === 'Minion';
  const text = plain(card?.text);
  const alwaysGolden = /本随从始终为金色/.test(text);
  const giftNoReward = entity?.enchantments?.some(e => e.cardId === 'BG36_MidGameEffect_000t14e')
    && require('./spell-siphon').currentGoldenNoReward(entity, tags.CONTROLLER,
      id => typeof cards === 'function' ? cards(id) : cards?.getCard?.(id, false));
  const noReward = /不会获取三连奖励/.test(text) || !!giftNoReward || courierGoldenNoReward(entity)
    || entity?.gildedByPurchaseAura?.noTripleReward === true;
  const raw = tags.PREMIUM ?? entity?.premium;
  const premium = raw === true || raw === 1 || raw === '1' ? 1
    : raw === false || raw === 0 || raw === '0' ? 0 : null;
  if (!minion || !entity?.cardId || entity.cardId === 'GENERATED_UNKNOWN')
    return { golden: goldenId(entity?.cardId) ? true : null, eligible: false, alwaysGolden, noReward, reason: 'minion-form-unknown' };
  if (premium === 1 || card?.premium === true || alwaysGolden || goldenId(entity.cardId))
    return { golden: true, eligible: false, alwaysGolden, noReward, reason: 'already-golden' };
  if (/[（(](?:本随从)?无法三连。[）)]/.test(text))
    return { golden: false, eligible: false, alwaysGolden, noReward, reason: 'printed-no-merge' };
  // Different stitched creations share this product ID. That ID alone does
  // not identify ordinary copies or a normal/golden merge relationship.
  if (entity.cardId === 'BG25_HERO_100pt')
    return { golden: premium === 0 ? false : null, eligible: false, alwaysGolden, noReward,
      reason: 'construction-copy-identity-unobserved' };
  // An explicit normal runtime tag or a matching minion definition is evidence
  // of the ordinary form. Never copy printed tags onto the runtime entity.
  const knownDefinition = card && (card.type === 'Minion'
    || card.type == null && Number.isFinite(card.attack) && Number.isFinite(card.health));
  if ((raw == null || premium === 0) && (premium === 0 || knownDefinition))
    return { golden: false, eligible: true, alwaysGolden, noReward, reason: 'ordinary-minion' };
  return { golden: null, eligible: false, alwaysGolden, noReward, reason: 'normal-form-unverified' };
}
function eligibleCopies(rows, cardId, cards, excludeId = null) {
  const seen = new Set();
  return (rows || []).filter(entity => {
    const id = idOf(entity);
    if (entity.cardId !== cardId || excludeId != null && id === excludeId
      || !copyEligibility(entity, cards).eligible || seen.has(id ?? entity)) return false;
    seen.add(id ?? entity);
    return true;
  });
}
function isActiveSource(entity, cards) {
  if (!entity || entity.tags?.ZONE !== 'PLAY' || entity.tags?.SILENCED || entity.tags?.DORMANT) return false;
  const expectedDbf = TWO_COPY_DBFS[entity.cardId];
  if (expectedDbf != null && cards) {
    const def = definition(entity, cards);
    if (def && def.dbfId !== expectedDbf) return false;
  }
  return true;
}
function isPirateOrAll(entity, ctx, cards) {
  if (!entity?.cardId) return false;
  const lookup = typeof cards === 'function' ? cards : id => cards?.getCard?.(id, false);
  const effective = lookup ? require('../data/current-effective-races').read(entity, ctx || {}, lookup)?.races : null;
  const card = lookup ? lookup(entity.cardId) : null;
  const raw = effective || (Array.isArray(card?.races) ? card.races : card?.race ? [card.race] : []);
  return raw.some(r => r === 'PIRATE' || r === 'ALL');
}
function observedCopyContext(state, entities, owner, cardFor) {
  const current = require('../data/current-visible-state');
  const owned = entities.filter(e => Object.hasOwn(TWO_COPY_DBFS, e.cardId) && e.tags.CONTROLLER === owner
    && isActiveSource(e) && cardFor(e.cardId)?.dbfId === TWO_COPY_DBFS[e.cardId]
    && ['CONTROLLER', 'ZONE', 'CARDTYPE'].every(tag => current.currentTag(e, tag)));
  const visible = (cardId, type) => owned.filter(e => e.cardId === cardId && e.tags.CARDTYPE === type)
    .map(e => ({ id: e.id, cardId: e.cardId, tags: { CONTROLLER: owner, ZONE: e.tags.ZONE } }));
  return {
    clientBuild: state.parser.clientBuild,
    typeModifiers: require('../data/static-race-scope').fromState(state),
    heroPowers: visible(TWO_COPY_HERO_POWER, 'HERO_POWER'),
    questRewardEntities: visible(TWO_COPY_QUEST_REWARD, 'BATTLEGROUND_QUEST_REWARD'),
    trinkets: visible(TWO_COPY_TRINKET_PIRATE, 'BATTLEGROUND_TRINKET'),
  };
}
function twoCopyRule(ctx, entity = null, cards = null) {
  const cardSource = cards ?? ctx?.cards ?? ctx?.cardFor;
  const observedPowerList = Array.isArray(ctx?.heroPowers) && (ctx.clientBuild ?? ctx.game?.clientBuild) === 260747;
  if (!observedPowerList && ctx?.heroCardId === TWO_COPY_HERO) return { required: 2, reward: 'hero-coin' };
  if ((ctx?.heroPowers || []).some(p => p.cardId === TWO_COPY_HERO_POWER && isActiveSource(p, cardSource))) {
    return { required: 2, reward: 'hero-coin' };
  }
  const anomalyDbf = ctx?.game?.anomalyDbfId ?? ctx?.typeModifiers?.anomalyDbfId;
  if (anomalyDbf === TWO_COPY_ANOMALY_DBF || ctx?.anomalyCardId === TWO_COPY_ANOMALY
    || (ctx?.anomalies || []).some(a => a.cardId === TWO_COPY_ANOMALY && isActiveSource(a, cardSource))) {
    return { required: 2, reward: 'hero-coin' };
  }
  if ((ctx?.questRewardEntities || []).some(q => q.cardId === TWO_COPY_QUEST_REWARD && isActiveSource(q, cardSource))) {
    return { required: 2, reward: 'triple-discover' };
  }
  if ((ctx?.trinkets || []).some(t => t.cardId === TWO_COPY_TRINKET_PIRATE && isActiveSource(t, cardSource))
    && isPirateOrAll(entity, ctx, cardSource)) {
    return { required: 2, reward: 'triple-discover' };
  }
  return null;
}
function requiredCopies(ctx,entity=null,cards=null){
  const two=twoCopyRule(ctx,entity,cards),hero=two?two.required:3,
    card=definition(entity,cards??ctx?.cards??ctx?.cardFor),
    own=/本随从仅需(\d+)个复制即/.exec(plain(card?.text)),count=own?Number(own[1]):null;
  // The card's self rule and the hero's rule share one threshold. A golden
  // form retains the same self wording, so earned-origin receipts use it too.
  return Number.isInteger(count)&&count>=2?Math.min(hero,count):hero;
}
// Destructive sale/discard safety needs a wider set than reward valuation.
// Unknown form can protect a possible pair without supplying merge value.
function potentialCopies(rows,cardId,cards){
  if(cardId==='BG25_HERO_100pt')return [];
  const seen=new Set();
  return(rows||[]).filter(entity=>{
    const id=idOf(entity),type=entity.tags?.CARDTYPE??entity.cardType;
    if(entity.cardId!==cardId||type!=null&&type!=='MINION'||seen.has(id??entity))return false;
    const form=copyEligibility(entity,cards);
    if(form.golden===true||form.reason==='printed-no-merge')return false;
    seen.add(id??entity);return true;
  });
}
function copyAcquisition(entity, ctx, cards) {
  const form = copyEligibility(entity, cards);
  const owned = eligibleCopies([...(ctx?.board || []), ...(ctx?.hand || [])], entity?.cardId, cards, idOf(entity));
  const two = twoCopyRule(ctx, entity, cards);
  const required = requiredCopies(ctx,entity,cards), completes = form.eligible && owned.length >= required - 1;
  const rewardKind = two?.reward ?? 'triple-discover';
  return { ...form, ownedIds: owned.map(idOf), requiredCopies: required,
    requiredExisting: required - 1, completes,
    reward: completes ? rewardKind : 'none',
    boundary: completes ? 'merge-and-play-require-observation' : null };
}
function goldenPlayReward(entity, ctx, cards) {
  const form = copyEligibility(entity, cards);
  if (form.noReward || form.golden === false) return 'none';
  if (form.golden !== true) return 'unknown';
  const card = definition(entity, cards);
  // A live golden tag alone does not establish how that form was obtained or
  // whether playing it generates a reward. Stop and observe uncertain forms.
  if (!card || !Number.isInteger(card.battlegroundsNormalDbfId)) return 'unknown';
  const two = twoCopyRule(ctx, entity, cards);
  return two?.reward === 'hero-coin' ? 'hero-coin' : 'triple-discover';
}
module.exports = { battlegroundMinionDefinition,copyEligibility, eligibleCopies, potentialCopies, requiredCopies, copyAcquisition, goldenPlayReward,courierGoldenNoReward,twoCopyRule,observedCopyContext };
