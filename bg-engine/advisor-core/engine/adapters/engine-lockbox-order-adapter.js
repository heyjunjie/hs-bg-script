'use strict';
// Reuse the frozen SDK's actual remove/selection order. This probe returns no
// reward identity and does not run a chosen minion's acquisition callbacks.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const runtimes=new WeakMap();
function lockboxRuntime(source){
 let api;
 try{api=require('../../brain/sdk-end-turn').sdk(source);}catch{return null;}
 if(!api.pinned)return null;
 if(runtimes.has(api))return runtimes.get(api);
 const bound=(()=>{
  try{
   const file=path.join(api.dir,'dist/simulation/lockbox.js');
   if(api.engine.version==='1.1.773'&&crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    !=='4c775ed88b4cfe4aadf770194c8183dc657bec0a6c0bd2e76687193c0c53924e')return null;
   const lockbox=require(file),grant=lockbox.grantOrAccelerateLockbox;
   const box={cardId:'BG36_520t',scriptDataNum1:1},hero={hand:[box,...Array.from({length:9},()=>({cardId:null}))]};
   let calls=0,removed=false;
   grant(hero,[],1,{cardsData:{getRandomMinionWithType(){
    calls++;removed=hero.hand.length===9&&!hero.hand.includes(box);return null;
   }}});
   return calls===1&&removed?{api,lockbox,grant}:null;
  }catch{return null;}
 })();
 runtimes.set(api,bound);
 return bound;
}
function removesBeforeRewardSelection(source){return !!lockboxRuntime(source);}
// Let the pinned implementation advance/remove the actual projected box.
// Stop before selecting a random identity; its one typed arrival is inserted
// by the existing SDK arrival dispatcher at the same callback boundary.
function openProjected(hero,board,advance,gameState,entityId){
 const bound=lockboxRuntime(gameState.allCards);if(!bound)return null;
 const {grant}=bound;
 const box=hero.hand.find(e=>e.entityId===entityId&&e.cardId==='BG36_520t');
 if(!box||hero.hand.filter(e=>e.cardId==='BG36_520t').length!==1
  ||!Number.isSafeInteger(advance)||advance<1||!Number.isSafeInteger(box.scriptDataNum1)
  ||box.scriptDataNum1<1||box.scriptDataNum1>advance)return null;
 const picker=gameState.cardsData.getRandomMinionWithType;let calls=0;
 gameState.cardsData.getRandomMinionWithType=()=>{calls++;return null;};
 try{grant(hero,board,advance,gameState);}finally{gameState.cardsData.getRandomMinionWithType=picker;}
 return calls===1&&!hero.hand.includes(box)?box:null;
}
function advanceProjected(hero,board,advance,gameState,entityId){
 const bound=lockboxRuntime(gameState.allCards);if(!bound)return null;
 const {grant}=bound;
 const box=hero.hand.find(e=>e.entityId===entityId&&e.cardId==='BG36_520t');
 if(!box||hero.hand.filter(e=>e.cardId==='BG36_520t').length!==1
  ||!Number.isSafeInteger(advance)||advance<1||!Number.isSafeInteger(box.scriptDataNum1)
  ||box.scriptDataNum1<=advance)return null;
 const before=box.scriptDataNum1;
 grant(hero,board,advance,gameState);
 return hero.hand.includes(box)&&box.scriptDataNum1===before-advance?box:null;
}
function triggerProjected(hero,board,advance,gameState,{sourceEntityId,triggerIndex}){
 const bound=lockboxRuntime(gameState.allCards);
 if(!bound||!Number.isSafeInteger(advance)||advance<1)return null;
 const {grant}=bound;
 const boxes=hero.hand.filter(e=>e.cardId==='BG36_520t');if(boxes.length>1)return null;
 const box=boxes[0];
 if(box){
  if(box.scriptDataNum1>advance)return advanceProjected(hero,board,advance,gameState,box.entityId)?{kind:'advance',box}:null;
  return openProjected(hero,board,advance,gameState,box.entityId)?{kind:'open',box}:null;
 }
 const old=new Set(hero.hand.map(e=>e.entityId)),full=hero.hand.length>=(gameState.recruitHandMax??10);
 grant(hero,board,advance,gameState);
 const created=hero.hand.filter(e=>!old.has(e.entityId));
 if(full)return created.length?null:{kind:'burn'};
 if(created.length!==1||created[0].cardId!=='BG36_520t'||created[0].scriptDataNum1!==5)return null;
 Object.assign(created[0],{resourceFamily:'chest',resourceSourceId:sourceEntityId,resourceTokenKey:'chest:'+triggerIndex});
 return {kind:'create',box:created[0]};
}
const primaryAdvances=new Map();
// Read the pinned primary's request, then let the existing chest sequence and
// SDK arrival adapter own capacity, opening order and callbacks. No card is made.
function battlecryAdvance(source,amount,context){
 if(!['BG36_520','BG36_520_G','BG37_Giant_230','BG37_Giant_230_G'].includes(source?.cardId)
  ||!Number.isSafeInteger(amount)||amount<1)return null;
 const bound=lockboxRuntime(context);if(!bound)return null;
 const {api,lockbox}=bound,key=api.engine.version+':'+source.cardId+':'+amount;
 if(primaryAdvances.has(key))return primaryAdvances.get(key);
 const impl=api.mappings[source.cardId],requests=[],old=lockbox.grantOrAccelerateLockbox;
 if(typeof impl?.battlecry!=='function')return null;
 lockbox.grantOrAccelerateLockbox=(_hero,_board,advance)=>requests.push(advance);
 try{impl.battlecry({...source,scriptDataNum1:amount},{hero:{},board:[],gameState:{}});}
 finally{lockbox.grantOrAccelerateLockbox=old;}
 const result=requests.length===1&&Number.isSafeInteger(requests[0])&&requests[0]>0?requests[0]:null;
 primaryAdvances.set(key,result);return result;
}
module.exports={removesBeforeRewardSelection,openProjected,advanceProjected,triggerProjected,battlecryAdvance};
