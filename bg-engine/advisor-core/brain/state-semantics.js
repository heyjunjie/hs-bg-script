'use strict';
const {createHash}=require('crypto');
// Preserve the canonical bytes while avoiding a temporary entry array and
// pair for every property of the large observed entity graphs. No subtree
// cache: a later mutation must still change the next semantic hash.
function canonical(x){
 if(Array.isArray(x)){
  const result=new Array(x.length);
  for(let i=0;i<x.length;i++)result[i]=canonical(x[i]);
  return result;
 }
 if(x&&typeof x==='object'){
  const result={};
  for(const k of sortedKeysLikeV8Object(x)){
   const value=canonical(x[k]);
   if(k==='__proto__')Object.defineProperty(result,k,{value,enumerable:true,configurable:true,writable:true});
   else result[k]=value;
  }
  return result;
 }
 return x??null;
}
const copy=x=>structuredClone(x);
const READONLY_OBS_KEYS=new Set(['live','tagSources','tagSnapshot','duelTagSnapshot','zoneTransitions','couponAmountChanges','sourceTags']);
let _gi;
const giMod=()=>_gi??(_gi=require('./global-info-state'));
function cloneSharingLive(v){
 if(v===null||typeof v!=='object')return v;
 if(Array.isArray(v)){
  const n=v.length;
  if(n===0)return [];
  const out=new Array(n);
  for(let i=0;i<n;i++){const el=v[i];out[i]=el===null||typeof el!=='object'?el:cloneSharingLive(el);}
  return out;
 }
 const proto=Object.getPrototypeOf(v);
 if(proto!==Object.prototype&&proto!==null){
  if(v instanceof Set)return new Set([...v].map(cloneSharingLive));
  if(v instanceof Map)return new Map([...v].map(([k,val])=>[cloneSharingLive(k),cloneSharingLive(val)]));
  return structuredClone(v);
 }
 const out={};
 for(const k in v){
  if(proto!==null&&!Object.hasOwn(v,k))continue;
  const val=v[k];
  const cloned=val===null||typeof val!=='object'?val:READONLY_OBS_KEYS.has(k)?val:cloneSharingLive(val);
  if(k==='__proto__')Object.defineProperty(out,k,{value:cloned,enumerable:true,configurable:true,writable:true});
  else out[k]=cloned;
 }
 return out;
}
const defaultReadonlyObsCache=new WeakMap();
const SIMPLE_KEY_RE=/^[A-Za-z0-9_$-]+$/;
const keyColonCache=new Map();
function keyColonToken(k){
 let tok=keyColonCache.get(k);
 if(tok===undefined){
  tok=(SIMPLE_KEY_RE.test(k)?`"${k}"`:JSON.stringify(k))+':';
  if(keyColonCache.size<4096)keyColonCache.set(k,tok);
 }
 return tok;
}
const ARRAY_INDEX_RE=/^(?:0|[1-9]\d{0,9})$/;
function sortedKeysLikeV8Object(obj){
 const keys=Object.keys(obj);
 if(keys.length<=1)return keys;
 let hasDigit=false;
 for(let i=0;i<keys.length;i++){const c=keys[i].charCodeAt(0);if(c>=48&&c<=57){hasDigit=true;break;}}
 if(!hasDigit)return keys.sort();
 return keys.sort((a,b)=>{
  const ai=ARRAY_INDEX_RE.test(a)?Number(a):-1,bi=ARRAY_INDEX_RE.test(b)?Number(b):-1;
  const aIdx=ai>=0&&ai<4294967295,bIdx=bi>=0&&bi<4294967295;
  if(aIdx&&bIdx)return ai-bi;
  if(aIdx)return -1;
  if(bIdx)return 1;
  return a<b?-1:a>b?1:0;
 });
}
function writeCanonical(x,out,cache){
 if(x===undefined||x===null){out.push('null');return;}
 const t=typeof x;
 if(t==='number'){out.push(Number.isFinite(x)?String(x):'null');return;}
 if(t==='boolean'){out.push(x?'true':'false');return;}
 if(t==='string'){out.push(SIMPLE_KEY_RE.test(x)?`"${x}"`:JSON.stringify(x));return;}
 if(Array.isArray(x)){
  out.push('[');
  for(let i=0;i<x.length;i++){
   if(i>0)out.push(',');
   const el=x[i],et=typeof el;
   if(et==='function'||et==='symbol')out.push('null');
   else writeCanonical(el,out,cache);
  }
  out.push(']');
  return;
 }
 if(t==='object'){
  out.push('{');
  let first=true;
  for(const k of sortedKeysLikeV8Object(x)){
   const child=x[k],ct=typeof child;
   if(ct==='function'||ct==='symbol')continue;
   if(!first)out.push(',');
   first=false;
   out.push(keyColonToken(k));
   if(cache&&READONLY_OBS_KEYS.has(k)&&child&&ct==='object'){
    let raw=cache.get(child);
    if(raw===undefined){
     const sub=[];
     writeCanonical(child,sub,null);
     raw=sub.join('');
     cache.set(child,raw);
    }
    out.push(raw);
   }else writeCanonical(child,out,cache);
  }
  out.push('}');
  return;
 }
 out.push('null');
}
function streamCanonical(x,hash,pending,cache,objCache=null){
 if(x===undefined||x===null){pending.push('null');return;}
 const t=typeof x;
 if(t==='number'){pending.push(Number.isFinite(x)?String(x):'null');return;}
 if(t==='boolean'){pending.push(x?'true':'false');return;}
 if(t==='string'){pending.push(SIMPLE_KEY_RE.test(x)?`"${x}"`:JSON.stringify(x));return;}
 if(Array.isArray(x)){
  pending.push('[');
  for(let i=0;i<x.length;i++){
   if(i>0)pending.push(',');
   const el=x[i],et=typeof el;
   if(et==='function'||et==='symbol')pending.push('null');
   else streamCanonical(el,hash,pending,cache,objCache);
  }
  pending.push(']');
  return;
 }
 if(t==='object'){
  pending.push('{');
  let first=true;
  for(const k of sortedKeysLikeV8Object(x)){
   const child=x[k],ct=typeof child;
   if(ct==='function'||ct==='symbol')continue;
   if(!first)pending.push(',');
   first=false;
   pending.push(keyColonToken(k));
   const bufCache=cache&&READONLY_OBS_KEYS.has(k)?cache:k!=='board'?objCache:null;
   if(bufCache&&child&&ct==='object'){
    let rawBuf=bufCache.get(child);
    if(rawBuf===undefined){
     const sub=[];
     writeCanonical(child,sub,null);
     rawBuf=Buffer.from(sub.join(''),'utf8');
     bufCache.set(child,rawBuf);
    }
    if(pending.length){hash.update(pending.join(''));pending.length=0;}
    hash.update(rawBuf);
   }else streamCanonical(child,hash,pending,cache,objCache);
  }
  pending.push('}');
  return;
 }
 pending.push('null');
}
function makeSearchState(snapshot={}, {copyValues=true,shareLiveObservations=false}={}){
 const project=!copyValues?x=>x:shareLiveObservations?cloneSharingLive:copy;
 // Native stat projections write projected tags/resources, never the original
 // live observation. Keep that evidence read-only while isolating all writers.
 const projectEntities=project;
 const missingFields=[...(snapshot.missingFields||[])];
 const number=k=>{if(Number.isFinite(snapshot[k]))return snapshot[k];missingFields.push(k);return null;};
 const result={gameId:snapshot.gameId??null,phase:snapshot.phase??null,gold:number('gold'),turn:number('turn'),tier:number('tier'),boardMax:number('boardMax'),handMax:number('handMax'),rulesVersion:snapshot.rulesVersion??snapshot.effectsVersion??null,
 mode:snapshot.mode??null,maxTavernTier:snapshot.maxTavernTier??snapshot.game?.maxTavernTier??null,availableRaces:project(snapshot.availableRaces??null),poolObservationId:snapshot.poolObservationId??snapshot.observedPool?.id??null,
 bloodGemStats:project(snapshot.bloodGemStats??null),undeadPlayerBonus:project(snapshot.undeadPlayerBonus??null),shopRaceBuffs:project(snapshot.shopRaceBuffs??null),typeModifiers:project(snapshot.typeModifiers??null),playerId:snapshot.playerId??null,botPlayerId:snapshot.botPlayerId??null,
 freeRefreshCount:snapshot.freeRefreshCount??null,goldCap:snapshot.goldCap??null,health:snapshot.health??null,rawHealth:snapshot.rawHealth??null,heroMaxHealth:snapshot.heroMaxHealth??null,armor:snapshot.armor??null,
 observedRecruitBaseGold:snapshot.observedRecruitBaseGold??null,projectedRecruitBaseGold:snapshot.projectedRecruitBaseGold??null,
 refreshEntity:project(snapshot.refreshEntity??null),upgradeEntity:project(snapshot.upgradeEntity??null),refreshPriceInventory:project(snapshot.refreshPriceInventory??null),purchaseResources:project(snapshot.purchaseResources??null),
 demonBaitInventory:project(snapshot.demonBaitInventory??null),scheduledGold:project(snapshot.scheduledGold??null),
 combatSecrets:project(snapshot.combatSecrets||[]),combatSecretsUnknown:project(snapshot.combatSecretsUnknown||[]),
 ...(snapshot.protectedHandSpawns?.length?{protectedHandSpawns:project(snapshot.protectedHandSpawns)}:{}),
 playDeathObligations:project(snapshot.playDeathObligations||[]),
 ...(snapshot.scheduledStartGrowth?.length?{scheduledStartGrowth:project(snapshot.scheduledStartGrowth)}:{}),
 ...(snapshot.openingSpellReturns?.length?{openingSpellReturns:project(snapshot.openingSpellReturns)}:{}),
 board:projectEntities(snapshot.board||[]),hand:projectEntities(snapshot.hand||[]),shop:projectEntities(snapshot.shop||[]),deity:project(snapshot.deity??null),lastTavernSpell:project(snapshot.lastTavernSpell??null),heroPowers:projectEntities(snapshot.heroPowers||[]),trinkets:projectEntities(snapshot.trinkets||[]),questEntities:project(snapshot.questEntities||[]),questRewardEntities:project(snapshot.questRewardEntities||[]),globalInfo:project(giMod().select(snapshot)),globalInfoKnown:snapshot.globalInfoKnown??null,globalInfoKnownFields:giMod().fields(snapshot),flags:project(snapshot.flags||{}),obligations:project(snapshot.obligations||[]),pendingChoice:project(snapshot.pendingChoice??null),used:[...(snapshot.used||[])].sort(),missingFields};
 const clientBuild=snapshot.clientBuild??snapshot.game?.clientBuild;
 if(Number.isInteger(clientBuild))result.clientBuild=clientBuild;
 const shopObservedTribes=snapshot.shopObservedTribes??snapshot.game?.availableRaces;
 if(shopObservedTribes?.length)result.shopObservedTribes=project(shopObservedTribes);
 if(snapshot.tavernSpellDiscounts)result.tavernSpellDiscounts=project(snapshot.tavernSpellDiscounts);
 if(snapshot.ballerSaleCounter)result.ballerSaleCounter=project(snapshot.ballerSaleCounter);
 if(snapshot.freePurchaseAura)result.freePurchaseAura=project(snapshot.freePurchaseAura);
 if(snapshot.nextPurchaseGolden)result.nextPurchaseGolden=project(snapshot.nextPurchaseGolden);
 if(snapshot.turnBattlecryPrizes?.length)result.turnBattlecryPrizes=project(snapshot.turnBattlecryPrizes);
 if(Number.isSafeInteger(snapshot.requiredBoardSize))result.requiredBoardSize=snapshot.requiredBoardSize;
 result.heroCardId=snapshot.heroCardId??null;
 result.wanderingSpellGroups=project(snapshot.wanderingSpellGroups||[]);
 if(result.rulesVersion==null)missingFields.push('rulesVersion');if(result.globalInfo==null||result.globalInfoKnown===false)missingFields.push('globalInfo');result.missingFields=[...new Set(missingFields)].sort();return result;
}
// Hashing only reads the canonical projection. It does not need an isolated
// deep copy; transition writers and the default public projection still do.
function hashSearchState(state,{sharedLiveCache=null,objectCache=null}={}){
 const projected=makeSearchState(state,{copyValues:false});
 const hash=createHash('sha256'),pending=[];
 streamCanonical(projected,hash,pending,sharedLiveCache??defaultReadonlyObsCache,objectCache);
 if(pending.length)hash.update(pending.join(''));
 return hash.digest('hex');
}
function stateReadiness({optionsRevision,entitiesRevision,settled,parser}={}){
 if(parser){
  const proof=typeof parser.physicalReadiness==='function'?parser.physicalReadiness():null;
  // A known contradiction cannot fall back to raw rows. Old/partial captures
  // without a mutation proof retain the exact watermark requirement.
  const caughtUp=proof?proof.ready:parser.ptlPowerLines>=parser.options?.gsMark;
  const ready=parser.usePowerTaskList===true&&Number.isFinite(parser.options?.gsMark)
   &&Number.isFinite(parser.ptlPowerLines)&&caughtUp&&parser.options.sent!==true&&settled===true;
  return {ready,reasonCodes:ready?[]:['STATE_UNSTABLE'],...(proof?{powerProof:proof}:{})};
 }
 const ready=Number.isInteger(optionsRevision)&&optionsRevision===entitiesRevision&&settled===true;
 return {ready,reasonCodes:ready?[]:['STATE_UNSTABLE']};
}
module.exports={makeSearchState,hashSearchState,stateReadiness,cloneSharingLive};
