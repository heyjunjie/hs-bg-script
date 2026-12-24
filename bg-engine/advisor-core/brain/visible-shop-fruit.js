'use strict';
const ID='BG28_966',KIND='current-shop-stats',mark='BG28_966e';
const current=require('../data/current-visible-state'),slots=require('../data/current-script-slots');
const id=e=>e.id??e.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
function hasAutomaticFreeze(ctx){
 const currentSolo=ctx.mode==='solo'&&(ctx.clientBuild??ctx.game?.clientBuild)===260747;
 return ctx.heroPowers?.some(e=>e.cardId==='TB_BaconShop_HP_014'&&(!currentSolo||(
  e.tags?.CONTROLLER===ctx.playerId&&current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})
  &&require('../data/current-hero-power').disabled(e)===false)))===true;
}
function amounts(source){
 if(source?.cardId!==ID||!slots.unused(source,3))return null;
 const attack=slots.read(source,1).value,health=slots.read(source,2).value;
 return integer(attack)&&integer(health)?{attack,health}:null;
}
function project(node,effect,source,cardFor,{cards=null}={}){
 const pair=amounts(source),rows=node.shop.filter(e=>e.tags.CARDTYPE==='MINION');
 if(!pair||effect.attack!==pair.attack||effect.health!==pair.health||source.tags.CONTROLLER!==node.playerId
  ||source.tags.ZONE!=='HAND'||!integer(node.botPlayerId)||rows.some(e=>e.tags.CONTROLLER!==node.botPlayerId
   ||e.tags.ZONE!=='PLAY'||!['ATK','HEALTH'].every(k=>integer(e.tags[k])&&current.currentTag(e,k))))
  return {status:'observation-boundary',reasons:['current-shop-fruit-recipients-unobserved']};
 const result=require('./hand-keyword-primary').projectNative(node,effect,null,source,cardFor,{cards,applyKeyword:false,
  statOperations:rows.map(e=>({targetId:id(e),targetZone:'SHOP',...pair}))});
 if(!result.nextState)return result;
 const previous=node.flags?.fruitOnOffer||{},fruitOnOffer={...previous};
 for(const e of rows){const same=previous[id(e)],after=result.nextState.shop.find(unit=>id(unit)===id(e));fruitOnOffer[id(e)]={cardId:e.cardId,
  attack:(same?.attack||0)+after.tags.ATK-e.tags.ATK,health:(same?.health||0)+after.tags.HEALTH-e.tags.HEALTH};}
 return {...result,nextState:{...result.nextState,flags:{...result.nextState.flags,fruitOnOffer}},
  events:result.events.map(e=>e.primarySpellEffect?{...e,kind:'permanent-shop-stats',sourceEntityId:id(source),sourceCardId:ID,
   targetCardId:rows.find(unit=>id(unit)===e.targetId)?.cardId,trigger:'current-shop-fruit'}:e)};
}
function receipt(action,snapshot){
 const primary=action.guideSpellExpected?.sources.find(e=>e.family==='tavern-spell-primary'&&e.cardId===ID),
  count=action.guideSpellExpected?.castCount;
 if(!primary||!integer(count)||!snapshot?.gameId)return null;
 const offers={};
 for(const r of action.guideSpellExpected.recipients.filter(r=>r.zone==='shop')){
  offers[r.entityId]={cardId:r.cardId,attack:r.attack,health:r.health,
   afterAttack:r.before.attack+r.attack,afterHealth:r.before.health+r.health};
 }
 return {gameId:snapshot.gameId,turn:snapshot.turn,offers};
}
function actualGain(e,ctx){
 const live=ctx.fruitReceipt,observed=live?.gameId===ctx.gameId&&live.turn===ctx.turn?live.offers[id(e)]:null,
  planned=ctx.flags?.fruitOnOffer?.[id(e)];
 if(planned?.cardId===e.cardId)return planned;
 if(observed?.cardId===e.cardId&&e.tags.ATK>=observed.afterAttack&&e.tags.HEALTH>=observed.afterHealth)return observed;
 const marks=(e.enchantments||[]).filter(m=>m.cardId===mark&&integer(m.sourceTags?.TAG_SCRIPT_DATA_NUM_1)&&integer(m.sourceTags?.TAG_SCRIPT_DATA_NUM_2));
 return marks.length?marks.reduce((sum,m)=>({attack:sum.attack+m.sourceTags.TAG_SCRIPT_DATA_NUM_1,health:sum.health+m.sourceTags.TAG_SCRIPT_DATA_NUM_2}),{attack:0,health:0}):null;
}
function retention(ctx){
 if(!ctx.fruitReceipt&&!ctx.flags?.fruitOnOffer&&!ctx.shop?.some(e=>e.enchantments?.some(m=>m.cardId===mark)))return null;
 const autoFreeze=hasAutomaticFreeze(ctx);
 if(!Number.isFinite(ctx.buyCost)||ctx.buyCost<=0)return null;
 for(const e of ctx.shop||[]){
  if(e.tags.CARDTYPE!=='MINION'||e.tags.CONTROLLER!==ctx.botPlayerId||e.tags.ZONE!=='PLAY'||!autoFreeze&&e.tags.FROZEN!==1)continue;
  const gain=actualGain(e,ctx);
  if(gain?.attack+gain?.health>0)return {entityId:id(e),cardId:e.cardId,attack:gain.attack,health:gain.health,buyCost:ctx.buyCost};
 }
 return null;
}
// An enhancement belongs to these observed offers. Price one possible purchase,
// and retire its credit as soon as the recipient leaves the shop.
function option(ctx){
 const held=(ctx.hand||[]).filter(e=>e.cardId===ID&&e.tags?.ZONE==='HAND'&&e.tags.CONTROLLER===ctx.playerId).map(amounts).filter(Boolean),
  offers=(ctx.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.CONTROLLER===ctx.botPlayerId&&e.tags.ZONE==='PLAY');
 if(!held.length&&!ctx.flags?.fruitOnOffer&&!ctx.fruitReceipt&&!offers.some(e=>e.enchantments?.some(m=>m.cardId===mark)))return 0;
 // A retained spell is still inventory after an unknown roll. No future offer is assigned a stat value.
 const carry=require('./minion-acquisition-native').unnamedAssetValue(held.length);
 if(!offers.length||!Number.isFinite(ctx.buyCost)||ctx.steps?.at(-1)?.kind==='refresh')return carry;
 const autoFreeze=hasAutomaticFreeze(ctx),canBuy=ctx.gold>=ctx.buyCost;
 const heldGain=held.reduce((n,p)=>n+p.attack+p.health,0);
 let best=carry;
 for(const e of offers){
  const access=canBuy?1:(autoFreeze||e.tags.FROZEN===1?0.5:0);
  if(!access)continue;
  const gain=actualGain(e,ctx),cast=gain?gain.attack+gain.health:0;
  best=Math.max(best,Math.min(1,(cast+heldGain*.65)*.12)*access);
 }
 return best;
}
module.exports={ID,KIND,amounts,project,option,receipt,retention,hasAutomaticFreeze};
