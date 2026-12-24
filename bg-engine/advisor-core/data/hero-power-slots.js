'use strict';
const {currentCounter}=require('./current-counter');
function indexOf(entity){
 const present=['ADDITIONAL_HERO_POWER_INDEX','3919'].some(k=>Object.hasOwn(entity?.tags||{},k));
 const value=present?currentCounter(entity,'ADDITIONAL_HERO_POWER_INDEX'):undefined;
 return {status:present?(value===undefined?'unknown':'observed'):'unindexed',index:value??null};
}
function roster(state){
 const owner=state.humanPlayer?.()?.playerId;
 return [...state.entities.values()].filter(e=>e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='HERO_POWER'
  &&e.cardId!=='BG36_Button_DarkGift'&&!/(?:Reroll_Button|LockAll_Button|TechUp\d*_Button)/.test(e.cardId))
  .map(raw=>state.currentEntity?.(raw)??raw).map(e=>({entityId:e.id,cardId:e.cardId,...indexOf(e)})).sort((a,b)=>a.entityId-b.entityId);
}
function resolve(state,entityId){
 const powers=roster(state),source=powers.find(e=>e.entityId===entityId),unknown=reason=>({status:'unknown',reason,roster:powers});
 if(!source)return unknown('current-owned-hero-power-missing');
 if(source.status==='unknown')return unknown('hero-power-slot-index-unobserved');
 const unindexed=powers.filter(e=>e.status==='unindexed'),explicitPrimary=powers.some(e=>e.index===0);
 const index=source.status==='observed'?source.index:unindexed.length===1&&!explicitPrimary&&!powers.some(e=>e.status==='unknown')?0:null;
 if(index===null)return unknown('multiple-unindexed-hero-powers');
 if(powers.some(e=>e.entityId!==entityId&&e.index===index))return unknown('duplicate-hero-power-slot-index');
 return {status:'bound',entityId,cardId:source.cardId,index,count:powers.length,roster:powers,
  calibrationKey:powers.length===1&&index===0?'heroPower':`heroPower${powers.length}Slot${index}`};
}
function calibrationPoints(state){
 if(!state?.entities)return [];
 return roster(state).flatMap(e=>{
  const r=resolve(state,e.entityId);return r.status==='bound'&&r.calibrationKey!=='heroPower'
   ?[{key:r.calibrationKey,label:`${r.count}技能布局：英雄技能槽位${r.index}（可选）`,optional:true}]:[];
 });
}
module.exports={indexOf,roster,resolve,calibrationPoints};
