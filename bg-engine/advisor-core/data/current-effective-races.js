'use strict';
// Exact, observed type modifiers through the fixed engine's existing helper.
// Empty modifier arrays never prove completeness.
const catalog=require('./card-catalog.json').records,current=require('./current-visible-state'),staticRaceScope=require('./static-race-scope');
const {sameRaceList}=require('./race-alias');
const {proof,fromState}=staticRaceScope;
const markId='BG36_MidGameEffect_000t22e',integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e.id??e.entityId;
const plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
function bound(cardId,cardFor,records=catalog){const c=cardFor(cardId),f=records[cardId];return c?.id===cardId&&c.dbfId===f?.identity.dbfId
 &&c.set==='Battlegrounds'&&c.type?.toUpperCase()===f.printed.type&&plain(c.text)===plain(f.printed.templateText??f.printed.text)
 &&sameRaceList(c.races||[],f.printed.races||[])
 &&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n);}
// Only the two already modelled type-changing anomalies. Other anomalies
// are not declared supported by this bridge, and missing context proves none.
function knownTypeAnomalies(ctx,cardFor){
 const modifier=ctx.typeModifiers,anomaly=modifier?.anomalyDbfId,source=modifier?.source,
  cid=anomaly===118700?'BG31_Anomaly_112':anomaly===123086?'BG33_Anomaly_005':null;
 if(!cid)return [];
 const records=require('./season-card-data').seasonCardData(ctx.game?.clientBuild??ctx.clientBuild)?.catalog.records??catalog;
 if(!source||source.tags?.BACON_GLOBAL_ANOMALY_DBID!==anomaly||!bound(cid,cardFor,records))return null;
 const raw={id:source.entityId,cardId:source.cardId,tags:source.tags,tagSnapshot:source.snapshot,tagSources:source.sources};
 return raw.tags.CARDTYPE==='GAME'&&raw.tags.ZONE==='PLAY'&&proof(raw,['CARDTYPE','ZONE','BACON_GLOBAL_ANOMALY_DBID'])?[cid]:null;
}
function read(entity,ctx,cardFor){
 if(entity.tags?.CONTROLLER===ctx.botPlayerId&&ctx.botPlayerId!==ctx.playerId)
  ctx={...ctx,playerId:ctx.botPlayerId,botPlayerId:ctx.playerId,trinkets:[]};
 if(entity.originalCardId!=null)return null;
 const season=require('./season-card-data').seasonCardData(ctx.game?.clientBuild??ctx.clientBuild),
  records=season?.catalog.records??catalog,c=season?season.card(entity.cardId):cardFor(entity.cardId),f=records[entity.cardId],
  marks=(entity.enchantments||[]).filter(e=>e.cardId===markId);
 if(!c||!f)return null;
 let consumed=null,anomalies=[];
 if(marks.length){
  if(marks.length!==1||!bound(markId,cardFor))return null;
  const m=marks[0];
  if(m.copiedGiftBinding){
   const { projectedSource, isCopiedProjection, mergedFormSource } = require('./projection-identity');
   const p = projectedSource(entity, m, ctx.playerId, 'all-type-gift');
   if (!p || !current.visible(entity, { zones: ['PLAY', 'HAND'] }) && !isCopiedProjection(entity)
     && !mergedFormSource(entity, ctx.playerId)
    ||p.races?.length!==1||p.races[0]!=='ALL'||!['enchantment','copied-enchantment'].includes(p.typeModifier?.kind))return null;
   consumed={kind:'copied-enchantment',source:{projectionAttachmentKey:m.projectionAttachmentKey,sourceEntityId:p.entityId,
    sourceCardId:p.cardId,attachedEntityId:id(entity),originalModifier:structuredClone(p.typeModifier)}};
  }else{
  const raw={id:m.entityId??m.id,cardId:m.cardId,tags:m.sourceTags,tagSnapshot:m.tagSnapshot,tagSources:m.tagSources,memoryScriptSlots:m.memoryScriptSlots,live:m.live};
  const t=raw.tags,keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','TAG_SCRIPT_DATA_NUM_6',...(t?.CARDTEXT!=null?['CARDTEXT']:[])],p=proof(raw,keys);
  if(!p||!current.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})||t.ENTITY_ID!==id(raw)||t.CONTROLLER!==ctx.playerId
   ||t.ATTACHED!==id(entity)||t.TAG_SCRIPT_DATA_NUM_6!==120225||[1,2,3,4,5].some(n=>{const key='TAG_SCRIPT_DATA_NUM_'+n;
    return t[key]!=null&&(t[key]!==0||!current.currentTag(raw,key));})
   ||[t.CARDTEXT,m.cardText].some(text=>text!=null&&plain(text)!==plain(catalog[markId].printed.text)))return null;
  consumed={kind:'enchantment',source:p};
  }
 }else{
  const modifier=ctx.typeModifiers,source=modifier?.source,anomaly=modifier?.anomalyDbfId;
  const cid=anomaly===118700?'BG31_Anomaly_112':anomaly===123086?'BG33_Anomaly_005':null;
  const typeless=!(f?.printed.races?.length),buddy=f?.printed.rawTags.BACON_BUDDY===1;
  if(cid&&(cid==='BG31_Anomaly_112'?typeless:buddy)){
   const observed=knownTypeAnomalies(ctx,cardFor);
   if(!observed||!bound(entity.cardId,cardFor,records)
    ||cid==='BG33_Anomaly_005'&&(!c.mechanics?.includes('BACON_BUDDY')||c.tags?.BACON_BUDDY!==1))return null;
   consumed={kind:'anomaly',cardId:cid,source:structuredClone(source)};anomalies=observed;
  }
 }
 const portraitId=staticRaceScope.portraits[entity.cardId],portraits=(ctx.trinkets||[]).filter(e=>e.cardId===portraitId);
 if(!consumed&&portraitId&&portraits.length){
  const portrait=portraits[0],keys=['CONTROLLER','ZONE','CARDTYPE','BACON_TRINKET',...(portrait?.tags?.CARDTEXT!=null?['CARDTEXT']:[])],
   source=proof(portrait,keys),metadata=require('./current-trinket-script-metadata').inspect(portrait);
  if(portraits.length!==1||!bound(entity.cardId,cardFor)||!bound(portraitId,cardFor)||!source||!metadata
   ||portrait.tags.CONTROLLER!==ctx.playerId||portrait.tags.ZONE!=='PLAY'||portrait.tags.CARDTYPE!=='BATTLEGROUND_TRINKET'
   ||portrait.tags.BACON_TRINKET!==1||[portrait.tags.CARDTEXT,portrait.cardText].some(text=>text!=null
    &&plain(text)!==plain(catalog[portraitId].printed.templateText??catalog[portraitId].printed.text)))return null;
  consumed={kind:'portrait',cardId:portraitId,source,containerMetadata:metadata};
 }
 if(!consumed)return staticRaceScope.permits(entity,ctx)?{races:c.races||[],modifier:null}:null;
 const engine=season?require('../engine/season15-runtime').season15Runtime().engine:require('../simulator').getEngine(),helper=engine.effectiveTribes;
 if(!helper?.bound)return null;
 const result=helper.read(entity,{trinkets:ctx.trinkets||[]},anomalies,{getCard:cardFor});
 if(!Array.isArray(result)||!result.length)return null;
 // The two anomalies and the gift still bind only their saturated ALL
 // semantics. The four already listed portraits also add explicit types;
 // preserve the native union instead of rejecting a real Dragon/Mech pair.
 if(consumed.kind!=='portrait'&&(result.length!==1||result[0]!==engine.Race.ALL))return null;
 const races=[...new Set(result.map(r=>engine.Race[r]))];
 if(races.some(r=>typeof r!=='string'||r==='INVALID'))return null;
 return {races,modifier:{...consumed,helperSha256:helper.sha256,engine:engine.version,reference:engine.refVersion}};
}
module.exports={read,fromState,knownTypeAnomalies};
