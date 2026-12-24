'use strict';
const id=e=>e?.id??e?.entityId;
const plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const active=e=>!e.tags?.SILENCED&&!e.tags?.DORMANT;
const activity=require('../data/current-activity'),slots=require('../data/current-script-slots'),current=require('../data/current-visible-state');
const {statProviders,retainedStatMultiplier,COMBAT_BLESSING,isRetainer}=require('../engine/combat-retention');
const catalog=require('../data/card-catalog.json').records;
const { roaringBuff } = require('../data/roaring-buff');
const openingRules={
 BG32_822:{race:'DRAGON'},
 BG31_810:{race:'ELEMENTAL',excludeSelf:true},
 BG36_364:{race:null},
};
function originalParameters(cardId,cards){
 if(!['BG31_810','BG31_810_G'].includes(cardId)||cards?.cardsSource?.immutable!==true
  ||cards.cardsSource.sha256!=='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299')return null;
 const c=cards.getCard(cardId,false),f=require('../data/card-catalog.json').records[cardId];
 if(c?.id!==cardId||c.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.templateText
  ||!f.printed.scriptSlots.every((value,i)=>(c.scriptNums?.[i]??null)===value))return null;
 return Array.from({length:6},(_,i)=>f.printed.scriptSlots[i]??null);
}
const COMBAT_GROWTH_IDS=new Set(['BG29_816','BG29_816_G',...Object.keys(openingRules).flatMap(id=>[id,id+'_G'])]);
const FIRE='BG22_HERO_001p_t2',BROOD='BG34_889',HOSTILITY='BG36_MidGameEffect_000t71e';
function attackPreparations(board,context,cardFor){
 const remaining=board.filter(e=>!e.tags?.DORMANT&&!(e.tags?.HEALTH<=(e.tags?.DAMAGE??0)));
 const left=remaining[0];if(!left)return [];
 const invocation=require('./invocation-choice').currentInvocation(context),
  brood=(context.combatSecrets||[]).filter(s=>s.cardId===BROOD),
  broodBound=brood.length===1&&!(context.combatSecretsUnknown||[]).some(s=>s.cardId===BROOD)
    &&cardFor(BROOD)?.dbfId===127503,
  fireBound=invocation?.cardId===FIRE&&require('./invocation-choice').definition(FIRE,cardFor(FIRE)),
  hostilityBound=remaining.some(e=>e.enchantments?.some(m=>m.cardId===HOSTILITY))&&cardFor(HOSTILITY)?.dbfId===133360;
 if(!fireBound&&!broodBound&&!hostilityBound)return [];
 const threat=context.opponentThreat,referenceHealth=threat?.isNext&&threat.ageRounds<=2&&threat.maxHealth>0?threat.maxHealth:null;
 return remaining.flatMap(e=>{
  const a=e.tags?.ATK;if(!Number.isSafeInteger(a)||a<=0)return [];
  const sources=[];
  if(e===left){
   if(fireBound)sources.push({entityId:id(invocation),cardId:FIRE});
   if(broodBound)sources.push({entityId:brood[0].entityId,cardId:BROOD});
  }
  if(hostilityBound&&!e.tags?.SILENCED)for(const m of e.enchantments||[]){
   if(m.cardId!==HOSTILITY)continue;
   const t=m.sourceTags;
   if(t?.ATTACHED===id(e)&&t.CONTROLLER===context.playerId&&t.CREATOR_DBID===133359
    &&t.TAG_SCRIPT_DATA_NUM_6===120225&&current.visible({...m,id:id(m),tags:t},{types:['ENCHANTMENT'],zones:['PLAY']}))
    sources.push({entityId:id(m),cardId:HOSTILITY});
  }
  if(!sources.length)return [];
  const attackAfter=a*2**sources.length;
  if(!Number.isSafeInteger(attackAfter))return [];
  return [{targetEntityId:id(e),sources,attackBefore:a,attackAfter,referenceHealth,
   usefulBefore:referenceHealth==null?a:Math.min(a,referenceHealth),
   usefulAfter:referenceHealth==null?attackAfter:Math.min(attackAfter,referenceHealth),
   scope:'conditional-own-combat-multipliers; historical-next-target-health-when-available',actualGainConfirmed:false}];
 });
}
function recruitRetentionFor(board,cardFor){
 if(!board.some(e=>isRetainer(e.cardId)||e.enchantments?.some(m=>m.cardId===COMBAT_BLESSING)))return ()=>0;
 const scopedBoards=new Map();
 return (e,dragon)=>{
  const owner=e.tags.CONTROLLER;
  if(!scopedBoards.has(owner))scopedBoards.set(owner,board.filter(unit=>unit.tags?.CONTROLLER===owner).map(unit=>{
   const t=unit.tags,view={entityId:id(unit),cardId:unit.cardId,attack:t.ATK,health:t.HEALTH-(t.DAMAGE??0)};
   if(isRetainer(unit.cardId)){
    const card=cardFor(unit.cardId),facts=catalog[unit.cardId],text=plain(facts?.printed.templateText);
    if(card?.id===unit.cardId&&card.dbfId===facts.identity.dbfId&&card.type==='Minion'&&card.set==='Battlegrounds'
      &&plain(card.text)===text&&[t.CARDTEXT,unit.cardText].every(s=>s==null||plain(s)===text)
      &&t.CARDTYPE==='MINION'&&t.ZONE==='PLAY'){
     view.silenced=activity.read(unit,'SILENCED').value;
     view.dormant=activity.read(unit,'DORMANT').value;
    }
   }
   if(unit.enchantments?.some(mark=>mark.cardId===COMBAT_BLESSING)){
    const blessing=require('./spell-siphon').copyableNonCastGift(unit,owner,cardFor,COMBAT_BLESSING);
    if(blessing)view.enchantments=[blessing.attachment];
   }
   return view;
  }));
  const side=scopedBoards.get(owner),target=side.find(unit=>unit.entityId===id(e));
  return retainedStatMultiplier(statProviders(target,side,dragon));
 };
}
function combatGrowthOpportunity(board,{cardFor=()=>null,playerId=null,...context}={}){
 if(!board.some(e=>COMBAT_GROWTH_IDS.has(e.cardId)))return {events:[],unknown:[],scope:'conditional-combat-growth'};
 const events=[],unknown=[];
 const types=new Map(),race=(e,r)=>{
  if(!types.has(e))types.set(e,require('../data/current-effective-races').read(e,{...context,board,playerId:playerId??e.tags?.CONTROLLER},cardFor));
  const current=types.get(e);if(!current){const reason='combat-recipient-current-type-unobserved:'+id(e);if(!unknown.includes(reason))unknown.push(reason);return false;}
  return current.races.some(x=>x===r||x==='ALL');
 };
 const recipient=(e,source)=>e.tags?.CONTROLLER===source.tags?.CONTROLLER&&!e.tags?.DORMANT&&!e.dormant
  &&!(Number.isFinite(e.tags?.HEALTH)&&e.tags.HEALTH-(e.tags.DAMAGE??0)<=0);
 const retention=recruitRetentionFor(board,cardFor);
 for(const source of board){
  if(['BG29_816','BG29_816_G'].includes(source.cardId)){
    const buff=roaringBuff(source,{cardFor,playerId});if(!buff){unknown.push('combat-source-unverified:'+source.cardId);continue;}
   for(const target of board){if(id(source)===id(target)||!recipient(target,source)||!race(target,'DRAGON'))continue;
    const multiplier=retention(target,true);events.push({sourceEntityId:id(source),sourceCardId:source.cardId,targetEntityId:id(target),targetCardId:target.cardId,
     ...buff,retainedAttack:buff.attack*multiplier,retainedHealth:buff.health*multiplier,phase:'on-other-dragon-attack',count:1,
     certainty:'conditional-on-source-and-recipient-attack',actualGainConfirmed:false});}
   continue;
  }
  const rule=openingRules[source.cardId.replace(/_G$/,'')];if(!rule||!active(source)||!recipient(source,source)
   ||playerId!=null&&source.tags?.CONTROLLER!==playerId)continue;
  const c=cardFor(source.cardId),facts=catalog[source.cardId],a=slots.read(source,1).value,h=slots.read(source,2).value;
  if(c?.id!==source.cardId||c.dbfId!==facts.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==plain(facts.printed.templateText)
   ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
   ||![a,h].every(integer)){unknown.push('combat-source-unverified:'+source.cardId);continue;}
  for(const target of board){
   if(!recipient(target,source)||rule.excludeSelf&&id(target)===id(source)||rule.race&&!race(target,rule.race))continue;
   const multiplier=retention(target,race(target,'DRAGON'));
   events.push({sourceEntityId:id(source),sourceCardId:source.cardId,targetEntityId:id(target),targetCardId:target.cardId,
    attack:a,health:h,combatAttack:a*Math.max(1,multiplier),combatHealth:h*Math.max(1,multiplier),
    retainedAttack:a*multiplier,retainedHealth:h*multiplier,phase:'start-of-combat',
    certainty:'conditional-on-source-trigger',actualGainConfirmed:false});
  }
 }
 return {events,unknown,scope:'conditional-combat-growth'};
}
function observeRecruitReturns(combat,state){
 const player=state.humanPlayer();
 if(!combat?.gameId||combat.gameId!==state.gameId||combat.turn+1!==state.turn||combat.player.playerId!==player?.playerId)return [];
 const originals=new Map(combat.player.board.map(e=>[e.entityId,e]));
 const owner=player.playerId;
 const cleanupFrame=move=>move?.channel==='PowerTaskList'&&move.causes?.find(frame=>
  frame.channel==='PowerTaskList'&&frame.type==='TRIGGER'&&frame.cardId==='TB_BaconShop_8P_PlayerE'&&frame.owner===owner);
 return state.minionsOf(owner,'PLAY').flatMap(next=>{
  const parent=next.tags.COPIED_FROM_ENTITY_ID,prior=originals.get(parent),returnMove=next.zoneTransitions?.at(-1);
  if(!prior||prior.cardId!==next.cardId||returnMove?.from!=='SETASIDE'||returnMove.to!=='PLAY'||returnMove.cardId!==next.cardId
   ||next.tagSources?.COPIED_FROM_ENTITY_ID?.channel!=='PowerTaskList'||!current.currentTag(next,'COPIED_FROM_ENTITY_ID'))return [];
  // A combat return and deletion of its original belong to the same player cleanup trigger.
  const removed=state.entities.get(parent)?.zoneTransitions?.at(-1),frame=cleanupFrame(returnMove),removal=cleanupFrame(removed);
  if(!frame||!removal||removed.to!=='REMOVEDFROMGAME'||frame.frameId!==removal.frameId)return [];
  return [{originalEntityId:parent,entityId:id(next),cardId:next.cardId}];
 });
}
function observeRetainedGrowth(before,after,combat){
 if(!before?.gameId||before.gameId!==after?.gameId||before.playerId!==after.playerId
  ||!Number.isInteger(before.round)||after.round!==before.round+1)return null;
 const returned=combat?.gameId===before.gameId&&combat.round===before.round&&combat.player.playerId===before.playerId
  ?combat.recruitReturns??[]:[];
 const life=require('./hero-current-stats'),priorMarks=life.temporaryStatMarks(before),currentMarks=life.temporaryStatMarks(after);
 const recipients=[],temporaryStatComparisons=[],missionChanges=[],board=after.board||[];
 const {SEASON_15_BUILD}=require('../data/season-card-data'),{missionProgress}=require('../data/season15-mission-rewards');
 const observeMissions=before.mode==='solo'&&after.mode==='solo'&&before.clientBuild===SEASON_15_BUILD&&after.clientBuild===SEASON_15_BUILD;
 const withoutTemporary=(entity,marks)=>{
  let tags=entity.tags;
  for(const mark of marks){
   tags=life.subtractTemporaryStatLayer({...entity,tags},mark);
   if(!tags)return null;
  }
  return tags;
 };
 for(const old of before.board||[]){
  const from=id(old),replacements=returned.filter(e=>e.originalEntityId===from);
  const next=board.find(e=>id(e)===from&&e.cardId===old.cardId)
   ??(replacements.length===1?board.find(e=>id(e)===replacements[0].entityId&&e.cardId===old.cardId):null);
  if(!next||old.tags?.CONTROLLER!==before.playerId||next.tags?.CONTROLLER!==before.playerId)continue;
  const identity={entityId:id(next),...(id(next)!==from?{originalEntityId:from}:{}),cardId:old.cardId};
  if(observeMissions){
   const start=missionProgress(old,before.playerId),end=missionProgress(next,after.playerId);
   if(start&&!start.completed&&integer(start.remaining)&&end
    &&(end.completed||integer(end.remaining)&&end.remaining<start.remaining))missionChanges.push({...identity,
     before:start.remaining,after:end.completed?0:end.remaining,completed:end.completed,sourceAttribution:'unproven'});
  }
  if(![old.tags.ATK,old.tags.HEALTH,next.tags.ATK,next.tags.HEALTH].every(integer))continue;
  const beforeLayers=priorMarks.filter(mark=>mark.zone==='board'&&mark.id===from);
  const afterLayers=currentMarks.filter(mark=>mark.zone==='board'&&mark.id===id(next));
  const prior=withoutTemporary(old,beforeLayers),now=withoutTemporary(next,afterLayers);
  const retained=prior&&now?{attack:now.ATK-prior.ATK,health:now.HEALTH-prior.HEALTH}:null;
  if(beforeLayers.length||afterLayers.length)temporaryStatComparisons.push({...identity,
   panelDelta:{attack:next.tags.ATK-old.tags.ATK,health:next.tags.HEALTH-old.tags.HEALTH},retainedDelta:retained});
  if(!retained)continue;
  const attack=Math.max(0,retained.attack),health=Math.max(0,retained.health);
  if(attack+health>0)recipients.push({...identity,attack,health});
 }
 const p=before.bloodGemStats,q=after.bloodGemStats,resourceQuality=p&&q&&[p.attack,p.health,q.attack,q.health].every(integer)
  &&q.attack>=p.attack&&q.health>=p.health&&(q.attack>p.attack||q.health>p.health)?
  {kind:'blood-gem',before:{...p},after:{...q},attack:q.attack-p.attack,health:q.health-p.health,sourceAttribution:'unproven'}:null;
 return {gameId:before.gameId,round:after.round,previousRound:before.round,scope:'between-recruit-phases',...(resourceQuality?{resourceQuality}:{}),
  recipients,observedStatGain:recipients.reduce((n,r)=>n+r.attack+r.health,0),
  ...(missionChanges.length?{missionChanges}:{}),
  ...(temporaryStatComparisons.length?{temporaryStatComparisons,statLifetimeCoverage:temporaryStatComparisons.some(r=>r.retainedDelta==null)?'partial':'adjusted'}:{}),
  actorConfidence:'unknown',
  cause:'end-turn-or-combat-or-intervention',sourceAttribution:'unproven'};
}
module.exports={combatGrowthOpportunity,recruitRetentionFor,attackPreparations,observeRecruitReturns,observeRetainedGrowth,roaringBuff,originalParameters,IDS:COMBAT_GROWTH_IDS};
