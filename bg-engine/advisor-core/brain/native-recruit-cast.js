'use strict';
const sdkEndTurn = () => require('./sdk-end-turn');
const stateSemantics = () => require('./state-semantics');
const _reqDataCurrentEffectiveRaces = () => require('../data/current-effective-races');
// Current deterministic cast families share the fixed native selectors and
// stat callbacks. This adapter binds observed amounts and recipient facts.
const targetedGemMission=()=>require('./season15/targeted-gem-mission');
const endurer=require('./season15/timewarp-endurer');
const recruitStamp=ctx=>require('./spell-runtime-context').stamp(ctx);
const rules={BG37_110:'ossifier',BG37_173:'sanctify',BG37_037:'targeted-gem-mission',BG37_328:'beast-layer',BG28_741:'shield',BG36_704:'murloc',BG36_622:'naga',BG36_921:'self-health',BG34_Giant_610:'magnetic-threshold'},
 IDS=new Set([...Object.keys(rules).flatMap(cid=>[cid,cid+'_G']),...endurer.IDS]),PORTRAIT='BG32_MagicItem_283',
 facts=require('../data/card-catalog.json').records,slots=require('../data/current-script-slots'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
function portrait(ctx,cardFor){
 return (ctx.trinkets||[]).filter(e=>e.cardId===PORTRAIT).map(e=>{
  const c=cardFor(PORTRAIT),f=facts[PORTRAIT];
  return c?.dbfId===f.identity.dbfId&&c.text===(f.printed.templateText??f.printed.text)
   &&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})&&e.tags.CONTROLLER===ctx.playerId
   ?{family:'native-cast-portrait',entityId:id(e),cardId:PORTRAIT,owner:ctx.playerId}:null;
 });
}
function inspect(ctx,entity,cardFor){
 if(endurer.IDS.has(entity?.cardId))return endurer.inspect(ctx,entity,cardFor);
 if(targetedGemMission().IDS.has(entity?.cardId))return targetedGemMission().inspect(ctx,entity,cardFor,recruitStamp(ctx));
 const cid=entity?.cardId,rule=rules[cid?.replace(/_G$/,'')],c=rule&&cardFor(cid),
  f=['beast-layer','sanctify'].includes(rule)&&c?.clientBuild===260747&&ctx.mode==='solo'
   ?require('../data/season-card-data').seasonCardData(260747).catalog.records[cid]:facts[cid];
 if(!rule||!f||c?.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==(f.printed.templateText??f.printed.text)||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n)
  ||!(current.visible(entity,{zones:['PLAY']})||require('./minion-copy').isCopiedProjection(entity))
  ||entity.tags.CARDTYPE!=='MINION'||entity.tags.ZONE!=='PLAY'||entity.tags.CONTROLLER!==ctx.playerId
  ||['SILENCED','DORMANT'].some(k=>activity.read(entity,k).value!==false))return null;
 const one=['shield','self-health','sanctify'].includes(rule),electron=rule==='magnetic-threshold',
  currentSlots=electron?[1,2,3,4]:one?[1]:[1,2],
  parameters=Object.fromEntries(currentSlots.map(n=>['TAG_SCRIPT_DATA_NUM_'+n,slots.read(entity,n).value]));
 if(!Object.values(parameters).every(integer)||!slots.unused(entity,currentSlots.length+1))return null;
 const rendered=c.text.replace(/\{(\d+)\}/g,(_,n)=>parameters['TAG_SCRIPT_DATA_NUM_'+(Number(n)+1)]);
 if([entity.tags.CARDTEXT,entity.cardText].some(t=>t!=null&&t!==c.text&&t!==rendered))return null;
 const portraits=rule==='shield'?portrait(ctx,cardFor):[];if(portraits.some(p=>!p))return null;
 if(electron){
  const {TAG_SCRIPT_DATA_NUM_1:remainingBefore,...stable}=parameters;
  if(parameters.TAG_SCRIPT_DATA_NUM_2!==2||remainingBefore<1||remainingBefore>2)return null;
  return {family:'native-recruit-cast',entityId:id(entity),cardId:cid,owner:ctx.playerId,rule,parameters:stable,
   pair:[parameters.TAG_SCRIPT_DATA_NUM_3,parameters.TAG_SCRIPT_DATA_NUM_4],portraits,remainingBefore};
 }
 const a=parameters.TAG_SCRIPT_DATA_NUM_1,h=parameters.TAG_SCRIPT_DATA_NUM_2;
 return {family:'native-recruit-cast',entityId:id(entity),cardId:cid,owner:ctx.playerId,rule,parameters,
  pair:rule==='self-health'?[0,a]:rule==='shield'?[a,portraits.length?a:0]:[a,h],portraits};
}
function electronRequests(ctx,bound,cardFor){
 const due=bound.remainingBefore===1,board=due?ctx.board.map(e=>({entityId:id(e),cardId:e.cardId,
  races:_reqDataCurrentEffectiveRaces().read(e,ctx,cardFor)?.races})):[],requests=[];
 if(board.some(e=>!e.races))return null;
 const api=sdkEndTurn().sdk(ctx),actor={entityId:bound.entityId,cardId:bound.cardId,scriptDataNum1:2-bound.remainingBefore},
  select=api.utils.hasCorrectTribe,magnetize=api.magnetize.magnetizeToTarget;
 // The pinned callback owns parity and quantity, while its donor IDs reflect
 // an older Moonsteel rule. Apply the current satellite separately below.
 try{
  api.utils.hasCorrectTribe=(target,_hero,race)=>race===api.engine.Race.MECH&&target.races.some(t=>t==='MECH'||t==='ALL');
  api.magnetize.magnetizeToTarget=targets=>requests.push(...targets.map(t=>t.entityId));
  api.mappings[bound.cardId].afterTavernSpellCast(actor,{board,hero:{},gameState:{}});
 }finally{api.utils.hasCorrectTribe=select;api.magnetize.magnetizeToTarget=magnetize;}
 return {remainingAfter:2-actor.scriptDataNum1%2,requests};
}
function projectElectron(ctx,entity,cardFor,{cards,random,skipMagneticNative,boundary}){
 const bound=inspect(ctx,entity,cardFor);if(!bound)return boundary('native-electron-current-counter-unobserved');
 const plan=electronRequests(ctx,bound,cardFor);if(!plan)return boundary('native-electron-current-recipient-type-unobserved');
 const satellite='BG34_Giant_610t',donor=cardFor(satellite),magnetic=require('./magnetic-effects');
 if(plan.requests.length&&(!magnetic.simpleMagnetic(donor)||donor.dbfId!==131462||donor.tags?.UNKNOWN_2787!==116246))
  return boundary('native-electron-satellite-definition-unbound');
 const draft=stateSemantics().makeSearchState(ctx),source=draft.board.find(e=>id(e)===bound.entityId),events=[],
  [attack,health]=bound.pair,current={...bound,remainingAfter:plan.remainingAfter,casts:1};
 source.scriptDataNum1=plan.remainingAfter;source.tags={...source.tags,TAG_SCRIPT_DATA_NUM_1:plan.remainingAfter};
 if(source.tags.CARDTEXT!=null)source.tags.CARDTEXT=facts[source.cardId].printed.templateText;
 if(source.cardText!=null)source.cardText=facts[source.cardId].printed.templateText;
 const result=reason=>({status:reason?'observation-boundary':'deterministic',nextState:draft,events,nativeCastSources:[current],
  ...(reason?{knownPrefix:true,reasons:[reason]}:{})});
 for(const hostId of plan.requests){
  const target=draft.board.find(e=>id(e)===hostId),binding=magnetic.bindingFor(draft,target,cardFor);
  if(!binding?.exact)return result('native-electron-magnetic-repeat-unobserved');
  const merged=magnetic.attach(draft,{hostId,attack,health,sourceCardId:satellite,sourceEntityId:bound.entityId},cardFor,
   {cards,random,nativeStats:!skipMagneticNative});
  if(!merged)return result('native-electron-magnetic-attachment-unobserved');
  if(merged.status==='random-branch')return merged;
  if(merged.status==='observation-boundary')return result(merged.reason);
  events.push(...magnetic.spellAttachmentEvents(merged,{sourceId:bound.entityId,sourceCardId:bound.cardId,target,attack,health}));
  if(skipMagneticNative)return result('guide-magnetic-native-callbacks-require-observation');
  if(merged.unpriced?.length)return result(merged.unpriced[0]);
  const callbacks=magnetic.unmodeledCallbacks(draft,cardFor,{copiesExact:merged.copiesExact&&merged.copiesKnown});
  if(callbacks.length)return result('guide-magnetic-callback-requires-observation:'+callbacks.map(e=>e.cardId).join(','));
 }
 return result();
}
function projectTargetedGemMission(ctx,entity,spell,targetId,cardFor,{cards,castInputEntityId}={}) {
  const empty = {status:'deterministic',nextState:ctx,events:[]};
  if ((ctx.clientBuild ?? ctx.game?.clientBuild) !== 260747 || ctx.mode !== 'solo' || id(entity) !== targetId) return empty;
  const boundary = reason => ({...empty,status:'observation-boundary',knownPrefix:true,reasons:[reason]});
  if (activity.read(entity,'SILENCED').value === true || activity.read(entity,'DORMANT').value === true) return empty;
  const bound = inspect(ctx,entity,cardFor);
  if (!bound) return boundary('thorn-witch-current-mission-unobserved');
  if (bound.remainingBefore === 0) return empty;
  if (spell?.projectionOnly || id(spell) !== castInputEntityId || spell?.tags?.CONTROLLER !== bound.owner
    || spell?.tags?.ZONE !== 'HAND' || require('./spell-trigger-source').spellTriggerSource(spell,cardFor) !== 'tavern')
    return boundary('thorn-witch-nonphysical-or-nontavern-cast-unconfirmed');

  const before = bound.qualityBefore;
  if (bound.remainingBefore === 1 && !targetedGemMission().qualityKnown(before)) return boundary('thorn-witch-current-gem-quality-unobserved');
  const api = sdkEndTurn().sdk({clientBuild:260747,mode:'solo'});
  const globalInfo = targetedGemMission().qualityKnown(before) ? {BloodGemAttackBonus:before.attack-1,BloodGemHealthBonus:before.health-1} : {};
  const actor = {entityId:id(entity),cardId:entity.cardId,scriptDataNum1:bound.remainingBefore};
  api.mappings[actor.cardId].onTavernSpellCast(actor,{target:actor,board:[actor],hero:{globalInfo},
    gameState:{phase:'recruit',allCards:cards}});
  const complete = actor.scriptDataNum1 === 0;
  const after = complete ? {attack:globalInfo.BloodGemAttackBonus+1,health:globalInfo.BloodGemHealthBonus+1} : null;
  if (complete && (after.attack-before.attack !== bound.parameters.attack || after.health-before.health !== bound.parameters.health))
    return boundary('thorn-witch-current-reward-differs-from-native');

  const draft = stateSemantics().makeSearchState(ctx);
  const currentSource = draft.board.find(row=>id(row)===actor.entityId);
  currentSource.scriptDataNum1 = actor.scriptDataNum1;
  currentSource.tags = {...currentSource.tags,TAG_SCRIPT_DATA_NUM_1:actor.scriptDataNum1,
    ...(complete?{USE_ALTERNATE_CARD_TEXT:1}:{})};
  if (complete) {
    require('./gem-quality-battlecry').projectHandSources(draft,before,after,recruitStamp(ctx),cardFor);
    draft.bloodGemStats = after;
    draft.globalInfo = {...draft.globalInfo,...globalInfo};
    draft.globalInfoKnownFields = [...new Set([...(draft.globalInfoKnownFields||[]),...Object.keys(globalInfo)])].sort();
  }
  return {status:'deterministic',nextState:draft,events:[],nativeCastSources:[{
    ...bound,remainingAfter:actor.scriptDataNum1,casts:1,
    ...(complete?{qualityAfter:after}:{}),
  }]};
}

const beastLayerKeys=['GoldrinnBuffAtk','GoldrinnBuffHealth'];
function isOssifier(cardId,cardFor){
 return /^BG37_110(?:_G)?$/.test(cardId)&&cardFor(cardId)?.clientBuild===260747;
}
function project(ctx,entity,spell,targetId,cardFor,{cards=null,random=null,skipMagneticNative=false,callbackPhase,castInputEntityId=null,castIndex=0}={}){
 if(endurer.IDS.has(entity.cardId))return endurer.project(ctx,entity,spell,targetId,cardFor,{cards,castInputEntityId,castIndex});
 if(targetedGemMission().IDS.has(entity.cardId))return projectTargetedGemMission(ctx,entity,spell,targetId,cardFor,{cards,castInputEntityId});
 const empty={status:'deterministic',nextState:ctx,events:[]},rule=rules[entity.cardId.replace(/_G$/,'')],
  source=require('./spell-trigger-source').spellTriggerSource(spell,cardFor),target=[...ctx.board,...ctx.shop||[]].find(e=>id(e)===targetId),
  boundary=reason=>({status:'observation-boundary',knownPrefix:true,nextState:ctx,events:[],reasons:[reason]});
 if(['shield','magnetic-threshold'].includes(rule)&&source==='ordinary'||['self-health','beast-layer','sanctify'].includes(rule)&&targetId!==id(entity)
  ||['murloc','naga'].includes(rule)&&!target)return empty;
 if(source==='unknown')return boundary('native-cast-spell-kind-unobserved');
 if(rule==='ossifier'){
  if(targetId!==id(entity)||!isOssifier(entity.cardId,cardFor))return empty;
  const charge=entity.tags?.TAG_SCRIPT_DATA_NUM_1;
  if(!integer(charge)||charge>3)return boundary('ossifier-current-charge-unobserved');
  if(!charge)return empty;
  const draft=stateSemantics().makeSearchState(ctx);
  const actor=draft.board.find(e=>id(e)===targetId);
  actor.tags.TAG_SCRIPT_DATA_NUM_1=actor.scriptDataNum1=charge-1;
  const count=Math.min(entity.cardId.endsWith('_G')?2:1,Math.max(0,draft.boardMax-draft.board.length));
  for(let i=0;i<count;i++){
   const tokenId=require('./planning-state').projectedEntityId(draft,`ossifier:${targetId}:${castIndex}:${i}`);
   draft.board.splice(draft.board.indexOf(actor)+1+i,0,{id:tokenId,cardId:'BG_ICC_026t',projectionOnly:true,
    tags:{ATK:1,HEALTH:1,CONTROLLER:ctx.playerId,ZONE:'PLAY',CARDTYPE:'MINION',CREATOR:targetId}});
  }
  draft.board.forEach((e,i)=>{e.tags.ZONE_POSITION=i+1;});
  return {status:'deterministic',nextState:draft,events:[],nativeCastSources:[{
   family:'native-recruit-cast',rule:'ossifier',entityId:targetId,cardId:entity.cardId,owner:ctx.playerId,
   casts:1,remainingBefore:charge,remainingAfter:charge-1,summoned:count,
  }]};
 }
 if(rule==='magnetic-threshold')return projectElectron(ctx,entity,cardFor,{cards,random,skipMagneticNative,boundary});
 let currentTribes,raceReinforcement;
 if(rule==='beast-layer'){
  const shop=ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION'),
   rows=[...ctx.board,...ctx.hand.filter(e=>e.tags.CARDTYPE==='MINION'),...shop];
  currentTribes=rows.map(e=>({entityId:id(e),races:_reqDataCurrentEffectiveRaces().read(e,ctx,cardFor)?.races}));
  if(currentTribes.some(row=>!row.races))return boundary('native-cast-recipient-current-tribe-unobserved');
  const beastIds=new Set(currentTribes.filter(row=>row.races.some(r=>r==='BEAST'||r==='ALL')).map(row=>row.entityId));
  raceReinforcement={globalKeys:beastLayerKeys,shopIds:shop.map(id).filter(entityId=>beastIds.has(entityId))};
 }
 if(['murloc','naga'].includes(rule)){
  const types=_reqDataCurrentEffectiveRaces().read(target,ctx,cardFor),required=rule==='murloc'?'MURLOC':'NAGA';
  if(!types)return boundary('native-cast-target-current-tribe-unobserved');
  if(!types.races.some(r=>r===required||r==='ALL'))return empty;
  const rows=[...ctx.board,...(rule==='murloc'?ctx.hand.filter(e=>e.tags.CARDTYPE==='MINION'):[]),
   ...(ctx.shop.includes(target)?[target]:[])];
  currentTribes=rows.map(e=>({entityId:id(e),races:_reqDataCurrentEffectiveRaces().read(e,ctx,cardFor)?.races}));
  if(currentTribes.some(r=>!r.races))return boundary('native-cast-recipient-current-tribe-unobserved');
 }
 if(['shield','sanctify'].includes(rule)&&ctx.board.some(e=>!require('../data/current-bonus-keywords').knowledge(e).divineShield))
  return boundary('native-cast-current-shields-unobserved');
 const bound=inspect(ctx,entity,cardFor);if(!bound)return boundary('native-cast-current-source-unobserved');
 const draft=stateSemantics().makeSearchState(ctx),r=sdkEndTurn().project(draft,draft.board.find(e=>id(e)===id(entity)),{
  cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,random,
  spellCast:{targetId,callbackPhase,spellCardId:spell.cardId,targetZone:ctx.shop.includes(target)?'SHOP':'BOARD',pair:bound.pair,currentTribes,raceReinforcement}});
 if(r.status==='random-branch')return r;
 if(r.status!=='modeled')return boundary(r.reason??'native-cast-callback-requires-observation');
 return {status:'deterministic',nextState:draft,nativeCastSources:[r.nativeGlobalGrowth
  ?{...bound,globalGrowth:r.nativeGlobalGrowth}:bound,...bound.portraits],events:r.events.map(e=>({...e,
  kind:e.lifetime==='until-next-turn'?'temporary-stats':e.zone==='hand'?'permanent-hand-stats':'permanent-stats',
  trigger:'native-recruit-cast'}))};
}
function verify(s,a,b,owner){
 if(s.rule===endurer.RULE)return endurer.verify(s,a,b,owner);
 if(s.rule===targetedGemMission().RULE)return targetedGemMission().verify(s,a,b,owner);
 if(![a,b].every(e=>e?.id===s.entityId&&e.cardId===s.cardId&&e.controller===owner&&e.zone==='PLAY'))return false;
 if(s.rule==='ossifier')return s.owner===owner&&[a,b].every(e=>e.cardType==='MINION'&&!e.silenced&&!e.dormant)
  &&slots.captured(a,1)===s.remainingBefore&&slots.captured(b,1)===s.remainingAfter
  &&s.remainingBefore-s.remainingAfter===s.casts;
 if(s.family==='native-cast-portrait')return s.cardId===PORTRAIT&&[a,b].every(e=>e.cardType==='BATTLEGROUND_TRINKET');
 return IDS.has(s.cardId)&&s.owner===owner&&[a,b].every(e=>e.cardType==='MINION'&&!e.silenced&&!e.dormant
  &&Object.entries(s.parameters).every(([k,n])=>slots.captured(e,Number(k.slice(-1)))===n))
  &&(s.rule!=='magnetic-threshold'||slots.captured(a,1)===s.remainingBefore&&slots.captured(b,1)===s.remainingAfter);
}
module.exports={IDS,inspect,portrait,project,verify,isOssifier};
