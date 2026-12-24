'use strict';
// This aura applies only to an actual Blood Gem cast from hand. Keep it out
// of the player's common gem strength used by generated/automatic gem casts.
const ID='BG30_MagicItem_943',DBF=117856,
 TEXT='获取一张热气球测绘员。从你手牌中使用的<b>鲜血宝石</b>使随从额外获得+{0}/+{1}。',
 current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),
 trinketMetadata=require('../data/current-trinket-script-metadata'),
 equal=require('node:util').isDeepStrictEqual,integer=n=>Number.isSafeInteger(n)&&n>=0;
const textMatches=(value,a,h)=>value==null||value===TEXT||value===TEXT.replace('{0}',String(a)).replace('{1}',String(h));
const sourceKeys=['CONTROLLER','ZONE','CARDTYPE','AURA','BACON_TRINKET','CARDTEXT','ADDITIONAL_HERO_POWER_INDEX','3919',...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];
function captureCurrent(e){return {id:e.id??e.entityId,cardId:e.cardId,cardText:e.cardText,
 ...Object.fromEntries([3,4,5,6].filter(n=>e['scriptDataNum'+n]!=null).map(n=>['scriptDataNum'+n,e['scriptDataNum'+n]])),
 tags:Object.fromEntries(sourceKeys.filter(k=>Object.hasOwn(e.tags||{},k)).map(k=>[k,e.tags[k]])),
 tagSnapshot:structuredClone(e.tagSnapshot),tagSources:Object.fromEntries(sourceKeys.filter(k=>e.tagSources?.[k]).map(k=>[k,structuredClone(e.tagSources[k])]))};}
function definitionMatches(c){return c?.id===ID&&c.dbfId===DBF&&c.type==='Battleground_trinket'&&c.set==='Battlegrounds'
 &&c.text===TEXT&&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===TEXT)&&c.tags?.AURA===1&&c.tags.BACON_TRINKET===1
 &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===(n<=2?6:null)
  &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+n]===(n<=2?6:null)));}
function combine(strength,sources){
 if(!strength||![strength.attack,strength.health].every(integer)||!Array.isArray(sources))return null;
 let attack=strength.attack,health=strength.health;
 for(const s of sources){
  const a=s.parameters?.TAG_SCRIPT_DATA_NUM_1,h=s.parameters?.TAG_SCRIPT_DATA_NUM_2;
  if(s.family!=='hand-blood-gem-strength'||s.cardId!==ID||s.dbfId!==DBF||s.ruleText!==TEXT
   ||![a,h].every(integer)||s.attackBonus!==a||s.healthBonus!==h)return null;
  attack+=a;health+=h;
 }
 return [attack,health].every(integer)?{attack,health}:null;
}
function inspect(ctx,cardFor){
 const rows=(ctx.trinkets||[]).filter(e=>e.cardId===ID),base=ctx.bloodGemStats,
  fail=()=>({status:'observation-boundary',reasons:['hand-blood-gem-portrait-current-source-unbound']});
 if(!base||![base.attack,base.health].every(integer))return fail();
 if(!rows.length)return {status:'known',strength:{attack:base.attack,health:base.health},sources:[]};
 const context=runtime.stamp(ctx),sources=[];
 if(!context||!definitionMatches(cardFor(ID)))return fail();
 for(const e of rows){
  const t=e.tags||{},entityId=e.id??e.entityId,a=slots.read(e,1).value,h=slots.read(e,2).value,containerMetadata=trinketMetadata.inspect(e);
  if(!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||t.CONTROLLER!==ctx.playerId||t.AURA!==1||t.BACON_TRINKET!==1
   ||sourceKeys.some(k=>Object.hasOwn(t,k)&&!current.currentTag(e,k))||![a,h].every(integer)
   ||!containerMetadata||!textMatches(t.CARDTEXT,a,h)||!textMatches(e.cardText,a,h)
   ||sources.some(s=>s.entityId===entityId))return fail();
  sources.push({family:'hand-blood-gem-strength',entityId,cardId:ID,dbfId:DBF,owner:ctx.playerId,zone:'PLAY',ruleText:TEXT,
   parameters:{TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h},containerMetadata,attackBonus:a,healthBonus:h,context});
 }
 const strength=combine(base,sources);return strength?{status:'known',strength,sources}:fail();
}
function verify(source,before,after,owner){
 const a=source.parameters?.TAG_SCRIPT_DATA_NUM_1,h=source.parameters?.TAG_SCRIPT_DATA_NUM_2;
 return !!combine({attack:0,health:0},[source])&&source.owner===owner&&source.zone==='PLAY'
  &&equal(runtime.stamp(source.context),source.context)&&source.context?.playerId===owner
  &&[before,after].every(e=>e?.id===source.entityId&&e.cardId===ID&&e.controller===owner&&e.zone==='PLAY'
   &&e.cardType==='BATTLEGROUND_TRINKET'&&e.trinketAura===1&&e.baconTrinket===1
   &&slots.captured(e,1)===a&&slots.captured(e,2)===h&&textMatches(e.cardText,a,h)
   &&currentObservationMatches(e,owner,a,h,source.containerMetadata));
}
function currentObservationMatches(row,owner,a,h,containerMetadata){
 const e=row.handGemObservation,t=e?.tags||{},metadata=trinketMetadata.inspect(e);
 return !!metadata&&e?.id===row.id&&e.cardId===ID&&t.CONTROLLER===owner&&t.AURA===1&&t.BACON_TRINKET===1
  &&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  &&sourceKeys.every(k=>!Object.hasOwn(t,k)||current.currentTag(e,k))
  &&slots.read(e,1).value===a&&slots.read(e,2).value===h&&textMatches(t.CARDTEXT,a,h)&&textMatches(e.cardText,a,h)
  &&equal(metadata,containerMetadata)
  &&[3,4,5,6].every(n=>(row.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===(t['TAG_SCRIPT_DATA_NUM_'+n]??null));
}
const memoByRandom=new WeakMap();
let _ss,_gss,_races,_sdk,_autoGem,_dragon;
const ss=()=>_ss??(_ss=require('./state-semantics'));
const gss=()=>_gss??(_gss=require('./guide-spell-source'));
const racesMod=()=>_races??(_races=require('../data/current-effective-races'));
const sdkMod=()=>_sdk??(_sdk=require('./sdk-end-turn'));
const autoGemMod=()=>_autoGem??(_autoGem=require('./automatic-gem-battlecry'));
const dragonMod=()=>_dragon??(_dragon=require('./played-dragon-growth'));
function cloneStatBounds(sb){
 const out={};
 for(const k in sb){
  if(!Object.hasOwn(sb,k))continue;
  const v=sb[k];
  if(v&&typeof v==='object'){
   let nested=false;
   for(const nk in v){if(Object.hasOwn(v,nk)&&v[nk]&&typeof v[nk]==='object'){nested=true;break;}}
   out[k]=nested?structuredClone(v):{...v};
  }else out[k]=v;
 }
 return out;
}
function cloneGemEntity(e){
 if(!e||typeof e!=='object')return e;
 const copy={...e};
 if(e.tags)copy.tags={...e.tags};
 if(e.statBounds)copy.statBounds=cloneStatBounds(e.statBounds);
 if(e.currentHistorySelfScalingLayer)copy.currentHistorySelfScalingLayer=structuredClone(e.currentHistorySelfScalingLayer);
 if(e.enchantments)copy.enchantments=e.enchantments.length?e.enchantments.slice():[];
 if(e.magneticAttachments)copy.magneticAttachments=e.magneticAttachments.length?e.magneticAttachments.map(m=>m&&typeof m==='object'?{...m}:m):[];
 return copy;
}
function cloneGemState(ctx,copyShop=false){
 const {makeSearchState,cloneSharingLive}=ss(),
  base=makeSearchState(ctx,{copyValues:false});
 base.board=base.board.map(cloneGemEntity);
 base.hand=base.hand.map(cloneGemEntity);
 base.shop=copyShop?base.shop.map(cloneGemEntity):base.shop.slice();
 base.trinkets=base.trinkets.map(cloneGemEntity);
 base.heroPowers=base.heroPowers.slice();
 if(base.bloodGemStats!=null)base.bloodGemStats={...base.bloodGemStats};
 if(base.lastTavernSpell!=null)base.lastTavernSpell={...base.lastTavernSpell};
 if(base.globalInfo!=null)base.globalInfo={...base.globalInfo};
 if(base.flags!=null)base.flags={...base.flags};
 for(const key of ['undeadPlayerBonus','shopRaceBuffs','deity','questEntities','questRewardEntities']){
  const v=base[key];
  if(v!=null)base[key]=Array.isArray(v)&&v.length===0?[]:cloneSharingLive(v);
 }
 return base;
}
const mutableTrinketTag=k=>/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(k)||k==='DORMANT'||k==='SILENCED';
function shallowEqualTags(a,b){
 if(a===b)return true;
 if(!a||!b)return false;
 const ka=Object.keys(a),kb=Object.keys(b);
 if(ka.length!==kb.length)return false;
 for(const k of ka)if(a[k]!==b[k])return false;
 return true;
}
function staticTrinketTagsMatch(tags,base){
 if(!tags||!base.tags)return !tags&&!base.tags;
 for(const k of base.staticKeys)if(tags[k]!==base.tags[k])return false;
 for(const k in tags)if(Object.hasOwn(tags,k)&&!base.staticSet.has(k)&&!mutableTrinketTag(k))return false;
 return true;
}
function buildGemMemoHeader(node){
 const baseTrinkets=(node.trinkets||[]).map(t=>{
  const staticKeys=Object.keys(t.tags||{}).filter(k=>!mutableTrinketTag(k)).sort();
  return {id:t.id??t.entityId,cardId:t.cardId,tags:t.tags||null,staticKeys,staticSet:new Set(staticKeys),
   staticTags:Object.fromEntries(staticKeys.map(k=>[k,t.tags[k]]))};
 });
 const heroPowers=(node.heroPowers||[]).map(h=>({id:h.id??h.entityId,cardId:h.cardId,tags:h.tags||null}));
 return {
  turn:node.turn??null,tier:node.tier??null,maxTavernTier:node.maxTavernTier??null,
  availableRacesRef:node.availableRaces??null,
  typeModifiersRef:node.typeModifiers??null,
  availableRacesJson:JSON.stringify(node.availableRaces??null),
  typeModifiersJson:JSON.stringify(node.typeModifiers??null),
  baseTrinkets,heroPowers,
  prefix:JSON.stringify([node.turn??null,node.tier??null,node.maxTavernTier??null,
   node.availableRaces??null,node.typeModifiers??null,
   baseTrinkets.map(b=>[b.id,b.cardId,b.staticTags]),
   heroPowers.map(h=>[h.id,h.cardId,h.tags])])+'|'
 };
}
function headerMatches(ctx,header){
 if(!header||(ctx.turn??null)!==header.turn||(ctx.tier??null)!==header.tier||(ctx.maxTavernTier??null)!==header.maxTavernTier)return false;
 const trinkets=ctx.trinkets||[],powers=ctx.heroPowers||[];
 if(trinkets.length!==header.baseTrinkets.length||powers.length!==header.heroPowers.length)return false;
 for(let i=0;i<trinkets.length;i++){
  const t=trinkets[i],b=header.baseTrinkets[i];
  if((t.id??t.entityId)!==b.id||t.cardId!==b.cardId||!staticTrinketTagsMatch(t.tags,b))return false;
 }
 for(let i=0;i<powers.length;i++){
  const h=powers[i],b=header.heroPowers[i];
  if((h.id??h.entityId)!==b.id||h.cardId!==b.cardId||!shallowEqualTags(h.tags,b.tags))return false;
 }
 return ((ctx.availableRaces??null)===header.availableRacesRef||JSON.stringify(ctx.availableRaces??null)===header.availableRacesJson)
  &&((ctx.typeModifiers??null)===header.typeModifiersRef||JSON.stringify(ctx.typeModifiers??null)===header.typeModifiersJson);
}
function gemCastStateKey(ctx,targetId,sourceId,strength,races,header=null,matched=null){
 const packRows=rows=>(rows||[]).map(e=>[e.id??e.entityId,e.cardId,e.tags,e.statBounds??null,
  e.currentHistorySelfScalingLayer??null,e.magneticAttachments??null,
  (e.enchantments||[]).map(m=>[m.entityId??m.id??null,m.cardId,m.originEntityId??null,m.tagScriptDataNum1??null,m.tagScriptDataNum2??null])]);
 if(matched===null?headerMatches(ctx,header):matched){
  return header.prefix+JSON.stringify([targetId,sourceId,strength.attack,strength.health,races,
   ctx.bloodGemStats??null,ctx.undeadPlayerBonus??null,ctx.deity??null,ctx.lastTavernSpell??null,
   ctx.globalInfo??null,ctx.flags??null,ctx.questEntities??null,ctx.questRewardEntities??null,
   (ctx.trinkets||[]).map(t=>[t.id??t.entityId,t.cardId,t.scriptDataNum1??null,t.scriptDataNum2??null,
    t.tags?.TAG_SCRIPT_DATA_NUM_1??null,t.tags?.TAG_SCRIPT_DATA_NUM_2??null,
    t.tags?.TAG_SCRIPT_DATA_NUM_3??null,t.tags?.TAG_SCRIPT_DATA_NUM_4??null,
    t.tags?.TAG_SCRIPT_DATA_NUM_5??null,t.tags?.TAG_SCRIPT_DATA_NUM_6??null,
    t.tags?.DORMANT??null,t.tags?.SILENCED??null]),
   packRows(ctx.board),packRows(ctx.hand)]);
 }
 return JSON.stringify([targetId,sourceId,strength.attack,strength.health,races,
  ctx.turn??null,ctx.tier??null,ctx.maxTavernTier??null,ctx.availableRaces??null,
  ctx.bloodGemStats??null,ctx.undeadPlayerBonus??null,ctx.typeModifiers??null,ctx.deity??null,ctx.lastTavernSpell??null,
  ctx.globalInfo??null,ctx.flags??null,ctx.questEntities??null,ctx.questRewardEntities??null,
  (ctx.trinkets||[]).map(t=>[t.id??t.entityId,t.cardId,t.scriptDataNum1??null,t.scriptDataNum2??null,t.tags]),
  (ctx.heroPowers||[]).map(h=>[h.id??h.entityId,h.cardId,h.tags]),
  packRows(ctx.board),packRows(ctx.hand)]);
}
function cloneProjectResult(entry){
 const {cloneSharingLive}=ss();
 return {...entry,nextState:cloneGemState(entry.nextState),
  events:Array.isArray(entry.events)&&entry.events.length===0?[]:cloneSharingLive(entry.events),
  ...(entry.reasons?{reasons:[...entry.reasons]}:{}),
  gemPrimarySource:cloneSharingLive(entry.gemPrimarySource)};
}
function project(ctx,effect,targetId,spell,cardFor,{cards=null,random=null}={}){
 const reject=reason=>({status:'observation-boundary',reasons:[reason]}),
  source=(ctx.hand||[]).find(e=>(e.id??e.entityId)===(spell?.id??spell?.entityId)&&e.cardId===spell?.cardId),
  bound=inspect(ctx,cardFor),base=ctx.bloodGemStats;
 if(bound.status!=='known')return bound;
 const binding=source&&gss().inspectBloodGemSource(source,cardFor,ctx.playerId,base,bound,
  {context:ctx,projection:ctx.flags?.gemQualityHandSources?.[source.id??source.entityId]});
 if(!binding)return reject('guide-blood-gem-current-primary-unbound');
 const strengthUsed=binding.handStrength??binding.strength;
 const shopTarget=effect.allowTavernTarget===true&&(ctx.shop||[]).find(e=>(e.id??e.entityId)===targetId
  &&e.tags?.CONTROLLER===ctx.botPlayerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'),
  target=shopTarget||(ctx.board||[]).find(e=>(e.id??e.entityId)===targetId);
 if(!target)return reject('blood-gem-current-target-unobserved');
 const races=racesMod().read(target,ctx,cardFor)?.races??null;
 const activeRandom=random??effect.heldGemRandom??ctx.heldGemRandom,memo=activeRandom?memoByRandom.get(activeRandom):null,
  memoMap=memo?.map??memo,
  sourceId=source.id??source.entityId,startOffset=activeRandom?.offset??0,
  canMemo=!!(!shopTarget&&memoMap&&Array.isArray(activeRandom?.choices)&&Number.isInteger(startOffset)&&startOffset>=0);
 let prefixKey=canMemo&&startOffset<activeRandom.choices.length
  ?gemCastStateKey(ctx,targetId,sourceId,strengthUsed,races,memo?.header??null):null;
 if(prefixKey){
  const entries=memoMap.get(prefixKey);
  if(entries){
   for(const entry of entries){
    if(startOffset+entry.consumedSlice.length<=activeRandom.choices.length
      &&entry.consumedSlice.every((v,idx)=>activeRandom.choices[startOffset+idx]===v)){
     activeRandom.offset=startOffset+entry.consumedSlice.length;
     return cloneProjectResult(entry.output);
    }
   }
  }
 }
 const next=cloneGemState(ctx,!!shopTarget),
  result=sdkMod().project(next,source,{cards:cards??autoGemMod().forCardFunction(cardFor),
   projectedOrder:true,random:activeRandom,
   primaryGem:{targetId,targetZone:shopTarget?'SHOP':'BOARD',handPair:strengthUsed,currentTribes:races}});
 if(result.status==='random-branch')return result;
 if(result.status!=='modeled'&&!(result.status==='observation-boundary'&&result.knownPrefix&&result.nextState))
  return reject(result.reason??result.reasons?.[0]??'held-blood-gem-native-unobserved');
 const events=(result.events||[]).map(event=>({...event,
  kind:event.kind??(event.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats'),
  sourceEntityId:event.sourceEntityId??(source.id??source.entityId),sourceCardId:event.sourceCardId??source.cardId})),
  primary=result.primaryGemPrimary;
 if(primary){
  const zone=shopTarget?'shop':'board',index=events.findIndex(event=>event.targetId===primary.targetId&&(event.zone??'board')===zone
   &&(event.lifetime??'permanent')==='permanent'&&Number.isFinite(event.attack)&&Number.isFinite(event.health));
  // Only the SDK's actual first root operation owns primary lifetime metadata.
  // The remaining native delta retains recursive gems and stat listeners.
  if(index>=0||primary.attack===0&&primary.health===0){
   if(index>=0)events[index]={...events[index],attack:events[index].attack-primary.attack,health:events[index].health-primary.health};
   events.unshift({kind:shopTarget?'permanent-shop-stats':'permanent-stats',zone,targetId:primary.targetId,attack:primary.attack,health:primary.health,lifetime:'permanent',
    sourceEntityId:primary.sourceEntityId,sourceCardId:primary.sourceCardId,primarySpellEffect:true,trigger:'native-held-blood-gem-primary'});
  }
 }
 const reasons=[...new Set([...(result.reasons||[]),...(result.reason?[result.reason]:[]),...(result.unpriced||[]),
  ...(next.flags?.nativeThresholdObservationRequired?['threshold-shield-one-shot-state-unobserved']:[]),
  ...(next.flags?.nativeStatQuestObservationRequired?['native-stat-quest-state-unobserved']:[])])],
  partial=result.status==='observation-boundary'||reasons.length>0,
  questPrefix=result.status==='modeled'&&!!primary&&!!next.flags?.nativeStatQuestObservationRequired
   &&reasons.every(reason=>reason==='native-stat-quest-state-unobserved'||reason.startsWith('native-stat-quest-current-state-unobserved:'));
 const output={status:partial?'observation-boundary':'deterministic',nextState:result.nextState??next,events,
  ...(partial?{knownPrefix:true,reasons}:{}),
  ...(result.knownPrefix||questPrefix?{nativeHeldGemPrefix:true}:{}),gemPrimarySource:binding,implementation:result.implementation};
 if(canMemo&&activeRandom.offset>startOffset&&output.nextState){
  if(!prefixKey)prefixKey=gemCastStateKey(ctx,targetId,sourceId,strengthUsed,races,memo?.header??null);
  const consumedSlice=activeRandom.choices.slice(startOffset,activeRandom.offset);
  let entries=memoMap.get(prefixKey);if(!entries){entries=[];memoMap.set(prefixKey,entries);}
  entries.push({consumedSlice,output:cloneProjectResult(output)});
 }
 return output;
}
function needsNative(node,candidate){
 const action=candidate.action,expected=action?.guideSpellExpected,count=expected?.requestedCastCount??expected?.castCount;
 return !candidate.heldGemNativeBound&&action?.kind==='play'&&require('../data/blood-gem-family').isGem(action.cardId)
  &&expected?.scope==='known-prefix-only'&&Number.isSafeInteger(count)&&count>=1&&count<=32
  &&expected.sources?.some(source=>source.family==='blood-gem-primary'&&source.entityId===action.entityId&&source.cardId===action.cardId);
}
function complete(node,candidate,options,transition){
 const heldGemCastMemo={map:new Map(),header:buildGemMemoHeader(node)};
 return dragonMod().complete(node,candidate,options,(ctx,bound)=>{
  const random=bound.playedDragonRandom;
  if(random)memoByRandom.set(random,heldGemCastMemo);
  try{return transition({...ctx,...(random?{heldGemRandom:random}:{})},
   {...bound,heldGemNativeBound:true,...(random?{terminal:false,terminalForState:()=>false}:{})},options);
  }catch(error){if(!error.sdkBoundary)throw error;
   return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}
    :{status:'observation-boundary',reason:error.message};}
 },null,[{family:'held-blood-gem-native',entityId:candidate.action.entityId,cardId:candidate.action.cardId}]);
}
module.exports={ID,inspect,combine,verify,definitionMatches,captureCurrent,project,needsNative,complete};
