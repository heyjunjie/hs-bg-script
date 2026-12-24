'use strict';
// Sale payment/removal belongs to the common transition. Reuse its remaining
// board and the native recruit attack for Fishbait; do not price a refreshed
// shop as though its old offers were still available.
const IDS=new Set(['BG36_206','BG36_206_G']);
function beasts(ctx,cards){
 return ctx.board.filter(e=>e.tags.DORMANT!==1).flatMap(e=>{
  const types=require('../data/current-effective-races').read(e,ctx,id=>cards.getCard(id,false));
  return types?.races.some(r=>r==='BEAST'||r==='ALL')?[e]:[];
 });
}
function setupMoves({ctx,legal,cards,durationMs}){
 const sharks=[...ctx.board,...ctx.hand,...(ctx.shop||[])].filter(e=>IDS.has(e.cardId)&&e.tags.SILENCED!==1);
 if(!sharks.length)return [];
 const health=sharks.some(e=>e.cardId.endsWith('_G'))?2:1,
  eligible=beasts(ctx,cards).filter(e=>!IDS.has(e.cardId)),first=eligible[0];
 if(!first||first.tags.ATK>=health)return [];
 // Repositioning is an ordinary zero-gold action in the same planner. It
 // earns no utility itself; only a later actual strike/refill can pay for it.
 return eligible.slice(1).filter(e=>e.tags.ATK>=health).flatMap(e=>{
  const option=legal.find(a=>a.kind==='move'&&a.entityId===e.id);if(!option)return [];
  return [{...require('./board-order').moveCandidate({action:{...option,cardId:e.cardId},durationMs,
   reason:'先让能击杀鱼饵的野兽靠左，再比较出售鲨鱼与补场'}),sharkSetup:true}];
 });
}
function setupBuffs({ctx,sourceId,candidates,legal,cards}){
 const sold=ctx.board.find(e=>e.id===sourceId),first=beasts(ctx,cards).find(e=>e.id!==sourceId);
 if(!sold||!IDS.has(sold.cardId)||!first||first.tags.ATK>=(sold.cardId.endsWith('_G')?2:1))return [];
 // Use current held spell candidates and the common transition. Only that
 // transition can determine whether the changed attacker really kills bait.
 return candidates.flatMap(c=>{
  if(c.action.kind!=='play'||c.action.target!==first.id||c.addBoard
   ||!ctx.hand.some(e=>e.id===c.handEntity&&e.cardId===c.action.cardId&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))
   ||!legal.some(a=>require('../actions').matchesLegalAction(c.action,a)))return [];
  const m=c.deferredGuideSpell&&c.candidateForState?c.candidateForState(ctx):c;
  return m&&!m.terminal&&!m.modelBoundary?[m]:[];
 });
}
function apply(draft,before,sourceId,cards,{random=null}={}){
 const sold=before.board.find(e=>e.id===sourceId);
 if(!sold||!IDS.has(sold.cardId))return false;
 if(sold.tags.SILENCED===1)return true;
 let attacker=null;
 for(const e of draft.board){
  if(e.tags.DORMANT===1)continue;
  const types=require('../data/current-effective-races').read(e,draft,id=>cards.getCard(id,false));
  if(!types)return false;
  if(types.races.some(r=>r==='BEAST'||r==='ALL')){attacker=e;break;}
 }
 if(!attacker){draft.shop=[];draft.flags={...draft.flags,shopRefreshUnobserved:true};return true;}
 const result=require('./sdk-end-turn').project(draft,attacker,{cards,projectedOrder:true,random,
  primaryBait:{golden:sold.cardId.endsWith('_G')}});
 if(result.status!=='modeled')return result;
 // Native Rally resolves board/held-copy merges before the next draw/strike.
 // Any ordinary triple still present here needs another acquisition lifecycle.
 const copies=require('./copy-eligibility'),incoming=draft.hand.filter(e=>!before.hand.some(old=>old.id===e.id));
 for(const e of incoming){
  const count=copies.eligibleCopies([...draft.board,...draft.hand],e.cardId,id=>cards.getCard(id,false)).length;
  if(copies.copyEligibility(e,id=>cards.getCard(id,false)).eligible&&count>=copies.requiredCopies(before,e,cards))
   return {status:'observation-boundary',reason:'shark-rally-generated-triple-lifecycle-unmodeled'};
 }
 draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(e=>({...e,
  sourceId:String(sourceId),targetId:String(e.targetId),effectId:'shark-sale-recruit-attack',
  phase:'recruit',lifetime:e.lifetime??'permanent',cost:null,benefit:null,uncertainty:'deterministic',
  saleSourceEntityId:sourceId,trigger:'shark-sale-recruit-attack'}))];
 return true;
}
function completeTransitions(node,candidate,transition,options={}){
 // One current candidate owns one completed transition cache. Replacement
 // recipes share it, while changed observations/options still run native T.
 // Retain only the last input, not hundreds of worlds for every search node.
 const cache=candidate.sharkTransitionCache?.(),key=cache&&JSON.stringify([node,candidate,options.settings],
  (name,value)=>name==='sharkTransitionCache'?undefined:value instanceof Set?[...value]:value);
 if(cache&&cache.key===key&&cache.cards===options.cards&&cache.result){cache.hits++;return structuredClone(cache.result);}
 if(cache){
  cache.misses++;
  if(cache.key!==key||cache.cards!==options.cards){cache.key=key;cache.cards=options.cards;cache.result=null;cache.work=null;}
  if(cache.work)cache.resumes=(cache.resumes??0)+1;
 }
 const work=cache?(cache.work??={pending:[[]],results:[],expanded:0}):{pending:[[]],results:[],expanded:0},
  result=expandTransitions(node,candidate,transition,{...options,work});
 if(cache&&result.status==='known'){
  cache.result=structuredClone(result);cache.work=null;
 }
 else if(cache&&!result.reasons?.includes('admissible-time-budget'))cache.work=null;
 return result;
}
function expandTransitions(node,candidate,transition,{forecastBudget=null,work}={}){
 const {pending,results}=work;
 while(pending.length){
  if(forecastBudget&&forecastBudget.now('shark-sale.outcome')>=forecastBudget.deadline)
   return {status:'unsupported',reasons:['admissible-time-budget']};
  if(++work.expanded>8192)return {status:'unsupported',reasons:['shark-sale-outcome-work-cap']};
  const choices=pending.shift();let result;
  try{result=transition({...candidate,sharkRandom:{choices,offset:0}});}catch(error){
   if(!(error instanceof require('./decision-budget').ForecastBudgetExceeded))throw error;
   pending.unshift(choices);return {status:'unsupported',reasons:['admissible-time-budget']};
  }
  if(result.reasons?.includes('admissible-time-budget')){pending.unshift(choices);return result;}
  if(result.status==='random-branch'){
   if(pending.length+results.length+result.choiceCount>2048)
    return {status:'unsupported',reasons:['shark-sale-outcome-cap']};
   for(let i=0;i<result.choiceCount;i++)pending.push([...choices,i]);
  }else if(result.status==='known')results.push(result);
  else return result;
 }
 const row=e=>({id:e.id??e.entityId,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH}),
  portraits=rows=>(rows||[]).filter(e=>e.cardId==='BG36_MagicItem_450').map(e=>({id:e.id??e.entityId,cardId:e.cardId,
   attack:require('../data/current-script-slots').read(e,1).value,health:require('../data/current-script-slots').read(e,2).value})),
  owned=new Set(node.board.map(e=>e.id)),outcomes=new Map();
 for(const r of results){const state=r.nextState,outcome={gold:state.gold,handCount:state.hand.length,
   board:state.board.filter(e=>owned.has(e.id)).map(row),portraits:portraits(state.trinkets),
   mergedBoardIds:(state.flags?.nativeGeneratedTripleProjections||[]).flatMap(f=>f.owned
    .filter(e=>e.zone==='PLAY'&&owned.has(e.id)&&!state.board.some(x=>x.id===e.id)).map(e=>e.id))};
  outcomes.set(JSON.stringify(outcome),outcome);
 }
 const sharkSaleExpected={schema:'shark-sale-native/v1',sourceEntityId:candidate.action.entityId,sourceCardId:candidate.action.cardId,
  context:require('./spell-runtime-context').stamp(node),goldBefore:node.gold,handCountBefore:node.hand.length,
  before:{board:node.board.map(row),portraits:portraits(node.trinkets)},outcomes:[...outcomes.values()],
  scope:'sale-and-retained-native-growth; arrival count only, no chosen reward identity',actualGainConfirmed:false};
 if(results.length===1)return {...results[0],sharkSaleExpected};
 return {...results[0],sharkSaleExpected,admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
  ownedContinuationsOnly:true,expectedCount:results.length,outcomes:results.map(r=>r.nextState),
  source:{scope:'complete-shark-sale-native-outcomes',sourceEntityId:candidate.action.entityId,
   sourceCardId:candidate.action.cardId,completeOutcomes:results.length,
   ownedContinuationEntityIds:[...node.board,...node.hand,...(node.heroPowers||[])].map(e=>e.id??e.entityId)}}};
}
function capture(state,action,entity){
 const e=action.sharkSaleExpected;
 return {context:require('./spell-runtime-context').observedStamp(state),watermark:state.parser.lineNumber,
  board:e.before.board.map(r=>entity(r.id)),portraits:e.before.portraits.map(r=>entity(r.id))};
}
function verify(action,before,after){
 const e=action.sharkSaleExpected,p=before?.sharkSaleProof,q=after?.sharkSaleProof,
  equal=require('node:util').isDeepStrictEqual;
 if(e?.schema!=='shark-sale-native/v1'||!IDS.has(action.cardId)||action.entityId!==e.sourceEntityId
  ||action.cardId!==e.sourceCardId||!e.context||!equal(p?.context,e.context)||!equal(q?.context,e.context)
  ||!(q.watermark>p.watermark)||before.gold!==e.goldBefore||before.handCards?.length!==e.handCountBefore)return false;
 const match=(actual,expected,portrait=false)=>actual?.id===expected.id&&actual.cardId===expected.cardId
  &&actual.controller===e.context.playerId&&actual.zone==='PLAY'
  &&(portrait?actual.scriptData?.TAG_SCRIPT_DATA_NUM_1===expected.attack&&actual.scriptData?.TAG_SCRIPT_DATA_NUM_2===expected.health
   :actual.attack>=expected.attack&&actual.health>=expected.health);
 if(!e.before.board.every(r=>match(p.board.find(a=>a?.id===r.id),r))
  ||!e.before.portraits.every(r=>match(p.portraits.find(a=>a?.id===r.id),r,true))
  ||after.entity?.zone==='PLAY')return false;
 const index=e.outcomes.findIndex(o=>after.gold===o.gold&&after.handCards?.length===o.handCount
  &&o.board.every(r=>match(q.board.find(a=>a?.id===r.id),r))
  &&(o.mergedBoardIds||[]).every(id=>{const actual=q.board.find(a=>a?.id===id);
   return actual&&actual.zone!=='PLAY';})
  &&o.portraits.every(r=>match(q.portraits.find(a=>a?.id===r.id),r,true)));
 if(index<0)return false;
 action.sharkSaleReceipt={status:'retained-growth-observed',outcomeIndex:index,actualGainConfirmed:true,
  rewardIdentityConfirmed:false,scope:e.scope};
 return true;
}
module.exports={IDS,apply,setupMoves,setupBuffs,completeTransitions,capture,verify};
