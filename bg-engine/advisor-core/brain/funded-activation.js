'use strict';
const _reqDemonBaitGrowth = () => require('./demon-bait-growth');
// Funding may precede a known current Activate. Forecast targets have no input
// authority: a real sale receipt and newly offered option must bind execution.
const current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),activity=require('../data/current-activity');
const runtime=require('./spell-runtime-context'),equal=require('node:util').isDeepStrictEqual;
const IDS=new Set(['BG36_345','BG36_345_G']),integer=n=>Number.isSafeInteger(n)&&n>=0,
 text='<b>发动（{2}）：</b>使另一个随从获得+{0}/+{1}。';
function inspect(ctx,e,cardFor,{forecastDeployment=false}={}){const c=e&&cardFor(e.cardId),t=e?.tags||{},gold=e?.cardId==='BG36_345_G',n=gold?6:3,
  a=e&&slots.read(e,1).value,h=e&&slots.read(e,2).value,baseCost=e&&slots.read(e,3).value,
  cost=Object.hasOwn(t,'INTERACTABLE_OBJECT_COST')?current.currentTag(e,'INTERACTABLE_OBJECT_COST')?t.INTERACTABLE_OBJECT_COST:null:baseCost;
 if(!IDS.has(e?.cardId)||c?.id!==e.cardId||c.dbfId!==(gold?132916:132915)||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==text
  ||[n,n,1,null,null,null].some((v,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==v
   ||c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]!=null&&c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]!==v)
  ||!current.visible(e)||t.CONTROLLER!==ctx.playerId||!(forecastDeployment?['PLAY','HAND']:['PLAY']).includes(t.ZONE)||t.CARDTYPE!=='MINION'
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||(!forecastDeployment&&(!current.currentTag(e,'EXHAUSTED')||t.EXHAUSTED!==0
    ||!current.currentTag(e,'INTERACTABLE_OBJECT')||t.INTERACTABLE_OBJECT!==1))
  ||t.EXHAUSTED===1||![a,h,baseCost,cost].every(integer)||!(a+h)
  ||[4,5,6].some(i=>t['TAG_SCRIPT_DATA_NUM_'+i]!=null)
  ||t.CARDTEXT!=null&&(!current.currentTag(e,'CARDTEXT')||![text,...[cost,baseCost].map(value=>
    text.replace('{0}',a).replace('{1}',h).replace('{2}',value))].includes(t.CARDTEXT)))return null;
 return {cost,attack:a,health:h};
}
function expected(ctx,action,cardFor,options){const source=ctx.board.find(e=>e.id===action.entityId&&e.cardId===action.cardId),r=inspect(ctx,source,cardFor,options),
 target=ctx.board.find(e=>e.id===action.target),context=runtime.stamp(ctx);
 if(!r||!context||!target||target.id===source.id||!current.visible(target)||target.tags.CONTROLLER!==ctx.playerId||target.tags.ZONE!=='PLAY'
  ||target.tags.CARDTYPE!=='MINION'||activity.read(target,'DORMANT').value!==false||![target.tags.ATK,target.tags.HEALTH].every(integer))return null;
 return {schemaVersion:1,context,sourceEntityId:source.id,sourceCardId:source.cardId,owner:ctx.playerId,...r,
  targetEntityId:target.id,targetCardId:target.cardId,targetBefore:{attack:target.tags.ATK,health:target.tags.HEALTH}};
}
function buildCandidatesForSource({brain,ctx,source,targetIds=null,durationMs=1800,forecastDeployment=false}){const out=[],r=inspect(ctx,source,cid=>brain.card(cid),{forecastDeployment});
  if(!r)return out;
  const targets=ctx.board.filter(e=>(targetIds==null||targetIds.includes(e.id))&&e.id!==source.id&&current.visible(e)&&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
   &&activity.read(e,'DORMANT').value===false&&[e.tags.ATK,e.tags.HEALTH].every(integer)).map(e=>e.id),
   action={kind:'activate',entityId:source.id,cardId:source.cardId,targets,forecastOnly:true};
  for(const step of require('./activation-model').stepsFor({action,entity:source,ctx,brain,discardTargets:()=>[]})){
   const expected={sourceEntityId:source.id,sourceCardId:source.cardId,
    recipients:[{entityId:step.target,cardId:ctx.board.find(e=>e.id===step.target).cardId,attack:r.attack,health:r.health}]},
    bind=node=>{const e=node.board.find(e=>e.id===source.id&&e.cardId===source.cardId),now=inspect(node,e,cid=>brain.card(cid),{forecastDeployment});
     return now&&node.board.some(e=>e.id===step.target&&e.cardId===expected.recipients[0].cardId)?{...action,target:step.target,
      activation:{kind:'buff-friendly-minion',...now},activationGrowthExpected:{...expected,recipients:[{...expected.recipients[0],attack:now.attack,health:now.health}]},
      growthRouteIds:['observed-activate-stat-growth'],reason:'比较当前金币可兑现的发动成长，回执和新选项后重新决策'}:null;};
   const typed=node=>{const a=bind(node),e=a&&module.exports.expected(node,a,cid=>brain.card(cid),{forecastDeployment});return e?{...a,fundedActivationExpected:e}:null;};
   out.push({...step,action:typed(ctx),cost:r.cost,utility:0,durationMs,terminal:false,actionForState:typed,
    validate:node=>{const a=bind(node);return !!a&&node.gold>=a.activation.cost&&!node.flags?.activated?.[source.id];},
    apply:(draft,node)=>{const a=bind(node);if(!a||a.activation.cost!==r.cost||a.activation.attack!==r.attack||a.activation.health!==r.health)return false;
     const result=step.apply(draft,node);if(result===false||result?.status&&result.status!=='modeled')return result;
     draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:String(source.id),targetId:String(step.target),effectId:'observed-activate-stat-growth',
      phase:'recruit',lifetime:'permanent',cost:r.cost,benefit:r.attack+r.health,uncertainty:'deterministic'}];return true;}});
  }
 return out;
}
function buildCandidates({brain,ctx,legal,durationMs=1800}){const out=[];
 for(const source of ctx.board){const r=inspect(ctx,source,cid=>brain.card(cid));
  if(!r||!r.cost||!Number.isFinite(ctx.gold)||ctx.gold>=r.cost||legal.some(a=>a.kind==='activate'&&a.entityId===source.id))continue;
  out.push(...buildCandidatesForSource({brain,ctx,source,durationMs}));
 }return out;
}
function cashoutProof(args){
 if(args.action.demonBaitExpected)return _reqDemonBaitGrowth().cashoutProof(args);
 const {node,draft,action,cost,baseline,evaluation,cards,known}=args;
 if(!known||action.kind!=='activate'||!action.activationGrowthExpected||!node.steps.some(a=>a.kind==='sell'))return null;
 const source=node.board.find(e=>e.id===action.entityId&&e.cardId===action.cardId),r=inspect(node,source,cid=>cards?.getCard?.(cid,false)),
  target=node.board.find(e=>e.id===action.target),after=draft.board.find(e=>e.id===action.target),beforeTempo=baseline?.components?.tempo??baseline?.tempo,afterTempo=evaluation?.components?.tempo??evaluation?.tempo;
 if(!r||!cost||r.cost!==cost||node.gold<cost||draft.gold!==node.gold-cost||!target||!after||target.id===source.id||target.cardId!==after.cardId
  ||target.tags.CONTROLLER!==node.playerId||after.tags.CONTROLLER!==node.playerId||target.tags.ZONE!=='PLAY'||after.tags.ZONE!=='PLAY'
  ||after.tags.ATK<target.tags.ATK+r.attack||after.tags.HEALTH<target.tags.HEALTH+r.health
  ||![beforeTempo,afterTempo].every(Number.isFinite)||afterTempo<=beforeTempo+.00001)return null;
 return {kind:'current-paid-growth-cashout',sourceEntityId:source.id,sourceCardId:source.cardId,targetEntityId:target.id,cost,
  stepIndex:node.steps.length,targetCardId:target.cardId,targetBefore:{attack:target.tags.ATK,health:target.tags.HEALTH},goldAfter:draft.gold,
  soldEntityIds:node.steps.filter(a=>a.kind==='sell').map(a=>a.entityId),beforeTempo,afterTempo,attack:r.attack,health:r.health,
  scope:'known paid current primary stats restore terminal heuristic tempo; no win probability or future input authority'};
}
function coversSale(plan,entityId){return _reqDemonBaitGrowth().coversSale(plan,entityId)||plan.completion?.closed===true&&(plan.growthCashoutClosures||[]).some(p=>p.kind==='current-paid-growth-cashout'
 &&p.soldEntityIds.includes(entityId)&&p.afterTempo>p.beforeTempo&&p.cost>0);}
function validClosure(p,steps,rows,index){if(p?.kind==='current-bait-growth-cashout')return _reqDemonBaitGrowth().validClosure(p,steps,rows,index);
 const a=steps[index],e=a?.fundedActivationExpected,r=rows[index];
 return p?.kind==='current-paid-growth-cashout'&&p.stepIndex===index&&a?.kind==='activate'&&e?.schemaVersion===1&&IDS.has(a.cardId)
  &&a.entityId===p.sourceEntityId&&a.cardId===p.sourceCardId&&a.target===p.targetEntityId&&e.sourceEntityId===a.entityId&&e.sourceCardId===a.cardId
  &&e.targetEntityId===a.target&&e.targetCardId===p.targetCardId&&equal(e.targetBefore,p.targetBefore)&&e.cost===p.cost&&e.attack===p.attack&&e.health===p.health
  &&p.cost>0&&r?.cost===p.cost&&r.gainGold===0&&r.gold===p.goldAfter&&r.known===true&&Number.isFinite(p.beforeTempo)&&Number.isFinite(p.afterTempo)&&p.afterTempo>p.beforeTempo
  &&Array.isArray(p.soldEntityIds)&&p.soldEntityIds.length>0&&p.soldEntityIds.every(id=>steps.slice(0,index).some(s=>s.kind==='sell'&&s.entityId===id));
}
function fromState(state,cardFor){return runtime.fromState(state,cardFor);}
function validateAction(state,action,cardFor){const ctx=fromState(state,cardFor),e=ctx&&expected(ctx,action,cardFor);
 return !!e&&ctx.gold>=e.cost&&equal(e,action.fundedActivationExpected);}
function capture(state,action,cardFor){const ctx=fromState(state,cardFor);return {expected:ctx&&expected(ctx,action,cardFor)};}
function verify(action,before,after){const e=action.fundedActivationExpected,a=before.targetEntity,b=after.targetEntity;
 return e?.schemaVersion===1&&equal(before.fundedActivationProof?.expected,e)&&runtime.receiptMatches(e.context,before,after,{required:true})
  &&after.gold===before.gold-e.cost&&before.gold>=e.cost&&[before.entity,after.entity].every(s=>s?.id===e.sourceEntityId&&s.cardId===e.sourceCardId&&s.controller===e.owner&&s.zone==='PLAY')
  &&[a,b].every(t=>t?.id===e.targetEntityId&&t.cardId===e.targetCardId&&t.controller===e.owner&&t.zone==='PLAY')
  &&a.attack===e.targetBefore.attack&&a.health===e.targetBefore.health&&b.attack>=a.attack+e.attack&&b.health>=a.health+e.health;
}
function resolveForecast(action,state,live){if(action.demonBaitExpected)return _reqDemonBaitGrowth().resolveForecast(action,state,live);
 const board=[...(state.entities?.values()||[])].filter(e=>e.tags?.CONTROLLER===state.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'),
 ctx={...state,board},e=expected(ctx,action,state.cardFor);
 return e&&state.gold>=e.cost&&equal(e,action.fundedActivationExpected)?{...live,...action,optionIndex:live.optionIndex,forecastOnly:false,basedOnRevision:state.stateRevision??state.optionsSeq??live.basedOnRevision}:null;
}
function settledCommitment(c,next,snapshot){if(c.steps.at(-1)?.demonBaitExpected)return _reqDemonBaitGrowth().settledCommitment(c,next,snapshot);
 if(!c.steps.at(-1)?.fundedActivationExpected||!next.confirmedSteps?.length
 ||next.confirmedSteps.some(r=>r.result!=='ok'||r.effectStatus!=='confirmed'||r.receiptLevel!=='sendOption'))return null;
 const p=(c.growthCashoutClosures||[]).find(p=>validClosure(p,c.steps,c.cashoutProofRows||[],c.steps.length-1)),a=c.steps.at(-1),e=a.fundedActivationExpected,rows=snapshot.board||[],
 target=snapshot.entities?.get(e.targetEntityId),source=snapshot.entities?.get(e.sourceEntityId),
 t=target?.tags||{},s=source?.tags||{};
 if(!p||!equal(runtime.stamp(snapshot),e.context)||!source||!target||source.cardId!==e.sourceCardId||target.cardId!==e.targetCardId
  ||s.CONTROLLER!==e.owner||t.CONTROLLER!==e.owner||s.ZONE!=='PLAY'||t.ZONE!=='PLAY'
  ||!rows.some(x=>(x.id??x.entityId)===source.id)||!rows.some(x=>(x.id??x.entityId)===target.id)
  ||rows.length!==c.minBoardSize-1||snapshot.gold!==p.goldAfter||![t.ATK,t.HEALTH].every(integer)
  ||t.ATK<e.targetBefore.attack+e.attack||t.HEALTH<e.targetBefore.health+e.health)return null;
 return {kind:'observed-paid-growth-cashout',gameId:c.gameId,turn:c.turn,sourceEntityId:e.sourceEntityId,targetEntityId:e.targetEntityId,
  boardSize:rows.length,gold:snapshot.gold,attack:t.ATK,health:t.HEALTH,receiptIds:next.confirmedSteps.map(r=>r.actionAttemptId)};
}
function settledPrefix(c,next,snapshot){
 const n=next.nextIndex;
 if(!snapshot||n>=c.steps.length||next.confirmedSteps?.length!==n
  ||next.remainingObligations?.some(o=>o!=='observe-paid-growth')
  ||c.observedRefillPolicy?.minimumBoardSize>(snapshot.boardSize??snapshot.board?.length))return null;
 const steps=c.steps.slice(0,n),rows=(c.cashoutProofRows||[]).slice(0,n);
 if(!steps.at(-1)?.fundedActivationExpected)return null;
 const proof=(c.growthCashoutClosures||[]).find(p=>p.stepIndex===n-1&&validClosure(p,steps,rows,n-1)),
  sales=steps.filter(a=>a.kind==='sell');
 if(!proof||!sales.length||sales.some(a=>!proof.soldEntityIds.includes(a.entityId)))return null;
 // Reuse the admitted cashout's original steps and proof as an independent
 // prefix; the real receipts and current growth still settle it below.
 const prefix={...c,steps,cashoutProofRows:rows,growthCashoutClosures:[proof]},
  plan={steps,completion:{closed:true},foundationProof:{steps:rows},growthCashoutClosures:[proof]};
 if(sales.some(a=>!coversSale(plan,a.entityId)))return null;
 return settledCommitment(prefix,next,snapshot);
}
module.exports={IDS,inspect,expected,buildCandidatesForSource,buildCandidates,cashoutProof,coversSale,validClosure,validateAction,capture,verify,resolveForecast,settledCommitment,settledPrefix};
