'use strict';

// Card text in the local 2026-09-23 snapshot writes every number as a
// placeholder {i}, filled from TAG_SCRIPT_DATA_NUM_(i+1). The same tags live on
// the runtime entity and can change mid-game (BG36_342 dropped from 2 to 0
// gold), so activationRuntime() reads the entity first and falls back to the
// card-data defaults below. Power.log 2026-09-24 confirms the cost slots: a
// no-target Activate becomes a second legal option exactly from that gold
// (BG36_346/BG36_180/BG36_621 at 1, BG36_342/BG36_354 at 2) and BG36_345 ({2})
// offers targets from 1 gold.
//
// [cardId, kind, targetZone, costSlot, {name:slot}, defaults {slot:value},
//  fixed params, executionReady, note]
const E = (cardId,kind,targetZone,costSlot,slots,defaults,fixed={},ready=true,note=null) =>
  [cardId,{cardId,kind,targetZone,costSlot,slots,defaults,fixed,ready,note}];
const BLOCK_DEITY='“神明”收益在本地数据中无模型';
const BLOCK_REPLAY='重复触发友方战吼/进击需要逐卡效果模型';
const BLOCK_MAGNETIC='需要先发动再把磁力随从吸附到本随从，两步输入尚未支持';
const UNOBSERVED_IMPROVEMENT='发动费用已由固定定义第5槽确认；效果提升的实时增量与保留生命周期尚未确认';
const SEASON15_ACTIVATION_BUILD=260747;
const season15=[
 ['BG31_301','replay-target-end-turn','PLAY',2,{},[null,1]],
 ['BG37_Giant_401','replay-all-end-turn',null,2,{},[null,3]],
 ['BG37_Giant_502','grant-friendly-stats','PLAY',1,{health:2},[1,30],[1,60],{requiredRace:'DEMON',keyword:'KEYWORD_RESILIENT'}],
 ['BG37_Giant_901','grant-friendly-stats','PLAY',1,{},[3],[3],{fromSource:true}],
 ['BG37_Giant_306','echoing-roar-two-targets','PLAY',1,{},[0]],
 ['BG37_011','dragonstorm',null,1,{},[2]],
 ['BG37_231','discount-current-tavern',null,1,{amount:2},[1,1],[1,2]],
 ['BG37_312','temporary-bonus-keywords','PLAY',1,{amount:2},[0,2],[0,4]],
 ['BG37_Giant_522','linked-tavern-spell-supply',null,1,{amount:2},[1,3],[1,6]],
 ['BG37_Giant_526','discard-hand-for-board-stats',null,null,{attack:1,health:2},[3,3],[6,6]],
 ['BG37_Giant_910','guess-next-opponent-minion',null,null,{},[]],
 ['BG37_321','discover-copy-deathrattle',null,1,{},[2]],
 ['BG37_Giant_232','discover-golden-minion',null,1,{tier:2},[2,4]],
 ['BG37_Giant_897','discover-darkmoon-prize',null,1,{tier:2},[3,3]],
 ['BG37_Giant_533','discover-magnetic-minions',null,1,{amount:2},[2,3],[2,6]],
 ['BG37_Giant_911','discover-matching-type-minion','PLAY',1,{},[1]],
 ['BG37_Giant_805','discover-teach-tavern-spell',null,1,{},[2]],
 ['BG37_Giant_899','discover-minor-timewarp-minion',null,1,{},[2]],
 ['BG37_Giant_893','discover-major-timewarp-card',null,1,{},[0]],
 ['BG37_Giant_892','discover-dark-gift-majority-tribe',null,1,{minTier:2},[3,4]],
 ['BG37_Giant_891','multiply-lowest-attack',null,1,{},[3]],
 ['BG34_Giant_604','increase-gold-cap',null,1,{amount:2},[1,1],[1,2]],
 ['BG37_512','discard-reborn-aberrations','HAND',1,{},[0],[0],{rebornMark:'BG37_512e',temporaryReborn:true}],
 ['BG37_Giant_520','discard-reborn-aberrations','HAND',1,{},[0],[0],{rebornMark:'BG37_Giant_520e'}],
 ['BG37_Giant_826','copy-random-friendly-plain',null,1,{},[0]],
 ['BG37_862','boost-held-tavern-spell','HAND',3,{attack:1,health:2},[3,3,0],[6,6,0]],
 ['BG37_870','destroy-undead-for-gold','PLAY',1,{amount:2},[0,2],[0,4]],
 ['BG34_Giant_583','consume-friendly-for-gold','PLAY',2,{amount:1},[3,0],[6,0]],
 ['BG37_Giant_305','consume-shop-keywords','SHOP',1,{},[0]],
 ['BG37_Giant_836','sell-elemental-inherit-keywords','PLAY',1,{},[0]],
 ['BG37_Giant_825','destroy-for-temporary-copy','PLAY',1,{},[0]],
 ['BG37_Giant_831','multiply-current-shop-stats',null,1,{},[1]],
 ['BG37_871','cast-unholy-ritual','PLAY',1,{},[1]],
 ['BG37_052','discard-adjacent-for-gold','HAND',null,{},[]],
 ['BG34_PreMadeChamp_078','discard-for-board-blood-gems','HAND',2,{amount:1},[3,0],[6,0]],
 ['BG37_Giant_812','board-blood-gems',null,2,{amount:1},[2,0],[4,0]],
];
const SEASON15_SPECS=season15.flatMap(([id,kind,zone,costSlot,slots,normal,gold=normal,fixed={}])=>
 [normal,gold].map((values,index)=>E(id+(index?'_G':''),kind,zone,costSlot,slots,
  Object.fromEntries(values.map((value,i)=>[i+1,value])),{clientBuild:SEASON15_ACTIVATION_BUILD,golden:index===1,...fixed})));
const SPECS = [
  ...SEASON15_SPECS,
  E('BG34_950','schedule-next-purchase-buff',null,3,{attack:1,health:2},{1:30,2:30,3:0},
    {clientBuild:SEASON15_ACTIVATION_BUILD,multiplier:2}),
  E('BG34_950_G','schedule-next-purchase-buff',null,null,{attack:1,health:2},{1:30,2:30},
    {clientBuild:SEASON15_ACTIVATION_BUILD,multiplier:3,golden:true}),
  E('BG37_Giant_301','generate-known-spells',null,1,{amount:2},{1:0,2:3},
    {clientBuild:SEASON15_ACTIVATION_BUILD,spellCardId:'BG28_897'}),
  E('BG37_Giant_301_G','generate-known-spells',null,1,{amount:2},{1:0,2:6},
    {clientBuild:SEASON15_ACTIVATION_BUILD,spellCardId:'BG28_897'}),
  E('BG34_PreMadeChamp_076','generate-blood-gems',null,2,{amount:1},{1:5,2:0},{clientBuild:SEASON15_ACTIVATION_BUILD}),
  E('BG34_PreMadeChamp_076_G','generate-blood-gems',null,2,{amount:1},{1:10,2:0},{clientBuild:SEASON15_ACTIVATION_BUILD}),
  E('BG36_311','generate-tavern-spell','HAND',1,{},{1:0},{amount:1}),
  E('BG36_311_G','generate-tavern-spell','HAND',1,{},{1:0},{amount:2}),
  E('BG36_300','grow-tavern-spells','HAND',3,{attack:1,health:2},{1:1,2:1,3:0},{amount:1}),
  E('BG36_300_G','grow-tavern-spells','HAND',3,{attack:1,health:2},{1:2,2:2,3:0},{amount:2}),
  E('BG36_312','generate-aberration','HAND',1,{},{1:0},{amount:1}),
  E('BG36_312_G','generate-aberration','HAND',1,{},{1:0},{amount:2}),
  E('BG28_582','discard-for-blood-gems','HAND',2,{amount:1},{1:3,2:0}),
  E('BG28_582_G','discard-for-blood-gems','HAND',2,{amount:1},{1:6,2:0}),
  E('BG36_099','discard-for-deity','HAND',3,{attack:1,health:2},{1:2,2:2,3:0}),
  E('BG36_099_G','discard-for-deity','HAND',3,{attack:1,health:2},{1:4,2:4,3:0}),
  E('BG36_345','buff-friendly-minion','PLAY',3,{attack:1,health:2},{1:3,2:3,3:1}),
  E('BG36_345_G','buff-friendly-minion','PLAY',3,{attack:1,health:2},{1:6,2:6,3:1}),
  E('BG36_700','buff-friendly-minion','PLAY',3,{attack:1,health:2},{1:7,2:7,3:1},{randomExtraKeyword:true,requiresObservedParameters:true}),
  E('BG36_700_G','buff-friendly-minion','PLAY',3,{attack:1,health:2},{1:14,2:14,3:1},{randomExtraKeyword:true,requiresObservedParameters:true}),
  E('BG36_356','set-friendly-stats','PLAY',3,{attack:1,health:2},{1:50,2:50,3:1}),
  E('BG36_356_G','set-friendly-stats','PLAY',3,{attack:1,health:2},{1:100,2:100,3:1}),
  E('BG36_511','sacrifice-undead','PLAY',1,{attack:2,health:3},{1:1,2:4,3:4}),
  E('BG36_511_G','sacrifice-undead','PLAY',1,{attack:2,health:3},{1:1,2:8,3:8}),
  E('BG36_701','replay-battlecry','PLAY',1,{},{1:1}),
  E('BG36_701_G','replay-battlecry','PLAY',1,{},{1:1}),
  E('BG36_243','replay-rally','PLAY',1,{},{1:1}),
  E('BG36_243_G','replay-rally','PLAY',1,{},{1:1}),
  E('BG36_201','bait-tavern-card','SHOP',1,{},{1:2},{baitBuff:5,baitHealth:1}),
  E('BG36_201_G','bait-tavern-card','SHOP',1,{},{1:2},{baitBuff:10,baitHealth:2}),
  E('BG36_342','discover-tavern-spell',null,1,{},{1:2},{amount:1}),
  E('BG36_342_G','discover-tavern-spell',null,1,{},{1:2},{amount:2}),
  E('BG36_354','steal-tavern-minion',null,1,{},{1:2},{amount:1}),
  E('BG36_354_G','steal-tavern-minion',null,1,{},{1:2},{amount:2}),
  E('BG36_180','buff-next-purchase',null,1,{},{1:1},{amount:1}),
  E('BG36_180_G','buff-next-purchase',null,1,{},{1:1},{amount:2}),
  E('BG36_240','generate-random-minion',null,1,{},{1:2},{amount:1,race:'DRAGON'}),
  E('BG36_240_G','generate-random-minion',null,1,{},{1:2},{amount:2,race:'DRAGON'}),
  E('BG36_507','generate-random-minion',null,1,{},{1:2},{amount:1,race:'MURLOC'}),
  E('BG36_507_G','generate-random-minion',null,1,{},{1:2},{amount:2,race:'MURLOC'}),
  E('BG36_346','generate-known-spells',null,1,{amount:2},{1:1,2:2},{spellCardId:'BG28_897'}),
  E('BG36_346_G','generate-known-spells',null,1,{amount:2},{1:1,2:4},{spellCardId:'BG28_897'}),
  E('BG36_370','generate-blood-gems',null,1,{amount:2},{1:2,2:6}),
  E('BG36_370_G','generate-blood-gems',null,1,{amount:2},{1:2,2:12}),
  E('BG36_509','coins-next-turn',null,1,{amount:2},{1:1,2:2}),
  E('BG36_509_G','coins-next-turn',null,1,{amount:2},{1:1,2:4}),
  E('BG36_508','cast-random-spells',null,1,{amount:2},{1:1,2:2}),
  E('BG36_508_G','cast-random-spells',null,1,{amount:2},{1:1,2:4}),
  E('BG36_503','demons-consume-tavern',null,1,{},{1:2},{multiplier:1}),
  E('BG36_503_G','demons-consume-tavern',null,1,{},{1:2},{multiplier:2}),
  E('BG36_621','buff-tavern-minions',null,1,{attack:2,health:3},{1:1,2:8,3:8}),
  E('BG36_621_G','buff-tavern-minions',null,1,{attack:2,health:3},{1:1,2:16,3:16}),
  E('BG36_506','empower-next-magnetic',null,1,{},{1:1}),
  E('BG36_506_G','empower-next-magnetic',null,1,{},{1:1}),
  E('BG36_362','upgrade-deathrattle',null,5,{attack:1,health:2},{1:2,2:1,5:1},{requiresCurrentDeathrattlePair:true}),
  E('BG36_362_G','upgrade-deathrattle',null,5,{attack:1,health:2},{1:4,2:2,5:1},{},false,UNOBSERVED_IMPROVEMENT),
];
const ACTIVATED_EFFECTS = Object.freeze(Object.fromEntries(SPECS.map(([cardId,s])=>{
  const base={}; for(const [name,slot] of Object.entries(s.slots)) base[name]=s.defaults[slot]??0;
  return [cardId,Object.freeze({cardId,kind:s.kind,legalSourceZone:'PLAY',targetZone:s.targetZone,
    costSlot:s.costSlot,slots:Object.freeze(s.slots),defaults:Object.freeze(s.defaults),
    cost:s.costSlot==null?null:(s.defaults[s.costSlot]??0),...base,...s.fixed,
    executionReady:s.ready,blockedReason:s.note,coverage:s.ready
      ?(s.kind==='replay-rally'?'supported-current-rally-targets':s.kind==='bait-tavern-card'?'card-text-and-local-bait-stats':'card-text-and-runtime-tags')
      :'catalogued-not-executable'})];
})));
function activationProfile(cardId){return ACTIVATED_EFFECTS[cardId]||null;}
// Match the entire installed rule, including "another Murloc" and all slots.
// Printed defaults and the random keyword pool do not establish a live result.
function sewerActivationCardMatches(card,cardId){
 return (cardId==='BG36_700'||cardId==='BG36_700_G')&&card?.id===cardId
  &&card.set==='Battlegrounds'&&card.type==='Minion'&&typeof card.text==='string'
  &&card.text.replace(/<\/?[bi]>/gi,'').replace(/\s/g,'')
   ==='发动（{2}）：使另一个鱼人获得+{0}/+{1}和一个随机额外关键词。';
}
function tavernActivationCardMatches(card,cardId){
 return (cardId==='BG36_621'||cardId==='BG36_621_G')&&card?.id===cardId
  &&card.set==='Battlegrounds'&&card.type==='Minion'&&typeof card.text==='string'
  &&card.text.replace(/<\/?[bi]>/gi,'').replace(/\\n|\s/g,'')
   ==='发动（{0}）：使酒馆中的所有随从获得+{1}/+{2}，嘲讽，圣盾或风怒。';
}
// Sewer requires actual numeric observations in slots 1/2/3. Other profiles
// retain their existing card-data fallback for missing runtime tags.
function activationRuntime(entity,profile=activationProfile(entity?.cardId)){
 if(!profile)return null;
 if(profile.requiresCurrentDeathrattlePair){
  const t=entity?.tags??{},attack=t.TAG_SCRIPT_DATA_NUM_1,health=t.TAG_SCRIPT_DATA_NUM_2,
   cost=t.INTERACTABLE_OBJECT_COST??t.TAG_SCRIPT_DATA_NUM_5;
  return [attack,health,cost].every(n=>Number.isSafeInteger(n)&&n>=0)?{cost,attack,health}:null;
 }
 // The pinned definition and observed entities both use attack/health/cost.
 // Interpret its actual slots; a different layout cannot borrow a default.
 if(profile.kind==='set-friendly-stats'&&Object.hasOwn(entity?.tags||{},'INTERACTABLE_OBJECT_COST')){
  const tags=entity.tags,cost=tags.INTERACTABLE_OBJECT_COST;
  const values=[1,2,3].map(i=>tags['TAG_SCRIPT_DATA_NUM_'+i]);
  if(!Number.isSafeInteger(cost)||cost<0||!values.every(v=>Number.isSafeInteger(v)&&v>=0))return null;
  // The explicit current price may include a discount or surcharge while
  // the printed/base-cost slot stays unchanged.
  return {cost,attack:values[profile.slots.attack-1],health:values[profile.slots.health-1]};
 }
 if(profile.requiresObservedParameters){
  if(entity?.cardId!==profile.cardId)return null;
  const values={};
  for(const i of [1,2,3]){
   const key='TAG_SCRIPT_DATA_NUM_'+i,v=entity?.tags?.[key];
   if(!Object.hasOwn(entity?.tags||{},key)||!Number.isSafeInteger(v)||v<0)return null;
   values[i]=v;
  }
  const explicit=entity?.tags?.INTERACTABLE_OBJECT_COST;
  if(Object.hasOwn(entity?.tags||{},'INTERACTABLE_OBJECT_COST')&&(!Number.isSafeInteger(explicit)||explicit<0))return null;
  return {cost:explicit??values[3],attack:values[1],health:values[2]};
 }
 const slot=i=>{const v=entity?.tags?.['TAG_SCRIPT_DATA_NUM_'+i];return typeof v==='number'&&Number.isFinite(v)?v:(profile.defaults[i]??null);};
 const price=Number.isFinite(entity?.tags?.INTERACTABLE_OBJECT_COST)?entity.tags.INTERACTABLE_OBJECT_COST:profile.costSlot==null?null:slot(profile.costSlot);
 const out={cost:Number.isFinite(price)?Math.max(0,price):null};
 for(const [name,s] of Object.entries(profile.slots)) out[name]=slot(s);
 for(const key of ['amount','race','spellCardId','multiplier']) if(profile[key]!==undefined&&out[key]===undefined) out[key]=profile[key];
 return out;
}
// A no-target Activate and the ordinary board move are two targetless POWER
// options on the same minion, and their order is not fixed: on 2026-09-24
// BG36_342 activated from the second twin at 15:46:15 and from the first at
// 15:47:17. Only the SendOption position tells them apart (0 = click
// Activate, >0 = drag move). A lone legal option is just a move when
// Activate is unaffordable or used.
function noTargetActivationTwins(opt,state,options=state.parser?.options){
 const raw=state.entities.get(opt.entityId),source=raw&&(state.currentEntity?.(raw)??raw),me=state.humanPlayer();
 if(!source||!me||source.tags.CONTROLLER!==me.playerId||source.tags.ZONE!=='PLAY')return false;
 const profile=activationProfile(source.cardId);
 if(profile?.targetZone!==null||profile.clientBuild&&!season15ActivationGame(state))return false;
 if(source.tags.INTERACTABLE_OBJECT!==1||source.tags.EXHAUSTED===1||opt.type!=='POWER')return false;
 const twins=(options?.list||[]).filter(other=>other.entityId===source.id
  &&other.type==='POWER'&&other.error==='NONE'
  &&!(other.targets||[]).some(target=>target.error==='NONE'));
 return twins.length===2&&twins.some(other=>other.index===opt.index);
}
function isActivationTarget(entity,sourceId,targetZone,state){
 if(!entity||entity.id===sourceId)return false;
 if(targetZone==='SHOP'){
  const bot=state.botPlayer();
  return !!bot&&entity.tags.CONTROLLER===bot.playerId&&entity.tags.ZONE==='PLAY'
   &&(entity.tags.CARDTYPE==='MINION'||entity.tags.CARDTYPE==='BATTLEGROUND_SPELL');
 }
 const me=state.humanPlayer();
 return !!me&&entity.tags.CONTROLLER===me.playerId&&entity.tags.ZONE===targetZone;
}
function isActivationOption(opt,state,options=state.parser?.options){
 const raw=state.entities.get(opt.entityId),source=raw&&(state.currentEntity?.(raw)||raw),me=state.humanPlayer();
 if(!source||!me||!activationProfile(source.cardId)||source.tags.CONTROLLER!==me.playerId||source.tags.ZONE!=='PLAY')return false;
 if(source.tags.EXHAUSTED===1||['SILENCED','DORMANT'].some(tag=>require('./current-activity').read(source,tag).value===true))return false;
 const profile=activationProfile(source.cardId);
 if(profile.clientBuild&&(!season15ActivationGame(state)||opt.type!=='POWER'))return false;
 if(profile.targetZone===null){
  // Planning exposes the lower twin as Activate and the other as move; the
  // executor clicks for Activate, so the client picks the index itself.
  if(!noTargetActivationTwins(opt,state,options))return false;
  const twins=options.list.filter(other=>other.entityId===source.id&&other.type==='POWER'&&other.error==='NONE');
  return opt.index===Math.min(...twins.map(other=>other.index));
 }
 return (opt.targets||[]).some(t=>t.error==='NONE'
  &&isActivationTarget(state.entities.get(t.entityId),source.id,profile.targetZone,state));
}
function activationEffectModel(entity,{facts,profile=activationProfile(entity?.cardId)}={}){
 if(!profile)return null;
 const runtime=activationRuntime(entity,profile),live=require('./live-card-state').projectCardState(entity,{catalog:facts?{resolveCardFacts:()=>facts}:null});
 const model=require('./effect-semantics').compileEffect(entity.cardId,{facts,live});
 const slots=[...new Set(Object.values(profile.slots||{}))],parametersObserved=slots.every(i=>Number.isFinite(entity?.tags?.['TAG_SCRIPT_DATA_NUM_'+i]));
 const costObserved=Number.isFinite(entity?.tags?.INTERACTABLE_OBJECT_COST)||profile.costSlot!=null&&Number.isFinite(entity?.tags?.['TAG_SCRIPT_DATA_NUM_'+profile.costSlot]);
 return {runtime,model,parametersObserved,costObserved,forecastStatus:parametersObserved&&costObserved?'observed-numeric-prefix':'printed-estimate',executionStatus:'requires-current-flow-and-receipt'};
}
function season15ActivationGame(state){
 return (state.parser?.clientBuild===SEASON15_ACTIVATION_BUILD||state.parser?.clientBuild===258741)
  &&/^GT_BATTLEGROUNDS(?:_FRIENDLY)?$/.test(state.parser.gameType||'');
}
module.exports={ACTIVATED_EFFECTS,activationProfile,activationRuntime,activationEffectModel,sewerActivationCardMatches,tavernActivationCardMatches,isActivationOption,isActivationTarget,noTargetActivationTwins,SEASON15_ACTIVATION_BUILD,season15ActivationGame};
