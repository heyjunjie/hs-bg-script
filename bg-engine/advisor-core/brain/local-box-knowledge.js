'use strict';
const _reqDataLocalBoxCards = () => require('../data/local-box-cards.json');
// Public frozen references support our rules; they are never executable code,
// current legal options, generated entities, purchase costs or battle odds.
const relations=require('../data/local-box-relations.json'),statistics=require('../data/local-box-statistics.json');
const strategySnapshot=require('../data/box-strategy-snapshot.json');
const indexes=new Map();
for(const g of relations.groups)for(const cardId of g.sourceCardIds){
 if(!indexes.has(cardId))indexes.set(cardId,[]);indexes.get(cardId).push(g);
}
let dictionary,summary,guideRoutes;
const id=e=>e?.id??e?.entityId;
const strip=id=>String(id||'').replace(/_SKIN_[A-Z0-9]+$/i,'');
function lookupCard(cardId){
 dictionary??=_reqDataLocalBoxCards();
 return Object.hasOwn(dictionary.battlegrounds,cardId)?dictionary.battlegrounds[cardId]
  :Object.hasOwn(dictionary.general,cardId)?dictionary.general[cardId]:null;
}
function coarseCoreEvidence(ctx={}){
 return [...(ctx.board||[]),...(ctx.hand||[]),...(ctx.shop||[])].flatMap(e=>statistics.coreMarkers
  .filter(m=>m.cardId===e.cardId).map(m=>({entityId:id(e),cardId:e.cardId,group:m.group,
   core:m.core==='1',scope:'historical-coarse-marker-not-effect-proof'})));
}
function relatedCards(cardId,{battlegroundsOnly=true,classCondition=null}={}){
 return [...new Set((indexes.get(cardId)||[]).filter(g=>(!battlegroundsOnly||g.battlegrounds)
  &&(g.classCondition==='all'||classCondition!=null&&String(g.classCondition)===String(classCondition)))
  .flatMap(g=>g.targetCardIds))];
}
function visibleRelations(ctx={}){
 const zones=[['board',ctx.board||[]],['hand',ctx.hand||[]],['shop',ctx.shop||[]]];
 const visible=zones.flatMap(([zone,rows])=>rows.map(e=>({entityId:id(e),cardId:e.cardId,zone})));
 return [...(ctx.board||[]),...(ctx.hand||[])].filter(e=>e.tags?.CONTROLLER===ctx.playerId
  &&['PLAY','HAND'].includes(e.tags?.ZONE)&&!e.tags?.SILENCED&&!e.tags?.DORMANT).flatMap(e=>{
  const targets=relatedCards(e.cardId,{classCondition:ctx.heroClass});if(!targets.length)return [];
  return [{sourceEntityId:id(e),sourceCardId:e.cardId,relatedCardIds:targets,
   visibleTargets:visible.filter(t=>t.entityId!==id(e)&&targets.includes(t.cardId)),
   unknownTargets:targets.filter(cid=>!visible.some(t=>t.cardId===cid)),
   scope:'reference-only-current-entities-required',sourceSha256:relations.source.sourceSha256,
   updateTime:relations.updateTime}];
 });
}
const bands=new Set(['all','less3000','3000+','6000+','9000+']),windows=new Set(['1d','3d','7d']);
function activeGuideRoutes(){
 if(guideRoutes)return guideRoutes;
 const catalog=require('../data/local-battleground-guides.json'),byId=new Map(catalog.routes.map(r=>[r.id,r]));
 return guideRoutes=strategySnapshot.routes.flatMap(row=>byId.has(row.routeId)?[{...byId.get(row.routeId),
  description:row.tutorial.description,descriptionSource:row.tutorial.descriptionSource,
  learningRank:row.rank,source:'local-guide'}]:[]);
}
function championPrior(key,context){
 const stem=s=>String(s||'').replace(/[／/].*$/,'').replace(/流$/,'').trim();
 const exact=strategySnapshot.routes.filter(r=>r.name===key);
 const matches=exact.length?exact:strategySnapshot.routes.filter(r=>stem(r.name)===stem(key));
 const row=matches.length===1?matches[0]:null,age=(context.now??Date.now())-Date.parse(strategySnapshot.capturedAt);
 const meta={band:'9000+',window:'3d',bandBasis:'reference-not-player-rating',
  source:strategySnapshot.source.provider,capturedAt:strategySnapshot.capturedAt,
  sourceSha256:strategySnapshot.source.inputs.find(i=>i.name==='route-statistics')?.sha256,
  patchVerified:false,rankingMetric:'first-place-rate',windowLabel:'过去3天',windowVerified:false};
 if(!row||row.firstPlaceRate===null||!Number.isFinite(age)||age<0)return {...meta,status:'unavailable',adjustment:0,reason:'snapshot-or-row-unavailable'};
 // An offline snapshot remains usable after three days; its date is explicit.
 // Correlation only breaks close route comparisons, never grants game stats.
 const stale=age>3*86400000,reliability=row.sampleSize/(row.sampleSize+100);
 const adjustment=Math.max(-.12,Math.min(.12,(row.firstPlaceRate-.125)*reliability*.5));
 return {...meta,status:'historical-prior',sampleSize:row.sampleSize,firstPlaceCount:row.firstPlaceCount,
  firstPlaceRate:row.firstPlaceRate,averagePlacement:row.averagePlacement,learningRank:row.rank,
  sampleNote:row.sampleNote,stale,adjustment,
  limitation:'route-correlation-not-current-win-probability'};
}
function eligibleStatisticsRow(row,{band,window},kind){
 const count=kind==='hero'?row?.['count_battle_count_'+window]:row?.['cnt_'+window],avg=kind==='hero'?row?.['avg_rank_'+window]:row?.['rank_avg_'+window];
 return bands.has(band)&&windows.has(window)&&row?.level===band&&Number.isSafeInteger(count)&&count>=100
  &&Number.isFinite(avg)&&avg>=1&&avg<=8;
}
function statisticPrior(kind,key,context={}){
 const selectedBand=context.referenceBand??context.guideReferenceBand;
 const selectedWindow=context.window??context.guideReferenceWindow;
 if(kind==='route'&&(selectedBand??'9000+')==='9000+'&&(selectedWindow??'3d')==='3d')return championPrior(key,context);
 // The vendor's "1d" window is really the last 12 hours: too thin to rank
// archetypes. Default to 7d, which the user has verified end to end.
 const band=context.referenceBand??context.guideReferenceBand??'6000+',window=context.window??context.guideReferenceWindow??'7d';
 const meta={band,window,bandBasis:'reference-not-player-rating',source:statistics.source.provider,
  capturedAt:statistics.source.capturedAt,sourceSha256:statistics.source.sourceSha256,patchVerified:false};
 const unavailable=reason=>({...meta,status:'unavailable',reason,adjustment:0});
 const now=context.now??Date.now(),at=Date.parse(statistics.source.capturedAt),age=now-at;
 if(!Number.isFinite(now)||!Number.isFinite(age)||age<0||age>7*86400000)return unavailable('cache-time-not-applicable');
 const rows=kind==='hero'?statistics.heroes:kind==='route'?statistics.routes:kind==='race'?statistics.races:null;
 if(!rows||!bands.has(band)||!windows.has(window))return unavailable('band-window-or-kind-unknown');
 const matches=rows.filter(r=>(kind==='hero'?r.hero_id===strip(key):r.title===key)&&r.level===band);
 // Local routes are named by their engine ("亡灵宰割／复生") while the box cache
 // names the same archetype by its short tag ("宰割流"). Matching whole names
 // found nothing, so no route ever carried a sample. Compare the tag stem
 // instead and keep the widest sample of that archetype in this band.
 const stem=s=>String(s||'').replace(/[／/].*$/,'').replace(/流$/,'').trim();
 const keyStem=kind==='route'?stem(key):'';
 const byStem=matches.length===1?matches:!keyStem?[]:rows.filter(r=>{
   if(r.level!==band)return false;
   const s=stem(r.title);
   return s.length>0&&(keyStem.includes(s)||s.includes(keyStem));
 });
 const narrowed=byStem.length<=1?byStem
   :[byStem.reduce((best,r)=>((r['cnt_'+window]??0)>=(best['cnt_'+window]??0)?r:best))];
 if(narrowed.length!==1||!eligibleStatisticsRow(narrowed[0],{band,window},kind))return unavailable('sample-missing-thin-or-ambiguous');
 const row=narrowed[0],sampleSize=row[(kind==='hero'?'count_battle_count_':'cnt_')+window],averagePlacement=row[(kind==='hero'?'avg_rank_':'rank_avg_')+window];
 // The cache has no verified current patch binding. Keep its contribution
 // bounded independently of current owned-core and resource evidence.
 const adjustment=Math.max(-.12,Math.min(.12,(kind==='hero'?averagePlacement-4.5:4.5-averagePlacement)*.35*sampleSize/(sampleSize+500)));
 return {...meta,status:'historical-prior',sampleSize,averagePlacement,adjustment,
  firstPlaceCount:kind==='hero'?null:row['rank_1st_'+window]??null,
  limitation:'historical-correlation-not-current-combat-power',windowLabel:statistics.windows[window].vendorLabel,
  windowVerified:statistics.windows[window].actualWindowVerified===true};
}
function tutorialAssets(){
 const ranks=new Map(strategySnapshot.routes.map((r,i)=>[JSON.stringify([r.group,r.name]),i]));
 return [...require('../data/local-box-assets.json').assets].sort((a,b)=>
  (ranks.get(JSON.stringify([a.group,a.title]))??Infinity)-(ranks.get(JSON.stringify([b.group,b.title]))??Infinity));
}
const text=s=>String(s||'').replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
function knowledgeView(query={}){
 const context={referenceBand:bands.has(query.band)?query.band:'9000+',window:windows.has(query.window)?query.window:'3d',now:Date.now()};
 const requested=typeof query.cardQuery==='string'?query.cardQuery.trim().slice(0,80):'';
 const cards=[];if(requested){
  dictionary??=_reqDataLocalBoxCards();const matches=new Set();
  const catalog=require('../data/card-catalog.json');
  for(const cid of new Set([...Object.keys(dictionary.general),...Object.keys(dictionary.battlegrounds),...Object.keys(catalog.records)])){
   if(cards.length>=12)break;
   const c=lookupCard(cid),facts=catalog.records[cid],name=facts?.printed.name??c?.name;
   if(cid===requested||name?.includes(requested)||c?.name?.includes(requested)){
    if(matches.has(cid))continue;matches.add(cid);
    const bound=facts?.provenance?.['printed.templateText']?.length&&facts.identity.cardId===cid,
     record=bound?require('../data/card-record').toSdkCard({id:cid,dbfId:facts.identity.dbfId,type:facts.printed.type,set:facts.printed.set,races:facts.printed.races},catalog):{id:cid,text:c?.text},
     display=require('../data/card-text-display').describeCardText(record,{printed:true});
    cards.push({id:cid,name:text(name)||cid,text:display.text??'效果含条件变化，当前尚未解析。',textStatus:display.status,textTemplate:display.template,
     scope:bound?'当前卡源 · 初始定义':Object.hasOwn(dictionary.battlegrounds,cid)?'历史战棋字典':'历史通用字典',
     ...(bound?{factBinding:{rulesetId:catalog.rulesetId,catalogHash:catalog.sha256,status:facts.status},
      historicalReference:c?{name:text(c.name),text:text(c.text),scope:'historical-reference'}:null}:{}),
     related:relatedCards(cid,{battlegroundsOnly:false}).slice(0,24).map(id=>({id,name:text(lookupCard(id)?.name)||id}))});
   }
  }
 }
 return {schemaVersion:1,engine:'local',summary:knowledgeSummary(),referenceBand:context.referenceBand,window:context.window,
  strategySnapshot:{capturedAt:strategySnapshot.capturedAt,selection:strategySnapshot.selection,source:strategySnapshot.source},
  statistics:strategySnapshot.routes.map(r=>({name:r.name,...statisticPrior('route',r.name,context)})),
  raceStatistics:statistics.races.filter(r=>r.level===context.referenceBand).map(r=>({name:r.title,...statisticPrior('race',r.title,context)})),
  heroes:statistics.heroes.filter(r=>r.level===context.referenceBand).map(r=>({id:r.hero_id,name:text(lookupCard(r.hero_id)?.name)||r.hero_id,
   ...statisticPrior('hero',r.hero_id,context)})),
  aliases:require('../data/local-battleground-guides.json').aliases,
  rhythms:require('../data/route-rhythm.json').rhythms,
  routes:activeGuideRoutes().map(r=>({id:r.id,name:r.name,group:r.group,race:r.race,learningRank:r.learningRank,
   description:r.description,coreGroups:r.coreGroups.map(g=>({...g,cardNames:g.cardIds.map(cid=>text(lookupCard(cid)?.name)||cid)})),
   referenceCardIds:r.referenceCardIds,transitionCardIds:r.transitionCardIds})),
  tutorials:tutorialAssets().map(a=>({title:a.title,group:a.group,kind:a.kind,path:a.path,sha256:a.sha256})),cards,
  note:`教程按盒子过去3天9000+夺冠率排序，采集于${strategySnapshot.capturedAt}；全部路线保留，小样本注明。对局按当前资源与收益决策；统计不是本局胜率。其他分段/英雄资料保留各自原采集时间。`};
}
function knowledgeSummary(){
 if(summary)return summary;dictionary??=_reqDataLocalBoxCards();
 summary={schemaVersion:1,sourceSha256:relations.source.sourceSha256,executionSource:'local-rules-and-current-legal-options',
  counts:{associationGroups:relations.groups.length,battlegroundAssociationGroups:relations.groups.filter(g=>g.battlegrounds).length,
   battlegroundCards:Object.keys(dictionary.battlegrounds).length,generalCards:Object.keys(dictionary.general).length,
   routeStatistics:statistics.routes.length,raceStatistics:statistics.races.length,heroStatistics:statistics.heroes.length,
   coreMarkers:statistics.coreMarkers.length,images:tutorialAssets().length},otherModesActive:false};
 return summary;
}
module.exports={lookupCard,relatedCards,visibleRelations,statisticPrior,eligibleStatisticsRow,tutorialAssets,knowledgeSummary,coarseCoreEvidence,knowledgeView,activeGuideRoutes};
