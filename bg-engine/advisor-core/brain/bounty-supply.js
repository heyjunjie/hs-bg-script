'use strict';
const _reqBattlecryReplayActor = () => require('./battlecry-replay-actor');
const _reqBattlecryResource = () => require('./battlecry-resource');
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
// Typed Battlecry supply. Random bounty identities and their uses are observed;
// the planner owns only quantity, capacity and existing hand-arrival callbacks.
const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 {resourcePlayBudget}=require('./decision-budget'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity');
const {bountyDefs,bountyBound,familyBound}=require('../data/bounty-pool-defs');
const IDS=new Set(['BG33_821','BG33_821_G']),integer=n=>Number.isSafeInteger(n)&&n>=0,
 row=e=>({id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE}),
 text=gold=>'<b>战吼，亡语：</b>随机获取'+(gold?'2张':'一张')+'<b>悬赏令</b>。';
function definitionBound(cid,cardFor){const c=cardFor?.(cid),gold=cid==='BG33_821_G';
 return IDS.has(cid)&&c?.id===cid&&c.dbfId===(gold?122178:122177)&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===text(gold)&&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===c.text)
  &&c.mechanics?.includes('BATTLECRY')&&c.mechanics.includes('DEATHRATTLE')
  &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===null);
}
function repeatBound(ctx,repeats){return repeats.status==='known'&&repeats.consumed.every(s=>{
 const e=ctx.trinkets?.find(e=>e.id===s.entityId&&e.cardId===s.cardId);
 return current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})&&current.currentTag(e,'TAG_SCRIPT_DATA_NUM_1');
})&&repeats.sources.every(s=>{
 const e=[...ctx.board,...(ctx.trinkets||[]),...(ctx.questRewardEntities||[])].find(e=>e.id===s.entityId&&e.cardId===s.cardId);
 return !!e&&(s.kind==='quest-extra'?current.visible(e,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})
  :s.cardId==='BG36_MagicItem_215'?current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  :current.visible(e)&&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false);
});}
function replayActor(ctx,actor,cardFor,{exhaustion=true}={}){
 if(actor?.cardId==='TB_BaconShop_HP_022'){
  const b=_reqBattlecryReplayActor().sourceBinding(ctx,actor,cardFor,{allowSpent:!exhaustion});
  return b&&(!exhaustion||Number.isFinite(ctx.gold)&&ctx.gold>=b.cost&&ctx.flags?.heroReplayOptionUsed?.[b.entityId]==null)
   ?{entityId:b.entityId,cardId:b.cardId,baseCost:b.cost,cost:b.cost,repeats:b.replays}:null;
 }
 const c=actor&&cardFor(actor.cardId),t=actor?.tags||{},gold=actor?.cardId==='BG36_701_G',
 literal='<b>发动（{0}）：</b>触发一个友方随从的<b>战吼</b>'+ (gold?'，触发两次':'')+'。',baseCost=actor&&_reqDataCurrentScriptSlots().read(actor,1).value,
 cost=Object.hasOwn(t,'INTERACTABLE_OBJECT_COST')?(current.currentTag(actor,'INTERACTABLE_OBJECT_COST')?t.INTERACTABLE_OBJECT_COST:null):baseCost;
 if(!['BG36_701','BG36_701_G'].includes(actor?.cardId)||c?.id!==actor.cardId||c.dbfId!==(gold?132884:132883)
  ||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==literal
  ||[1,null,null,null,null,null].some((v,i)=>(c.scriptNums?.[i]??null)!==v)
  ||!integer(actor.id)||!actor.id||!current.visible(actor)||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||activity.read(actor,'SILENCED').value!==false||activity.read(actor,'DORMANT').value!==false
  ||!integer(baseCost)||!integer(cost)||!Number.isFinite(ctx.gold)||ctx.gold<cost
  ||exhaustion&&(!current.currentTag(actor,'EXHAUSTED')||t.EXHAUSTED!==0)
  ||!_reqDataCurrentScriptSlots().unused(actor,2)||t.CARDTEXT!=null&&![literal,literal.replace('{0}',String(baseCost))].includes(t.CARDTEXT))return null;
 return {entityId:actor.id,cardId:actor.cardId,baseCost,cost,repeats:gold?2:1};
}
function inspect(ctx,source,cardFor,{actor=null}={}){
 const t=source?.tags||{},context=runtime.stamp(ctx),gold=source?.cardId==='BG33_821_G',hand=ctx.hand||[],max=ctx.handMax,
 zone=actor?'PLAY':'HAND',activation=actor&&replayActor(ctx,actor,cardFor);
 if(!context||!definitionBound(source?.cardId,cardFor)||!integer(source?.id)||!source.id
  ||!current.visible(source,{zones:[zone]})||(actor?ctx.board:hand).filter(e=>e.id===source.id&&e.cardId===source.cardId).length!==1
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!==zone||t.CARDTYPE!=='MINION'||actor&&(!activation||actor.id===source.id||ctx.flags?.activated?.[actor.id])
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||!_reqDataCurrentScriptSlots().unused(source,1)||t.CARDTEXT!=null&&t.CARDTEXT!==text(gold)
  ||!integer(max)||!max||hand.length>max||!Number.isFinite(ctx.gold)||ctx.gold<0
  ||new Set(hand.map(e=>e.id)).size!==hand.length||hand.some(e=>!integer(e.id)||!e.id||!e.cardId||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'))return null;
 const repeats=_reqBattlecryRepeat().battlecryRepeats(ctx,cardFor,{source});
 if(!repeatBound(ctx,repeats)||actor&&repeats.consumed.length)return null;
 const count=(gold?2:1)*repeats.count*(activation?.repeats??1),room=max-hand.length+(actor?0:1),
  joint=gold&&!actor?_reqBattlecryResource().jointReward(source,ctx,cardFor,count,room):null;
 if(joint===false||gold&&!actor&&!joint&&require('./copy-eligibility').goldenPlayReward(source,ctx,cardFor)!=='none')return null;
 const arrivals=joint?Math.min(...joint.outcomes.map(o=>o.primaryArrivals)):Math.min(count,room);
 if(!arrivals&&!joint)return null;
 const burned=joint?count-Math.max(...joint.outcomes.map(o=>o.primaryArrivals)):count-arrivals;
 const expected={schemaVersion:1,context,mode:actor?'replay':'play',sourceEntityId:source.id,sourceCardId:source.cardId,owner:ctx.playerId,
  count,arrivals,burned:burned===count-arrivals?burned:null,
  ...(joint?{jointReward:joint,burnedBounds:{min:burned,max:count-arrivals}}:{}),
  handMax:max,handBefore:hand.map(row).sort((a,b)=>a.id-b.id),goldBefore:ctx.gold,
  activation,cost:activation?.cost??0,
  repeatCount:repeats.count,repeatSources:structuredClone(repeats.sources),consumed:structuredClone(repeats.consumed),
  scope:'current recruit Battlecry typed bounty quantity and shared arrival callbacks; random identity and next use require observation'};
 if(actor)return expected;
 const resources=require('./played-minion-resource').inspect(ctx,source,{getCard:cardFor});
 if(resources.status==='observation_boundary')return expected;
 const shared=_reqResourcePaymentJoin().planPhysicalResources(ctx,expected,resources.sources,
  joint?{outcomesForRoom:remaining=>_reqBattlecryResource().jointReward(source,ctx,cardFor,count,remaining)}:{});
 if(!shared)return expected;
 const quantities=shared.allocations.map(r=>r.primaryArrivals[0].count),floor=Math.min(...quantities);
 return {...expected,physicalResourceJoin:shared,paymentCapacityDependent:true,arrivals:floor,
  burned:null,burnedBounds:{min:count-Math.max(...quantities),max:count-floor}};
}
function bindCandidate(candidate,ctx,brain){
 const cid=candidate.addBoard?.cardId;if(!IDS.has(cid)||candidate.action.kind!=='play'||candidate.action.target!=null)return null;
 const expectedFor=node=>inspect(node,node.hand?.find(e=>e.id===candidate.action.entityId&&e.cardId===cid),id=>brain.card(id)),initial=expectedFor(ctx);
 if(!initial)return null;
 const bind=node=>{const a=candidate.actionForState?candidate.actionForState(node):candidate.action,e=expectedFor(node);
  return a&&e?{...a,bountyPayoutExpected:e,reason:e.jointReward
   ?'打出金色船难海贼，悬赏和金色奖励共用手牌空位；到账后重新规划'
   :`打出船难海贼：当前战吼获取${e.arrivals}张悬赏令；实际到账后比较用途`}:null;};
 return {...candidate,action:bind(ctx),terminal:true,modelBoundary:'random-bounty-identity-requires-observation',actionForState:bind,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!expectedFor(node),
  apply:(draft,node)=>{const e=expectedFor(node);if(!e||candidate.apply?.(draft,node)===false)return false;
   draft.flags={...draft.flags,bountyPayoutObservationRequired:{expected:e}};return true;}};
}
function bindReplayCandidate(candidate,ctx,brain){
 const actors=_reqBattlecryReplayActor();
 if(!actors.matchesAction(candidate.action))return null;
 const expectedFor=node=>inspect(node,node.board?.find(e=>e.id===candidate.action.target),id=>brain.card(id),
  {actor:actors.findSource(node,candidate.action.entityId)}),initial=expectedFor(ctx);
 if(!initial||initial.cost!==candidate.cost)return null;
 const bind=node=>{const e=expectedFor(node),actor=actors.sourceBinding(node,actors.findSource(node,candidate.action.entityId),id=>brain.card(id));
  return e&&actor?{...candidate.action,cardId:actor.cardId,targetZone:'PLAY',bountyPayoutExpected:e,
   ...actors.actionFields(actor,candidate.action),reason:`重触发悬赏战吼：当前入手${e.arrivals}张，到账后重新比较用途`}:null;};
 return {...candidate,action:bind(ctx),cost:initial.cost,utility:0,terminal:true,modelBoundary:'random-bounty-identity-requires-observation',
  actionForState:bind,validate:node=>(!candidate.validate||candidate.validate(node))&&!!expectedFor(node),
  apply:(draft,node)=>{const e=expectedFor(node);if(!e||candidate.apply?.(draft,node)===false)return false;
   draft.flags={...draft.flags,...(candidate.action.kind==='activate'?{activated:{...draft.flags?.activated,[candidate.action.entityId]:true}}:{}),
    bountyPayoutObservationRequired:{expected:e}};return true;}};
}
function buildReplayCandidates({action,entity,ctx,brain,durationMs=1800}){
 if(action.kind!=='activate'||!['BG36_701','BG36_701_G'].includes(entity.cardId))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const expectedFor=node=>inspect(node,node.board.find(e=>e.id===target),id=>brain.card(id),{actor:node.board.find(e=>e.id===entity.id)}),e=expectedFor(ctx);
  if(!e)return [];
  const bind=node=>{const e=expectedFor(node);return e?{...action,cardId:entity.cardId,target,targetZone:'PLAY',bountyPayoutExpected:e,
   activation:{kind:'replay-battlecry',cost:e.cost},reason:`重触发悬赏战吼：当前入手${e.arrivals}张，到账后重新比较用途`}:null;};
  return [{action:bind(ctx),cost:e.cost,durationMs,utility:0,terminal:true,modelBoundary:'random-bounty-identity-requires-observation',
   actionForState:bind,validate:node=>!!expectedFor(node),apply:(draft,node)=>{const e=expectedFor(node);if(!e)return false;
    draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true},bountyPayoutObservationRequired:{expected:e}};return true;}}];
 });
}
function arrivalCount(before,draft,candidate,cards){const e=draft.flags?.bountyPayoutObservationRequired?.expected;
 if(e?.mode==='gold-spent')return require('./spend-bounty').arrivalCount(before,draft,candidate,cards);
 if(!e)return 0;const expected=e.mode==='play'?inspect(before,before.hand.find(x=>x.id===e.sourceEntityId),cid=>cards?.getCard?.(cid,false)):
  inspect(before,before.board.find(x=>x.id===e.sourceEntityId),cid=>cards?.getCard?.(cid,false),{actor:_reqBattlecryReplayActor().findSource(before,candidate.action.entityId)});
 const join=_reqResourcePaymentJoin(),allocation=join.projectionAllocation(e.physicalResourceJoin,candidate);
 return (e.mode==='replay'||candidate.handEntity===e.sourceEntityId)&&equal(e,join.selectPrimary(expected,allocation))
  &&equal(primaryHand(draft,e).map(row).sort((a,b)=>a.id-b.id),e.handBefore.filter(x=>e.mode==='replay'||x.id!==e.sourceEntityId))
  ?e.jointReward?.totalArrivals??e.arrivals:0;
}
function primaryHand(ctx,expected){
 const due=expected.physicalResourceJoin?.sources;
 const sources=due&&new Set(due.map(s=>s.entityId));
 return sources?(ctx.hand||[]).filter(e=>!require('./played-minion-resource').isProjectedReward(e,sources)):ctx.hand||[];
}
function pending(ctx){
 const e=ctx.pendingBountyPayout?.expected??ctx.flags?.bountyPayoutObservationRequired?.expected;
 if(!e||!equal(e.context,runtime.stamp(ctx))||!integer(e.arrivals)||e.arrivals<=0)return {count:0};
 const materialized=e.mode==='native-replay-arrivals'?(ctx.hand||[]).filter(h=>h.projectionOnly===true&&h.cardId==null
  &&h.resourceFamily==='bounty'&&h.resourceSourceId===e.sourceEntityId&&h.sdkArrivalCallbacksApplied===true):[];
 if(e.mode==='native-replay-arrivals'&&materialized.length!==e.arrivals)return {count:0};
 const known=primaryHand(ctx,e).filter(h=>!materialized.includes(h)).map(row).sort((a,b)=>a.id-b.id),
  expected=e.handAfterBase??e.handBefore.filter(x=>e.mode==='replay'||x.id!==e.sourceEntityId);
 return equal(known,expected)?{count:e.arrivals,
  ...(materialized.length?{materializedCount:materialized.length}:{}),use:'unmodeled-until-random-identity-observed',spendableGold:null}:{count:0};
}
function potential(ctx,baseline){
 const inventory=pending(ctx),e=ctx.pendingBountyPayout?.expected??ctx.flags?.bountyPayoutObservationRequired?.expected,
  out={count:inventory.count,total:0,modeledCards:0,castCount:0,status:'unmodeled',spendableGold:null,actualGainConfirmed:false,
   unknown:['random-bounty-primary-uses-unmodeled'],scope:'conditional current common cast callbacks only; primary, future arrival, gold and random identity are excluded'},
  cardFor=cid=>ctx.cards?.getCard?.(cid,false)??ctx.brain?.card?.(cid),
  remaining=resourcePlayBudget(ctx).remainingMs;
 const finish=()=>{
  if(!(out.quantityValue>0))return out;
  const primary=out.primary??{total:0,status:'unmodeled',modeledPrimaryCards:0,actualGainConfirmed:false},
   primaryUseValue=primary.total;
  out.primary={...primary,primaryUseValue,quantityValue:out.quantityValue,
   quantityBasis:'existing-unnamed-resource-quantity-policy',primaryUseScope:primary.scope??null,
   total:Math.max(primaryUseValue,out.quantityValue-out.total),
   scope:'quantity asset or conditional common-callback plus first-card use; alternative owners, not additive rewards'};
  return out;
 };
 const sourceBound=e?.mode==='gold-spent'?require('./spend-bounty').pendingBound(ctx,e,cardFor):
  !!e&&ctx.board?.some(s=>s.id===e.sourceEntityId&&s.cardId===e.sourceCardId&&s.tags.CONTROLLER===ctx.playerId&&s.tags.ZONE==='PLAY')&&definitionBound(e.sourceCardId,cardFor);
 if(!inventory.count||!sourceBound||!familyBound(cardFor))return out;
 out.quantityValue=require('./minion-acquisition-native').unnamedAssetValue(inventory.count);
 if(!require('./nature-blessing-native').callbackInputsObserved(ctx)||!Number.isFinite(remaining)||remaining<0
  ||![baseline?.tempo,baseline?.deityAsset].every(Number.isFinite))return finish();
 // This descriptor identifies the common Tavern/Bounty trigger family only.
 // It never enters a hand, option, action, primary forecast or receipt.
 const representative={id:'conditional-bounty-cast',projectionOnly:true,cardId:'BG33_815',
  tags:{CONTROLLER:ctx.playerId,CARDTYPE:'BATTLEGROUND_SPELL',ZONE:'HAND',BACON_BOUNTY:1}},
  repeats=require('./bounty-repeat').inspect(ctx,representative,cardFor);
 if(repeats.status!=='known')return finish();
 const perCardMs=require('./bounty-repeat').physicalPlayMs(repeats.casts,ctx.brain?.actionDuration?.({kind:'play'})??1400),
  available=Math.min(inventory.count,ctx.resourcePlayLimit??Infinity,Math.max(0,Math.floor((remaining-600)/perCardMs)));
 out.perCardMs=perCardMs;
 let projected=ctx;
 for(let n=0;n<available;n++){
  const r=require('./effect-transition').forecastSpellWithBoardTriggers(projected,{kind:'cast-callbacks-only'},null,cardFor,representative,
   {cards:ctx.cards??ctx.brain?.cards});
  if(r.status!=='deterministic'||!r.nextState||(r.castCount??1)!==repeats.casts){
   out.unknown.push('conditional-bounty-cast-chain-unmodeled',...(r.reasons??(r.reason?[r.reason]:[])));break;}
  projected=r.nextState;out.modeledCards++;out.castCount+=r.castCount??1;
 }
 const value=require('./board-value').evaluateBoardValue(projected.board,{...ctx,...projected});
 if(![value.tempo,value.deityAsset].every(Number.isFinite))return finish();
 out.total=Math.max(0,value.tempo+value.deityAsset-baseline.tempo-baseline.deityAsset)*.5;
 out.status='conditional';out.castsPerCard=repeats.casts;out.estimatedFutureMs=out.modeledCards*perCardMs;
 out.deityAfter=projected.deity?[projected.deity.attack,projected.deity.health]:null;
 const bountyPrimaryForecast=(()=>{
  const integer=n=>Number.isSafeInteger(n)&&n>=0,rules=require('../data/tavern-spell-mechanisms.json').rules,
   primitive=require('./effect-transition'),four=require('./four-friendly-spell'),acquisition=require('./minion-acquisition-native');
  return function forecast(ctx,baseline,{cards=null,cardFor,casts,count,materializedCount=0,remainingMs,castMs}){
   const cases=[],unknown=['random-bounty-draw-distribution-unobserved','later-generated-primary-cards-unpriced','future-primary-strength-requires-observation'],
    result={status:'partial',modeledPrimaryCards:0,cases,total:0,lower:null,upper:null,probabilities:null,familyEnumerationComplete:false,
     scope:'one first-card printed-primary family case comparison, conditional on current recipients and draw membership; no server-probability or guaranteed-outcome claim',unknown};
   if(!integer(count)||!count||!integer(casts)||!casts||!Number.isFinite(remainingMs)||remainingMs<castMs+600)return result;
   const tempo=state=>require('./board-value').evaluateBoardTempo(state.board,{...ctx,...state}),
    add=(cardId,states,extra={})=>{const values=states.map(s=>tempo(s)-baseline.tempo);
     if(!values.length||!values.every(Number.isFinite)){cases.push({cardId,status:'unmodeled',reason:'primary-terminal-value-unavailable'});return;}
     cases.push({cardId,status:'conditional',lower:Math.max(0,Math.min(...values)),upper:Math.max(0,Math.max(...values)),...extra});};
   const selection=four.inspect(ctx),sets=selection.status==='bound'?require('./planning-state').chooseSubsets(ctx.board,selection.count):[];
   for(const cardId of['BG33_811','BG33_812']){
    const c=cardFor(cardId);
    if(!require('./tavern-spell-primary').primaryDefinitionMatches(cardId,c)||selection.status!=='bound'){
     cases.push({cardId,status:'unmodeled',reason:'primary-definition-or-current-four-set-unbound'});continue;}
    const [attack,health]=rules[cardId].printedSlots,states=sets.flatMap(recipients=>{
      require('./decision-budget').checkForecastBudget(ctx.forecastBudget,'bounty-primary-visible-subset');
      const r=primitive.forecastTargetedSpell({...ctx,board:recipients},{kind:'stats-all-friendly',duration:'permanent',attack,health},null);
      if(!r.nextState)return [];
      const changed=new Map(r.nextState.board.map(row=>[row.id??row.entityId,row]));
      return [{...ctx,board:ctx.board.map(row=>changed.get(row.id??row.entityId)??row)}];
     });
    add(cardId,states,{casts:1,unpricedExtraPrimaryCasts:casts-1,selections:sets.length});
   }
   {const cardId='BG33_813',c=cardFor(cardId),[attack,health]=rules[cardId].printedSlots,
     r=require('./tavern-spell-primary').primaryDefinitionMatches(cardId,c)&&primitive.forecastTargetedSpell(ctx,
      {kind:'stats-leftmost-friendly',duration:'permanent',attack:attack*casts,health:health*casts},null);
    if(r?.status==='deterministic')add(cardId,[r.nextState],{casts,leftmost:ctx.board[0].id});
    else cases.push({cardId,status:'unmodeled',reason:'current-leftmost-or-definition-unbound'});}
   {const cardId='BG33_814',majority=acquisition.currentMajority(ctx,cardFor),space=ctx.handMax-ctx.hand.length-count+materializedCount+1,
     arrivals=Math.min(casts,Math.max(0,space));
    if(acquisition.definitionMatches(cardId,cardFor(cardId))&&majority.status==='bound'&&integer(ctx.tier)&&ctx.tier>=1&&ctx.tier<=6&&integer(space)&&arrivals>0){
     const value=acquisition.unnamedAssetValue(arrivals);cases.push({cardId,status:'conditional',lower:value,upper:value,arrivals,races:majority.races,
      scope:'existing unnamed-minion asset policy; actual body, merge and future arrival callbacks remain unknown'});
     unknown.push('friendly-generated-minion-body-and-arrival-callback-uses-unpriced');
    }else cases.push({cardId,status:'unmodeled',reason:'current-majority-tier-or-capacity-unbound'});}
   {const cardId='BG33_815',c=cardFor(cardId),gold=2*casts;
    if(c?.id===cardId&&c.dbfId===122186&&c.type==='Battleground_spell'&&c.set==='Battlegrounds'&&c.text==='获得2枚铸币。'
     &&c.tags?.BACON_BOUNTY===1&&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===null)){
     let best=gold*.1,reinvestment=null;
     if(remainingMs>=castMs+1800+600&&Number.isFinite(ctx.gold)){
      const cardService=cards??ctx.cards??ctx.brain?.cards??{getCard:cardFor},
      brain={card:cardFor,cards:cardService,boardPlanValue:(board,context)=>tempo({...context,board})},
       current={...ctx,flags:{...ctx.flags}};delete current.flags.bountyPayoutObservationRequired;
      const funded={...current,gold:ctx.gold+gold};
      for(const candidate of require('./funded-activation').buildCandidates({brain,ctx:current,legal:[]})){
       const r=primitive.applyCandidateTransition(funded,candidate,{cards:brain.cards});if(r.status!=='known')continue;
       const delta=tempo(r.nextState)-baseline.tempo+(r.nextState.gold-ctx.gold)*.1;
       if(Number.isFinite(delta)&&delta>best){best=delta;const a=candidate.actionForState(funded),e=a.fundedActivationExpected;
        reinvestment={sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,targetEntityId:e.targetEntityId,cost:e.cost,attack:e.attack,health:e.health,
         forecastOnly:true,spendableGold:null};}
      }
     }
     cases.push({cardId,status:'conditional',gold,lower:best,upper:best,reinvestment,scope:'conditional wealth utility or one newly funded current growth; no actual resource credit'});
    }else cases.push({cardId,status:'unmodeled',reason:'wealth-definition-unbound'});}
   result.modeledPrimaryCards=1;result.familyEnumerationComplete=cases.length===5&&cases.every(c=>c.status==='conditional');
   const known=cases.filter(c=>c.status==='conditional');if(known.length)result.upper=Math.max(...known.map(c=>c.upper));
   if(result.familyEnumerationComplete){result.status='conditional';result.lower=Math.min(...known.map(c=>c.lower));result.total=.5*result.lower;}
   else unknown.push('incomplete-primary-family-is-not-zero-usefulness');
   return result;
  };
 })();
 if(out.modeledCards)out.primary=bountyPrimaryForecast(projected,value,{cards:ctx.cards??ctx.brain?.cards,cardFor,casts:repeats.casts,count:inventory.count,
  materializedCount:inventory.materializedCount??0,
  remainingMs:remaining-Math.max(0,out.modeledCards-1)*perCardMs,castMs:perCardMs});
 out.assumptions=['current cast engines and recipients remain available','future primary effects can change this state; reobserve after each real input'];
 return finish();
}
function fromState(state,cardFor,action){
 const ctx=runtime.fromState(state,cardFor,{includeProtectedHand:action.kind==='play'});
 if(ctx)ctx.handMax=state.entities.get(state.humanPlayer()?.entityId)?.tags.MAXHANDSIZE??state.snapshot?.()?.capacityRules?.handMax??null;return ctx;
}
function live(state,entityId){const raw=state.entities.get(entityId);return raw&&(state.currentEntity?.(raw)??raw);}
function validateAction(state,action,cardFor){const ctx=fromState(state,cardFor,action),source=live(state,action.entityId),actors=_reqBattlecryReplayActor();
 const e=action.bountyPayoutExpected;if(!ctx||!e||source?.cardId!==action.cardId)return false;
 return e.mode==='play'?action.kind==='play'&&equal(inspect(ctx,source,cardFor),e):actors.matchesAction(action)&&action.target===e.sourceEntityId
  &&(action.kind==='heroPower'?action.activation==null&&action.battlecryReplayActor?.kind==='heroPower'&&action.battlecryReplayActor.cost===e.cost&&action.battlecryReplayActor.replays===e.activation?.repeats
   :action.activation?.kind==='replay-battlecry'&&action.activation.cost===e.cost)
  &&equal(inspect(ctx,live(state,action.target),cardFor,{actor:source}),e);}
function capture(state,action,cardFor){const ctx=fromState(state,cardFor,action),all=[...state.entities.values()],e=action.bountyPayoutExpected,
 source=live(state,e.sourceEntityId),actor=e.mode==='replay'?live(state,action.entityId):null;
 return {context:runtime.observedStamp(state),watermark:state.parser.lineNumber,existingIds:all.map(e=>e.id),
  handMax:ctx?.handMax,expected:ctx&&inspect(ctx,source,cardFor,{actor}),definitionBound:definitionBound(e.sourceCardId,cardFor),
  ...(e.physicalResourceJoin?.protectedSpawns?_reqResourcePaymentJoin().captureProtectedPhysicalPlay(
   state,action,cardFor,ctx?.heroCardId,row=>({...row,bountyBound:bountyBound(row,cardFor)})):{}),
  ...(e.jointReward?{rewardDefinitionBound:_reqBattlecryResource().rewardDefinition(e.jointReward.reward,cardFor),
   rewardHelpers:require('./triple-reward').captureRewardHelpers(state,cardFor)}:{}),
  source:source?row(source):null,actor:ctx&&actor?replayActor({...ctx,gold:e.goldBefore},actor,cardFor,{exhaustion:false}):null,
  repeatBound:!!ctx&&repeatBound(ctx,_reqBattlecryRepeat().battlecryRepeats(ctx,cardFor,{source})),
  modifiers:[...e.repeatSources,...e.consumed].map(s=>{const e=live(state,s.entityId);return e?{...row(e),
   silenced:activity.read(e,'SILENCED').value,dormant:activity.read(e,'DORMANT').value,cardText:e.tags.CARDTEXT??null,
   scriptData:{TAG_SCRIPT_DATA_NUM_1:e.tags.TAG_SCRIPT_DATA_NUM_1,TAG_SCRIPT_DATA_NUM_2:e.tags.TAG_SCRIPT_DATA_NUM_2}}:null;}),
  hand:all.filter(e=>e.tags.CONTROLLER===ctx?.playerId&&e.tags.ZONE==='HAND').map(e=>({...structuredClone(e),bountyBound:bountyBound(e,cardFor)}))};
}
function verify(action,before,after){
 const receiptAction=action,join=_reqResourcePaymentJoin();
 if(action.bountyPayoutExpected?.mode==='play'){
  action=join.resolve(action,before,after);if(!action)return false;
  ({before,after}=join.views(action,before,after,'physical-primary'));
 }
 const e=action.bountyPayoutExpected,p=before?.bountyPayoutProof,q=after?.bountyPayoutProof,a=before?.entity,b=after?.entity;
 if(!e||!equal(e,p?.expected)
  ||!p.definitionBound||!q?.definitionBound||!p.repeatBound||!q.repeatBound||p.handMax!==e.handMax||q.handMax!==e.handMax
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||!equal(p.context,q.context)
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark||before.gold!==e.goldBefore||after.gold!==before.gold-e.cost
  ||[a,b].some(x=>!x||x.id!==action.entityId||x.cardId!==action.cardId||x.controller!==e.owner||x.cardType!==(action.kind==='heroPower'?'HERO_POWER':'MINION'))
  ||!_reqBattlecryRepeat().verifyRepeatSources({...e,count:e.repeatCount},p.modifiers,q.modifiers,e.owner))return false;
 if(e.mode==='play'){
  if(action.kind!=='play'||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||a.zone!=='HAND'||b.zone!=='PLAY')return false;
 }else if(e.mode!=='replay'||!_reqBattlecryReplayActor().matchesAction(action)||action.target!==e.sourceEntityId||a.zone!=='PLAY'||b.zone!=='PLAY'
  ||!equal(p.actor,e.activation)||!equal(q.actor,e.activation)
  ||(action.kind==='heroPower'?action.activation!=null||action.battlecryReplayActor?.kind!=='heroPower'||action.battlecryReplayActor.cost!==e.cost||action.battlecryReplayActor.replays!==e.activation?.repeats
   :action.activation?.cost!==e.cost||action.activation.kind!=='replay-battlecry')
  ||[p.source,q.source].some(x=>!x||x.id!==e.sourceEntityId||x.cardId!==e.sourceCardId||x.controller!==e.owner||x.zone!=='PLAY'||x.cardType!=='MINION'))return false;
 const joint=e.jointReward,payout=require('./activation-spell-payout');
 const added=q.hand.filter(r=>!p.existingIds.includes(r.id));
 const bounty=r=>r.bountyBound&&current.currentTag(r,'BACON_BOUNTY')&&r.tagSources?.BACON_BOUNTY?.channel==='PowerTaskList'
  &&r.tagSources.BACON_BOUNTY.line>p.watermark&&r.tagSources.BACON_BOUNTY.line<=q.watermark;
 const rewards=joint?added.filter(r=>_reqBattlecryResource().isJointRewardArrival(e,p,q,payout.handRow(r))):[];
 const ids=new Set(rewards.map(r=>r.id));
 if(joint&&(!p.rewardDefinitionBound||!q.rewardDefinitionBound||!joint.outcomes.some(o=>
  o.primaryArrivals===added.filter(bounty).length&&o.rewardArrivals===rewards.length)))return false;
 if(!payout.verifyArrivals({...e,arrivals:joint?added.length:e.arrivals},p,q,
  {handCards:p.hand.map(payout.handRow)},{handCards:q.hand.map(payout.handRow)},{
  removedEntityId:e.mode==='play'?e.sourceEntityId:null,
  acceptCard:(r,raw)=>ids.has(r.id)||bounty(raw)&&['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType),
  acceptCreator:(r,raw)=>ids.has(r.id)||raw.tags.CREATOR===e.sourceEntityId,
 }))return false;
 if(rewards.length)receiptAction.tripleRewardReceipt=require('./triple-reward').confirmedGoldenRewardReceipt(rewards[0]);
 if(action.resolvedProtectedMerge)receiptAction.generatedAcquisitionReceipt=action.resolvedProtectedMerge;
 if(e.physicalResourceJoin)receiptAction.physicalResourceReceipt=join.physicalCloseDisposition(action,{status:'confirmed',allocation:action.resolvedPaymentAllocation,
  primaryIds:added.filter(bounty).map(r=>r.id),rewardIds:[...ids],playedResourceIds:action.resolvedPhysicalResourceIds,
  ...(action.resolvedProtectedReleaseIds?{protectedReleaseIds:action.resolvedProtectedReleaseIds}:{}),
  actualGainConfirmed:action.resolvedPaymentAllocation.totalArrivals>0,
  scope:'same physical play; source-attributed bounty, reward and Signet arrivals'});
 return true;
}
module.exports={IDS,definitionBound,inspect,bindCandidate,bindReplayCandidate,buildReplayCandidates,arrivalCount,pending,potential,validateAction,capture,verify,familyBound,bountyBound};
