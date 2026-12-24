'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _modDataCardCatalog = require('../data/card-catalog.json');
// MultiRace player marks do not encode type or amounts. Preserve witnessed
// POWER inputs; an unreconstructed earlier mark remains an unknown baseline.
const current=require('../data/current-visible-state'),races=require('../data/current-static-races'),rule=require('../data/tavern-spell-mechanisms.json').rules.BG35_912,
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),consumed=t=>['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(t);
function eonarTypes(entity,owner,ctx,cardFor){
 if(!entity||!ctx)return null;
 const data=ctx.mode==='solo'&&require('../data/season-card-data').seasonCardData(ctx.game?.clientBuild??ctx.clientBuild);
 return data?require('./minion-acquisition-native').selectorTypes(entity,owner,cardFor??(id=>data.card(id)),ctx)?.races??null
  :races.read(entity,owner,ctx);
}
const currentSoloEonar=ctx=>ctx.mode==='solo'&&((ctx.game?.clientBuild??ctx.clientBuild)===260747||(ctx.game?.clientBuild??ctx.clientBuild)===258741);
const eonarSelectorAllowed=(types,ctx)=>Array.isArray(types)&&(!currentSoloEonar(ctx)||types.length>0);
function eonarSelectedRace(types,ctx){
 if(types?.length!==1)return null;
 const [race]=types;
 return race!=='ALL'||currentSoloEonar(ctx)?race:null;
}
function eonarShopMatches(race,types){
 return race==='ALL'?Boolean(types?.length):Boolean(types?.includes(race)||types?.includes('ALL'));
}
function sourceAmounts(e){const t=e?.tags||{},a=t.TAG_SCRIPT_DATA_NUM_1,h=t.TAG_SCRIPT_DATA_NUM_2;
 if(e?.cardId!=='BG35_912'||!['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)||![a,h].every(integer)||!_reqDataCurrentScriptSlots().unused(e,3)
  ||['CARDTYPE','CONTROLLER','ZONE','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].some(k=>!current.currentTag(e,k)))return null;
 const texts=[plain(rule.sourceText),plain(rule.sourceText).replaceAll('{0}',String(a)).replaceAll('{1}',String(h))];
 if([t.CARDTEXT,e.cardText].some(s=>s!=null&&!texts.includes(plain(s)))||t.CARDTEXT!=null&&!current.currentTag(e,'CARDTEXT'))return null;
 return {attack:a,health:h};
}
const newRecruitStock=Object.freeze({cardId:'BG34_Treasure_917',markerId:'BG34_Treasure_917e',sourceDbfId:126262,count:7});
const REFRESH={BG34_689:{mark:'BG34_689e2',kind:'refresh-all-shop-gems'}};
const BANDITS=new Set(['BG36_341','BG36_341_G']);
function boundBanditSpell(ctx,spell,cardFor){
 const a=spell?.castOrigin;
 if(spell?.projectionOnly!==true||spell.cardId!=='BG34_689'||a?.generatedCardId!==spell.cardId
  ||spell.tags?.ZONE!=='SETASIDE'||spell.tags.CONTROLLER!==ctx.playerId||a.castSource!=='minion'||!BANDITS.has(a.cardId)
  ||!printedRefreshOpportunity(cardFor(spell.cardId),1))return false;
 const actor=ctx.board.find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId);
 return actor?.tags.CONTROLLER===ctx.playerId&&actor.tags.ZONE==='PLAY'&&actor.tags.CARDTYPE==='MINION'
  &&require('./quilboar-cycle').rule(actor,cardFor);
}
function banditParent(state,spell){
 if(spell.tags.ZONE!=='SETASIDE')return null;
 const actor=state.entities.get(spell.tags.CREATOR),frames=state.parser.lifeResourceLedger().frames;
 if(!BANDITS.has(actor?.cardId)||actor.tags.CONTROLLER!==spell.tags.CONTROLLER
  ||spell.tags.CREATOR_DBID!==_modDataCardCatalog.records[actor.cardId].identity.dbfId)return null;
 return frames.findLast(f=>f.handMinionPlay&&f.entityId===actor.id&&f.cardId===actor.cardId&&f.owner===spell.tags.CONTROLLER
  &&f.channel==='PowerTaskList'&&spell.tagSnapshot?.line>f.line);
}
function refreshMarkAmounts(e){
 const slots=_reqDataCurrentScriptSlots(),attack=slots.read(e,1).value,health=slots.read(e,2).value;
 return [attack,health].every(integer)?{attack,health}:null;
}
const refreshUseValue=(attack,health,count=1)=>(attack+health)*count*.02;
function printedRefreshOpportunity(card,count){
 const spec=require('../data/effects').HAND_KNOWN_SPELL_BINDINGS.BG34_689;
 if(card?.id!=='BG34_689'||card.dbfId!==spec.dbfId||card.text!==spec.text)return null;
 const [attack,health]=_modDataCardCatalog.records.BG34_689.printed.scriptSlots;
 return {value:refreshUseValue(attack,health,count),attack,health,count,
  basis:'fixed-printed-reference-for-future-use; generated-current-slots-require-observation',
  currentStatGain:0,installationConfirmed:false,refreshEffectConfirmed:false};
}
function refreshAmounts(e){
 const spec=require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[e?.cardId],t=e?.tags||{},
  a=_reqDataCurrentScriptSlots().read(e,1).value,h=_reqDataCurrentScriptSlots().read(e,2).value;
 if(!REFRESH[e?.cardId]||!spec||![a,h].every(integer))return null;
 const rendered=spec.text.replaceAll('{0}',String(a)).replaceAll('{1}',String(h));
 if(t.CARDTEXT!=null&&t.CARDTEXT!==spec.text&&t.CARDTEXT!==rendered)return null;
 return {attack:a,health:h};
}
function plannedRefresh(resource,ctx,e){
 const base=resource??{schema:'shop-race-buffs/v1',gameId:ctx.gameId,playerId:ctx.playerId,entries:[],baselineKnown:false,missing:['shop-race-history-unavailable']};
 return {...base,entries:[...base.entries.filter(r=>r.sourceEntityId!==e.sourceEntityId),
  {schema:'shop-race-buff-entry/v1',gameId:ctx.gameId,playerId:ctx.playerId,sourceEntityId:e.sourceEntityId,cardId:e.sourceCardId,
   castTurn:ctx.turn,effectKind:REFRESH[e.sourceCardId].kind,attack:e.attack,health:e.health,status:'planned-cast'}]};
}
function plannedAllShop(resource,ctx,sourceEntityId,pair,cardId='BG28_886'){
 const base=resource??{schema:'shop-race-buffs/v1',gameId:ctx.gameId,playerId:ctx.playerId,entries:[],baselineKnown:false,missing:['shop-race-history-unavailable']};
 const kind='permanent-all-shop-stats',old=base.entries.find(e=>e.sourceEntityId===sourceEntityId&&e.effectKind===kind&&e.status==='planned-cast');
 const entry={schema:'shop-race-buff-entry/v1',gameId:ctx.gameId,playerId:ctx.playerId,sourceEntityId,cardId,
  castTurn:ctx.turn,effectKind:kind,attack:(old?.attack??0)+pair.attack,health:(old?.health??0)+pair.health,status:'planned-cast'};
 return {...base,entries:[...base.entries.filter(e=>e!==old),entry]};
}
// Forecast only this callback's increment. Observed totals remain separate.
function plannedTribalShop(resource,ctx,source,pair,{sourceKind='battlecry'}={}){
 const base=resource??{schema:'shop-race-buffs/v1',gameId:ctx.gameId,playerId:ctx.playerId,entries:[],baselineKnown:false,missing:['shop-race-history-unavailable']},
  sourceEntityId=source.id??source.entityId,allShop=['BG27_016','BG27_016_G','BG36_362','BG36_362_G'].includes(source.cardId),
  maxTier=['BG35_152','BG35_152_G'].includes(source.cardId)?3:null,
  kind=maxTier?'permanent-tier-shop-stats':allShop?'permanent-all-shop-stats':'permanent-tribal-shop-stats',
  old=base.entries.find(e=>e.sourceEntityId===sourceEntityId&&e.cardId===source.cardId&&e.effectKind===kind
   &&(e.sourceKind??'battlecry')===sourceKind&&e.status==='planned-cast'),
  entry={schema:'shop-race-buff-entry/v1',gameId:ctx.gameId,playerId:ctx.playerId,sourceEntityId,cardId:source.cardId,
   castTurn:ctx.turn,effectKind:kind,...(maxTier?{maxTier}:allShop?{}:{race:'ELEMENTAL'}),attack:(old?.attack??0)+pair.attack,health:(old?.health??0)+pair.health,
   status:'planned-cast',sourceKind,installationConfirmed:false,currentOwnedStatGain:0,
   scope:`conditional future ${maxTier?'tier-limited':allShop?'all-minion':'elemental'}-shop use of this known relative increment; actual persistent installation and prior total remain unobserved`};
 return {...base,entries:[...base.entries.filter(e=>e!==old),entry]};
}
const staffParents=new Set(['BG28_886e2','BG_ShopBuff']);
const playerAllShop='BG_ShopBuff',playerAllShopDbf=125664;
const playerElementalShop='BG_ShopBuff_Elemental',playerElementalShopDbf=125850;
function observedPlayerShopStats(parent,state,owner){
 const t=parent.tags,slots=_reqDataCurrentScriptSlots(),
  attack=slots.read(parent,1).value,health=slots.read(parent,2).value;
 if(!current.visible(parent,{types:['ENCHANTMENT'],zones:['PLAY']})||!current.currentTag(parent,'ATTACHED')
  ||![attack,health].every(integer))return null;
 const elemental=parent.cardId===playerElementalShop;
 return {schema:'shop-race-buff-entry/v1',gameId:state.gameId,playerId:owner,sourceEntityId:parent.id,
  cardId:parent.cardId,enchantmentEntityId:parent.id,attack,health,
  ...(elemental?{effectKind:'permanent-tribal-shop-stats',race:'ELEMENTAL'}:{effectKind:'permanent-all-shop-stats'}),
  status:'observed-effect',installationConfirmed:true,installationCardId:elemental?playerElementalShop:playerAllShop,
  installationDbfId:elemental?playerElementalShopDbf:playerAllShopDbf,
  scope:'observed cumulative amounts on the player enchantment'};
}
function elementalCastIncrement(before, after) {
 const planned = state => (state.shopRaceBuffs?.entries ?? []).filter(row => row.sourceKind==='spell-cast'
  &&row.effectKind==='permanent-tribal-shop-stats'&&row.race==='ELEMENTAL'&&row.status==='planned-cast');
 const previous = new Map(planned(before).map(row => [row.sourceEntityId,row]));
 const total = planned(after).reduce((sum,row) => {
  const old = previous.get(row.sourceEntityId);
  return {attack:sum.attack+row.attack-(old?.attack??0),health:sum.health+row.health-(old?.health??0)};
 },{attack:0,health:0});
 return total.attack||total.health ? total : null;
}

function captureElementalCast(state) {
 const player = state.humanPlayer();
 const marks = [...state.entities.values()].filter(row => row.cardId===playerElementalShop
  &&row.tags.CONTROLLER===player?.playerId&&row.tags.ATTACHED===player?.entityId&&row.tags.ZONE==='PLAY');
 if(marks.length>1)return null;
 const [mark] = marks;
 const entry = mark&&observedPlayerShopStats(mark,state,player.playerId);
 return {owner:player?.playerId,line:state.parser.lineNumber,markerId:mark?.id,entry,
  installedAt:mark?.zoneTransitions?.find(move => move.to==='PLAY'&&move.channel==='PowerTaskList')?.line,
  changes:['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].map(key => mark?.tagSources?.[key])};
}

function elementalCastReceipt(expected, before, after, owner) {
 if(!after?.entry||before?.owner!==owner||after.owner!==owner)return null;
 const previous = before.markerId===after.markerId ? before.entry
  : before.markerId==null&&after.installedAt>before.line ? {attack:0,health:0} : null;
 if(!previous)return null;
 const axes = ['attack','health'];
 if(!axes.every((axis,i) => after.entry[axis]-previous[axis]===expected[axis]
  &&(!expected[axis]||after.changes[i]?.channel==='PowerTaskList'&&after.changes[i].line>before.line)))return null;
 return {status:'confirmed',enchantmentEntityId:after.markerId,attack:expected.attack,health:expected.health};
}

function learnedStaffAmounts(state){
 const globals=require('../bg-extras').currentPlayerGlobals(state).globalInfo,
  attack=globals.TavernSpellAttackBuff,health=globals.TavernSpellHealthBuff;
 if(!integer(attack)||!integer(health))return null;
 const printed=_modDataCardCatalog.records.BG28_886.printed.scriptSlots;
 return {attack:printed[0]+attack,health:printed[1]+health};
}
class ShopRaceBuffLedger{
 constructor(){this.reset(false);}
 reset(complete=false){this.stack=[];this.records=new Map();this.historyComplete=complete;this.unresolved=[];this.pendingEonar=null;}
 start(block,state){let frame=null;const raw=state.entities.get(block.entityId),e=raw&&(state.currentEntity?.(raw)??raw),owner=state.humanPlayer?.()?.playerId;
  if(['POWER','PLAY'].includes(block.type)&&REFRESH[e?.cardId]&&block.observation?.channel==='PowerTaskList'
   &&e.tags.CONTROLLER===owner&&state.phase==='recruit'){
   const amounts=refreshAmounts(e),spec=REFRESH[e.cardId];
   const parent=block.type==='POWER'?banditParent(state,e):null;
   if(parent){
    parent.ownedBarrageCast=true;
    const frame=state.parser.lifeResourceLedger().frames.at(-1);
    if(frame?.frameId===block.frameId)frame.barragePlayFrameId=parent.frameId;
   }
   if(amounts&&(parent||['HAND','PLAY'].includes(e.tags.ZONE))){
    const marks=[...state.entities.values()].filter(m=>m.cardId===spec.mark);
    frame={schema:'shop-race-buff-entry/v1',gameId:state.gameId,playerId:owner,sourceEntityId:e.id,cardId:e.cardId,
     castTurn:state.turn,...amounts,effectKind:spec.kind,startLine:block.observation.line,sourceFrameId:block.frameId,
     status:parent?'awaiting-source-frame':'awaiting-source-consumption',
     ...(parent?{useKind:'bandit-barrage',casterEntityId:parent.entityId,casterCardId:parent.cardId,playFrameId:parent.frameId}:{}),
     rows:[],markIds:marks.map(m=>m.id),marksBefore:marks.map(m=>({id:m.id,amounts:refreshMarkAmounts(m)}))};
   }
  }
  const learnedStaff=block.type==='POWER'&&e?.cardId==='BG33_890t'&&e.tags.ZONE==='PLAY'
   &&_reqDataCurrentScriptSlots().read(e,1).value===105276;
  if(['POWER','PLAY'].includes(block.type)&&(e?.cardId==='BG28_886'||learnedStaff)&&block.observation?.channel==='PowerTaskList'
   &&e.tags.CONTROLLER===owner&&['HAND','PLAY'].includes(e.tags.ZONE)&&state.phase==='recruit'){
   const amounts=learnedStaff?learnedStaffAmounts(state):require('./spell-specialists').staffOfEnrichment.amounts(e);
   if(learnedStaff&&!amounts)this.unresolved.push({gameId:state.gameId,sourceEntityId:e.id,reason:'learned-staff-current-quality-unobserved'});
   if(amounts)frame={schema:'shop-race-buff-entry/v1',gameId:state.gameId,playerId:owner,sourceEntityId:e.id,cardId:'BG28_886',
    sourceFrameId:block.frameId,
    ...(learnedStaff?{casterCardId:e.cardId,useKind:'learned-minion-battlecry',sourceConsumed:false}:{}),
    castTurn:state.turn,...amounts,effectKind:'permanent-all-shop-stats',startLine:block.observation.line,
    status:learnedStaff?'awaiting-source-frame':'awaiting-source-consumption',
    rows:[...state.entities.values()].filter(e=>e.tags.CARDTYPE==='MINION'&&e.tags.CONTROLLER===state.botPlayer?.()?.playerId&&e.tags.ZONE==='PLAY')
     .map(e=>({id:e.id,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH})),
    markIds:[...state.entities.values()].filter(m=>staffParents.has(m.cardId)).map(m=>m.id),
    ...(block.type==='POWER'?{counterChanges:[]}:{}),
   };
  }
  const installed=[...this.records.values()].find(r=>r.enchantmentEntityId===e?.id&&REFRESH[r.cardId]?.mark===e?.cardId);
  if(installed&&['POWER','TRIGGER'].includes(block.type)&&block.observation?.channel==='PowerTaskList'
   &&e.tags.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&state.phase==='recruit')frame={effectKind:'refresh-shop-payment',
    sourceEntityId:installed.sourceEntityId,enchantmentEntityId:e.id,gameId:state.gameId,castTurn:state.turn,
    amounts:refreshMarkAmounts(e)??installed,
    startLine:block.observation.line,rows:[...state.entities.values()].filter(r=>r.tags.CARDTYPE==='MINION'
      &&r.tags.CONTROLLER===state.botPlayer?.()?.playerId&&r.tags.ZONE==='PLAY').map(r=>({id:r.id,cardId:r.cardId})),changes:[]};
  if(block.type==='POWER'&&e?.cardId==='BG35_912'&&block.observation?.channel==='PowerTaskList'&&e.tags.CONTROLLER===owner){
   const target=state.entities.get(block.targetId),targetOwner=target?.tags.CONTROLLER,
    solo=state.parser.gameType==='GT_BATTLEGROUNDS',
    ctx={clientBuild:solo?state.parser.clientBuild:null,mode:solo?'solo':null,playerId:owner,botPlayerId:state.botPlayer?.()?.playerId,
     typeModifiers:require('../data/static-race-scope').fromState(state),trinkets:require('../bg-extras').trinketsOf(state.entities,owner)},
    currentTypes=unit=>eonarTypes(unit&&{...unit,enchantments:state.enchantmentsOn(unit.id)},unit?.tags.CONTROLLER,ctx),
    types=currentTypes(target),race=eonarSelectedRace(types,ctx),amounts=sourceAmounts(e);
   if(!state.gameId||state.phase!=='recruit'||!integer(state.turn)||!amounts||!['HAND','PLAY'].includes(e.tags.ZONE)||!eonarSelectorAllowed(types,ctx)
    ||!race&&/DUO/.test(state.parser.gameType??'')
    ||![owner,state.botPlayer?.()?.playerId].includes(targetOwner))this.unresolved.push({gameId:state.gameId,sourceEntityId:e.id,reason:'shop-race-cast-inputs-unobserved'});
   else frame={schema:'shop-race-buff-entry/v1',gameId:state.gameId,playerId:owner,shopOwner:state.botPlayer?.()?.playerId,sourceEntityId:e.id,cardId:e.cardId,castTurn:state.turn,
    playFrameId:state.parser.lifeResourceLedger?.()?.frames.findLast(f=>f.type==='PLAY'&&f.entityId===e.id&&f.targetId===target.id&&f.owner===owner)?.frameId,
    targetId:target.id,race,...(!race?{targetRaces:types,selectionKnown:false}:{}),
    ...amounts,startLine:block.observation.line,status:'awaiting-source-consumption',directChanges:[],
    marksBefore:[...state.entities.values()].filter(m=>m.cardId==='BG_ShopBuff_MultiRace_Ench')
     .map(m=>({id:m.id,cardId:m.cardId,tags:{CONTROLLER:m.tags.CONTROLLER,ATTACHED:m.tags.ATTACHED}})),
    rows:[...state.entities.values()].filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.CONTROLLER===state.botPlayer?.()?.playerId&&e.tags.ZONE==='PLAY')
     .filter(e=>!race||eonarShopMatches(race,currentTypes(e)))
     .map(e=>({id:e.id,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH})),
    markIds:[...state.entities.values()].filter(e=>['BG_ShopBuff_MultiRace','BG_ShopBuff_MultiRace_Ench'].includes(e.cardId)).map(e=>e.id)};
  }this.stack.push(frame);
 }
 end(state){const frame=this.stack.pop();if(!frame)return;
  if(frame.gameId!==state.gameId||frame.castTurn!==state.turn||state.phase!=='recruit'||state.parser.appliedSource?.channel!=='PowerTaskList')return;
  if(frame.effectKind==='refresh-shop-payment'){
   const installed=[...this.records.values()].find(r=>r.enchantmentEntityId===frame.enchantmentEntityId);if(!installed)return;
   const recipients=frame.rows.map(row=>{const changes=frame.changes.filter(c=>c.id===row.id&&c.cardId===row.cardId),
    gain=tag=>changes.filter(c=>c.tag===tag&&integer(c.before)&&integer(c.after)&&c.after>=c.before).reduce((n,c)=>n+c.after-c.before,0);
    return {...row,attackGain:gain('ATK'),healthGain:gain('HEALTH')};}),confirmed=recipients.length>0
     &&recipients.every(r=>r.attackGain>=frame.amounts.attack&&r.healthGain>=frame.amounts.health);
   installed.refreshPayments=[...(installed.refreshPayments||[]),{turn:state.turn,startLine:frame.startLine,endLine:state.parser.lineNumber,
    expectedAttack:frame.amounts.attack,expectedHealth:frame.amounts.health,
    recipients,changes:frame.changes,status:confirmed?'observed-refresh-primary':'partial-refresh-primary',actualGainConfirmed:confirmed,
    actualStatGain:recipients.reduce((n,r)=>n+r.attackGain+r.healthGain,0),trainingLabel:false,
    scope:'direct applied enchantment-frame stat changes on observed shop; nested other-source effects excluded'}].slice(-8);
   return;
  }
  frame.endLine=state.parser.lineNumber;const previous=this.records.get(frame.sourceEntityId);
  if(frame.cardId==='BG35_912'&&previous?.playFrameId!=null&&previous.playFrameId===frame.playFrameId
   &&previous.targetId===frame.targetId&&previous.race===frame.race&&previous.attack===frame.attack&&previous.health===frame.health
   &&String(previous.targetRaces)===String(frame.targetRaces)){
   this.settleEonarRepeat(state);
   if(!this.pendingEonar){
    this.pendingEonar=frame;
    this.settleEonarRepeat(state);
    return;
   }
  }
  const persistent=REFRESH[frame.cardId]||frame.effectKind==='permanent-all-shop-stats';
  if(persistent&&[...this.records.values()].some(r=>r.sourceEntityId===frame.sourceEntityId
   &&r.cardId===frame.cardId&&r.startLine>frame.startLine&&r.endLine<=frame.endLine))return;
  if(!witness(frame,state)){this.unresolved.push({gameId:state.gameId,sourceEntityId:frame.sourceEntityId,reason:'shop-race-primary-effect-unobserved'});return;}
  if(frame.useKind==='learned-minion-battlecry'||frame.useKind==='bandit-barrage')frame.status='observed-effect';
  if(persistent){
   for(const mark of frame.enchantmentEntityIds){const key=frame.sourceEntityId+':'+mark+':'+frame.sourceFrameId;
    if(!this.records.has(key))this.records.set(key,{...frame,enchantmentEntityId:mark});
   }
   return;
  }
  if(previous){this.unresolved.push({gameId:state.gameId,sourceEntityId:frame.sourceEntityId,reason:'shop-race-repeated-source-unmodeled'});}
  else this.records.set(frame.sourceEntityId,frame);
 }
 settleEonarRepeat(state){
  const frame=this.pendingEonar;
  if(!frame)return;
  if(frame.gameId!==state.gameId||frame.castTurn!==state.turn||state.phase!=='recruit'){
   this.pendingEonar=null;return;
  }
  const first=this.records.get(frame.sourceEntityId),entity=state.entities.get(frame.sourceEntityId);
  if(!first||entity?.cardId!==frame.cardId||entity.tags.CONTROLLER!==frame.playerId)return;
  if(frame.selectionKnown===false){
   const result=liveEonarWitness({...frame,reusedInstallationId:first.installationId},state);
   if(!result||!result.applications.length&&result.installation===first.installationId)return;
   first.applications.push(...result.applications);
  }else if(frame.attack||frame.health){
   const parent=state.entities.get(first.installationId),t=parent?.tags;
   if(parent?.cardId!=='BG_ShopBuff_MultiRace'||t.CONTROLLER!==frame.playerId||t.ZONE!=='PLAY'
    ||t.ATTACHED!==state.humanPlayer?.()?.entityId||t.CREATOR!==frame.sourceEntityId||t.CREATOR_DBID!==130312
    ||!frame.rows.length)return;
   for(const row of frame.rows){
    const e=state.entities.get(row.id),tag=e?.tags;
    if(e?.cardId!==row.cardId||tag.CONTROLLER!==frame.shopOwner||tag.ZONE!=='PLAY'||tag.LAST_AFFECTED_BY!==parent.id
     ||![['ATK',row.attack,frame.attack],['HEALTH',row.health,frame.health]].every(([axis,before,gain])=>
      tag[axis]===before+gain&&(!gain||e.tagSources?.[axis]?.channel==='PowerTaskList'
       &&e.tagSources[axis].line>frame.startLine)))return;
   }
  }
  first.firstEndLine??=first.endLine;
  first.castCount=(first.castCount??1)+1;
  first.endLine=state.parser.lineNumber;
  this.pendingEonar=null;
 }
 tag(ev,state){const f=this.stack.at(-1),e=ev.entity;
  if(f?.counterChanges&&e?.cardId===playerAllShop&&e.tags.CONTROLLER===f.playerId&&e.tags.ZONE==='PLAY'
   &&state.parser.appliedSource?.channel==='PowerTaskList'&&['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].includes(ev.tag)
   &&integer(ev.prev)&&integer(ev.value)){
   f.counterChanges.push({entityId:e.id,tag:ev.tag,before:ev.prev,after:ev.value});
  }
  // A retained shop attachment need not receive a new entity ID on another
  // cast. Keep the actual primary frame's changes; nested listeners have a
  // different top frame and cannot supply these increments.
  if(f?.cardId==='BG35_912'&&e&&['ATK','HEALTH'].includes(ev.tag)
   &&state.parser.appliedSource?.channel==='PowerTaskList'&&e.tags.ZONE==='PLAY'
   &&f.rows.some(r=>r.id===e.id&&r.cardId===e.cardId))
   f.directChanges.push({id:e.id,cardId:e.cardId,tag:ev.tag,before:ev.prev,after:ev.value,line:state.parser.lineNumber});
  if(this.pendingEonar&&['ATK','HEALTH'].includes(ev.tag)&&e&&this.pendingEonar.rows.some(row=>row.id===e.id))
   this.settleEonarRepeat(state);
  if(f?.effectKind!=='refresh-shop-payment'||!e||!['ATK','HEALTH'].includes(ev.tag)
   ||state.parser.appliedSource?.channel!=='PowerTaskList'||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'
   ||e.tags.CONTROLLER!==state.botPlayer?.()?.playerId)return;
  f.changes.push({id:e.id,cardId:e.cardId,tag:ev.tag,before:ev.prev,after:ev.value,line:state.parser.lineNumber});
 }
 ownedRecords(state,owner){
  this.settleEonarRepeat(state);
  const records=[...this.records.values()].filter(r=>r.gameId===state.gameId&&r.playerId===owner);
  for(const row of records)if(row.status==='awaiting-source-consumption'){
   const e=state.entities.get(row.sourceEntityId);
   if(e?.cardId===row.cardId&&e.tags.CONTROLLER===owner&&consumed(e.tags.ZONE)&&current.currentTag(e,'ZONE'))row.status='observed-effect';
  }
  return records.filter(r=>r.status==='observed-effect');
 }
 observe(state){const player=state.humanPlayer?.(),owner=player?.playerId;
  const entries=this.ownedRecords(state,owner).map(r=>{
   const {rows,markIds,marksBefore,counterChanges,...entry}=r;
   return r.effectKind==='permanent-all-shop-stats'?{...entry,rows}:entry;
  }),sources=new Set(entries.map(e=>e.sourceEntityId));
  const missing=this.unresolved.filter(r=>r.gameId===state.gameId).map(r=>r.reason+':'+r.sourceEntityId),
   ambiguous=new Map();
  for(const entry of entries){if(entry.cardId!=='BG35_912'||entry.selectionKnown!==false)continue;
   missing.push('shop-race-selection-unobserved:'+entry.sourceEntityId);
   entry.currentShopAttachments=[];
   if(integer(entry.installationId))ambiguous.set(entry.installationId,entry);
  }
  const random=require('./random-refresh-shop'),cheese=require('./cheese-wheel'),parents=[],children=[],wheelSources=[],wheelMarks=[];
  const currentSeason=(state.parser?.clientBuild===260747||state.parser?.clientBuild===258741)&&state.parser.gameType==='GT_BATTLEGROUNDS',
   stockMarkers=[],elementalTotals=[];
  for(const e of state.entities.values()){
   if(currentSeason&&e.cardId===newRecruitStock.markerId&&e.tags.CONTROLLER===owner
    &&e.tags.ATTACHED===player?.entityId&&e.tags.CREATOR_DBID===newRecruitStock.sourceDbfId
    &&current.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})
    &&['ATTACHED','CREATOR','CREATOR_DBID'].every(tag=>current.currentTag(e,tag)&&e.tagSources[tag].channel==='PowerTaskList'))
     stockMarkers.push({sourceEntityId:e.tags.CREATOR,markerEntityId:e.id});
   if(e.cardId===playerAllShop&&e.tags.CONTROLLER===owner&&e.tags.ZONE==='PLAY'
    &&e.tags.ATTACHED===player?.entityId){
    const observed=observedPlayerShopStats(e,state,owner);
    if(observed){
     const contributions=entries.filter(r=>r.enchantmentEntityId===e.id);
     const latest=contributions.at(-1);
     for(const row of contributions)entries.splice(entries.indexOf(row),1);
     const {sourceEntityId,cardId,...total}=observed;
     entries.push(latest?{...latest,...total,installationContribution:{attack:latest.attack,health:latest.health}}:observed);
     continue;
    }
    missing.push('all-shop-player-total-unobserved:'+e.id);
   }
   if(currentSeason&&e.cardId===playerElementalShop&&e.tags.CONTROLLER===owner&&e.tags.ZONE==='PLAY'
    &&e.tags.ATTACHED===player?.entityId){
    const observed=observedPlayerShopStats(e,state,owner);
    if(observed)elementalTotals.push(observed);
    else missing.push('elemental-shop-player-total-unobserved:'+e.id);
   }
   if(Object.hasOwn(cheese.rules,e.cardId))wheelSources.push(e);
   if(e.cardId==='BG30_MagicItem_879e'||e.cardId==='BG30_MagicItem_879_Ge')wheelMarks.push(e);
   if(e.cardId===random.PARENT)parents.push(e);
   if(e.cardId===random.CHILD)children.push(e);
   if(e.cardId==='BG_ShopBuff_MultiRace_Ench'&&ambiguous.has(e.tags.CREATOR)
    &&e.tags.CREATOR_DBID===130595&&e.tags.CONTROLLER===owner&&current.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})
    &&['ATTACHED','CREATOR','CREATOR_DBID'].every(k=>current.currentTag(e,k))){
    const offer=state.entities.get(e.tags.ATTACHED);
    if(offer?.tags.CONTROLLER===state.botPlayer?.()?.playerId&&offer.tags.ZONE==='PLAY'&&offer.tags.CARDTYPE==='MINION')
     ambiguous.get(e.tags.CREATOR).currentShopAttachments.push({entityId:offer.id,cardId:offer.cardId,markId:e.id});
   }
   if((e.cardId==='BG_ShopBuff_MultiRace'||e.cardId==='BG34_689e2'||e.cardId==='BG28_886e2')&&e.tags.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&!sources.has(e.tags.CREATOR))missing.push('unreconstructed-shop-race-aura:'+e.id);
  }
  if(elementalTotals.length===1)entries.push(elementalTotals[0]);
  else if(elementalTotals.length>1)missing.push('elemental-shop-player-total-ambiguous');
  entries.push(...require('./season15/attributed-stat-marks').tierShop(state,current));
  const observed=random.observed(state,parents,children);
  entries.push(...observed.entries,...cheese.observe(state,wheelSources,wheelMarks));missing.push(...observed.missing);
  if(!this.historyComplete)missing.push('shop-race-history-not-from-create-game');
  return {schema:'shop-race-buffs/v1',gameId:state.gameId,playerId:owner,entries,baselineKnown:missing.length===0,missing:[...new Set(missing)],
   ...(stockMarkers.length?{stockPolicy:{status:'observed-installation',count:newRecruitStock.count,sources:stockMarkers}}:{})};
 }
}
function witness(frame,state){
 if(frame.effectKind==='permanent-all-shop-stats'){
  frame.enchantmentEntityIds=[...state.entities.values()].filter(m=>staffParents.has(m.cardId)&&!frame.markIds.includes(m.id)
   &&m.tags.CONTROLLER===frame.playerId&&m.tags.CARDTYPE==='ENCHANTMENT'&&m.tags.ZONE==='PLAY'
   &&[state.humanPlayer?.()?.entityId,state.myHero?.()?.id].includes(m.tags.ATTACHED)
   &&m.tags.CREATOR===frame.sourceEntityId&&m.tags.CREATOR_DBID===105276
   &&(frame.useKind!=='learned-minion-battlecry'||m.zoneTransitions?.some(t=>t.cardId===m.cardId&&t.channel==='PowerTaskList'&&t.to==='PLAY'
    &&t.causes?.some(c=>c.frameId===frame.sourceFrameId&&c.type==='POWER'&&c.entityId===frame.sourceEntityId&&c.cardId===frame.casterCardId)))
   &&current.visible(m,{types:['ENCHANTMENT'],zones:['PLAY']})&&m.tagSnapshot.line>frame.startLine&&m.tagSnapshot.line<=frame.endLine).map(m=>m.id);
  const updated=new Set((frame.counterChanges??[]).map(change=>change.entityId));
  for(const id of updated){
   if(!frame.markIds.includes(id))continue;
   const mark=state.entities.get(id),before=(frame.counterChanges??[]).filter(change=>change.entityId===id);
   const total=mark&&mark.tags.ATTACHED===state.humanPlayer()?.entityId&&observedPlayerShopStats(mark,state,frame.playerId);
   if(!total||mark.tags.CONTROLLER!==frame.playerId||mark.tags.ZONE!=='PLAY')continue;
   const exact=['attack','health'].every((axis,i)=>{
    const changes=before.filter(change=>change.tag==='TAG_SCRIPT_DATA_NUM_'+(i+1));
    if(!changes.length)return frame[axis]===0;
    return changes.every((change,j)=>j===0||changes[j-1].after===change.before)
     &&changes.at(-1).after===total[axis]&&total[axis]===changes[0].before+frame[axis];
   });
   if(exact)frame.enchantmentEntityIds.push(id);
  }
  return frame.enchantmentEntityIds.length>0;
 }
 if(REFRESH[frame.cardId]){
  const marks=[...state.entities.values()].filter(m=>m.cardId===REFRESH[frame.cardId].mark
   &&m.tags.CONTROLLER===frame.playerId&&m.tags.CARDTYPE==='ENCHANTMENT'&&m.tags.ZONE==='PLAY'
   &&[state.humanPlayer?.()?.entityId,state.myHero?.()?.id].includes(m.tags.ATTACHED)
   &&current.visible(m,{types:['ENCHANTMENT'],zones:['PLAY']})).filter(m=>{
    const after=refreshMarkAmounts(m),old=frame.marksBefore?.find(r=>r.id===m.id);
    if(!frame.markIds.includes(m.id))return m.tags.CREATOR===frame.sourceEntityId
     &&m.tagSnapshot.line>frame.startLine&&m.tagSnapshot.line<=frame.endLine
     &&(frame.useKind!=='bandit-barrage'||m.tags.CREATOR_DBID===126676&&after?.attack===frame.attack&&after.health===frame.health);
    return !!old?.amounts&&!!after&&[1,2].every((slot,i)=>{
     const axis=i?'health':'attack',tag=m.tagSources?.['TAG_SCRIPT_DATA_NUM_'+slot],delta=frame[axis];
     return after[axis]===old.amounts[axis]+delta&&(!delta||tag?.channel==='PowerTaskList'
      &&tag.line>frame.startLine&&tag.line<=frame.endLine);
    });
   });
  frame.enchantmentEntityIds=marks.map(m=>m.id);
  return marks.length>0;
 }
 const result=liveEonarWitness(frame,state);
 if(result){
  frame.installationId=result.installation;
  if(frame.selectionKnown===false)frame.applications=result.applications;
 }
 return !!result;
}
function liveEonarWitness(frame,state){
 const entities=[...state.entities.values()];
 return eonarPrimaryWitness(frame,{marks:entities.filter(e=>e.cardId==='BG_ShopBuff_MultiRace'||e.cardId==='BG_ShopBuff_MultiRace_Ench'),
  shop:entities,playerEntityId:state.humanPlayer?.()?.entityId});
}
// Shared by observation and the action receipt. A new source-bound persistent
// player mark plus this POWER's actual increments can update an old shop
// attachment; stats alone never establish that the match aura was installed.
function eonarPrimaryWitness(frame,{marks,shop,playerEntityId}){
 if(frame.attack===0&&frame.health===0)return {applications:[],installation:'zero-primary'};
 const valid=m=>m.tags.CARDTYPE==='ENCHANTMENT'&&m.tags.ZONE==='PLAY'&&m.tags.CONTROLLER===frame.playerId
  &&['CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID'].every(k=>current.currentTag(m,k)),
  updated=m=>valid(m)&&current.visible(m,{types:['ENCHANTMENT'],zones:['PLAY']})
   &&m.zoneTransitions?.some(move=>{
    const source=move.causes?.at(-1);
    return move.to==='PLAY'&&move.cardId===m.cardId&&move.channel==='PowerTaskList'
     &&move.line>frame.startLine&&move.line<=frame.endLine&&source?.type==='POWER'
     &&source.line===frame.startLine&&source.entityId===frame.sourceEntityId&&source.cardId===frame.cardId&&source.owner===frame.playerId;
   }),
  parents=marks.filter(m=>m.cardId==='BG_ShopBuff_MultiRace'&&valid(m)&&m.tags.CREATOR===frame.sourceEntityId
   &&m.tags.CREATOR_DBID===130312&&m.tags.ATTACHED===playerEntityId),
  installation=parents.find(updated)??parents.find(m=>m.id===frame.reusedInstallationId),applications=[];
 if(!frame.rows.length)return installation?{applications,installation:installation.id}:null;
 for(const row of frame.rows){const e=shop.find(e=>e.id===row.id);
  const observed=[row.attack,row.health,e?.tags.ATK,e?.tags.HEALTH].every(integer)&&e.cardId===row.cardId;
  if(frame.selectionKnown!==false&&(!observed||e.tags.ATK<row.attack+frame.attack||e.tags.HEALTH<row.health+frame.health))return null;
  const children=marks.filter(m=>m.cardId==='BG_ShopBuff_MultiRace_Ench'&&valid(m)&&m.tags.ATTACHED===row.id),
   newApplication=children.find(m=>updated(m)&&(m.tags.CREATOR===frame.sourceEntityId&&m.tags.CREATOR_DBID===130312
    ||m.tags.CREATOR_DBID===130595&&parents.some(p=>p.id===m.tags.CREATOR)));
  const retained=children.find(m=>(frame.marksBefore||[]).some(b=>b.id===m.id&&b.cardId===m.cardId
    &&b.tags.CONTROLLER===frame.playerId&&b.tags.ATTACHED===row.id)),
   changes=(frame.directChanges||[]).filter(c=>c.id===row.id&&c.cardId===row.cardId
    &&c.line>frame.startLine&&c.line<=frame.endLine),
   gain=tag=>changes.filter(c=>c.tag===tag&&integer(c.before)&&integer(c.after)).reduce((n,c)=>n+c.after-c.before,0);
  if(frame.selectionKnown===false){
   const mark=newApplication??(installation&&retained);
   const attack=gain('ATK'),health=gain('HEALTH'),count=frame.attack?attack/frame.attack:health/frame.health;
   if(mark&&observed&&e.tags.CONTROLLER===frame.shopOwner&&e.tags.ZONE==='PLAY'&&integer(count)&&count>0
    &&attack===count*frame.attack&&health===count*frame.health
    &&e.tags.ATK>=row.attack+attack&&e.tags.HEALTH>=row.health+health)
    applications.push({entityId:row.id,cardId:row.cardId,markId:mark.id,attack,health,startLine:frame.startLine});
   continue;
  }
  if(newApplication){applications.push({entityId:row.id,markId:newApplication.id,kind:'source-bound-attachment'});continue;}
  if(!installation||!retained||gain('ATK')<frame.attack||gain('HEALTH')<frame.health)return null;
  applications.push({entityId:row.id,markId:retained.id,kind:'retained-attachment-primary',attack:gain('ATK'),health:gain('HEALTH')});
 }
 return frame.selectionKnown===false&&!installation&&!applications.length?null:
  {applications,installation:installation?.id??'direct-source-attachment'};
}

function hydrate(state){const saved=state.shopRaceBuffLedger;
 if(saved==null)return null;
 if(!(saved instanceof ShopRaceBuffLedger)){
  if(!(saved.records instanceof Map)||!Array.isArray(saved.stack)||!Array.isArray(saved.unresolved)||typeof saved.historyComplete!=='boolean')throw Error('invalid-shop-race-ledger-snapshot');
  Object.setPrototypeOf(saved,ShopRaceBuffLedger.prototype);
 }return saved;
}
function observe(state){return hydrate(state)?.observe(state)??{schema:'shop-race-buffs/v1',gameId:state.gameId,playerId:state.humanPlayer?.()?.playerId,
 entries:[],baselineKnown:false,missing:['shop-race-history-unavailable']};}
function staffInstallations(state,sourceId,owner,turn){
 return (hydrate(state)?.ownedRecords(state,owner)??[]).filter(row=>row.effectKind==='permanent-all-shop-stats'
  &&row.cardId==='BG28_886'&&row.sourceEntityId===sourceId&&row.castTurn===turn).map(row=>{
   const {counterChanges,markIds,rows,...installation}=row;
   return installation;
  });
}
function potential(resource,ctx){
 if(resource?.schema!=='shop-race-buffs/v1'||resource.gameId!==ctx?.gameId||resource.playerId!==ctx.playerId||!Array.isArray(resource.entries))return {total:0};
 const entries=[...new Map(resource.entries.filter(e=>['planned-cast','observed-effect'].includes(e.status)&&e.gameId===ctx.gameId
  &&e.playerId===ctx.playerId&&e.selectionKnown!==false&&[e.attack,e.health].every(integer)).map(e=>[['refresh-all-shop-gems','permanent-all-shop-stats','random-refresh-shop-stats'].includes(e.effectKind)
    ?e.sourceEntityId+':'+(e.enchantmentEntityId??(e.effectKind==='random-refresh-shop-stats'
      ?'planned:'+e.cardId+':'+e.attack+':'+e.health:'planned'))+(e.sourceKind==='deathrattle'?':deathrattle':'')
     +(e.effectKind==='refresh-all-shop-gems'&&e.sourceFrameId!=null?':'+e.sourceFrameId:''):e.sourceEntityId,e])).values()];
 // Reuse the existing conditional shop stat weight. A witnessed all-minion
 // refresh increment stacks; the old race-aura cap must not erase its later casts.
 const retained=ctx.retainedShopOffer;
 const frozenRecipient=retained&&ctx.shop?.some(e=>e.id===retained.entityId&&e.cardId===retained.cardId
  &&e.tags?.CARDTYPE==='MINION'&&e.tags.FROZEN===1);
 const refresh=entries.filter(e=>e.effectKind==='refresh-all-shop-gems').reduce((n,e)=>n+refreshUseValue(e.attack,e.health),0),
  allShop=entries.filter(e=>e.effectKind==='permanent-all-shop-stats').reduce((n,e)=>n+
   (frozenRecipient&&e.status==='planned-cast'&&e.castTurn===ctx.turn
    ?Math.min(1,(e.attack+e.health)*.12)*.5:refreshUseValue(e.attack,e.health)),0),
  randomShop=entries.filter(e=>e.effectKind==='random-refresh-shop-stats').reduce((n,e)=>n+
   require('./hero-resource-plan').randomShopBuffPrior(ctx,e.attack,e.health)*e.futureApplications,0),
  cheeseShop=entries.filter(e=>e.effectKind==='cheese-wheel-shop-stats').reduce((n,e)=>n+require('./cheese-wheel').value(e),0),
  race=entries.filter(e=>!['permanent-all-shop-stats','refresh-all-shop-gems','random-refresh-shop-stats','cheese-wheel-shop-stats'].includes(e.effectKind))
   .reduce((n,e)=>n+Math.min(.2,(e.attack+e.health)*(e.castCount??1)*.02),0);
 return {total:Math.min(.5,race)+refresh+allShop+randomShop+cheeseShop,refresh,allShop,randomShop,cheeseShop,scope:'heuristic conditional future shop resource; no owned stats, generated identity, probability or realized gold'};
}
function refreshFeedback(before,after){
 const b=before?.persistentShopResourceProof,a=after?.persistentShopResourceProof;
 if(!b||!a||b.resource.gameId!==a.resource.gameId||b.resource.playerId!==a.resource.playerId||!(a.line>=b.line))return [];
 return a.resource.entries.flatMap(e=>(e.refreshPayments||[]).filter(p=>p.startLine>b.line&&p.endLine<=a.line).map(p=>
  ({...p,sourceEntityId:e.sourceEntityId,sourceCardId:e.cardId,enchantmentEntityId:e.enchantmentEntityId,
   expectedAttack:p.expectedAttack??e.attack,expectedHealth:p.expectedHealth??e.health,currentOwnedStatGain:0})));
}
function captureBandit(state,action,cardFor){
 const ledger=state.parser.lifeResourceLedger(),context=require('./spell-runtime-context').observedStamp(state);
 const player=state.entities.get(state.humanPlayer()?.entityId),
  aura=require('./undead-player-bonus').observe(state,cardFor),
  undead=state.entities.get(aura?.auraEntityId);
 const counters=Object.fromEntries([
  ['tavernSpells',player,'3088'],['ordinarySpellCounter',player,'NUM_SPELLS_PLAYED_THIS_GAME'],
  ['undeadAttack',undead,'TAG_SCRIPT_DATA_NUM_1']
 ].flatMap(([key,entity,tag])=>{
  const source=entity?.tagSources?.[tag],value=entity?.tags?.[tag];
  return integer(value)&&source?.channel==='PowerTaskList'&&current.currentTag(entity,tag)
   ?[[key,{entityId:entity.id,value,line:source.line}]]:[];
 }));
 return {context,line:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,
  counters,
  frames:ledger.identityFrames.filter(f=>f.handMinionPlay&&f.entityId===action.entityId&&f.cardId===action.cardId),
  casts:observe(state).entries.filter(r=>r.useKind==='bandit-barrage'&&r.casterEntityId===action.entityId&&r.casterCardId===action.cardId)};
}
function banditReceipt(action,before,after,castCount){
 const p=before.banditBarrageProof,q=after.banditBarrageProof,equal=require('node:util').isDeepStrictEqual;
 if(!integer(castCount)||!BANDITS.has(action.cardId)||!p?.context||!equal(p.context,q?.context)
  ||p.streamId!==q.streamId||p.epoch!==q.epoch)return null;
 const roots=q.frames.filter(f=>f.owner===p.context.playerId&&f.completed&&f.channel==='PowerTaskList'
  &&f.line>p.line&&f.completedAtSource.line<=q.line);
 if(roots.length!==1)return null;
 const [root]=roots,casts=q.casts.filter(r=>r.playFrameId===root.frameId&&r.startLine>root.line&&r.endLine<=root.completedAtSource.line);
 if(casts.length!==castCount||new Set(casts.map(r=>r.sourceFrameId)).size!==castCount)return null;
 const counterChanges=Object.fromEntries(Object.entries(p.counters).flatMap(([key,a])=>{
  const b=q.counters[key];
  return b&&a.entityId===b.entityId&&(a.line===b.line||b.line>root.line&&b.line<=root.completedAtSource.line)
   ?[[key,{before:a.value,after:b.value,delta:b.value-a.value}]]:[];
 }));
 const last=counterChanges.tavernSpells?.delta===castCount
  ?casts.reduce((latest,r)=>!latest||r.endLine>latest.endLine?r:latest,null):null;
 return {status:'confirmed',sourceEntityId:action.entityId,sourceCardId:action.cardId,
  castCount,sourceFrameId:root.frameId,closedAtLine:root.completedAtSource.line,
  spellEntityIds:casts.map(r=>r.sourceEntityId),enchantmentEntityIds:[...new Set(casts.map(r=>r.enchantmentEntityId))],
  attack:casts.reduce((sum,r)=>sum+r.attack,0),health:casts.reduce((sum,r)=>sum+r.health,0),
  ...(last?{lastAutomaticCast:{entityId:last.sourceEntityId,cardId:last.cardId,
   frameId:last.sourceFrameId,endLine:last.endLine,heroCopyEligibility:'unobserved'}}:{}),
  ...(Object.keys(counterChanges).length?{counterChanges}:{}),
  currentOwnedStatGain:0,scope:'persistent Barrage primary; callback counters reported separately',
  persistentEffectConfirmed:castCount>0,refreshEffectConfirmed:false};
}
module.exports={newRecruitStock,verifyTierInstallation:require('./season15/attributed-stat-marks').verifyTierInstallation,staffInstallations,ShopRaceBuffLedger,eonarTypes,eonarSelectorAllowed,eonarSelectedRace,eonarShopMatches,eonarPrimaryWitness,hydrate,observe,sourceAmounts,potential,refreshAmounts,plannedRefresh,plannedAllShop,plannedTribalShop,elementalCastIncrement,captureElementalCast,elementalCastReceipt,refreshFeedback,printedRefreshOpportunity,refreshUseValue,captureBandit,banditReceipt,boundBanditSpell};
