'use strict';
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
// Current recruit Battlecry only. Quality changes the existing gem resource,
// never current board stats, gold, or an invented future gem inventory.
const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 slots=require('../data/current-script-slots'),activity=require('../data/current-activity'),current=require('../data/current-visible-state');
const jazzer={BG26_159:{dbfId:98930,health:1},BG26_159_G:{dbfId:98934,health:2}};
const IDS=new Set(['BG23_017','BG23_017_G',...Object.keys(jazzer)]),integer=n=>Number.isSafeInteger(n)&&n>=0,
 text='<b>战吼，亡语：</b>在本局对战中，你的<b>鲜血宝石</b>使随从额外获得+{0}/+{1}。';
const row=e=>e&&({id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,
 silenced:activity.read(e,'SILENCED').value,dormant:activity.read(e,'DORMANT').value,cardText:e.tags.CARDTEXT??null,
 scriptData:Object.fromEntries([1,2].filter(n=>Object.hasOwn(e.tags,'TAG_SCRIPT_DATA_NUM_'+n)).map(n=>['TAG_SCRIPT_DATA_NUM_'+n,e.tags['TAG_SCRIPT_DATA_NUM_'+n]]))});
function definitionBound(cid,cardFor){
 const c=cardFor(cid),gold=cid==='BG23_017_G',gem=cardFor('BG20_GEM'),literal=jazzer[cid],
  seasonal=require('../data/season-card-data').seasonCardData(c?.clientBuild),facts=seasonal?.catalog.records[cid],
  tuple=facts?.printed.scriptSlots??[gold?4:2,gold?2:1,null,null,null,null],
  dbfId=literal?.dbfId??(gold?80773:80755),
  template=literal?`<b>战吼：</b>在本局对战中，你的<b>鲜血宝石</b>会额外获得+${literal.health}生命值。`:text;
 return IDS.has(cid)&&(!literal||seasonal?.clientBuild===260747&&facts?.printed.templateText===template)
  &&c?.id===cid&&c.dbfId===dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===template&&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===template)&&c.mechanics?.includes('BATTLECRY')
  &&tuple.every((n,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===n
   &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===n))
  &&gem?.id==='BG20_GEM'&&gem.dbfId===70136&&gem.type==='Spell'&&gem.set==='Battlegrounds'
  &&gem.text==='使一个随从获得+{0}/+{1}。'&&gem.tags?.TAG_SCRIPT_DATA_NUM_1===1&&gem.tags.TAG_SCRIPT_DATA_NUM_2===1;
}
function repeatCurrent(e,owner,cardFor){
 if(e?.cardId==='BG27_Reward_802')return _reqBattlecryRepeat().questExtraCurrent(e,owner,cardFor);
 const r=_reqBattlecryRepeat().battlecryRepeatRule(e?.cardId),c=e&&cardFor(e.cardId);
 if(e?.cardId==='BG36_MagicItem_215')return e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'
  &&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  &&c?.dbfId===require('../data/card-catalog.json').records[e.cardId].identity.dbfId;
 return !!r&&e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
  &&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false
  &&current.visible(e)&&['CONTROLLER','ZONE','CARDTYPE'].every(k=>current.currentTag(e,k))
  &&c?.id===e.cardId&&c.dbfId===r.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===c.text)
  &&(e.tags.CARDTEXT==null||current.currentTag(e,'CARDTEXT')&&e.tags.CARDTEXT===c.text);
}
function inspect(ctx,source,cardFor,{zone='HAND',allowConsumed=true,replays=1}={}){
 const context=runtime.stamp(ctx),t=source?.tags||{},before=ctx.bloodGemStats,literal=jazzer[source?.cardId],
  a=literal?0:source&&slots.read(source,1).value,h=literal?literal.health:source&&slots.read(source,2).value,
  template=literal?cardFor(source.cardId)?.text:text;
 if(!context||!definitionBound(source?.cardId,cardFor)||!integer(source?.id)||!source.id
  ||literal&&(ctx.mode!=='solo'||ctx.clientBuild!==260747)
  ||(zone==='HAND'?ctx.hand:ctx.board)?.filter(e=>e.id===source.id&&e.cardId===source.cardId).length!==1||!current.visible(source,{zones:[zone]})
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!==zone||t.CARDTYPE!=='MINION'
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||![a,h,before?.attack,before?.health].every(integer)
  ||!slots.unused(source,literal?1:3)
  ||t.CARDTEXT!=null&&(!current.currentTag(source,'CARDTEXT')||![template,template.replace('{0}',String(a)).replace('{1}',String(h))].includes(t.CARDTEXT)))return null;
 const repeats=_reqBattlecryRepeat().battlecryRepeats(ctx,cardFor,{replays,source});
 if(repeats.status!=='known'||!allowConsumed&&repeats.consumed.length||!repeats.sources.every(s=>repeatCurrent([...ctx.board,...(ctx.trinkets||[]),...(ctx.questRewardEntities||[])].find(e=>e.id===s.entityId),ctx.playerId,cardFor)))return null;
 const after={attack:before.attack+a*repeats.count,health:before.health+h*repeats.count};
 if(!Object.values(after).every(integer))return null;
 for(const [key,value]of [['BloodGemAttackBonus',before.attack-1],['BloodGemHealthBonus',before.health-1]])
  if(ctx.globalInfo?.[key]!=null&&ctx.globalInfo[key]!==value)return null;
 return {schemaVersion:1,context,sourceEntityId:source.id,sourceCardId:source.cardId,owner:ctx.playerId,
  parameters:literal?{}:{TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h},before:{...before},after,
  ...(literal?{literalIncrease:{attack:a,health:h},clientBuild:ctx.clientBuild}:{}),
  count:repeats.count,repeatSources:structuredClone(repeats.sources),consumed:structuredClone(repeats.consumed),scope:'current-recruit-battlecry-quality-only; deathrattle-and-cross-combat-separate'};
}
function bindCandidate(candidate,ctx,brain){
 const cid=candidate.addBoard?.cardId;if(!IDS.has(cid)||candidate.action.kind!=='play'||candidate.action.target!=null)return null;
 const cardFor=id=>brain.card(id),expectedFor=node=>inspect(node,node.hand?.find(e=>e.id===candidate.action.entityId&&e.cardId===cid),cardFor);
 let initial=expectedFor(ctx);
 if(!initial){
  // Use the same prospective-buy pattern as automatic-gem-battlecry. The
  // current offer supplies parameters, but only the common buy transition
  // can place it in an owned hand for actionFor/validate/apply to bind.
  const shop=ctx.shop?.find(e=>e.id===candidate.action.entityId&&e.cardId===cid);
  if(!shop)return null;
  const acquired={...shop,tags:{...shop.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}};
  initial=inspect({...ctx,hand:[...ctx.hand,acquired]},acquired,cardFor);
  if(!initial)return null;
 }
 const actionFor=node=>{const base=candidate.actionForState?candidate.actionForState(node):candidate.action,e=expectedFor(node);
  return base&&e?{...base,gemQualityExpected:e,reason:'先提高鲜血宝石当前质量，再比较已有及可生产宝石的后续收益'}:null;};
 return {...candidate,action:actionFor(ctx)||candidate.action,gemQualityProducer:true,utility:0,terminal:false,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!expectedFor(node),actionForState:actionFor,
  apply:(draft,node)=>{
   const e=expectedFor(node);if(!e||candidate.apply?.(draft,node)===false)return false;
   projectHandSources(draft,e.before,e.after,e.context,cardFor);
   draft.bloodGemStats={...e.after};
   if(draft.globalInfo)draft.globalInfo={...draft.globalInfo,BloodGemAttackBonus:e.after.attack-1,BloodGemHealthBonus:e.after.health-1};
   if(e.consumed.length)draft.trinkets=draft.trinkets.map(t=>e.consumed.some(s=>s.entityId===(t.id??t.entityId))
    ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
   return true;
  }};
}
// Preserve the observed hand parameters. Only a known quality transition can
// bridge those old parameters to a new modeled player strength. This is not
// a fresh hand observation and can never authorize an actual cast by itself.
function projectHandSources(draft,before,after,context,cardFor){
 const model=require('./guide-spell-source'),strength=require('./hand-gem-strength'),sources={...draft.flags?.gemQualityHandSources},
  previous=strength.inspect({...draft,bloodGemStats:before},cardFor),current=strength.inspect({...draft,bloodGemStats:after},cardFor);
 for(const gem of draft.hand||[]){const entityId=gem.id??gem.entityId;
  if(!require('../data/blood-gem-family').isGem(gem.cardId)||!Number.isSafeInteger(entityId)||entityId<=0)continue;
  if(model.inspectBloodGemSource(gem,cardFor,context.playerId,after,current)){delete sources[entityId];continue;}
  const bound=model.inspectBloodGemSource(gem,cardFor,context.playerId,before,previous,{context,projection:sources[entityId]});
  if(!bound)continue;
  sources[entityId]={schema:'gem-quality-hand-source/v1',context:structuredClone(context),entityId,cardId:gem.cardId,
   parameters:structuredClone(bound.parameters),from:structuredClone(sources[entityId]?.from??before),to:structuredClone(after)};
 }
 if(Object.keys(sources).length)draft.flags={...draft.flags,gemQualityHandSources:sources};
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),source=ctx?.hand.find(e=>e.id===action.entityId),e=ctx&&inspect(ctx,source,cardFor);
 return action.kind==='play'&&IDS.has(action.cardId)&&source?.cardId===action.cardId&&e&&equal(e,action.gemQualityExpected);
}
function captureQuality(state,cardFor,quality){
 const player=state.entities.get(state.humanPlayer()?.entityId),globals=require('../bg-extras').currentPlayerGlobals(state,{fields:Object.keys(require('../bg-extras').GEM_COUNTERS)});
 return {watermark:state.parser.lineNumber,quality:quality===undefined?require('./gem-transfer-model').observedBloodGemStats(state,{getCard:cardFor}):quality,
  player:player?structuredClone(player):null,...(globals.counterSource?{counterSource:globals.counterSource}:{})};
}
function capture(state,action,cardFor){
 const ctx=typeof cardFor==='function'?runtime.fromState(state,cardFor):null,
  currentRow=id=>[...(ctx?.board||[]),...(ctx?.hand||[]),...(ctx?.trinkets||[]),...(ctx?.questRewardEntities||[])].find(e=>e.id===id)??state.currentEntity?.(state.entities.get(id))??state.entities.get(id),
  s=currentRow(action.entityId);
 return {...captureQuality(state,cardFor,ctx?.bloodGemStats??null),
  definitionBound:typeof cardFor==='function'&&definitionBound(action.cardId,cardFor),expected:ctx?inspect(ctx,s,cardFor):null,
  repeatBound:!!ctx&&(action.gemQualityExpected?.repeatSources||[]).every(e=>repeatCurrent(currentRow(e.entityId),ctx.playerId,cardFor)),
  modifiers:[...(action.gemQualityExpected?.repeatSources||[]),...(action.gemQualityExpected?.consumed||[])].map(e=>row(currentRow(e.entityId)))};
}
function verify(action,before,after){
 const e=action.gemQualityExpected,p=before?.gemQualityProof,q=after?.gemQualityProof,a=before?.entity,b=after?.entity;
 if(action.kind!=='play'||!IDS.has(action.cardId)||e?.schemaVersion!==1||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||!p?.definitionBound||!q?.definitionBound||!equal(e,p.expected)||!p.repeatBound||!q.repeatBound
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||!equal(p.quality,e.before)||!equal(q.quality,e.after)
  ||!a||!b||a.id!==e.sourceEntityId||b.id!==a.id||a.cardId!==e.sourceCardId||b.cardId!==a.cardId
  ||a.controller!==e.owner||b.controller!==e.owner||a.zone!=='HAND'||b.zone!=='PLAY'||a.cardType!=='MINION'||b.cardType!=='MINION'
  ||!_reqBattlecryRepeat().verifyRepeatSources(e,p.modifiers,q.modifiers,e.owner)
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark)return false;
 return verifyCounterChange(e,p,q);
}
function verifyCounterChange(e,p,q){
 if(!p||!q||!equal(p.quality,e.before)||!equal(q.quality,e.after)||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark)return false;
 const old=p.player,next=q.player;
 if(!old||!next||old.id!==next.id||[old,next].some(r=>r.tags?.CARDTYPE!=='PLAYER'||r.tags.CONTROLLER!==e.owner||r.tags.PLAYER_ID!==e.owner))return false;
 for(const [key,axis]of [['BACON_BLOODGEMBUFFATKVALUE','attack'],['BACON_BLOODGEMBUFFHEALTHVALUE','health']]){
  if(e.after[axis]===e.before[axis])continue;
  const src=next.tagSources?.[key];
  if(current.currentTag(next,key)&&next.tags[key]===e.after[axis]-1&&src?.channel==='PowerTaskList'&&src.line>p.watermark&&src.line<=q.watermark)continue;
  const tag=String(require('@firestone-hs/reference-data').GameTag[key]);
  if(p.counterSource?.currentNumbers[tag]!==e.before[axis]-1||q.counterSource?.currentNumbers[tag]!==e.after[axis]-1
   ||!q.counterSource.memoryNumberKeys.includes(tag))return false;
 }
 return true;
}
module.exports={IDS,inspect,bindCandidate,validateAction,capture,captureQuality,verify,verifyCounterChange,row,projectHandSources};
