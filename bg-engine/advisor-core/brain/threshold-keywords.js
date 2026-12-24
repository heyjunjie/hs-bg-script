'use strict';
// Observed one-shot state feeds the pinned native callback. A printed default
// charge or an unrelated Divine Shield is not evidence that it is unused.
const IDS=new Set(['BG35_814','BG35_814_G']),MARKER='BG35_814e',records=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),
 plain=text=>String(text??'').replace(/<[^>]*>|\s/g,''),id=e=>e?.id??e?.entityId;
function season15(ctx){return ctx.mode==='solo'&&(ctx.game?.clientBuild??ctx.clientBuild)===260747;}
function inspect(e,ctx={}){
 if(!IDS.has(e?.cardId))return null;
 const model=e.nativeThresholdShield;
 if(model?.basis==='fixed-native-projection'&&model.entityId===id(e)&&model.cardId===e.cardId&&model.owner===e.tags?.CONTROLLER
  &&(!model.gameId||!ctx.gameId||model.gameId===ctx.gameId))return {...model};
 const result={entityId:id(e),cardId:e.cardId,owner:e.tags?.CONTROLLER,threshold:null,remaining:null,basis:'unobserved-one-shot-state'};
 if(!current.visible(e,{types:['MINION'],zones:['PLAY','HAND']}))return result;
 const amount=slots.read(e,1).value;result.threshold=Number.isSafeInteger(amount)&&amount>=0?amount:null;
 const marker=completionMarker(e,ctx);
 if(marker)return {...result,remaining:0,basis:'current-completion-marker'};
 if(season15(ctx)){
  if(e.tags.BACON_MISSION!==1||!current.currentTag(e,'BACON_MISSION'))return result;
  const alternate=current.currentTag(e,'USE_ALTERNATE_CARD_TEXT')?e.tags.USE_ALTERNATE_CARD_TEXT:null,
   spent=slots.read(e,2).value;
  if(alternate===1||spent===1)return {...result,remaining:0,basis:'current-mission-completion'};
  if(alternate===0||spent===0)return {...result,remaining:1,basis:'current-mission-pending'};
  return result;
 }
 const template=records[e.cardId].printed.templateText.split('@'),
  texts=[...(e.tags.CARDTEXT!=null&&current.currentTag(e,'CARDTEXT')?[e.tags.CARDTEXT]:[]),...(e.cardText!=null?[e.cardText]:[])];
 for(const text of texts){
  if(String(text).includes('@'))continue;
  for(const [index,part]of template.entries())if(plain(text)===plain(part.replaceAll('{0}','6'))
   ||result.threshold===6&&plain(text)===plain(part))return {...result,threshold:result.threshold??6,remaining:index===0?1:0,basis:'current-selected-card-text'};
 }
 return result;
}
function goldenEntry(e,ctx,cards){
 if(e?.cardId!=='BG35_814_G'||!season15(ctx)||cards?.cardCatalogIdentity?.rulesetId!=='hsdata-260747-37.2.2'
  ||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'||!Number.isFinite(e.tags.ATK)||e.tags.ATK<6
  ||!require('../data/observed-values').active(e))return null;
 const binding=inspect(e,ctx);
 return binding.threshold===6&&binding.remaining===1?binding:null;
}
function completionMarker(e,ctx={}){
 return (e.enchantments||[]).find(m=>m.cardId===MARKER&&(
  m.projectionKind==='threshold-shield-completion'&&m.attachedEntityId===id(e)&&(!m.projectionGameId||!ctx.gameId||m.projectionGameId===ctx.gameId)
  ||(()=>{const raw={id:m.entityId,cardId:m.cardId,tags:m.sourceTags,tagSnapshot:m.tagSnapshot,tagSources:m.tagSources,memoryScriptSlots:m.memoryScriptSlots,live:m.live};
   return current.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})&&raw.tags.ATTACHED===id(e)
    &&raw.tags.CONTROLLER===e.tags.CONTROLLER&&current.currentTag(raw,'ATTACHED');})()));
}
function capture(state,e){return inspect({...e,enchantments:state.enchantmentsOn?.(id(e))??e.enchantments},
 {gameId:state.gameId,clientBuild:state.parser?.clientBuild,mode:state.parser?.gameType==='GT_BATTLEGROUNDS'?'solo':null});}
function bindNative(e,binding,ctx={}){
 if(binding?.remaining==null)return;
 e.abiityChargesLeft=binding.remaining;
 if(season15(ctx))e.scriptDataNum1=binding.remaining===0?0:binding.threshold;
}
function project(e,native,binding,ctx){
 if(!binding||binding.remaining===null)return;
 const completed=(native.enchantments||[]).find(m=>m.cardId===MARKER),remaining=completed?0:native.abiityChargesLeft;
 e.nativeThresholdShield={entityId:id(e),cardId:e.cardId,owner:e.tags.CONTROLLER,gameId:ctx.gameId??null,
  threshold:binding.threshold,remaining,basis:'fixed-native-projection'};
 if(completed&&!(e.enchantments||[]).some(m=>m.cardId===MARKER))e.enchantments=[...e.enchantments||[],{
  ...structuredClone(completed),projectionOnly:true,projectionKind:'threshold-shield-completion',attachedEntityId:id(e),projectionGameId:ctx.gameId??null}];
 if(completed&&binding.remaining>0&&remaining===0&&native.divineShield){
  const tempKeywords=require('../data/temporary-keyword-marks');
  ctx.flags={...ctx.flags,temporaryHeroKeywords:tempKeywords.temporaryKeywordMarks(ctx).filter(m=>m.id!==id(e)||m.keyword!=='DIVINE_SHIELD')};
 }
}
function knownState(binding){
 return Number.isSafeInteger(binding?.threshold)&&binding.threshold>=0&&[0,1].includes(binding.remaining)
  ?{threshold:binding.threshold,remaining:binding.remaining}:null;
}
function projectCopy(source,target,ctx={}){
 const sourceOwner=source?.tags?.CONTROLLER??source?.controller??ctx.playerId,
  owner=target?.tags?.CONTROLLER??target?.controller??ctx.playerId,
  observed={...source,tags:{...source?.tags,CONTROLLER:sourceOwner}},binding=inspect(observed,ctx),known=knownState(binding);
 if(!known||source.cardId!==target?.cardId||id(target)==null||owner==null)return null;
 const gameId=ctx.gameId??binding.gameId??null,
  completed=known.remaining===0&&completionMarker(observed,ctx),
  projected={...target,tags:{...target.tags,CONTROLLER:owner},
   enchantments:completed?(target.enchantments||[]).filter(m=>m.cardId!==MARKER):target.enchantments};
 project(projected,{abiityChargesLeft:known.remaining,divineShield:false,
  enchantments:completed?[{cardId:MARKER}]:[]},known,{...ctx,gameId});
 target.nativeThresholdShield=projected.nativeThresholdShield;
 if(completed)target.enchantments=projected.enchantments;
 return target.nativeThresholdShield;
}
module.exports={IDS,MARKER,inspect,capture,bindNative,project,knownState,projectCopy,completionMarker,goldenEntry};
