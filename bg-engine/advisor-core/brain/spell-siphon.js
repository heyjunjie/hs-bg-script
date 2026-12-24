'use strict';
const _reqCardPlayedGift = () => require('./card-played-gift');
const _reqDarkDiscovery = () => require('./dark-discovery');
const _modDataCardCatalog = require('../data/card-catalog.json');
const {spellTriggerSource}=require('./spell-trigger-source');
const {RULES,text}=require('../data/spell-siphon-rules');
const current=require('../data/current-visible-state'),activity=require('../data/current-activity');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const id=e=>e.id??e.entityId;
let _dd,_cpg,_cer,_cat;
const ddMod=()=>_dd??(_dd=_reqDarkDiscovery());
const cpgMod=()=>_cpg??(_cpg=_reqCardPlayedGift());
const cerMod=()=>_cer??(_cer=require('../data/current-effective-races'));
const catalogRecords=()=>_cat??(_cat=_modDataCardCatalog.records);
const projectedGiftCarrier=(unit,owner)=>require('./minion-copy').isCopiedProjection(unit)
 ||!!require('./triple-reward').mergedFormSource(unit,owner);
const currentTextMatches=(value,amount,counter)=>value==null||[text(amount),text(amount).replace('{1}',String(counter))].includes(value);
const unknownSlot=tags=>Object.entries(tags||{}).some(([k,v])=>/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(k)
 &&(k==='TAG_SCRIPT_DATA_NUM_1'?v!=null&&!integer(v):k!=='TAG_SCRIPT_DATA_NUM_2'&&v!=null&&v!==0));
// SDK779 inherits a missing attack count from the observed health count.
// Neither axis is inferred from an absent global counter or default zero.
const attackCounter=e=>e.tagScriptDataNum1??e.tagScriptDataNum2;
function nativeSpellSiphon(){
 const simDir=require('node:path').dirname(require.resolve('@firestone-hs/simulate-bgs-battle/package.json'));
 return require('../data/upstream-rule-loader').load(simDir,'dist/cards/impl/enchantments/spell-siphon.js').SpellSiphon;
}
const CARRIER_KEYS=['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH','HAS_DARK_GIFT','AURA','DARK_GIFT_ENTITY','COPIED_FROM_ENTITY_ID','SILENCED','DORMANT'];
function currentCarrier(unit,watermark=null){
 const s=activity.read(unit,'SILENCED').value,d=activity.read(unit,'DORMANT').value;
 return s===false&&d===false&&CARRIER_KEYS.every(k=>!Object.hasOwn(unit.tags||{},k)||current.currentTag(unit,k)
  &&(!integer(watermark)||!unit.tagSources?.[k]||unit.tagSources[k].line<=watermark));
}
function currentAttachment(e,rule){
 const raw=e?.sourceTags,unit={id:e?.entityId,cardId:e?.cardId,tags:raw,tagSnapshot:e?.tagSnapshot,tagSources:e?.tagSources,memoryScriptSlots:e?.memoryScriptSlots,live:e?.live},
  keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','IS_NIGHTMARE_BONUS',...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1)),'COPIED_FROM_ENTITY_ID','CARDTEXT'];
 return !!raw&&keys.every(k=>!Object.hasOwn(raw,k)||current.currentTag(unit,k))
  &&(e.tagScriptDataNum1??null)===(raw.TAG_SCRIPT_DATA_NUM_1??null)
  &&currentTextMatches(e.cardText,rule.amount,e.tagScriptDataNum2);
}
function captureCurrent(unit,watermark=null){
 const keys=CARRIER_KEYS.filter(k=>Object.hasOwn(unit?.tags||{},k)),live=current.memoryNumberView(unit,keys);
 return {id:id(unit),cardId:unit.cardId,tags:Object.fromEntries(keys.map(k=>[k,unit.tags[k]])),
  tagSnapshot:structuredClone(unit.tagSnapshot??null),tagSources:Object.fromEntries(keys.filter(k=>unit.tagSources?.[k]).map(k=>[k,structuredClone(unit.tagSources[k])])),
  ...(live?{live}:{}),watermark:integer(watermark)?watermark:null};
}
function capturedCurrent(row){
 const e=row?.siphonCurrentObservation,t=e?.tags;
 if(!e||e.id!==row.id||e.cardId!==row.cardId||t?.CONTROLLER!==row.controller||t.ZONE!==row.zone||t.CARDTYPE!==row.cardType
  ||t.DARK_GIFT_ENTITY!==row.darkGiftEntity||t.HAS_DARK_GIFT!==row.hasDarkGift||t.AURA!==row.aura
  ||Object.hasOwn(row,'copiedFromEntityId')&&t.COPIED_FROM_ENTITY_ID!==row.copiedFromEntityId
  ||Object.hasOwn(row,'darkGiftEntityObserved')&&Object.hasOwn(t,'DARK_GIFT_ENTITY')!==row.darkGiftEntityObserved
  ||row.attack!=null&&row.attack!==t.ATK||row.health!=null&&row.health!==t.HEALTH||!currentCarrier(e,e.watermark))return null;
 return e;
}
const NON_CAST_DEATHRATTLES={
 BG36_MidGameEffect_000te2:{dbf:132223,gift:'BG36_MidGameEffect_000t',giftDbf:132192,slot6:120225,
  text:'<b>亡语：</b>使另一个友方随从获得本随从的攻击力。',giftText:'+10攻击力。<b>亡语：</b>使另一个友方随从获得本随从的攻击力。'},
 BG36_MidGameEffect_000t2e2:{dbf:132224,gift:'BG36_MidGameEffect_000t2',giftDbf:132200,slot6:null,
  text:'<b>亡语：</b>使另一个友方随从获得本随从的生命值上限。',giftText:'+10生命值。<b>亡语：</b>使另一个友方随从获得本随从的生命值上限。'},
 BG36_MidGameEffect_000t5e2:{dbf:132227,gift:'BG36_MidGameEffect_000t5',giftDbf:132203,slot6:120225,
  text:'<b>亡语：</b>随机获取一张酒馆法术牌。',giftText:'<b>亡语：</b>随机获取一张酒馆法术牌。'},
 BG36_MidGameEffect_000t52e:{dbf:132738,gift:'BG36_MidGameEffect_000t52',giftDbf:132734,slot6:120225,
  text:'<b>亡语：</b>获得2次免费的<b>刷新</b>。',giftText:'<b>亡语：</b>获得2次免费的<b>刷新</b>。'},
 BG36_MidGameEffect_000t61e:{dbf:132836,gift:'BG36_MidGameEffect_000t61',giftDbf:132835,slot6:null,
  text:'<b>亡语：</b>召唤一个具有本随从属性值的魔像。',giftText:'<b>亡语：</b>召唤一个具有本随从属性值的魔像。'},
};
const HARPY={attachment:'EDR_100t13e',dbf:120226,gift:'BG36_MidGameEffect_000t13',giftDbf:132279,slot6:120225,
 text:'<b>圣盾</b>，<b>风怒</b>',giftText:'<b>圣盾</b>。<b>风怒</b>'};
function nonCastDefinition(card,cardId,dbf,type,set,text,slot6){
 return card?.id===cardId&&card.dbfId===dbf&&card.type===type&&card.set===set&&card.text===text
  &&(card.tags?.CARDTEXT==null||card.tags.CARDTEXT===text)
  &&[1,2,3,4,5,6].every(n=>{const key='TAG_SCRIPT_DATA_NUM_'+n,expected=n===6?slot6:null;
   return (card.scriptNums?.[n-1]??card.tags?.[key]??null)===expected
    &&(card.tags?.[key]==null||card.tags[key]===expected);});
}
// 四类**非施法时触发**的真实赐福（原局 226 t19 / 233 t19 的载体上就挂着它们）。
// 它们不响应"施放法术"，所以不能让任何一次无关施法被 `dark-gift-cast-attachment-unmodeled` 全盘拒绝。
// 逐字冻结原文 + 精确 DBF + 当前附着/复制归属 + IS_NIGHTMARE_BONUS + 动态槽位，
// 不做正则通放，也不用 plain() 去 HTML/空白偷过（R43）。
const NON_CAST_TURN_GIFTS={
 BG36_MidGameEffect_000t12e:{dbf:132278,gift:'BG36_MidGameEffect_000t12',giftDbf:132276,
  text:'<b>复生</b>，且<b>复生</b>时会具有所有属性值和<b>额外关键词</b>。',
  giftText:'<b>复生</b>，且<b>复生</b>时会具有所有属性值和<b>额外关键词</b>。',
  trigger:'combat-reborn-retained',slot6:null,countdown:false,stats:false},
 BG36_MidGameEffect_000t50e:{dbf:132736,gift:'BG36_MidGameEffect_000t50',giftDbf:132732,
  text:'可永久保留战斗阶段获得的<b><b>额外关键词</b></b>和双倍属性值。',
  giftText:'可永久保留战斗阶段获得的<b><b>额外关键词</b></b>和双倍属性值。',
  trigger:'combat-retention',slot6:120225,countdown:false,stats:false},
 BG36_MidGameEffect_000t14e:{dbf:132449,gift:'BG36_MidGameEffect_000t14',giftDbf:132441,
  text:'本随从为金色，但不会获得三连奖励。',
  giftText:'本随从为金色，但不会获得三连奖励。',
  trigger:'golden-no-triple-reward',slot6:null,countdown:false,stats:false},
 BG36_MidGameEffect_000t60e:{dbf:132834,gift:'BG36_MidGameEffect_000t60',giftDbf:132833,
  text:'攻击时<b>免疫</b>。',giftText:'攻击时<b>免疫</b>。',
  trigger:'carrier-attack',slot6:null,countdown:false,stats:false},
 BG36_MidGameEffect_000t66e:{dbf:133352,gift:'BG36_MidGameEffect_000t66',giftDbf:133351,
  text:'<b>进击：</b>在你的下3次<b>刷新</b>中各添加一个恶魔<b>饲料</b>。',
  giftText:'<b>进击：</b>在你的下3次<b>刷新</b>中各添加一个恶魔<b>饲料</b>。',
  trigger:'rally-fodder-refreshes',slot6:120225,countdown:false,stats:false},
 BG36_MidGameEffect_000t9e2:{dbf:132231,gift:'BG36_MidGameEffect_000t9',giftDbf:132207,
  text:'<b>战斗开始时：</b>获得本随从左边的随从的攻击力。',
  giftText:'<b>战斗开始时：</b>获得本随从左边的随从的攻击力。',
  trigger:'start-of-combat-left-attack',slot6:null,countdown:false,stats:false},
 // Identifying a non-cast trigger does not model its countdown or payout.
 BG36_MidGameEffect_000t4e2:{dbf:132226,gift:'BG36_MidGameEffect_000t4',giftDbf:132202,
  text:'2回合后，本随从的属性值翻倍。<i>（还剩{0}回合！）</i>@2回合后，本随从的属性值翻倍。<i>（已完成！）</i>',
  giftText:require('../data/dark-gift-mechanisms.json').rules.BG36_MidGameEffect_000t4.sourceText,
  trigger:'own-turn-start-delayed-stats',slot6:120225,countdown:true,stats:false},
 BG36_MidGameEffect_000t21e:{dbf:132456,gift:'BG36_MidGameEffect_000t21',giftDbf:132448,
  text:'本随从的回合结束效果还会在回合开始时触发。',
  giftText:'本随从的回合结束效果还会在回合开始时触发。',
  trigger:'own-turn-start',slot6:120225,countdown:false,stats:false},
 BG36_MidGameEffect_000t65e:{dbf:133345,gift:'BG36_MidGameEffect_000t65',giftDbf:133344,
  text:'在你的回合结束时，为本随从<b>磁力吸附</b>一个随机机械。',
  giftText:'在你的回合结束时，为本随从<b>磁力吸附</b>一个随机机械。',
  trigger:'end-turn-magnetic',slot6:120225,countdown:false,stats:false},
 BG36_MidGameEffect_000t82e:{dbf:133861,gift:'BG36_MidGameEffect_000t82',giftDbf:133860,
  text:'每2个回合，在回合结束时，随机获取一张本随从的类型的随从牌。<i>（还剩{0}回合！）</i>@每2个回合，在回合结束时，随机获取一张本随从的类型的随从牌。<i>（就是这回合！）</i>',
  giftText:'每2个回合，在回合结束时，随机获取一张本随从的类型的随从牌。',
  trigger:'end-turn-random-minion',slot6:null,countdown:true,stats:false},
 // 战斗开始时：召唤一个本随从的复制（trigger 在战斗阶段，非施法）
 BG36_MidGameEffect_000t90e:{dbf:134734,gift:'BG36_MidGameEffect_000t90',giftDbf:134733,
  text:'<b>战斗开始时：</b>召唤一个本随从的复制。',
  giftText:'<b>战斗开始时：</b>召唤一个本随从的复制。',
  trigger:'start-of-combat',slot6:120225,countdown:false,stats:false},
 BG36_MidGameEffect_000t16e:{dbf:132451,gift:'BG36_MidGameEffect_000t16',giftDbf:132443,
  text:'<b>战斗开始时：</b>触发本随从的<b>亡语</b>。',
  giftText:'<b>战斗开始时：</b>触发本随从的<b>亡语</b>。',
  trigger:'start-of-combat-deathrattle',slot6:120225,countdown:false,stats:false},
 BG36_MidGameEffect_000t89e:{dbf:134735,gift:'BG36_MidGameEffect_000t89',giftDbf:134732,
  text:'<b>战斗开始时：</b>获得你的<b>神明</b>的属性值。',
  giftText:'<b>战斗开始时：</b>获得你的<b>神明</b>的属性值。',
  trigger:'start-of-combat-deity-stats',slot6:120225,countdown:false,stats:false},
 // 进击（Rally：攻击后触发，非施法）
 BG36_MidGameEffect_000t3e2:{dbf:132225,gift:'BG36_MidGameEffect_000t3',giftDbf:132201,
  text:'<b>进击：</b>随机获取一张你的多数随从的类型的随从牌。',
  giftText:'<b>进击：</b>随机获取一张你的多数随从的类型的随从牌。',
  trigger:'rally',slot6:120225,countdown:false,stats:false},
 // 每 2 回合的回合结束复制（slot1 是倒计时，可变化/缺失）
 BG36_MidGameEffect_000t18e:{dbf:132453,gift:'BG36_MidGameEffect_000t18',giftDbf:132445,
  text:'每2个回合，在回合结束时，获取一张本随从的原始版复制。<i>（还剩{0}回合！）</i>@每2个回合，在回合结束时，获取一张本随从的原始版复制。<i>（就是这回合！）</i>',
  giftText:'每2个回合，在回合结束时，获取一张本随从的原始版复制。',
  trigger:'end-turn-copy',slot6:120225,countdown:true,stats:false},
 // 回合结束时获得 +{0}/+{1}（slot1/slot2 是当前增量，非施法）
 BG36_MidGameEffect_000t51e:{dbf:132737,gift:'BG36_MidGameEffect_000t51',giftDbf:132733,
  text:'在你的回合结束时，获得+{0}/+{1}。',
  giftText:'在你的回合结束时，获得+{1}/+{2}。',
  trigger:'end-turn-stats',slot6:null,countdown:false,stats:true},
};
// Application-only stat/keyword gifts have already changed the observed
// carrier. Casting another spell does not apply them again or need a callback.
// Reuse the frozen mechanism catalog and the existing exact attachment binder.
const BATTLECRY_HISTORY_GIFTS={};
const DISCARD_HISTORY_GIFTS={};
for(const gift of Object.values(require('../data/dark-gift-mechanisms.json').rules)){
 if(!gift.effects.length||!gift.triggers.length)continue;
 const onApply=gift.triggers.every(t=>t.event==='application')
  &&gift.effects.every(e=>['add-stats','grant-keyword'].includes(e.operation));
 const onBattlecry=gift.triggers.every(t=>t.event==='owner-battlecry-trigger')
  &&gift.effects.every(e=>e.operation==='bound-history-stats'&&e.counter?.slot===2);
 const onDiscard=gift.triggers.every(t=>t.event==='owner-card-discard')
  &&gift.effects.every(e=>e.operation==='bound-history-stats'&&e.counter?.slot===2);
 const onDeathrattle=gift.triggers.every(t=>t.event==='owner-deathrattle-trigger')
  &&gift.effects.every(e=>e.operation==='bound-history-stats'&&e.counter?.slot===2);
 const onActivate=gift.triggers.every(t=>t.event==='carrier-activate')&&gift.effects.length===1
  &&gift.effects[0].operation==='repeat-carrier-effect'&&gift.effects[0].family==='activate';
 const onCombatStatMultiply=gift.triggers.every(t=>t.event==='combat-start')
  &&gift.effects.every(e=>e.operation==='multiply-current-stat'&&e.duration==='combat');
 if(!onApply&&!onBattlecry&&!onDiscard&&!onDeathrattle&&!onActivate&&!onCombatStatMultiply)continue;
 const records=_modDataCardCatalog.records,
  record=onCombatStatMultiply?['e','e2'].map(suffix=>records[gift.cardId+suffix])
   .find(e=>e?.printed.rawTags.IS_NIGHTMARE_BONUS===1&&e.printed.templateText===gift.sourceText):records[gift.cardId+'e'];
 if(!record)continue;
 const cardId=record.identity.cardId;
 // Deathrattle history is retained on the carrier. Its growth is separate
 // from a recruit spell and does not participate in this cast forecast.
 const specs=onBattlecry?BATTLECRY_HISTORY_GIFTS:onDiscard?DISCARD_HISTORY_GIFTS:NON_CAST_TURN_GIFTS;
 specs[cardId]={dbf:record.identity.dbfId,gift:gift.cardId,giftDbf:gift.dbfId,
  text:record.printed.templateText,giftText:gift.sourceText,trigger:onApply?'application-only':gift.triggers[0].event,
  slot6:record.printed.scriptSlots[5],attachmentNightmareFlag:record.printed.rawTags.IS_NIGHTMARE_BONUS,
  historyMultiplier:onBattlecry?gift.effects[0].attack:null,
  ...(onDiscard?{historyAttack:gift.effects[0].attack,historyHealth:gift.effects[0].health}:{}),
  ...(onActivate?{activationRepeats:gift.effects[0].totalTriggers}:{}),
  counterSlot:onApply||onActivate||onCombatStatMultiply?null:2,countdown:false,stats:gift.effects.some(e=>e.operation==='add-stats')};
}
function existingNonCastRule(cardId){
 if(['BG36_MidGameEffect_000t51e','BG36_MidGameEffect_000t22e','BG36_MidGameEffect_000t10e2'].includes(cardId))return null;
 return NON_CAST_DEATHRATTLES[cardId]??NON_CAST_TURN_GIFTS[cardId]??BATTLECRY_HISTORY_GIFTS[cardId]??DISCARD_HISTORY_GIFTS[cardId]
  ??(cardId===HARPY.attachment?HARPY:null);
}
function nonCastRows(unit,cardId=null){
 const rows=_reqCardPlayedGift().familyGiftRows(unit,'non-cast-gift');
 return cardId?rows.filter(mark=>mark.cardId===cardId):rows;
}
function attachmentRow(e){
 const raw=e?.sourceTags??e?.tags??null;
 return {cardId:e?.cardId??null,raw,id:e?.entityId??e?.id??null,attached:e?.attachedEntityId??null,
  origin:e?.originEntityId??null,cardText:e?.cardText??null,tagScriptDataNum2:e?.tagScriptDataNum2??null,
  tagScriptDataNum6:e?.tagScriptDataNum6??null,tagSnapshot:e?.tagSnapshot??null,tagSources:e?.tagSources??{},memoryScriptSlots:e?.memoryScriptSlots,live:e?.live};
}
// 定义原文是冻结模板（含 {0}/{1}）；实例 tag 里的 CARDTEXT 若存在，允许是模板按当前槽位渲染的结果。
// 仍然逐字比较——不做 plain()、不吞 HTML。
// R43：只接受有明确来源的渲染——{0}←slot1、{1}←slot2（附魔模板）。不交换攻/血，
// 也不展开没有来源的模板变体；对不上就拒绝（宁可留 boundary，也不容错到错方向）。
function textAccepted(value,spec,raw){
 if(value==null)return true;
 const v1=raw.TAG_SCRIPT_DATA_NUM_1??null,v2=raw.TAG_SCRIPT_DATA_NUM_2??null;
 if(value===spec.text)return true;
 const rendered=spec.text.replace(/\{([01])\}/g,(token,n)=>{
  const slot=n==='0'?v1:v2;return integer(slot)?String(slot):token;
 });
 return !/\{[01]\}/.test(rendered)&&value===rendered;
}
const inactiveParameter=value=>value==null||value===0;
const markerMatches=(value,expected)=>expected==null?inactiveParameter(value):value===expected;
function slotsExactly(raw,spec){
 for(let n=1;n<=6;n++){
  const value=raw['TAG_SCRIPT_DATA_NUM_'+n]??null;
  if(n===6){ if(!markerMatches(value,spec.slot6))return false; continue; }
  // Trigger classification does not need a missing buff magnitude. The actual
  // end-turn forecast below separately requires both current numeric axes.
  if(spec.stats&&n<=2){ if(value!==null&&!integer(value))return false; continue; }
  if(n===spec.counterSlot){if(value!=null&&!integer(value))return false;continue;}
  if(spec.countdown&&n===1){ if(value!=null&&!integer(value))return false; continue; } // 倒计时可缺/可变
  if(!inactiveParameter(value))return false; // Current zero-filled unused slots are inactive.
 }
 return true;
}
/**
 * 只认"当前附着在 owner 的随从上、由复制关系继承、IS_NIGHTMARE_BONUS=1"的非施法赐福。
 * 任何一项对不上就返回 false（继续按 boundary 处理），绝不因为"看起来像"放行。
 */
// The active gift flag is cleared on payout, while the completed tooltip
// and the set-stats layer stay attached. Use them only to classify the cast.
function completedDoublingDisplay(unit,owner,cardFor,row){
 if(row.cardId!=='BG36_MidGameEffect_000t4e2'||unit.tags?.HAS_DARK_GIFT!==0
  ||!current.currentTag(unit,'HAS_DARK_GIFT')||row.raw.TAG_SCRIPT_DATA_NUM_1!==0||row.raw.USE_ALTERNATE_CARD_TEXT!==1)return false;
 const mark={id:row.id,cardId:row.cardId,tags:row.raw,tagSnapshot:row.tagSnapshot,tagSources:row.tagSources,
  memoryScriptSlots:row.memoryScriptSlots,live:row.live};
 if(!current.currentTag(mark,'USE_ALTERNATE_CARD_TEXT')||unit.enchantments.some(e=>e.cardId==='BG36_MidGameEffect_000t4e'))return false;
 const paid=unit.enchantments.find(e=>e.cardId==='BG36_MidGameEffect_000t4e3'),t=paid?.sourceTags;
 const rule=paid&&cardFor(paid.cardId);
 if(!t||rule?.dbfId!==134215||rule.text!=='属性值变为{0}/{1}。'||paid.attachedEntityId!==id(unit)||t.ATTACHED!==id(unit)
  ||t.CONTROLLER!==owner||t.CARDTYPE!=='ENCHANTMENT'||t.ZONE!=='PLAY'||t.CREATOR_DBID!==132212
  ||!(paid.originEntityId>0)||t.CREATOR!==paid.originEntityId)return false;
 const result={id:paid.entityId,cardId:paid.cardId,tags:t,tagSnapshot:paid.tagSnapshot,tagSources:paid.tagSources,
  memoryScriptSlots:paid.memoryScriptSlots,live:paid.live};
 return ['ATTACHED','CONTROLLER','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2']
  .every(k=>current.currentTag(result,k))&&integer(t.TAG_SCRIPT_DATA_NUM_1)&&integer(t.TAG_SCRIPT_DATA_NUM_2)&&t.TAG_SCRIPT_DATA_NUM_2>0;
}
function knownNonCastTurnGift(unit,owner,cardFor,row,spec=NON_CAST_TURN_GIFTS[row.cardId]){
 if(!spec)return false;
 const raw=row.raw;
 if(!raw)return false;
 const t=unit?.tags||{},settled=completedDoublingDisplay(unit,owner,cardFor,row);
 if(t.CONTROLLER!==owner||t.CARDTYPE!=='MINION'||!['PLAY','HAND'].includes(t.ZONE)||!settled&&!_reqDarkDiscovery().giftFlagsValid(unit)
  ||!integer(row.id)||row.id<=0||row.attached!==id(unit)
  ||!integer(row.origin)||row.origin<=0||row.origin===id(unit)||row.origin===row.id)return false;
 // 两种真实来源都支持：直接赐福（DARK_GIFT_ENTITY 指向本附件 CREATOR）与复制继承
 // （carrier/attachment 两个 COPIED_FROM_ENTITY_ID 都有效且非自指，且原 DARK_GIFT_ENTITY 未声明）。
 // 触发时机与来源无关；但互相矛盾的组合（声明了 DARK_GIFT_ENTITY 却与 CREATOR 不符）仍然拒绝。
 if(!settled&&!_reqDarkDiscovery().giftLink(unit,{entityId:row.id,cardId:row.cardId,sourceTags:raw,
  tagSnapshot:row.tagSnapshot,tagSources:row.tagSources,memoryScriptSlots:row.memoryScriptSlots,live:row.live}))return false;
 // 附着本身的当前性：这些键出现过就必须是当前 tag（复用 currentTag，不另造口径）
 const observed={id:row.id,cardId:row.cardId,tags:raw,tagSnapshot:row.tagSnapshot,tagSources:row.tagSources,memoryScriptSlots:row.memoryScriptSlots,live:row.live};
 const keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','IS_NIGHTMARE_BONUS',
  'COPIED_FROM_ENTITY_ID','CARDTEXT',...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];
 if(keys.some(k=>Object.hasOwn(raw,k)&&!current.currentTag(observed,k)))return false;
 if(raw.ENTITY_ID!==row.id||raw.ATTACHED!==id(unit)||raw.CONTROLLER!==owner
  ||raw.CARDTYPE!=='ENCHANTMENT'||raw.ZONE!=='PLAY'||raw.IS_NIGHTMARE_BONUS!==1
  ||raw.CREATOR!==row.origin||raw.CREATOR_DBID!==spec.giftDbf)return false;
 if(!textAccepted(row.cardText,spec,raw))return false;              // 逐字，不做 plain
 if(!textAccepted(raw.CARDTEXT,spec,raw))return false;
 if(!slotsExactly(raw,spec))return false;
 if(!row.memoryScriptSlots&&(row.tagScriptDataNum6??null)!==(raw.TAG_SCRIPT_DATA_NUM_6??null)||row.tagScriptDataNum6!=null&&!markerMatches(row.tagScriptDataNum6,spec.slot6))return false;
 return turnGiftDefinition(row.cardId,spec,cardFor);
}
function currentBattleScars(unit,owner,cardFor){
 return currentHistoryGift(unit,owner,cardFor,BATTLECRY_HISTORY_GIFTS,['PLAY']);
}
function currentDiscardHistory(unit,owner,cardFor){
 return currentHistoryGift(unit,owner,cardFor,DISCARD_HISTORY_GIFTS,['PLAY','HAND']);
}
function currentHistoryGift(unit,owner,cardFor,specs,zones){
 const marks=nonCastRows(unit).filter(mark=>specs[mark.cardId]);
 const mark=marks?.length===1?marks[0]:null,spec=specs[mark?.cardId];
 if(!spec||!zones.includes(unit.tags?.ZONE)||unit.tags.SILENCED||unit.tags.DORMANT||unit.silenced||unit.dormant)return null;
 const inherited=mark.copiedGiftBinding?copiedNonCastGift(unit,owner,cardFor,mark.cardId):null,
  row=attachmentRow(mark),counterBefore=inherited?mark.tagScriptDataNum2:row.raw?.TAG_SCRIPT_DATA_NUM_2;
 if(!integer(counterBefore)||!integer(unit.tags.ATK)||!integer(unit.tags.HEALTH)
   ||(mark.copiedGiftBinding?!inherited:!knownNonCastTurnGift(unit,owner,cardFor,row,spec)))return null;
 return {enchantmentEntityId:row.id,enchantmentCardId:row.cardId,carrierEntityId:id(unit),carrierCardId:unit.cardId,
  ...(inherited?{attachmentProjectionKey:mark.projectionAttachmentKey}:{}),
  zone:unit.tags.ZONE,attackBefore:unit.tags.ATK,healthBefore:unit.tags.HEALTH,
  ...(spec.trigger==='owner-card-discard'?{attackPerTrigger:spec.historyAttack,healthPerTrigger:spec.historyHealth}
   :{multiplier:spec.historyMultiplier}),counterBefore};
}
function turnGiftDefinition(cardId,spec,cardFor){
 const c=cardFor(cardId),g=cardFor(spec.gift);
 return c?.id===cardId&&c.dbfId===spec.dbf&&c.type==='Enchantment'&&c.set==='Battlegrounds'
  &&c.text===spec.text
  &&g?.id===spec.gift&&g.dbfId===spec.giftDbf&&g.type==='Spell'&&g.set==='Battlegrounds'
  &&g.text===spec.giftText
  &&c.tags?.IS_NIGHTMARE_BONUS===(spec.trigger==='application-only'?spec.attachmentNightmareFlag:1)
  &&g.tags?.IS_NIGHTMARE_BONUS===1;
}
function knownNonCastGift(unit,owner,cardFor,cardId=null){
 const rows=nonCastRows(unit,cardId);
 if(copiedNonCastGift(unit,owner,cardFor,cardId))return true;
 const endRows=!cardId&&!rows.length&&endTurnStatsCandidate(unit)?_reqCardPlayedGift().familyGiftRows(unit,'end-turn-stat-gift'):[];
 if(endRows.length===1&&endRows[0].cardId==='BG36_MidGameEffect_000t51e'
  &&(currentEndTurnStats(unit,owner,cardFor)||!endRows[0].copiedGiftBinding&&knownNonCastTurnGift(unit,owner,cardFor,attachmentRow(endRows[0]))))return true;
 if(!cardId&&!rows.length&&_reqCardPlayedGift().currentAllTypeGift(unit,{playerId:owner},cardFor))return true;
 if(rows.length!==1)return false;
 const e=rows[0],raw=e.sourceTags,c=cardFor(e.cardId);
 const observed={id:e.entityId,cardId:e.cardId,tags:raw,tagSnapshot:e.tagSnapshot,tagSources:e.tagSources,memoryScriptSlots:e.memoryScriptSlots,live:e.live},
  keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','IS_NIGHTMARE_BONUS','CARDTEXT',
   'COPIED_FROM_ENTITY_ID',...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];
 // 非施法赐福走自己的逐字/当前性检查（允许"实际已渲染"的 CARDTEXT），
 // 不能被归一化前置判断先挡掉；三条亡语礼与 Harpy 同样逐字绑定自己的来源。
 const turnGift=Object.hasOwn(NON_CAST_TURN_GIFTS,e.cardId)||Object.hasOwn(BATTLECRY_HISTORY_GIFTS,e.cardId)||Object.hasOwn(DISCARD_HISTORY_GIFTS,e.cardId);
 if(['CONTROLLER','CARDTYPE','ZONE'].some(k=>!current.currentTag(unit,k))
  ||['HAS_DARK_GIFT','DARK_GIFT_ENTITY','COPIED_FROM_ENTITY_ID'].some(k=>Object.hasOwn(unit.tags||{},k)&&!current.currentTag(unit,k))
  ||keys.some(k=>Object.hasOwn(raw,k)&&!current.currentTag(observed,k))
  ||(!turnGift&&e.cardText!=null&&e.cardText!==c?.text))return false;
 const row=attachmentRow(e);
 if(knownNonCastTurnGift(unit,owner,cardFor,row,NON_CAST_TURN_GIFTS[e.cardId]??BATTLECRY_HISTORY_GIFTS[e.cardId]??DISCARD_HISTORY_GIFTS[e.cardId]))return true;
 const death=NON_CAST_DEATHRATTLES[e.cardId],d=death||(e.cardId===HARPY.attachment?HARPY:null);if(!d)return false;
 const g=cardFor(d.gift),t=unit.tags||{};
 if(!_reqDarkDiscovery().giftLink(unit,e)||['DARK_GIFT_ENTITY','COPIED_FROM_ENTITY_ID'].some(k=>Object.hasOwn(t,k)&&!current.currentTag(unit,k))
  ||!Number.isSafeInteger(owner)||owner<=0||t.CONTROLLER!==owner||t.CARDTYPE!=='MINION'||!['PLAY','HAND'].includes(t.ZONE)
  ||!integer(e.entityId)||e.entityId<=0||e.attachedEntityId!==id(unit)||e.originEntityId!==raw.CREATOR
  ||!integer(e.originEntityId)||e.originEntityId<=0||[id(unit),e.entityId].includes(e.originEntityId)
  ||raw.ENTITY_ID!==e.entityId||raw.ATTACHED!==id(unit)||raw.CONTROLLER!==owner||raw.CARDTYPE!=='ENCHANTMENT'||raw.ZONE!=='PLAY'
  ||raw.CREATOR_DBID!==d.giftDbf||raw.CARDTEXT!=null&&raw.CARDTEXT!==d.text||!e.memoryScriptSlots&&(e.tagScriptDataNum6??null)!==(raw.TAG_SCRIPT_DATA_NUM_6??null)||!markerMatches(e.tagScriptDataNum6??null,d.slot6)
  ||[1,2,3,4,5,6].some(n=>!markerMatches(raw['TAG_SCRIPT_DATA_NUM_'+n]??null,n===6?d.slot6:null)))return false;
 if(!nonCastDefinition(c,e.cardId,d.dbf,'Enchantment',death?'Battlegrounds':'EMERALD_DREAM',d.text,death?d.slot6:null)
  ||!nonCastDefinition(g,d.gift,d.giftDbf,'Spell','Battlegrounds',d.giftText,null)||g.tags?.IS_NIGHTMARE_BONUS!==1)return false;
 // The shared EDR enchantment is accepted only through this exact BG gift;
 // its own frozen definition has no BG tags or script slot6.
 return death?c.tags?.DEATHRATTLE===1&&g.tags?.DEATHRATTLE===1&&c.tags?.IS_NIGHTMARE_BONUS===1:
  g.tags?.DIVINE_SHIELD===1&&g.tags?.WINDFURY===1;
}
function activateGiftMultiplier(unit,owner,cardFor){
 const mark=unit.enchantments?.find(e=>NON_CAST_TURN_GIFTS[e.cardId]?.activationRepeats);
 if(!mark)return 1;
 return knownNonCastGift(unit,owner,cardFor,mark.cardId)
  ?NON_CAST_TURN_GIFTS[mark.cardId].activationRepeats:null;
}
function copiedNonCastGift(unit,owner,cardFor,cardId=null){
 const rows=nonCastRows(unit,cardId);
 if(rows.length!==1)return null;
 const mark=rows[0],p=_reqCardPlayedGift().projectedSource(unit,mark,owner,'non-cast-gift');
 if(!p||p.sourceObservation?.cardId!==p.cardId||p.sourceObservation.tags?.CONTROLLER!==owner
  ||!knownNonCastGift(p.sourceObservation,owner,cardFor,mark.cardId))return null;
 return {mark,source:p.sourceObservation};
}
function copyableNonCastGift(unit,owner,cardFor,cardId=null){
 const inherited=copiedNonCastGift(unit,owner,cardFor,cardId),rows=nonCastRows(unit,cardId);
 if(rows.length!==1)return null;
 const mark=rows[0];
 if(!existingNonCastRule(mark.cardId))return null;
 if(!inherited&&!knownNonCastGift(unit,owner,cardFor,mark.cardId))return null;
 // Keep a changed form's bound carrier between the next copy and its original
 // observation. Flattening across normal -> golden loses that relationship.
 const live=current.memoryNumberView(unit),source=inherited?.source.cardId===unit.cardId?inherited.source:
  {id:id(unit),cardId:unit.cardId,tags:structuredClone(unit.tags),
  ...(unit.tagSnapshot?{tagSnapshot:structuredClone(unit.tagSnapshot)}:{}),
  ...(unit.tagSources?{tagSources:structuredClone(unit.tagSources)}:{}),
  ...(unit.projectionOnly?{projectionOnly:true}:{}),...(unit.generated?{generated:true}:{}),
  ...(unit.projectionFromEntityId!=null?{projectionFromEntityId:unit.projectionFromEntityId}:{}),
  ...(unit.currentMergedFormOrigin?{currentMergedFormOrigin:structuredClone(unit.currentMergedFormOrigin)}:{}),
  ...(live?{live}:{}),...(unit.memoryScriptSlots?{memoryScriptSlots:structuredClone(unit.memoryScriptSlots)}:{}),enchantments:[structuredClone(mark)]};
 return {family:'non-cast-gift',entityId:id(unit),cardId:unit.cardId,controller:owner,sourceObservation:source,
  attachment:{cardId:mark.cardId,...(mark.entityId!=null?{entityId:mark.entityId}:{}),
   ...(mark.projectionAttachmentKey?{projectionAttachmentKey:mark.projectionAttachmentKey}:{})}};
}
function copyableNonCastGifts(unit,owner,cardFor){
 const cardIds=[...new Set(nonCastRows(unit).filter(mark=>existingNonCastRule(mark.cardId)).map(mark=>mark.cardId))];
 return cardIds.map(cardId=>copyableNonCastGift(unit,owner,cardFor,cardId)).filter(Boolean);
}
function copiedNonCastSource(unit,owner,cardFor,cardId){
 const inherited=copiedNonCastGift(unit,owner,cardFor,cardId);
 return inherited?.mark.cardId===cardId?{sourceEntityId:id(unit),sourceCardId:unit.cardId,
  attachmentProjectionKey:inherited.mark.projectionAttachmentKey}:null;
}
// A copied golden can retain old triple-origin tags. The current gift's
// explicit reward exclusion takes precedence; it does not grant new stats,
// a new golden identity, or any future resource.
function currentGoldenNoReward(unit,owner,cardFor){
 const inherited=copiedNonCastGift(unit,owner,cardFor,'BG36_MidGameEffect_000t14e');
 if(inherited?.mark.cardId==='BG36_MidGameEffect_000t14e')return {sourceEntityId:id(unit),sourceCardId:unit.cardId,
  attachmentProjectionKey:inherited.mark.projectionAttachmentKey,scope:'source-bound-copied-golden-reward-exclusion',reward:'none'};
 const gifts=nonCastRows(unit,'BG36_MidGameEffect_000t14e');
 if(gifts.length!==1||gifts[0].cardId!=='BG36_MidGameEffect_000t14e'
  ||!knownNonCastGift(unit,owner,cardFor,'BG36_MidGameEffect_000t14e'))return null;
 return {sourceEntityId:id(unit),sourceCardId:unit.cardId,attachmentId:gifts[0].entityId,
  scope:'current-golden-reward-exclusion',reward:'none'};
}
function currentFreeRefreshDeathrattle(unit,owner,cardFor){
 if(!current.visible(unit,{zones:['PLAY']})&&!projectedGiftCarrier(unit,owner)||unit.tags.CONTROLLER!==owner
  ||['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value!==false))return null;
 const inherited=copiedNonCastSource(unit,owner,cardFor,'BG36_MidGameEffect_000t52e');
 if(inherited)return {...inherited,freeRefreshesPerTrigger:2,scope:'conditional-deathrattle-opportunity',actualGainConfirmed:false};
 const gifts=nonCastRows(unit,'BG36_MidGameEffect_000t52e');
 if(gifts.length!==1||gifts[0].cardId!=='BG36_MidGameEffect_000t52e'
  ||!knownNonCastGift(unit,owner,cardFor,'BG36_MidGameEffect_000t52e'))return null;
 return {sourceEntityId:id(unit),sourceCardId:unit.cardId,attachmentId:gifts[0].entityId,
  freeRefreshesPerTrigger:2,scope:'conditional-deathrattle-opportunity',actualGainConfirmed:false};
}
const PERIODIC_TRIBE_MINION='BG36_MidGameEffect_000t82e';
function currentPeriodicTribeGift(unit,owner,cardFor,context){
 if(!current.visible(unit,{zones:['PLAY']})||unit.tags.CONTROLLER!==owner
  ||['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value!==false))return null;
 const gifts=nonCastRows(unit,PERIODIC_TRIBE_MINION);
 if(gifts.length!==1||gifts[0].cardId!==PERIODIC_TRIBE_MINION)return null;
 const row=attachmentRow(gifts[0]),raw=row.raw,countdown=raw?.TAG_SCRIPT_DATA_NUM_1,
  mark={id:row.id,cardId:row.cardId,tags:raw,tagSnapshot:row.tagSnapshot,tagSources:row.tagSources,memoryScriptSlots:row.memoryScriptSlots,live:row.live};
 if(!knownNonCastTurnGift(unit,owner,cardFor,row)||![1,2].includes(countdown)
  ||!current.currentTag(mark,'TAG_SCRIPT_DATA_NUM_1'))return null;
 const races=require('../data/current-effective-races').read(unit,context,cardFor)?.races??null,
  race=races?.length===1&&races[0]!=='ALL'?races[0]:null;
 return {sourceEntityId:id(unit),sourceCardId:unit.cardId,attachmentId:row.id,
  observedCountdown:countdown,race,races,scope:'conditional-periodic-resource-opportunity',actualGainConfirmed:false};
}
const PERIODIC_ORIGINAL_COPY='BG36_MidGameEffect_000t18e';
function currentPeriodicOriginalCopy(unit,owner,cardFor){
 const marks=nonCastRows(unit,PERIODIC_ORIGINAL_COPY);
 if(marks.length!==1||!knownNonCastGift(unit,owner,cardFor,PERIODIC_ORIGINAL_COPY))return null;
 const mark=marks[0],countdown=mark.sourceTags?.TAG_SCRIPT_DATA_NUM_1;
 return countdown===1||countdown===2?{mark,countdown}:null;
}
function spellSiphonRows(unit,cardId=null){
 const rows=cpgMod().familyGiftRows(unit,'spell-siphon');
 return cardId?rows.filter(mark=>mark.cardId===cardId):rows;
}
function currentSpellSiphon(unit,owner,cardFor,cardId=null){
 const fail=reason=>({status:'observation-boundary',reasons:[reason+':'+id(unit)],sources:[]}),
  rows=spellSiphonRows(unit,cardId);
 if(rows.length!==1||!RULES[rows[0].cardId])return fail('dark-gift-cast-attachment-unmodeled');
 const e=rows[0],rule=RULES[e.cardId],raw=e.sourceTags,c=cardFor(e.cardId),g=cardFor(rule.gift);
 if(c?.id!==e.cardId||c.dbfId!==rule.dbf||c.type!=='Enchantment'||c.set!=='Battlegrounds'||c.text!==text(rule.amount)
  ||g?.id!==rule.gift||g.dbfId!==rule.giftDbf||g.type!=='Spell'||g.set!=='Battlegrounds'||g.text!==text(rule.amount)
  ||[c,g].some(card=>card.tags?.CARDTEXT!=null&&card.tags.CARDTEXT!==card.text
   ||[1,2,3,4,5,6].some(n=>{const key='TAG_SCRIPT_DATA_NUM_'+n,expected=n===2?0:null;
    return (card.scriptNums?.[n-1]??card.tags?.[key]??null)!==expected||card.tags?.[key]!=null&&card.tags[key]!==expected;})))
  return fail('spell-siphon-rule-version-unverified');
 if(e.copiedGiftBinding){
  const p=_reqCardPlayedGift().projectedSource(unit,e,owner,'spell-siphon'),
   inherited=p?.sourceObservation&&currentSpellSiphon(p.sourceObservation,owner,cardFor,e.cardId),
   original=inherited?.sources?.[0],t=unit.tags;
  if(!p||p.sourceObservation.cardId!==p.cardId||p.sourceObservation.tags?.CONTROLLER!==owner||!original
   ||t?.CONTROLLER!==owner||t.CARDTYPE!=='MINION'||!['PLAY','HAND'].includes(t.ZONE)
   ||['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value!==false))return fail('spell-siphon-attachment-or-counter-unbound');
  if(![t.ATK,t.HEALTH,e.tagScriptDataNum2,e.tagScriptDataNum2+1,attackCounter(e),attackCounter(e)+1,
   t.ATK+rule.amount,t.HEALTH+rule.amount].every(integer))
   return fail('spell-siphon-current-stats-unobserved');
  const {attachmentId,...source}=original;
  return {status:'known',sources:[{...source,entityId:id(unit),cardId:unit.cardId,zone:t.ZONE,
   attachmentProjectionKey:e.projectionAttachmentKey,counterBefore:e.tagScriptDataNum2,
   attackCounterBefore:attackCounter(e),attackCounterBasis:e.tagScriptDataNum1==null?'native-slot2-inheritance':'attachment-slot1'}]};
 }
 if(!currentCarrier(unit))return fail('spell-siphon-current-carrier-inputs-unobserved');
 if(!currentAttachment(e,rule))return fail('spell-siphon-current-attachment-inputs-unobserved');
  const link=_reqDarkDiscovery().giftLink(unit,e),direct=link==='direct-current-tag',copied=link==='copied-current-attachment',
   missingFlags=!Object.hasOwn(unit.tags,'HAS_DARK_GIFT')||!Object.hasOwn(unit.tags,'AURA');
  if(!Number.isSafeInteger(owner)||owner<=0||unit.tags?.CONTROLLER!==owner||!['PLAY','HAND'].includes(unit.tags.ZONE)
   ||unit.tags.CARDTYPE!=='MINION'||!_reqDarkDiscovery().giftFlagsValid(unit,{aura:true})
   ||!link||missingFlags&&(!current.visible(unit)||!current.visible({id:e.entityId,cardId:e.cardId,tags:raw,
     tagSnapshot:e.tagSnapshot,tagSources:e.tagSources,memoryScriptSlots:e.memoryScriptSlots,live:e.live},{types:['ENCHANTMENT'],zones:['PLAY']}))
   ||!integer(e.originEntityId)||e.originEntityId<=0||[id(unit),e.entityId].includes(e.originEntityId)
   ||!integer(e.entityId)||e.entityId<=0||e.attachedEntityId!==id(unit)
   ||!raw||raw.ENTITY_ID!==e.entityId||raw.ATTACHED!==id(unit)||raw.CREATOR!==e.originEntityId
   ||raw.CONTROLLER!==owner||raw.CARDTYPE!=='ENCHANTMENT'||raw.ZONE!=='PLAY'
   ||raw.CREATOR_DBID!==rule.giftDbf||raw.IS_NIGHTMARE_BONUS!==1
   ||!integer(e.tagScriptDataNum2)||raw.TAG_SCRIPT_DATA_NUM_2!==e.tagScriptDataNum2||unknownSlot(raw))
   return fail('spell-siphon-attachment-or-counter-unbound');
  if(!currentTextMatches(raw.CARDTEXT,rule.amount,e.tagScriptDataNum2))
   return fail('spell-siphon-rule-version-unverified');
  if(![unit.tags.ATK,unit.tags.HEALTH,e.tagScriptDataNum2+1,attackCounter(e),attackCounter(e)+1,
   unit.tags.ATK+rule.amount,unit.tags.HEALTH+rule.amount].every(integer))
   return fail('spell-siphon-current-stats-unobserved');
  return {status:'known',sources:[{family:'spell-siphon',schemaVersion:2,entityId:id(unit),cardId:unit.cardId,zone:unit.tags.ZONE,
   attachmentId:e.entityId,attachmentCardId:e.cardId,attachmentDbf:rule.dbf,ruleText:text(rule.amount),giftEntityId:e.originEntityId,giftDbf:rule.giftDbf,
   ...(!direct&&copied?{giftLinkBasis:'copied-current-attachment',copiedFrom:{carrier:unit.tags.COPIED_FROM_ENTITY_ID,attachment:raw.COPIED_FROM_ENTITY_ID}}:{}),
   ...(link==='current-attached-source'?{giftLinkBasis:link}:{}),
   ...(missingFlags?{carrierFlagBasis:'current-attachment'}:{}),
   counterBefore:e.tagScriptDataNum2,attackCounterBefore:attackCounter(e),
   attackCounterBasis:e.tagScriptDataNum1==null?'native-slot2-inheritance':'attachment-slot1',
   attack:rule.amount,health:rule.amount,retention:'while-attached'}]};
}
function copyableSpellSiphonGifts(unit,owner,cardFor){
 const cardIds=[...new Set(spellSiphonRows(unit).filter(mark=>RULES[mark.cardId]).map(mark=>mark.cardId))],out=[];
 for(const cardId of cardIds){
  const bound=currentSpellSiphon(unit,owner,cardFor,cardId);if(bound.status!=='known')continue;
  const mark=spellSiphonRows(unit,cardId)[0],p=mark.copiedGiftBinding
   ?_reqCardPlayedGift().projectedSource(unit,mark,owner,'spell-siphon'):null,
   live=current.memoryNumberView(unit),source=p?.sourceObservation.cardId===unit.cardId?p.sourceObservation:
    {id:id(unit),cardId:unit.cardId,tags:structuredClone(unit.tags),
     ...(unit.tagSnapshot?{tagSnapshot:structuredClone(unit.tagSnapshot)}:{}),
     ...(unit.tagSources?{tagSources:structuredClone(unit.tagSources)}:{}),
     ...(unit.projectionOnly?{projectionOnly:true}:{}),...(unit.generated?{generated:true}:{}),
     ...(unit.projectionFromEntityId!=null?{projectionFromEntityId:unit.projectionFromEntityId}:{}),
     ...(unit.currentMergedFormOrigin?{currentMergedFormOrigin:structuredClone(unit.currentMergedFormOrigin)}:{}),
     ...(live?{live}:{}),...(unit.memoryScriptSlots?{memoryScriptSlots:structuredClone(unit.memoryScriptSlots)}:{}),enchantments:[structuredClone(mark)]};
  out.push({family:'spell-siphon',entityId:id(unit),cardId:unit.cardId,controller:owner,sourceObservation:source,
   attachment:{cardId:mark.cardId,...(mark.entityId!=null?{entityId:mark.entityId}:{}),
    ...(mark.projectionAttachmentKey?{projectionAttachmentKey:mark.projectionAttachmentKey}:{})}});
 }
 return out;
}
function inspectCarriers(board,owner,cardFor){
 const sources=[],unpriced=[];
 const gift=cpgMod(),dd=ddMod();
 for(const unit of board||[]){
  const attachments=unit.enchantments,known=attachments?.filter(e=>RULES[e.cardId])||[],
   roster=gift.typedGiftRoster(unit);
  if(!dd.giftCandidate(unit,cardFor)&&!known.length&&roster.rows.length<2)continue;
  if(roster.rows.length>1){
   if(['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value===true))continue;
   const casterSources=[],bound=roster.complete&&Object.entries(roster.byFamily).every(([family,rows])=>family==='non-cast-gift'
    ?rows.every(mark=>copyableNonCastGift(unit,owner,cardFor,mark.cardId)):family==='spell-siphon'
     ?rows.every(mark=>{const r=currentSpellSiphon(unit,owner,cardFor,mark.cardId);
      if(r.status!=='known')return false;casterSources.push(...r.sources);return true;}):rows.length===1
      &&(family==='end-turn-stat-gift'?currentEndTurnStats(unit,owner,cardFor):family==='all-type-gift'
       ?gift.currentAllTypeGift(unit,{playerId:owner},cardFor):gift.inspect(unit,owner,cardFor,{family,includeHand:true})));
   if(bound){sources.push(...casterSources);continue;}
   return {status:'observation-boundary',reasons:['dark-gift-cast-attachment-unmodeled:'+id(unit)],sources:[]};
  }
  if(!known.length&&knownNonCastGift(unit,owner,cardFor))continue;
  if(!known.length){
   const gifts=attachments?.filter(e=>e.sourceTags?.IS_NIGHTMARE_BONUS===1);
   const mark=gifts?.length===1?gifts[0]:null,spec=BATTLECRY_HISTORY_GIFTS[mark?.cardId];
   if(spec&&knownNonCastTurnGift(unit,owner,cardFor,attachmentRow(mark),spec))continue;
  }
  // A held physical-play gift is known but inactive. Only the board's
  // physical-play model pays it; a Tavern spell still uses its own cast path.
  if(!known.length&&(gift.inspect(unit,owner,cardFor,{includeHand:true})||gift.inspect(unit,owner,cardFor,{family:'end-turn-battlecry-gift'})))continue;
  // Shared physical-play growth is applied once by effect-transition, after
  // the whole spell forecast. Mandatory spell repeats are not new hand plays.
  if(!known.length&&require('./played-card-growth-model').inspectIntrinsic(unit,owner,cardFor))continue;
  const intrinsic=!known.length&&require('./played-card-growth-model').intrinsicStatBoundary(unit,owner,cardFor);
  if(intrinsic){unpriced.push(intrinsic);continue;}
  if(['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value===true))continue;
  const bound=currentSpellSiphon(unit,owner,cardFor);if(bound.status!=='known')return bound;
  sources.push(...bound.sources);
 }
 return {status:'known',sources,...(unpriced.length?{unpriced}: {})};
}
function applySpellSiphon(before,result,spell,cardFor){
 if(result.status!=='deterministic')return result;
 const carriers=[...(before.board||[]),...(before.hand||[])].filter(e=>e.tags?.CARDTYPE==='MINION');
 const dd=ddMod();
 const candidates=carriers.some(e=>dd.giftCandidate(e,cardFor)||e.enchantments?.some(x=>RULES[x.cardId]));
 if(!candidates)return result;
 const source=spellTriggerSource(spell,cardFor);
 if(source==='ordinary')return result;
 if(source!=='tavern')return {status:'observation-boundary',reasons:['spell-siphon-spell-source-unobserved']};
 const owner=before.playerId??spell?.tags?.CONTROLLER;
 const generated=spell?.projectionOnly===true&&spell.castOrigin?.generatedCardId===spell.cardId
  &&(require('./generated-tavern-cast').inspect((before.trinkets||[]).find(e=>id(e)===spell.castOrigin.entityId),owner,cardFor)
   ||require('./shop-race-buff-ledger').boundBanditSpell(before,spell,cardFor));
 if(spell?.tags?.CONTROLLER!==owner||spell.tags.ZONE!=='HAND'&&!generated)return {status:'observation-boundary',reasons:['spell-siphon-cast-owner-or-zone-unobserved']};
 const inspected=inspectCarriers(carriers,owner,cardFor);if(inspected.status!=='known')return inspected;
 const withBoundary=r=>inspected.unpriced?.length?{...r,status:'observation-boundary',knownPrefix:true,
  reasons:[...(r.reasons||[]),'intrinsic-play-stat-growth-unpriced'],unpricedPrintedGrowth:inspected.unpriced}:r;
 if(!inspected.sources.length)return withBoundary(result);
 const native=nativeSpellSiphon();
 const project=rows=>(rows||[]).map(unit=>{
  const sources=inspected.sources.filter(s=>s.entityId===id(unit));if(!sources.length)return unit;
  // This additive hook projects the two maximum stat axes; DAMAGE stays on
  // the original carrier. Each known physical cast supplies a relative +1.
  const body={attack:unit.tags.ATK,maxAttack:unit.tags.ATK,health:unit.tags.HEALTH,maxHealth:unit.tags.HEALTH},
   enchantments=unit.enchantments.map(e=>{
    const s=sources.find(s=>s.attachmentId!=null?e.entityId===s.attachmentId:e.projectionAttachmentKey===s.attachmentProjectionKey);
    if(!s)return e;
    const mark={cardId:e.cardId,tagScriptDataNum1:s.attackCounterBefore,tagScriptDataNum2:s.counterBefore};
    native.onGlobalInfoUpdatedEnchantment(body,mark,{values:[{type:'TavernSpellsCastThisGame',
     oldValue:s.counterBefore,newValue:s.counterBefore+1}]});
    return {...e,tagScriptDataNum1:mark.tagScriptDataNum1,tagScriptDataNum2:mark.tagScriptDataNum2,
     ...(e.cardText!=null&&e.cardText!==text(s.attack)?{cardText:text(s.attack).replace('{1}',String(mark.tagScriptDataNum2))}:{}),
     ...(e.sourceTags?{sourceTags:{...e.sourceTags,TAG_SCRIPT_DATA_NUM_1:mark.tagScriptDataNum1,TAG_SCRIPT_DATA_NUM_2:mark.tagScriptDataNum2,
      ...(e.sourceTags.CARDTEXT!=null&&e.sourceTags.CARDTEXT!==text(s.attack)
       ?{CARDTEXT:text(s.attack).replace('{1}',String(mark.tagScriptDataNum2))}:{})}}:{})};
   });
  return {...unit,tags:{...unit.tags,ATK:body.attack,HEALTH:body.maxHealth},enchantments};
 });
 return withBoundary({...result,nextState:{...result.nextState,board:project(result.nextState.board),hand:project(result.nextState.hand)},spellSiphonSources:inspected.sources,
  events:[...result.events,...inspected.sources.map(s=>({kind:'aura-stats',targetId:s.entityId,targetCardId:s.cardId,
   sourceEntityId:s.giftEntityId,attachmentEntityId:s.attachmentId,sourceCardId:s.attachmentCardId,
   ...(s.attachmentProjectionKey?{attachmentProjectionKey:s.attachmentProjectionKey}:{}),
   zone:s.zone==='HAND'?'hand':'board',attack:s.attack,health:s.health,trigger:'spell-siphon-tavern-cast',lifetime:'while-attached'}))]});
}
function verifySource(source,before,after,casts){
 const b=capturedCurrent(before),a=capturedCurrent(after);
 if(source.family!=='spell-siphon'||source.schemaVersion!==2||!b||!a||!integer(b.watermark)||b.watermark<=0||!integer(a.watermark)||a.watermark<=0
  ||!before||!after||before.id!==source.entityId||after.id!==before.id||before.cardId!==source.cardId||after.cardId!==before.cardId
  ||!['PLAY','HAND'].includes(source.zone)||before.zone!==source.zone||after.zone!==source.zone||before.cardType!=='MINION'||after.cardType!=='MINION'
  ||before.controller!==after.controller||before.silenced||after.silenced||before.dormant||after.dormant
  ||[before,after].some(e=>[['hasDarkGift','HAS_DARK_GIFT'],['aura','AURA']].some(([field,tag])=>e[field]!==1
    &&!(source.carrierFlagBasis==='current-attachment'&&e[field]==null&&!Object.hasOwn(e.siphonCurrentObservation?.tags||{},tag))))
  ||source.carrierFlagBasis==='current-attachment'&&(!current.visible(b)||!current.visible(a))
  ||!Number.isSafeInteger(casts)||casts<1)return false;
 const rows=[before,after].map(e=>(e.enchantments||[]).filter(a=>a.cardId===source.attachmentCardId));
 if(rows.some(r=>r.length!==1))return false;
 const [oldMark,newMark]=rows.map(r=>r[0]),rule=RULES[source.attachmentCardId];
 if(!rule||source.attachmentDbf!==rule.dbf||source.ruleText!==text(rule.amount)||![oldMark,newMark].every(e=>currentAttachment(e,rule)))return false;
 for(const key of ['TAG_SCRIPT_DATA_NUM_2',...(newMark.tagScriptDataNum1!=null?['TAG_SCRIPT_DATA_NUM_1']:[])]){
  const old=oldMark.tagSources?.[key],next=newMark.tagSources?.[key],
   memoryCounter=current.memoryScriptSlot({id:newMark.entityId,cardId:newMark.cardId,tags:newMark.sourceTags,
    tagSnapshot:newMark.tagSnapshot,memoryScriptSlots:newMark.memoryScriptSlots,live:newMark.live},key)!==null;
  if(a.watermark<b.watermark||!memoryCounter&&(old&&old.line>b.watermark||!next||next.channel!=='PowerTaskList'||next.cardId!==newMark.cardId
   ||!integer(next.line)||next.line<=b.watermark||next.line>a.watermark))return false;
 }
 const copied=source.giftLinkBasis==='copied-current-attachment';
 if([source.entityId,source.attachmentId].includes(source.giftEntityId))return false;
 if(copied){
  if(!integer(source.copiedFrom?.carrier)||source.copiedFrom.carrier<=0||!integer(source.copiedFrom?.attachment)||source.copiedFrom.attachment<=0
   ||[before,after].some(e=>e.darkGiftEntityObserved!==false||e.darkGiftEntity!=null||e.copiedFromEntityId!==source.copiedFrom.carrier)
   ||[oldMark,newMark].some(e=>e.sourceTags?.COPIED_FROM_ENTITY_ID!==source.copiedFrom.attachment))return false;
 }else if(source.giftLinkBasis==='current-attached-source'){
  if([before,after].some(e=>e.darkGiftEntityObserved!==false||e.darkGiftEntity!=null
    ||Object.hasOwn(e.siphonCurrentObservation?.tags||{},'COPIED_FROM_ENTITY_ID'))
    ||[oldMark,newMark].some(e=>Object.hasOwn(e.sourceTags||{},'COPIED_FROM_ENTITY_ID')))return false;
 }else if(source.giftLinkBasis!=null||[before,after].some(e=>e.darkGiftEntity!==source.giftEntityId))return false;
 return !!rule&&source.retention==='while-attached'&&source.attack===rule.amount&&source.health===rule.amount
  &&[oldMark,newMark].every(e=>e.entityId===source.attachmentId&&e.cardId===source.attachmentCardId
   &&e.attachedEntityId===source.entityId&&e.originEntityId===source.giftEntityId
   &&e.sourceTags?.CONTROLLER===before.controller&&e.sourceTags.CREATOR_DBID===source.giftDbf
   &&e.sourceTags.ENTITY_ID===e.entityId&&e.sourceTags.CREATOR===e.originEntityId&&e.sourceTags.ATTACHED===source.entityId
   &&e.sourceTags.CARDTYPE==='ENCHANTMENT'&&e.sourceTags.ZONE==='PLAY'
   &&e.sourceTags.IS_NIGHTMARE_BONUS===1&&!unknownSlot(e.sourceTags)&&e.tagScriptDataNum2===e.sourceTags.TAG_SCRIPT_DATA_NUM_2)
  &&[oldMark,newMark].every(e=>currentTextMatches(e.sourceTags.CARDTEXT,rule.amount,e.tagScriptDataNum2))
  &&source.giftDbf===rule.giftDbf&&integer(source.counterBefore)&&integer(source.attackCounterBefore)
  &&(source.attackCounterBasis==='attachment-slot1'
   ?oldMark.tagScriptDataNum1===source.attackCounterBefore&&integer(newMark.tagScriptDataNum1)
   :source.attackCounterBasis==='native-slot2-inheritance'&&oldMark.tagScriptDataNum1==null&&source.attackCounterBefore===source.counterBefore)
  &&attackCounter(newMark)===source.attackCounterBefore+casts
  &&oldMark.tagScriptDataNum2===source.counterBefore&&newMark.tagScriptDataNum2===source.counterBefore+casts;
}
// Reuse the same exact attachment binding for its actual end-turn payoff.
// A non-cast classification alone never supplied growth to the planner.
const endTurnStatsCandidate=e=>e?.enchantments?.some(a=>a.cardId==='BG36_MidGameEffect_000t51e');
function currentEndTurnStats(unit,owner,cardFor){
 if(!current.visible(unit,{zones:['PLAY']})&&!projectedGiftCarrier(unit,owner)||unit.tags.CONTROLLER!==owner
  ||['SILENCED','DORMANT'].some(k=>require('../data/current-activity').read(unit,k).value!==false))return null;
 const rows=_reqCardPlayedGift().familyGiftRows(unit,'end-turn-stat-gift');
 if(rows.length!==1||rows[0].cardId!=='BG36_MidGameEffect_000t51e')return null;
 const a=rows[0];
 if(a.copiedGiftBinding){
  const p=_reqCardPlayedGift().projectedSource(unit,a,owner,'end-turn-stat-gift');
  if(!p||![p.amount,p.healthAmount].every(integer)||!turnGiftDefinition(a.cardId,NON_CAST_TURN_GIFTS[a.cardId],cardFor))return null;
  return {sourceEntityId:id(unit),sourceCardId:unit.cardId,attachmentProjectionKey:a.projectionAttachmentKey,attachmentCardId:a.cardId,
   attack:p.amount,health:p.healthAmount,scope:'source-bound-copied-end-turn-stats',actualGainConfirmed:false};
 }
 const row=attachmentRow(rows[0]);if(!knownNonCastTurnGift(unit,owner,cardFor,row)
  ||![row.raw.TAG_SCRIPT_DATA_NUM_1,row.raw.TAG_SCRIPT_DATA_NUM_2].every(integer))return null;
 return {sourceEntityId:id(unit),sourceCardId:unit.cardId,attachmentId:row.id,attachmentCardId:row.cardId,
  attack:row.raw.TAG_SCRIPT_DATA_NUM_1,health:row.raw.TAG_SCRIPT_DATA_NUM_2,scope:'current-attached-end-turn-stats',actualGainConfirmed:false};
}
// The existing turn-gift binding identifies the visible countdown; the
// separate trigger attachment proves that this is still an active doubling,
// rather than only the finished display retained on a later copy.
function currentCombatCopy(unit,owner,cardFor){
 if(!current.visible(unit,{zones:['PLAY']})&&!projectedGiftCarrier(unit,owner)||unit.tags.CONTROLLER!==owner
  ||['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value!==false)
  ||![unit.tags.ATK,unit.tags.HEALTH].every(integer)||unit.tags.HEALTH===0
  ||['ATK','HEALTH'].some(k=>!current.currentTag(unit,k)))return null;
 const inherited=copiedNonCastSource(unit,owner,cardFor,'BG36_MidGameEffect_000t90e');
 if(inherited)return {...inherited,scope:'conditional-combat-copy-if-slot-remains',actualGainConfirmed:false};
 const rows=nonCastRows(unit,'BG36_MidGameEffect_000t90e');
 if(rows.length!==1||rows[0].cardId!=='BG36_MidGameEffect_000t90e')return null;
 const row=attachmentRow(rows[0]);
 if(!knownNonCastTurnGift(unit,owner,cardFor,row))return null;
 return {sourceEntityId:id(unit),sourceCardId:unit.cardId,attachmentId:row.id,
  scope:'conditional-combat-copy-if-slot-remains',actualGainConfirmed:false};
}
function currentCombatLeftAttack(unit,owner,cardFor){
 if(!current.visible(unit,{zones:['PLAY']})&&!projectedGiftCarrier(unit,owner)||unit.tags.CONTROLLER!==owner
  ||['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value!==false))return null;
 const inherited=copiedNonCastSource(unit,owner,cardFor,'BG36_MidGameEffect_000t9e2');
 if(inherited)return {...inherited,scope:'conditional-combat-left-neighbor-attack',actualGainConfirmed:false};
 const rows=nonCastRows(unit,'BG36_MidGameEffect_000t9e2');
 if(rows.length!==1||rows[0].cardId!=='BG36_MidGameEffect_000t9e2')return null;
 const row=attachmentRow(rows[0]);
 return knownNonCastTurnGift(unit,owner,cardFor,row)
  ?{sourceEntityId:id(unit),attachmentId:row.id,scope:'conditional-combat-left-neighbor-attack',actualGainConfirmed:false}:null;
}
function currentDelayedDoubling(unit,owner,cardFor){
 if(!current.visible(unit,{zones:['PLAY']})||unit.tags.CONTROLLER!==owner
  ||['SILENCED','DORMANT'].some(k=>activity.read(unit,k).value!==false)
  ||![unit.tags.ATK,unit.tags.HEALTH].every(integer)||unit.tags.HEALTH===0
  ||['ATK','HEALTH'].some(k=>!current.currentTag(unit,k)))return null;
 const primary=nonCastRows(unit,'BG36_MidGameEffect_000t4e2');
 if(primary.length!==1||primary[0].cardId!=='BG36_MidGameEffect_000t4e2')return null;
 const row=attachmentRow(primary[0]),raw=row.raw,count=raw?.TAG_SCRIPT_DATA_NUM_1,
  mark={id:row.id,cardId:row.cardId,tags:raw,tagSnapshot:row.tagSnapshot,tagSources:row.tagSources,memoryScriptSlots:row.memoryScriptSlots,live:row.live};
 if(!knownNonCastTurnGift(unit,owner,cardFor,row)||![1,2].includes(count)
  ||raw.USE_ALTERNATE_CARD_TEXT!=null&&raw.USE_ALTERNATE_CARD_TEXT!==0
  ||!current.currentTag(mark,'TAG_SCRIPT_DATA_NUM_1')
  ||Object.hasOwn(raw,'USE_ALTERNATE_CARD_TEXT')&&!current.currentTag(mark,'USE_ALTERNATE_CARD_TEXT'))return null;
 const triggers=unit.enchantments.filter(e=>e.cardId==='BG36_MidGameEffect_000t4e');
 if(triggers.length!==1)return null;
 const a=triggers[0],t=a.sourceTags,source={id:a.entityId,cardId:a.cardId,tags:t,tagSnapshot:a.tagSnapshot,tagSources:a.tagSources,memoryScriptSlots:a.memoryScriptSlots,live:a.live},
  card=cardFor(a.cardId),facts=_modDataCardCatalog.records[a.cardId];
 if(!t||!current.visible(source,{types:['ENCHANTMENT'],zones:['PLAY']})||t.CONTROLLER!==owner
  ||t.ATTACHED!==id(unit)||t.CREATOR!==row.origin||a.originEntityId!==row.origin||t.CREATOR_DBID!==132202
  ||card?.dbfId!==132212||card.type!=='Enchantment'||card.text!==facts?.printed.templateText
  ||['CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID'].some(k=>!current.currentTag(source,k)))return null;
 return {sourceEntityId:id(unit),sourceCardId:unit.cardId,attachmentId:row.id,triggerId:a.entityId,
  turnsUntilStart:count,attack:unit.tags.ATK,health:unit.tags.HEALTH,
  scope:'retained-current-stats-at-future-own-turn-start',actualGainConfirmed:false};
}
module.exports={RULES,currentBattleScars,currentDiscardHistory,inspectCarriers,applySpellSiphon,verifySource,captureCurrent,endTurnStatsCandidate,currentEndTurnStats,currentDelayedDoubling,currentCombatCopy,currentCombatLeftAttack,currentFreeRefreshDeathrattle,PERIODIC_TRIBE_MINION,currentPeriodicTribeGift,PERIODIC_ORIGINAL_COPY,currentPeriodicOriginalCopy,currentGoldenNoReward,copyableNonCastGift,copyableNonCastGifts,existingNonCastRule,activateGiftMultiplier,currentSpellSiphon,copyableSpellSiphonGifts};
