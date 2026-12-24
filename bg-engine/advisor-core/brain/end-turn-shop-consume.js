'use strict';
const _reqEngineLockboxOrderAdapter = () => require('../engine/adapters/engine-lockbox-order-adapter');
// The pinned combat SDK has no recruit hooks for these cards. Supply only
// their frozen primary effect; SDK modifyStats continues to own reactions.
const plain=t=>String(t||'').replace(/<[^>]*>|\s/g,''),integer=n=>Number.isSafeInteger(n)&&n>=0;
const families={BG21_005:[72067,72824,'demons'],BG29_140:[108115,108143,'self'],BG34_500:[126924,126925,'highest']};
const QUEST='BG24_Reward_309';
const URZUL_STICKER='BG35_MagicItem_154';
const supports=e=>e?.cardId===QUEST||Object.hasOwn(families,String(e?.cardId||'').replace(/_G$/,''));
function bindClaws(modifiers,cardFor){
 const claws=modifiers.filter(e=>e.cardId==='BG36_MagicItem_801');
 if(!claws.length)return claws;
 const c=cardFor('BG36_MagicItem_801');
 if(c?.dbfId!==133061||plain(c.text)!=='每当友方恶魔吞食随从，还会获得其额外关键词和+{0}/+{1}。'
  ||c.scriptNums?.[0]!==5||c.scriptNums?.[1]!==5)return null;
 const bound=claws.map(e=>({...e,attack:Object.hasOwn(e.tags||{},'TAG_SCRIPT_DATA_NUM_1')?e.tags.TAG_SCRIPT_DATA_NUM_1:Object.hasOwn(e,'scriptDataNum1')?e.scriptDataNum1:5,
  health:Object.hasOwn(e.tags||{},'TAG_SCRIPT_DATA_NUM_2')?e.tags.TAG_SCRIPT_DATA_NUM_2:Object.hasOwn(e,'scriptDataNum2')?e.scriptDataNum2:5}));
 return bound.every(e=>[e.attack,e.health].every(integer))?bound:null;
}
function bind(draft,source,cards,{activation=false,targetId=null,projectedOrder=false}={}){
 const base=source.cardId.replace(/_G$/,''),spell=activation?.spell===true&&require('./sanity-consume').SPELLS[base],
  targeted=base==='BG23_357'&&Number.isSafeInteger(targetId),
  playTriggered=activation?.playedDemon===true&&base==='BG21_004',
  sticker=activation?.playedDemon===true&&base===URZUL_STICKER&&(draft.clientBuild??draft.game?.clientBuild)===260747&&draft.mode==='solo',
  felboarCast=activation?.felboarSpellSource&&base==='BG28_633',
  quest=source.cardId===QUEST,def=spell?[spell.dbfId,null,'target']:felboarCast?[110664,110665,'self']:playTriggered?[72060,72821,'self']
   :sticker?[131282,null,'other-demon']:quest?[90437,null,'edges']:targeted?[93321,93323,'target']:activation&&base==='BG36_503'?[132306,132307,'demons']:families[base],gold=source.cardId.endsWith('_G'),c=cards.getCard(source.cardId,false);
 if(!def)return null;
 const text=spell?spell.text:playTriggered?`嘲讽。在你使用一张恶魔牌后，随机吞食酒馆中的一个随从，获得其${gold?'双倍':''}属性值。`
  :sticker?'在你使用一张恶魔牌后，使另一个友方恶魔吞食酒馆中的一个随从并获得其属性值。'
  :quest?'在你的回合结束时，你最左边和最右边的随从各吞食一个酒馆中的随从，获得其属性值。'
  :targeted?`战吼：选择一个友方恶魔，使其吞食酒馆中的一个随从，获得其${gold?'双倍':''}属性值。`
  :activation?`发动（{0}）：你的恶魔各吞食酒馆中的一个随从，获得其${gold?'双倍':''}属性值。`
  :base==='BG21_005'?`在你的回合结束时，你的恶魔各吞食酒馆中的一个随从，获得其${gold?'双倍':''}属性值。`
  :base==='BG29_140'?`在你的回合结束时，吞食酒馆中的一个随从以获得其${gold?'双倍':''}属性值。`
  :`在你的回合结束时，吞食酒馆中生命值最高的随从以获得其${gold?'双倍':''}属性值。`;
 if(felboarCast){
  const binding=require('./felboar-spell-counter').inspect(source,id=>cards.getCard(id,false),draft.playerId,
   activation.felboarSpellSource,{resolveMeal:true});
  if(!binding.source?.nativeMealPending)return null;
 }else if(c?.id!==source.cardId||c.dbfId!==def[gold?1:0]||c.type!==(sticker?'Battleground_trinket':quest?'Battleground_quest_reward':spell?'Battleground_spell':'Minion')||c.set!=='Battlegrounds'
  ||plain(c.text)!==text||source.tags.CARDTEXT!=null&&plain(source.tags.CARDTEXT)!==text)return null;
 let edgeIds=null;
 if(quest){
  const activity=require('../data/current-activity'),eligible=draft.board.filter(e=>activity.read(e,'DORMANT').value===false),
   order=projectedOrder?eligible:eligible.slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
  if(!require('../data/current-visible-state').visible(source,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})
   ||source.tags.CONTROLLER!==draft.playerId||draft.board.some(e=>activity.read(e,'DORMANT').value===null))return null;
  // Endpoint overlap is not established by the two-recipient text alone.
  if(order.length===1&&(draft.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION').length>1)
   return {status:'observation-boundary',reason:'end-turn-consume-single-edge-overlap-unbound'};
  edgeIds=order.length?[order[0].id,order.at(-1).id]:[];
 }
 const modifiers=[...draft.trinkets||[],...draft.questRewardEntities||[]];
 // These change meal selection, keywords or generated resources. Keep their
 // scope explicit rather than silently forecasting the unmodified effect.
 let statues=modifiers.filter(e=>e.cardId==='BG32_MagicItem_902');
 if(statues.length){const c=cards.getCard('BG32_MagicItem_902',false);
  if(c?.dbfId!==121068||plain(c.text)!=='在酒馆中的2个随从被吞食后，随机获取一张酒馆法术牌。（还剩{0}个！）'
   ||c.scriptNums?.[0]!==2)return null;
  statues=statues.map(e=>({...e,remaining:Object.hasOwn(e.tags||{},'TAG_SCRIPT_DATA_NUM_1')?e.tags.TAG_SCRIPT_DATA_NUM_1:e.scriptDataNum1}));
  if(statues.some(e=>![1,2].includes(e.remaining)))return null;
 }
 const claws=bindClaws(modifiers,id=>cards.getCard(id,false));
 if(!claws)return null;
 const portrait=modifiers.some(e=>e.cardId==='BG32_MagicItem_824');
 if(portrait&&plain(cards.getCard('BG32_MagicItem_824',false)?.text)!=='获取2张假冒鬼儡。你的恶魔总会吞食酒馆中生命值最高的随从。')return null;
 const shop=draft.shop||[];
 if(shop.some(e=>!cards.getCard(e.cardId,false)||e.tags?.CARDTYPE==null))return null;
 const meals=shop.filter(e=>cards.getCard(e.cardId,false)?.type==='Minion');
 if(meals.some(e=>e.tags.CARDTYPE!=='MINION'||e.tags.ZONE!=='PLAY'||e.tags.CONTROLLER===draft.playerId
  ||![e.tags.ATK,e.tags.HEALTH].every(integer)||e.tags.HEALTH===0||e.tags.DAMAGE>0))return null;
 const bonusKeywords=require('../data/current-bonus-keywords'),mealKeywords={};
 const build=draft.clientBuild??draft.game?.clientBuild;
 const keywordFields=build===bonusKeywords.SEASON15_BUILD
  ?Object.entries({...bonusKeywords.fields,resilient:bonusKeywords.RESILIENT_TAG}).filter(([,tag])=>bonusKeywords.keysForBuild(build).includes(tag))
  :Object.entries(bonusKeywords.fields);
 const copyMealKeywords=!!spell?.copyMealKeywords;
 if(claws.length||copyMealKeywords)for(const meal of meals){
  const knowledge=bonusKeywords.knowledge(meal,build);
  if(keywordFields.some(([field])=>!knowledge[field]))return null;
  mealKeywords[meal.id]=Object.fromEntries(keywordFields.map(([field,tag])=>[field,require('../data/observed-values').present(meal.tags[tag])]));
 }
 const recipientIds=[];
 const demons=[];
 for(const e of draft.board){
  if(sticker?e.id===activation.playedEntityId:quest?!edgeIds.includes(e.id):def[2]==='target'?e.id!==targetId:def[2]!=='demons'&&e.id!==source.id)continue;
  if(!['demons','target','other-demon'].includes(def[2])&&!claws.length&&!(quest&&portrait)){
   if(quest||e.id===source.id)recipientIds.push(e.id);continue;
  }
  const races=require('../data/current-effective-races').read(e,draft,id=>cards.getCard(id,false));
  if(!races)return null;
  const normalize=require('../data/current-static-races').normalize;
  const demon=races.races.some(r=>['DEMON','ALL'].includes(normalize(r)));
  if(demon)demons.push(e.id);
  if(quest||(['demons','other-demon'].includes(def[2])?demon:def[2]==='target'?demon&&e.id===targetId:e.id===source.id))recipientIds.push(e.id);
 }
 if(quest)recipientIds.sort((a,b)=>edgeIds.indexOf(a)-edgeIds.indexOf(b));
 if(recipientIds.length&&meals.some(e=>e.ownershipStatsUnknown))
  return {status:'observation-boundary',reason:'end-turn-consume-ownership-dependent-shop-stats-unobserved'};
 return {recipientIds:spell?recipientIds.flatMap(id=>Array(spell.count).fill(id)):recipientIds,copyMealKeywords,factor:gold?2:1,highest:def[2]==='highest'||portrait&&!quest,
  highestDemonsOnly:quest&&portrait,unobservedEdgeOrder:quest&&recipientIds.length===2,chooseOneRecipient:sticker,
  probabilityKnown:!quest,claws,demons,mealKeywords,statues,generated:0};
}
function implementation(binding,api,chooseMeal=null,chooseRecipients=null){return {endOfTurn(source,{board,hero,otherBoard,gameState}){
 let stage=0,boundary=0;
 const insert=incoming=>{
  incoming.done=true;
  if(incoming.family==='chest-trigger'){
   const result=_reqEngineLockboxOrderAdapter().triggerProjected(hero,board,incoming.advance,gameState,
    {sourceEntityId:incoming.entityId,triggerIndex:incoming.triggerIndex});
   if(!result){const error=new Error('consume-scheduled-chest-sequence-unbound');error.sdkBoundary=true;throw error;}
   if(result.kind!=='open')return;
   incoming.openedEntityId=result.box.entityId;
   const token={entityId:gameState.sharedState.currentEntityId++,cardId:null,resourceFamily:'chest',
    resourceSourceId:result.box.resourceSourceId??result.box.entityId,resourceTokenKey:'gold:'+incoming.triggerIndex,
    resourceParentKey:result.box.resourceTokenKey??'observed:'+result.box.entityId,friendly:true,enchantments:[]};
   hero.hand.push(token);api.handArrival(hero,token,board,gameState);return;
  }
  if(incoming.family==='chest-advance'){
   if(!_reqEngineLockboxOrderAdapter().advanceProjected(hero,board,incoming.advance,gameState,incoming.chestEntityId)){
    const error=new Error('consume-scheduled-chest-advance-unbound');error.sdkBoundary=true;throw error;
   }
   return;
  }
  const opened=incoming.family==='chest-open'?_reqEngineLockboxOrderAdapter().openProjected(
   hero,board,incoming.advance,gameState,incoming.chestEntityId):null;
  if(incoming.family==='chest-open'&&!opened){const error=new Error('consume-scheduled-chest-opening-unbound');error.sdkBoundary=true;throw error;}
  if(hero.hand.length>=(gameState.recruitHandMax??10))return;
  const token={entityId:gameState.sharedState.currentEntityId++,cardId:incoming.family==='chest'?'BG36_520t':null,
   resourceFamily:opened?'chest':incoming.family,resourceSourceId:opened?opened.entityId:incoming.entityId,friendly:true,enchantments:[],
   ...(incoming.family==='chest'?{scriptDataNum1:5}:{})};
  hero.hand.push(token);api.handArrival(hero,token,board,gameState);
 };
 const arrival=()=>{const incoming=binding.paymentArrival;
  if(incoming&&incoming.at===stage&&!incoming.done)insert(incoming);};
 const scheduled=()=>{for(const incoming of binding.paymentArrivals||[])
  if(!incoming.done&&incoming.atBoundary===boundary)insert(incoming);};
 const tick=()=>{boundary++;scheduled();};
 arrival();scheduled();
 const recipients=binding.chooseOneRecipient
  ?(binding.recipientIds.length&&otherBoard.length?[chooseRecipients(binding.recipientIds)]:[])
  :binding.unobservedEdgeOrder?chooseRecipients([binding.recipientIds,binding.recipientIds.slice().reverse()]):binding.recipientIds;
 for(const id of recipients){
  const target=board.find(e=>e.entityId===id);if(!target||!otherBoard.length)continue;
  const highest=binding.highest||binding.highestDemonsOnly&&binding.demons.includes(id),
   max=highest?Math.max(...otherBoard.map(e=>e.health)):null;
  const pool=highest?otherBoard.filter(e=>e.health===max):otherBoard;
  const meal=(chooseMeal??api.random.pickRandom)(pool);if(!meal)continue;
  otherBoard.splice(otherBoard.indexOf(meal),1);
  api.stats.modifyStats(target,source,meal.attack*binding.factor,meal.health*binding.factor,board,hero,gameState);
  tick();
  if(binding.copyMealKeywords)for(const [field,gain]of Object.entries(binding.mealKeywords[meal.entityId]||{}))if(gain)target[field]=true;
  if(binding.demons.includes(id))for(const claw of binding.claws){
   for(const [field,gain]of Object.entries(binding.mealKeywords[meal.entityId]||{}))if(gain)target[field]=true;
   const actor={entityId:claw.id??claw.entityId,cardId:claw.cardId};
   api.stats.modifyStats(target,actor,claw.attack,claw.health,board,hero,gameState);
   tick();
  }
  stage++;arrival();
  for(const statue of binding.statues){
   statue.remaining--;
   if(statue.remaining<=0){
   statue.remaining=2;
   if(hero.hand.length<(gameState.recruitHandMax??10)){
   // Only type/count are known. Invoke the original SDK arrival dispatch,
   // while leaving identity and the card's later use unpriced/unexecutable.
   binding.generated+=api.handArrival.addTypedSpellsInHand(hero,board,1,statue.id??statue.entityId,gameState).length;
   }}
   tick();
  }
  stage++;arrival();
 }
}};}
module.exports={supports,bind,bindClaws,implementation,URZUL_STICKER};
