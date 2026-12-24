'use strict';
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
const _reqBattlecryReplayActor = () => require('./battlecry-replay-actor');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqChestSequence = () => require('./chest-sequence');
// A chest is an unplayable, non-discardable timed resource. Its current
// countdown and source are distinct from the unidentified golden result.
const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 spend=require('./spend-bounty'),IDS=new Set(['BG36_523','BG36_523_G']),CHEST=current.LOCKED_CHEST,
 integer=n=>Number.isSafeInteger(n)&&n>=0,
 row=e=>({id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE}),
 rows=list=>list.map(row).sort((a,b)=>a.id-b.id),key=spend.actionIdentity,
 literal='在你花掉{2}枚铸币后，获取一张上锁宝箱。如果你已有宝箱，改为使其提前{3}回合打开。<i>（还剩{0}枚！）</i>',
 chestText='<b>无法使用</b>。5回合后，打开宝箱并随机获取一张具有类型的金色随从牌！<i>（还剩{0}回合！）</i>',
 rendered=(remaining,threshold,advance)=>literal.replaceAll('{0}',remaining).replaceAll('{2}',threshold).replaceAll('{3}',advance);
const resourceUnits=r=>r.kind==='chest'?1/(1+r.remaining):1;
const sequenceAssetUnits=s=>(s.chestAfter==null?0:resourceUnits({kind:'chest',remaining:s.chestAfter}))+s.finalResources.reduce((n,r)=>n+resourceUnits(r),0);
function lockboxDelta({initial,final,retainedGolden}){
 const value=remaining=>remaining===null?0:resourceUnits({kind:'chest',remaining});
 return value(final.remaining)+retainedGolden-value(initial.remaining);
}
function chestDefinition(cardFor){const c=cardFor(CHEST);return c?.id===CHEST&&c.dbfId===132766&&c.type==='Spell'&&c.set==='Battlegrounds'
 &&c.text===chestText&&c.tags?.CANT_DISCARD===1&&c.tags.LITERALLY_UNPLAYABLE===1
 &&[5,null,null,null,null,null].every((v,i)=>(c.scriptNums?.[i]??null)===v);}
function chest(e,ctx,cardFor){const t=e?.tags||{},n=e&&_reqDataCurrentScriptSlots().read(e,1).value;
 return e?.cardId===CHEST&&chestDefinition(cardFor)&&current.visible(e,{types:['SPELL'],zones:['HAND']})&&t.CONTROLLER===ctx.playerId&&t.ZONE==='HAND'
  &&t.CARDTYPE==='SPELL'&&integer(n)&&n>=1&&t.CANT_DISCARD===1&&t.LITERALLY_UNPLAYABLE===1
  &&[2,3,4,5,6].every(i=>t['TAG_SCRIPT_DATA_NUM_'+i]==null)
  &&(!Object.hasOwn(e,'scriptDataNum1')||e.scriptDataNum1===n)
  &&[t.CARDTEXT,e.cardText].every(s=>s==null||s===chestText||s===chestText.replaceAll('{0}',n))
  ?{entityId:e.id,cardId:CHEST,remaining:n}:null;}
function source(e,ctx,cardFor){const c=cardFor(e?.cardId),t=e?.tags||{},gold=e?.cardId==='BG36_523_G',
 printed=require('../data/card-catalog.json').records[e?.cardId]?.printed,
 remaining=_reqDataCurrentScriptSlots().read(e,1).value,threshold=_reqDataCurrentScriptSlots().read(e,3).value,
 advance=_reqDataCurrentScriptSlots().read(e,4).value;
 if(!IDS.has(e?.cardId)||c?.id!==e.cardId||c.dbfId!==(gold?132763:132762)||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==literal
  ||printed.scriptSlots.some((v,i)=>(c.scriptNums?.[i]??null)!==v)
  ||!(current.visible(e)||require('./minion-copy').historyCopySource(e,ctx.playerId))
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||!integer(t.HEALTH)||t.HEALTH<=(t.DAMAGE??0)||![remaining,threshold,advance].every(n=>integer(n)&&n>=1)||remaining>threshold
  ||[2,5,6].some(i=>t['TAG_SCRIPT_DATA_NUM_'+i]!=null)
  ||[1,3,4].some(i=>Object.hasOwn(e,'scriptDataNum'+i)&&e['scriptDataNum'+i]!==t['TAG_SCRIPT_DATA_NUM_'+i])
  ||[t.CARDTEXT,e.cardText].some(s=>s!=null&&s!==literal&&s!==rendered(remaining,threshold,advance)))return null;
 return {entityId:e.id,cardId:e.cardId,owner:ctx.playerId,remaining,threshold,advance};
}
function inspect(ctx,cost,cardFor){const candidates=(ctx.board||[]).filter(e=>IDS.has(e.cardId)
 &&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true),sources=candidates.map(e=>source(e,ctx,cardFor));
 if(!sources.length)return {status:'none',sources:[]};
 if(!runtime.stamp(ctx)||!integer(cost)||sources.some(s=>!s)||new Set(sources.map(s=>s.entityId)).size!==sources.length)
  return {status:'unmodeled',sources:[],reason:'spend-chest-current-source-unbound'};
 return {status:'bound',sources:sources.map(s=>{const triggers=cost<s.remaining?0:1+Math.floor((cost-s.remaining)/s.threshold);
  return {...s,triggers,after:s.remaining-cost+triggers*s.threshold};})};
}
function updateChest(e,remaining){const out={...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:remaining},scriptDataNum1:remaining},old=e.tags.TAG_SCRIPT_DATA_NUM_1;
 if(out.tags.CARDTEXT===chestText.replaceAll('{0}',old))out.tags.CARDTEXT=chestText.replaceAll('{0}',remaining);
 if(out.cardText===chestText.replaceAll('{0}',old))out.cardText=chestText.replaceAll('{0}',remaining);return out;}
function recordInPlaceOpening(chest,to,source,frames){
 const frame=frames.at(-1),t=chest.tags,count=chest.tagSources?.TAG_SCRIPT_DATA_NUM_1;
 if(frame?.type!=='TRIGGER'||frame.channel!=='PowerTaskList'||frame.effectIndex!==2
  ||frame.cardId!==CHEST||frame.entityId!==chest.id||frame.owner!==t.CONTROLLER
  ||t.ZONE!=='HAND'||t.CARDTYPE!=='SPELL'||t.TAG_SCRIPT_DATA_NUM_1!==0||count?.channel!=='PowerTaskList'
  ||!current.currentTag(chest,'TAG_SCRIPT_DATA_NUM_1')||!current.lockedChestReward(to))return;
 frame.chestHatch={channel:source.channel,line:source.line,countdownLine:count.line,owner:frame.owner,
  slot:t.ZONE_POSITION,from:CHEST,to,
  causes:frames.map(f=>({frameId:f.frameId,entityId:f.entityId,cardId:f.cardId,line:f.line}))};
}
function observedInPlaceOpening(row,owner,fromLine,toLine){
 const mark=row?.chestHatch,s=row?.tagSnapshot;
 if(mark?.from!==CHEST||mark.owner!==owner||mark.to!==row.cardId||mark.channel!=='PowerTaskList'
  ||mark.countdownLine<=fromLine||mark.frameLine<=fromLine||mark.closedLine>toLine
  ||s?.previousCardId!==CHEST||s.line!==mark.line||row.tags.CONTROLLER!==owner||row.tags.PREMIUM!==1
  ||row.tags.ZONE_POSITION!==mark.slot||!current.currentTag(row,'PREMIUM')||!current.visible(row,{zones:['HAND']})
  ||!current.lockedChestReward(row.cardId))return null;
 return mark;
}
const chestBattlecryText='<b>战吼：</b>获取一张上锁宝箱。如果你已有宝箱，改为使其提前{0}回合打开。';
const timewarpBattlecryText='<b>战吼，亡语，<b>进击：</b></b>获取一张上锁宝箱。如果你已有宝箱，改为使其提前{0}回合打开。';
const chestBattlecries={
 BG36_520:{dbfId:132756,text:chestBattlecryText},BG36_520_G:{dbfId:132757,text:chestBattlecryText},
 BG37_Giant_230:{dbfId:136278,text:timewarpBattlecryText,clientBuild:260747},
 BG37_Giant_230_G:{dbfId:136279,text:timewarpBattlecryText,clientBuild:260747},
};
const BATTLECRIES=new Set(Object.keys(chestBattlecries));
function inspectBattlecry(ctx,e,cardFor,{actor=null,zone=actor?'PLAY':'HAND',requireStamp=true,replays=1}={}){
 const actors=_reqBattlecryReplayActor(),actorBinding=actor&&actors.sourceBinding(ctx,actor,cardFor),
  list=zone==='PLAY'?ctx.board:ctx.hand,
  c=e&&cardFor(e.cardId),rule=chestBattlecries[e?.cardId],amount=e&&_reqDataCurrentScriptSlots().read(e,1).value,t=e?.tags||{};
 if((requireStamp&&!runtime.stamp(ctx))||!rule||c?.id!==e.cardId||c.dbfId!==rule.dbfId
  ||(rule.clientBuild&&(ctx.mode!=='solo'||(ctx.clientBuild??ctx.game?.clientBuild)!==rule.clientBuild))
  ||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==rule.text||!chestDefinition(cardFor)
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!==zone||t.CARDTYPE!=='MINION'||!current.visible(e,{zones:[zone]})
  ||!list?.some(x=>x.id===e.id&&x.cardId===e.cardId)||activity.read(e,'SILENCED').value!==false
  ||activity.read(e,'DORMANT').value!==false||!integer(amount)||!amount
  ||!_reqDataCurrentScriptSlots().unused(e,2)
  ||t.CARDTEXT!=null&&![rule.text,rule.text.replaceAll('{0}',String(amount))].includes(t.CARDTEXT)
  ||(actor&&(!actorBinding||actorBinding.entityId===e.id||ctx.flags?.activated?.[actorBinding.entityId]
    ||ctx.flags?.heroReplayOptionUsed?.[actorBinding.entityId]!=null||!Number.isFinite(ctx.gold)||ctx.gold<actorBinding.cost)))return null;
 const rewardKind=zone==='HAND'?require('./copy-eligibility').goldenPlayReward(e,ctx,cardFor):'none',
  reward=rewardKind==='none'?null:require('./triple-reward').earnedGoldenReward(e,ctx,cardFor);
 if(reward&&(!reward.entitled||reward.handSlots!==1))return null;
 const advance=require('../engine/adapters/engine-lockbox-order-adapter').battlecryAdvance(e,amount,ctx),
  repeats=require('./battlecry-repeat').battlecryRepeats(ctx,cardFor,{replays:actor?actorBinding.replays:replays,source:e});
 if(!advance||repeats.status!=='known')return null;
 return {sourceEntityId:e.id,sourceCardId:e.cardId,amount,advance,count:repeats.count,
  repeatSources:repeats.sources,consumed:repeats.consumed,
  ...(reward?{earnedReward:reward}:{}),
  ...(actor?{replayActor:{kind:actors.actionKind(actorBinding.cardId),...actorBinding}}:{})};
}
function bindBattlecry(candidate,ctx,brain){
 if(candidate.action.kind!=='play'||candidate.action.target!=null||!BATTLECRIES.has(candidate.addBoard?.cardId))return null;
 const inspect=node=>inspectBattlecry(node,node.hand.find(e=>e.id===candidate.action.entityId),id=>brain.card(id));
 if(!inspect(ctx))return null;
 return {...candidate,terminal:false,utility:0,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!inspect(node),
  apply:(draft,node)=>{const e=inspect(node);if(!e||candidate.apply?.(draft,node)===false)return false;
   if(e.consumed.length)draft.trinkets=draft.trinkets.map(t=>e.consumed.some(s=>s.entityId===t.id)
    ?{...t,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:t);
   return true;
  }};
}
function inspectReplay(ctx,sourceId,targetId,cardFor,cards=null){
 const actors=_reqBattlecryReplayActor(),actor=actors.sourceBinding(ctx,actors.findSource(ctx,sourceId),cardFor),
  target=ctx.board?.find(e=>e.id===targetId);
 if(!actor||!target||sourceId===targetId||!Number.isFinite(ctx.gold)||ctx.gold<actor.cost
  ||ctx.flags?.activated?.[sourceId]||ctx.flags?.heroReplayOptionUsed?.[sourceId]!=null)return null;
 const action={kind:actors.actionKind(actor.cardId),entityId:sourceId,cardId:actor.cardId,target:targetId,
  ...actors.actionFields(actor)},draft={...ctx,gold:ctx.gold-actor.cost,board:structuredClone(ctx.board||[]),
  hand:structuredClone(ctx.hand||[]),trinkets:structuredClone(ctx.trinkets||[]),flags:{...ctx.flags}},
  r=project(ctx,draft,{action,cost:actor.cost},{cards:cards??{getCard:cardFor}});
 return ['known','observation_boundary'].includes(r.status)&&r.expected?.primaryBattlecry?.replayActor?r.expected:null;
}
function bindReplayCandidate(candidate,ctx,brain){
 const actors=_reqBattlecryReplayActor();
 if(!actors.matchesAction(candidate.action))return null;
 const cache=new WeakMap(),cardFor=id=>brain.card(id),expected=node=>{
  if(!cache.has(node))cache.set(node,inspectReplay(node,candidate.action.entityId,candidate.action.target,cardFor,brain.cards));
  return cache.get(node);
 },initial=expected(ctx);
 if(!initial||initial.primaryBattlecry.replayActor.cost!==candidate.cost)return null;
 const bind=node=>{const e=expected(node);if(!e)return null;
  const boundAction={...candidate.action,...actors.actionFields(e.primaryBattlecry.replayActor,candidate.action),
   reason:'重触发上锁宝箱战吼：比较费用、重复次数与宝箱推进；到账后继续经营'};
  return {...boundAction,spendChestExpected:{...e,action:key(boundAction)}};};
 return {...candidate,action:bind(ctx),actionForState:bind,utility:0,terminal:initial.arrivals>0,
  modelBoundary:initial.arrivals>0?'random-chest-golden-minion-requires-observation':null,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!expected(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||e.primaryBattlecry.replayActor.cost!==candidate.cost||candidate.apply?.(draft,node)===false)return false;
   if(e.primaryBattlecry.consumed.length)draft.trinkets=draft.trinkets.map(t=>e.primaryBattlecry.consumed.some(s=>s.entityId===t.id)
    ?{...t,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:t);
   if(e.primaryBattlecry.replayActor.kind==='activate')draft.flags={...draft.flags,activated:{...draft.flags?.activated,[candidate.action.entityId]:true}};
   return true;
  }};
}
function buildReplayCandidates({action,entity,ctx,brain,durationMs=1200}){
 const actors=_reqBattlecryReplayActor(),actor=actors.sourceBinding(ctx,entity,id=>brain.card(id));
 if(!actor||!actors.matchesAction({...action,cardId:actor.cardId}))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const candidate=bindReplayCandidate({action:{...action,cardId:actor.cardId,target,targetZone:'PLAY',
   ...actors.actionFields(actor,action)},cost:actor.cost,durationMs,utility:0},ctx,brain);
  return candidate?[candidate]:[];
 });
}
function project(before,draft,candidate,{cards,otherOutput=false}={}){
 const cardFor=id=>cards?.getCard?.(id,false),actors=_reqBattlecryReplayActor(),
  primary=candidate.action.kind==='play'&&candidate.cost===0
   ?inspectBattlecry(before,before.hand.find(e=>e.id===candidate.action.entityId),cardFor)
   :actors.matchesAction(candidate.action)
    ?inspectBattlecry(before,before.board.find(e=>e.id===candidate.action.target),cardFor,{actor:actors.findSource(before,candidate.action.entityId)}):null;
 if(candidate.cost===0&&!primary)return {status:'none'};
 let bound=inspect(before,candidate.cost,cardFor);
 const unknown=reason=>{draft.flags={...draft.flags,automaticTriggerObservationRequired:{reason,sources:bound.sources||[]}};
  return {status:'observation_boundary',reasons:[reason]};};
 if(primary&&bound.status!=='none')return unknown('spend-chest-replay-and-payment-order-requires-observation');
 if(bound.status==='none'&&primary)bound={status:'bound',sources:[]};if(bound.status==='none')return bound;
 if(bound.status!=='bound')return unknown(bound.reason);
 const joint=_reqResourcePaymentJoin().bound(before,candidate.action,cardFor),peerIds=new Set(joint?.bountySources.map(s=>s.entityId)||[]);
 const reward=primary?.earnedReward,rewardProjection=draft.flags?.tripleRewardProjection,
  sharesReward=reward&&rewardProjection?.stage==='golden-play'&&rewardProjection.goldenId===primary.sourceEntityId
   &&equal(reward,rewardProjection.reward);
 if(reward&&!sharesReward)return unknown('spend-chest-earned-reward-unbound');
 if(otherOutput||(before.board||[]).some(e=>!IDS.has(e.cardId)&&!peerIds.has(e.id)&&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true
   &&/在你花掉|在你花费|每当你花掉/.test(cardFor(e.cardId)?.text||''))
  ||['automaticTriggerObservationRequired','bountyPayoutObservationRequired','tripleObservationRequired','gemPayoutObservationRequired',
    'knownSpellPayoutObservationRequired','aberrationPayoutObservationRequired','minionAcquisitionReceiptRequired','conditionedOpportunityObservationRequired',
    'discardTrinketObservationRequired','handOrderObservationRequired'].some(k=>draft.flags?.[k]
     &&!(joint&&k==='bountyPayoutObservationRequired')
     &&!(joint?.scope==='stock-primary'&&k==='tripleObservationRequired')
     &&!(sharesReward&&k==='tripleObservationRequired')
     &&!(k==='conditionedOpportunityObservationRequired'&&_reqResourcePaymentJoin().admitsHeroArrivalOpportunity(draft,joint))
     &&!(joint?.scope==='known-primary'&&['gemPayoutObservationRequired','knownSpellPayoutObservationRequired'].includes(k))))return unknown('spend-chest-other-output-requires-observation');
 const projectedHeld=e=>require('./planning-state').isGeneratedProjection(e)
  ||_reqResourcePaymentJoin().stockProjected(draft,e,joint);
 const handBound=list=>Array.isArray(list)&&new Set(list.map(e=>e?.id)).size===list.length&&list.every(e=>(integer(e?.id)&&e.id>0||projectedHeld(e))
  &&!!e.cardId&&(!e.projectionOnly||projectedHeld(e))&&e.tags?.CONTROLLER===before.playerId&&e.tags.ZONE==='HAND'
  &&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE));
 if(!chestDefinition(cardFor)||!integer(before.handMax)||before.handMax<1||!handBound(before.hand)||!handBound(draft.hand)
  ||draft.hand.length>before.handMax||!Number.isFinite(draft.gold)||bound.sources.some(s=>!source(draft.board.find(e=>e.id===s.entityId),before,cardFor)))
  return unknown('spend-chest-post-prefix-unbound');
 const owned=before.hand.filter(e=>e.cardId===CHEST),seen=owned.map(e=>chest(e,before,cardFor));
 if(owned.length>1||seen.some(e=>!e)||owned.some(e=>!(joint?.sdkOpenedChestId===e.id
   &&joint.allocations?.every(a=>a.chestSequence.oldOpened&&a.chestSequence.chestAfter==null)
   &&!draft.hand.some(n=>n.id===e.id))&&!draft.hand.some(n=>n.id===e.id&&equal(chest(n,before,cardFor),chest(e,before,cardFor)))))
  return unknown('spend-chest-existing-countdown-or-order-unbound');
 const triggers=primary?primary.count:bound.sources.reduce((n,s)=>n+s.triggers,0),advancement=primary?primary.count*primary.advance:bound.sources.reduce((n,s)=>n+s.triggers*s.advance,0),
  advances=primary?[primary.advance]:[...new Set(bound.sources.filter(s=>s.triggers).map(s=>s.advance))],old=seen[0]??null;
 if(![triggers,advancement,...bound.sources.flatMap(s=>[s.triggers,s.after])].every(integer))return unknown('spend-chest-count-overflow');
 let sequence,sequenceOutcomes=null;
 if(joint?.allocations){
  sequence=_reqResourcePaymentJoin().projectionAllocation(joint,candidate)?.chestSequence
   ??[...joint.allocations].map(a=>a.chestSequence).sort((a,b)=>a.arrivals-b.arrivals||sequenceAssetUnits(a)-sequenceAssetUnits(b))[0];
  if(!sequence)return unknown('spend-chest-capacity-common-floor-unbound');
 }else if(!triggers||advances.length===1){
  const reserved=joint?_reqResourcePaymentJoin().primaryReserved(draft)+(draft.flags?.bountyPayoutObservationRequired?.expected?.arrivals||0):0;
  sequence=_reqChestSequence().run({initialChest:old,handSize:draft.hand.length+reserved,handMax:before.handMax,
   triggers,advance:advances[0]??1});
  if(sequence.status==='hand-order-unbound')return {status:'unsupported',reasons:['spend-chest-hand-order-requires-observation']};
  if(sequence.status!=='bound')return unknown('spend-chest-event-sequence-unbound');
 }else if(old&&advancement<old.remaining){
  // No opening/creation occurs: heterogeneous advances still commute.
  sequence={operation:'accelerate',arrivals:0,newChestRemaining:null,chestAfter:old.remaining-advancement,
   burned:0,finalCount:0,finalResources:[],oldOpened:false,tokens:[],events:[]};
 }else if(!old&&draft.hand.length===before.handMax){
  sequence={operation:'burn',arrivals:0,newChestRemaining:null,chestAfter:null,burned:triggers,
   finalCount:0,finalResources:[],oldOpened:false,tokens:[],events:[]};
 }else{
  const reserved=joint?_reqResourcePaymentJoin().primaryReserved(draft)+(draft.flags?.bountyPayoutObservationRequired?.expected?.arrivals||0):0;
  const r=_reqChestSequence().enumerate({initialChest:old,handSize:draft.hand.length+reserved,handMax:before.handMax,sources:bound.sources});
  if(r.status!=='bound')return unknown('spend-chest-mixed-order-'+r.status);
  const shape=s=>[s.arrivals,s.oldOpened,s.finalCount,s.finalResources.map(r=>r.kind).sort()],first=shape(r.sequences[0]);
  if(candidate.chestSequenceChoice){
   sequence=r.sequences.find(s=>equal(s,candidate.chestSequenceChoice));
   if(!sequence)return unknown('spend-chest-current-sequence-choice-unbound');
  }else if(r.sequences.some(s=>!equal(shape(s),first)))return {status:'terminal_outcomes',sequences:r.sequences};
  else sequenceOutcomes=r.sequences;
  // Same arrival callbacks/hand structure in every complete order. Only the
  // retained timed asset differs, so use the same resource valuation's floor.
  if(sequenceOutcomes)sequence=[...sequenceOutcomes].sort((a,b)=>sequenceAssetUnits(a)-sequenceAssetUnits(b))[0];
 }
 const {operation,arrivals,newChestRemaining,chestAfter,burned,oldOpened,finalCount,finalResources}=sequence;
 if(sharesReward&&draft.hand.length-Number(oldOpened)+finalCount>=before.handMax)
  return unknown('spend-chest-earned-reward-capacity-order-unobserved');
 // A payment and a hand acquisition/removal can compete for the same slot.
 // Use the bound SDK order only for the same owned hand. A primary purchase
 // or other hand change still needs its own event-order composition.
 const sdkRemoved=joint?.sdkOpenedChestId===old?.entityId&&sequence.oldOpened===true,
  sdkCapacityOpening=(sequence.openingOrder==='fixed-sdk-remove-before-reward-selection'||sdkRemoved)
  &&equal(before.hand.filter(e=>!sdkRemoved||e.id!==old.entityId).map(e=>e.id).sort(),draft.hand.map(e=>e.id).sort());
 if(arrivals&&(before.hand.length>=before.handMax||draft.hand.length>=before.handMax)&&!sdkCapacityOpening
   ||operation==='burn'&&before.hand.length!==draft.hand.length)
  return {status:'unsupported',reasons:['spend-chest-hand-order-requires-observation']};
 const e={schemaVersion:1,context:runtime.stamp(before),owner:before.playerId,action:key(candidate.action),spent:candidate.cost,
  ...(primary?{primaryBattlecry:primary}:{}),
  goldBefore:before.gold,goldAfter:draft.gold,handMax:before.handMax,handBefore:rows(before.hand),handAfterBase:rows(_reqResourcePaymentJoin().stockBaseHand(draft,joint)),
  sources:bound.sources,triggers,advancement,operation,chestBefore:old,chestAfter,newChestRemaining,arrivals,burned,
  ...(['payment-only','known-primary','stock-primary'].includes(joint?.scope)||joint?.allocations?{paymentJoin:joint}:{}),
  oldOpened,finalCount,finalResources,sequence,...(sequenceOutcomes?{sequenceOutcomes,sequenceProjection:'complete-source-orders/shared-resource-structure/minimum-retained-asset'}:{}),
  scope:'current gross payment and chest production/countdown; random golden identity/body, server order and later use require fresh observation'};
 draft.board=draft.board.map(unit=>{const s=bound.sources.find(s=>s.entityId===unit.id);if(!s)return unit;
  const out={...unit,tags:{...unit.tags,TAG_SCRIPT_DATA_NUM_1:s.after},scriptDataNum1:s.after};
  if(out.tags.CARDTEXT===rendered(s.remaining,s.threshold,s.advance))out.tags.CARDTEXT=rendered(s.after,s.threshold,s.advance);
  if(out.cardText===rendered(s.remaining,s.threshold,s.advance))out.cardText=rendered(s.after,s.threshold,s.advance);
  return require('./minion-copy').advanceCopiedParameters(unit,out,{1:s.after},{kind:'known-gold-expenditure',
   spent:candidate.cost,remainingBefore:s.remaining,remainingAfter:s.after,triggers:s.triggers});});
 if(oldOpened)draft.hand=draft.hand.filter(unit=>unit.id!==old.entityId);
 else if(old)draft.hand=draft.hand.map(unit=>unit.id===old.entityId?updateChest(unit,chestAfter):unit);
 if(arrivals||joint?.allocations)draft.flags={...draft.flags,chestPayoutObservationRequired:{expected:e}};
 return {status:arrivals||joint?.allocations?'observation_boundary':'known',expected:e};
}
function arrivalCount(before,draft,candidate,cards){const e=draft.flags?.chestPayoutObservationRequired?.expected,cardFor=id=>cards?.getCard?.(id,false),
  actors=_reqBattlecryReplayActor(),primary=e?.primaryBattlecry?(e.primaryBattlecry.replayActor
   ?inspectBattlecry(before,before.board.find(s=>s.id===candidate.action.target),cardFor,{actor:actors.findSource(before,candidate.action.entityId)})
   :inspectBattlecry(before,before.hand.find(s=>s.id===candidate.action.entityId),cardFor)):null;
 return e?.schemaVersion===1&&equal(e.context,runtime.stamp(before))&&equal(e.context,runtime.stamp(draft))&&e.spent===candidate.cost
  &&(!e.primaryBattlecry||equal(e.primaryBattlecry,primary))
  &&equal(inspect(before,e.spent,cardFor).sources,e.sources)&&e.sources.every(s=>{
   const r=source(draft.board.find(e=>e.id===s.entityId),draft,cardFor);return r&&r.remaining===s.after&&r.threshold===s.threshold&&r.advance===s.advance;
  })?e.arrivals:0;}
function validateAction(state,action,cardFor){const ctx=runtime.fromState(state,cardFor),e=action.spendChestExpected,actors=_reqBattlecryReplayActor();
 const reserved=e?.paymentJoin?.capacityIndependent?(e.paymentJoin.primary??0)+(e.paymentJoin.bountyCount??0):0;
 return !!ctx&&e?.schemaVersion===1&&equal(e.action,key(action))&&equal(e.context,runtime.stamp(ctx))&&e.owner===ctx.playerId
  &&ctx.gold===e.goldBefore&&ctx.handMax===e.handMax&&(e.primaryBattlecry?e.primaryBattlecry.replayActor
    ?actors.parametersMatch(action,e.primaryBattlecry.replayActor)&&action.target===e.primaryBattlecry.sourceEntityId&&e.spent===e.primaryBattlecry.replayActor.cost
     &&equal(e.primaryBattlecry,inspectBattlecry(ctx,ctx.board.find(s=>s.id===action.target),cardFor,{actor:actors.findSource(ctx,action.entityId)}))
    :action.kind==='play'&&e.spent===0&&equal(e.primaryBattlecry,inspectBattlecry(ctx,ctx.hand.find(s=>s.id===action.entityId),cardFor))
   :spend.actualCost(state,action,cardFor)===e.spent)
  &&equal(rows(ctx.hand),e.handBefore)&&equal(inspect(ctx,e.spent,cardFor).sources,e.sources)
  &&equal(ctx.hand.filter(unit=>unit.cardId===CHEST).map(unit=>chest(unit,ctx,cardFor)),e.chestBefore?[e.chestBefore]:[])
  &&(!e.sequenceOutcomes||equal(_reqChestSequence().enumerate({initialChest:e.chestBefore,handSize:e.handAfterBase.length+reserved,
    handMax:e.handMax,sources:e.sources}).sequences,e.sequenceOutcomes))
  &&(!e.outcomeReceipts||equal(_reqChestSequence().enumerate({initialChest:e.chestBefore,handSize:e.handAfterBase.length+reserved,
    handMax:e.handMax,sources:e.sources}).sequences,e.outcomeReceipts.map(r=>r.sequence)))
  &&(!e.paymentJoin||!!_reqResourcePaymentJoin().bound(ctx,action,cardFor)
    &&(e.paymentJoin.scope==='consume-capacity'
      ?equal(e.paymentJoin,action.consumeActivationExpected?.paymentJoin)
      :!action.spendBountyExpected&&['known-primary','stock-primary'].includes(e.paymentJoin.scope)
        ||action.spendBountyExpected?.counterOnly===true&&e.paymentJoin.bountyCount===0&&!e.paymentJoin.allocations&&e.paymentJoin.bountySources?.length>0
        ||equal(e.paymentJoin,action.spendBountyExpected?.paymentJoin)));}
function captureSequence(state,cardFor,{ctx=runtime.fromState(state,cardFor),owner=ctx?.playerId,all=[...state.entities.values()]}={}){
 const definitionBound=chestDefinition(cardFor);
 return {context:runtime.observedStamp(state),watermark:state.parser.lineNumber,existingIds:all.map(unit=>unit.id),handMax:ctx?.handMax,
  openFrameIds:state.parser.lifeResourceLedger().frames.map(frame=>frame.frameId),
  chests:all.filter(unit=>unit.cardId===CHEST&&unit.tags.CONTROLLER===owner).map(unit=>({...structuredClone(unit),
   chest:ctx?chest(unit,ctx,cardFor):null,definitionBound:definitionBound&&unit.tags.CARDTYPE==='SPELL'
    &&unit.tags.CANT_DISCARD===1&&unit.tags.LITERALLY_UNPLAYABLE===1})),
  hand:all.filter(unit=>unit.tags.CONTROLLER===owner&&unit.tags.ZONE==='HAND').map(unit=>{
   const c=cardFor(unit.cardId);return {...structuredClone(unit),chest:ctx?chest(unit,ctx,cardFor):null,
    typedGolden:c?.id===unit.cardId&&c.set==='Battlegrounds'&&c.type==='Minion'&&c.premium===true&&c.races?.length>0};})};
}
function capture(state,action,cardFor){const ctx=runtime.fromState(state,cardFor),e=action.spendChestExpected,all=[...state.entities.values()],
  actors=_reqBattlecryReplayActor();
 const primary=e.primaryBattlecry,modifier=id=>{const unit=state.entities.get(id);return unit?{...row(unit),
  silenced:!!unit.tags.SILENCED,dormant:!!unit.tags.DORMANT,cardText:unit.tags.CARDTEXT??null,
  scriptData:Object.fromEntries([1,2].map(n=>['TAG_SCRIPT_DATA_NUM_'+n,unit.tags['TAG_SCRIPT_DATA_NUM_'+n]]))}:null;};
 return {...captureSequence(state,cardFor,{ctx,owner:e.owner,all}),
  ...(primary?{primarySource:modifier(primary.sourceEntityId),primaryModifiers:[...primary.repeatSources,...primary.consumed].map(s=>modifier(s.entityId)),
   ...(primary.replayActor?{sourceUse:actors.captureUse(state,action),
    actor:ctx?actors.sourceBinding({...ctx,gold:e.goldBefore},actors.findSource(ctx,action.entityId),cardFor,{allowSpent:true}):null}:{})}:{}),
  validBefore:validateAction(state,action,cardFor),sources:ctx?e.sources.map(s=>source(ctx.board.find(unit=>unit.id===s.entityId),ctx,cardFor)):[]};}
function verify(action,before,after){
 action=_reqResourcePaymentJoin().resolve(action,before,after);if(!action)return false;
 const joined=_reqResourcePaymentJoin().views(action,before,after,'chest');if(!joined)return false;
 ({before,after}=joined);
 if(action.spendChestExpected?.outcomeReceipts)return !!resolveOutcome(action,before,after);
 if(action.spendChestExpected?.sequenceOutcomes){
  const root=action.spendChestExpected;
  return root.sequenceOutcomes.some(sequence=>verify({...action,spendChestExpected:{...root,sequenceOutcomes:null,sequence,
   ...Object.fromEntries(['operation','arrivals','burned','oldOpened','finalCount','finalResources','chestAfter','newChestRemaining'].map(k=>[k,sequence[k]]))}},before,after));
 }
 const e=action.spendChestExpected,p=before?.spendChestProof,q=after?.spendChestProof;
 if(!e||!p?.validBefore||!q||!equal(e.action,key(action))||!runtime.receiptMatches(e.context,before,after,{required:true})
  ||before.gold!==e.goldBefore||after.gold!==e.goldAfter
  ||e.sources.some((s,i)=>{const r=q.sources[i];return !r||r.entityId!==s.entityId||r.cardId!==s.cardId||r.remaining!==s.after||r.threshold!==s.threshold||r.advance!==s.advance;}))return false;
 if(e.primaryBattlecry){const a=p.primarySource,b=q.primarySource,r=e.primaryBattlecry,actors=_reqBattlecryReplayActor(),replay=r.replayActor;
  if(!a||!b||a.id!==r.sourceEntityId||a.cardId!==r.sourceCardId||b.id!==a.id||b.cardId!==a.cardId
   ||a.controller!==e.owner||b.controller!==e.owner||a.zone!==(replay?'PLAY':'HAND')||b.zone!=='PLAY'
   ||(replay?!actors.parametersMatch(action,replay)||action.target!==r.sourceEntityId
     ||!equal({kind:action.kind,...(p.actor||{})},replay)||!equal({kind:action.kind,...(q.actor||{})},replay)
     ||!actors.verifyUse({sourceEntityId:action.entityId,sourceCardId:action.cardId,owner:e.owner},p,q):false)
   ||!require('./battlecry-repeat').verifyRepeatSources(r,p.primaryModifiers,q.primaryModifiers,e.owner,{replays:replay?replay.replays:1}))return false;
 }
 const reward=e.primaryBattlecry?.earnedReward;
 if(!reward)return verifySequence(e,p,q);
 const receipt=action.tripleRewardReceipt;
 if(!equal(action.tripleExpected?.reward,reward)||receipt?.status!=='confirmed')return false;
 return verifySequence(e,p,{...q,hand:q.hand.filter(r=>r.id!==receipt.rewardEntityId)});
}
function verifySequence(e,p,q,{attribution=null}={}){
 if(!p||!q||!equal(p.context,q.context)||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||p.handMax!==e.handMax||q.handMax!==e.handMax||!equal(rows(p.hand),e.handBefore))return false;
 const survivors=e.handAfterBase.filter(r=>!e.oldOpened||r.id!==e.chestBefore.entityId),ids=survivors.map(r=>r.id),added=q.hand.filter(r=>!ids.includes(r.id));
 if(q.hand.length!==survivors.length+e.finalCount||added.length!==e.finalCount||new Set(q.hand.map(r=>r.id)).size!==q.hand.length
  ||survivors.some(r=>!equal(row(q.hand.find(n=>n.id===r.id)||{tags:{}}),r)))return false;
 if(e.chestBefore&&!e.oldOpened){
  const retained=q.hand.find(r=>r.id===e.chestBefore.entityId);
  if(!retained?.chest||retained.chest.remaining!==e.chestAfter||attribution?.countdown&&!attribution.countdown(retained,e.chestBefore.remaining,e.chestAfter))return false;
 }
 const fresh=(r,keys,{birth=true}={})=>{const s=r?.tagSnapshot;return !!r&&integer(r.id)&&r.id>0
  &&(!birth||!p.existingIds.includes(r.id)&&s?.complete===true&&s.channel==='PowerTaskList'
    &&s.cardId===r.cardId&&s.line>p.watermark&&s.line<=q.watermark&&!Object.hasOwn(s,'hiddenAt'))
  &&keys.every(k=>current.currentTag(r,k)&&r.tagSources?.[k]?.channel==='PowerTaskList'
   &&r.tagSources[k].line>p.watermark&&r.tagSources[k].line<=q.watermark);};
 const expectedChests=e.sequence.tokens.filter(t=>t.kind==='chest'),created=expectedChests.filter(t=>t.entityId==null),
  actualNew=(q.chests||[]).filter(r=>!p.existingIds.includes(r.id)),gold=added.filter(r=>r.cardId!==CHEST),
  opened=expectedChests.filter(t=>t.openedAt!=null),finalChest=created.find(t=>t.openedAt==null);
 if(actualNew.length!==created.length||gold.length!==opened.length||added.filter(r=>r.cardId===CHEST).length!==(finalChest?1:0)
  ||new Set(actualNew.map(r=>r.id)).size!==actualNew.length)return false;
 const quotas=new Map(e.sources.map(s=>[s.entityId,s.triggers]));
 if(e.primaryBattlecry)quotas.set(e.primaryBattlecry.sourceEntityId,e.primaryBattlecry.count);
 for(const r of actualNew){const n=quotas.get(r.tags.CREATOR);
  if(!r.definitionBound||r.tags.CONTROLLER!==e.owner||!n
   ||!fresh(r,['CONTROLLER','ZONE','CARDTYPE','CREATOR','CANT_DISCARD','LITERALLY_UNPLAYABLE'])
   ||attribution&&!attribution.arrival(r))return false;
  quotas.set(r.tags.CREATOR,n-1);
 }
 const closed=actualNew.filter(r=>r.tags.ZONE!=='HAND'),held=actualNew.filter(r=>r.tags.ZONE==='HAND');
 if(closed.length!==created.filter(t=>t.openedAt!=null).length||held.length!==(finalChest?1:0)
  ||held.some(r=>r.chest?.remaining!==finalChest.remaining||!fresh(r,['TAG_SCRIPT_DATA_NUM_1'])
   ||attribution?.countdown&&!attribution.countdown(r,5,finalChest.remaining)))return false;
 const openedId=e.oldOpened?e.chestBefore.entityId:null,
  inPlace=gold.find(r=>r.id===openedId&&r.typedGolden&&observedInPlaceOpening(r,e.owner,p.watermark,q.watermark)),
  old=openedId==null?null:((inPlace?p:q).chests||[]).find(r=>r.id===openedId),
  child=(r,parent)=>r===inPlace?r.id===parent.id:r.tags.CREATOR===parent.id;
 if(e.oldOpened&&(!old?.definitionBound||(inPlace?old.tags.ZONE!=='HAND'||old.tags.ZONE_POSITION!==inPlace.chestHatch.slot
  :old.tags.ZONE==='HAND'||!fresh(old,['ZONE'],{birth:false}))))return false;
 const parents=[...(old?[old]:[]),...closed];
 // Every opened chest must have exactly one new typed golden child. This
 // proves intermediate boxes independently instead of accepting final count.
 if(!parents.every(parent=>gold.filter(r=>child(r,parent)).length===1)
  ||!gold.every(r=>{const parent=parents.find(c=>c.id===r.tags.CREATOR);
   if(r===inPlace)return !attribution||!!attribution.transform?.(r);
   if(!parent||!r.typedGolden||r.tags.CONTROLLER!==e.owner||r.tags.ZONE!=='HAND'||r.tags.CARDTYPE!=='MINION'||r.tags.PREMIUM!==1
    ||!fresh(r,['CONTROLLER','ZONE','CARDTYPE','CREATOR','PREMIUM'])||r.tagSnapshot.line<=parent.tagSnapshot.line)return false;
   if(!attribution)return true;
   const departed=attribution.departure(parent),arrived=attribution.arrival(r);
   return !!departed&&!!arrived&&departed.targetFrameId===arrived.targetFrameId&&departed.line<arrived.line;
  }))return false;
 const bindings=new Map(e.chestBefore?[['observed:'+e.chestBefore.entityId,old]]:[]),
  chronological=[...actualNew].sort((a,b)=>a.tagSnapshot.line-b.tagSnapshot.line);
 if(created.some((token,i)=>token.createdBy!=null&&chronological[i]?.tags.CREATOR!==token.createdBy))return false;
 created.forEach((token,i)=>bindings.set(token.key,chronological[i]));
 let lastLine=p.watermark;
 return e.sequence.events.filter(v=>v.kind==='create'||v.kind==='open').every(v=>{
  const parent=bindings.get(v.key),entity=v.kind==='create'?parent:parent&&gold.find(r=>child(r,parent)),line=entity?.tagSnapshot?.line;
  if(!integer(line)||line<=lastLine)return false;lastLine=line;return true;
 });
}
function nativeReplayArrivals(ctx,e){
 const expected=e.handAfterBase.filter(r=>!e.oldOpened||r.id!==e.chestBefore.entityId).map(r=>r.id),
  survivors=new Set(expected),materialized=(ctx.hand||[]).filter(r=>!survivors.has(r.id)),
  sources=new Set([e.sourceEntityId]);
 if(e.chestBefore)sources.add(e.chestBefore.entityId);
 if(materialized.length!==e.finalCount||!materialized.every(r=>r.projectionOnly===true
  &&r.resourceFamily==='chest'&&r.sdkArrivalCallbacksApplied===true&&sources.has(r.resourceSourceId)))return null;
 const signatures=materialized.map(r=>r.cardId===CHEST?'chest:'+r.tags.TAG_SCRIPT_DATA_NUM_1:r.cardId==null?'typed-golden-minion':null),
  wanted=e.finalResources.map(r=>r.kind==='chest'?'chest:'+r.remaining:r.kind);
 return equal(signatures.sort(),wanted.sort())?materialized:null;
}
function potential(ctx){const cardFor=id=>ctx.cards?.getCard?.(id,false)??ctx.brain?.card?.(id),held=[],unpriced=[];
 if(!(ctx.hand||[]).some(e=>e.cardId===CHEST)&&!(ctx.pendingChestPayout??ctx.flags?.chestPayoutObservationRequired))
  return {total:0,status:'not-applicable',held,pendingCount:0,unpriced};
 if(!runtime.stamp(ctx)||!chestDefinition(cardFor))return {total:0,status:'unmodeled',held,unpriced:['chest-definition-or-context-unbound']};
 const unit=require('./minion-acquisition-native').unnamedAssetValue(1),
  pending=ctx.pendingChestPayout??ctx.flags?.chestPayoutObservationRequired,e=pending?.expected,
  nativeReplay=e?.mode==='native-replay-arrivals',
  materialized=nativeReplay?nativeReplayArrivals(ctx,e):[],
  hand=(ctx.hand||[]).filter(row=>!materialized?.includes(row));
 for(const entity of hand){if(entity.cardId!==CHEST)continue;const current=chest(entity,ctx,cardFor);
  if(current)held.push({...current,utility:unit*resourceUnits({kind:'chest',remaining:current.remaining})});else unpriced.push('current-chest-countdown-unbound');}
 const bound=e&&equal(e.context,runtime.stamp(ctx))&&e.owner===ctx.playerId&&e.arrivals>0&&integer(e.finalCount)&&e.finalResources?.length===e.finalCount
  &&materialized&&equal(rows(hand),e.handAfterBase.filter(r=>!e.oldOpened||r.id!==e.chestBefore.entityId))
  &&(nativeReplay?ctx.board.some(r=>r.id===e.sourceEntityId&&r.cardId===e.sourceCardId&&r.tags.CONTROLLER===ctx.playerId&&r.tags.ZONE==='PLAY'):e.sources.every(s=>{
  const r=source(ctx.board.find(unit=>unit.id===s.entityId),ctx,cardFor);return r&&r.remaining===s.after&&r.threshold===s.threshold&&r.advance===s.advance;}));
 let pendingUtility=0;
 if(bound)pendingUtility=e.finalResources.reduce((n,r)=>n+unit*resourceUnits(r),0);
 if(held.length||bound)unpriced.push('survival-to-unlock-and-golden-identity-body-later-use');
 return {total:held.reduce((n,e)=>n+e.utility,0)+pendingUtility,held,pendingCount:bound?e.finalCount:0,pendingOperation:bound?e.operation:null,pendingUtility,
  ...(bound&&materialized.length?{materializedCount:materialized.length}:{}),
  status:'conditional-asset',weight:unit,timeDiscount:'1/(1+observed remaining turns); uncalibrated utility, not probability or combat growth',unpriced};
}
function resolveOutcome(action,before,after){
 const root=action.spendChestExpected;
 for(const [index,entry]of (root?.outcomeReceipts||[]).entries()){
  const frames=entry.resourceFrames??[entry.resourceFrame];
  if(!frames.some(frame=>!(frame?.deity&&(!after.deity||after.deity.attack!==frame.deity.attack||after.deity.health!==frame.deity.health)
    ||frame?.recipients.some(r=>{const actual=after.resourceGrowthRows?.find(e=>e.id===r.entityId);
      return !actual||actual.attack!==r.attack||actual.health!==r.health;}))))continue;
  const sequence=entry.sequence,variant={...action,spendChestExpected:{...root,outcomeReceipts:null,sequenceOutcomes:null,sequence,
   ...Object.fromEntries(['operation','arrivals','burned','oldOpened','finalCount','finalResources','chestAfter','newChestRemaining'].map(k=>[k,sequence[k]]))},
   resourceGrowthExpected:entry.resourceGrowthExpected};
  if(verify(variant,before,after)&&(!variant.resourceGrowthExpected
    ||require('./resource-growth').verifyResourceGrowth(variant,before,after)))return {action:variant,index,arrivals:sequence.arrivals};
 }
 return null;
}
module.exports={IDS,CHEST,BATTLECRIES,currentChest:chest,updateChest,recordInPlaceOpening,observedInPlaceOpening,inspect,inspectBattlecry,bindBattlecry,inspectReplay,bindReplayCandidate,buildReplayCandidates,project,arrivalCount,validateAction,capture,verify,potential,sequenceAssetUnits,lockboxDelta,resolveOutcome,captureSequence,verifySequence};
