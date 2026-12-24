'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const { SEASON_15_BUILD, seasonCardData } = require('../data/season-card-data');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqDataCurrentEffectiveRaces = () => require('../data/current-effective-races');
const _reqDataObservedCounters = () => require('../data/observed-counters');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqDataEnchantmentStateRules = () => require('../data/enchantment-state-rules');
const FREE_TAVERN_SPELL_POWER = 'BG28_HERO_800p';

function currentPower(ctx, cardId, cardFor) {
  const current = _reqDataCurrentVisibleState();
  const source = (ctx.heroPowers || []).find(entity => entity.cardId === cardId
    && entity.tags?.CONTROLLER === ctx.playerId && current.visible(entity, {types:['HERO_POWER'], zones:['PLAY']})
    && require('../data/current-hero-power').disabled(entity) === false);
  if (!source) return null;
  const definition = seasonCardData(SEASON_15_BUILD).card(cardId), card = cardFor(cardId);
  return card?.id === cardId && card.dbfId === definition.dbfId && card.text === definition.text ? source : null;
}

function freeTavernSpellAvailable(ctx, cardFor) {
  if (ctx.phase !== 'recruit' || ctx.mode !== 'solo' || (ctx.clientBuild ?? ctx.game?.clientBuild) !== SEASON_15_BUILD) return false;
  const power = currentPower(ctx, FREE_TAVERN_SPELL_POWER, cardFor);
  return !!power && _reqDataCurrentScriptSlots().read(power, 1).value === 0;
}

function currentTriggerOpportunity(kind, entity, ctx, brain) {
  const out = { utility:0, gainGold:0, terminal:false, evidence:[], raceKnown:true };
  if (ctx.phase !== 'recruit') return out;
  const cardFor = id => brain.card(id);
  const power = id => currentPower(ctx, id, cardFor);
  const add = (utility, evidence) => { out.utility += utility; out.evidence.push(evidence); };
  const slots = _reqDataCurrentScriptSlots();
  const type = entity?.tags?.CARDTYPE;
  if (kind === 'buy' && entity?.tags?.ZONE === 'PLAY' && entity.tags.CONTROLLER === ctx.botPlayerId) {
    if (type === 'MINION') {
      if (power(REFUND_POWER)) {
        const races = _reqDataCurrentEffectiveRaces().read(entity, ctx, cardFor)?.races;
        out.raceKnown = !!races;
        if (races?.some(race => race === 'PIRATE' || race === 'ALL')) {
          out.gainGold = 1;
          out.terminal = true;
          out.evidence.push('先按当前价格支付海盗，再核对返还的1枚铸币');
        }
      }
      if (power(SHOP_POWER)) {
        const growth = purchaseShopGrowth(ctx, entity, cardFor);
        if (growth?.recipients.length && !growth.triggered) add(0.05, `当前酒馆强化还差${growth.currentRemaining}次购买`);
        if (growth?.triggered && growth.recipients.length) out.evidence.push(`本次强化剩余${growth.recipients.length}个酒馆随从，各+1/+1`);
      }
      const coin = power('TB_BaconShop_HP_066');
      const progress = coin && _reqDataObservedCounters().coinPurchaseProgress(coin, ctx);
      if (progress && progress.count < 2 && ctx.hand.length + 1 < ctx.handMax) add(0.04, `当前酒馆币还差${3-progress.count}次购买`);
      if (progress?.count === 2 && ctx.hand.length + 1 < ctx.handMax)
        out.evidence.push('这次购买达到酒馆币门槛，入手后再使用');
    }
    const freeSpell = power(FREE_TAVERN_SPELL_POWER);
    const spell = freeSpell && seasonCardData(SEASON_15_BUILD).catalog.records[entity.cardId];
    if (type === 'BATTLEGROUND_SPELL' && spell?.printed.rawTags.SPELL_SCHOOL === 9) {
      const remaining = slots.read(freeSpell, 1).value;
      if (remaining === 1 || remaining === 2) add(0.07 / remaining, `距免费酒馆法术还有${remaining}次购买`);
      else if (remaining === 0 && entity.tags.COST === 0 && _reqDataCurrentVisibleState().currentTag(entity, 'COST'))
        out.evidence.push('当前法术报价为0金');
    }
  }
  if (kind === 'refresh') {
    const pool = () => require('../data/pool-view').buildPoolView({clientBuild:SEASON_15_BUILD, mode:'solo', tier:ctx.tier,
      lobbyTribes:ctx.availableRaces?.length ? ctx.availableRaces : null});
    const frost = power('BG22_HERO_004p'), enhancement = power('BG24_HERO_204p'), dragon = power('TB_BaconShop_HP_062');
    const minions = frost || enhancement || dragon ? pool() : null;
    if (frost && minions?.cards.length) add(0.10, '刷新可能保留最高等级随从的复制，等实际卡位与冻结回执');
    if (enhancement && minions?.cards.length) add(0.07, '刷新触发两次随机额外关键词，等实际关键词');
    if (dragon && minions?.status === 'complete' && minions.lobbyTribes.includes('DRAGON')
      && minions.cards.some(card => card.races.includes('DRAGON')))
      add(0.07, '当前可用牌池存在龙，刷新额外龙以实际酒馆为准');
    if (power('BG31_HERO_801p') && [...ctx.board, ...ctx.hand].some(unit =>
      ['BG31_HERO_801pt','BG31_HERO_801pt_G'].includes(unit.cardId) && unit.tags?.CONTROLLER === ctx.playerId))
      add(0.12, '持有战列巡航舰，刷新提供升级选项，按到店现价比较');
  }
  out.utility = Math.min(0.3, out.utility);
  return out;
}

// Forecast ordinary payments against the current counter. Only the client can
// unlock a held purchase and expose legal play input for it.
function projectEternusSpend(before, after, candidate, paidGold, cards) {
  if (before.mode !== 'solo' || before.phase !== 'recruit'
    || (before.clientBuild ?? before.game?.clientBuild) !== SEASON_15_BUILD || !(paidGold > 0)) return null;
  const source = currentPower(before, 'BG37_HERO_301p', id => cards?.getCard?.(id, false));
  if (!source) return null;
  const sourceEntityId = source.id ?? source.entityId;
  const current = _reqDataCurrentVisibleState(), slots = _reqDataCurrentScriptSlots();
  const observedRemaining = slots.read(source, 1).value;
  const previous = before.flags?.eternusOpeningSpend;
  const remaining = previous?.sourceEntityId === sourceEntityId ? previous.after : observedRemaining;
  if (remaining == null || remaining < 1 || remaining > 45
    || (current.currentTag(source, 'USE_ALTERNATE_CARD_TEXT') && source.tags.USE_ALTERNATE_CARD_TEXT === 1)) return null;
  const next = Math.max(0, remaining - paidGold);
   const handLock = _reqDataEnchantmentStateRules().observedHandLock;
   const locked = next === 0 ? after.hand.flatMap(unit => {
     const lock = handLock(unit, unit.enchantments, before.playerId);
     return lock?.sourceCardId === source.cardId && lock.sourceId === sourceEntityId ? [lock.unitId] : [];
   }) : [];
  return { sourceEntityId, observedRemaining, before:remaining, after:next, paidGold,
    actionKind:candidate.action.kind, awaitingUnlock:locked };
}

function projectArtanisPurchases(before, after, candidate, cards) {
  if (before.mode !== 'solo' || before.phase !== 'recruit' || candidate.action.kind !== 'buy'
    || (before.clientBuild ?? before.game?.clientBuild) !== SEASON_15_BUILD) return null;
  const bought = before.shop.find(unit => unit.id === candidate.action.entityId && unit.cardId === candidate.action.cardId);
  const current = _reqDataCurrentVisibleState();
  if (bought?.tags?.CONTROLLER !== before.botPlayerId
    || !current.visible(bought, { types:['MINION','BATTLEGROUND_SPELL'], zones:['PLAY'] })) return null;
  const source = currentPower(before, 'BG31_HERO_802p', id => cards?.getCard?.(id, false));
  if (!source) return null;
  const sourceEntityId = source.id ?? source.entityId;
  const observedRemaining = _reqDataCurrentScriptSlots().read(source, 1).value;
  const previous = before.flags?.artanisOpeningPurchases;
  const remaining = previous?.sourceEntityId === sourceEntityId ? previous.after : observedRemaining;
  if (remaining == null || remaining < 1 || remaining > 14
    || (current.currentTag(source, 'USE_ALTERNATE_CARD_TEXT') && source.tags.USE_ALTERNATE_CARD_TEXT === 1)) return null;
  const next = remaining - 1;
  const handLock = _reqDataEnchantmentStateRules().observedHandLock;
  const locked = next === 0 ? after.hand.flatMap(unit => {
    const lock = handLock(unit, unit.enchantments, before.playerId);
    return lock?.sourceCardId === source.cardId && lock.sourceId === sourceEntityId ? [lock.unitId] : [];
  }) : [];
  return {sourceEntityId, observedRemaining, before:remaining, after:next,
    purchasedEntityId:bought.id, purchasedCardType:bought.tags.CARDTYPE, awaitingUnlock:locked};
}

function projectVanessaTier(before, candidate, cards) {
  if (before.mode !== 'solo' || before.phase !== 'recruit' || candidate.action.kind !== 'buy'
    || (before.clientBuild ?? before.game?.clientBuild) !== SEASON_15_BUILD) return null;
  const bought = before.shop.find(unit => unit.id === candidate.action.entityId && unit.cardId === candidate.action.cardId);
  if (bought?.tags?.CONTROLLER !== before.botPlayerId || !_reqDataCurrentVisibleState().visible(bought, {zones:['PLAY']})) return null;
  const source = currentPower(before, 'BG37_HERO_300p', id => cards?.getCard?.(id, false));
  if (!source) return null;
  const sourceEntityId = source.id ?? source.entityId;
  const prior = before.flags?.vanessaDiscoverTier;
  const tier = prior?.sourceEntityId === sourceEntityId ? prior.tier : _reqDataCurrentScriptSlots().read(source, 1).value;
  const max = before.maxTavernTier ?? before.game?.maxTavernTier;
  return {sourceEntityId, tier:Number.isSafeInteger(tier) && tier >= 1 && Number.isSafeInteger(max)
    && max <= 7 && tier < max ? tier + 1 : null};
}

function projectWaxWarbandSpend(before, after, paidGold, cards) {
  if (before.mode !== 'solo' || before.phase !== 'recruit'
    || (before.clientBuild ?? before.game?.clientBuild) !== SEASON_15_BUILD || !(paidGold > 0)) return;
  const source = currentPower(before, 'TB_BaconShop_HP_037a', id => cards?.getCard?.(id, false));
  if (!source) return;
  const slots = _reqDataCurrentScriptSlots(), previous = source.waxWarbandSpend;
  const remaining = previous?.remaining ?? slots.read(source, 1).value;
  const amount = previous?.amount ?? slots.read(source, 3).value;
  if (!Number.isSafeInteger(remaining) || remaining < 1 || remaining > 10
    || !Number.isSafeInteger(amount) || amount < 1) return;
  const progress = 10 - remaining + paidGold;
  const strength = amount + Math.floor(progress / 10);
  const projected = {remaining:10 - progress % 10, amount:strength};
  const sourceId = source.id ?? source.entityId;
  // Keep the applied protocol slots intact. info/info3 are already the
  // combat input's modeled counters, and only the cloned power gets updated.
  after.heroPowers = after.heroPowers.map(power => (power.id ?? power.entityId) !== sourceId
    || power.cardId !== source.cardId ? power : {...power, info:projected.remaining, info3:strength, waxWarbandSpend:projected});
}

function expeditionUnlock(before, after, cards) {
  if (before.mode !== 'solo' || (before.clientBuild ?? before.game?.clientBuild) !== SEASON_15_BUILD) return null;
  const source = currentPower(before,'BG22_HERO_007p',id=>cards?.getCard?.(id,false));
  if (!source) return null;
  const remaining = _reqDataCurrentScriptSlots().read(source,1).value;
  if (!Number.isSafeInteger(remaining) || remaining < 1 || remaining > 30) return null;
  const attack = board => {
    let total = 0;
    for (const unit of board) {
      const t = unit.tags;
      if (t?.CARDTYPE !== 'MINION' || t.ZONE !== 'PLAY' || t.CONTROLLER !== before.playerId
        || t.DORMANT || !integer(t.ATK)) return null;
      total += t.ATK;
    }
    return total;
  };
  const from = attack(before.board), to = attack(after.board);
  return from === 30 - remaining && to >= 30 ? {sourceEntityId:source.id??source.entityId,
    sourceCardId:source.cardId,nextPowerCardId:'BG22_HERO_007p2',attackBefore:from,attackAfter:to} : null;
}

// Bounded future value for printed, automatic hero triggers. These small
// bonuses are planning priors, not invented immediate stats or cards. Effects
// that change current prices remain owned by the live COST/RESOURCES tags.
function heroTriggerOpportunity(kind, entity, ctx, brain, {currentRecruit = false} = {}) {
  if (currentRecruit && ctx.mode === 'solo' && (ctx.clientBuild ?? ctx.game?.clientBuild) === SEASON_15_BUILD)
    return currentTriggerOpportunity(kind, entity, ctx, brain);
  const powers = ctx.heroPowerStrategies || [];
  const has = (id, phrase) => powers.some(power => power.powerId === id
    && power.mode === 'triggered' && power.text.includes(phrase));
  const type = entity?.tags?.CARDTYPE;
  const pirateRefund = kind === 'buy' && type === 'MINION'
    && has('BG26_HERO_101p', '在你购买一个海盗后，获得1枚铸币');
  const effective = pirateRefund && entity?.cardId
    ? _reqDataCurrentEffectiveRaces().read(entity, ctx, id => brain.card(id)) : null;
  const races = effective?.races || [];
  const race = name => races.includes(name) || races.includes('ALL');
  let utility = 0, gainGold = 0, terminal = false;
  const evidence = [];

  if (kind === 'buy' && type === 'MINION') {
    if (pirateRefund && race('PIRATE')) {
      gainGold = 1; terminal = true;
      evidence.push('购买海盗后技能返还1枚铸币；需用实际金币回执复核');
    }
    if (has('BG20_HERO_102p', '在你购买3个随从后提升此效果')) {
      utility += 0.05; evidence.push('推进酒馆随从强化计数');
    }
    if (has('TB_BaconShop_HP_066', '在你购买3个随从后，获取一张酒馆币')) {
      utility += 0.07; evidence.push('推进酒馆币计数');
    }
  }
  if (kind === 'buy' && type === 'BATTLEGROUND_SPELL') {
    if (has('BG28_HERO_800p', '你每购买三张酒馆法术牌')) {
      utility += 0.07; evidence.push('推进第三张法术免费计数；本次费用以实时标签为准');
    }

  }
  if (kind === 'refresh') {
    if (has('BG22_HERO_004p', '在酒馆刷新后，复制酒馆中等级最高的随从')) {
      utility += 0.1; evidence.push('刷新会复制并冻结最高等级随从；结果待新酒馆回执');
    }
    if (has('BG24_HERO_204p', '在酒馆刷新后，随机使其中的一个随从获得')) {
      utility += 0.07; evidence.push('刷新触发酒馆关键词强化；结果未知');
    }
    if (has('BG31_HERO_801p', '每当酒馆刷新时，在其中添加一项战列巡航舰升级')) {
      utility += 0.12; evidence.push('刷新推进战列巡航舰升级');
    }
    if (has('TB_BaconShop_HP_062', '每当酒馆刷新时，总会额外提供一条龙')) {
      utility += 0.07; evidence.push('刷新增加一条龙的酒馆供给');
    }
  }
  return { utility: Math.min(0.3, utility), gainGold, terminal, evidence,
    raceKnown: !pirateRefund || !!effective };
}

// This already known passive has a deterministic current purchase refund.
// Bind it to the actual owned power and purchased entity, so the ordinary
// planner can continue after the buy without borrowing an unobserved coin.
const REFUND_POWER='BG26_HERO_101p',integer=n=>Number.isSafeInteger(n)&&n>=0;
const pirateBuyRefund=Object.freeze({[REFUND_POWER]:1,BGS_072:1,TB_BaconUps_133:2});
const refundSourceType=id=>id===REFUND_POWER?'HERO_POWER':'MINION';
function refundSourceActivity(entity){
  if(!entity)return false;
  const {read}=require('../data/current-activity'),types=[refundSourceType(entity.cardId)];
  const silenced=read(entity,'SILENCED',{types}).value,dormant=read(entity,'DORMANT',{types}).value;
  return silenced===true||dormant===true?false:silenced===null||dormant===null?null:true;
}
function inspectPurchaseRefund(ctx,entity,cardFor,cost){
  const none={expected:null,pending:false};
  if(entity?.tags?.CARDTYPE!=='MINION'||entity.tags.ZONE!=='PLAY'||entity.tags.CONTROLLER!==ctx.botPlayerId)return none;
  const owned=[...(ctx.heroPowers||[]).filter(e=>e.cardId===REFUND_POWER),
    ...(ctx.board||[]).filter(e=>e.cardId==='BGS_072'||e.cardId==='TB_BaconUps_133')]
    .filter(e=>e.tags?.CONTROLLER===ctx.playerId&&refundSourceActivity(e)!==false);
  if(!owned.length)return none;
  const effective=_reqDataCurrentEffectiveRaces().read(entity,ctx,cardFor);
  if(effective&&!effective.races.some(r=>r==='PIRATE'||r==='ALL'))return none;
  const context=_reqSpellRuntimeContext().stamp(ctx),currency=require('./health-purchase').currency(entity);
  if(!effective||!context||!['gold','health'].includes(currency)||!integer(ctx.gold)||!integer(cost)
    ||currency==='health'&&cost!==0)return {expected:null,pending:true};
  const current=_reqDataCurrentVisibleState(),catalog=require('../data/card-catalog.json').records;
  const merging=entity.cardId==='BGS_072'&&require('./copy-eligibility').copyAcquisition(entity,ctx,cardFor).completes;
  const sources=owned.flatMap(e=>{
    const type=refundSourceType(e.cardId),card=cardFor(e.cardId),fixed=catalog[e.cardId];
    if(e.cardId==='BGS_072'&&merging||refundSourceActivity(e)!==true
      ||!current.visible(e,{types:[type],zones:['PLAY']})||card?.dbfId!==fixed.identity.dbfId
      ||card.text!==fixed.printed.templateText||e.tags.CARDTEXT!=null&&e.tags.CARDTEXT!==card.text)return [];
    return [{entityId:e.id??e.entityId,cardId:e.cardId,cardType:type,refund:pirateBuyRefund[e.cardId]}];
  }).sort((a,b)=>a.entityId-b.entityId);
  const pending=sources.length!==owned.length;
  if(!sources.length)return {expected:null,pending};
  const power=sources.find(s=>s.cardId===REFUND_POWER),refund=sources.reduce((sum,s)=>sum+s.refund,0);
  return {pending,expected:{schema:'current-pirate-purchase-refund/v1',context,
    ...(power?{powerEntityId:power.entityId,powerCardId:power.cardId}:{}),
    ...(sources.some(s=>s.cardType==='MINION')?{sources}:{}),
    purchaseEntityId:entity.id,purchaseCardId:entity.cardId,shopOwner:ctx.botPlayerId,
    currency,cost,refund,goldBefore:ctx.gold,goldCap:ctx.goldCap??null,
    goldAfter:require('./tempo-plan').goldAfterUpgrade(ctx.gold,cost,refund,ctx.goldCap),
    scope:'guaranteed current balance under observed capacity; unknown higher-cap surplus only after receipt'}};
}
function purchaseRefund(ctx,entity,cardFor,cost){
  return inspectPurchaseRefund(ctx,entity,cardFor,cost).expected;
}
function capturePurchaseRefund(state,action,cardFor){
  const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),entity=ctx?.shop.find(e=>e.id===action.entityId);
  if(!ctx||!entity)return null;
  const resources=require('./health-purchase'),quote=resources.selectionQuote(entity,{...ctx,round:Math.ceil(ctx.turn/2),
    purchaseResources:resources.observe(state),buyCost:state.observedBuyCost},{cardFor,goldBudget:ctx.gold});
  return quote.known&&quote.allowed?purchaseRefund(ctx,entity,cardFor,quote.goldCost):null;
}
function capturePurchaseRefundSources(state,expected){
  return (expected?.sources||[]).map(s=>{
    const raw=state.entities.get(s.entityId),entity=raw&&(state.currentEntity?.(raw)??raw);
    return entity?{id:entity.id,cardId:entity.cardId,cardType:entity.tags.CARDTYPE,
      controller:entity.tags.CONTROLLER,zone:entity.tags.ZONE,active:refundSourceActivity(entity)}:null;
  });
}
function purchaseRefundReceipt(action,before,after){
  const expected=action.purchaseRefundExpected,old=before?.entity,next=after?.entity,
    equal=require('node:util').isDeepStrictEqual;
  const p=before?.purchaseRefundProof,q=after?.purchaseRefundProof;
  const pending={purchaseConfirmed:false,status:'unobserved'};
  if(!expected||!p||!q)return pending;
  const acquired=next?.id===old?.id&&next?.cardId===old?.cardId&&next?.zone==='HAND'
    &&next.controller===expected?.context.playerId&&!before.handCards?.some(e=>e.id===old.id)
    &&after.handCards?.some(e=>e.id===old.id&&e.cardId===old.cardId),
    triple=action.tripleExpected,merged=triple?.stage==='acquisition'
    &&triple.source.id===expected?.purchaseEntityId&&triple.source.cardId===expected?.purchaseCardId
    &&triple.playerId===expected?.context.playerId&&before.tripleRows&&after.tripleRows
    &&require('./triple-reward').verifyTripleAcquisition(triple,before.tripleRows,after.tripleRows)==='confirmed';
  const purchaseConfirmed=equal(p.binding,expected)&&equal(p.context,expected.context)&&equal(q.context,expected.context)
    &&old?.id===expected.purchaseEntityId&&old.cardId===expected.purchaseCardId&&old.zone==='PLAY'&&old.controller===expected.shopOwner
    &&(acquired||merged)&&!(after.shop||[]).includes(old.id)&&before.gold===expected.goldBefore;
  if(!purchaseConfirmed)return pending;
  const matches=(row,source)=>row?.id===source.entityId&&row.cardId===source.cardId
    &&row.cardType===source.cardType&&row.controller===expected.context.playerId&&row.zone==='PLAY';
  const sourcesObserved=expected.sources?expected.sources.every((source,index)=>
    [p.sources?.[index],q.sources?.[index]].every(row=>matches(row,source)&&row.active===true))
    :[p.power,q.power].every(row=>matches(row,{entityId:expected.powerEntityId,cardId:expected.powerCardId,cardType:'HERO_POWER'}));
  const goldBefore=before.gold,goldAfter=after.gold,uncapped=goldBefore-expected.cost+expected.refund;
  const status=!sourcesObserved||!integer(goldAfter)?'unobserved':goldAfter<expected.goldAfter?'pending'
    :goldAfter>uncapped?'ambiguous':'confirmed';
  return {purchaseConfirmed,status,goldBefore,goldAfter,expectedRefund:expected.refund};
}
function verifyPurchaseRefund(action,before,after){
  return purchaseRefundReceipt(action,before,after).status==='confirmed';
}
const SHOP_POWER='BG20_HERO_102p',SHOP_SCHEMA='current-hero-shop-purchase-growth/v1',
  SHOP_TEXT='酒馆中的随从拥有+{1}/+{1}。在你购买3个随从后提升此效果。<i>（还剩{0}个！）</i>',
  entityId=e=>e.id??e.entityId;
function shopPowerRow(source){
  if(!source)return null;
  const counters=_reqDataObservedCounters().observedScriptCounters(source);
  return {id:entityId(source),cardId:source.cardId,cardType:source.tags?.CARDTYPE,
    controller:source.tags?.CONTROLLER,zone:source.tags?.ZONE,
    remaining:counters.scriptDataNum1,amount:counters.scriptDataNum2};
}
function shopRecipientRow(entity){
  return {entityId:entityId(entity),cardId:entity.cardId,controller:entity.tags?.CONTROLLER,
    zone:entity.tags?.ZONE,attack:entity.tags?.ATK,health:entity.tags?.HEALTH};
}
function purchaseShopGrowth(ctx,purchasedEntity,cardFor){
  const context=_reqSpellRuntimeContext().stamp(ctx),current=_reqDataCurrentVisibleState(),
    sources=(ctx.heroPowers||[]).filter(e=>e.cardId===SHOP_POWER&&e.tags?.CONTROLLER===ctx.playerId),
    source=shopPowerRow(sources[0]),card=cardFor(SHOP_POWER),t=purchasedEntity?.tags;
  if(!context||sources.length!==1||source.cardType!=='HERO_POWER'||source.zone!=='PLAY'
    ||!['CONTROLLER','ZONE','CARDTYPE'].every(key=>current.currentTag(sources[0],key))
    ||card?.dbfId!==71455||String(card.type).toUpperCase()!=='HERO_POWER'||card.text!==SHOP_TEXT
    ||![1,2,3].includes(source.remaining)||!integer(source.amount)
    ||t?.CARDTYPE!=='MINION'||t.CONTROLLER!==ctx.botPlayerId||t.ZONE!=='PLAY')return null;
  const triggered=source.remaining===1,recipients=(ctx.shop||[])
    .filter(e=>entityId(e)!==entityId(purchasedEntity)&&e.tags?.CARDTYPE==='MINION').map(shopRecipientRow);
  if(recipients.some(r=>r.controller!==ctx.botPlayerId||r.zone!=='PLAY'
    ||!integer(r.attack)||!integer(r.health)||!['ATK','HEALTH'].every(k=>current.currentTag(
      ctx.shop.find(e=>entityId(e)===r.entityId),k))))return null;
  return {schema:SHOP_SCHEMA,context,powerEntityId:source.id,powerCardId:SHOP_POWER,
    currentRemaining:source.remaining,currentAmount:source.amount,
    afterRemaining:triggered?3:source.remaining-1,afterAmount:source.amount+(triggered?1:0),
    purchaseEntityId:entityId(purchasedEntity),purchaseCardId:purchasedEntity.cardId,
    shopOwner:ctx.botPlayerId,triggered,recipients:recipients.map(r=>({...r,delta:triggered?1:0}))};
}
function projectPurchaseShopGrowth(before,draft,action,cards){
  if(action.kind!=='buy')return {status:'not-applicable'};
  const purchased=(before.shop||[]).find(e=>entityId(e)===action.entityId);
  if(purchased?.tags?.CARDTYPE!=='MINION'||!(before.heroPowers||[]).some(e=>e.cardId===SHOP_POWER
    &&e.tags?.CONTROLLER===before.playerId))return {status:'not-applicable'};
  const cardFor=typeof cards==='function'?cards:id=>cards.getCard(id,false),expected=purchaseShopGrowth(before,purchased,cardFor);
  if(!expected)return {status:'observation_boundary',reasons:['hero-shop-purchase-current-source-unobserved']};
  const source=before.heroPowers.find(e=>entityId(e)===expected.powerEntityId);
  if(expected.triggered&&expected.recipients.length){
    const result=require('./sdk-end-turn').project(draft,source,{cards:typeof cards==='function'
      ?require('./automatic-gem-battlecry').forCardFunction(cards):cards,projectedOrder:true,
      primaryStatSequence:expected.recipients.map(r=>({targetId:r.entityId,targetZone:'SHOP',attack:1,health:1}))});
    if(result.status!=='modeled')return {status:'observation_boundary',reasons:[result.reason||'hero-shop-purchase-native-stats-unobserved']};
  }
  draft.heroPowers=draft.heroPowers.map(e=>entityId(e)===expected.powerEntityId?{...e,
    info:expected.afterRemaining,info2:expected.afterAmount,scriptDataNum1:expected.afterRemaining,scriptDataNum2:expected.afterAmount,
    tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:expected.afterRemaining,TAG_SCRIPT_DATA_NUM_2:expected.afterAmount}}:e);
  draft.transitionEvents=[...(draft.transitionEvents||[]),...expected.recipients.filter(r=>r.delta).map(r=>({
    sourceId:String(expected.powerEntityId),targetId:String(r.entityId),effectId:'current-hero-shop-purchase-growth',
    phase:'recruit',lifetime:'permanent',zone:'shop',attack:1,health:1,benefit:2,uncertainty:'deterministic'}))];
  return {status:'known',expected};
}
function capturePurchaseShopGrowth(state,action,cardFor){
  const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
  if(!ctx)return null;
  const expected=action.heroShopPurchaseExpected,purchased=ctx.shop.find(e=>entityId(e)===action.entityId),
    source=ctx.heroPowers.find(e=>entityId(e)===expected?.powerEntityId&&e.cardId===SHOP_POWER);
  return {context:_reqSpellRuntimeContext().stamp(ctx),
    binding:purchased?purchaseShopGrowth(ctx,purchased,cardFor):null,source:shopPowerRow(source),
    recipients:ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION').map(shopRecipientRow)};
}
// The caller owns the normal acquisition/triple proof. This receipt covers
// only the observed passive counter and the surviving current shop bodies.
function verifyPurchaseShopGrowth(action,before,after){
  const expected=action.heroShopPurchaseExpected,p=before?.heroShopPurchaseProof,q=after?.heroShopPurchaseProof,
    equal=require('node:util').isDeepStrictEqual,sourceMatches=s=>s?.id===expected.powerEntityId
      &&s.cardId===SHOP_POWER&&s.cardType==='HERO_POWER'&&s.controller===expected.context.playerId&&s.zone==='PLAY';
  if(!expected||expected.schema!==SHOP_SCHEMA||action.kind!=='buy'||action.entityId!==expected.purchaseEntityId
    ||action.cardId!==expected.purchaseCardId||!equal(p?.binding,expected)||!equal(p.context,expected.context)
    ||!equal(q?.context,expected.context)||!sourceMatches(p.source)||!sourceMatches(q.source)
    ||p.source.remaining!==expected.currentRemaining||p.source.amount!==expected.currentAmount
    ||q.source.remaining!==expected.afterRemaining||q.source.amount!==expected.afterAmount)return 'unobserved';
  for(const r of expected.recipients){
    const old=p.recipients.find(e=>e.entityId===r.entityId),next=q.recipients.find(e=>e.entityId===r.entityId);
    if(!old||!next||![old,next].every(e=>e.cardId===r.cardId&&e.controller===r.controller&&e.zone==='PLAY')
      ||old.attack!==r.attack||old.health!==r.health||!integer(next.attack)||!integer(next.health)
      ||next.attack<r.attack+r.delta||next.health<r.health+r.delta)return 'unobserved';
  }
  action.heroShopPurchaseReceipt={schema:SHOP_SCHEMA,context:expected.context,powerEntityId:expected.powerEntityId,
    purchaseEntityId:expected.purchaseEntityId,triggered:expected.triggered,remaining:q.source.remaining,amount:q.source.amount,
    currentOwnedStatGain:0,shopStatGain:expected.recipients.reduce((n,r)=>n+2*r.delta,0)};
  return 'confirmed';
}
module.exports = { heroTriggerOpportunity,freeTavernSpellAvailable,expeditionUnlock,projectEternusSpend,projectArtanisPurchases,projectVanessaTier,projectWaxWarbandSpend,inspectPurchaseRefund,purchaseRefund,capturePurchaseRefund,capturePurchaseRefundSources,purchaseRefundReceipt,verifyPurchaseRefund,
  purchaseShopGrowth,projectPurchaseShopGrowth,capturePurchaseShopGrowth,verifyPurchaseShopGrowth };
