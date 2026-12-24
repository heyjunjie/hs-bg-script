'use strict';
const _reqHealthPurchase = () => require('./health-purchase');
const _reqHealthCost = () => require('./health-cost');
const { handCombatBehavior } = require('../data/card-behaviors');
// 成长速度：这张牌**每回合**能给盘面带来多少点属性。
//
// 为什么需要它：语义库以前只标"有没有 gainStats"（布尔），于是
// 「可疑的监狱守卫 +3/+3」和「石器时代顽石 +20/+20 且变三倍」在估值里同权。
// 所有"该买哪张成长牌"的规则，只要没挂上这个数，就都是空的。
//
// 模型：growthPerTurn = 单次增量 × 每回合触发次数 × 目标数 × 折扣
//
//   单次增量  statPerProc（语义库，来自卡面真实数值）
//   触发次数  按触发时机估（perEvent 一回合好几次，endOfTurn 一次，复仇看战斗）
//   目标数    self 1 / single 1 / adjacent 2 / others 4 / tribe 4 / tavern 打折
//   折扣      刚买来的当回合不生效、后期买的滚不了几轮
//
// 这个数是**排序用的相对量**，不是"最终身材"。它的用途是回答
// "这张比那张每回合多长多少"，不是"打到最后能有多大"。

// 每回合触发次数的经验值。perEvent 取 2.2：一回合里"购买/出售/施放"这类
// 事件通常发生 2-4 次，取中位偏保守；缩放到 4 会让"每当…"类牌过分吃香。
// 触发频率从 growth-combo.freqOf 拿（它判 perEvent/perTurn/onCombat/once/static）。
// 语义库里**没有** freq 字段 —— 它是运行时从卡面推的，不要再假设 card.freq 存在。
let freqOf = null;
try { freqOf = require('./growth-combo').freqOf; } catch (_) { /* 保持默认 */ }

const FREQ_PER_TURN = {
  perEvent: 2.2,
  perTurn: 1.0,
  onCombat: 0.7,   // 战斗开始/进击/复仇：一回合一场战斗，最多一两次
  once: 0.25,      // 每场限一次
  static: 0.1,
};

// 目标数。tavern 打折：它强化的是"还没买的牌"，只有后续真买到才兑现。
const TARGET_COUNT = {
  self: 1,
  single: 1,
  pair: 2,
  adjacent: 2,
  others: 4,       // 满场 7 个，除去自己约 4-6 个，取 4
  tribe: 4,        // 同族通常占场上 4-5 个
  tavern: 1.2,
};

// 一次性事件在一局里大约触发几次（按 8 轮生涯估）。
//
// 这里踩过一个坑：一开始我把「战吼 + 亡语 + 进击」当成"每回合各触发一次"，
// 乘了个 2.5 的"段数"，于是优秀保育员算出 28/回合 —— 而它一局最多触发 3 次。
// 正确口径是"**终身总量 ÷ 生涯回合数**"：战吼终身 1 次、亡语 1 次、进击每场
// 战斗 1 次（约 6 次）、复仇按数字约 3 次、回合结束/战斗开始每轮 1 次（约 8 次）。
const LIFETIME_EVENTS = {
  battlecry: 1,
  deathrattle: 1,
  rally: 6,
  avenge: 3,
  endOfTurn: 8,
  startOfCombat: 8,
};
const CAREER_ROUNDS = 8;
const mechanismRules=require('../data/minion-mechanisms.json').rules;
const frozenFacts=require('../data/card-catalog.json').records;
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const entityId=e=>e?.id??e?.entityId;

// This adapter prices an observed event opportunity, not an assumed number
// of generic purchases/plays per turn. The family is selected by the frozen
// event/effect rule and normal/golden relation, never by a card-name list.
function assessConditionedGrowth(card,ctx={}){
 const cardId=card?.cardId||card?.id,facts=frozenFacts[cardId],baseId=mechanismRules[cardId]?cardId:facts?.identity.normalId;
 const rule=mechanismRules[baseId],buff=rule?.effects?.find(e=>e.operation==='add-stats'&&e.targets?.owner==='self'),
  damage=rule?.effects?.find(e=>e.operation==='deal-damage'&&e.targets==='friendly-hero');
 if(!rule?.triggers?.some(t=>t.event==='friendly-demon-played')||!buff||!integer(damage?.amount))return null;
 const conditions=['source-must-enter-and-remain-on-board-before-another-demon-is-played',
  'complete-the-actual-affordable-play-prefix-with-space-and-valid-targets','survive-every-same-event-hero-damage',
  'reobserve-hand-after-play-effects-before-any-later-purchase'];
 const unknown=[],future={status:'conditional-unpriced',conditions:['obtain-and-play-actual-future-demons',
  'retain-engine-and-maintain-gold-board-space-and-hero-survival'],unknown:['future-demon-identities-and-plays','future-hero-damage-and-retention']};
 const matches=e=>e?.cardId===cardId,rows=[...(ctx.board||[]),...(ctx.hand||[]),...(ctx.shop||[])].filter(matches);
 const source=matches(ctx.liveEntity)?ctx.liveEntity:rows.length===1?rows[0]:null;
 const owned=(ctx.board||[]).some(e=>entityId(e)===entityId(source)&&e.cardId===cardId),
  inHand=(ctx.hand||[]).some(e=>entityId(e)===entityId(source)&&e.cardId===cardId),
  inShop=(ctx.shop||[]).some(e=>entityId(e)===entityId(source)&&e.cardId===cardId);
 const out={source:{entityId:entityId(source)??null,cardId,scope:owned?'owned-board':inHand?'prospective-hand':inShop?'prospective-shop':'unbound',
  sourceCostAlreadyPaid:Number.isFinite(ctx.purchaseSourceCost)?ctx.purchaseSourceCost:null},
  event:'friendly-demon-played',status:'partial',currentTriggers:0,currentStatGain:0,currentHeroDamage:0,currentRewoundDamage:0,currentPurchaseHealth:0,
  healthPurchaseEvents:[],currentRisk:0,conditions,unknown,future};
 const boundary=reason=>{unknown.push(reason);return out;};
 if(!source||!Array.isArray(ctx.board)||!Array.isArray(ctx.hand)||!Array.isArray(ctx.shop))return boundary('current-source-or-zones-unobserved');
 if(!owned&&!inHand&&!inShop)return boundary('source-not-present-in-current-zones');
 const cardFor=ctx.cardFor||(typeof ctx.cards?.getCard==='function'?id=>ctx.cards.getCard(id,false):null),definition=cardFor?.(cardId);
 const golden=baseId!==cardId,repeat=golden?2:1,expected=golden?rule.sourceText.replace(/。$/,'，触发两次。'):rule.sourceText;
 if(!definition||definition.id!==cardId||definition.dbfId!==facts?.identity.dbfId||definition.type!=='Minion'
  ||definition.set!=='Battlegrounds'||definition.text!==expected
  ||golden&&frozenFacts[baseId]?.identity.goldenId!==cardId)return boundary('current-event-family-definition-unbound');
 const current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),t=source.tags||{};
 if(t.CARDTYPE!=='MINION'||!['PLAY','HAND'].includes(t.ZONE)||!integer(ctx.playerId)||ctx.playerId<=0
  ||t.CONTROLLER!==(inShop?ctx.botPlayerId:ctx.playerId)||t.SILENCED===1||t.DORMANT===1)
  return boundary('current-growth-source-unavailable');
 const attack=slots.read(source,buff.attack?.slot).value,health=slots.read(source,buff.health?.slot).value;
 if(!integer(attack)||!integer(health))return boundary('current-growth-amounts-unobserved');
 if(!Number.isFinite(ctx.health)||ctx.health<=0)return boundary('current-hero-survival-unobserved');
 if(!integer(ctx.gold)||!integer(ctx.boardMax??7))return boundary('current-play-budget-unobserved');
 if(Number.isFinite(ctx.recruitRemainingMs)&&ctx.recruitRemainingMs<=0)return boundary('current-recruit-window-ended');
 let spaces=Math.max(0,(ctx.boardMax??7)-ctx.board.length-(owned?0:1)),gold=ctx.gold,life=ctx.health;
 if(inShop&&_reqHealthPurchase().currency(source)==='health'){
  const payment=_reqHealthPurchase().check(source,ctx,{cardFor});
  if(payment.status!=='source-bound'||!payment.allowed)return boundary('growth-source-health-payment-unobserved');
  // The caller's purchase valuation prices this source payment separately.
  // Reduce only the subsequent survival budget; do not charge it twice.
  life-=payment.price;out.source.healthPayment=payment.price;
 }
 const effective=require('../data/current-effective-races'),normalize=require('../data/current-static-races').normalize;
 const eligible=(entity,zone)=>{
  const e=entity,tags=e?.tags||{};
  if(entityId(e)===entityId(source)||tags.CARDTYPE!=='MINION'||tags.CONTROLLER!==(zone==='shop'?ctx.botPlayerId:ctx.playerId)
   ||tags.ZONE!==(zone==='shop'?'PLAY':'HAND')||tags.DORMANT===1)return false;
  const resolved=effective.read(e,ctx,cardFor);
  if(!resolved){unknown.push('current-demon-type-unobserved:'+entityId(e));return false;}
  const races=resolved.races.map(normalize);
  if(!races.some(r=>r==='DEMON'||r==='ALL'))return false;
  if(!resolved.modifier&&['CARDRACE','CARDRACE2'].some(key=>tags[key]!=null
   &&(!current.currentTag(e,key)||!races.includes(normalize(tags[key]))))){unknown.push('current-demon-type-conflict:'+entityId(e));return false;}
  return true;
 };
 const candidates=[...ctx.hand.filter(e=>eligible(e,'hand')).map(entity=>({entity,kind:'play',price:0})),
  ...ctx.shop.filter(e=>eligible(e,'shop')).map(entity=>({entity,kind:'buy',price:ctx.buyCost}))];
 if(!candidates.length){out.status='current-no-opportunity';unknown.push('no-current-other-demon-in-hand-or-shop');return out;}
 if(!Array.isArray(ctx.legal))return boundary('actual-current-play-and-buy-options-unobserved');
 if(!owned&&!ctx.legal.some(a=>a.kind===(inShop?'buy':'play')&&a.entityId===entityId(source)
  &&(!a.cardId||a.cardId===cardId)))return boundary('growth-source-entry-prefix-unavailable');
 if(inShop&&!integer(ctx.purchaseSourceCost))return boundary('growth-source-purchase-budget-not-bound');
 if(!spaces&&candidates.length)unknown.push('another-demon-requires-a-real-board-space-prefix');
 // Each current source's self-damage shares the same event. Count all known
 // family copies for survival, but attribute only this source's risk here.
 const familyCopies=ctx.board.filter(e=>{const f=frozenFacts[e.cardId];return (e.cardId===baseId||f?.identity.normalId===baseId)
  &&e.tags?.CONTROLLER===ctx.playerId&&e.tags.CARDTYPE==='MINION'&&!e.tags.SILENCED&&!e.tags.DORMANT;});
 const hasRewinder=ctx.board.some(e=>['BG26_174','BG26_174_G'].includes(e.cardId)&&!e.tags?.SILENCED&&!e.tags?.DORMANT);
 const sourceGoldPurchase=inShop&&_reqHealthPurchase().currency(source)==='gold'
  &&integer(ctx.handMax)&&ctx.hand.length<ctx.handMax;
 const projectedSourceHand=sourceGoldPurchase?{...source,tags:{...source.tags,ZONE:'HAND',CONTROLLER:ctx.playerId}}:null;
 const otherDamage=familyCopies.filter(e=>entityId(e)!==entityId(source)).reduce((sum,e)=>sum+damage.amount*(e.cardId===baseId?1:2),0);
 // Existing engines also react when a prospective source is itself played
 // as a Demon; this happens before that new source's later growth events.
 if(!owned&&otherDamage){
  const sourceRaces=effective.read(source,ctx,cardFor);
  if(!sourceRaces)return boundary('growth-source-entry-type-unobserved');
  if(sourceRaces.races.map(normalize).some(r=>r==='DEMON'||r==='ALL')){
   out.source.entryHeroDamage=otherDamage;
   const entryContext=projectedSourceHand?{...ctx,hand:[...ctx.hand,projectedSourceHand]}:ctx,
    entry=(inHand||projectedSourceHand)&&hasRewinder?require('./weaver-play-growth').inspect(entryContext,{action:{kind:'play',entityId:entityId(source)}},ctx.cards):null,
    entryRewound=entry?.rewinder&&life>Math.max(...entry.sources.map(s=>s.damagePerEvent));
   if(entryRewound)out.source.entryRewoundDamage=otherDamage;
   else{if(life<=otherDamage)return boundary('growth-source-entry-damage-would-be-lethal');life-=otherDamage;}
  }
 }
 const observedPlayLimit=Number.isFinite(ctx.opportunities?.playDemon)&&ctx.opportunities.playDemon>=0
  ?Math.floor(ctx.opportunities.playDemon):Infinity;
 let handPlays=0,healthPurchases=0,handOccupancy=ctx.hand.length-(inHand?1:0);
 for(const {entity,kind,price} of candidates){
  if(!spaces)break;
  if(kind==='play'&&handPlays>=observedPlayLimit)continue;
  const option=ctx.legal.find(a=>a.kind===kind&&a.entityId===entityId(entity)&&(!a.cardId||a.cardId===entity.cardId));
  if(!option)continue;
  let paidGold=price,paidHealth=0,healthPayment=false;
  if(kind==='buy'){
   if(!integer(ctx.handMax)||handOccupancy>=ctx.handMax)continue;
   const payment=_reqHealthPurchase().selectionQuote(entity,ctx,{cardFor,goldBudget:gold});
   if(!payment.known){unknown.push('demon-purchase-payment-unobserved:'+entityId(entity));continue;}
   if(!payment.allowed)continue;
   if(payment.currency==='health'){
    // Entry via an earlier health purchase changes the available life and
    // must be observed before pricing a second payment.
    if(healthPurchases||inShop&&_reqHealthPurchase().currency(source)==='health'){
     unknown.push('subsequent-demon-health-payment-requires-observation');continue;
    }
    paidHealth=payment.healthPrice;healthPayment=true;
   }
   paidGold=payment.goldCost;
  }
  const profile=require('../data/effects').effectProfile(entity.cardId,ctx.cards);
  if(profile?.targetType&&profile.targetType!=='none'&&(!option.targets?.length||kind==='buy')){
   unknown.push('current-demon-play-target-prefix-unobserved:'+entityId(entity));continue;
  }
  const c=cardFor(entity.cardId),preview=require('./demon-play-growth').demonDiscoveryPreview(entity,ctx,{cards:ctx.cards,card:cardFor});
  if(/发现一张恶魔.*伤害/.test(String(c?.text||'').replace(/<[^>]*>|\s/g,''))&&!preview){unknown.push('demon-discovery-hero-damage-unobserved');continue;}
  if(['BG26_174','BG26_174_G'].includes(entity.cardId)){unknown.push('played-rewinder-entry-order-unobserved');continue;}
  const primaryDamage=preview?.heroDamage.max||0,sameEventDamage=damage.amount*repeat;
  // A current gold purchase can supply the same Rewinder loop after its
  // arrival and a fresh legal play. This is conditional, never a received card.
  const projectedHand=hasRewinder&&kind==='buy'&&!healthPayment?{...entity,tags:{...entity.tags,ZONE:'HAND',CONTROLLER:ctx.playerId}}:null,
   sourceBoard=hasRewinder&&(inHand||projectedSourceHand)?{...(projectedSourceHand||source),tags:{...(projectedSourceHand||source).tags,ZONE:'PLAY'}}:null,
   modelContext=projectedHand||sourceBoard?{...ctx,board:sourceBoard?[...ctx.board,sourceBoard]:ctx.board,
    hand:[...ctx.hand.filter(e=>!sourceBoard||entityId(e)!==entityId(source)),...(projectedHand?[projectedHand]:[])]}:ctx,
   modeled=hasRewinder&&(owned||inHand||projectedSourceHand)&&(kind==='play'||projectedHand)&&!primaryDamage&&!healthPurchases
   ?require('./weaver-play-growth').inspect(modelContext,{action:{kind:'play',entityId:entityId(entity)}},ctx.cards):null,
   rewound=modeled?.rewinder&&life-paidHealth>Math.max(...modeled.sources.map(s=>s.damagePerEvent));
  if(!rewound&&life<=paidHealth+sameEventDamage+otherDamage+primaryDamage){unknown.push('same-event-hero-damage-would-be-lethal');continue;}
  life-=paidHealth+(rewound?0:sameEventDamage+otherDamage+primaryDamage);gold-=paidGold;spaces--;
  if(healthPayment){healthPurchases++;out.currentPurchaseHealth+=paidHealth;
   out.healthPurchaseEvents.push({entityId:entityId(entity),cardId:entity.cardId,amount:paidHealth});}
  if(kind==='play'){handPlays++;handOccupancy--;}
  out.currentTriggers++;out.currentStatGain+=(attack+health)*repeat;out.currentHeroDamage+=sameEventDamage;
  if(rewound)out.currentRewoundDamage+=sameEventDamage;
 }
 out.currentRisk=(out.currentHeroDamage-out.currentRewoundDamage+out.currentPurchaseHealth)*_reqHealthCost().lifeValue(ctx);
 out.status=out.currentTriggers?'current-conditional-opportunity':'current-no-opportunity';
 if(!out.currentTriggers)unknown.push('no-current-affordable-other-demon-play-prefix');
 return out;
}

// 这张牌的"每回合等效触发次数"。
// 持续型（每当/每回合）直接用 FREQ_PER_TURN；一次性事件用终身次数 ÷ 生涯轮数，
// 两者取大 —— 一张牌同时有"回合结束"和"战吼"时，回合结束那条才是主力。
function eventRatePerTurn(card) {
  const t = (card && card.triggers) || [];
  let sum = 0;
  for (const x of t) {
    if (LIFETIME_EVENTS[x] == null) continue;
    sum += LIFETIME_EVENTS[x];
  }
  // **求和**不是取最大：一张牌同时有战吼/亡语/进击时，三段各自独立结算，
  // 取最大会把优秀保育员（1+1+6 次）当成"只触发 6 次"，低估 25%。
  return sum / CAREER_ROUNDS;
}

// 相对型成长（卡面没有固定数字，拿的是"某个东西的属性值"或"翻倍"）。
// 这类占池内随从约 14%（251 张），它们的量级取决于场面，不能给固定值。
// 用一个"以当前盘面均值为基准"的等价估算。
const RELATIVE_PATTERNS = [
  [/获得(其|目标|被消灭随从|你手牌中|你最左边|你最右边|酒馆中|等同于)[^。]{0,14}属性/, 'copy-stats'],
  [/属性值(翻倍|变为[二三]倍|变为.{1,3}倍)/, 'multiply'],
  [/获得本随从的(最大)?属性值/, 'copy-self'],
  [/获得[^。]{0,8}的属性值/, 'copy-stats'],
];

function relativeKind(card) {
  const txt = String((card && card.numText) || (card && card.textPlain) || '');
  for (const [re, kind] of RELATIVE_PATTERNS) if (re.test(txt)) return kind;
  return null;
}

/**
 * 每回合能长多少属性（攻击+生命）。
 * @param {object} card  语义库条目
 * @param {object} ctx   { boardMean, boardSize, round }
 */
function entryOnly(card) {
  const triggers=card?.triggers||[];
  // A referenced Battlecry (Brann's aura) is not an entry effect of this body.
  const mechanics=card?.mechanics||[];
  return (mechanics.includes('BATTLECRY')||mechanics.includes('CHOOSE_ONE'))
    &&!mechanics.includes('AURA')&&!triggers.some(t=>t!=='battlecry');
}
function growthPerTurn(card, ctx = {}) {
  if (!card) return 0;
  const live=ctx.liveEntity,owned=live&&entityId(live)!=null&&(ctx.board||[]).some(e=>entityId(e)===entityId(live)&&e.cardId===live.cardId);
  if(owned&&(live.tags?.SILENCED||live.tags?.DORMANT))return 0;
  if(owned&&((card.triggers||[]).includes('battlecry')||(card.mechanics||[]).includes('CHOOSE_ONE')||(card.effects||[]).includes('chooseOne'))){
    // The body is already deployed: its entry effect has been spent. New
    // replay resources are evaluated as actual actions, never as another
    // free battlecry every future turn. Keep any separate remaining trigger.
    const remaining=(card.triggers||[]).filter(t=>t!=='battlecry');
    if(entryOnly(card)||!remaining.length)return 0;
    card={...card,triggers:remaining};
  }
  // The existing transition and combat models price these effects against
  // eligible sources and recipients. They do not get a separate event-rate estimate.
  const cardId=card.cardId||card.id;
  if(require('./end-turn-shop-consume').supports({cardId})
    ||require('./sdk-discard-growth').IDS.has(cardId)
    ||handCombatBehavior(cardId)?.kind==='grow-in-hand-for-murloc-payoff'
    ||require('../engine/adapters/engine-current-combat-primary-adapter').supportsCombatHandStatGrowth(cardId))return 0;
  const conditional=assessConditionedGrowth(card,ctx);
  if(conditional)return conditional.currentStatGain;
  const text=String(card.textPlain||card.numText||'');
  const combatOnly=(card.triggers||[]).some(t=>['startOfCombat','deathrattle','rally','avenge'].includes(t))
    &&!(card.triggers||[]).some(t=>['battlecry','endOfTurn','startOfTurn','activate'].includes(t));
  if((/在战斗中|本场战斗|仅限本场|直到回合结束|直到下回合/.test(text)||combatOnly)
    &&!/永久/.test(text)&&ctx.retentionProven!==true)return 0;
  const freqKey = (typeof freqOf === 'function' ? freqOf(card) : card.freq) || 'static';
  let sustained = FREQ_PER_TURN[freqKey] ?? FREQ_PER_TURN.static;
  // 「发动（N）」是主动动作。跟 activation-model 一样，每个实体先计
  // 一次；额外次数必须由当前剩余次数提供，不能把全部金币当作次数。
  // freqOf 只认卡面里的"每当/回合结束"字样，认不出发动，会把它判成 static(0.1)，
  // 于是可疑的监狱守卫（+3/+3 主动发动）算出 0.6/回合 —— 比一张白板强不了多少。
  if((card.triggers||[]).includes('activate')){
    const id=card.cardId||card.id;
    const entity=ctx.liveEntity||[...ctx.board||[],...ctx.hand||[],...ctx.shop||[]].find(e=>e.cardId===id);
    const cost=ctx.activationCost??entity?.tags?.INTERACTABLE_OBJECT_COST;
    const gold=ctx.growthGoldBudget??ctx.gold;
    const uses=entity?.tags?.EXHAUSTED===1?0:(ctx.remainingUses??(cost>0?1:null));
    if(!Number.isFinite(cost)||cost<0||!Number.isFinite(gold)||gold<0)return 0;
    if(cost===0&&!Number.isSafeInteger(uses))return 0;
    sustained=Math.min(cost>0?Math.floor(gold/cost):uses,uses??Infinity);
    if(sustained<=0)return 0;
  }
  // 一次性事件（战吼/亡语/进击/复仇）折算成"每回合等效次数"
  const freq = (card.triggers||[]).includes('activate')?sustained:Math.max(sustained, eventRatePerTurn(card));

  // ── 1. 固定数值型 ──
  if (Number.isFinite(card.statPerProc) && card.statPerProc > 0) {
    const targets = TARGET_COUNT[card.statTargets] ?? 1;
    let v = card.statPerProc * freq * targets;
    return v;
  }

  // ── 2. 相对型：拿别人的属性值 ──
  const kind = relativeKind(card);
  const mean = Number.isFinite(ctx.boardMean) ? ctx.boardMean : 12;   // 盘面均值默认 12（约 T3 身材）
  if (kind === 'copy-stats' || kind === 'copy-self') {
    // 一次触发 ≈ 复制一份均值身材，但只加给 1 个目标
    return mean * freq;
  }
  if (kind === 'multiply') {
    // 翻倍：增量 = 目标当前属性（按均值算），一回合一次
    return mean * 0.8 * Math.min(1.5, freq);
  }

  // ── 3. 纯倍率/资源型：自己不长身材，交给 combo/multiplier 逻辑 ──
  return 0;
}

function evaluateGrowth({board=[],hand=[],state={},resources={},horizon=1,semOf=()=>null}){
 let gold=resources.gold??state.gold,spent=0,gain=0,conditionedGain=0,currentRisk=0;const events=[],unknown=[],healthPayments=new Map();
 if(!Number.isFinite(gold)||gold<0)return {status:'unknown',permanentGain:null,goldSpent:null,events,unknown:['gold']};
 const active=[],passive=[];
 for(const entity of board){const sem=semOf(entity.cardId);if(!sem){unknown.push(entity.cardId);continue;}
  if(sem.triggers?.includes('activate'))active.push({entity,sem});else passive.push({entity,sem});
 }
 // The budget belongs to the board, not independently to every engine.
 active.sort((a,b)=>(b.sem.statPerProc||0)/(b.entity.tags?.INTERACTABLE_OBJECT_COST||1)-(a.sem.statPerProc||0)/(a.entity.tags?.INTERACTABLE_OBJECT_COST||1));
 for(const {entity,sem} of [...passive,...active]){
  const isActive=sem.triggers?.includes('activate'),cost=entity.tags?.INTERACTABLE_OBJECT_COST;
  const remainingUses=entity.tags?.EXHAUSTED===1?0:(resources.uses?.[entity.id]??(cost>0?1:undefined));
  const growthContext={...state,board,hand,gold,liveEntity:entity,remainingUses,
    retentionProven:resources.retention?.[entity.id]===true};
  const conditioned=assessConditionedGrowth({...sem,cardId:entity.cardId},growthContext);
  const amount=growthPerTurn({...sem,cardId:entity.cardId},{...growthContext,
    retentionProven:resources.retention?.[entity.id]===true});
  const uses=isActive&&Number.isFinite(cost)?cost>0?Math.floor(gold/cost):remainingUses??0:0;
  const paid=isActive&&amount>0?Math.min(uses,remainingUses??Infinity)*cost:0;
  if(isActive&&!Number.isFinite(cost))unknown.push('activation-cost:'+entity.id);
  gold-=paid;spent+=paid;gain+=amount;
  if(conditioned){conditionedGain+=amount;
   currentRisk+=(conditioned.currentHeroDamage-conditioned.currentRewoundDamage)*_reqHealthCost().lifeValue(growthContext);
   for(const payment of conditioned.healthPurchaseEvents||[]){
    const prior=healthPayments.get(payment.entityId);
    if(prior&&prior.amount!==payment.amount)unknown.push('health-purchase-shared-price-conflict:'+payment.entityId);
    if(!prior||payment.amount>prior.amount)healthPayments.set(payment.entityId,payment);
   }
   unknown.push(...conditioned.unknown.map(reason=>entity.cardId+':'+reason),'conditioned-future-growth-unpriced:'+entity.cardId);}
  events.push({entityId:entity.id,cardId:entity.cardId,permanentGain:amount,goldSpent:paid,scope:conditioned?'current-event-conditional-opportunity':'estimate-not-observed',
   ...(conditioned?{conditioned}: {})});
 }
 currentRisk+=[...healthPayments.values()].reduce((sum,p)=>sum+p.amount,0)*_reqHealthCost().lifeValue(state);
 return {status:unknown.length?'partial':'estimated',permanentGain:(gain-conditionedGain)*Math.max(0,horizon)+conditionedGain,
  perTurn:gain,conditionedCurrentGain:conditionedGain,currentRisk,goldSpent:spent,
  horizon,events,unknown,handResourceCount:hand.length,model:'linear-known-prefix-no-invented-future-gold'};
}

/**
 * 这张牌作为"成长件"值多少分（用于采购排序）。
 * 不直接用 growthPerTurn 的原因是：越晚买，能滚的回合越少。
 * 用剩余回合折现，和 brain.growthFactor 的口径一致。
 */
function growthScore(card, ctx = {}) {
  const per = growthPerTurn(card, ctx);
  if (!per) return 0;
  const round = Number.isFinite(ctx.round) ? ctx.round : 1;
  const left = Math.max(0, 13 - round);
  // 折现：早期每一分成长都能滚满，后期只能滚一两轮。
  // 用 sqrt 而不是线性：成长是复利，前几轮的价值远高于后几轮。
  const horizon = Math.sqrt(left + 1) / Math.sqrt(12);   // 第 1 轮 = 1.0，第 12 轮 ≈ 0.4
  return per * horizon;
}

/** 一句话解释，给日志和审计用 */
function describe(card, ctx = {}) {
  if (!card) return '无';
  const conditional=assessConditionedGrowth(card,ctx);
  if(conditional)return `当前条件触发${conditional.currentTriggers}次，成长${conditional.currentStatGain}属性，英雄自伤${conditional.currentHeroDamage}；未来需真实恶魔、资金和空位`;
  const per = growthPerTurn(card, ctx);
  if (!per) {
    const k = relativeKind(card);
    return k ? `相对型成长（${k}），无固定数值` : '无成长';
  }
  const bits = [];
  if (card.statPerProc > 0) bits.push(`单次 +${card.statPerProc}`);
  const fk = (typeof freqOf === 'function' ? freqOf(card) : card.freq) || 'static';
  bits.push(`频率 ${fk}×${FREQ_PER_TURN[fk] ?? 0.1}`);
  bits.push(`目标 ${card.statTargets || 'self'}×${TARGET_COUNT[card.statTargets] ?? 1}`);
  const ev = eventRatePerTurn(card);
  if (ev > 0) bits.push(`事件 ${ev.toFixed(2)}/轮`);
  return `${bits.join(' × ')} = ${per.toFixed(1)}/回合`;
}

module.exports = {
  growthPerTurn, growthScore, describe, relativeKind, entryOnly,
  evaluateGrowth,
  assessConditionedGrowth,
  FREQ_PER_TURN, TARGET_COUNT, LIFETIME_EVENTS, eventRatePerTurn,
};
