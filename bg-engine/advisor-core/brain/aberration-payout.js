'use strict';
// Current discard -> typed arrival quantity. Random identities are observed,
// never inserted into the planning hand or turned into spendable gold.
const current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),
 activity=require('../data/current-activity'),runtime=require('./spell-runtime-context'),{isDeepStrictEqual:equal}=require('node:util');
const HERO='BG36_HERO_000p',IDS=new Set(['BG36_312','BG36_312_G',HERO]),id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0,
 text=gold=>'<b>发动（{0}）：</b>弃一张牌以随机获取'+(gold?'2张':'一张')+'畸变怪。';
const handRow=e=>({id:id(e),cardId:e?.cardId,cardType:e?.tags?.CARDTYPE,controller:e?.tags?.CONTROLLER,zone:e?.tags?.ZONE});
const hasAberrationRace=races=>Array.isArray(races)&&(races.includes('ABERRATION')||races.includes('ALL'));
function definitionBound(cid,cardFor){const c=cardFor?.(cid),gold=cid==='BG36_312_G';
 if(cid===HERO)return c?.id===cid&&c.dbfId===134503&&c.type==='Hero_power'&&c.set==='Battlegrounds'
  &&c.text==='弃一张牌以随机获取一张畸变怪。'&&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===null);
 return IDS.has(cid)&&c?.id===cid&&c.dbfId===(gold?132216:132215)&&c.type==='Minion'&&c.set==='Battlegrounds'&&c.text===text(gold)
  &&[0,null,null,null,null,null].every((v,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===v
   &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===v));}
function inspect(ctx,source,targetId,cardFor){const fail=reason=>({status:'observation-boundary',reason}),t=source?.tags||{},cid=source?.cardId,
 hero=cid===HERO,sourceType=hero?'HERO_POWER':'MINION',sourceTypes=[sourceType],
 context=runtime.stamp(ctx),baseCost=hero?(current.currentTag(source,'COST')?t.COST:null):source&&slots.read(source,1).value,
 cost=hero?baseCost:Object.hasOwn(t,'INTERACTABLE_OBJECT_COST')?(current.currentTag(source,'INTERACTABLE_OBJECT_COST')?t.INTERACTABLE_OBJECT_COST:null):baseCost;
 if(!definitionBound(cid,cardFor))return fail('aberration-payout-definition-unbound');
 if(!context||!current.visible(source,{types:sourceTypes})||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'
  ||(hero?ctx.heroPowers||[]:ctx.board||[]).filter(e=>id(e)===id(source)&&e.cardId===cid).length!==1
  ||activity.read(source,'SILENCED',{types:sourceTypes}).value!==false||activity.read(source,'DORMANT',{types:sourceTypes}).value!==false
  ||!current.currentTag(source,'EXHAUSTED')||t.EXHAUSTED!==0
  ||!integer(baseCost)||!integer(cost)||!Number.isFinite(ctx.gold)||ctx.gold<cost
  ||!hero&&[2,3,4,5,6].some(n=>t['TAG_SCRIPT_DATA_NUM_'+n]!=null)
  ||t.CARDTEXT!=null&&(!current.currentTag(source,'CARDTEXT')||!(hero?[cardFor(cid).text]:[text(cid.endsWith('_G')),text(cid.endsWith('_G')).replace('{0}',String(baseCost))]).includes(t.CARDTEXT)))
  return fail('aberration-payout-current-source-unbound');
 const hand=ctx.hand||[],max=ctx.handMax,target=hand.find(e=>id(e)===targetId);
 if(!integer(max)||!max||!hand.length||hand.length>max||new Set(hand.map(id)).size!==hand.length
  ||hand.some(e=>!integer(id(e))||!id(e)||!e.cardId||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND')
  ||!target||!current.visible(target,{zones:['HAND'],types:['MINION','SPELL','BATTLEGROUND_SPELL']}))return fail('aberration-payout-current-hand-unbound');
 const count=cid.endsWith('_G')?2:1,room=max-hand.length+1,arrivals=Math.min(count,room),
  jointDiscardCapacity=require('./resource-growth').discardShrineCapacity(ctx,target,count,{getCard:cardFor});
 return {status:'known',expected:{schemaVersion:1,context,sourceEntityId:id(source),sourceCardId:cid,dbfId:hero?134503:cid.endsWith('_G')?132216:132215,
  owner:ctx.playerId,heroCardId:ctx.heroCardId,cost,baseCost,count,requested:count,arrivals,burned:arrivals===count?0:null,
  handMax:max,discarded:handRow(target),handBefore:hand.map(handRow).sort((a,b)=>a.id-b.id),
  ...(jointDiscardCapacity?{jointDiscardCapacity}:{}),
  resourceInputs:{deity:ctx.deity??null,sources:(ctx.board||[]).filter(e=>/^(BG36_109|BGFYM_005|BG36_114)(?:_G)?$/.test(e.cardId))
   .map(e=>({entityId:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,silenced:e.tags.SILENCED??null,dormant:e.tags.DORMANT??null,
    parameters:[1,2,3,4,5,6].map(n=>e.tags['TAG_SCRIPT_DATA_NUM_'+n]??null)}))},
  scope:'current typed aberration quantity and known resource callbacks; random bodies, sell income and next options require observation'}};
}
function buildCandidates({action,entity,ctx,brain,durationMs=1800}){
 if(!entity||action.kind!==(entity.cardId===HERO?'heroPower':'activate')||!IDS.has(entity.cardId))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const expectedFor=node=>{const r=inspect(node,findSource(node,action.entityId),target,cid=>brain.card(cid));return r.status==='known'?r.expected:null;},
   expected=expectedFor(ctx);if(!expected)return [];
  const investmentFor=node=>{
   const held=(node.hand||[]).find(e=>id(e)===target),
    round=Number.isInteger(node.round)?node.round:Number.isInteger(node.turn)?Math.ceil(node.turn/2):ctx.round;
   return brain.experiment?.sevenPillars===true
    ?require('./economy-investment').corruptedCoinInvestment({entity:held,ctx:{...node,round},cardFor:cid=>brain.card(cid)}):null;
  };
  const investment=investmentFor(ctx);
  const bind=node=>{const e=expectedFor(node);if(!e)return null;
   const inv=investmentFor(node);
   return {...action,cardId:entity.cardId,target,targetZone:'HAND',aberrationPayoutExpected:e,
    ...(inv?{discardCapacityExpected:{context:runtime.stamp(node),sourceEntityId:action.entityId,
     sourceCardId:entity.cardId,targetEntityId:target,targetCardId:'BG36_303',
     capacityIncrease:inv.capacityIncrease,currentGoldGain:0}}:{}),
    activation:{kind:'generate-aberration',cost:e.cost,amount:e.count},
    reason:inv?'弃掉腐蚀的铸币换畸变怪：比较未来上限投资与现在2金；实际到账后重算用途':'比较弃牌换畸变怪及当前成长；实际到账后重算用途'};};
  const source=ctx.hand.find(e=>id(e)===target),spellGain=source.tags.CARDTYPE==='MINION'?0:
   Math.max(0,require('./spell-purchase').assessSpellPurchase(source,ctx,brain,0).value||0),
   forgone=investment?Math.max(0,spellGain-.3):spellGain;
  return [{action:bind(ctx),cost:expected.cost,handEntity:target,utility:-forgone,
   ...(investment?{investment}:{}),durationMs,terminal:true,
   growthRouteIds:['current-discard-aberration-resource'],
   modelBoundary:'aberration-arrival-identity-requires-observation',actionForState:bind,
   validate:node=>!node.flags?.activated?.[action.entityId]&&!!expectedFor(node),
   apply:(draft,node)=>{const e=expectedFor(node);if(!e||node.flags?.activated?.[action.entityId])return false;
    draft.flags={...draft.flags,activated:{...(draft.flags?.activated||{}),[action.entityId]:true},aberrationPayoutObservationRequired:{expected:e}};return true;}}];
 });
}
function findSource(ctx,entityId){return [...ctx.board||[],...ctx.heroPowers||[]].find(e=>id(e)===entityId);}
function arrivalCount(before,draft,candidate,cards){const e=candidate.action?.aberrationPayoutExpected;
 if(!e)return 0;const r=inspect(before,findSource(before,candidate.action.entityId),candidate.action.target,cid=>cards?.getCard?.(cid,false));
 return r.status==='known'&&equal(r.expected,e)&&candidate.handEntity===e.discarded.id
  &&equal(draft.flags?.aberrationPayoutObservationRequired?.expected,e)
  &&equal(draft.hand.map(handRow).sort((a,b)=>a.id-b.id),e.handBefore.filter(x=>x.id!==e.discarded.id))
  ?e.jointDiscardCapacity?.totalArrivals??e.arrivals:0;
}
function potential(ctx){const e=ctx.pendingAberrationPayout?.expected??ctx.flags?.aberrationPayoutObservationRequired?.expected,none={count:0,total:0};
 if(!e||!IDS.has(e.sourceCardId)||!equal(runtime.stamp(ctx),e.context)||!integer(e.arrivals)||!e.arrivals
  ||!equal((ctx.hand||[]).map(handRow).sort((a,b)=>a.id-b.id),e.handBefore.filter(x=>x.id!==e.discarded.id))
  ||!findSource(ctx,e.sourceEntityId)||findSource(ctx,e.sourceEntityId).cardId!==e.sourceCardId
  ||findSource(ctx,e.sourceEntityId).tags.CONTROLLER!==e.owner)return none;
 const count=e.jointDiscardCapacity?.totalArrivals??e.arrivals;
 return {count,total:.1*count,scope:'conditional unnamed minion inventory policy asset; no body, sell income or second callback credit'};
}
function fromState(state,cardFor){const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 ctx.handMax=state.entities.get(state.humanPlayer?.()?.entityId)?.tags.MAXHANDSIZE??state.snapshot?.()?.capacityRules?.handMax??null;return ctx;}
function validateAction(state,action,cardFor){const ctx=fromState(state,cardFor);if(!ctx||action.kind!==(action.cardId===HERO?'heroPower':'activate')||!action.aberrationPayoutExpected)return false;
 const r=inspect(ctx,findSource(ctx,action.entityId),action.target,cardFor);return r.status==='known'&&equal(r.expected,action.aberrationPayoutExpected)
  &&action.activation?.kind==='generate-aberration'&&action.activation.cost===r.expected.cost&&action.activation.amount===r.expected.count;}
function capture(state,action,cardFor){const ctx=fromState(state,cardFor),source=ctx&&findSource(ctx,action.entityId),rows=[...state.entities.values()],
 ledger=state.parser.lifeResourceLedger?.(),owner=ctx?.playerId,
 settledPowers=ledger?.identityFrames.filter(f=>f.entityId===action.entityId&&f.cardId===action.cardId&&f.owner===owner
  &&f.type==='POWER'&&f.targetId===action.target&&f.channel==='PowerTaskList'&&f.completed
  &&f.completedAtSource?.channel==='PowerTaskList').map(f=>({frameId:f.frameId,line:f.line,endLine:f.completedAtSource.line}));
 return {context:runtime.observedStamp(state),watermark:state.parser?.lineNumber??null,existingIds:rows.map(id),
  selection:ctx?inspect(ctx,source,action.target,cardFor):null,handMax:ctx?.handMax,
  generatedAcquisition:require('./triple-reward').captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId}),
  openFrameIds:ledger?.frames.map(f=>f.frameId)||[],settledPowers:settledPowers??[],
  hand:rows.filter(e=>e.tags.CONTROLLER===ctx?.playerId&&e.tags.ZONE==='HAND').map(e=>{
   const c=cardFor?.(e.cardId),f=require('../data/card-catalog.json').records[e.cardId];
   return {...structuredClone(e),definition:c?.id===e.cardId&&c.dbfId===f?.identity.dbfId&&equal(c.races,f.printed.races)?{dbfId:c.dbfId,type:c.type,set:c.set,races:c.races}:null};})};}
function verify(action,before,after){
 const e=action.aberrationPayoutExpected,joint=e?.jointDiscardCapacity;
 let shrineCount=0;
 if(action.resourceGrowthExpected?.discardShrineArrivals?.length){
  const receipt=require('./resource-growth').discardShrineReceipt(action,before,after);
  if(!receipt||!after.aberrationPayoutProof)return false;
  const secondary=new Set(receipt.arrivals.map(e=>e.entityId));
  shrineCount=secondary.size;
  after={...after,handCards:after.handCards.filter(e=>!secondary.has(e.id)),
   aberrationPayoutProof:{...after.aberrationPayoutProof,hand:after.aberrationPayoutProof.hand.filter(e=>!secondary.has(e.id))}};
 }
 const p=before?.aberrationPayoutProof,q=after?.aberrationPayoutProof;
 if(action.kind!==(action.cardId===HERO?'heroPower':'activate')||!e||p?.selection?.status!=='known'||!equal(p.selection.expected,e)||!equal(p.context,q?.context)
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||p.handMax!==q.handMax||p.handMax!==e.handMax
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<p.watermark
  ||after.gold!==before.gold-e.cost||action.target!==e.discarded.id||action.activation?.kind!=='generate-aberration'
  ||action.activation.cost!==e.cost||action.activation.amount!==e.count)return false;
 const a=before.entity,b=after.entity;if(a?.zone!=='PLAY'||[a,b].some(x=>!x||x.id!==e.sourceEntityId||x.cardId!==e.sourceCardId||x.controller!==e.owner||x.cardType!==(action.cardId===HERO?'HERO_POWER':'MINION')))return false;
 const target=after.targetEntity;if(!target||target.id!==e.discarded.id||target.cardId!==e.discarded.cardId||target.controller!==e.owner||!['GRAVEYARD','REMOVEDFROMGAME','SETASIDE'].includes(target.zone))return false;
 if(joint&&(!action.resourceGrowthExpected?.discardShrineArrivals?.length
  ||!q.settledPowers?.some(f=>f.line>p.watermark&&f.endLine<=q.watermark)))return false;
 const owns=f=>f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.owner;
 // Applied POWER may close while the outer PLAY is still displaying results.
 const settledPower=z=>z.causes?.some(f=>owns(f)&&f.type==='POWER'&&f.targetId===e.discarded.id
  &&q.settledPowers?.some(pw=>pw.frameId===f.frameId&&pw.line===f.line&&pw.line>p.watermark
   &&pw.line<=z.line&&z.line<=pw.endLine&&pw.endLine<=q.watermark));
 // A reward can enter HAND, merge with owned copies, and free capacity for
 // the next reward. Its surviving hand count is not the generated count.
 const merged=joint?null:require('./triple-reward').verifyGeneratedAcquisition(e,p,q,before,after,{creatorIds:[e.sourceEntityId],removedEntityId:e.discarded.id,
  acceptCard:(row,raw)=>row.cardType==='MINION'&&hasAberrationRace(require('../data/card-catalog.json').records[raw.cardId]?.printed.races)});
 if(merged?.confirmed){
  // The activating minion can be one of the three actual consumed copies.
  // Only that same acquisition proof allows the original source to leave PLAY.
  if(b.zone!=='PLAY'&&!merged.consumedBoardCopies.some(row=>row.id===e.sourceEntityId&&row.cardId===e.sourceCardId&&row.controller===e.owner))return false;
  const closed=merged.incomingIds.every(id=>q.generatedAcquisition.rows.find(row=>row.id===id)?.zoneTransitions?.some(z=>{
   if(z.to!=='HAND'||z.line<=p.watermark)return false;
   const frame=z.causes?.find(f=>owns(f)&&f.line>p.watermark);
   return settledPower(z)||frame&&!q.openFrameIds.includes(frame.frameId);
  }));
  if(closed)action.generatedAcquisitionReceipt={...merged,status:'confirmed'};
  return closed;
 }
 if(b.zone!=='PLAY'||q.generatedAcquisition.rows.some(row=>row.tags.ZONE==='HAND'&&row.tags.PREMIUM===1&&!p.existingIds.includes(row.id)))return false;
 const survivors=e.handBefore.filter(x=>x.id!==e.discarded.id),added=q.hand.filter(x=>!p.existingIds.includes(id(x)));
 if(joint&&!joint.allocations.some(r=>r.primaryArrivals===added.length&&r.secondaryArrivals===shrineCount))return false;
 const arrivals=joint?added.length:e.arrivals;
 if(added.some(row=>row.zoneTransitions?.some(z=>z.to==='HAND'&&z.line>p.watermark
  &&z.causes?.some(f=>owns(f)&&q.openFrameIds.includes(f.frameId))&&!settledPower(z))))return false;
 if(q.hand.length!==survivors.length+arrivals||added.length!==arrivals||new Set(q.hand.map(id)).size!==q.hand.length
  ||survivors.some(x=>!equal(handRow(q.hand.find(y=>id(y)===x.id)),x)))return false;
 return added.every(row=>{const t=row.tags,c=row.definition,snap=row.tagSnapshot;
  return c?.type==='Minion'&&c.set==='Battlegrounds'&&hasAberrationRace(c.races)&&t.CARDTYPE==='MINION'&&t.CONTROLLER===e.owner&&t.ZONE==='HAND'&&t.CREATOR===e.sourceEntityId
   &&integer(id(row))&&id(row)>0&&snap?.complete===true&&snap.channel==='PowerTaskList'&&snap.line>p.watermark&&!Object.hasOwn(snap,'hiddenAt')
   &&['CONTROLLER','ZONE','CARDTYPE','CREATOR'].every(k=>current.currentTag(row,k)&&row.tagSources?.[k]?.channel==='PowerTaskList'&&row.tagSources[k].line>p.watermark&&row.tagSources[k].line<=q.watermark);
 });
}
module.exports={HERO,IDS,definitionBound,inspect,buildCandidates,arrivalCount,potential,validateAction,capture,verify};
