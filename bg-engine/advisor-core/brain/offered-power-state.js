'use strict';
const current=require('../data/current-visible-state'),slots=require('../data/current-script-slots');
const integer=n=>Number.isSafeInteger(n)&&n>=0;

// A choice reference proves membership, not ownership or a legal POWER input.
// Read the actual offered entity without moving it into PLAY or borrowing a
// different entity's countdown simply because its cardId is the same.
function inspectTyped(choice,ctx,pending,cardType='HERO_POWER'){
 const id=choice?.id??choice?.entityId,t=choice?.tags||{},snapshot=choice?.tagSnapshot;
 const result={status:'unobserved',role:'offered-power-conditional-start',entityId:id??null,cardId:choice?.cardId??null,
  cost:{present:Object.hasOwn(t,'COST'),value:null,basis:'offer-unbound'},
  slots:Array.from({length:6},(_,i)=>({present:Object.hasOwn(t,'TAG_SCRIPT_DATA_NUM_'+(i+1)),value:null,basis:'offer-unbound'})),
  unknown:[],conditions:['observe-selected-power-and-fresh-legal-options-before-use']};
 const fail=reason=>({...result,reason,unknown:[reason]});
 if(!integer(id)||id===0||!choice?.cardId||!pending||!integer(pending.id)||pending.type!=='GENERAL'
  ||pending.choicesComplete!==true||pending.gameId!==ctx.gameId||typeof ctx.gameId!=='string'||!ctx.gameId
  ||pending.turn!==ctx.turn||pending.playerId!==ctx.playerId||!integer(ctx.playerId)||ctx.playerId===0
  ||['clientSent','authoritativeResult','offerConflict','clientConflict','resultConflict'].some(k=>!!pending[k]))
  return fail('current-local-power-offer-unbound');
 const positions=(pending.entityIds||[]).flatMap((value,index)=>value===id?[index]:[]),index=positions[0],ref=pending.entityRefs?.[index];
 if(positions.length!==1||ref?.id!==id||ref.cardId!==choice.cardId||pending.cardIds?.[index]!==choice.cardId)
  return fail('offered-power-entity-reference-mismatch');
 if(t.CARDTYPE!==cardType||ref.zone!=null&&ref.zone!==t.ZONE
  ||!snapshot?.complete||snapshot.cardId!==choice.cardId||Object.hasOwn(snapshot,'hiddenAt')
  ||!['full','full-update','reveal-or-change'].includes(snapshot.kind))
  return fail('offered-power-definition-not-current');
 const read=key=>{
  const present=Object.hasOwn(t,key);if(!present)return {present:false,value:null,basis:'unobserved'};
  const s=choice.tagSources?.[key];
  if(!s||s.cardId!==choice.cardId||!integer(s.line)||s.line===0||!['GameState','PowerTaskList'].includes(s.channel)
   ||!current.currentTag(choice,key)||integer(ctx.observationWatermark)&&s.line>ctx.observationWatermark)
   return {present:true,value:null,basis:'stale-or-unattributed-offer-tag'};
  return integer(t[key])?{present:true,value:t[key],basis:'observed-current-offer-tag'}
   :{present:true,value:null,basis:'invalid-offer-tag'};
 };
 result.status='bound';result.reason='current-local-power-offer';
 result.choiceId=pending.id;result.context={gameId:ctx.gameId,turn:ctx.turn,playerId:ctx.playerId};
 result.cost=read('COST');
 result.slots=result.slots.map((_,index)=>{
  const value=read('TAG_SCRIPT_DATA_NUM_'+(index+1));
  if(value.value!=null&&(slots.read(choice,index+1).value!==value.value
   ||Object.hasOwn(choice,'scriptDataNum'+(index+1))&&choice['scriptDataNum'+(index+1)]!==value.value))
   return {...value,value:null,basis:'conflicting-offer-slot'};
  return value;
 });
 for(const [key,field]of [['cost',result.cost],...result.slots.map((s,i)=>['slot'+(i+1),s])])
  if(field.present&&field.value==null)result.unknown.push(key+':'+field.basis);
 return result;
}
function inspect(choice,ctx,pending){return inspectTyped(choice,ctx,pending);}
function trinketCost(choice,ctx,card){
 const offer=inspectTyped(choice,ctx,ctx.pendingChoice,'BATTLEGROUND_TRINKET');
 if(offer.status!=='bound'||card?.id!==choice.cardId||card.type!=='Battleground_trinket'
  ||card.set!=='Battlegrounds')return null;
 if(offer.cost.present)return offer.cost;
 if(ctx.pendingChoice.source==='BG30_MagicItem_703t'&&require('../data/mystery-cube-offer').cubeFreeOffer(choice,ctx.pendingChoice))
  return {present:false,value:0,basis:'current-source-bound-mystery-cube-replacement'};
 const snapshot=choice.tagSnapshot;
 // The current complete offer omits the default zero. Never substitute a
 // printed nonzero price: current discounts (including this game's 4 -> 2)
 // belong to the observed quote, not the library's original COST.
 if(card.cost!==0||snapshot.channel!=='PowerTaskList'||!integer(snapshot.line)||snapshot.line===0
  ||!integer(ctx.observationWatermark)||snapshot.line>ctx.observationWatermark)return null;
 return {present:false,value:0,basis:'complete-current-zero-cost-trinket-offer'};
}
module.exports={inspect,trinketCost};
