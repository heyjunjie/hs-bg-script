'use strict';
const _reqTripleReward = () => require('./triple-reward');
const powerActivity=require('../data/current-hero-power');

// The power and held spell exchange a current friendly minion with one of the
// observed Tavern minions. Search compares conditional outcomes; the actual
// next state is always read again after the real action.
const POWER='TB_BaconShop_HP_084',SPELL='BG28_612',facts=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),runtime=require('./spell-runtime-context'),
 equal=require('node:util').isDeepStrictEqual,id=e=>e?.id??e?.entityId,
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
function definition(card){
 const cid=card?.id,f=facts[cid];return [POWER,SPELL].includes(cid)&&card.dbfId===f.identity.dbfId&&card.type===(cid===POWER?'Hero_power':'Battleground_spell')
  &&card.set==='Battlegrounds'&&plain(card.text)===plain(f.printed.templateText);
}
function profile(cards,cardId=POWER){
 return {cardId,mode:cardId===SPELL?'cast':'activated',targetType:'friendly-minion',targetPolicy:'current-random-tavern-exchange',
  effect:{kind:'random-friendly-tavern-exchange'},resources:{gold:0},random:true,
  steps:[cardId===SPELL?'play-held-spell':'activate-hero-power','select-current-friendly-minion','observe-two-way-exchange','replan-with-fresh-options'],
  executionReady:definition(cards?.getCard?.(cardId,false))};
}
function row(e){return {entityId:id(e),cardId:e.cardId,owner:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION,
 attack:e.tags.ATK,health:e.tags.HEALTH,damage:e.tags.DAMAGE??0,
 keywords:Object.fromEntries(['DIVINE_SHIELD','TAUNT','WINDFURY','REBORN','VENOMOUS','POISONOUS','STEALTH'].map(k=>[k,e.tags[k]??0])),
 enchantments:structuredClone(e.enchantments||[])};}
function inspect(ctx,sourceId,targetId,cardFor){
 const context=runtime.stamp(ctx),source=[...(ctx.heroPowers||[]),...(ctx.hand||[])].find(e=>id(e)===sourceId),spell=source?.cardId===SPELL,
  target=(ctx.board||[]).find(e=>id(e)===targetId),t=source?.tags||{},
  cost=spell?0:Object.hasOwn(t,'COST')?current.currentTag(source,'COST')?t.COST:null:facts[POWER].printed.cost;
 if(!context||!source||![POWER,SPELL].includes(source.cardId)||source.used===true||!definition(cardFor(source.cardId))
  ||!current.visible(source,{types:spell?['SPELL','BATTLEGROUND_SPELL']:['HERO_POWER'],zones:spell?['HAND']:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||!integer(cost)||!integer(ctx.gold)||ctx.gold<cost||!Number.isSafeInteger(ctx.botPlayerId)||ctx.botPlayerId===ctx.playerId
  ||!target||!current.visible(target,{types:['MINION'],zones:['PLAY']})||target.tags.CONTROLLER!==ctx.playerId
  ||require('./copy-eligibility').copyEligibility(target,{getCard:cardFor}).golden!==false)return null;
 const valid=e=>Number.isSafeInteger(id(e))&&id(e)>0&&integer(e.tags.ATK)&&integer(e.tags.HEALTH)
  &&e.tags.HEALTH>0&&Number.isSafeInteger(e.tags.ZONE_POSITION)&&e.tags.ZONE_POSITION>0;
 const shop=(ctx.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='PLAY'&&e.tags.CONTROLLER===ctx.botPlayerId);
 if(!valid(target)||!shop.length||shop.some(e=>!current.visible(e,{types:['MINION'],zones:['PLAY']})||!valid(e)
   ||cardFor(e.cardId)?.type!=='Minion')
  ||new Set(shop.map(id)).size!==shop.length)return null;
 return {schema:'hero-random-exchange/v1',context,sourceEntityId:sourceId,sourceCardId:source.cardId,cost,goldBefore:ctx.gold,shopOwner:ctx.botPlayerId,
  target:row(target),shop:shop.map(row).sort((a,b)=>a.position-b.position),
  scope:'current legal target and visible tavern; randomized transfer needs fresh observation'};
}
function transferPrimary(node,expected,option,cards){
 const incoming=(node.shop||[]).find(e=>id(e)===option.entityId),outgoing=(node.board||[]).find(e=>id(e)===expected.target.entityId);
 if(!incoming||!outgoing)return null;
 const mergeContext={...node,board:(node.board||[]).filter(e=>id(e)!==id(outgoing)),
  hand:expected.sourceCardId===SPELL?node.hand.filter(e=>id(e)!==expected.sourceEntityId):node.hand},
  mixed=_reqTripleReward().mixedElementalAcquisition(incoming,mergeContext,cards);
 if(mixed)return null;
 const completes=require('./copy-eligibility').copyAcquisition(incoming,mergeContext,cards).completes,
  merge=completes?_reqTripleReward().forecastTripleAcquisition(incoming,mergeContext,cards):null;
 if(completes&&merge.status!=='modeled')return null;
 const state=require('./state-semantics').makeSearchState(node),
  toBoard={...incoming,tags:{...incoming.tags,CONTROLLER:node.playerId,ZONE:'PLAY',ZONE_POSITION:expected.target.position}},
  toShop={...outgoing,tags:{...outgoing.tags,CONTROLLER:node.botPlayerId,ZONE:'PLAY',ZONE_POSITION:option.position}};
 // Only this simulated new owner lacks a current conditional layer. Keep
 // the original observed entity/stats intact until the real transfer arrives.
 if(['BG36_372','BG36_372_G'].includes(outgoing.cardId)
  &&require('../data/current-activity').read(outgoing,'SILENCED').value!==true)
  toShop.ownershipStatsUnknown={reason:'ownership-dependent-stats-and-trigger-order-unobserved',
   fromOwner:node.playerId,toOwner:node.botPlayerId};
 if(!merge){
  const layer=require('./life-payment').acquisitionHealthStats(incoming,node,cid=>cards.getCard(cid,false));
  if(layer.status==='observation-boundary')return null;
  if(layer.status==='modeled'){
   toBoard.tags.ATK+=layer.attack;toBoard.tags.HEALTH+=layer.health;
   if(layer.health<0&&integer(toBoard.tags.DAMAGE))toBoard.tags.DAMAGE=Math.min(toBoard.tags.DAMAGE,Math.max(0,toBoard.tags.HEALTH-1));
   if(layer.attack||layer.health)state.transitionEvents=[...(state.transitionEvents||[]),{
    kind:'stats',sourceId:String(id(incoming)),sourceCardId:incoming.cardId,targetId:String(id(incoming)),zone:'PLAY',
    effectId:'owner-raw-health-acquisition',phase:'recruit',lifetime:'while-owner-health-threshold',
    attack:layer.attack,health:layer.health,uncertainty:'deterministic-current-layer'}];
  }
 }
 state.board=state.board.map(e=>id(e)===id(outgoing)?toBoard:e);
 state.shop=state.shop.map(e=>id(e)===id(incoming)?toShop:e);
 state.gold=node.gold-expected.cost;
 if(expected.sourceCardId===SPELL)state.hand=state.hand.filter(e=>id(e)!==expected.sourceEntityId);
 if(merge){
  const consumed=new Set([id(incoming),...merge.expected.owned.map(e=>e.id)]);
  state.board=state.board.filter(e=>!consumed.has(id(e))).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
  state.hand=[...state.hand.filter(e=>!consumed.has(id(e))),structuredClone(merge.golden)];
  _reqTripleReward().applyMergedLayers(state,merge);
  state.flags={...state.flags,tripleObservationRequired:{sourceId:id(incoming)}};
 }
 return {scope:'sampled-not-observed',state,
  // The returned shop row keeps the pre-exchange observation as a carrier,
  // not a new exact Bob-owned body. Its life condition and callback order
  // still require the real two-way transfer observation below.
  unknown:['uniform-selection-prior-unverified','ownership-dependent-stats-and-trigger-order-unobserved',
   ...(expected.sourceCardId===SPELL?['spell-cast-callbacks-and-repeats-unobserved']:[])]};
}
function outcomes(node,expected,cards){
 if(!expected?.shop?.length)return [];
 const rows=expected.shop.map(option=>transferPrimary(node,expected,option,cards));
 // A missing merge/transfer model invalidates this whole comparison. Never
 // give a favorable remainder the weight of an exhaustive visible tavern.
 return rows.every(Boolean)?rows:[];
}
function sample(node,expected,index,cards){
 if(!Number.isInteger(index)||index<0||index>=8||!expected?.shop?.length)return null;
 return transferPrimary(node,expected,expected.shop[Math.floor((index+.5)*expected.shop.length/8)],cards);
}
function buildCandidates({action,entity,ctx,brain,durationMs}){
 if(!entity||!definition(brain.card(entity.cardId))||action.kind!==(entity.cardId===SPELL?'play':'heroPower'))return [];
 const cardFor=cid=>brain.card(cid);
 return [...new Set(action.targets||[])].flatMap(target=>{
  const get=node=>inspect(node,id(entity),target,cardFor),initial=get(ctx);if(!initial)return [];
  const bind=node=>{const expected=get(node);return expected&&expected.cost===initial.cost?{...action,cardId:entity.cardId,target,
   fairTradeExpected:expected,reason:'比较当前可见酒馆随从的随机交换结果；实际交换后重新规划'}:null;};
  return [{action:bind(ctx),actionForState:bind,...(entity.cardId===SPELL?{handEntity:id(entity)}:{}),cost:initial.cost,utility:0,terminal:true,durationMs,
   modelBoundary:'random-tavern-exchange-requires-observation',validate:node=>!!get(node),
   chanceOutcomesFor:node=>{const expected=get(node);return expected?outcomes(node,expected,brain.cards):[];}}];
 });
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),expected=ctx&&inspect(ctx,action.entityId,action.target,cardFor);
 return !!expected&&action.kind===(expected.sourceCardId===SPELL?'play':'heroPower')&&equal(expected,action.fairTradeExpected);
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),expected=ctx&&inspect(ctx,action.entityId,action.target,cardFor);
 const tripleState=ctx&&Object.fromEntries(['board','hand','shop'].map(k=>[k,ctx[k].map(e=>({id:id(e),cardId:e.cardId,
  tags:structuredClone(e.tags),...(e.projectionOnly?{projectionOnly:true}:{})}))])),
  mergeContext=ctx&&{...ctx,board:ctx.board.filter(e=>id(e)!==action.target)},
  tripleApi=_reqTripleReward(),
  mixedMergeExpectations=expected?ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION').flatMap(e=>{
   const m=tripleApi.mixedAcquisitionExpected(e,mergeContext,{getCard:cardFor});
   return m?[m]:[];
  }):[],
  mergeExpectations=expected?ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION').flatMap(e=>{
   const m=tripleApi.mixedElementalAcquisition(e,mergeContext,{getCard:cardFor});
   if(m)return [];
   const f=tripleApi.forecastTripleAcquisition(e,mergeContext,{getCard:cardFor});
   return f.status==='modeled'?[f.expected]:[];
  }):[];
 return {context:ctx&&runtime.stamp(ctx),expected,watermark:state.parser?.lineNumber??null,
  sourceInHand:!!ctx?.hand?.some(e=>id(e)===action.entityId),
  tripleState,mergeExpectations,mixedMergeExpectations,
  board:(ctx?.board||[]).map(row),shop:(ctx?.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION').map(row)};
}
function verify(action,before,after){
 const expected=action.fairTradeExpected,a=before?.fairTradeProof,b=after?.fairTradeProof;
 if(!expected||action.kind!==(expected.sourceCardId===SPELL?'play':'heroPower')||action.cardId!==expected.sourceCardId||!equal(a?.expected,expected)
  ||!equal(a.context,expected.context)||!equal(b?.context,expected.context)
  ||!integer(a.watermark)||!integer(b.watermark)||b.watermark<=a.watermark
  ||before.gold!==expected.goldBefore||!Number.isFinite(after.gold)||after.gold<before.gold-expected.cost
  ||expected.sourceCardId===SPELL&&(!a.sourceInHand||b.sourceInHand))return false;
 const moved=b.shop.find(e=>e.entityId===expected.target.entityId&&e.cardId===expected.target.cardId
  &&e.owner===expected.shopOwner),incoming=b.board.find(e=>e.owner===expected.context.playerId
  &&e.position===expected.target.position&&expected.shop.some(old=>old.entityId===e.entityId&&old.cardId===e.cardId));
 if(!moved||b.board.some(e=>e.entityId===expected.target.entityId))return false;
 if(incoming&&!b.shop.some(e=>e.entityId===incoming.entityId))return true;
 const tripleApi=_reqTripleReward();
 for(const e of a.mergeExpectations||[]){
  const receipt=tripleApi.tripleAcquisitionReceipt(e,a.tripleState,b.tripleState);
  if(receipt.status==='confirmed'){
   action.tripleAcquisitionReceipt={...receipt,scope:'observed random exchange and merged acquisition; forecast stats and lifetime not certified'};
   return true;
  }
 }
 for(const m of a.mixedMergeExpectations||[]){
  const receipt=tripleApi.mixedTripleAcquisitionReceipt(m,a.tripleState,b.tripleState);
  if(receipt.status==='confirmed'){
   action.tripleAcquisitionReceipt={...receipt,scope:'observed random exchange and mixed merged acquisition; forecast stats and lifetime not certified'};
   return true;
  }
 }
 return false;
}
module.exports={POWER,SPELL,definition,profile,inspect,sample,outcomes,buildCandidates,validateAction,capture,verify};
