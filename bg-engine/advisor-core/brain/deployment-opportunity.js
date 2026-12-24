'use strict';

const {handCombatBehavior}=require('../data/card-behaviors');

// Presence is not a combat prediction. A retained Scout can fill a vacant
// combat slot without appearing on the recruit board; an ordinary held card
// or a random future reward cannot supply that observed combat body.
function combatPresence(board,hand){
 if(!Array.isArray(board)||!Array.isArray(hand))return {status:'unknown',count:null};
 const boardCount=board.length;
 const handCopies=hand.filter(e=>!e.tags?.SILENCED
  &&handCombatBehavior(e.cardId)?.kind==='summon-copy-from-hand').length;
 return {status:'known',count:Math.min(7,boardCount+handCopies),boardCount,
  handCopies:Math.min(Math.max(0,7-boardCount),handCopies)};
}

// A held PLAY capability still needs a body slot. Use the existing observed
// body scale for its cheapest replacement loss, without projecting a sale or
// granting execution. Mechanism/ordering benefits belong to the full planner.
function timedSaleIds(ctx,legal,durationFor){
 if(!Array.isArray(legal))return null;
 const remaining=ctx.recruitRemainingMs??ctx.remainingMs;
 if(ctx.recruitTimeAssumed||!Number.isFinite(remaining)||remaining<durationFor('sell')+durationFor('play')+600)return new Set();
 return new Set(legal.filter(a=>a.kind==='sell').map(a=>a.entityId));
}
function heldDeploymentCosts({board=[],hand=[],boardMax=7,playerId,cards,opponentThreat=null,boardSize=board.length,sellableIds=null}={}){
 const costs=new Map();
 if(board.length<boardMax){for(const e of hand)costs.set(e.id??e.entityId,0);return costs;}
 const value=e=>require('./board-value').observedBodyValue(e,{cards,playerId,opponentThreat,boardSize});
 const bodies=board.filter(e=>!sellableIds||sellableIds.has(e.id??e.entityId)).map(value);
 const minimum=bodies.length&&bodies.every(Number.isFinite)?Math.min(...bodies):null;
 for(const e of hand){
  const aliases=[e.tags?.MAGNETIC,e.tags?.MODULAR].filter(v=>v!=null);
  const magnetic=aliases.length>0&&aliases.every(v=>v===1)&&!e.tags?.SILENCED
   &&require('./magnetic-merge').observedMagneticHosts(board,playerId).length>0;
  const own=value(e);
  costs.set(e.id??e.entityId,magnetic?0:minimum!=null&&own!=null?Math.max(0,minimum-own):null);
 }
 return costs;
}

const closed=b=>!b.pendingEngineDeployments?.length&&!b.pendingSale
 &&!b.pendingFollowUp&&!b.flags?.nextPurchaseStats;

// Price only an observed, completed alternative from this same bounded
// search. This removes at most the random-resource prior when spending it
// strands the known deployment budget. The skill remains a scored line;
// its unknown card, target and future combat outcome are never projected.
function priceDeploymentOpportunity(root,branches,{timedOut=false}={}){
 if(timedOut||combatPresence(root.board,root.hand).count!==0)return false;
 const funded=branches.filter(b=>closed(b)&&!b.boundaryReason&&!b.hasUnknownResourcePrior&&!b.unknownResourcePrior
  &&b.steps.some(s=>s.kind==='play')&&!b.steps.some(s=>s.kind==='sell')
  &&Number.isFinite(b.boardDelta)&&b.boardDelta>0
  &&combatPresence(b.board,b.hand).count>0
  &&Number.isFinite(b.gold)&&b.gold>=0&&Number.isFinite(b.requiredGold)&&b.requiredGold>=0&&b.requiredGold<=root.gold);
 const witnesses=funded.filter(b=>Number.isFinite(b.score)&&b.score>0);
 if(!witnesses.length)return false;
 // A later refund cannot finance an earlier payment. A free/cheap existing
 // deployment, even one with zero net heuristic gain, also preserves the
 // body's budget and prevents pricing a more expensive line as necessary.
 const requiredGold=Math.min(...funded.map(b=>b.requiredGold));
 if(requiredGold<=0)return false;
 let changed=false;
 for(const branch of branches){
  const prior=branch.unknownResourcePrior;
  if(branch.steps.length!==1||!prior||prior.kind!=='random-tavern-spell'
   ||!Number.isFinite(prior.utility)||prior.utility<=0
   ||branch.gold>=requiredGold||combatPresence(branch.board,branch.hand).count!==0)continue;
  const witness=witnesses.slice().sort((a,b)=>b.boardDelta-a.boardDelta)[0];
  const cost=Math.min(prior.utility,witness.boardDelta);
  branch.utility-=cost;branch.score-=cost;
  branch.deploymentOpportunity={basis:'same-search-known-deployment-budget',prior:prior.utility,cost,
   requiredGold,goldAfter:branch.gold,witness:witness.steps.map(s=>({kind:s.kind,entityId:s.entityId,cardId:s.cardId})),
   witnessBoardDelta:witness.boardDelta,scope:'bounded-heuristic-opportunity-cost-not-a-win-prediction'};
  changed=true;
 }
 return changed;
}

const retainedId=e=>e.id??e.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
function retainedIdentity(e){const t=e?.tags??{};return JSON.stringify([retainedId(e),e.cardId,t.CONTROLLER,t.ZONE,t.CARDTYPE,
 ...['DIVINE_SHIELD','WINDFURY','REBORN','TAUNT','VENOMOUS','POISONOUS'].map(k=>t[k]??null)]);}
function retentionProof(e,lifetimes,owner,cards,context){
 if(e.tags?.TAG_ONE_TURN_EFFECT===1||e.expiresAt!=null||e.permanent===false)return null;
 if(!Array.isArray(lifetimes)||!lifetimes.length||lifetimes.some(k=>!['permanent','while-attached','while-source-active'].includes(k)))return null;
 if(lifetimes.includes('while-source-active')){
  const sdk=require('./sdk-end-turn'),service=typeof cards==='function'?{getCard:cards}:cards;
  if(lifetimes.includes('while-attached')||!sdk.historyCallbackIds.has(e.cardId)
   ||!sdk.ownsBattlecryHistory({...context,playerId:owner,board:[],hand:[e]},service))return null;
  return JSON.stringify({kind:'current-self-history-aura',entityId:retainedId(e),cardId:e.cardId,owner,
   pair:[e.tags.TAG_SCRIPT_DATA_NUM_1,e.tags.TAG_SCRIPT_DATA_NUM_2]});
 }
 if(!lifetimes.includes('while-attached'))return 'permanent-current-stat-transition';
 const r=require('./spell-siphon').inspectCarriers([e],owner,id=>typeof cards==='function'?cards(id):cards?.getCard?.(id,false));
 return r.status==='known'&&r.sources.length===1?JSON.stringify(r.sources.map(({counterBefore,attackCounterBefore,...identity})=>identity)):null;
}
function carryRetainedHandGrowth(before,draft,{cards}={}){
 const prior=Array.isArray(before.flags?.retainedHandGrowth)?before.flags.retainedHandGrowth:[],proofs=[],owner=before.playerId,
  context=require('./spell-runtime-context').stamp(before),equal=require('node:util').isDeepStrictEqual;
 if(!Number.isSafeInteger(owner)||owner<=0||!context){if(prior.length)draft.flags={...draft.flags,retainedHandGrowth:[]};return;}
 for(const e of draft.hand){
  const rows=before.hand.filter(b=>retainedId(b)===retainedId(e)&&b.cardId===e.cardId),b=rows[0],t=e.tags;
  if(rows.length!==1||draft.hand.filter(n=>retainedId(n)===retainedId(e)).length!==1||draft.board.some(n=>retainedId(n)===retainedId(e))
   ||t?.CONTROLLER!==owner||t.ZONE!=='HAND'||t.CARDTYPE!=='MINION'||retainedIdentity(e)!==retainedIdentity(b)
   ||![b.tags.ATK,b.tags.HEALTH,t.ATK,t.HEALTH].every(integer))continue;
  const attack=t.ATK-b.tags.ATK,health=t.HEALTH-b.tags.HEALTH,old=prior.find(p=>p?.schema==='owned-retained-growth/v1'&&p.retention!=null&&p.owner===owner
   &&equal(p.context,context)&&p.entityId===retainedId(e)&&p.cardId===e.cardId&&[p.from?.attack,p.from?.health].every(integer)
   &&p.to?.attack===b.tags.ATK&&p.to?.health===b.tags.HEALTH&&p.identity===retainedIdentity(b)
   &&p.retention===retentionProof(b,p.lifetimes,owner,cards,context));
  if(attack<0||health<0)continue;
  if(attack+health===0){if(old&&old.retention===retentionProof(e,old.lifetimes,owner,cards,context))proofs.push(old);continue;}
  const events=(draft.transitionEvents||[]).slice((before.transitionEvents||[]).length).filter(v=>String(v.targetId)===String(retainedId(e)));
  if(!events.length||events.some(v=>v.uncertainty!=='deterministic'||![v.attack,v.health].every(integer))
   ||events.reduce((n,v)=>n+v.attack,0)!==attack||events.reduce((n,v)=>n+v.health,0)!==health)continue;
  const lifetimes=[...new Set([...(old?.lifetimes??[]),...events.map(v=>v.lifetime)])].sort(),retention=retentionProof(e,lifetimes,owner,cards,context);
  if(retention==null||retention!==retentionProof(b,lifetimes,owner,cards,context))continue;
  proofs.push({schema:'owned-retained-growth/v1',context,entityId:retainedId(e),cardId:e.cardId,owner,identity:retainedIdentity(e),
   from:old?.from??{attack:b.tags.ATK,health:b.tags.HEALTH},to:{attack:t.ATK,health:t.HEALTH},lifetimes,retention});
 }
 if(proofs.length||before.flags?.retainedHandGrowth)draft.flags={...draft.flags,retainedHandGrowth:proofs};
}

// An entry buff is still stored on its provider. Only quote the next legal
// owned deployment, then let the deployed body's stats carry the payout.
function retainedEntryGrowth(board,context,baseline,bodyValue){
 const {jungleKingIds,jungleKingPair}=require('./spell-trigger-source');
 if(!board.some(e=>jungleKingIds.has(e.cardId))||board.length>=context.boardMax||!Array.isArray(context.legal))return null;
 const budget=require('./decision-budget').resourcePlayBudget(context);
 if(!budget.known||budget.physicalPlays===0)return null;
 const service=context.cards??context.brain?.cards,cardFor=id=>service?.getCard(id,false),
  active=require('../data/observed-values').active;
 const sources=board.flatMap(e=>{
  const pair=active(e)&&jungleKingPair(e,context.playerId,cardFor);
  return pair?[{entityId:retainedId(e),...pair}]:[];
 });
 const attack=sources.reduce((sum,e)=>sum+e.attack,0),health=sources.reduce((sum,e)=>sum+e.health,0);
 if(attack+health===0)return null;
 const readTypes=require('../data/current-effective-races').read;
 let best=null;
 for(const unit of context.hand){
  const entityId=retainedId(unit),tags=unit.tags;
  if(tags?.CONTROLLER!==context.playerId||tags.ZONE!=='HAND'||tags.CARDTYPE!=='MINION'
   ||!baseline.some(e=>retainedId(e)===entityId&&e.cardId===unit.cardId)
   ||board.some(e=>retainedId(e)===entityId)
   ||!context.legal.some(a=>a.kind==='play'&&a.entityId===entityId&&a.cardId===unit.cardId
    &&!a.targets?.length&&!a.subOptions?.length))continue;
  const types=readTypes(unit,context,cardFor);
  if(!types?.races.some(r=>r==='BEAST'||r==='ALL'))continue;
  const before=bodyValue(unit,context);
  if(before==null)continue;
  const after=bodyValue({...unit,tags:{...tags,ATK:tags.ATK+attack,HEALTH:tags.HEALTH+health}},context);
  const bodyIncrement=after==null?0:Math.max(0,after-before);
  if(bodyIncrement>(best?.bodyIncrement??0))best={
   entityId,cardId:unit.cardId,attack,health,bodyIncrement,sources,total:bodyIncrement*.5,
   scope:'conditional-current-owned-entry-growth',
  };
 }
 return best;
}

function retainedHandValue(board,context,currentBoardValue){
 const baseline=context.ownedHandBaseline,hand=context.hand,owner=context.playerId,
  contextStamp=require('./spell-runtime-context').stamp(context),
  empty={total:0,bodyIncrement:0,alreadyPriced:0,recipients:[],scope:'current-owned-retained-increments; conditional-deployment-not-combat'};
 if(!Array.isArray(baseline)||!Array.isArray(hand)||!Number.isSafeInteger(owner)||owner<=0||!contextStamp)return empty;
 const values=require('./board-value'),id=retainedId,recipients=[],candidateProofs=context.retainedHandGrowth??context.flags?.retainedHandGrowth,
  proofs=Array.isArray(candidateProofs)?candidateProofs:[];
 for(const e of hand){
  const matches=baseline.filter(b=>id(b)===id(e)&&b.cardId===e.cardId);
  if(matches.length!==1||hand.filter(n=>id(n)===id(e)).length!==1)continue;
  const b=matches[0],owned=u=>u.tags?.CONTROLLER===owner&&u.tags.ZONE==='HAND'&&u.tags.CARDTYPE==='MINION';
  if(!owned(b)||!owned(e)||e.tags.ATK<b.tags.ATK||e.tags.HEALTH<b.tags.HEALTH
   ||e.tags.ATK===b.tags.ATK&&e.tags.HEALTH===b.tags.HEALTH||board.some(n=>id(n)===id(e))||(context.shop||[]).some(n=>id(n)===id(e)))continue;
  const proof=proofs.find(p=>p?.schema==='owned-retained-growth/v1'&&p.retention!=null&&p.entityId===id(e)&&p.cardId===e.cardId&&p.owner===owner
   &&require('node:util').isDeepStrictEqual(p.context,contextStamp)
   &&p.from?.attack===b.tags.ATK&&p.from?.health===b.tags.HEALTH&&p.to?.attack===e.tags.ATK&&p.to?.health===e.tags.HEALTH
   &&p.identity===retainedIdentity(e)&&p.identity===retainedIdentity(b)&&p.retention===retentionProof(e,p.lifetimes,owner,context.cards??context.brain?.cards,context));
  if(!proof)continue;
  const before=values.observedBodyValue(b,context),after=values.observedBodyValue(e,context);
  if(before==null||after==null||after<=before)continue;
  recipients.push({entityId:id(e),cardId:e.cardId,before:{attack:b.tags.ATK,health:b.tags.HEALTH},
   attack:e.tags.ATK-b.tags.ATK,health:e.tags.HEALTH-b.tags.HEALTH,bodyIncrement:after-before});
 }
 const entryGrowth=retainedEntryGrowth(board,context,baseline,values.observedBodyValue);
 const entryValue=entryGrowth?.total??0;
 if(!recipients.length)return entryGrowth?{...empty,total:entryValue,entryGrowth}:empty;
 const restored=hand.map(e=>{const r=recipients.find(r=>r.entityId===id(e));return r?{...e,tags:{...e.tags,ATK:r.before.attack,HEALTH:r.before.health}}:e;}),
  original=values.evaluateBoardValue(board,{...context,hand:restored}),bodyIncrement=recipients.reduce((n,r)=>n+r.bodyIncrement,0),
  alreadyPriced=Math.max(0,currentBoardValue.total-original.total);
 // The existing 0.5 incomplete-option ceiling also bounds this unclosed
 // deployment asset. Present combat/copy/hand-stat effects retain priority.
 return {...empty,total:Math.min(.5,Math.max(0,bodyIncrement-alreadyPriced))+entryValue,bodyIncrement,alreadyPriced,recipients,
  ...(entryGrowth?{entryGrowth}:{})};
}
function knownEndTurnRefill(next,generated,{cards,valueBoard,forecastBudget,recruit,onSettled}={}){
 const result={value:0,deployments:[],executionAuthority:false,actualGainConfirmed:false,
  scope:'next-recruit body increase over the same retained hand; open slot or completed sale and refill'};
 const generatedIds=new Set(generated.filter(e=>e.cardId&&e.tags?.CARDTYPE==='MINION').map(retainedId));
 if(!generatedIds.size||!cards?.getCard)return result;
 const expired=recruit?{status:'modeled',nextState:recruit}:require('./hero-current-stats').expireTurnEffects(next,{cards});
 if(expired.status!=='modeled')return result;
 const {board,hand}=expired.nextState,{checkForecastBudget}=require('./decision-budget'),
  cardFor=id=>cards.getCard(id,false),free=(next.boardMax??7)-board.length,tribal=require('./tribal-battlecry'),
  battlecry=e=>e.tags.BATTLECRY||cardFor(e.cardId)?.mechanics?.includes('BATTLECRY'),
  targeted=e=>tribal.targetNativeIds.has(e.cardId),
  stockBattlecry=e=>e.nativeBattlecryObservation?.schema==='current-battlecry-stock-parameters/v1'
   &&require('./demon-bait-growth').BATTLECRY_IDS.has(e.cardId),
  supportedBattlecry=e=>stockBattlecry(e)||(tribal.constantNativeIds.has(e.cardId)||tribal.murlocCountTargetIds.has(e.cardId))
   &&!tribal.fullWorldIds.has(e.cardId)&&!tribal.literalTargetRules[e.cardId]?.replayOnly,
  bodies=hand.filter(e=>{
   const t=e.tags,card=cardFor(e.cardId);
   return t?.CONTROLLER===next.playerId&&t.ZONE==='HAND'&&t.CARDTYPE==='MINION'&&!t.DORMANT
    &&[t.ATK,t.HEALTH].every(integer)&&t.HEALTH>0&&card?.type==='Minion'
    &&(!battlecry(e)||supportedBattlecry(e))
    &&!['CHOOSE_ONE','MODULAR','MAGNETIC'].some(k=>t[k]||card.mechanics?.includes(k));
  }),
  withBoardPosition=(e,index)=>({...e,tags:{...e.tags,ZONE:'PLAY',ZONE_POSITION:index+1}}),
  rank=(units,parent)=>units.map(body=>{
   checkForecastBudget(forecastBudget,'end-turn-known-minion.body');
   return {body,value:valueBoard([...parent,withBoardPosition(body,parent.length)])};
  }).filter(row=>Number.isFinite(row.value)).sort((a,b)=>b.value-a.value),
  known=body=>generatedIds.has(retainedId(body)),
  finalize=(improvement,steps,sold=null,state=null)=>{
   if(!(improvement>0))return result;
   if(state)onSettled?.(state,steps);
   return {...result,value:improvement*.5,...(sold?{soldEntityId:retainedId(sold)}:{}),deployments:steps.map(({body,targetId})=>({
    entityId:retainedId(body),cardId:body.cardId,attack:body.tags.ATK,health:body.tags.HEALTH,
    ...(targetId!=null?{targetEntityId:targetId}:{})}))};
  };
 if(!bodies.some(known))return result;
 const plainRefill=()=>{
  const base=valueBoard(board),ranked=rank(bodies.filter(e=>!battlecry(e)),board).filter(row=>row.value>base).map(row=>row.body),
   selected=ranked.slice(0,free),deployed=selected.filter(known);
  if(!deployed.length)return result;
  const add=units=>valueBoard([...board,...units.map((e,i)=>withBoardPosition(e,board.length+i))]);
  return finalize(add(selected)-add(ranked.filter(e=>!known(e)).slice(0,free)),deployed.map(body=>({body})));
 };
 if(free>0&&!onSettled&&!bodies.some(battlecry))return plainRefill();
 const shadow=recruit??require('./battlecry-repeat').prepareNextRecruit(
  require('./scheduled-trinket-income').projectNextRecruitEconomy({...expired.nextState,shop:[]},{cardFor}),cardFor);
 if(!Number.isFinite(shadow.gold))return free>0?plainRefill():result;
 const transition=require('./effect-transition').applyCandidateTransition,baller=require('./baller-sale-effect'),
  apply=(node,candidate)=>transition(node,candidate,{strict:true,cards,forecastBudget}),
  baselines=bodies.filter(e=>!known(e)),rewards=bodies.filter(known);
 const deploy=(node,group)=>{
   const present=group.flatMap(e=>node.hand.filter(row=>retainedId(row)===retainedId(e)&&row.cardId===e.cardId));
   let best=null,closedPlain=false;
   for(const {body} of rank(present,node.board)){
    const acts=battlecry(body);
    if(!acts&&closedPlain)continue;
    const targets=targeted(body)?node.board.map(e=>e.id):[null];
    for(const targetId of targets){
     checkForecastBudget(forecastBudget,'end-turn-known-minion.deploy');
     const native=stockBattlecry(body);
     const primary=native?tribal.bindNativePlay(node,body,cardFor,{cards,targetId})
      :acts?tribal.forecastTribalBattlecry(node,body,cardFor,{cards,targetId}):null;
     if(acts&&(primary?.status!==(native?'known-primary':'known')||primary.primaryGrowthBounds||primary.summonBounds))continue;
     const step=apply(node,{
      action:{kind:'play',entityId:body.id,cardId:body.cardId,position:node.board.length,forecastOnly:true,
       ...(targetId!=null?{target:targetId}:{}),
       ...(primary?{tribalBattlecryExpected:{...primary,sourceCardId:body.cardId}}:{})},
      simulationOnly:true,cost:0,handEntity:body.id,addBoard:body,nativeTribalPrimary:native,
      ...(primary&&!native?{apply:(draft,parent)=>tribal.applyTribalBattlecry(draft,parent,body,cardFor,{cards,targetId,forecast:primary})}:{}),
     });
     if(step.status!=='known'||step.nextState.board.length!==node.board.length+1)continue;
     const value=valueBoard(step.nextState.board);
     if(!best||value>best.value)best={body,targetId,value,nextState:step.nextState};
     if(!acts)closedPlain=true;
    }
   }
   return best;
 };
 if(free>0){
  const fill=group=>{
   const deployed=[];
   let node=shadow,value=valueBoard(board);
   for(let i=0;i<free;i++){
    const step=deploy(node,group);
    if(!step||step.value<=value)break;
    node=step.nextState;value=step.value;deployed.push(step);
   }
   return {value,deployed,node};
  };
  const selected=fill(bodies),newUnits=selected.deployed.filter(step=>known(step.body));
  return newUnits.length?finalize(selected.value-fill(baselines).value,newUnits,null,selected.node):result;
 }
 let baseline=valueBoard(board),best=null;
 for(const sold of board){
  const currentCard=cardFor(sold.cardId);
  if(!currentCard||sold.tags.DORMANT)continue;
  const action={kind:'sell',entityId:sold.id,cardId:sold.cardId,forecastOnly:true},
   known=baller.isBallerId(sold.cardId)?baller.bindSaleCandidate(action,sold,shadow,{cardFor,cardsHash:cards.cardsSource?.sha256}):null;
  if(known?!known.action.ballerSaleExpected:/出售|卖出/.test(currentCard.text??''))continue;
  const sale=apply(shadow,{...(known??{action,cost:0,removeBoard:sold.id,gainGold:sold.tags.BACON_SELL_VALUE??1}),simulationOnly:true});
  if(sale.status!=='known')continue;
  const without=deploy(sale.nextState,baselines),withReward=deploy(sale.nextState,rewards);
  if(without)baseline=Math.max(baseline,without.value);
  if(withReward&&(!best||withReward.value>best.value))best={...withReward,sold};
 }
 return best?finalize(best.value-baseline,[best],best.sold,best.nextState):result;
}
module.exports={combatPresence,priceDeploymentOpportunity,retainedHandValue,carryRetainedHandGrowth,heldDeploymentCosts,timedSaleIds,knownEndTurnRefill};
