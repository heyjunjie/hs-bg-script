'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqStateSemantics = () => require('./state-semantics');
const _reqSpellForecastState = () => require('./spell-forecast-state');
// Knowledge about ACTUALLY created paired cards, never a generated-card forecast.
// The source's complete creation group and actual play departures own usage;
// a current hand count alone never supplies a golden counter.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),
 frozen=require('../data/card-catalog.json').records,integer=n=>Number.isSafeInteger(n)&&n>0,
 id=e=>e.id??e.entityId,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
const { seasonCardData } = require('../data/season-card-data');
const willbreaker=require('./season15/willbreaker');
const PAIR_TRINKET='BG36_MagicItem_852',SPELL_LINK_MARK='BG36_307e';
function definition(cid,cardFor){const c=cardFor?.(cid),season=seasonCardData(c?.clientBuild),f=(season?.catalog.records??frozen)[cid];return c?.id===cid&&c.dbfId===f?.identity.dbfId
 &&c.set==='Battlegrounds'&&c.text===(f.printed.templateText??f.printed.text)?c:null;}
function liveRuleBound(e,c){
 const text=e.tags?.CARDTEXT??e.cardText;if(text==null)return true;
 if(Object.hasOwn(e.tags||{},'CARDTEXT')&&!current.currentTag(e,'CARDTEXT'))return false;
 const render=t=>t.replace(/\{([0-5])\}/g,(s,n)=>{const value=require('../data/current-script-slots').read(e,Number(n)+1).value;return value==null?s:String(value);});
 return [c.text,...c.text.split('@')].flatMap(t=>[plain(t),plain(render(t))]).includes(plain(text));
}
function creationBirths(candidates,creator,sourceCardId,owner,cardFor,types){
 const births=new Map();for(const e of candidates){const d=definition(e.cardId,cardFor),s=e.tagSnapshot;
  if(!d||!liveRuleBound(e,d)||!types.includes(d.type)||!s?.complete||s.channel!=='PowerTaskList'||s.cardId!==e.cardId
   ||Object.hasOwn(s,'hiddenAt')||!['CONTROLLER','CARDTYPE','CREATOR'].every(k=>current.currentTag(e,k)&&e.tagSources?.[k]?.channel==='PowerTaskList'))continue;
  const z=e.zoneTransitions?.find(z=>z.cardId===e.cardId&&z.initial===true&&['HAND','GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(z.to)&&z.channel==='PowerTaskList'
   &&integer(z.line)&&z.causes?.some(f=>f.entityId===creator&&f.cardId===sourceCardId&&f.owner===owner&&f.channel==='PowerTaskList'&&integer(f.frameId)));
  if(z)births.set(id(e),z);
 }return births;
}
function saleMembersInFrame(births,frame,rows,creator,owner,dbfId,markerId,requested){
 const cohort=[...births].filter(([,birth])=>birth.causes.some(f=>f.frameId===frame.frameId));
 if(cohort.length===requested)return cohort;
 // A generation frame can include staged card identities and distinct
 // hand entities. The applied link enchantments identify its members.
 const attached=new Set(rows.filter(e=>e.cardId===markerId&&e.tags.CARDTYPE==='ENCHANTMENT'
  &&e.tags.CONTROLLER===owner&&e.tags.CREATOR===creator&&e.tags.CREATOR_DBID===dbfId
  &&e.zoneTransitions?.some(z=>z.cardId===markerId&&z.to==='PLAY'&&z.channel==='PowerTaskList'
   &&z.causes?.some(f=>f.frameId===frame.frameId)
   &&['ATTACHED','CONTROLLER','CREATOR','CREATOR_DBID'].every(key=>{
    const tag=e.tagSources?.[key];return tag?.channel==='PowerTaskList'&&tag.line>=frame.line&&tag.line<=z.line;
   }))).map(e=>e.tags.ATTACHED));
 return cohort.filter(([entityId])=>attached.has(entityId));
}
function pairedTrinketRule(cardFor){
 const c=definition(PAIR_TRINKET,cardFor);
 return c?.type==='Battleground_trinket'&&c.spellSchool==='LESSER_TRINKET'?{dbfId:c.dbfId,count:2}:null;
}
function trinketSpellGroups(state,rows,held,creator,owner,cardFor,rule){
 const cards=rows.filter(e=>e.tags.CONTROLLER===owner&&e.tags.CREATOR===creator&&e.tags.CREATOR_DBID===rule.dbfId),
  births=creationBirths(cards,creator,PAIR_TRINKET,owner,cardFor,['Battleground_spell']),
  frames=new Map(),groups=[],bound=new Set(),open=state.parser.lifeResourceLedger().frames,
  marks=rows.filter(e=>e.cardId===SPELL_LINK_MARK&&e.tags.CARDTYPE==='ENCHANTMENT'&&e.tags.CONTROLLER===owner
   &&e.tags.CREATOR===creator&&e.tags.CREATOR_DBID===rule.dbfId&&e.tags.TAG_SCRIPT_DATA_NUM_2===creator
   &&integer(e.tags.TAG_SCRIPT_DATA_NUM_1)&&['ATTACHED','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].every(k=>current.currentTag(e,k)));
 for(const birth of births.values())for(const frame of birth.causes)
  if(frame.entityId===creator&&frame.cardId===PAIR_TRINKET&&frame.type==='TRIGGER'&&frame.owner===owner
   &&frame.channel==='PowerTaskList')frames.set(frame.frameId,frame);
 for(const frame of frames.values()){
  if(open.some(f=>f.frameId===frame.frameId))continue;
  const members=saleMembersInFrame(births,frame,rows,creator,owner,rule.dbfId,SPELL_LINK_MARK,rule.count);
  if(members.length!==rule.count)continue;
  const markers=members.map(([entityId])=>marks.find(mark=>mark.tags.ATTACHED===entityId&&mark.zoneTransitions?.some(z=>
   z.to==='PLAY'&&z.cardId===SPELL_LINK_MARK&&z.channel==='PowerTaskList'&&z.causes?.some(f=>f.frameId===frame.frameId))));
  if(markers.some(e=>!e)||markers[0].tags.TAG_SCRIPT_DATA_NUM_1!==markers[1].tags.TAG_SCRIPT_DATA_NUM_1)continue;
  const holding=held.filter(e=>members.some(([entityId])=>entityId===id(e)));
  if(!holding.length||holding.some(e=>!current.visible(e,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})))continue;
  if(members.some(([entityId])=>{
   const e=state.entities.get(entityId);
   return !holding.some(h=>id(h)===entityId)&&(!current.currentTag(e,'ZONE')||!['GRAVEYARD','REMOVEDFROMGAME'].includes(e.tags.ZONE));
  }))continue;
  for(const e of holding)bound.add(id(e));
  groups.push({status:'bound',family:'trinket-coupled-spell',schema:holding.length===1?'wandering-normal-survivor/v1':'wandering-normal-pair/v1',
   ...(holding.length===1?{heldMemberIds:holding.map(id)}:{}),gameId:state.gameId,owner,sourceEntityId:creator,
   sourceCardId:PAIR_TRINKET,dbfId:rule.dbfId,frameId:frame.frameId,
   members:members.map(([entityId,birth])=>({entityId,cardId:birth.cardId,birthLine:birth.line})).sort((a,b)=>a.entityId-b.entityId)});
 }
 const missing=held.filter(e=>!bound.has(id(e)));
 if(missing.length)groups.push({status:'unbound',family:'trinket-coupled-spell',sourceCardId:PAIR_TRINKET,
  sourceEntityId:creator,memberIds:missing.map(id),reason:'trinket-spell-pair-unobserved'});
 return groups;
}
function willbreakerGroups(state,rows,held,source,owner,cardFor){
 const sourceEntityId=id(source),sourceCardId=source.cardId,rule=willbreaker.rule(sourceCardId,cardFor),bound=new Set(),groups=[];
 const unbound=members=>({status:'unbound',family:'activate-linked-tavern-spells',sourceEntityId,sourceCardId,
  memberIds:members.map(id),reason:'willbreaker-creation-or-use-unobserved'});
 const ledger=state.parser.lifeResourceLedger();
 if(!rule||ledger.lost||source.tags.CONTROLLER!==owner)return [unbound(held)];
 const candidates=rows.filter(row=>row.tags.CREATOR===sourceEntityId&&row.tags.CREATOR_DBID===rule.dbfId&&row.tags.CONTROLLER===owner);
 const births=creationBirths(candidates,sourceEntityId,sourceCardId,owner,cardFor,['Battleground_spell']);
 const binding={id:sourceEntityId,owner,dbfId:rule.dbfId};
 const markers=rows.filter(row=>row.cardId==='BG36_307e'&&row.tags.CREATOR===sourceEntityId);
 for(const root of ledger.identityFrames.filter(frame=>frame.type==='POWER'&&frame.entityId===sourceEntityId
  &&frame.cardId===sourceCardId&&frame.owner===owner&&frame.channel==='PowerTaskList'&&frame.completed
  &&frame.completedAtSource?.channel==='PowerTaskList'&&!frame.targetId)){
  const members=candidates.filter(row=>births.get(id(row))?.causes.some(cause=>cause.frameId===root.frameId)
   &&markers.some(mark=>willbreaker.isMarked(mark,row,root,binding)));
  const heldRows=held.filter(row=>members.some(member=>id(member)===id(row)));
  if(!heldRows.length||members.length>rule.requested||heldRows.some(row=>!current.visible(row,{types:['BATTLEGROUND_SPELL'],zones:['HAND']})))continue;
  const uses=[];let known=true;
  for(const row of members){
   const birth=births.get(id(row));
   if(row.tags.ZONE==='HAND')continue;
   const departed=row.zoneTransitions?.find(move=>move.from==='HAND'&&move.to!=='HAND'&&move.line>birth.line
    &&move.cardId===row.cardId&&move.channel==='PowerTaskList');
   if(!departed){if(birth.to==='HAND')known=false;continue;}
   const cast=departed.causes?.find(cause=>cause.type==='PLAY'&&cause.entityId===id(row)&&cause.cardId===row.cardId
    &&cause.owner===owner&&cause.channel==='PowerTaskList');
   if(cast)uses.push({entityId:id(row),cardId:row.cardId,line:departed.line,frameId:cast.frameId});
   else if(!departed.causes?.some(cause=>cause.owner===owner&&cause.entityId!==id(row)))known=false;
  }
  if(!known||uses.length>=rule.usableCount)continue;
  heldRows.forEach(row=>bound.add(id(row)));
  groups.push({status:'bound',family:'activate-linked-tavern-spells',gameId:state.gameId,owner,sourceEntityId,sourceCardId,
   dbfId:rule.dbfId,frameId:root.frameId,usableCount:rule.usableCount,
   schema:rule.usableCount===2?'wandering-golden-group/v1':heldRows.length===1?'wandering-normal-survivor/v1':'wandering-normal-pair/v1',
   usesObserved:uses.length,useEvents:uses.sort((a,b)=>a.line-b.line),heldMemberIds:heldRows.map(id).sort((a,b)=>a-b),
   members:members.map(row=>({entityId:id(row),cardId:row.cardId,birthLine:births.get(id(row)).line})).sort((a,b)=>a.entityId-b.entityId)});
 }
 const unmatched=held.filter(row=>!bound.has(id(row)));
 if(unmatched.length)groups.push(unbound(unmatched));
 return groups;
}
function heroCoupledOrigin(e,source){return source?.cardId==='BG36_HERO_002p'||e?.tags?.CREATOR_DBID===134505
 ||e?.zoneTransitions?.some(z=>z.initial&&z.causes?.some(f=>f.entityId===e.tags.CREATOR&&f.cardId==='BG36_HERO_002p'&&f.channel==='PowerTaskList'));}
function heroMinionGroups(state,rows,source,held,owner,cardFor){
 const sourceId=id(source),sourceCardId='BG36_HERO_002p',groups=[],boundHeld=new Set(),
  unbound=(members,reason)=>({status:'unbound',family:'hero-coupled-minion',sourceEntityId:sourceId,sourceCardId,memberIds:members.map(id),reason}),
  c=definition(sourceCardId,cardFor);
 if(!c||source.cardId!==sourceCardId||c.type!=='Hero_power'||!liveRuleBound(source,c)
  ||source.tags.CARDTYPE!=='HERO_POWER'||source.tags.CONTROLLER!==owner||source.tags.ZONE!=='PLAY')
  return [unbound(held,'coupled-minion-current-source-unbound')];
 const candidates=rows.filter(e=>e.tags?.CREATOR===sourceId&&e.tags.CONTROLLER===owner),
  births=creationBirths(candidates,sourceId,sourceCardId,owner,cardFor,['Minion']),frames=new Map(),active=state.parser.lifeResourceLedger?.().frames||[];
 for(const z of births.values())for(const f of z.causes.filter(f=>f.entityId===sourceId&&f.cardId===sourceCardId&&f.owner===owner&&f.channel==='PowerTaskList'))
  if(integer(f.frameId))frames.set(f.frameId,f);
 for(const frame of [...frames.values()].sort((a,b)=>b.line-a.line)){
  if(active.some(f=>f.frameId===frame.frameId))continue;
  const members=candidates.filter(e=>births.get(id(e))?.causes.some(f=>f.frameId===frame.frameId)),
   holding=held.filter(e=>members.some(m=>id(m)===id(e))&&!boundHeld.has(id(e)));
  if(members.length!==2||!holding.length||holding.some(e=>!current.visible(e,{types:['MINION'],zones:['HAND']})))continue;
  if(members.some(e=>!holding.some(h=>id(h)===id(e))&&(!current.currentTag(e,'ZONE')
   ||!['GRAVEYARD','REMOVEDFROMGAME'].includes(e.tags.ZONE)&&!(e.tags.ZONE==='SETASIDE'&&e.zoneTransitions?.some(z=>z.from==='HAND'&&z.to==='SETASIDE'&&z.channel==='PowerTaskList')))))continue;
  holding.forEach(e=>boundHeld.add(id(e)));groups.push({status:'bound',family:'hero-coupled-minion',
   schema:holding.length===1?'wandering-normal-survivor/v1':'wandering-normal-pair/v1',
   ...(holding.length===1?{heldMemberIds:holding.map(id).sort((a,b)=>a-b)}:{}),
   gameId:state.gameId,owner,sourceEntityId:sourceId,sourceCardId,dbfId:c.dbfId,frameId:frame.frameId,
   members:members.map(e=>({entityId:id(e),cardId:e.cardId,birthLine:births.get(id(e)).line})).sort((a,b)=>a.entityId-b.entityId)});
 }
 const missing=held.filter(e=>!boundHeld.has(id(e)));if(missing.length)groups.push(unbound(missing,'coupled-minion-creation-or-partner-state-unobserved'));
 return groups;
}
// Keep the existing acquisition receipt's identity mapping. A merged body
// is not a played original member, and inheritance alone supplies no use count.
const mergeReceipts=new WeakMap();
function recordMinionMerge(state,expected,receipt,family){
 if(!state||!receipt?.confirmed||!receipt.merges?.length)return;
 const ledger=state.parser.lifeResourceLedger(),records=mergeReceipts.get(state)||new Map();
 records.set(receipt.incomingIds[0],{gameId:state.gameId,streamId:ledger.streamId,epoch:ledger.epoch,family,
  owner:expected.owner,sourceEntityId:expected.sourceEntityId,sourceCardId:expected.sourceCardId,
  generatedCount:receipt.generatedCount,members:receipt.incomingIds.map(entityId=>({entityId,cardId:state.entities.get(entityId)?.cardId})),
  merges:structuredClone(receipt.merges)});
 mergeReceipts.set(state,records);
}
function recordSaleMerge(state,expected,receipt,saleRoot){
 if(expected.resourceType!=='MINION')return null;
 // An ordinary Faceless roll can immediately triple. The original link
 // enchantment is removed by the checker, rather than carried onto the gold.
 const merge=receipt.merges.length===1&&receipt.merges[0],
  consumed=merge&&receipt.incomingIds.filter(entityId=>merge.consumedIds.includes(entityId)),
  survivor=consumed?.length===1&&receipt.incomingIds.find(entityId=>entityId!==consumed[0]),
  golden=merge&&state?.entities.get(merge.goldenId);
 if(saleRoot&&expected.sourceCardId==='BG36_308'&&golden&&survivor&&receipt.incomingIds.length===2){
  const checkerId=golden.tags.CREATOR,frames=state.parser.lifeResourceLedger().identityFrames,
   checker=frames.find(f=>f.entityId===checkerId&&f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'
    &&f.completed&&f.parents.some(parent=>parent.frameId===saleRoot.frameId)),
   marks=[...state.entities.values()].filter(e=>e.cardId==='BG36_308e'&&e.tags.CONTROLLER===expected.owner),
   sibling=marks.find(e=>e.tags.ATTACHED===survivor&&e.tags.CREATOR===expected.sourceEntityId
    &&e.tags.CREATOR_DBID===expected.dbfId
    &&e.tags.BACON_LINKED_CARD_IN_HAND_ID===consumed[0]&&current.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})
    &&current.currentTag(e,'BACON_LINKED_CARD_IN_HAND_ID')),
   removed=checker&&marks.find(e=>e.tags.ATTACHED===consumed[0]&&e.tags.CREATOR===expected.sourceEntityId
    &&e.tags.CREATOR_DBID===expected.dbfId
    &&e.tags.BACON_LINKED_CARD_IN_HAND_ID===survivor&&e.tags.ZONE==='GRAVEYARD'
    &&e.zoneTransitions?.some(z=>z.from==='PLAY'&&z.to==='GRAVEYARD'&&z.causes?.some(f=>f.frameId===checker.frameId)));
  if(sibling&&removed&&!marks.some(e=>e.tags.ATTACHED===golden.id&&e.tags.ZONE==='PLAY'))
   return {detachedGoldenId:golden.id,survivingLinkedId:survivor,removedMarkerId:removed.id,survivingMarkerId:sibling.id};
 }
 recordMinionMerge(state,expected,receipt,'sale-coupled-minion');
 return null;
}
function recordHeroMerge(state,expected,receipt){
 if(expected?.sourceCardId==='BG36_HERO_002p')recordMinionMerge(state,expected,receipt,'hero-coupled-minion');
}
function mergedGroups(state,rows,hand,owner){
 const receipts=mergeReceipts.get(state);
 if(!receipts?.size)return [];
 const ledger=state.parser.lifeResourceLedger(),groups=[];
 for(const r of receipts.values()){
  if(r.gameId!==state.gameId||r.streamId!==ledger.streamId||r.epoch!==ledger.epoch||r.owner!==owner)continue;
  const identities=[...r.members,...r.merges.map(m=>({entityId:m.goldenId,cardId:m.goldenCardId}))],
   held=hand.filter(e=>identities.some(m=>m.entityId===id(e)&&m.cardId===e.cardId));
  if(!held.length)continue;
  const mergedMembers=r.merges.map(m=>({...m,
   linkedOriginalIds:m.consumedIds.filter(entityId=>r.members.some(p=>p.entityId===entityId)),
   inheritedMarkers:rows.filter(e=>e.cardId==='BG36_308e'&&e.tags.ATTACHED===m.goldenId&&e.tags.CONTROLLER===owner
    &&[r.sourceEntityId,...m.consumedIds].includes(e.tags.CREATOR)
    &&current.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})
    &&['ATTACHED','CREATOR','CONTROLLER'].every(k=>current.currentTag(e,k)))
    .map(e=>({entityId:id(e),cardId:e.cardId,attached:e.tags.ATTACHED,creator:e.tags.CREATOR}))}));
  groups.push({status:'unbound',family:r.family,resourceType:'MINION',gameId:r.gameId,owner,
   sourceEntityId:r.sourceEntityId,sourceCardId:r.sourceCardId,memberIds:held.map(id).sort((a,b)=>a-b),
   originalMembers:r.members,mergedMembers,generatedCount:r.generatedCount,
   identityStatus:'observed-generated-triple',reason:'linked-merged-member-use-semantics-unobserved',
   scope:'actual acquired origins and golden identity; current inheritance marks observed separately; merged use count and discard propagation remain unknown'});
 }
 return groups;
}
function observe(state,cardFor){
 const owner=state.humanPlayer?.()?.playerId,rows=[...state.entities.values()],hand=rows.filter(e=>e.tags?.CONTROLLER===owner&&e.tags.ZONE==='HAND'),groups=[];
 const merged=mergedGroups(state,rows,hand,owner),mergedMembers=new Set(merged.flatMap(g=>g.memberIds));groups.push(...merged);
 const creators=[...new Set(hand.map(e=>e.tags.CREATOR).filter(integer))];
 for(const creator of creators){
  const source=state.entities.get(creator),createdHand=hand.filter(e=>e.tags.CREATOR===creator&&!mergedMembers.has(id(e)));
  if(!createdHand.length)continue;
  const trinketHand=createdHand.filter(e=>e.tags.CREATOR_DBID===frozen[PAIR_TRINKET].identity.dbfId);
  if(trinketHand.length){
   const rule=pairedTrinketRule(cardFor);
   if(rule)groups.push(...trinketSpellGroups(state,rows,trinketHand,creator,owner,cardFor,rule));
   else groups.push({status:'unbound',family:'trinket-coupled-spell',sourceEntityId:creator,sourceCardId:PAIR_TRINKET,
    memberIds:trinketHand.map(id),reason:'trinket-spell-pair-definition-unbound'});
  }
  if(source&&createdHand.some(e=>heroCoupledOrigin(e,source))){groups.push(...heroMinionGroups(state,rows,source,createdHand,owner,cardFor));continue;}
  if(willbreaker.IDS.has(source?.cardId)){groups.push(...willbreakerGroups(state,rows,createdHand,source,owner,cardFor));continue;}
  if(!['BG36_100','BG36_100_G','BG36_308','BG36_308_G'].includes(source?.cardId))continue;
  const minion=source.cardId.startsWith('BG36_308'),golden=source.cardId.endsWith('_G'),requested=golden?4:2,held=createdHand,
   unbound=reason=>groups.push({status:'unbound',sourceEntityId:creator,sourceCardId:source.cardId,memberIds:held.map(id).sort((a,b)=>a-b),reason:golden?'golden-linked-uses-remaining-unobserved':reason});
  const c=definition(source.cardId,cardFor);
  if(!c||!liveRuleBound(source,c)
   ||source.tags.CARDTYPE!=='MINION'||source.tags.CONTROLLER!==owner||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(source.tags.ZONE)
   ||!['CONTROLLER','ZONE','CARDTYPE'].every(k=>current.currentTag(source,k))){unbound('linked-spell-source-unobserved');continue;}
  const candidates=rows.filter(e=>e.tags?.CREATOR===creator&&e.tags.CONTROLLER===owner),
   births=creationBirths(candidates,creator,source.cardId,owner,cardFor,minion?['Minion']:['Battleground_spell']);
  if(minion)for(const [entityId]of births){const c=definition(state.entities.get(entityId).cardId,cardFor);if(!c?.races?.some(r=>['ABERRATION','ALL'].includes(r.toUpperCase())))births.delete(entityId);}
  if(!held.length||held.length>requested||held.some(e=>!births.has(id(e))||!current.visible(e,{types:minion?['MINION']:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']}))){unbound('complete-normal-spell-pair-unobserved');continue;}
  const common=births.get(id(held[0])).causes.filter(f=>f.entityId===creator&&f.cardId===source.cardId&&f.owner===owner&&f.channel==='PowerTaskList'
   &&held.every(e=>births.get(id(e)).causes.some(g=>g.frameId===f.frameId))).sort((a,b)=>b.line-a.line);
  const markerId=minion?'BG36_308e':'BG36_307e';
  let frame,frameMembers;
  for(const candidate of common){
   const members=saleMembersInFrame(births,candidate,rows,creator,owner,c.dbfId,markerId,requested);
   if(members.length!==requested||!held.every(e=>members.some(([entityId])=>entityId===id(e))))continue;
   frame=candidate;frameMembers=members;break;
  }
  if(!frame){unbound('normal-spell-creation-frame-unobserved');continue;}
  if(state.parser?.lifeResourceLedger?.().frames.some(f=>f.frameId===frame.frameId
   ||minion&&f.coupledMinionSale&&f.targetId===creator&&f.owner===owner)){
   unbound('normal-spell-creation-still-resolving');continue;
  }
  const members=frameMembers.map(([entityId,birth])=>({entityId,cardId:birth.cardId,birthLine:birth.line}))
   .sort((a,b)=>a.entityId-b.entityId);
  // All original identities must be known. A surviving spell may be used even
  // after its actual partner burned or left through another observed effect.
  // A merely missing second entity is never evidence that there is no partner.
  if(members.some(m=>{if(held.some(e=>id(e)===m.entityId))return false;const e=state.entities.get(m.entityId);
   const played=minion&&golden&&e.tags.ZONE==='PLAY'&&e.zoneTransitions?.some(z=>z.cardId===m.cardId&&z.from==='HAND'&&z.to==='PLAY'&&z.line>m.birthLine&&z.channel==='PowerTaskList'
    &&z.causes?.some(f=>f.type==='PLAY'&&f.entityId===m.entityId&&f.cardId===m.cardId&&f.owner===owner&&f.channel==='PowerTaskList'&&integer(f.frameId)));
   return !current.currentTag(e,'ZONE')||!played&&!['GRAVEYARD','REMOVEDFROMGAME'].includes(e.tags.ZONE)
    &&!(e.tags.ZONE==='SETASIDE'&&e.zoneTransitions?.some(z=>z.from==='HAND'&&z.to==='SETASIDE'&&z.channel==='PowerTaskList'));})){
   unbound('normal-partner-current-zone-unobserved');continue;}
  const uses=[];let historyKnown=!state.parser?.lifeResources?.lost;
  if(golden)for(const m of members){
   const e=state.entities.get(m.entityId),departures=(e.zoneTransitions||[]).filter(z=>z.cardId===m.cardId&&z.from==='HAND'&&z.to!=='HAND'&&z.line>m.birthLine);
   if(departures.length>1||e.tags.ZONE==='HAND'&&departures.length){historyKnown=false;break;}
   for(const z of departures){
    if(z.channel!=='PowerTaskList'||!z.causes?.some(f=>f.owner===owner&&f.channel==='PowerTaskList'&&integer(f.frameId)&&f.line>m.birthLine
      &&integer(f.entityId)&&f.cardId&&['PLAY','POWER','TRIGGER'].includes(f.type))){historyKnown=false;continue;}
    const self=z.causes?.filter(f=>f.entityId===m.entityId&&f.cardId===m.cardId&&f.owner===owner&&f.channel==='PowerTaskList'&&f.line>m.birthLine)??[],
     cast=self.find(f=>f.type==='PLAY');
    if(cast)uses.push({entityId:m.entityId,cardId:m.cardId,line:z.line,frameId:cast.frameId});
    else if(self.length)historyKnown=false;
   }
  }
  if(golden&&(!historyKnown||uses.length>=2)){unbound('golden-use-history-unbound');continue;}
  groups.push({status:'bound',...(minion?{family:'sale-coupled-minion',resourceType:'MINION',race:'ABERRATION',usableCount:golden?2:1}:{}),schema:golden?'wandering-golden-group/v1':held.length===1?'wandering-normal-survivor/v1':'wandering-normal-pair/v1',
   ...(golden?{usesObserved:uses.length,useEvents:uses.sort((a,b)=>a.line-b.line)}:{}),
   ...(golden||held.length===1?{heldMemberIds:held.map(id).sort((a,b)=>a-b)}:{}),gameId:state.gameId,owner,sourceEntityId:creator,sourceCardId:source.cardId,
   dbfId:c.dbfId,frameId:frame.frameId,members});
 }
 return groups;
}
function link(ctx,spell){
 if(!ctx||!spell||!(ctx.hand||[]).some(e=>id(e)===id(spell)&&e.cardId===spell.cardId))return null;
 const group=ctx.wanderingSpellGroups?.find(g=>g.status==='bound'?g.members.some(e=>e.entityId===id(spell)):g.memberIds.includes(id(spell)));
 if(!group)return null;if(group.status!=='bound')return group;
 const held=group.heldMemberIds??group.members.map(m=>m.entityId);
 if(group.gameId!==ctx.gameId||group.owner!==ctx.playerId||group.members.some(m=>held.includes(m.entityId)
  ?!(ctx.hand||[]).some(e=>id(e)===m.entityId&&e.cardId===m.cardId&&e.tags.CONTROLLER===group.owner)
  :(ctx.hand||[]).some(e=>id(e)===m.entityId)))
  return {status:'unbound',reason:'linked-pair-current-inventory-changed'};
 const castContext=_reqSpellRuntimeContext().stamp(ctx);if(!castContext)return {status:'unbound',reason:'linked-pair-current-context-unobserved'};
 const victims=group.schema==='wandering-golden-group/v1'&&group.usesObserved===0?[]:group.members.filter(m=>m.entityId!==id(spell)&&held.includes(m.entityId));
 return {...group,castContext,castEntityId:id(spell),castCardId:spell.cardId,discarded:victims.length===1?victims[0]:null,
  ...(victims.length>1?{discardedMembers:victims}:{})};
}
function discardMembers(proof){return proof.discardedMembers??(proof.discarded?[proof.discarded]:[]);}
function safeDiscardRoster(ctx,partner,cardFor){
 const mappings=require('./sdk-end-turn').sdk(ctx).mappings;
 if(typeof mappings[partner.cardId]?.onThisDiscarded==='function'){
  const c=cardFor(partner.cardId);
  if(partner.cardId!==require('./season15/growing-ooze').CARD_ID&&(!['BG36_301t','BG36_371'].includes(partner.cardId)||!require('./tavern-spell-primary').primaryDefinitionMatches(partner.cardId,c)
   ||!liveRuleBound(partner,c)||![1,2].every(n=>Number.isSafeInteger(require('../data/current-script-slots').read(partner,n).value))))return false;
 }
 for(const e of[...ctx.board||[],...ctx.trinkets||[],...ctx.heroPowers||[]]){
  if(e.tags?.SILENCED===1||e.tags?.DORMANT===1)continue;
  const c=cardFor(e.cardId),known=require('./sdk-discard-growth').IDS.has(e.cardId)||require('./hammer-aura-growth').IDS.has(e.cardId)
   ||!!require('./trinket-specialists').discardGemTrinket.inspect(ctx,e,cardFor)||['BGFYM_005','BG36_114'].includes(e.cardId.replace(/_G$/,''));
  if(!c||!known&&(typeof mappings[e.cardId]?.onDiscard==='function'||/每当.*弃掉|在你弃掉.*后/.test(plain(c.text))))return false;
 }
 return true;
}
function choiceCastLink(ctx,spell,cardFor){
 const proof=link(ctx,spell);
 if(proof?.status!=='bound')return proof;
 return discardMembers(proof).every(v=>{
  const partner=ctx.hand.find(e=>id(e)===v.entityId);
  return partner&&safeDiscardRoster(ctx,partner,cardFor);
 })?proof:{status:'unbound',reason:'linked-choice-discard-callback-unmodeled'};
}
function discardForecast(ctx,proof,cardFor,victim=proof.discarded,root=ctx,options={}){
 const draft=_reqStateSemantics().makeSearchState(ctx);
 const result=require('./resource-growth').applyResourceGrowth(ctx,draft,{simulationOnly:true,linkedDiscardProof:proof,linkedDiscardBindingContext:root,linkedDiscardEntityId:victim.entityId,
  action:{kind:'linkedDiscard',entityId:proof.castEntityId,cardId:proof.castCardId,target:victim.entityId},handEntity:victim.entityId},
  {cards:options.cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),
   random:options.magneticRandom??null,forecastBudget:options.forecastBudget??null});
 if(result.status==='random-branch')return result;
 return result.reasons.length?null:{nextState:draft,events:result.events,resourceGrowthExpected:result.expected};
}
function augment(ctx,effect,targetId,cardFor,spell,options,forecast){
 const randomOwner=options.magneticRandom,randomStart=randomOwner?.offset??0;
 const proof=link(ctx,spell),primary=forecast(ctx,effect,targetId,cardFor,spell,options);if(!proof||!primary.nextState)return primary;
 const boundary=reason=>({...primary,status:'observation-boundary',knownPrefix:false,nextState:undefined,reasons:[...(primary.reasons||[]),reason]});
 if(proof.status!=='bound')return boundary(proof.reason);
 const victims=discardMembers(proof),golden=proof.schema==='wandering-golden-group/v1',casts=primary.castCount??1,
  menu=primary.knownPrefix===true&&primary.acquisition?.mode==='discover';
 if(!victims.length)return primary.status==='deterministic'||primary.knownPrefix===true
  ?{...primary,nextState:{...primary.nextState,flags:{...primary.nextState.flags,linkedDiscardResolution:proof,
    ...(golden?{linkedUseObservationRequired:true}:{})}}}
  :boundary('surviving-linked-primary-unmodeled');
 if(!menu&&primary.status!=='deterministic'||!integer(casts)||victims.some(v=>{
  const partner=ctx.hand.find(e=>id(e)===v.entityId);return !partner||!safeDiscardRoster(ctx,partner,cardFor);
 }))return boundary('linked-discard-callback-order-unmodeled');
 // Discover has no acquired body before the choice. Project the linked
 // discard through the common transition and stop at the existing menu.
 if(menu)return {...primary,nextState:{...primary.nextState,
  flags:{...primary.nextState.flags,linkedDiscardResolution:proof}}};
 const comparable=state=>{const next=_reqStateSemantics().makeSearchState(state);next.hand=next.hand.filter(e=>id(e)!==id(spell));
  next.board=next.board.map(e=>!Array.isArray(e.enchantments)?e:{...e,enchantments:e.enchantments.map(a=>
   a?.projectionOnly===true&&typeof a.entityId==='string'&&a.entityId.startsWith('sludge:')?{...a,originEntityId:null}:a)});return next;};
 function* permutations(xs){if(!xs.length){yield [];return;}for(let i=0;i<xs.length;i++)for(const tail of permutations(xs.filter((_,j)=>j!==i)))yield [xs[i],...tail];}
 // Preserve the main cast order, and enumerate each secondary discard's
 // insertion boundary plus victim order without permuting identical casts.
 // A full golden Willbreaker with one cast has 4! * 5 = 120 schedules.
 function* boundaries(order,at=0,last=0,rows=[]){
  if(at===order.length){yield rows;return;}
  for(let gap=last;gap<=casts;gap++)yield* boundaries(order,at+1,gap,[...rows,{gap,victim:order[at]}]);
 }
 const orderLimit=proof.family==='activate-linked-tavern-spells'&&victims.length===4&&casts===1?120:64;
 const budget=options.forecastBudget,expired=()=>budget&&budget.now('linked-discard.schedule')>=budget.deadline;
 const worlds=new Map();let requiredOrders=0;
 for(const victimOrder of permutations(victims))for(const schedule of boundaries(victimOrder)){
  if(expired())return boundary('admissible-time-budget');
  if(requiredOrders>=orderLimit)return boundary('linked-discard-order-budget-exhausted');
  let state=_reqStateSemantics().makeSearchState(ctx);
  // Replay each possible insertion order against the caller's same choices.
  // Only the common real cast/discard transition advances its owning cursor.
  const scheduleOptions=randomOwner?{...options,magneticRandom:{...randomOwner,offset:randomStart}}:options,
   discardGemEvents=[];
  const insert=(node,gap)=>{
   const events=[];let nextState=node;
   for(const step of schedule.filter(s=>s.gap===gap)){
    const r=discardForecast(nextState,proof,cardFor,step.victim,ctx,scheduleOptions);if(!r)return null;
    if(r.status==='random-branch')return r;
    if(r.resourceGrowthExpected?.discardGems)discardGemEvents.push(r.resourceGrowthExpected.discardGems);
    nextState=r.nextState;events.push(...r.events);
   }return {nextState,events};
  };
  const first=insert(state,0);if(!first)return boundary('linked-discard-orders-incomplete');
  if(first.status==='random-branch')return first;
  state=first.nextState;
  let scheduleBranch=null;
  const r=forecast(state,effect,targetId,cardFor,spell,{...scheduleOptions,afterGuideCast:(node,counts)=>{
   if(counts.requestedCastCount!==casts)return null;
   const inserted=insert(node,counts.castCount);
   if(inserted?.status==='random-branch'){
    scheduleBranch??=inserted;return {nextState:node,events:[]};
   }
   return inserted;
  }});
  if(expired()||r.reasons?.includes('admissible-time-budget'))return boundary('admissible-time-budget');
  if(scheduleBranch)return scheduleBranch;
  if(r.status==='random-branch')return r;
  if(r.status!=='deterministic'||(r.castCount??1)!==casts||!r.nextState)return boundary('linked-discard-orders-incomplete');
  const applied=_reqStateSemantics().makeSearchState(state);applied.transitionEvents=[...(state.transitionEvents||[])];
  _reqSpellForecastState().applySpellForecast(applied,r,{sourceEntityId:id(spell)});state=applied;
  requiredOrders++;const next=comparable(state),key=_reqStateSemantics().hashSearchState(next);
  if(!worlds.has(key))worlds.set(key,{state:next,events:state.transitionEvents||[],discardGemEvents});
 }
 if(worlds.size>1){
  const prefix=_reqStateSemantics().makeSearchState(ctx),consumed=new Set([id(spell),...victims.map(v=>v.entityId)]);
  prefix.hand=prefix.hand.filter(e=>!consumed.has(id(e)));prefix.flags={...prefix.flags,linkedUseObservationRequired:true};
  return {...primary,status:'observation-boundary',knownPrefix:true,nextState:prefix,events:[],
   reasons:[...(primary.reasons||[]),'linked-discard-order-changes-outcome'],
   linkedAdmissible:{proof,requiredOrders,orderGranularity:'complete-cast-and-discard-callbacks',worlds:[...worlds.values()]}};
 }
 // The common transition owns the one real secondary discard. These two
 // projections certify order independence; neither becomes an observed state.
 return {...primary,nextState:{...primary.nextState,flags:{...primary.nextState.flags,linkedDiscardResolution:proof}}};
}
function capture(state,expected,cardFor){
 const clone=e=>e?structuredClone({id:id(e),cardId:e.cardId,tags:e.tags,tagSources:e.tagSources,tagSnapshot:e.tagSnapshot,zoneTransitions:e.zoneTransitions}):null;
 return {gameId:state.gameId,turn:state.turn,playerId:state.humanPlayer?.()?.playerId,watermark:state.parser?.lineNumber,
  observed:observe(state,cardFor).find(g=>g.status==='bound'&&g.frameId===expected.frameId&&g.sourceEntityId===expected.sourceEntityId)??null,
  members:expected.members.map(m=>clone(state.entities.get(m.entityId))),
  ...(expected.family==='trinket-coupled-spell'?{closedDiscardFrames:state.parser.lifeResourceLedger().identityFrames
   .filter(f=>f.cardId==='BG36_307pe'&&f.owner===expected.owner&&f.completed).map(f=>f.frameId)}:{})};
}
function verifyReceipt(expected,before,after){
 const p=before?.linkedDiscardProof,q=after?.linkedDiscardProof;if(!p||!q||!integer(p.watermark)||q.watermark<=p.watermark
  ||p.gameId!==expected.gameId||q.gameId!==p.gameId||q.turn!==p.turn||p.playerId!==expected.owner||q.playerId!==p.playerId)return false;
 const {castEntityId,castCardId,castContext,discarded,discardedMembers,...group}=expected;if(!equal(p.observed,group)
  ||castContext?.turn!==p.turn||castContext?.phase!=='recruit'||castContext?.gameId!==p.gameId||castContext?.playerId!==p.playerId)return false;
 const moveInWindow=(e,z)=>z.cardId===e.cardId&&z.channel==='PowerTaskList'&&z.line>p.watermark&&z.line<=q.watermark;
 const castFrame=(f,causeId,causeCardId)=>f.entityId===causeId&&f.cardId===causeCardId&&f.owner===expected.owner
  &&f.channel==='PowerTaskList'&&f.line>p.watermark;
 const leaves=(e,causeId,causeCardId)=>e?.zoneTransitions?.some(z=>moveInWindow(e,z)&&z.from==='HAND'&&z.to===e.tags.ZONE
  &&z.causes?.some(f=>castFrame(f,causeId,causeCardId))
  &&(expected.family!=='trinket-coupled-spell'||e.id===causeId
   ||z.causes.some(f=>f.cardId==='BG36_307pe'&&q.closedDiscardFrames?.includes(f.frameId))));
 const victims=discardMembers(expected);
 if(!victims.length){
  const old=p.members.find(e=>e?.id===castEntityId),next=q.members.find(e=>e?.id===castEntityId);
  const moves=(next?.zoneTransitions||[]).filter(z=>moveInWindow(next,z)),
   entered=moves.find(z=>z.from==='HAND'&&z.to==='PLAY'
    &&z.causes?.some(f=>f.type==='PLAY'&&castFrame(f,castEntityId,castCardId))),
   settled=entered&&moves.some(z=>z.from==='PLAY'&&z.to===next.tags.ZONE&&z.line>entered.line
    &&z.causes?.some(f=>castFrame(f,castEntityId,castCardId)&&entered.causes.some(a=>a.frameId===f.frameId)));
  if(old?.tags.ZONE!=='HAND'||next?.cardId!==castCardId||next.tags.CONTROLLER!==expected.owner
   ||!(expected.family==='hero-coupled-minion'||expected.resourceType==='MINION'?['PLAY']:['GRAVEYARD','SETASIDE','REMOVEDFROMGAME']).includes(next.tags.ZONE)
   ||!leaves(next,castEntityId,castCardId)&&!settled)return false;
  if(expected.schema==='wandering-golden-group/v1'){
   const remaining=expected.heldMemberIds.filter(n=>n!==castEntityId);
   return remaining.length? q.observed?.schema==='wandering-golden-group/v1'&&equal(q.observed.members,expected.members)
    &&q.observed.usesObserved===expected.usesObserved+1&&equal(q.observed.heldMemberIds,remaining)
    &&q.observed.useEvents.some(u=>u.entityId===castEntityId&&u.cardId===castCardId&&u.line>p.watermark&&u.line<=q.watermark)
    :q.members.every(e=>e&&e.tags.ZONE!=='HAND');
  }
  return expected.schema==='wandering-normal-survivor/v1'&&p.members.filter(e=>e?.id!==castEntityId)
   .every(e=>e.tags.ZONE!=='HAND'&&q.members.some(n=>n?.id===e.id&&n.cardId===e.cardId&&n.tags.ZONE!=='HAND'));
 }
 return victims.every(v=>{
  const old=p.members.find(e=>e?.id===v.entityId),next=q.members.find(e=>e?.id===v.entityId);
  return old&&next&&old.cardId===v.cardId&&next.cardId===old.cardId&&old.tags.CONTROLLER===expected.owner&&next.tags.CONTROLLER===expected.owner
   &&old.tags.ZONE==='HAND'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(next.tags.ZONE)&&current.currentTag(next,'ZONE')&&leaves(next,castEntityId,castCardId);
 });
}
function deploymentExpected(ctx,action,cardFor){
 const source=(ctx.hand||[]).find(e=>id(e)===action.entityId&&e.cardId===action.cardId),group=source&&link(ctx,source),
  context=_reqSpellRuntimeContext().stamp(ctx);
 if(action.kind!=='play'||!source||!context||group?.identityStatus!=='observed-generated-triple'
  ||group.reason!=='linked-merged-member-use-semantics-unobserved'||!definition(source.cardId,cardFor)
  ||source.tags.CONTROLLER!==ctx.playerId||!current.visible(source,{types:['MINION'],zones:['HAND']})
  ||!Number.isInteger(ctx.boardMax)||ctx.board.length>=ctx.boardMax)return null;
 return {schema:'linked-merged-deployment/v1',context,sourceEntityId:id(source),sourceCardId:source.cardId,
  targetId:action.target??null,linkSourceEntityId:group.sourceEntityId,linkSourceCardId:group.sourceCardId,
  sourceStats:{attack:source.tags.ATK,health:source.tags.HEALTH},mergedMembers:group.mergedMembers,
  unresolvedHandIds:group.memberIds.filter(n=>n!==id(source)),
  scope:'current legal minion deployment only; linked discard and remaining uses require actual observation'};
}
function decorateDeployment(candidate,ctx,cardFor){
 const initial=deploymentExpected(ctx,candidate.action,cardFor);if(!initial||candidate.cost!==0)return candidate;
 const bind=node=>{const action=candidate.actionForState?candidate.actionForState(node):candidate.action;
  if(!action)return null;const expected=deploymentExpected({...ctx,...node},action,cardFor);
  return expected?{...action,wanderingDeploymentExpected:expected,
   reason:'先部署当前合法随从补场；配对合成后的弃余和使用次数按实际结果重算'}:null;};
 return {...candidate,action:bind(ctx),actionForState:bind,terminal:true,terminalForState:()=>true,
  modelBoundary:'linked-merged-deployment-awaits-current-result',modelBoundaryForState:()=> 'linked-merged-deployment-awaits-current-result',
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!bind(node)};
}
function deploymentValueView(ctx){
 const pending=ctx.flags?.linkedDeploymentObservation;
 if(pending?.schema!=='linked-merged-deployment/v1')return {context:ctx,detail:null};
 const blocked=new Set(pending.unresolvedHandIds),excluded=ctx.hand.filter(e=>blocked.has(id(e))),
  hand=ctx.hand.filter(e=>!blocked.has(id(e)));
 return {context:{...ctx,hand,handMax:ctx.handMax-excluded.length,projectEndTurn:false},
  detail:{scope:'deployment-prefix resource-use view; unresolved cards remain in observed hand and occupy their slots',
   unresolvedHandIds:excluded.map(id),reservedSlots:excluded.length,actualHandCount:ctx.hand.length,
   actualHandMax:ctx.handMax,exactOutcome:false,endTurnAfterLinkedOutcome:'unpriced'}};
}
function captureDeployment(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),ledger=state.parser.lifeResourceLedger(),
  ids=[action.entityId,...(action.wanderingDeploymentExpected?.unresolvedHandIds||[])];
 return {context:ctx&&_reqSpellRuntimeContext().stamp(ctx),expected:ctx&&deploymentExpected(ctx,action,cardFor),
  watermark:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
  openFrameIds:ledger.frames.map(f=>f.frameId),rows:ids.map(entityId=>{
   const e=state.entities.get(entityId);return e?{id:entityId,cardId:e.cardId,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,
    zoneTransitions:structuredClone(e.zoneTransitions||[])}:null;}).filter(Boolean)};
}
function verifyDeployment(action,before,after){
 const e=action.wanderingDeploymentExpected,p=before?.wanderingDeploymentProof,q=after?.wanderingDeploymentProof,
  a=p?.rows.find(r=>r.id===action.entityId),b=q?.rows.find(r=>r.id===action.entityId);
 if(e?.schema!=='linked-merged-deployment/v1'||!equal(p?.expected,e)||!equal(p.context,q?.context)
  ||p.streamId!==q.streamId||p.epoch!==q.epoch||q.lost||q.watermark<=p.watermark
  ||a?.zone!=='HAND'||b?.zone!=='PLAY'||a.cardId!==e.sourceCardId||b.cardId!==a.cardId
  ||a.owner!==e.context.playerId||b.owner!==a.owner)return false;
 const entered=b.zoneTransitions.find(z=>z.from==='HAND'&&z.to==='PLAY'&&z.channel==='PowerTaskList'&&z.line>p.watermark
  &&z.causes?.some(f=>f.type==='PLAY'&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
   &&f.owner===e.context.playerId&&f.line>p.watermark&&!q.openFrameIds.includes(f.frameId)));
 if(!entered)return false;
 const departed=q.rows.filter(r=>r.id!==e.sourceEntityId&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(r.zone)
  &&r.zoneTransitions.some(z=>z.from==='HAND'&&z.channel==='PowerTaskList'&&z.line>p.watermark
   &&z.causes?.some(f=>f.type==='PLAY'&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
    &&f.owner===e.context.playerId&&!q.openFrameIds.includes(f.frameId))));
 action.wanderingDeploymentReceipt={status:'confirmed-deployment-prefix',deployedEntityId:e.sourceEntityId,
  observedHandIds:q.rows.filter(r=>r.zone==='HAND'&&r.owner===e.context.playerId).map(r=>r.id),
  observedDepartureIds:departed.map(r=>r.id),linkedUseCountKnown:false,
  scope:'actual deployment and observed member departures only; no remaining-use or future-discard rule inferred'};
 return true;
}
function validateAction(state,action,cardFor){
 if(action.wanderingDeploymentExpected){const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
  return !!ctx&&equal(deploymentExpected(ctx,action,cardFor),action.wanderingDeploymentExpected);}
 if(action.wanderingUseExpected){
  const e=action.wanderingUseExpected,ctx=_reqSpellRuntimeContext().fromState(state,cardFor),spell=ctx?.hand.find(s=>id(s)===action.entityId&&s.cardId===action.cardId);
  return !!spell&&equal(link(ctx,spell),e.link)&&equal(boundedFrame(ctx,e.globalKeys),e.before);
 }
 const expected=action.resourceGrowthExpected?.linkedDiscardExpected;
 if(!expected){
  if(action.kind!=='play')return true;
  const raw=state.entities.get(action.entityId),creator=state.entities.get(raw?.tags?.CREATOR);
  if(observe(state,cardFor).some(g=>g.status==='unbound'&&g.memberIds.includes(action.entityId)))return false;
  return !['BG36_100','BG36_100_G','BG36_308','BG36_308_G'].includes(creator?.cardId)&&!willbreaker.IDS.has(creator?.cardId)
   &&!heroCoupledOrigin(raw,creator);
 }
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),spell=ctx?.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId);
 return !!spell&&equal(link(ctx,spell),expected);
}
const hash=value=>require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');
function boundedFrame(ctx,globalKeys=[]){
 const facts=require('./resource-closure').resourceFacts(ctx),handRow=require('./activation-spell-payout').handRow,
  sourceRows=Object.fromEntries(['board','hand','shop','trinkets','heroPowers'].map(zone=>[zone,(ctx[zone]||[]).map(e=>({
   ...handRow(e),attack:e.tags?.ATK??null,health:e.tags?.HEALTH??null,
   silenced:e.tags?.SILENCED??0,dormant:e.tags?.DORMANT??0,
   slots:[1,2,3,4,5,6].map(n=>e.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null),
   attachments:(e.enchantments||[]).filter(a=>integer(a.entityId)&&a.entityId>0).map(a=>({id:a.entityId,cardId:a.cardId,attached:a.attachedEntityId,
    slots:[1,2,3,4,5,6].map(n=>a['tagScriptDataNum'+n]??a.sourceTags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)})).sort((a,b)=>a.id-b.id)
  })).sort((a,b)=>a.id-b.id)])),globals=require('./global-info-state').select(ctx)||{};
 return {context:_reqSpellRuntimeContext().stamp(ctx),gold:ctx.gold,rawHealth:facts.rawHealth,armor:facts.armor,
  board:facts.board,boardOrder:(ctx.board||[]).map(id),handOrder:(ctx.hand||[]).map(id),sources:sourceRows,
  shop:require('./resource-closure').resourceFacts({...ctx,board:ctx.shop||[]}).board,
  deity:ctx.deity?{playerEntityId:ctx.deity.playerEntityId,playerId:ctx.deity.playerId,cardId:ctx.deity.cardId,
   attack:ctx.deity.attack,health:ctx.deity.health}:null,
  bloodGemStats:ctx.bloodGemStats?{attack:ctx.bloodGemStats.attack,health:ctx.bloodGemStats.health}:null,
  globals:Object.fromEntries(globalKeys.map(k=>[k,globals[k]??null]))};
}
function buildBoundedCandidate({brain,ctx,action,entity,targetId,forecast,durationMs=1200}){
 const cache=new WeakMap(),cardFor=cid=>brain.card(cid),sourceId=id(entity),baseAction={...action,cardId:entity.cardId,target:targetId};
 const applyWorld=(draft,world)=>{
  _reqSpellForecastState().projectSpellForecastState(draft,world.state,{sourceEntityId:sourceId});
  for(const key of ['trinkets','heroPowers','questEntities','questRewardEntities'])if(Object.hasOwn(world.state,key))draft[key]=structuredClone(world.state[key]);
  draft.flags={...draft.flags,linkedUseObservationRequired:true};
  draft.transitionEvents=[...(draft.transitionEvents||[]),...world.events];return true;
 };
 const model=node=>{
  if(cache.has(node))return cache.get(node);
  const r=forecast(node),set=r?.linkedAdmissible;if(!set){cache.set(node,null);return null;}
  const states=[];
  for(const world of set.worlds){
   // The same production transition owns the primary play, payment and every
   // remaining common callback, just as it does for bounded Rally outcomes.
   const t=require('./effect-transition').applyCandidateTransition(node,{action:baseAction,handEntity:sourceId,cost:0,
    terminal:true,apply:draft=>applyWorld(draft,world)},{cards:brain.cards});
   if(!t.nextState||!['known','observation_boundary'].includes(t.status)){cache.set(node,null);return null;}
   states.push(t.nextState);
  }
  const globals=require('./global-info-state'),beforeGlobals=globals.select(node)||{},keys=[...new Set(states.flatMap(s=>
   Object.keys(globals.select(s)||{}).filter(k=>!equal((globals.select(s)||{})[k],beforeGlobals[k]))))].sort(),
   hashes=[...new Set(states.map(s=>hash(boundedFrame(s,keys))))].sort(),
   expected={schema:'wandering-bounded-use/v1',scope:'admissible-not-probabilistic',link:set.proof,targetId,
    globalKeys:keys,before:boundedFrame(node,keys),requiredOrders:set.requiredOrders,orderGranularity:set.orderGranularity,
    completeEnumeration:true,outcomeCount:hashes.length,afterHashes:hashes};
  const result={expected,states,prefix:r.nextState};cache.set(node,result);return result;
 };
 const initial=model(ctx);if(!initial)return null;
 return {action:{...baseAction,wanderingUseExpected:initial.expected,growthRouteIds:['observed-linked-cast-bounded'],
   reason:'施放当前法术并触发弃牌成长；按完整可能结果比较，到账后重新规划'},
  handEntity:sourceId,cost:0,utility:0,durationMs,terminal:true,modelBoundary:'linked-cast-order-requires-observation',
  growthRouteIds:['observed-linked-cast-bounded'],validate:node=>!!model(node),
  actionForState:node=>{const m=model(node);return m?{...baseAction,wanderingUseExpected:m.expected,growthRouteIds:['observed-linked-cast-bounded']}:null;},
  apply:(draft,node)=>{const m=model(node);if(!m)return false;
   _reqSpellForecastState().projectSpellForecastState(draft,m.prefix,{sourceEntityId:sourceId});return true;},
  boundedOutcomesFor:node=>{const m=model(node);return m?{scope:'admissible-not-probabilistic',expectedCount:m.states.length,outcomes:m.states}:null;}
 };
}
function validateBoundedAction(state,action,cardFor,{cards}={}){
 if(!validateAction(state,action,cardFor))return {ok:false,reason:'linked-bounded-current-input-changed'};
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),entity=ctx?.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  effects=require('../data/effects'),service=cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),
  profile=entity&&effects.withObservedBuffAmounts(effects.effectProfile(entity.cardId,service),entity);
 if(!profile?.effect||profile.executionReady===false)return {ok:false,reason:'linked-bounded-primary-unmodeled'};
 const forecast=node=>require('./effect-transition').forecastSpellWithBoardTriggers(node,profile.effect,action.target??null,cardFor,entity,{cards:service}),
  candidate=buildBoundedCandidate({brain:{card:cardFor,cards:service},ctx,action,entity,targetId:action.target??null,forecast});
 return {ok:!!candidate&&equal(candidate.action.wanderingUseExpected,action.wanderingUseExpected),reason:'linked-bounded-current-outcomes-changed'};
}
function captureBounded(state,action,cardFor){
 const e=action.wanderingUseExpected,ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 return {link:capture(state,e.link,cardFor),frame:ctx&&boundedFrame(ctx,e.globalKeys)};
}
function verifyBounded(action,before,after){
 const e=action.wanderingUseExpected,p=before?.wanderingBoundedProof,q=after?.wanderingBoundedProof;
 return e?.schema==='wandering-bounded-use/v1'&&e.completeEnumeration===true&&e.outcomeCount>0&&e.afterHashes?.length===e.outcomeCount
  &&action.entityId===e.link.castEntityId&&action.cardId===e.link.castCardId&&(action.target??null)===e.targetId
  &&equal(e.before,p?.frame)&&!!q?.frame&&e.afterHashes.includes(hash(q.frame))
  &&verifyReceipt(e.link,{linkedDiscardProof:p.link},{linkedDiscardProof:q.link});
}
module.exports={PAIR_TRINKET,pairedTrinketRule,observe,link,choiceCastLink,recordSaleMerge,recordHeroMerge,deploymentExpected,decorateDeployment,deploymentValueView,captureDeployment,verifyDeployment,definition,liveRuleBound,safeDiscardRoster,discardMembers,augment,capture,verifyReceipt,validateAction,
 boundedFrame,buildBoundedCandidate,validateBoundedAction,captureBounded,verifyBounded};
