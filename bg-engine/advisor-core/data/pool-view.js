'use strict';
const _reqCardCatalogJson = () => require('./card-catalog.json');
const {fingerprint,deepFreeze}=require('../shared/canonical');
const {normalizeRace}=require('./race-alias');
const {fixedSoloAbsentTribes}=require('./pool-rotation');
const {seasonCardData}=require('./season-card-data');
const cache=new Map();let defaultCatalog;
let soloMinionExclusions;
const onlyRotatedTribes=(races,absent)=>Array.isArray(races)&&races.length>0&&races.every(race=>absent.includes(normalizeRace(race)));
function bindSoloTypedMinionPool(data){
 const draw=data.getRandomMinionForTribe;
 const season=seasonCardData(data.currentClientBuild);
 const typedData=Object.create(data);
 if(season){
  const records=season.catalog.records;
  typedData.pool=data.pool.filter(card=>{
   const record=records[card.id], normal=records[record?.identity.normalId]??record;
   return normal?.availability.channels.minion===true
    &&record.availability.channels.duosExclusive!==true&&record.availability.channels.buddy!==true;
  });
  data.getRandomMinionForTribe=(...args)=>draw.apply(typedData,args);
  return;
 }
 const ruleset=require('./current-patch-rules').currentRuleset();
 const absent=fixedSoloAbsentTribes(ruleset.id,'solo');
 soloMinionExclusions??=new Set([
  ...Object.values(_reqCardCatalogJson().records).filter(row=>row.availability.channels.duosExclusive===true
   ||(row.printed.type==='MINION'&&onlyRotatedTribes(row.printed.races,absent)))
   .flatMap(row=>[row.identity.cardId,row.identity.goldenId].filter(Boolean)),
  ...(ruleset.poolExclusions||[]).map(row=>typeof row==='string'?row:row.cardId),
 ]);
 typedData.pool=data.pool.filter(card=>!soloMinionExclusions.has(card.id));
 data.getRandomMinionForTribe=(...args)=>draw.apply(typedData,args);
}
function buildPoolView({clientBuild,rulesetId,mode='solo',lobbyTribes=null,tier=6,source='shop-minion',catalog=null,ruleset=null,remainingCopies=null,observedPool=null}={}){
 const cacheable=catalog==null&&ruleset==null&&remainingCopies==null;
 const season=mode==='solo'&&catalog==null&&ruleset==null?seasonCardData(clientBuild):null;
 catalog??=season?.catalog??(defaultCatalog??=deepFreeze(_reqCardCatalogJson()));
 ruleset??=season?.ruleset??require('./current-patch-rules').currentRuleset();rulesetId??=ruleset.id;
 const cards=[],excluded=[],reasons=[];
 const observed=observedPool?.status==='bound'&&observedPool.sameGameBound===true
  &&observedPool.binding?.complete===true&&observedPool.catalogHash===catalog.sha256
  &&Date.now()-Date.parse(observedPool.capturedAt)<=3000&&Date.parse(observedPool.capturedAt)-Date.now()<=1000
  &&['shop-minion','shop-spell'].includes(source)?observedPool:null;
 const active=lobbyTribes?.length?lobbyTribes:observed?.activeMinionTypes;
 const absent=source==='shop-minion'?fixedSoloAbsentTribes(rulesetId,mode):[];
 const tribes=active?.length?[...new Set(active.map(normalizeRace).filter(race=>!absent.includes(race)))].sort():null;
 const byId=observed?new Map(observed.cards.map(c=>[c.cardId,c])):null;
 const cacheKey=cacheable?JSON.stringify([rulesetId,ruleset.sha256,mode,tribes,tier,source,observed?.id??null]):null;if(cacheKey&&cache.has(cacheKey))return cache.get(cacheKey);
 if(rulesetId!==ruleset.id||catalog.rulesetId!==ruleset.id||catalog.sha256!==ruleset.catalogHash)reasons.push('ruleset-or-catalog-unresolved');
 if(!['solo','duos'].includes(mode))reasons.push('mode-unresolved');if(!Number.isInteger(tier)||tier<1||tier>7)reasons.push('tier-unresolved');
 const acquisition=ruleset.channels?.[source]||(['shop-minion','shop-spell'].includes(source)?{type:source==='shop-minion'?'MINION':'BATTLEGROUND_SPELL',flag:source==='shop-minion'?'minion':'spell',tier:'at-most'}:null);
 if(!acquisition)reasons.push('acquisition-rule-unresolved');
 if(!reasons.length)for(const r of Object.values(catalog.records)){
  const id=r.identity.cardId,why=[],row=byId?.get(id),cardTier=observed?row?.tier:r.printed.tier;let races=observed?row?.races:r.printed.races;
  if(!Array.isArray(races)&&r.printed.rawTags&&!Object.hasOwn(r.printed.rawTags,'CARDRACE'))races=[];
  if(r.status==='conflict')why.push('card-facts-conflict');
  if(r.identity.form.startsWith('golden')||/_G$|^TB_BaconUps_/.test(id))why.push('golden-form');
  if(observed?!row:r.availability.channels[acquisition.flag]!==true)why.push(observed?'absent-from-observed-gallery':'no-positive-acquisition-evidence');
  if(r.printed.type!==acquisition.type)why.push('different-card-type');
  if(r.availability.channels.buddy===true)why.push('buddy-only');
  if(mode==='solo'&&r.availability.channels.duosExclusive===true)why.push('duos-exclusive');
  if((ruleset.poolExclusions||[]).some(x=>(typeof x==='string'?x:x.cardId)===id))why.push('ruleset-excluded');
  if(!Number.isInteger(cardTier)||cardTier<1||cardTier>tier)why.push('outside-tier');
  if(!Array.isArray(races)){why.push('race-unresolved');}
  else if(onlyRotatedTribes(races,absent))why.push('season-tribe-rotated');
  else if(tribes&&races.length&&!races.includes('ALL')&&!races.map(normalizeRace).some(t=>tribes.includes(t)))why.push('tribe-not-in-lobby');
  if(why.length)excluded.push({cardId:id,reasons:why});else cards.push({cardId:id,canonicalId:r.identity.canonicalId,tier:cardTier,races:races.map(normalizeRace),sourceReferences:observed?['HearthMirror.GetBattlegroundsMinionPool']:r.provenance?.['availability.channels.'+acquisition.flag]||[]});
 }
 cards.sort((a,b)=>a.cardId.localeCompare(b.cardId));
 if(tribes==null&&!reasons.length)reasons.push('lobby-tribes-unconfirmed');
 const content={rulesetId,rulesetHash:ruleset.sha256||fingerprint(ruleset),catalogHash:catalog.sha256,mode,source,tier,lobbyTribes:tribes,cards,remainingCopies};
 if(observed)content.observedPool={id:observed.id,capturedAt:observed.capturedAt,source:observed.source,binding:observed.binding,remainingCopiesKnown:false};
 const view=deepFreeze({...content,id:fingerprint(content),status:reasons.length?reasons.every(r=>r==='lobby-tribes-unconfirmed')?'partial':'unknown':'complete',reasons,excluded,uniqueCards:cards.length,copies:ruleset.copies,sampling:ruleset.sampling,ruleStatus:ruleset.status,availabilityStatus:ruleset.availabilityStatus});
 if(cacheKey){if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(cacheKey,view);}return view;
}
function recruitPoolContext(ctx) {
 const { game, observedPool } = ctx;
 return {
  clientBuild:ctx.clientBuild??game?.clientBuild,
  mode:ctx.mode??game?.mode??(observedPool?.sameGameBound===true?observedPool.mode:null),
  lobbyTribes:ctx.availableRaces?.length?ctx.availableRaces:game?.availableRaces,
  observedPool,
 };
}
function drawProbability(pool,{cardIds=[],draws=1}={}){
 const unavailable=reason=>({status:'unknown',probability:null,denominator:null,poolViewId:pool.id,reasons:[reason]});
 if(pool.status!=='complete')return unavailable('pool-view-incomplete');
 if(pool.copies?.status!=='verified'||pool.sampling?.status!=='verified'||pool.sampling.kind!=='uniform-remaining-copies')return unavailable('copies-or-sampling-unverified');
 if(pool.remainingCopies?.complete!==true)return unavailable('remaining-copies-incomplete');
 if(!Number.isSafeInteger(draws)||draws<1)return unavailable('draw-count-invalid');
 const selected=new Set(cardIds);let denominator=0,numerator=0;
 for(const c of pool.cards){const n=pool.remainingCopies.values?.[c.cardId];if(!Number.isSafeInteger(n)||n<0)return unavailable('remaining-copy-value-unknown');denominator+=n;if(selected.has(c.cardId))numerator+=n;}
 if(denominator===0||draws>denominator)return unavailable('sampling-size-exceeds-known-pool');
 let miss=1;for(let i=0;i<draws;i++)miss*=Math.max(0,denominator-numerator-i)/(denominator-i);
 return {status:'exact-conditional',probability:1-miss,numerator,denominator,draws,poolViewId:pool.id,condition:'uniform sample without replacement from the explicitly supplied remaining copies'};
}
const tavernCandidatesCache=new Map();
const minionStatSpellTypes=new Map();
const minionStatOperations=new Set(['add-stats','add-stat','add-stats-from-entity','multiply-stat','persistent-shop-stats',
 'persistent-shop-race-stats','consume-shop-minions','play-blood-gems','transfer-stats']);
const nonStatOperations=new Set(['gain-gold','schedule-gold','increase-gold-cap','gain-free-refreshes','set-armor',
 'generate-card','discover-card','copy-generated-card','refresh-shop','move-entity','pass-entity','grant-keyword']);
function tavernSpellMinionStatType(cardId,clientBuild){
 const key=JSON.stringify([clientBuild,cardId]);
 if(minionStatSpellTypes.has(key))return minionStatSpellTypes.get(key);
 const ir=require('./effect-semantics').compileEffect(cardId,{clientBuild});
 const gains=ir.effects.some(e=>minionStatOperations.has(e.operation)
  &&(e.targets??ir.targets)?.zone!=='RESERVED_DEITY'&&(e.targets??ir.targets)?.owner!=='enemy');
 const type=gains?'known-minion-stat-effect':ir.semanticStatus==='resolved'&&ir.effects.length
  &&ir.effects.every(e=>nonStatOperations.has(e.operation))?'known-non-stat-effect':'category-unresolved';
 minionStatSpellTypes.set(key,type);
 return type;
}
function tavernSpellCandidates({clientBuild=null,mode=null,maxTier=7,exactTier=null,printedCost=null,minPrintedCost=null,minionStats=false}={}){
 const key=JSON.stringify([clientBuild,mode,maxTier,exactTier,printedCost,minPrintedCost,minionStats]);
 if(tavernCandidatesCache.has(key))return tavernCandidatesCache.get(key);
 const season=mode==='duos'?null:seasonCardData(clientBuild);
 const fixed=(season?.catalog??_reqCardCatalogJson()).records;
 const pool=buildPoolView({clientBuild,mode:mode??(season?'solo':'duos'),source:'shop-spell',tier:Math.min(exactTier??maxTier,maxTier)});
 const eligibleIds=pool.cards.filter(row=>(exactTier===null||row.tier===exactTier)
  &&(printedCost===null||fixed[row.cardId].printed.cost===printedCost)
  &&(minPrintedCost===null||Number.isFinite(fixed[row.cardId].printed.cost)&&fixed[row.cardId].printed.cost>=minPrintedCost))
  .map(row=>row.cardId);
 const cardIds=minionStats?eligibleIds.filter(id=>tavernSpellMinionStatType(id,season?.clientBuild)==='known-minion-stat-effect'):eligibleIds;
 const unresolvedDefinitions=minionStats?eligibleIds.filter(id=>tavernSpellMinionStatType(id,season?.clientBuild)==='category-unresolved').length:0;
 const candidates=deepFreeze({cardIds,poolViewId:pool.id,mode,maxTier,exactTier,printedCost,minPrintedCost,minionStats,unresolvedDefinitions});
 tavernCandidatesCache.set(key,candidates);
 return candidates;
}
module.exports={buildPoolView,recruitPoolContext,drawProbability,normalizeRace,tavernSpellCandidates,tavernSpellMinionStatType,bindSoloTypedMinionPool};
