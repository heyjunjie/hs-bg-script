'use strict';
const _reqOpeningDiscardIncome = () => require('./opening-discard-income');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
// Start primaries share the recruit SDK and its hand/stat callbacks. They
// never consume end-of-turn repeat counts or choose an unobserved draw.
const RULES={BG24_Reward_131:{dbf:92542,kind:'stats'},
 BG28_Reward_509:{dbf:110309,kind:'golden-tier'},
 BG33_Reward_013:{dbf:121943,kind:'golden-shop'},
 BG24_Reward_715:{dbf:97658,kind:'cards',choices:['BG24_Reward_715t','BG24_Reward_715t2','BG24_Reward_715t3','BG24_Reward_715t4'],count:1},
 BG27_Reward_504:{dbf:104724,kind:'cards',choices:['BG27_Reward_504t'],count:2},
 BG27_Reward_815:{dbf:104842,kind:'cards',choices:['BG20_GEM'],count:2}},current=require('../data/current-visible-state'),
 integer=n=>Number.isSafeInteger(n)&&n>=0;
const supports=e=>Object.hasOwn(RULES,e?.cardId);
const timeTurningMarker='BG36_MidGameEffect_000t21e';
const timeTurningHost=e=>e?.tags&&!e.tags.SILENCED&&!e.tags.DORMANT
 &&e.enchantments?.some(mark=>mark.cardId===timeTurningMarker);
function timeTurningBinding(source,ctx,cards){
 if((ctx.game?.clientBuild??ctx.clientBuild)!==260747||ctx.mode!=='solo'||!timeTurningHost(source)
  ||source.tags.CONTROLLER!==ctx.playerId||!current.visible(source,{types:['MINION'],zones:['PLAY']}))return null;
 const cardFor=id=>cards.getCard(id,false), card=cardFor(source.cardId), activity=require('../data/current-activity');
 if(activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false)return null;
 const binding=require('./spell-siphon').copyableNonCastGift(source,ctx.playerId,cardFor,timeTurningMarker);
 if(!binding||!card?.text?.includes('在你的回合结束时')||!_reqSdkEndTurn().supports(source,cards))return null;
 // A single existing printed primary can run at either phase. Additional
 // attachment callbacks do not have an observed order in this window.
 if(source.enchantments.some(mark=>mark.cardId!==timeTurningMarker
  &&cardFor(mark.cardId)?.text?.includes('回合结束')))return null;
 return binding.attachment;
}
function forecastCycle(snapshot,{cards,randomChoices=null,observedTriggerSourceId=null,observedStartReplayAttachmentId=null,forecastBudget=null}={}){
 const draft=require('./state-semantics').makeSearchState(snapshot),events=[],unknown=[],
  random=randomChoices?{choices:randomChoices,offset:0}:null,
  scheduled=require('./scheduled-start-growth'),discard=_reqOpeningDiscardIncome(),
  sources=[...(draft.questRewardEntities||[]).filter(supports),...draft.board.filter(discard.supports),...scheduled.pendingSources(draft).map(row=>({
   id:row.sourceEntityId,cardId:row.sourceCardId,scheduled:row
  }))].filter(e=>observedStartReplayAttachmentId==null&&(observedTriggerSourceId==null||e.id===observedTriggerSourceId));
 if((draft.game?.clientBuild??draft.clientBuild)===260747&&draft.mode==='solo'){
  for(const host of draft.board.filter(timeTurningHost)){
   if(observedTriggerSourceId!=null&&host.id!==observedTriggerSourceId)continue;
   const marker=timeTurningBinding(host,draft,cards);
   if(observedTriggerSourceId!=null&&(!marker||marker.entityId!==observedStartReplayAttachmentId))continue;
   if(!marker)return {status:'observation-boundary',unknown:['time-turning-current-host-effect-unbound:'+host.cardId]};
   sources.push({id:host.id,cardId:host.cardId,timeTurning:marker});
  }
 }
 while(sources.length){
  let source;
  try{source=sources.length===1||!sources.some(e=>e.timeTurning)&&new Set(sources.map(e=>e.cardId)).size===1?sources[0]
   :_reqSdkEndTurn().pickProjected(sources,random,{probabilityKnown:false});}
  catch(error){if(!error.sdkBoundary)throw error;return {status:'branch-required',choiceCount:error.choiceCount,probabilityKnown:false};}
  sources.splice(sources.indexOf(source),1);
  require('./decision-budget').checkForecastBudget(forecastBudget,'start-turn.hand-growth');
  if(source.timeTurning){
   if(observedStartReplayAttachmentId==null&&require('./end-turn-cycle').endTurnRepeatInfo(draft,cards).count!==1)
    return {status:'observation-boundary',unknown:['time-turning-end-repeat-at-start-unobserved']};
   const host=draft.board.find(e=>e.id===source.id), attachment=host&&timeTurningBinding(host,draft,cards);
   if(!attachment)return {status:'observation-boundary',unknown:['time-turning-carrier-changed-before-start']};
   const r=_reqSdkEndTurn().project(draft,host,{cards,projectedOrder:true,random,primaryEndOnly:true,startReplay:true});
   if(r.status==='random-branch')return {status:'branch-required',choiceCount:r.choiceCount,probabilityKnown:r.probabilityKnown};
   if(r.status!=='modeled')return {status:'observation-boundary',unknown:[r.reason]};
   events.push(...r.events.map(e=>({...e,trigger:'time-turning-start-replay',attachmentId:attachment.entityId,
    actualGainConfirmed:false})));
   unknown.push(...(r.unpriced||[]));continue;
  }
  if(discard.supports(source)){
   const result=discard.project(draft,source,{cards,random,forecastBudget});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:false};
   if(result.status!=='modeled')return {status:'observation-boundary',unknown:[result.reason]};
   events.push(...result.events);continue;
  }
  if(source.scheduled){
   const result=scheduled.projectPrimary(draft,source.scheduled,{cards,random});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
   if(result.status!=='modeled')return {status:'observation-boundary',unknown:[result.reason]};
   events.push(...result.events);unknown.push(...(result.unpriced||[]));continue;
  }
  const rule=RULES[source.cardId],c=cards.getCard(source.cardId,false),f=require('../data/card-catalog.json').records[source.cardId];
  if(c?.dbfId!==rule.dbf||c.type!=='Battleground_quest_reward'||c.text!==f.printed.templateText
   ||!current.visible(source,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})||source.tags.CONTROLLER!==draft.playerId)
   return {status:'observation-boundary',unknown:['start-hand-growth-current-source-unobserved']};
  let primary;
  if(['golden-tier','golden-shop'].includes(rule.kind)){
   const shopTarget=rule.kind==='golden-shop',zone=shopTarget?'shop':'board',
    tier=shopTarget?null:require('../data/current-script-slots').read(source,1).value,
    gold=require('./golden-hammer'),rows=[];let pool=[];
   if(shopTarget&&observedTriggerSourceId==null)return {status:'observation-boundary',unknown:['start-golden-new-shop-unobserved']};
   if(!shopTarget&&(!Number.isSafeInteger(tier)||tier<1))return {status:'observation-boundary',unknown:['start-golden-current-tier-unobserved']};
   for(const e of draft[zone]){
    if(e.tags.CARDTYPE!=='MINION')continue;
    const dormant=require('../data/current-activity').read(e,'DORMANT').value;
    if(dormant===true)continue;
    if(dormant==null||!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==(shopTarget?draft.botPlayerId:draft.playerId))
     return {status:'observation-boundary',unknown:['start-golden-current-board-unobserved']};
    const level=e.tier??e.tags.TECH_LEVEL??cards.getCard(e.cardId,false)?.techLevel;
    if(!Number.isSafeInteger(level)||level<1)return {status:'observation-boundary',unknown:['start-golden-current-recipient-tier-unobserved']};
    if(!shopTarget&&level!==tier)continue;
    const golden=require('./copy-eligibility').copyEligibility(e,cards).golden;
    if(golden==null)return {status:'observation-boundary',unknown:['start-golden-current-form-unobserved']};
    rows.push({entity:e,level,golden});
   }
   if(shopTarget){
    const ordinary=rows.filter(r=>!r.golden),highest=Math.max(0,...rows.map(r=>r.level)),
     highestOrdinary=Math.max(0,...ordinary.map(r=>r.level));
    pool=[...new Set([...ordinary.filter(r=>r.level===highestOrdinary).map(r=>r.entity.id),
     ...rows.filter(r=>r.level===highest).map(r=>r.golden?null:r.entity.id)])];
    if(pool.includes(null)&&pool.some(id=>id!=null))unknown.push('start-shop-golden-already-golden-eligibility-unresolved');
   }else pool=rows.filter(r=>!r.golden).map(r=>r.entity.id);
   if(pool.some(id=>id!=null&&!gold.goldenPair(rows.find(r=>r.entity.id===id).entity,cards)))
    return {status:'observation-boundary',unknown:['start-golden-current-pair-unbound']};
   let targetId;
   try{targetId=_reqSdkEndTurn().pickProjected(pool,random,{probabilityKnown:false});}
   catch(error){if(!error.sdkBoundary)throw error;return {status:'branch-required',choiceCount:error.choiceCount,probabilityKnown:false};}
   if(targetId!=null){
    const r=gold.projectGoldenForm(draft,source,targetId,cards,{random,targetZone:shopTarget?'SHOP':'BOARD'});
    if(r.status==='random-branch')return {status:'branch-required',choiceCount:r.choiceCount,probabilityKnown:r.probabilityKnown};
    if(r.status!=='modeled')return {status:'observation-boundary',unknown:[r.reason]};
    events.push(...r.events.map(e=>({...e,trigger:'start-turn-golden-tier',actualGainConfirmed:false})));
    unknown.push(...(r.unpriced||[]));
   }
   unknown.push(shopTarget?'future-start-new-shop-unobserved':'start-golden-next-tier-improvement-unobserved');continue;
  }else if(rule.kind==='cards'){
   let cardId;
   try{cardId=_reqSdkEndTurn().pickProjected(rule.choices,random,{probabilityKnown:false});}
   catch(error){if(!error.sdkBoundary)throw error;return {status:'branch-required',choiceCount:error.choiceCount,probabilityKnown:false};}
   primary={primaryHandCards:Array(rule.count).fill(cardId)};
  }else{
  const pool=[];
  for(const e of draft.hand){
   if(e.tags?.CARDTYPE!=='MINION')continue;
   if(!current.visible(e,{zones:['HAND']})||e.tags.CONTROLLER!==draft.playerId||![e.tags.ATK,e.tags.HEALTH].every(integer))
    return {status:'observation-boundary',unknown:['start-hand-growth-current-recipient-unobserved']};
   pool.push(e.id);
  }
  if(!pool.length)continue;
  let targetId;
  try{targetId=_reqSdkEndTurn().pickProjected(pool,random,{probabilityKnown:false});}
  catch(error){if(!error.sdkBoundary)throw error;return {status:'branch-required',choiceCount:error.choiceCount,probabilityKnown:false};}
  primary={primaryStats:{mode:'add',targetZone:'HAND',targetId,attack:12,health:12}};
  }
  const r=_reqSdkEndTurn().project(draft,source,{cards,projectedOrder:true,random,...primary});
  if(r.status==='random-branch')return {status:'branch-required',choiceCount:r.choiceCount,probabilityKnown:r.probabilityKnown};
  if(r.status!=='modeled')return {status:'observation-boundary',unknown:[r.reason]};
  events.push(...r.events.map(e=>({...e,trigger:rule.kind==='stats'?'start-turn-hand-growth':'start-turn-hand-arrival',actualGainConfirmed:false})));
  unknown.push(...(r.unpriced||[]));
 }
 return {status:'modeled',nextState:draft,events,unpriced:unknown,unknown:[],scope:'one-own-start-current-reward-primary'};
}
function distribution(snapshot,options={}){
 return require('./end-turn-cycle').forecastEndTurnDistribution(snapshot,{...options,maxBranches:options.maxBranches??96,
  cycleProjector:forecastCycle,triggerScope:'start-turn'});
}
function readsOpeningHand(ctx){
 const replay=(ctx.game?.clientBuild??ctx.clientBuild)===260747&&ctx.mode==='solo';
 return (ctx.questRewardEntities||[]).some(e=>['stats','cards'].includes(RULES[e.cardId]?.kind))
  ||(ctx.board||[]).some(e=>_reqOpeningDiscardIncome().supports(e)&&!e.tags.DORMANT&&!e.tags.SILENCED
    ||replay&&timeTurningHost(e));
}
module.exports={RULES,supports,forecastCycle,distribution,timeTurningMarker,timeTurningBinding,includesShop:e=>RULES[e?.cardId]?.kind==='golden-shop',
 readsOpeningHand,
 hasStartEffects:ctx=>(ctx.questRewardEntities||[]).some(supports)||require('./scheduled-start-growth').pendingSources(ctx).length>0
  ||(ctx.board||[]).some(e=>_reqOpeningDiscardIncome().supports(e)&&!e.tags.DORMANT&&!e.tags.SILENCED
    ||(ctx.game?.clientBuild??ctx.clientBuild)===260747&&ctx.mode==='solo'&&timeTurningHost(e))};
