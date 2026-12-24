'use strict';

// Thin consumer of HearthMirror's parsed gallery DTO. HDT owns memory access
// and gallery decoding; the existing frozen catalog and PoolView own our facts.
const {CardType,Race}=require('@firestone-hs/reference-data');
const {buildPoolView,normalizeRace}=require('./pool-view');
const indexes=new WeakMap();
const fs=require('node:fs'),path=require('node:path');
const {fingerprint}=require('../shared/canonical');
const memory=require('./memory-board');
const runtimeEnv=require('../config/runtime-env');
const LIBRARY_VERSION='32.4.2.0';
const positive=n=>Number.isSafeInteger(n)&&n>0;
function catalogIndex(catalog){
 if(!indexes.has(catalog)){
  const byDbf=new Map();
  for(const r of Object.values(catalog.records)){
   const dbf=r.identity.dbfId;if(!positive(dbf))continue;
   byDbf.set(dbf,[...(byDbf.get(dbf)||[]),r]);
  }
  indexes.set(catalog,byDbf);
 }
 return indexes.get(catalog);
}
function races(values){
 if(!Array.isArray(values))return null;
 const names=values.map(v=>Number.isInteger(v)?Race[v]:null);
 return names.some(v=>!v)?null:[...new Set(names.filter(v=>v!=='INVALID').map(normalizeRace))].sort();
}
function inspectHdtPool(sample,{clientBuild,catalog,ruleset,tier=7,mode='solo'}={}){
 const season=require('./season-card-data').seasonCardData(clientBuild);
 catalog??=season?.catalog??require('./card-catalog.json');
 ruleset??=season?.ruleset;
 const base={schema:'hdt-pool-inspection/v1',source:sample?.source??null,
  libraryVersion:sample?.libraryVersion??null,capturedAt:sample?.capturedAt??null,
  catalogHash:catalog.sha256,sameGameBound:false,remainingCopiesKnown:false,
  scope:'parsed gallery observation; independent same-game binding still required',
  cards:[],excluded:[],serverMinionData:[]};
 if(sample?.schema!=='hdt-pool-sample/v1'||sample.source!=='HearthMirror.GetBattlegroundsMinionPool'
  ||sample.status!=='captured-unbound'||!Array.isArray(sample.pool?.Cards)||!sample.pool.Cards.length)
  return {...base,status:'unavailable',reasons:['hdt-gallery-not-captured']};
 const index=catalogIndex(catalog),reasons=[],active=races(sample.pool.ActiveMinionTypes),seen=new Set();
 if(!active)reasons.push('active-minion-types-unresolved');
 for(const row of sample.pool.Cards){
  const type=CardType[row.CardType],records=index.get(row.DbfId)||[],record=records.length===1?records[0]:null;
  const issues=[],tribes=races(row.MinionTypes);
  if(!positive(row.DbfId)||seen.has(row.DbfId))issues.push('invalid-or-duplicate-dbf-id');seen.add(row.DbfId);
  if(!record)issues.push(records.length?'ambiguous-frozen-card':'card-absent-from-frozen-catalog');
  if(!Number.isInteger(row.Tier)||row.Tier<1||row.Tier>7)issues.push('gallery-tier-unresolved');
  if(!['MINION','BATTLEGROUND_SPELL'].includes(type))issues.push('gallery-card-type-unresolved');
  if(typeof row.Banned!=='boolean')issues.push('gallery-ban-unresolved');
  if(!tribes)issues.push('gallery-minion-types-unresolved');
  if(record?.printed.type!==type)issues.push('frozen-card-type-conflict');
  const entry={dbfId:row.DbfId,cardId:record?.identity.cardId??null,tier:row.Tier,
   type:type??null,races:tribes,banned:row.Banned??null,issues};
  (row.Banned===true?base.excluded:base.cards).push(entry);
  if(issues.length)reasons.push('gallery-entry-unresolved');
 }
 if(sample.pool.ServerMinionData==null)reasons.push('server-minion-data-unobserved');
 else if(!Array.isArray(sample.pool.ServerMinionData))reasons.push('server-minion-data-unresolved');
 else for(const row of sample.pool.ServerMinionData){
  const record=index.get(row.DbfId),issues=[];
  if(!positive(row.DbfId)||record?.length!==1)issues.push('server-card-unresolved');
  // Keep observed zero parameters. These describe a variant, not remaining
  // copies or permission to mutate the frozen card definition.
  if(![row.ScriptDataNum1,row.ScriptDataNum2].every(Number.isSafeInteger)
   ||!Number.isInteger(row.TechLevel)||row.TechLevel<1||row.TechLevel>7)issues.push('server-parameters-unresolved');
  base.serverMinionData.push({dbfId:row.DbfId,cardId:record?.length===1?record[0].identity.cardId:null,
   scriptDataNum1:row.ScriptDataNum1??null,scriptDataNum2:row.ScriptDataNum2??null,techLevel:row.TechLevel??null,issues});
  if(issues.length)reasons.push('server-minion-data-unresolved');
 }
 const comparisons={};
 for(const [source,type]of [['shop-minion','MINION'],['shop-spell','BATTLEGROUND_SPELL']]){
  const pool=buildPoolView({catalog,ruleset,lobbyTribes:active,tier,mode,source}),
   rows=base.cards.filter(c=>c.type===type&&Number.isInteger(c.tier)&&c.tier<=tier),
   observed=new Set(rows.filter(c=>c.cardId).map(c=>c.cardId)),frozen=new Set(pool.cards.map(c=>c.cardId));
  comparisons[source]={poolViewId:pool.id,poolStatus:pool.status,
   onlyObserved:[...observed].filter(id=>!frozen.has(id)).sort(),
   onlyFrozen:[...frozen].filter(id=>!observed.has(id)).sort()};
 }
 return {...base,status:reasons.length?'partial-unbound':'decoded-unbound',
  reasons:[...new Set(reasons)],activeMinionTypes:active,comparisons};
}
function bindHdtPool(sample,frame,options={}){
 const decoded=inspectHdtPool(sample,options),fail=reason=>({...decoded,bindingReason:reason});
 // Membership and optional server parameters have separate acceptance. A
 // missing variant parameter must not disable otherwise complete pool facts.
 if(!['decoded-unbound','partial-unbound'].includes(decoded.status)||!decoded.activeMinionTypes
  ||[...decoded.cards,...decoded.excluded].some(c=>c.issues.length))return fail('gallery-incomplete');
 if(sample.libraryVersion!==LIBRARY_VERSION)return fail('library-version-unpinned');
 if(frame?.binding?.complete!==true)return fail('no-current-memory-binding');
 const start=Date.parse(sample.readStartedAt),end=Date.parse(sample.capturedAt),now=Date.now();
 if(![start,end].every(Number.isFinite)||start<frame.proofObservedAt||end<start
  ||end-start>memory.TTL_MS||now-end>memory.TTL_MS||end-now>memory.FUTURE_TOLERANCE_MS
  ||Math.abs(end-frame.binding.readCompletedAt)>memory.TTL_MS)return fail('gallery-read-window-unproven');
 const uuid=v=>typeof v==='string'?v.trim().toLowerCase():'';
 if(sample.processId!==frame.source.processId||sample.processCreatedFileTime!==frame.source.processCreatedFileTime
  ||!uuid(sample.clientGameUuidBefore)||uuid(sample.clientGameUuidBefore)!==uuid(sample.clientGameUuidAfter)
  ||uuid(sample.clientGameUuidAfter)!==uuid(frame.source.clientGameUuid))return fail('gallery-source-game-mismatch');
 const content={...decoded,status:'bound',sameGameBound:true,
  membershipStatus:'complete',serverParametersStatus:decoded.reasons.some(r=>r.startsWith('server-'))?'unknown':'observed',
  scope:'same-client-game gallery membership; no remaining-copy or sampling evidence',
  binding:{...frame.binding},processId:sample.processId,clientGameUuid:sample.clientGameUuidAfter};
 return {...content,id:fingerprint(content)};
}
function configureHdtPoolFile({userData,override=runtimeEnv.hdtPoolPath()}={}){
 const file=override||path.join(userData,'hdt-pool.json');
 if(!path.isAbsolute(file))throw new Error('hdt-pool-path-must-be-absolute');
 return runtimeEnv.setHdtPoolPath(path.resolve(file));
}
// Read once per Brain context. No independent poller, identity cache, updater,
// or card-definition mutation; workers inherit the explicit userData path.
function observationForState(state){
 const poolFile=runtimeEnv.hdtPoolPath();
 if(!poolFile||!state?.isBattlegrounds)return null;
 const frame=memory.boundFrame(state.memoryContext?.());if(!frame)return null;
 try{
  const sample=JSON.parse(fs.readFileSync(poolFile,'utf8').replace(/^\uFEFF/,''));
  const gameType=state.parser?.gameType||'',mode=/BATTLEGROUNDS/.test(gameType)?(/DUO/.test(gameType)?'duos':'solo'):null,
   observed=bindHdtPool(sample,frame,{mode,clientBuild:state.parser?.clientBuild});
  return observed.sameGameBound?{...observed,mode}:null;
 }catch{return null;}
}
module.exports={inspectHdtPool,bindHdtPool,configureHdtPoolFile,observationForState,LIBRARY_VERSION};
