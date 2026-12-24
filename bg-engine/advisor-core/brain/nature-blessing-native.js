'use strict';
const _reqNatureBlessing = () => require('./nature-blessing');
const _modDataCardCatalog = require('../data/card-catalog.json');
const { seasonCardData } = require('../data/season-card-data');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e.id??e.entityId,
 current=require('../data/current-visible-state'),activity=require('../data/current-activity');
const reject=reason=>({status:'observation-boundary',reasons:[reason]});
function callbackInputsObserved(state){
 const rules=require('../data/spell-siphon-rules');
 for(const unit of [...state.board||[],...state.hand||[]].filter(e=>e.tags?.CARDTYPE==='MINION')){
  const silenced=activity.read(unit,'SILENCED').value,dormant=activity.read(unit,'DORMANT').value;
  if(silenced===null||dormant===null||!Array.isArray(unit.enchantments))return false;
  if(silenced||dormant)continue;
  for(const key of ['ATK','HEALTH','HAS_DARK_GIFT','AURA','DARK_GIFT_ENTITY','COPIED_FROM_ENTITY_ID'])
   if(unit.tags[key]!=null&&!current.currentTag(unit,key))return false;
  for(const mark of unit.enchantments){const rule=rules.RULES[mark.cardId];
   if(!rule&&mark.sourceTags?.IS_NIGHTMARE_BONUS!==1)continue;
   const e={id:mark.entityId,cardId:mark.cardId,tags:mark.sourceTags,tagSnapshot:mark.tagSnapshot,tagSources:mark.tagSources,memoryScriptSlots:mark.memoryScriptSlots,live:mark.live};
   if(!e.tags||Object.keys(e.tags).some(key=>!current.currentTag(e,key)))return false;
   if(rule&&mark.cardText!=null&&![rules.text(rule.amount),rules.text(rule.amount).replace('{1}',String(mark.tagScriptDataNum2))]
    .some(t=>plain(t)===plain(mark.cardText)))return false;
  }
 }
 return true;
}
function recipientDefinitions(clientBuild){
 return seasonCardData(clientBuild)?.catalog.records??_modDataCardCatalog.records;
}
function minionDefinitionMatches(cardId,c,f){
 return c?.id===cardId&&c.type==='Minion'&&c.set==='Battlegrounds'&&c.dbfId===f?.identity.dbfId
  &&Array.isArray(c.races)&&Array.isArray(f.printed.races)&&JSON.stringify(c.races.map(normalize))===JSON.stringify(f.printed.races.map(normalize));
}
function inspect(state,effect,targetId,spell,cardFor){
 if(!state.gameId||typeof state.gameId!=='string'||!integer(state.turn)||state.phase!=='recruit'
  ||state.flags?.natureBlessingReceiptRequired!=null)return reject('nature-current-context-or-prior-cast-unobserved');
 if(!definitionsBound(cardFor)
  ||effect?.kind!=='tribe-current-minions-stats'||effect.duration!=='permanent')return reject('nature-primary-current-definition-unbound');
 if(!callbackInputsObserved(state))return reject('nature-current-callback-inputs-unobserved');
 if(![...(state.board||[]),...(state.shop||[])].some(e=>id(e)===targetId))return reject('nature-native-target-zone-unmodeled');
 const catalog=recipientDefinitions(state.clientBuild??state.game?.clientBuild);
 for(const e of [...state.board||[],...state.shop||[],...state.hand||[]]){
  const c=cardFor(e.cardId),f=catalog[e.cardId];
  if(e.tags?.CARDTYPE==='MINION'||c?.type==='Minion'||f?.printed.type==='MINION')
   if(e.tags?.CARDTYPE!=='MINION'||!minionDefinitionMatches(e.cardId,c,f))return reject('nature-current-recipient-definition-unbound');
 }
 const selected=_reqNatureBlessing().choose({source:spell,sourcePurchaseCost:null,targets:[targetId],ctx:state,
  brain:{card:cardFor},profile:{effect},allowZeroPrimary:true,allowUnownedPrimary:true});
 if(!selected.supported)return reject('nature-current-selection-unbound:'+selected.reason);
 // The shared guide dispatcher owns repeat eligibility, count and order.
 const rows=[...selected.audit.ownedCurrentRecipients,...selected.audit.unownedCurrentRecipients].sort((a,b)=>a.entityId-b.entityId);
 for(const r of rows){const unit=(state[r.zone]||[]).find(e=>id(e)===r.entityId),t=unit?.tags||{},
   damage=require('./minion-copy').currentDamage(unit);
  if(!unit||![t.ATK,t.HEALTH,t.ATK+r.attack,t.HEALTH+r.health].every(integer)
   ||!['ATK','HEALTH'].every(k=>current.currentTag(unit,k))||!integer(damage)||damage>=t.HEALTH)
   return reject('nature-current-recipient-stats-unobserved');
  if(!Array.isArray(unit.enchantments))return reject('nature-current-attachment-inventory-unobserved');
  const prior=unit.enchantments.filter(e=>e.cardId==='BG28_845e').map(e=>markState(e,state.playerId,r.entityId));
  if(prior.some(e=>!e))return reject('nature-existing-primary-attachment-unobserved');
  r.priorMarks=prior.sort((a,b)=>a.id-b.id);
  r.before={attack:t.ATK,health:t.HEALTH,damage};
 }
 return {status:'bound',gameId:state.gameId,turn:state.turn,phase:state.phase,owner:state.playerId,shopOwner:state.botPlayerId,
  sourceEntityId:id(spell),selectedTargetId:targetId,selectedRace:selected.audit.selectedRace,rows,
  selectedRaces:selected.audit.selectedRaces,portraitBinding:selected.audit.portraitBinding,
  typeRoster:selected.audit.typeRoster,
  attack:effect.attack,health:effect.health,castCount:1,scope:'current-primary/sdk-type-intersection/current-bound-portrait-hand; prior-marks-are-owned-baseline; shared-friendly-repeat; future-shop-and-other-repeat-modifiers-unmodeled'};
}
function apply(state,effect,{spell,cardFor,cards}={}){
 const expected=effect.natureSelection;
 if(expected?.status!=='bound'||state.gameId!==expected.gameId||state.turn!==expected.turn||state.phase!==expected.phase
  ||state.playerId!==expected.owner||state.botPlayerId!==expected.shopOwner||effect.attack!==expected.attack||effect.health!==expected.health)
  return reject('nature-primary-selection-contract-unbound');
 for(const zone of ['board','shop','hand']){
  const rows=expected.rows.filter(r=>r.zone===zone);
  if(rows.some(r=>(state[zone]||[]).filter(e=>id(e)===r.entityId&&e.cardId===r.cardId&&e.tags?.CONTROLLER===r.controller
   &&e.tags.ZONE===(zone==='hand'?'HAND':'PLAY')&&e.tags.CARDTYPE==='MINION').length!==1))return reject('nature-primary-recipient-set-changed');
 }
 const statOperations=['board','shop'].flatMap(zone=>(state[zone]||[]).flatMap(entity=>{
   const row=expected.rows.find(r=>r.zone===zone&&r.entityId===id(entity));
   return row?[{targetId:row.entityId,targetZone:zone==='board'?'BOARD':'SHOP',attack:row.attack,health:row.health}]:[];
  })),result=require('./hand-keyword-primary').projectNative(state,effect,null,spell,cardFor,
   {cards,stats:true,applyKeyword:false,statOperations});
 if(!result.nextState)return result;
 const next={...result.nextState},events=(result.events||[]).map(event=>{
  if(!event.primarySpellEffect)return event;
  const row=expected.rows.find(r=>r.entityId===event.targetId&&r.zone===event.zone);
  return {...event,kind:event.zone==='shop'?'permanent-shop-stats':'permanent-stats',targetCardId:row.cardId,
   trigger:'nature-current-primary'};
 });
 // The fixed Portrait suffix assigns held stats directly after board/shop
 // modifyStats. It does not fire another stat callback for the hand primary.
 const heldRows=expected.rows.filter(row=>row.zone==='hand');
 if(heldRows.some(row=>!(next.hand||[]).some(e=>id(e)===row.entityId&&e.cardId===row.cardId)))
  return reject('nature-primary-hand-recipient-requires-observation');
 next.hand=(next.hand||[]).map(entity=>{
  const row=heldRows.find(r=>r.entityId===id(entity));if(!row)return entity;
  if(![entity.tags?.ATK,entity.tags?.HEALTH,entity.tags.ATK+row.attack,entity.tags.HEALTH+row.health].every(integer))return null;
  events.push({kind:'permanent-stats',zone:'hand',targetId:row.entityId,targetCardId:row.cardId,
   attack:row.attack,health:row.health,sourceEntityId:expected.sourceEntityId,sourceCardId:'BG28_845',
   primarySpellEffect:true,trigger:'nature-current-primary'});
  return {...entity,tags:{...entity.tags,ATK:entity.tags.ATK+row.attack,HEALTH:entity.tags.HEALTH+row.health}};
 });
 if(next.hand.some(e=>e===null))return reject('nature-primary-recipient-stats-changed');
 return {...result,nextState:next,events};
}
function decorate(result,selection){
 if(!result.nextState)return result;
 const castCount=result.castCount??1;
 if(!Number.isSafeInteger(castCount)||castCount<1||castCount>32)return reject('nature-repeated-primary-count-unmodeled');
 return {...result,natureRecipients:{...structuredClone(selection),castCount},shopPlayerId:selection.shopOwner,
  nextState:{...result.nextState,flags:{...result.nextState.flags,natureBlessingReceiptRequired:selection.sourceEntityId}}};
}
const plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),normalize=r=>r==='MECHANICAL'?'MECH':r==='QUILLBOAR'?'QUILBOAR':r;
function definitionsBound(cardFor){
 if(typeof cardFor!=='function'||!_reqNatureBlessing().definitionMatches(cardFor('BG28_845')))return false;
 const e=cardFor('BG28_845e');
 return e?.id==='BG28_845e'&&e.dbfId===104474&&e.type==='Enchantment'&&e.set==='Battlegrounds'&&plain(e.text)==='+{0}/+{1}。'
  &&[0,0,null,null,null,null].every((n,i)=>(e.scriptNums?.[i]??null)===n
    &&(e.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||e.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===n));
}
// Normalize current accumulated marks to the existing magnetic attachment
// delta reader. Old totals are baseline, never another award from this cast.
function markState(mark,owner,attached){
 const raw=mark?.sourceTags?{id:mark.entityId,cardId:mark.cardId,tags:mark.sourceTags,
  tagSnapshot:mark.tagSnapshot,tagSources:mark.tagSources,memoryScriptSlots:mark.memoryScriptSlots,live:mark.live,cardText:mark.cardText}:mark,t=raw?.tags||{},
  keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'],
  attack=t.TAG_SCRIPT_DATA_NUM_1,health=t.TAG_SCRIPT_DATA_NUM_2,
  texts=['+{0}/+{1}。',`+${attack}/+${health}。`];
 if(raw?.cardId!=='BG28_845e'||!integer(raw.id)||raw.id<=0||t.ENTITY_ID!==raw.id||t.CONTROLLER!==owner
  ||!integer(t.ATTACHED)||t.ATTACHED<=0||attached!=null&&t.ATTACHED!==attached
  ||![t.CREATOR,t.CREATOR_DBID].every(n=>integer(n)&&n>0)||![attack,health].every(integer)
  ||!current.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})||keys.some(k=>!current.currentTag(raw,k))
  ||!_reqDataCurrentScriptSlots().unused(raw,3)
  ||t.CARDTEXT!=null&&(!current.currentTag(raw,'CARDTEXT')||!texts.includes(plain(t.CARDTEXT)))
  ||raw.cardText!=null&&!texts.includes(plain(raw.cardText)))return null;
 return {id:raw.id,cardId:raw.cardId,cardType:t.CARDTYPE,controller:t.CONTROLLER,zone:t.ZONE,
  creator:t.CREATOR,creatorDbf:t.CREATOR_DBID,attached:t.ATTACHED,
  scriptData:{TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health}};
}
function capture(state,action,cardFor){
 const owner=state.humanPlayer?.()?.playerId,shopOwner=state.botPlayer?.()?.playerId,entities=[...state.entities.values()],rawSource=state.entities.get(action.entityId),
  e=state.currentEntity?.(rawSource)??rawSource,numbers=e&&current.memoryNumberView(e),
  catalog=recipientDefinitions(state.parser?.clientBuild),source=e?{id:id(e),cardId:e.cardId,tags:structuredClone(e.tags),cardText:e.cardText??null,
   tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:structuredClone(e.tagSources??{}),...(e.memoryScriptSlots?{memoryScriptSlots:structuredClone(e.memoryScriptSlots)}:{}),...(numbers?{live:numbers}:{})}:null;
 const ctx=runtimeContext(state,cardFor),portrait=_reqNatureBlessing().portraitBinding({playerId:owner,
  trinkets:entities.filter(e=>e.tags?.CARDTYPE==='BATTLEGROUND_TRINKET')},cardFor);
 const roster=entities.filter(e=>e.tags?.CARDTYPE==='MINION'&&(e.tags.ZONE==='PLAY'&&[owner,shopOwner].includes(e.tags.CONTROLLER)
  ||portrait&&e.tags.ZONE==='HAND'&&e.tags.CONTROLLER===owner)).map(e=>{
  const c=cardFor?.(e.cardId),facts=catalog[e.cardId],printedRaces=c?.races?.map(normalize),t=e.tags,
   effective=ctx&&require('../data/current-effective-races').read({...e,enchantments:state.enchantmentsOn(id(e))},ctx,cardFor),
   races=effective?.races.map(normalize),
   observed=minionDefinitionMatches(e.cardId,c,facts)&&Array.isArray(races)
    &&['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH'].every(k=>current.currentTag(e,k))
    &&(t.CARDRACE==null||current.currentTag(e,'CARDRACE')&&(t.CARDRACE===c.tags?.CARDRACE||printedRaces.includes(normalize(t.CARDRACE))))
    &&(t.CARDRACE2==null||current.currentTag(e,'CARDRACE2')&&(t.CARDRACE2===c.tags?.CARDRACE2||printedRaces.includes(normalize(t.CARDRACE2))));
  return {entityId:id(e),cardId:e.cardId,controller:t.CONTROLLER,zone:t.ZONE==='HAND'?'hand':t.CONTROLLER===owner?'board':'shop',attack:t.ATK,health:t.HEALTH,
   damage:require('./minion-copy').currentDamage(e),races:races??null,modifier:effective?.modifier??null,dbfId:c?.dbfId??null,dormant:activity.read(e,'DORMANT').value,observed,
   statSources:structuredClone(Object.fromEntries(['ATK','HEALTH'].filter(k=>e.tagSources?.[k]).map(k=>[k,e.tagSources[k]])))};
 }).sort((a,b)=>a.entityId-b.entityId);
 const marks=entities.filter(e=>e.cardId==='BG28_845e').map(e=>state.currentEntity?.(e)??e).map(e=>{const numbers=current.memoryNumberView(e);return {id:id(e),cardId:e.cardId,tags:structuredClone(e.tags),cardText:e.cardText??null,
  tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:structuredClone(e.tagSources??{}),...(e.memoryScriptSlots?{memoryScriptSlots:structuredClone(e.memoryScriptSlots)}:{}),...(numbers?{live:numbers}:{})};});
 const callbackRoster=ctx?[...ctx.board,...ctx.hand].filter(e=>e.tags.CARDTYPE==='MINION')
  .map(e=>[id(e),e.cardId,e.tags.CONTROLLER,e.tags.ZONE,activity.read(e,'SILENCED').value,activity.read(e,'DORMANT').value]).sort((a,b)=>a[0]-b[0]):null;
 return {definitionsBound:definitionsBound(cardFor),callbackInputsObserved:!!ctx&&callbackInputsObserved(ctx),callbackRoster,portraitBinding:portrait||null,
  portraitUnbound:portrait===null,gameId:state.gameId,turn:state.turn,phase:state.phase,owner,shopOwner,
  watermark:state.parser?.lineNumber??null,source,roster,marks};
}
function verify(x,b,a,source){
 if(x?.status!=='bound'||!Number.isSafeInteger(x.castCount)||x.castCount<1||x.castCount>32||source?.cardId!=='BG28_845'||source.effectKind!=='tribe-current-minions-stats'
  ||source.entityId!==x.sourceEntityId||source.owner!==x.owner||source.attack!==x.attack||source.health!==x.health
  ||![x.attack,x.health].every(integer)||!Array.isArray(x.rows)||!x.rows.length
  ||new Set(x.rows.map(r=>r.entityId)).size!==x.rows.length)return false;
 for(const p of [b,a]){
  if(!p?.definitionsBound||p.portraitUnbound||JSON.stringify(p.portraitBinding??null)!==JSON.stringify(x.portraitBinding??null)
   ||p.callbackInputsObserved!==true||!Array.isArray(p.callbackRoster)||p.gameId!==x.gameId||p.turn!==x.turn||p.phase!=='recruit'||p.phase!==x.phase
   ||p.owner!==x.owner||p.shopOwner!==x.shopOwner||!integer(p.watermark)||!Array.isArray(p.roster)||!Array.isArray(p.marks)
   ||new Set(p.roster.map(r=>r.entityId)).size!==p.roster.length||p.roster.some(r=>!r.observed||!integer(r.entityId)||r.entityId<=0||!Array.isArray(r.races)))return false;
  const s=p.source,t=s?.tags;
  if(s?.id!==x.sourceEntityId||s.cardId!=='BG28_845'||t?.CONTROLLER!==x.owner||!['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)
   ||!['CONTROLLER','ZONE','CARDTYPE','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].every(k=>current.currentTag(s,k))
   ||t.TAG_SCRIPT_DATA_NUM_1!==x.attack||t.TAG_SCRIPT_DATA_NUM_2!==x.health||!_reqDataCurrentScriptSlots().unused(s,3))return false;
  const text=require('../data/tavern-spell-mechanisms.json').rules.BG28_845.sourceText,allowed=[plain(text),plain(text).replaceAll('{0}',String(x.attack)).replaceAll('{1}',String(x.health))];
  if(t.CARDTEXT!=null&&(!current.currentTag(s,'CARDTEXT')||!allowed.includes(plain(t.CARDTEXT)))||s.cardText!=null&&!allowed.includes(plain(s.cardText)))return false;
 }
 if(b.source.tags.ZONE!=='HAND'||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(a.source.tags.ZONE)||a.watermark<b.watermark)return false;
 if(JSON.stringify(b.callbackRoster)!==JSON.stringify(a.callbackRoster))return false;
 const identity=r=>JSON.stringify([r.entityId,r.cardId,r.controller,r.zone,r.dbfId,r.races,r.modifier??null,r.dormant]);
 if(b.roster.length!==a.roster.length||b.roster.some((r,i)=>identity(r)!==identity(a.roster[i])))return false;
 if(x.typeRoster&&JSON.stringify(x.typeRoster)!==JSON.stringify(b.roster.map(r=>({entityId:r.entityId,cardId:r.cardId,races:r.races,modifier:r.modifier}))))return false;
 const selected=b.roster.find(r=>r.entityId===x.selectedTargetId);
 if(!selected||selected.dormant!==false||selected.races.slice().sort().join('+')!==x.selectedRace
  ||x.selectedRaces&&JSON.stringify(selected.races.slice().sort())!==JSON.stringify(x.selectedRaces))return false;
 const cardFor=id=>({races:b.roster.find(r=>r.cardId===id)?.races}),matching=b.roster.map(r=>({row:r,
  matches:_reqNatureBlessing().sharesTypes(r,selected,cardFor,r.races,selected.races)}));
 if(matching.some(r=>r.matches===null||r.matches&&r.row.dormant===null))return false;
 const matched=matching.filter(r=>r.matches&&r.row.dormant===false).map(r=>r.row),ids=matched.map(r=>r.entityId);
 if(ids.length!==x.rows.length||x.rows.some(r=>!ids.includes(r.entityId)))return false;
 for(const row of x.rows){const old=matched.find(r=>r.entityId===row.entityId),next=a.roster.find(r=>r.entityId===row.entityId);
  if(row.cardId!==old.cardId||row.controller!==old.controller||row.zone!==old.zone||row.attack!==x.attack||row.health!==x.health
   ||row.before?.attack!==old.attack||row.before?.health!==old.health||row.before?.damage!==old.damage
   ||![old.attack,old.health,next.attack,next.health,old.damage,next.damage].every(integer)
   ||next.attack<old.attack+x.attack*x.castCount||next.health<old.health+x.health*x.castCount||old.damage!==next.damage)return false;
 }
 const oldIds=new Set(b.marks.map(m=>m.id)),fresh=a.marks.filter(m=>!oldIds.has(m.id));
 if(new Set(a.marks.map(m=>m.id)).size!==a.marks.length||fresh.some(m=>!ids.includes(m.tags.ATTACHED)||m.tags.ZONE!=='PLAY'))return false;
 const freshTag=(mark,k)=>_reqDataCurrentScriptSlots().currentUpdate(mark,k,b.watermark,a.watermark);
 for(const row of x.rows){
  const previous=b.marks.filter(m=>m.tags.ZONE==='PLAY'&&m.tags.ATTACHED===row.entityId).map(m=>markState(m,x.owner,row.entityId));
  if(previous.some(m=>!m)||JSON.stringify(previous.sort((a,b)=>a.id-b.id))!==JSON.stringify(row.priorMarks??[]))return false;
  const afterRaw=a.marks.filter(m=>m.tags.ZONE==='PLAY'&&m.tags.ATTACHED===row.entityId),
   next=afterRaw.map(m=>markState(m,x.owner,row.entityId)),old=new Map(previous.map(m=>[m.id,m]));
  if(next.some(m=>!m)||previous.some(m=>!next.some(n=>n.id===m.id)))return false;
  for(let i=0;i<next.length;i++){
   const n=next[i],mark=afterRaw[i],p=old.get(n.id);
   if(!p){
    const keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
    if(n.creator!==x.sourceEntityId||n.creatorDbf!==104472||oldIds.has(n.id)||mark.tagSnapshot.line<=b.watermark
     ||keys.some(k=>!freshTag(mark,k)))return false;
   }else for(const k of ['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'])if(n.scriptData[k]!==p.scriptData[k]){
    const cause=current.memoryScriptSlot(mark,k)!==null
      ?a.roster.find(r=>r.entityId===row.entityId)?.statSources?.[k==='TAG_SCRIPT_DATA_NUM_1'?'ATK':'HEALTH']
      :mark.tagSources[k];
    if(!freshTag(mark,k)||cause?.channel!=='PowerTaskList'||cause.line<=b.watermark||cause.line>a.watermark
      ||!cause.causes?.some(c=>c.entityId===x.sourceEntityId&&c.cardId==='BG28_845'
      &&c.owner===x.owner&&c.channel==='PowerTaskList'&&c.line>b.watermark&&c.line<=cause.line))return false;
   }
  }
  const delta=require('./guide-magnetic-receipt').attachmentIncrements(next,old,x.owner);
  if(!delta||delta.attack!==x.attack*x.castCount||delta.health!==x.health*x.castCount)return false;
 }
 return true;
}
function ownedGain(before,after){let gain=0;for(const zone of ['board','hand'])for(const e of before[zone]||[]){
 if(e.tags?.CARDTYPE!=='MINION')continue;const n=(after[zone]||[]).find(x=>id(x)===id(e));
 if(!n||![e.tags.ATK,e.tags.HEALTH,n.tags.ATK,n.tags.HEALTH].every(integer))return null;
 gain+=n.tags.ATK-e.tags.ATK+n.tags.HEALTH-e.tags.HEALTH;
 }return integer(gain)?gain:null;}
function buildCandidates({brain,ctx,action,entity,durationMs=1200}){
 if(entity?.cardId!=='BG28_845'||action.kind!=='play'||action.entityId!==id(entity))return [];
 const compute=(node,targetId)=>{const source=(node.hand||[]).find(e=>id(e)===id(entity)&&e.cardId==='BG28_845');if(!source)return null;
  const effects=require('../data/effects'),profile=effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,brain.cards),source);
  if(profile?.executionReady===false)return null;
  const r=require('./effect-transition').forecastSpellWithBoardTriggers(node,profile.effect,targetId,cid=>brain.card(cid),source,
   {cards:brain.cards,terrorGrowth:brain.experiment?.terrorGrowth!==false,azeriteShopGrowth:brain.experiment?.azeriteShopGrowth!==false,deityGrowth:brain.experiment?.deityGrowth!==false});
  const gain=r.nextState&&ownedGain(node,r.nextState);
  return r.natureRecipients&&gain>0?{...r,ownedCurrentGain:gain}:null;
 };
 return [...new Set(action.targets||[])].flatMap(targetId=>{
  // The same selected target can gain or lose recipients after a modeled
  // deployment. Bind the current native roster, sharing the completed
  // projection across validation, action metadata and transition.
  const cache=new WeakMap(),current=node=>{
   if(!cache.has(node))cache.set(node,compute(node,targetId));
   return cache.get(node);
  };
  const initial=current(ctx);if(!initial)return [];
  const bind=node=>{const r=current(node),source=(node.hand||[]).find(e=>id(e)===id(entity));
   return r?{...action,target:targetId,cardId:'BG28_845',spellSource:'tavern',growthRouteIds:['observed-guide-spell-growth'],
    guideSpellExpected:require('./guide-spell-growth').spellExpectation(r,node,source,targetId),
    reason:'自然祝福只预测当前已证作用集合；独立附魔回执后重新观测'}:null;};
  const bound=bind(ctx);if(!bound?.guideSpellExpected?.recipients.length)return [];
  return [{action:bound,handEntity:id(entity),cost:0,utility:0,
   durationMs:require('./bounty-repeat').physicalPlayMs(initial.castCount??1,durationMs),terminal:true,
   modelBoundary:'nature-current-primary-attachment-requires-observation',ownedCurrentGain:initial.ownedCurrentGain,
   knownClosingBoardGain:bound.guideSpellExpected.recipients.some(r=>r.zone==='board'),
   validate:node=>!!current(node),actionForState:bind,
   apply:(draft,node)=>{const r=current(node);return !!r&&require('./spell-forecast-state').applySpellForecast(draft,r,
    {sourceEntityId:id(entity),allowKnownPrefix:true,prefix:'nature-current-primary'});}}];
 }).sort((a,b)=>b.ownedCurrentGain-a.ownedCurrentGain||a.action.target-b.action.target);
}
function runtimeContext(state,cardFor){return require('./spell-runtime-context').fromState(state,cardFor);}
function validateAction(state,action,cardFor,cards=null){
 const expected=action.guideSpellExpected,x=expected?.natureRecipients;
 if(action.kind!=='play'||action.cardId!=='BG28_845'||expected?.schemaVersion!==1||expected.sourceEntityId!==action.entityId
  ||expected.sourceCardId!==action.cardId||expected.targetId!==action.target||x?.sourceEntityId!==action.entityId||x.selectedTargetId!==action.target)return false;
 const ctx=runtimeContext(state,cardFor),spell=ctx?.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId);
 if(!spell||!definitionsBound(cardFor))return false;
 const r=require('./effect-transition').forecastSpellWithBoardTriggers(ctx,{kind:'tribe-current-minions-stats',duration:'permanent',attack:x.attack,health:x.health},action.target,cardFor,spell,{cards});
 if(!r.nextState||!r.natureRecipients||ownedGain(ctx,r.nextState)<=0)return false;
 const actual=require('./guide-spell-growth').spellExpectation(r,ctx,spell,action.target),fingerprint=require('../shared/canonical').fingerprint;
 return fingerprint(actual)===fingerprint(expected);
}
module.exports={inspect,apply,decorate,definitionsBound,capture,verify,buildCandidates,runtimeContext,validateAction,callbackInputsObserved};
