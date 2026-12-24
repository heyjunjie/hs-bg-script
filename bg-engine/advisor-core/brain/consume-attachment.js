'use strict';
const current=require('../data/current-visible-state');
const records=require('../data/card-catalog.json').records;
const equal=require('node:util').isDeepStrictEqual;
const {KEYS}=require('../data/current-bonus-keywords');
const {present}=require('../data/observed-values');

// Script slots retain the total. The two raw tags carry this application's gain.
const CONSUMED='BG_Consumed',cumulativeTags={attack:'TAG_SCRIPT_DATA_NUM_1',health:'TAG_SCRIPT_DATA_NUM_2'},
 consumeTags={TAG_SCRIPT_DATA_NUM_1:'attack',TAG_SCRIPT_DATA_NUM_2:'health',4348:'attack',4349:'health'};
const targetedSpells=new Set(['BG28_607','BG36_880']);
function recordTotals(marks,frame,entity,tag,axis,prev,value){
 const cumulative=tag===cumulativeTags[axis],t=entity.tags;
 let mark=marks.find(r=>r.entityId===entity.id);
 if(!mark){
  const s=entity.tagSnapshot,fresh=s?.complete&&s.channel==='PowerTaskList'&&s.cardId===CONSUMED&&s.line>frame.line;
  const baseline=key=>((cumulative&&key===axis?prev:t[cumulativeTags[key]])??(fresh?0:null));
  mark={entityId:entity.id,cardId:CONSUMED,before:{attack:baseline('attack'),health:baseline('health')},after:{},increment:{}};
  marks.push(mark);
 }
 (cumulative?mark.after:mark.increment)[axis]=value;
}
function recordMealAttachment(frame,entity,tag,prev,value){
 const t=entity.tags,axis=consumeTags[tag],host=records[frame.cardId]?.identity;
 if(!axis||entity.cardId!==CONSUMED||t.CARDTYPE!=='ENCHANTMENT'||t.ZONE!=='PLAY'||t.CONTROLLER!==frame.owner
  ||t.ATTACHED!==frame.entityId||t.CREATOR!==frame.entityId
  ||![host?.dbfId,host?.normalDbfId].includes(t.CREATOR_DBID)||!Number.isSafeInteger(t.CREATOR_DBID))return;
 recordTotals(frame.felboarMeal.attachments??=[],frame,entity,tag,axis,prev,value);
}
function recordSpellAttachment(frame,entity,tag,prev,value){
 const axis=consumeTags[tag],t=entity.tags;
 // A previous eater or the tavern can remain the marker's creator. The current
 // POWER and its owned target establish which cast updated the attached layer.
 if(frame?.type!=='POWER'||!targetedSpells.has(frame.cardId)||!axis||tag!==cumulativeTags[axis]
  ||entity.cardId!==CONSUMED||t.CARDTYPE!=='ENCHANTMENT'||t.ZONE!=='PLAY'||t.ATTACHED!==frame.targetId)return;
 recordTotals(frame.consumeSpellAttachments??=[],frame,entity,tag,axis,prev,value);
}
function appliedTotals(mark){
 const {entityId,cardId,before,after}=mark,
  totals={attack:after.attack??before.attack,health:after.health??before.health};
 if(![before.attack,before.health,totals.attack,totals.health].every(Number.isSafeInteger))return null;
 return {entityId,cardId,before,after:totals,attack:totals.attack-before.attack,health:totals.health-before.health};
}
function consumedAttachment(meal,attack,health){
 if(meal.attachments?.length!==1)return null;
 const [mark]=meal.attachments,totals=appliedTotals(mark);
 if(totals?.attack!==attack||totals?.health!==health||(mark.increment.attack??0)!==attack||(mark.increment.health??0)!==health)return null;
 const {entityId,cardId,before,after}=totals;
 return {entityId,cardId,before,after};
}
function spellAttachmentGains(frames,casts){
 const gains=[];
 for(const [i,frame] of frames.entries()){
  const cast=casts[i];
  if(!cast.removed.length)continue;
  if(!frame.completed||frame.consumeSpellAttachments?.length!==1)return [];
  const gain=appliedTotals(frame.consumeSpellAttachments[0]);
  if(!gain||gain.attack<0||gain.health<0)return [];
  gains.push({...gain,frameId:frame.frameId,mealEntityIds:cast.removed});
 }
 return gains;
}

function startGroup(frame,parents,entity){
 if(frame.type==='TRIGGER'&&frame.cardId==='BG36_MagicItem_801'&&frame.triggerKeyword==='TRIGGER_VISUAL'){
  const parent=parents.findLast(p=>p.consumeGroup?.owner===frame.owner&&p.channel===frame.channel);
  if(parent)frame.consumeClaw={parentFrameId:parent.frameId,marks:[]};
 }
 const active=frame.type==='POWER'&&/^(BG36_503|BG23_357)(?:_G)?$/.test(frame.cardId)
  &&parents.some(p=>p.type==='PLAY'&&p.entityId===frame.entityId&&p.owner===frame.owner&&p.channel===frame.channel);
 const spell=frame.type==='POWER'&&targetedSpells.has(frame.cardId);
 const endTurn=frame.type==='TRIGGER'&&frame.triggerKeyword==='END_OF_TURN_TRIGGER'
  &&/^BG34_500(?:_G)?$/.test(frame.cardId);
 const refresh=frame.type==='TRIGGER'&&frame.cardId==='BG35_150t'&&entity.tags.CREATOR_DBID===131350
  &&parents.findLast(p=>p.type==='POWER'&&p.cardId==='TB_BaconShop_8p_Reroll_Button'
   &&p.channel===frame.channel&&p.entityId===entity.tags.CREATOR);
 const dreadguard=frame.type==='TRIGGER'&&['BG31_871','BG31_871_G'].includes(frame.cardId)
  &&entity.tags.ZONE==='PLAY'&&!entity.tags.DORMANT&&!entity.tags.SILENCED
  &&parents.some(p=>p.type==='PLAY'&&p.owner===frame.owner&&p.channel===frame.channel);
 if(active||endTurn||refresh||spell||dreadguard)frame.consumeGroup={owner:refresh?refresh.owner:frame.owner,
  ...(dreadguard?{dreadguard:true}:{}),
  food:!!refresh,spell,meals:[],pending:[],claws:[]};
}
function recordGroup(frame,entity,tag,prev,value){
 const group=frame.consumeGroup,marks=frame.consumeClaw?.marks??group?.pending,t=entity.tags,axis=consumeTags[tag];
 if(entity.cardId===CONSUMED&&t.CARDTYPE==='ENCHANTMENT'&&t.ZONE==='PLAY'
  &&axis&&tag===cumulativeTags[axis]&&current.currentTag(entity,'ATTACHED')
  &&(!group?.spell||t.ATTACHED===frame.targetId)){
  recordTotals(marks,frame,entity,tag,axis,prev,value);
  marks.find(mark=>mark.entityId===entity.id).eaterEntityId=t.ATTACHED;
 }
 if(!group||tag!=='ZONE'||prev!=='PLAY'||value!=='REMOVEDFROMGAME'||t.CARDTYPE!=='MINION'||t.CONTROLLER===group.owner
  ||group.food&&entity.cardId!=='BG35_150t')return;
 // The client applies the cumulative layer before the meal leaves. Repeated
 // equal individual gains can omit both increment tags.
 const mark=group.pending.length===1?group.pending[0]:null;
 group.meals.push({mealEntityId:entity.id,mealCardId:entity.cardId,shopOwner:t.CONTROLLER,
  mealAttack:t.ATK,mealHealth:t.HEALTH,gain:mark&&appliedTotals(mark),eaterEntityId:mark?.eaterEntityId,claws:group.claws,
  ...(group.spell?{keywords:KEYS.filter(key=>present(t[key]))}:{})});
 group.pending=[];
 group.claws=[];
}
function spellAppliedMeals(frame,removed,shopOwner,copyMealKeywords){
 const group=frame.consumeGroup;
 if(!group?.spell||group.meals.length!==removed.length)return null;
 const meals=[];
 let attack=0,health=0;
 const keywords=new Set();
 for(const [i,m] of group.meals.entries()){
  if(m.mealEntityId!==removed[i]||m.shopOwner!==shopOwner||!Number.isSafeInteger(m.mealAttack)||m.mealAttack<0
   ||!Number.isSafeInteger(m.mealHealth)||m.mealHealth<=0||m.gain&&(m.eaterEntityId!==frame.targetId
    ||m.gain.attack!==m.mealAttack||m.gain.health!==m.mealHealth)
   ||m.claws?.some(c=>c.eaterEntityId!==frame.targetId))return null;
  attack+=m.mealAttack+(m.claws||[]).reduce((sum,r)=>sum+r.attack,0);
  health+=m.mealHealth+(m.claws||[]).reduce((sum,r)=>sum+r.health,0);
  if(copyMealKeywords||m.claws?.length)for(const keyword of m.keywords)keywords.add(keyword);
  meals.push({entityId:m.mealEntityId,cardId:m.mealCardId,attack:m.mealAttack,health:m.mealHealth,keywords:m.keywords,
   ...(m.claws?.length?{claws:m.claws}:{})});
 }
 return {frameId:frame.frameId,attack,health,keywords:[...keywords],meals};
}
function closeClaw(frame,parents){
 const claw=frame.consumeClaw;
 if(!frame.completed||claw.marks.length!==1)return;
 const [mark]=claw.marks,gain=appliedTotals(mark);
 if(!gain)return;
 const parent=parents.find(p=>p.frameId===claw.parentFrameId);
 if(parent)(parent.consumeGroup.claws??=[]).push({entityId:frame.entityId,attachmentEntityId:gain.entityId,
  eaterEntityId:mark.eaterEntityId,attack:gain.attack,health:gain.health});
}
function groupMeals(frame,{owner,shopOwner,recipientIds,mealIds,factor=1}){
 const group=frame?.consumeGroup;
 if(!frame?.completed||!group||group.owner!==owner||group.pending.length||!group.meals.length
  ||group.meals.length!==mealIds.length||new Set(group.meals.map(m=>m.mealEntityId)).size!==mealIds.length
  ||group.meals.some(m=>!m.gain||m.shopOwner!==shopOwner||!mealIds.includes(m.mealEntityId)
   ||!recipientIds.includes(m.eaterEntityId)||m.gain.attack!==m.mealAttack*factor||m.gain.health!==m.mealHealth*factor))return [];
 return group.meals.map(({gain,eaterEntityId,mealEntityId,mealCardId,mealAttack,mealHealth,claws})=>({
  eaterEntityId,mealEntityId,mealCardId,mealAttack,mealHealth,attachmentEntityId:gain.entityId,
  attack:gain.attack,health:gain.health,...(claws?.length&&claws.every(c=>c.eaterEntityId===eaterEntityId)?{
   claws:claws.map(({entityId,attachmentEntityId,attack,health})=>({entityId,attachmentEntityId,attack,health}))}:{})}));
}
function captureGroups(state,action){
 return {line:state.parser.lineNumber,shopOwner:state.botPlayer()?.playerId,
  frames:structuredClone(state.parser.lifeResourceLedger().identityFrames.filter(f=>
   f.consumeGroup?.meals.length&&f.type==='POWER'&&f.entityId===action.entityId&&f.cardId===action.cardId))};
}
function sameClaws(meals,expected){
 const sorted=rows=>rows.map(({entityId,attack,health})=>({entityId,attack,health})).sort((a,b)=>a.entityId-b.entityId),
  wanted=sorted(expected);
 return meals.every(m=>equal(sorted(m.claws||[]),wanted));
}

function captureTransfers(rows,owner){
 const marks=[];
 for(const e of rows){
  const t=e.tags;
  if(e.cardId!==CONSUMED||t.CARDTYPE!=='ENCHANTMENT'||t.ZONE!=='PLAY'||t.CONTROLLER!==owner
   ||t.CREATOR!==t.ATTACHED||!Number.isSafeInteger(t.CREATOR_DBID)
   ||!['ATTACHED','CREATOR','CREATOR_DBID',...Object.values(cumulativeTags)].every(tag=>current.currentTag(e,tag))
   ||![t.TAG_SCRIPT_DATA_NUM_1,t.TAG_SCRIPT_DATA_NUM_2].every(Number.isSafeInteger))continue;
  const copy=current.currentTag(e,'COPIED_FROM_ENTITY_ID')?e.tagSources?.COPIED_FROM_ENTITY_ID:null,
   move=e.zoneTransitions?.findLast(z=>z.cardId===CONSUMED&&z.to==='PLAY'&&z.channel==='PowerTaskList');
  marks.push({id:e.id,attached:t.ATTACHED,creatorDbf:t.CREATOR_DBID,
   attack:t.TAG_SCRIPT_DATA_NUM_1,health:t.TAG_SCRIPT_DATA_NUM_2,
   ...(copy?.channel==='PowerTaskList'?{copiedFrom:t.COPIED_FROM_ENTITY_ID,copyLine:copy.line}:{}),
   ...(move?{moveLine:move.line,frames:move.causes.map(f=>f.frameId)}:{})});
 }
 return marks;
}
function verifyTransfers(before,after,{goldenId,consumedIds,frameId,from,to}){
 const originals=new Map((before.consumeAttachments||[]).filter(mark=>consumedIds.includes(mark.attached)).map(mark=>[mark.id,mark]));
 if(!originals.size)return [];
 const fresh=(after.consumeAttachments||[]).filter(mark=>mark.moveLine>from&&mark.copyLine>=mark.moveLine
  &&mark.copyLine<=to&&mark.frames.includes(frameId)),
  byId=new Map(fresh.map(mark=>[mark.id,mark])),transfers=[];
 const sameAmounts=(a,b)=>a.attack===b.attack&&a.health===b.health&&a.creatorDbf===b.creatorDbf;
 for(const mark of fresh.filter(mark=>mark.attached===goldenId)){
  const via=byId.get(mark.copiedFrom),origin=originals.get(via?via.copiedFrom:mark.copiedFrom);
  if(!origin||!sameAmounts(origin,mark))continue;
  if(via){
   const host=after.rows.find(row=>row.id===via.attached);
   if(!sameAmounts(origin,via)||via.copyLine>=mark.moveLine
    ||host?.tags.COPIED_FROM_ENTITY_ID!==origin.attached||host.tagSources.COPIED_FROM_ENTITY_ID?.channel!=='PowerTaskList'
    ||host.tagSources.COPIED_FROM_ENTITY_ID.line<=from||host.tagSources.COPIED_FROM_ENTITY_ID.line>=mark.moveLine)continue;
  }
  transfers.push({sourceEntityId:origin.attached,sourceAttachmentId:origin.id,goldenEntityId:goldenId,
   goldenAttachmentId:mark.id,viaAttachmentIds:via?[via.id]:[],attack:mark.attack,health:mark.health});
 }
 return transfers.filter(mark=>transfers.filter(r=>r.sourceAttachmentId===mark.sourceAttachmentId).length===1);
}
module.exports={recordMealAttachment,consumedAttachment,recordSpellAttachment,spellAttachmentGains,spellAppliedMeals,startGroup,recordGroup,closeClaw,groupMeals,
 captureGroups,sameClaws,captureTransfers,verifyTransfers};
