'use strict';
const currentActivity=require('../data/current-activity');
const _reqSdkEndTurn=()=>require('./sdk-end-turn');

const equal=require('node:util').isDeepStrictEqual,
 runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),
 growth=require('./purchase-growth'),
 catalog=require('../data/card-catalog.json').records;

const integer=n=>Number.isSafeInteger(n)&&n>=0,
 idOf=e=>e?.id??e?.entityId,
 cidOf=e=>e?.cardId??e?.CardId,
 identity=e=>({entityId:idOf(e),cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,type:e.tags.CARDTYPE}),
 body=e=>({...identity(e),attack:e.tags.ATK,health:e.tags.HEALTH,damage:e.tags.DAMAGE});

// ── Section 1: quest-sale-shop-growth ───────────────────────────────────────
const SALE_QUEST_ID='BG24_Reward_305';

function inspectSaleGrowth(node,soldId,cards){
 const sources=(node.questRewardEntities||[]).filter(e=>e.cardId===SALE_QUEST_ID&&e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='PLAY');
 if(!sources.length)return null;
 const boundary=reason=>({status:'observation_boundary',reason}),definition=cards?.getCard?.(SALE_QUEST_ID,false),
  sold=node.board.find(e=>idOf(e)===soldId),shop=node.shop.filter(e=>e.tags?.CARDTYPE==='MINION');
 if(definition?.dbfId!==89645||definition.text!=='在你出售一个随从后，使酒馆中的一个随从获得其属性值。'
  ||!sources.every(e=>current.visible(e,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})))
  return boundary('ANIMA_BRIBE_CURRENT_REWARD_UNOBSERVED');
 if(!sold||!current.visible(sold,{zones:['PLAY']})||sold.tags.CONTROLLER!==node.playerId
  ||![sold.tags.ATK,sold.tags.HEALTH,sold.tags.DAMAGE].every(integer))return boundary('ANIMA_BRIBE_CURRENT_SALE_STATS_UNOBSERVED');
 if(shop.length&&sold.tags.DAMAGE!==0)return boundary('ANIMA_BRIBE_WOUNDED_HEALTH_FORMULA_UNBOUND');
 if(!shop.every(e=>current.visible(e,{zones:['PLAY']})&&e.tags.CONTROLLER===node.botPlayerId
  &&[e.tags.ATK,e.tags.HEALTH].every(integer)))return boundary('ANIMA_BRIBE_CURRENT_SHOP_STATS_UNOBSERVED');
 return {status:'known',schema:'quest-sale-shop-growth/v1',scope:'current-anima-bribe-primary',context:runtime.stamp(node),
  sourceEntityId:soldId,sold:body(sold),sources:sources.map(identity),shop:shop.map(body),
  goldBefore:node.gold,attack:sold.tags.ATK,health:sold.tags.HEALTH,allocation:'admissible-not-probabilistic'};
}

function completeSaleTransitions(node,candidate,expected,transition,{cards,forecastBudget,limit=64}={}){
 const base=transition({...candidate,questSaleGrowthBound:true});
 if(!base.nextState||!['known','observation_boundary'].includes(base.status))return base;
 const metadata=expected.status==='known'?{questSaleGrowthExpected:expected}:{};
 const boundary=reason=>({...base,...metadata,status:'observation_boundary',admissibleOutcomes:undefined,
  nextState:{...base.nextState,flags:{...base.nextState.flags,questSaleShopGrowthObservationRequired:true}},
  reasons:[...(base.reasons||[]),reason]});
 if(expected.status!=='known')return boundary(expected.reason);
 const input=base.admissibleOutcomes?.outcomes??[base.nextState],worlds=[];
 for(const state of input){
  const shop=state.shop.filter(e=>e.tags?.CARDTYPE==='MINION');
  if(state.flags?.shopRefreshUnobserved||!equal(shop.map(identity),expected.shop.map(({attack,health,damage,...e})=>e)))
   return boundary('ANIMA_BRIBE_SHOP_REPLACEMENT_UNOBSERVED');
  let branches=[structuredClone(state)];
  for(const source of expected.sources){
   const next=[];
   for(const parent of branches)for(const target of shop){
    if(forecastBudget&&forecastBudget.now('quest-sale-shop-growth')>=forecastBudget.deadline)
     return boundary('ANIMA_BRIBE_OUTCOME_TIME_BUDGET');
    if(next.length+worlds.length>=limit)return boundary('ANIMA_BRIBE_OUTCOME_BUDGET');
    const draft=structuredClone(parent),r=_reqSdkEndTurn().project(draft,
     {id:source.entityId,cardId:source.cardId},{cards,projectedOrder:true,
      primaryStats:{mode:'add',targetZone:'SHOP',targetId:idOf(target),attack:expected.attack,health:expected.health}});
    if(r.status!=='modeled'||r.unpriced?.length)return boundary(r.reason||'ANIMA_BRIBE_STAT_CALLBACK_REQUIRES_OBSERVATION');
    draft.transitionEvents=[...(draft.transitionEvents||[]),...r.events.map(e=>({...e,
     effectId:'anima-bribe-sale',phase:'recruit',lifetime:'permanent',uncertainty:'admissible-unobserved-recipient'}))];
    next.push(draft);
   }
   if(shop.length)branches=next;
  }
  worlds.push(...branches);
 }
 const terminal=base.admissibleOutcomes?base.admissibleOutcomes.terminalObservation===true:base.status==='observation_boundary';
 return {...base,...metadata,nextState:worlds[0],events:worlds[0].transitionEvents,
  ...(worlds.length>1?{status:'observation_boundary',admissibleOutcomes:{scope:'admissible-not-probabilistic',
   completeTransitions:true,terminalObservation:terminal,expectedCount:worlds.length,outcomes:worlds,source:expected}}
   :{status:terminal?'observation_boundary':'known',admissibleOutcomes:undefined})};
}

function captureSaleGrowth(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 return {expected:inspectSaleGrowth(ctx,action.entityId,{getCard:cardFor}),context:runtime.stamp(ctx),
  sources:ctx.questRewardEntities.filter(e=>e.cardId===SALE_QUEST_ID&&e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY').map(identity),
  board:ctx.board.map(body),shop:ctx.shop.filter(e=>e.tags?.CARDTYPE==='MINION').map(body)};
}

function validateSaleAction(state,action,cardFor){
 return equal(captureSaleGrowth(state,action,cardFor)?.expected,action.questSaleGrowthExpected);
}

function verifySaleGrowth(action,before,after){
 const e=action.questSaleGrowthExpected,b=before.questSaleGrowthProof,a=after.questSaleGrowthProof,
  failed={status:'unobserved',scope:e?.scope};
 if(!e||!b||!a||!equal(b.expected,e)||!equal(b.context,a.context)||!equal(a.sources,e.sources)
  ||a.board.some(r=>r.entityId===e.sourceEntityId)||before.gold!==e.goldBefore||after.gold<before.gold+1
  ||!equal(a.shop.map(({attack,health,damage,...r})=>r),e.shop.map(({attack,health,damage,...r})=>r)))return failed;
 if(!e.shop.length)return {status:'confirmed',scope:e.scope,recipients:[],primaryOnly:true};
 const gains=e.shop.map(old=>{const row=a.shop.find(r=>r.entityId===old.entityId);
  return {entityId:old.entityId,attackGain:row.attack-old.attack,healthGain:row.health-old.health};});
 let capacity=0;
 for(const g of gains){
  if(g.attackGain<0||g.healthGain<0)return failed;
  capacity+=Math.min(e.attack?Math.floor(g.attackGain/e.attack):e.sources.length,
   e.health?Math.floor(g.healthGain/e.health):e.sources.length);
 }
 return capacity>=e.sources.length?{status:'confirmed',scope:e.scope,recipients:gains,primaryOnly:true}:failed;
}

const saleShopGrowth={inspect:inspectSaleGrowth,completeTransitions:completeSaleTransitions,
 capture:captureSaleGrowth,validateAction:validateSaleAction,verify:verifySaleGrowth};

// ── Section 2: quest-purchase-board-growth ──────────────────────────────────
const PURCHASE_QUEST_ID='BG27_Reward_503',
 bindingOf=({entityId,cardId,controller,zone,type})=>({entityId,cardId,controller,zone,type});

function inspectPurchaseGrowth(node,action,cost,cards){
 const sources=(node.questRewardEntities||[]).filter(e=>e.cardId===PURCHASE_QUEST_ID&&e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='PLAY');
 if(!sources.length)return null;
 const boundary=reason=>({status:'observation_boundary',reason}),rule=cards?.getCard?.(PURCHASE_QUEST_ID,false),
  purchase=node.shop.find(e=>idOf(e)===action.entityId),t=purchase?.tags;
 if(t?.CARDTYPE!=='MINION')return null;
 if(rule?.dbfId!==104703||rule.text!=='当你购买一个随从时，随机使一个友方随从获得其属性值。'
  ||!sources.every(e=>current.visible(e,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})))
  return boundary('PURCHASE_QUEST_CURRENT_REWARD_UNOBSERVED');
 if(require('./copy-eligibility').copyAcquisition(purchase,node,cards).completes)
  return boundary('PURCHASE_QUEST_TRIPLE_READ_REQUIRES_OBSERVATION');
 const recipients=node.board.filter(e=>currentActivity.read(e,'DORMANT').value===false);
 if(!current.visible(purchase,{zones:['PLAY']})||t.CONTROLLER!==node.botPlayerId||![t.ATK,t.HEALTH,t.DAMAGE].every(integer)
  ||!node.board.every(e=>currentActivity.read(e,'DORMANT').value!==null)
  ||!recipients.every(e=>current.visible(e,{zones:['PLAY']})&&e.tags.CONTROLLER===node.playerId&&[e.tags.ATK,e.tags.HEALTH].every(integer)))
  return boundary('PURCHASE_QUEST_CURRENT_STATS_UNOBSERVED');
 if(recipients.length&&t.DAMAGE!==0)return boundary('PURCHASE_QUEST_WOUNDED_HEALTH_FORMULA_UNBOUND');
 const primary=action.purchaseGrowthExpected??null,probe={flags:{}};
 growth.markUnmodeledPurchase(probe,node);
 if(!primary&&probe.flags.purchaseGrowthObservationRequired)return boundary('PURCHASE_QUEST_READ_TRANSFORM_UNOBSERVED');
 const copy=action.purchaseCopyExpected??primary?.copyExpected??null,
  transforms=primary?.sources??(primary?[primary.source]:[]),
  readOutcomes=growth.purchaseResults(transforms,{attack:t.ATK,health:t.HEALTH},node.playerId,copy,sources.map(identity),{limit:64});
 if(!readOutcomes)return boundary('PURCHASE_QUEST_READ_OUTCOME_BUDGET');
 return {status:'known',schema:'quest-purchase-board-growth/v1',scope:'current-refreshing-conch-primary',context:runtime.stamp(node),
  sourceEntityId:action.entityId,purchase:body(purchase),sources:sources.map(identity),recipients:recipients.map(body),
  goldBefore:node.gold,goldCost:cost,readOutcomes,allocation:'admissible-not-probabilistic'};
}

function completePurchaseTransitions(node,candidate,expected,transition,{cards,forecastBudget,limit=64}={}){
 const action=candidate.actionForState?.(node)??candidate.action,primary=action.purchaseGrowthExpected,
  bound={...candidate,questPurchaseGrowthBound:true},worlds=[],results=[];
 const boundary=(base,reason)=>({...base,status:'observation_boundary',admissibleOutcomes:undefined,
  nextState:base.nextState?{...base.nextState,flags:{...base.nextState.flags,questPurchaseGrowthObservationRequired:true}}:base.nextState,
  ...(expected.status==='known'?{questPurchaseGrowthExpected:expected}:{}),reasons:[...(base.reasons||[]),reason]});
 if(expected.status!=='known'){const base=transition(bound);return base.nextState?boundary(base,expected.reason):base;}
 for(const read of expected.readOutcomes){
  const base=transition(primary?growth.bindOutcomeCandidate(bound,primary,read):bound);
  if(!base.nextState||!['known','observation_boundary'].includes(base.status))return base;
  results.push(base);
  for(const state of base.admissibleOutcomes?.outcomes??[base.nextState]){
   if(!state.hand.some(e=>idOf(e)===expected.sourceEntityId)||!expected.recipients.every(r=>state.board.some(e=>equal(identity(e),bindingOf(r)))))
    return boundary(base,'PURCHASE_QUEST_RETAINED_ROSTER_REQUIRES_OBSERVATION');
   let branches=[structuredClone(state)];
   for(const amount of read.transferReads){
    if(!expected.recipients.length)break;
    const next=[];
    for(const parent of branches)for(const target of expected.recipients){
     if(forecastBudget&&forecastBudget.now('quest-purchase-board-growth')>=forecastBudget.deadline)
      return boundary(base,'PURCHASE_QUEST_OUTCOME_TIME_BUDGET');
     if(worlds.length+next.length>=limit)return boundary(base,'PURCHASE_QUEST_OUTCOME_BUDGET');
     const draft=structuredClone(parent),source=expected.sources.find(s=>s.entityId===amount.entityId),
      native=_reqSdkEndTurn().project(draft,{id:source.entityId,cardId:source.cardId},{cards,projectedOrder:true,
       primaryStats:{mode:'add',targetZone:'BOARD',targetId:target.entityId,attack:amount.attack,health:amount.health}});
     if(native.status!=='modeled'||native.unpriced?.length)return boundary(base,native.reason||'PURCHASE_QUEST_CALLBACK_REQUIRES_OBSERVATION');
     draft.transitionEvents=[...(draft.transitionEvents||[]),...native.events.map(e=>({...e,effectId:'refreshing-conch-purchase',
      phase:'recruit',lifetime:'permanent',uncertainty:'admissible-unobserved-read-and-recipient'}))];
     next.push(draft);
    }
    branches=next;
   }
   worlds.push(...branches);
  }
 }
 const terminal=results.some(r=>r.admissibleOutcomes?r.admissibleOutcomes.terminalObservation===true:r.status==='observation_boundary'),
  base=results[0],receipts=results.flatMap(r=>require('./resource-growth').growthLeaves(r.resourceGrowthExpected));
 return {...base,nextState:worlds[0],events:worlds[0].transitionEvents,questPurchaseGrowthExpected:expected,
  ...(receipts.length?{resourceGrowthExpected:{...receipts[0],outcomeReceipts:receipts}}:{}),
  ...(worlds.length>1?{status:'observation_boundary',admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
    terminalObservation:terminal,expectedCount:worlds.length,outcomes:worlds,source:expected}}
   :{status:terminal?'observation_boundary':'known',admissibleOutcomes:undefined})};
}

function capturePurchaseGrowth(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 const model=require('./health-purchase'),purchase=ctx.shop.find(e=>idOf(e)===action.entityId),quote=purchase?model.selectionQuote(purchase,
  {...ctx,round:Math.ceil(ctx.turn/2),purchaseResources:model.observe(state),buyCost:state.observedBuyCost},{cardFor,goldBudget:ctx.gold}):null;
 return {expected:inspectPurchaseGrowth(ctx,action,quote?.known&&quote.allowed?quote.goldCost:null,{getCard:cardFor}),context:runtime.stamp(ctx),
  sources:ctx.questRewardEntities.filter(e=>e.cardId===PURCHASE_QUEST_ID&&e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY').map(identity),
  board:ctx.board.map(body)};
}

function validatePurchaseAction(state,action,cardFor){
 return equal(capturePurchaseGrowth(state,action,cardFor)?.expected,action.questPurchaseGrowthExpected);
}

function verifyPurchaseGrowth(action,before,after){
 const e=action.questPurchaseGrowthExpected,b=before.questPurchaseGrowthProof,a=after.questPurchaseGrowthProof,
  failed={status:'unobserved',scope:e?.scope};
 if(!e||!b||!a||!equal(b.expected,e)||!equal(b.context,a.context)||!equal(a.sources,e.sources)||before.gold!==e.goldBefore
  ||after.entity?.id!==e.sourceEntityId||after.entity.cardId!==e.purchase.cardId||after.entity.zone!=='HAND'
  ||after.entity.controller!==e.context.playerId)return failed;
 if(!e.recipients.length)return {status:'confirmed',scope:e.scope,recipients:[],primaryOnly:true};
 for(const read of e.readOutcomes){
  if(after.entity.attack<read.attack||after.entity.health<read.health)continue;
  const available=e.recipients.map(old=>{
   const row=a.board.find(r=>equal(bindingOf(r),bindingOf(old))),
    copy=read.copyGains?.find(g=>g.entityId===old.entityId);
   return row?{entityId:old.entityId,attack:row.attack-old.attack-(copy?.attack??0),health:row.health-old.health-(copy?.health??0)}:null;
  });
  if(available.some(r=>!r||r.attack<0||r.health<0))continue;
  const allocations=[];
  const assign=i=>{
   if(i===read.transferReads.length)return true;
   const amount=read.transferReads[i];
   for(const row of available)if(row.attack>=amount.attack&&row.health>=amount.health){
    row.attack-=amount.attack;row.health-=amount.health;allocations.push({sourceEntityId:amount.entityId,entityId:row.entityId,
     attackGain:amount.attack,healthGain:amount.health});
    if(assign(i+1))return true;
    allocations.pop();row.attack+=amount.attack;row.health+=amount.health;
   }
   return false;
  };
  if(assign(0))return {status:'confirmed',scope:e.scope,recipients:allocations,primaryOnly:true,
   readScope:'one-consistent-purchase-transform-and-copy-world; primary-floor-not-causal-proof'};
 }
 return failed;
}

const purchaseBoardGrowth={inspect:inspectPurchaseGrowth,completeTransitions:completePurchaseTransitions,
 capture:capturePurchaseGrowth,validateAction:validatePurchaseAction,verify:verifyPurchaseGrowth};

// ── Section 3: stat-quest-receipt ───────────────────────────────────────────
const STAT_QUEST_IDS=new Set(['BG24_Quest_123','BG27_Quest_801']);

function questDbf(cardId,cardFor){
 return (typeof cardFor==='function'?cardFor(cardId)?.dbfId:undefined)??catalog[cardId]?.identity.dbfId;
}

function questKnown(q){
 return integer(q?.ProgressCurrent)&&integer(q?.ProgressTotal)&&q.ProgressTotal>0
  &&integer(q?.RewardDbfId)&&q.RewardDbfId>0;
}

function describeStatQuest(before,next,cardFor){
 if(!Number.isSafeInteger(before?.playerId)||before.playerId<=0||next?.playerId!==before.playerId)return undefined;
 const changes=[],allocated=new Map(),beforeRewards=before.questRewardEntities||[],afterRewards=next.questRewardEntities||[],
  count=(rows,cardId)=>rows.filter(e=>cidOf(e)===cardId).length;
 for(const source of before.questEntities||[]){
  const entityId=idOf(source),cardId=cidOf(source);
  if(!STAT_QUEST_IDS.has(cardId)||!Number.isSafeInteger(entityId)||entityId<=0||!questKnown(source))continue;
  const after=(next.questEntities||[]).find(e=>idOf(e)===entityId&&cidOf(e)===cardId),
   common={entityId,cardId,beforeProgress:source.ProgressCurrent,progressTotal:source.ProgressTotal,rewardDbfId:source.RewardDbfId};
  if(after){
   if(questKnown(after)&&after.ProgressTotal===source.ProgressTotal&&after.RewardDbfId===source.RewardDbfId
    &&after.ProgressCurrent!==source.ProgressCurrent)
    changes.push({...common,kind:'progress',afterProgress:after.ProgressCurrent});
   continue;
  }
  const rewardCardId=[...new Set(afterRewards.map(cidOf))].find(reward=>reward&&questDbf(reward,cardFor)===source.RewardDbfId
   &&count(afterRewards,reward)-count(beforeRewards,reward)>(allocated.get(reward)||0));
  if(!rewardCardId)continue;
  allocated.set(rewardCardId,(allocated.get(rewardCardId)||0)+1);
  changes.push({...common,kind:'completed',afterProgress:null,reward:{cardId:rewardCardId,
   beforeCount:count(beforeRewards,rewardCardId),afterCount:count(afterRewards,rewardCardId)}});
 }
 return changes.length?{schema:'stat-quest-change/v1',playerId:before.playerId,changes}:undefined;
}

function captureStatQuest(state,expected,cardFor){
 const extras=require('../bg-extras'),
  context=runtime.observedStamp(state),playerId=state.humanPlayer?.()?.playerId,
  view=raw=>raw&&(state.currentEntity?.(raw)??raw),
  observed=e=>!!e&&e.tags?.CARDTYPE!=null&&current.visible(e,{types:[e.tags.CARDTYPE],zones:[e.tags.ZONE]}),
  quests=(expected?.changes||[]).map(change=>{
   const e=view(state.entities.get(change.entityId)),t=e?.tags||{},
    ownedQuest=STAT_QUEST_IDS.has(e?.cardId)&&t.CONTROLLER===playerId&&t.QUEST===1
     &&['CONTROLLER','ZONE','CARDTYPE','QUEST'].every(key=>current.currentTag(e,key)),
   sourceObserved=observed(e)||ownedQuest,progress=extras.questProgress(e);
   return {entityId:change.entityId,cardId:e?.cardId??null,sourceObserved,
    controller:sourceObserved?t.CONTROLLER:null,zone:sourceObserved?t.ZONE:null,cardType:sourceObserved?t.CARDTYPE:null,
    progressCurrent:progress.ProgressCurrent,progressTotal:progress.ProgressTotal,rewardDbfId:progress.RewardDbfId};
  }),rewards=[];
 for(const raw of state.entities.values()){
  const t=raw.tags||{};
  if(t.CONTROLLER!==playerId||t.ZONE!=='PLAY'||!['BATTLEGROUND_QUEST_REWARD',40].includes(t.CARDTYPE))continue;
  const e=view(raw);if(!observed(e))continue;
  rewards.push({entityId:idOf(e),cardId:e.cardId,dbfId:questDbf(e.cardId,cardFor)??null,controller:t.CONTROLLER,zone:t.ZONE});
 }
 return {schema:'stat-quest-proof/v1',context,playerId,quests,rewards};
}

function verifyStatQuest(expected,beforeProof,afterProof,{parentConfirmed=true,observationBlocked=null}={}){
 const finish=result=>{
  const reason=!parentConfirmed?'stat-quest-parent-action-unconfirmed':observationBlocked;
  if(!reason)return result;
  return {...result,observedStatus:result.status,...(result.reason?{observedReason:result.reason}:{}),
   status:'unobserved',actualGainConfirmed:false,reason,
   ...(observationBlocked?{observationBlocked}:{}),changes:result.changes.map(change=>({...change,
    observedStatus:change.status,...(change.reason?{observedReason:change.reason}:{}),
    status:'unobserved',actualGainConfirmed:false,reason,...(observationBlocked?{observationBlocked}:{})}))};
 };
 const out={schema:'stat-quest-receipt/v1',status:'unobserved',actualGainConfirmed:false,changes:[]},
  sameContext=beforeProof?.context&&equal(beforeProof.context,afterProof?.context)
   &&beforeProof.playerId===expected?.playerId&&afterProof.playerId===expected?.playerId;
 if(expected?.schema!=='stat-quest-change/v1'||!expected.changes?.length
  ||beforeProof?.schema!=='stat-quest-proof/v1'||afterProof?.schema!=='stat-quest-proof/v1'||!sameContext)
  return finish({...out,reason:'stat-quest-observation-context-unbound'});
 const usedRewards=new Set(),priorRewards=new Set((beforeProof.rewards||[]).map(e=>e.entityId));
 for(const change of expected.changes){
  const a=beforeProof.quests.find(e=>e.entityId===change.entityId),b=afterProof.quests.find(e=>e.entityId===change.entityId),
   beforeKnown=a?.sourceObserved===true&&a.cardId===change.cardId&&a.controller===expected.playerId&&a.zone==='SECRET'
    &&a.progressCurrent===change.beforeProgress&&a.progressTotal===change.progressTotal&&a.rewardDbfId===change.rewardDbfId,
   entry={...change,status:'unobserved',actualGainConfirmed:false};
  if(!beforeKnown){out.changes.push({...entry,reason:'stat-quest-before-current-counters-unobserved'});continue;}
  if(change.kind==='progress'){
   const matches=b?.sourceObserved===true&&b.cardId===change.cardId&&b.controller===expected.playerId&&b.zone==='SECRET'
    &&b.progressCurrent===change.afterProgress&&b.progressTotal===change.progressTotal&&b.rewardDbfId===change.rewardDbfId;
   out.changes.push(matches?{...entry,status:'confirmed',actualGainConfirmed:true}
    :{...entry,reason:'stat-quest-after-current-counters-unobserved'});
   continue;
  }
  if(change.kind!=='completed'){out.changes.push({...entry,reason:'stat-quest-change-kind-unbound'});continue;}
  const sourceLeft=b?.sourceObserved===true&&b.controller===expected.playerId
   &&(b.zone!=='SECRET'||b.cardId!==change.cardId),
   reward=(afterProof.rewards||[]).find(e=>e.cardId===change.reward?.cardId&&e.dbfId===change.rewardDbfId
    &&e.controller===expected.playerId&&e.zone==='PLAY'&&!priorRewards.has(e.entityId)&&!usedRewards.has(e.entityId));
  if(!sourceLeft||!reward){
   out.changes.push({...entry,reason:!sourceLeft?'stat-quest-completed-source-transition-unobserved':'stat-quest-new-reward-entity-unobserved'});continue;
  }
  usedRewards.add(reward.entityId);
  out.changes.push({...entry,status:'confirmed',actualGainConfirmed:true,rewardEntityId:reward.entityId,
   observedSource:{cardId:b.cardId,zone:b.zone}});
 }
 if(out.changes.every(change=>change.status==='confirmed')){out.status='confirmed';out.actualGainConfirmed=true;}
 return finish(out);
}

function expectedQuestForAction(action){
 const physical=action.playedCardStatsExpected??action.playedDragonGrowthExpected,
  activation=action.activationNativeStatsExpected;
 if(physical?.scope==='represented-full-transition')return physical.questChanges;
 if(activation?.scope==='represented-full-transition')return activation.questChanges;
 return action.taughtSpellExpected?.questChanges??action.guideSpellExpected?.questChanges??activation?.questChanges??physical?.questChanges??action.statQuestExpected;
}

const statQuestReceipt={describe:describeStatQuest,capture:captureStatQuest,
 verify:verifyStatQuest,expectedForAction:expectedQuestForAction};

let cheapPurchaseGrowth;
function currentCheapPurchaseGrowth(){
 const {seasonCardData,SEASON_15_BUILD}=require('../data/season-card-data');
 return cheapPurchaseGrowth??=require('./season15/cheap-purchase-growth').createCheapPurchaseGrowth({
  seasonCardData,clientBuild:SEASON_15_BUILD,current,runtime,activity:currentActivity,
  slots:require('../data/current-script-slots'),races:require('../data/current-effective-races'),
  pricing:require('./health-purchase'),projectStats:(...args)=>_reqSdkEndTurn().project(...args),
 });
}

module.exports={saleShopGrowth,purchaseBoardGrowth,statQuestReceipt,currentCheapPurchaseGrowth};
