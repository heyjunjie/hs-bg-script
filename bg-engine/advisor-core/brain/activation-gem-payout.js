'use strict';
const _reqDataBloodGemFamily = () => require('../data/blood-gem-family');
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
// A payout forecast may price its known primary prefix. Generated IDs and
// overflow callbacks are observed after the activation, never fabricated as
// a hand which the next planned input can spend.
const slots=require('../data/current-script-slots'),current=require('../data/current-visible-state');
const activity=require('../data/current-activity'),runtime=require('./spell-runtime-context');
const {isDeepStrictEqual:equal}=require('node:util');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const overflowText='<b>发动（{0}）：</b>获取{1}张<b>鲜血宝石</b>。对你最左边的随从施放手牌中放不下的宝石。';
const tavernGemText='<b>发动（{1}）：</b>获取{0}张视为酒馆法术的<b>鲜血宝石</b>。';
const sources={
 BG36_370:{dbfId:134423,costSlot:1,amountSlot:2,cost:2,amount:6,text:overflowText},
 BG36_370_G:{dbfId:134424,costSlot:1,amountSlot:2,cost:2,amount:12,text:overflowText},
 BG34_PreMadeChamp_076:{dbfId:126583,costSlot:2,amountSlot:1,cost:0,amount:5,text:tavernGemText,clientBuild:260747},
 BG34_PreMadeChamp_076_G:{dbfId:127389,costSlot:2,amountSlot:1,cost:0,amount:10,text:tavernGemText,clientBuild:260747},
};
const IDS=new Set(Object.keys(sources));
const ruleText=(spec,cost,amount)=>spec.text.replace('{'+(spec.costSlot-1)+'}',String(cost??spec.cost))
 .replace('{'+(spec.amountSlot-1)+'}',String(amount));
const definitionBound=(spec,card,cid)=>!!spec&&card?.id===cid&&card.dbfId===spec.dbfId
 &&card.type==='Minion'&&card.set==='Battlegrounds'&&card.text===spec.text
 &&[ ['cost','costSlot'],['amount','amountSlot'] ].every(([value,slot])=>
  (card.scriptNums?.[spec[slot]-1]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+spec[slot]])===spec[value]);
const id=e=>e.id??e.entityId;
let _gss,_gsg,_gst,_bv,_db,_ma,_ov;
const gssMod=()=>_gss??(_gss=require('./guide-spell-source'));
const gsgMod=()=>_gsg??(_gsg=require('./guide-spell-growth'));
const gstMod=()=>_gst??(_gst=require('./guide-strategy'));
const bvMod=()=>_bv??(_bv=require('./board-value'));
const dbMod=()=>_db??(_db=require('./decision-budget'));
const maMod=()=>_ma??(_ma=require('./minion-acquisition-native'));
const ovMod=()=>_ov??(_ov=require('../data/observed-values'));
function costFor(e){
 if(Object.hasOwn(e?.tags||{},'INTERACTABLE_OBJECT_COST'))return current.currentTag(e,'INTERACTABLE_OBJECT_COST')&&integer(e.tags.INTERACTABLE_OBJECT_COST)?e.tags.INTERACTABLE_OBJECT_COST:null;
 const v=slots.read(e,sources[e?.cardId]?.costSlot??1).value;return integer(v)?v:null;
}
function handRow(e){return {id:id(e),cardId:e.cardId,cardType:e.tags?.CARDTYPE,controller:e.tags?.CONTROLLER,zone:e.tags?.ZONE};}
function overflowRepeats(board,owner,cardFor){
 const api=gssMod(),sources=board.filter(e=>['BG35_883','BG35_883_G'].includes(e.cardId))
  .map(e=>api.inspectGuideSpellSource(e,cardFor,owner)).filter(Boolean);
 return {count:api.primaryCastCount(sources,{targeted:true}),sources};
}
function overflowCallbacks(board,targetId,overflow,repeats,cardFor){
 const roogugs=board.filter(e=>['BG28_583','BG28_583_G'].includes(e.cardId)
  &&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false);
 if(!roogugs.length||roogugs.some(e=>!gstMod().ruleMatches(e,{cardFor})))return null;
 // Recorded source scripts invoke one board-wide gem callback per overflowing
 // card, in addition to the recipient callbacks of its actual repeated casts.
 // This hook belongs to these two payout sources, never to ordinary hand gems.
 return {rule:'payout-overflow-source-hook-plus-recipient-hooks/v1',sources:roogugs.map(e=>({
  entityId:id(e),cardId:e.cardId,generatedHooks:overflow,recipientHooks:id(e)===targetId?overflow*repeats:0,
  callbacks:overflow+(id(e)===targetId?overflow*repeats:0)}))};
}
function sampleRoogugApplications(node,base,applications,strength,cardFor,sample,{precheckedBoard=false,targetIndices=null,precheckedRecipients=false}={}){
 if(!Number.isInteger(sample)||sample<0||sample>=8)return null;
 // Do not silently omit another gem callback family from a complete sample.
 if(!precheckedBoard&&base.board.some(e=>!['BG28_583','BG28_583_G','BG30_121','BG30_121_G','BG32_432','BG32_432_G'].includes(e.cardId)
  &&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false
  &&/每当.*鲜血宝石|在.*鲜血宝石.*后/.test(String(cardFor(e.cardId)?.text??'').replace(/<[^>]*>/g,''))))return null;
 let seed=1337+sample*104729;
 if(precheckedBoard&&targetIndices){
  const ruleMatches=precheckedRecipients?null:gstMod().ruleMatches,tLen=targetIndices.length,gains=new Int32Array(tLen);
  for(const source of applications){
   if(!precheckedRecipients){
    const recipient=base.board.find(e=>id(e)===source.entityId&&e.cardId===source.cardId);
    if(!recipient||!['BG28_583','BG28_583_G'].includes(recipient.cardId)||!ruleMatches(recipient,{cardFor}))return null;
   }
   if(!tLen)continue;
   const qty=source.cardId.endsWith('_G')?2:1;
   for(let i=0;i<source.callbacks;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const pick=seed%tLen;
    if(gains[pick]===0){
     const te=base.board[targetIndices[pick]];
     if(!te||!integer(te.tags.ATK)||!integer(te.tags.HEALTH))return null;
    }
    gains[pick]+=qty;
   }
  }
  const board=base.board.slice();
  for(let p=0;p<tLen;p++)if(gains[p]>0){
   const idx=targetIndices[p],e=board[idx],g=gains[p];
   board[idx]={...e,tags:{...e.tags,ATK:e.tags.ATK+g*strength.attack,HEALTH:e.tags.HEALTH+g*strength.health}};
  }
  return {state:{...base,board},scope:'sampled-not-observed',sample,
   samplingRule:'fixed-simulator-roogug-targets/v1'};
 }
 const board=base.board.map(e=>({...e,tags:{...e.tags}}));
 const applyGem=(recipient,quantity)=>{
  const e=board.find(e=>id(e)===id(recipient));
  if(!e||![e.tags.ATK,e.tags.HEALTH].every(integer))return 'gem-overflow-recipient-stats-unobserved';
  e.tags.ATK+=quantity*strength.attack;e.tags.HEALTH+=quantity*strength.health;return null;
 };
 if(precheckedBoard){
  const ruleMatches=gstMod().ruleMatches,targets=board.filter(e=>!['BG28_583','BG28_583_G'].includes(e.cardId)&&e.tags.CONTROLLER===node.playerId);
  for(const source of applications){
   const recipient=board.find(e=>id(e)===source.entityId&&e.cardId===source.cardId);
   if(!recipient||!['BG28_583','BG28_583_G'].includes(recipient.cardId)||!ruleMatches(recipient,{cardFor}))return null;
   if(!targets.length)continue;
   const qty=recipient.cardId.endsWith('_G')?2:1;
   for(let i=0;i<source.callbacks;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    if(applyGem(targets[seed%targets.length],qty))return null;
   }
  }
 }else{
  const roogug=gsgMod().roogugCallback;
  for(const source of applications){
   const recipient=board.find(e=>id(e)===source.entityId&&e.cardId===source.cardId);if(!recipient)return null;
   for(let i=0;i<source.callbacks;i++)if(roogug(recipient,{board,owner:node.playerId,cardFor,
    picker:size=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%size;},applyGem}))return null;
  }
 }
 return {state:{...base,board},scope:'sampled-not-observed',sample,
  samplingRule:'fixed-simulator-roogug-targets/v1'};
}
function sampleOverflow(node,base,expected,cardFor,sample){
 if(!expected.overflowCallbacks)return null;
 const result=sampleRoogugApplications(node,base,expected.overflowCallbacks.sources,expected.bloodGemStats,cardFor,sample);
 return result?{...result,samplingRule:'fixed-simulator-roogug-targets; recorded-payout-source-hooks/v1'}:null;
}
function inspect(ctx,source,cardFor){
 const fail=reason=>({status:'observation-boundary',reason}),cid=source?.cardId,c=cardFor(cid),spec=sources[cid],owner=ctx.playerId;
 if(!definitionBound(spec,c,cid)||spec.clientBuild&&(ctx.mode!=='solo'
  ||(ctx.clientBuild??ctx.game?.clientBuild)!==spec.clientBuild))return fail('gem-payout-definition-unbound');
 const amount=slots.read(source,spec.amountSlot).value,printedCost=slots.read(source,spec.costSlot).value,
  cost=costFor(source),stamp=runtime.stamp(ctx),t=source.tags||{};
 if(!stamp||!integer(owner)||owner===0||!integer(id(source))||id(source)===0||t.CONTROLLER!==owner||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false||t.EXHAUSTED===1
  ||!['CONTROLLER','ZONE','CARDTYPE','CARDTEXT'].every(k=>!Object.hasOwn(t,k)||current.currentTag(source,k))
  ||!integer(amount)||amount===0||!integer(printedCost)&&!spec.clientBuild||!integer(cost)
  ||!slots.unused(source,3)
  ||t.CARDTEXT!=null&&t.CARDTEXT!==spec.text&&t.CARDTEXT!==ruleText(spec,printedCost,amount))
  return fail('gem-payout-current-source-unbound');
 const hand=ctx.hand||[],max=ctx.handMax;
 if(!integer(max)||max===0||hand.length>max||!Number.isFinite(ctx.gold)||ctx.gold<cost
  ||hand.some(e=>!integer(id(e))||id(e)===0||!e.cardId||e.tags?.CONTROLLER!==owner||e.tags?.ZONE!=='HAND')
  ||new Set(hand.map(id)).size!==hand.length)return fail('gem-payout-current-capacity-unbound');
 const arrivals=Math.min(amount,max-hand.length),overflow=amount-arrivals;
 const payment=_reqResourcePaymentJoin().planPrimary(ctx,cost,{kind:'gem',entityId:id(source),cardId:cid,count:arrivals},cardFor);
 if(payment.status!=='bound')return fail('gem-payout-payment-capacity-order-unobserved');
 let overflowTarget=null,repeatInputs=null,bloodGemStats=ctx.bloodGemStats&&[ctx.bloodGemStats.attack,ctx.bloodGemStats.health].every(integer)
  ?{attack:ctx.bloodGemStats.attack,health:ctx.bloodGemStats.health}:null,boardOrder=null;
 if(!spec.clientBuild&&(overflow||payment.join.variablePrimaryCount)){
  const strength=ctx.bloodGemStats,board=(ctx.board||[]).slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
  if(!strength||![strength.attack,strength.health].every(integer)||!board.length
   ||board.some(e=>e.tags?.CONTROLLER!==owner||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'||!integer(e.tags.ZONE_POSITION)||e.tags.ZONE_POSITION===0)
   ||new Set(board.map(e=>e.tags.ZONE_POSITION)).size!==board.length)return fail('gem-payout-overflow-strength-or-order-unobserved');
  repeatInputs=overflowRepeats(board,owner,cardFor);
  const left=board[0],attack=overflow*repeatInputs.count*strength.attack,health=overflow*repeatInputs.count*strength.health;
  if(![left.tags.ATK,left.tags.HEALTH,attack,health,left.tags.ATK+attack,left.tags.HEALTH+health].every(integer))return fail('gem-payout-overflow-stats-unobserved');
  overflowTarget={entityId:id(left),cardId:left.cardId,controller:owner,attack,health,beforeAttack:left.tags.ATK,beforeHealth:left.tags.HEALTH};
  bloodGemStats={attack:strength.attack,health:strength.health};
  boardOrder=board.map(e=>({entityId:id(e),cardId:e.cardId,position:e.tags.ZONE_POSITION}));
 }
 return {status:'known',expected:{schemaVersion:1,sourceEntityId:id(source),sourceCardId:cid,dbfId:c.dbfId,owner,context:stamp,
  cost,count:amount,parameters:{['TAG_SCRIPT_DATA_NUM_'+spec.costSlot]:printedCost,
   ['TAG_SCRIPT_DATA_NUM_'+spec.amountSlot]:amount},handMax:max,
  ...(spec.clientBuild?{clientBuild:spec.clientBuild,generatedCardId:'BG20_GEM',burned:overflow}:{}),
  ...(payment.join.variablePrimaryCount?{paymentCapacityDependent:true}:{}),
  handBefore:hand.map(handRow).sort((a,b)=>a.id-b.id),arrivals,...(!spec.clientBuild?{overflow}:{}),overflowTarget,bloodGemStats,boardOrder,
  ...(repeatInputs?{overflowRepeats:repeatInputs,overflowCallbacks:overflowCallbacks(ctx.board,overflowTarget.entityId,overflow,repeatInputs.count,cardFor)}:{}),
  scope:spec.clientBuild?'sourced Blood Gem hand production; future Tavern spell use unobserved'
   :'known-payout-primary-prefix; overflow callbacks and new options require independent observation'}};
}
function bindCandidate(candidate,ctx,brain){
 const lookup=x=>brain.card(x),sourceFor=node=>(node.board||[]).find(e=>id(e)===candidate.action.entityId&&e.cardId===candidate.action.cardId);
 const expectedFor=node=>{const r=inspect(node,sourceFor(node),lookup);return r.status==='known'?r.expected:null;};
 const expected=expectedFor(ctx);if(!expected)return null;
 const actionFor=node=>{const e=expectedFor(node);return e?{...candidate.action,activation:{kind:'generate-blood-gems',cost:e.cost,amount:e.count},bloodGemPayoutExpected:e}:null;};
 const bound={...candidate,cost:expected.cost,utility:0,action:actionFor(ctx),terminal:true,modelBoundary:'gem-payout-and-overflow-callbacks-require-observation',
  actionForState:actionFor,validate:node=>!node.flags?.activated?.[candidate.action.entityId]&&!!expectedFor(node),
  apply:(draft,node)=>{
   const e=expectedFor(node);if(!e||node.flags?.activated?.[candidate.action.entityId])return false;
   draft.flags={...draft.flags,activated:{...(draft.flags?.activated||{}),[e.sourceEntityId]:true},gemPayoutObservationRequired:{sourceEntityId:e.sourceEntityId,count:e.count,arrivals:e.arrivals,overflow:e.overflow,expected:e}};
   return true;
  }};
 return bound;
}
function projectOverflow(draft,expected,{cards,random=null,skip=false}={}){
 if(!expected?.overflow)return true;
 const prefix=reason=>{
  const t=expected.overflowTarget;
  if(t)draft.board=draft.board.map(e=>id(e)===t.entityId?{...e,tags:{...e.tags,ATK:e.tags.ATK+t.attack,HEALTH:e.tags.HEALTH+t.health}}:e);
  return {status:'observation-boundary',reason};
 };
 if(skip)return prefix('gem-payout-native-overflow-outcomes-unobserved');
 if(!expected.overflowCallbacks&&draft.board.some(e=>['BG28_583','BG28_583_G'].includes(e.cardId)
  &&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false))
  return prefix('gem-payout-native-source-hooks-unobserved');
 const sdk=require('./sdk-end-turn'),work=require('./state-semantics').makeSearchState(draft),events=[],
  cardFor=cid=>cards.getCard(cid,false),
  play=(sourceId,targetId,count)=>{
   const source=work.board.find(e=>id(e)===sourceId),result=sdk.project(work,source,{cards,projectedOrder:true,random,
    primaryGeneratedGems:{targetId,count,gemStats:{...work.bloodGemStats}}});
   if(result.status==='modeled')events.push(...result.events);
   return result;
  };
 try{
  for(let gem=0;gem<expected.overflow;gem++){
   const root=play(expected.sourceEntityId,expected.overflowTarget.entityId,expected.overflowRepeats.count);
   if(root.status==='random-branch')return root;
   if(root.status!=='modeled')return prefix(root.reason??'gem-payout-native-overflow-unobserved');
   for(const hook of expected.overflowCallbacks?.sources||[]){
    const source=work.board.find(e=>id(e)===hook.entityId&&e.cardId===hook.cardId);
    let request=null;
    const reason=require('./guide-spell-growth').roogugCallback(source,{board:work.board,owner:work.playerId,cardFor,
     picker:size=>sdk.pickProjected(Array.from({length:size},(_,i)=>i),random,{probabilityKnown:false}),
     applyGem:(target,count)=>{request={targetId:id(target),count};return null;}});
    if(reason)return prefix(reason);
    if(!request)continue;
    const result=play(hook.entityId,request.targetId,request.count);
    if(result.status==='random-branch')return result;
    if(result.status!=='modeled')return prefix(result.reason??'gem-payout-native-source-hook-unobserved');
   }
  }
 }catch(error){
  if(!error.sdkBoundary)throw error;
  return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}:prefix(error.message);
 }
 Object.assign(draft,work);
 draft.transitionEvents=[...(draft.transitionEvents||[]),...events.map((event,i)=>({...event,
  sourceId:String(event.sourceEntityId??expected.sourceEntityId),targetId:String(event.targetId),effectId:'gem-payout-native-overflow:'+i,
  phase:'recruit',lifetime:event.lifetime??'permanent'}))];
 return true;
}
function buildCandidates({action,ctx,brain,durationMs}){
 const source=ctx.board?.find(e=>id(e)===action.entityId),r=inspect(ctx,source,cid=>brain.card(cid));
 if(r.status!=='known')return [];
 const candidate=bindCandidate({action:{...action,cardId:source.cardId,target:null},cost:r.expected.cost,durationMs},ctx,brain);
 return candidate?[candidate]:[];
}
function setupMoves({ctx,legal,candidates,durationMs}){
 const payouts=candidates.filter(c=>c.action.bloodGemPayoutExpected?.overflow>0
  &&ctx.board.some(e=>id(e)===c.action.entityId)),entityIds=[...new Set(payouts.map(c=>c.action.entityId))];
 if(!entityIds.length)return [];
 return (ctx.board||[]).slice(1).flatMap(e=>{
  const action=legal.find(a=>a.kind==='move'&&a.entityId===id(e));
  if(!action||candidates.some(c=>c.action.kind==='move'&&c.action.entityId===id(e)&&c.action.position===0))return [];
  return [{...require('./board-order').moveCandidate({action:{...action,cardId:e.cardId},durationMs,
   reason:'比较先调最左宝石接收者、再发动溢出的整条成长链',
   validate:node=>payouts.some(c=>c.validate?.(node)!==false&&c.actionForState?.(node)?.bloodGemPayoutExpected?.overflow>0)}),
   growthFollowUp:{kind:'activate',model:'gem-overflow',entityIds}}];
 });
}
function fromState(state,cardFor){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 const me=state.humanPlayer?.();ctx.handMax=state.entities.get(me?.entityId)?.tags.MAXHANDSIZE??state.snapshot?.()?.capacityRules?.handMax??null;
 return ctx;
}
function validateAction(state,action,cardFor){
 if(action.kind!=='activate'||!IDS.has(action.cardId)||!action.bloodGemPayoutExpected)return false;
 const ctx=fromState(state,cardFor);if(!ctx)return false;
 const r=inspect(ctx,ctx.board.find(e=>id(e)===action.entityId),cardFor);
 return r.status==='known'&&equal(r.expected,action.bloodGemPayoutExpected)
  &&action.activation?.kind==='generate-blood-gems'&&action.activation.cost===r.expected.cost&&action.activation.amount===r.expected.count;
}
function capture(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),me=state.humanPlayer?.(),rows=[...state.entities.values()],
  spec=sources[action.cardId],versionBound=!spec?.clientBuild||require('../data/activated-effects').season15ActivationGame(state),
  board=rows.filter(e=>e.tags.CONTROLLER===me?.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').map(e=>state.currentEntity?.(e)??e);
 return {cost:costFor(source),activity:source?activity.capture(source):null,
  definitionBound:typeof cardFor==='function'&&versionBound&&definitionBound(spec,cardFor(action.cardId),action.cardId),
  ...(spec?.clientBuild&&action.bloodGemPayoutExpected?.arrivals===0
   ?{paidUse:require('./activation-spell-payout').capturePaidUse(state,action)}:{}),
  watermark:state.parser?.lineNumber??null,existingIds:rows.map(id),
  hand:rows.filter(e=>e.tags.CONTROLLER===me?.playerId&&e.tags.ZONE==='HAND').map(e=>structuredClone(e)),
  handMax:state.entities.get(me?.entityId)?.tags.MAXHANDSIZE??state.snapshot?.()?.capacityRules?.handMax??null,
  bloodGemStats:require('./gem-transfer-model').observedBloodGemStats(state,{getCard:cardFor}),
  overflowRepeats:typeof cardFor==='function'?overflowRepeats(board,me?.playerId,cardFor):null,
  boardOrder:board
   .sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION).map(e=>({entityId:id(e),cardId:e.cardId,position:e.tags.ZONE_POSITION})),
  ...(action.bloodGemPayoutExpected?.overflowCallbacks?{boardStats:board
   .map(e=>({entityId:id(e),cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH})).sort((a,b)=>a.entityId-b.entityId)}:{})};
}
function overflowReceipt(expected,before,after){
 const a=before?.gemPayoutProof?.boardStats,b=after?.gemPayoutProof?.boardStats,
  gems=expected.overflowCallbacks.sources.reduce((n,s)=>n+s.callbacks*(s.cardId.endsWith('_G')?2:1),0),
  predicted={attack:gems*expected.bloodGemStats.attack,health:gems*expected.bloodGemStats.health},
  none={status:'unobserved',expected:predicted,scope:'aggregate callback gain consistency; not independent causal or random-allocation proof'};
 if(!a||!b||!equal(a.map(e=>[e.entityId,e.cardId]),b.map(e=>[e.entityId,e.cardId]))
  ||[...a,...b].some(e=>!integer(e.attack)||!integer(e.health)))return none;
 const observed={attack:b.reduce((n,e,i)=>n+e.attack-a[i].attack,0)-expected.overflowTarget.attack,
  health:b.reduce((n,e,i)=>n+e.health-a[i].health,0)-expected.overflowTarget.health};
 return {...none,status:equal(predicted,observed)?'matched':'mismatched',observed};
}
function verify(action,before,after){
 const receiptAction=action;
 action=_reqResourcePaymentJoin().resolve(action,before,after);if(!action)return false;
 const joined=_reqResourcePaymentJoin().views(action,before,after,'primary');if(!joined)return false;
 ({before,after}=joined);
 const e=action.bloodGemPayoutExpected,a=before?.entity,b=after?.entity,p=before?.gemPayoutProof,q=after?.gemPayoutProof,
  spec=sources[action.cardId];
 if(action.kind!=='activate'||!IDS.has(action.cardId)||e?.schemaVersion!==1||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.dbfId!==spec.dbfId||e.clientBuild!==spec.clientBuild||!integer(e.count)||!e.count||!integer(e.cost)
  ||!integer(e.arrivals)||!integer(e.overflow??e.burned)||e.arrivals+(e.overflow??e.burned)!==e.count
  ||!e.paymentCapacityDependent&&e.arrivals!==Math.min(e.count,e.handMax-e.handBefore.length)
  ||action.activation?.kind!=='generate-blood-gems'||action.activation.amount!==e.count||action.activation.cost!==e.cost
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||p?.handMax!==e.handMax||p.cost!==e.cost
  ||!p.definitionBound||!q?.definitionBound||!integer(p.watermark)||!integer(q.watermark)||q.watermark<p.watermark
  ||!a||!b||[a,b].some(x=>x.id!==e.sourceEntityId||x.cardId!==e.sourceCardId||x.controller!==e.owner||x.zone!=='PLAY'||x.cardType!=='MINION')
  ||activity.captured({...a,ballerActivity:p.activity})?.silenced!==false||activity.captured({...a,ballerActivity:p.activity})?.dormant!==false
  ||[a,b].some(x=>x.cardText!=null&&x.cardText!==spec.text&&x.cardText!==ruleText(spec,e.parameters['TAG_SCRIPT_DATA_NUM_'+spec.costSlot],e.count))
  ||[1,2].some(n=>slots.captured(a,n)!==e.parameters['TAG_SCRIPT_DATA_NUM_'+n])
  ||!Number.isFinite(before.gold)||!Number.isFinite(after.gold)||after.gold!==before.gold-e.cost)return false;
 if(spec.clientBuild&&e.arrivals===0&&!require('./activation-spell-payout').verifyPaidUse(e,p,q))return false;
 const rows=s=>(s.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((a,b)=>a.id-b.id);
 if(!equal(rows(before),e.handBefore))return false;
 const removed=action.spendChestExpected?.paymentJoin?.scope==='known-primary'?_reqResourcePaymentJoin().openedId(action):null,
  survivors=e.handBefore.filter(r=>r.id!==removed),old=new Map(e.handBefore.map(r=>[r.id,r])),afterRows=rows(after);
 if(afterRows.length!==survivors.length+e.arrivals||survivors.some(r=>!equal(afterRows.find(x=>x.id===r.id),r)))return false;
 const added=(after.handCards||[]).filter(r=>!old.has(r.id));
 if(added.length!==e.arrivals||new Set(added.map(r=>r.id)).size!==added.length||added.some(r=>!integer(r.id)||r.id===0||(spec.clientBuild?r.cardId!==e.generatedCardId:!_reqDataBloodGemFamily().isGem(r.cardId))||r.cardType!=='SPELL'
  ||r.controller!==e.owner||r.zone!=='HAND'||r.creator!==e.sourceEntityId))return false;
 if(added.some(r=>{
  const row=q.hand.find(x=>id(x)===r.id),snap=row?.tagSnapshot;
  return p.existingIds.includes(r.id)||snap?.complete!==true||snap.channel!=='PowerTaskList'||!(snap.line>p.watermark)||Object.hasOwn(snap,'hiddenAt')
   ||['CONTROLLER','ZONE','CARDTYPE','CREATOR'].some(k=>!current.currentTag(row,k)||row.tagSources?.[k]?.channel!=='PowerTaskList'
    ||!(row.tagSources[k].line>p.watermark)||row.tagSources[k].line>q.watermark);
 }))return false;
 if(e.overflow){
  const t=e.overflowTarget,x=before.gemPayoutTarget,y=after.gemPayoutTarget;
  if(!t||!equal(p.bloodGemStats,e.bloodGemStats)||!equal(p.boardOrder,e.boardOrder)||e.boardOrder?.[0]?.entityId!==t.entityId
   ||!integer(e.overflowRepeats?.count)||e.overflowRepeats.count<1||!equal(p.overflowRepeats,e.overflowRepeats)
   ||t.attack!==e.overflow*e.overflowRepeats.count*e.bloodGemStats.attack||t.health!==e.overflow*e.overflowRepeats.count*e.bloodGemStats.health
   ||!x||!y||[x,y].some(r=>r.id!==t.entityId||r.cardId!==t.cardId||r.controller!==e.owner||r.zone!=='PLAY'||r.cardType!=='MINION')
   ||x.attack!==t.beforeAttack||x.health!==t.beforeHealth||!Number.isFinite(y.attack)||!Number.isFinite(y.health)
   ||y.attack<x.attack+t.attack||y.health<x.health+t.health)return false;
  if(e.overflowCallbacks)receiptAction.gemOverflowReceipt=overflowReceipt(e,before,after);
 }
 return true;
}
function potential(ctx,baseline){
 const e=ctx.pendingGemPayout?.expected,none={count:0,total:0},owner=ctx.playerId;
 if(e?.schema==='quilboar-gem-prefix/v1'){
  if(!equal(runtime.stamp(ctx),e.context)||!integer(e.arrivals)||!e.arrivals
   ||!equal((ctx.hand||[]).map(handRow).sort((a,b)=>a.id-b.id),e.handBefore)
   ||!equal(ctx.bloodGemStats,e.bloodGemStats)
   ||!ctx.board?.some(s=>id(s)===e.sourceEntityId&&s.cardId===e.sourceCardId&&s.tags.CONTROLLER===owner&&s.tags.ZONE==='PLAY'))return none;
  const use=Number.isFinite(baseline?.tempo)?primaryUseEstimate(ctx,e.arrivals,e.bloodGemStats,baseline,{gem:true}):null;
  return {count:e.arrivals,total:use?.value??0,use,
   scope:'known choose-one gem count; conditional current use and explicitly sampled Roogug callbacks; no generated IDs or input authority'};
 }
 const chest=ctx.flags?.chestPayoutObservationRequired?.expected,removed=chest?.paymentJoin?.scope==='known-primary'
  &&chest.paymentJoin.primarySource.entityId===e?.sourceEntityId&&chest.oldOpened?chest.chestBefore?.entityId:null;
 if(!e||!equal(runtime.stamp(ctx),e.context)||!IDS.has(e.sourceCardId)||!integer(e.arrivals)||!e.arrivals
  ||!equal((ctx.hand||[]).map(handRow).sort((a,b)=>a.id-b.id),e.handBefore.filter(r=>r.id!==removed))
  ||!ctx.board?.some(s=>id(s)===e.sourceEntityId&&s.cardId===e.sourceCardId&&s.tags.CONTROLLER===owner&&s.tags.ZONE==='PLAY'))return none;
 const out={count:e.arrivals,total:0,scope:'heuristic conditional future gem asset; primary stats only; no entity IDs, callbacks or execution permission'};
 if(!e.bloodGemStats||!equal(ctx.bloodGemStats,e.bloodGemStats)||!Number.isFinite(baseline?.tempo))return out;
 out.use=primaryUseEstimate(ctx,e.arrivals,e.bloodGemStats,baseline,{gem:true});out.total=out.use.value;
 out.scope='conditional current gem use and explicitly sampled Roogug callbacks; no generated identities or input authority';return out;
}
function primaryUseEstimate(ctx,count,strength,baseline,{targetSets=null,valueBoard=null,targetKeywords=null,cardFor=null,gem=false,targeted=true,priorPlays=0,priorMs=0,currentRecruit=true,inputAction={kind:'play',target:1}}={}){
 const adjustment=gem&&ctx.resourceGemQualityAdjustment;
 if(adjustment)strength={attack:strength.attack+adjustment.attack,health:strength.health+adjustment.health};
 const requestedCount=count,useBudget=dbMod().resourcePlayBudget(ctx,{priorPlays,priorMs,currentRecruit,inputAction});
 if(useBudget.known)count=Math.min(count,useBudget.physicalPlays);
 const carriedCount=requestedCount-count,
  finish=best=>{
   // Keeping a resource is an alternative to using it now, not an extra
   // payoff. A shorter clock must never make identical inventory worth more.
   const quantityFloor=maMod().unnamedAssetValue(requestedCount);
   let carryFloor=0;
   if(currentRecruit&&carriedCount>0&&best.value<quantityFloor){
    const future=primaryUseEstimate({...ctx,resourceGemQualityAdjustment:null},requestedCount,strength,baseline,{targetSets,valueBoard,targetKeywords,cardFor,gem,targeted,currentRecruit:false,inputAction});
    carryFloor=Math.min(quantityFloor,future.futureUseValue);
   }
   const carryValue=Math.max(0,carryFloor-best.value);
   return {...best,currentUseValue:currentRecruit?best.value:0,futureUseValue:currentRecruit?0:best.value,carryValue,value:best.value+carryValue,
    requestedCount,usableCount:count,carriedCount,useBudget,
    ...(!currentRecruit?{scope:'conditional later-recruit use; actual future time and retained recipients remain unobserved'}:{})};
  };
 let best={value:0,primaryDelta:0,secondaryDelta:0,sampleCount:0,targetEntityIds:[],
  scope:'conditional current primary use; actual arrival, targets and callbacks remain unconfirmed',actualGainConfirmed:false};
 if(!count)return finish(best);
 const owner=ctx.playerId;
 const sourceApi=gssMod(),readCard=cardFor??(cid=>ctx.cards?.getCard?.(cid,false)??ctx.brain?.card?.(cid)),
  present=ovMod().present,evalTempo=bvMod().evaluateBoardTempo,ruleMatches=gstMod().ruleMatches,
  sources=(ctx.board||[]).filter(e=>['BG35_883','BG35_883_G'].includes(e.cardId)||gem&&['BG30_121','BG30_121_G'].includes(e.cardId))
   .map(e=>sourceApi.inspectGuideSpellSource(e,readCard,owner)).filter(Boolean),
  casts=sourceApi.primaryCastCount(sources,{targeted,gem});
 best.castsPerCard=casts;
 const unmodeledGemCb=gem&&(ctx.board||[]).some(e=>!['BG28_583','BG28_583_G','BG30_121','BG30_121_G','BG32_432','BG32_432_G'].includes(e.cardId)
  &&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false
  &&/每当.*鲜血宝石|在.*鲜血宝石.*后/.test(String(readCard(e.cardId)?.text??'').replace(/<[^>]*>/g,'')));
 for(const ids of targetSets??ctx.board.map(e=>[id(e)])){
  const targets=ids.map(entityId=>ctx.board.find(e=>id(e)===entityId));
  if(!ids.length||new Set(ids).size!==ids.length||targets.some(target=>!target||target.tags?.CONTROLLER!==owner||target.tags.ZONE!=='PLAY'||target.tags.CARDTYPE!=='MINION'
   ||activity.read(target,'DORMANT').value!==false||![target.tags.ATK,target.tags.HEALTH].every(integer)))continue;
  const board=ctx.board.map(row=>ids.includes(id(row))?{...row,tags:{...row.tags,
   ATK:row.tags.ATK+count*casts*strength.attack,HEALTH:row.tags.HEALTH+count*casts*strength.health,
   ...Object.fromEntries((targetKeywords?.get(id(row))||[]).map(key=>[key,
    present(row.tags[key])?row.tags[key]:1]))}}:row);
  const evaluate=rows=>valueBoard?valueBoard(rows):evalTempo(rows,{...ctx,board:rows,projectEndTurn:false}),
   primaryTempo=evaluate(board),applications=gem?targets.filter(e=>['BG28_583','BG28_583_G'].includes(e.cardId)
    &&activity.read(e,'SILENCED').value===false&&ruleMatches(e,{cardFor:readCard}))
     .map(e=>({entityId:id(e),cardId:e.cardId,callbacks:count*casts})):[];
  let tempo=primaryTempo,sampleCount=0;
  if(applications.length&&!unmodeledGemCb){
   const targetIndices=[];
   for(let bi=0;bi<board.length;bi++){
    const b=board[bi];
    if(!['BG28_583','BG28_583_G'].includes(b.cardId)&&b.tags.CONTROLLER===owner)targetIndices.push(bi);
   }
   let sum=0,ok=true;
   for(let sample=0;sample<8;sample++){
    const outcome=sampleRoogugApplications(ctx,{...ctx,board},applications,strength,readCard,sample,{precheckedBoard:true,targetIndices,precheckedRecipients:true});
    const v=outcome?evaluate(outcome.state.board):null;
    if(!Number.isFinite(v)){ok=false;break;}
    sum+=v;
   }
   if(ok){tempo=sum/8;sampleCount=8;}
  }
  if(Number.isFinite(tempo)&&tempo-baseline.tempo>best.value*2)best={value:(tempo-baseline.tempo)*.5,castsPerCard:casts,
   primaryDelta:primaryTempo-baseline.tempo,secondaryDelta:tempo-primaryTempo,sampleCount,targetEntityIds:[...ids],
   ...(sampleCount?{samplingRule:'fixed-simulator-roogug-targets/v1',
    callbackSources:applications,scope:'conditional current use; Roogug recipient allocation estimated from8 fixed samples, not observed or guaranteed'}
    :{scope:'conditional current primary use; other callbacks unpriced'}),actualGainConfirmed:false};
 }
 // Discount the currently visible primary use. Fresh server targets and all
 // Bound Roogug callbacks use the existing recipient policy and are marked
 // as samples. Other callbacks remain unpriced. Overflow already belongs to
 // board tempo, and no generated spell receives a fabricated input identity.
 return finish(best);
}
function primaryUseValue(ctx,count,strength,baseline,options){return primaryUseEstimate(ctx,count,strength,baseline,options).value;}
function generatedPotential(snapshot,generated,{cards,valueBoard,currentRecruit=false}={}){
 const gems=(generated||[]).filter(e=>_reqDataBloodGemFamily().isGem(e.cardId)&&e.generated===true&&e.projectionOnly===true
  &&e.tags?.CONTROLLER===snapshot.playerId&&e.tags.ZONE==='HAND'),empty={count:gems.length,value:0,
  scope:currentRecruit?'known generated gem conditional current-recruit primary use; actual arrival and targets require observation'
   :'generated gem conditional next-recruit primary use; retained targets and current quality required',
  actualGainConfirmed:false,executionAuthority:false,unpriced:[]};
 if(!gems.length||!cards?.getCard||typeof valueBoard!=='function')return empty;
 const expired=currentRecruit?{status:'modeled',nextState:snapshot}:require('./hero-current-stats').expireTurnEffects(snapshot,{cards});
 if(expired.status!=='modeled')return {...empty,unpriced:expired.unknown};
 const ctx=expired.nextState,quality=require('./hand-gem-strength').inspect(ctx,cid=>cards.getCard(cid,false));
 if(quality.status!=='known')return {...empty,unpriced:quality.reasons};
 const keywordRules=[...new Set(gems.map(e=>_reqDataBloodGemFamily().spec(e.cardId)?.keyword).filter(Boolean))],
  targetKeywords=new Map(),unknownTypes=[];
 if(keywordRules.length)for(const target of ctx.board){
  const types=require('../data/current-effective-races').read(target,ctx,cid=>cards.getCard(cid,false));
  if(!types){unknownTypes.push(id(target));continue;}
  if(types.races.some(r=>r==='QUILBOAR'||r==='ALL'))targetKeywords.set(id(target),keywordRules);
 }
 const readCard=cid=>cards.getCard(cid,false),baseline={tempo:valueBoard(ctx.board)},
  statUse=primaryUseEstimate(ctx,gems.length,quality.strength,baseline,{valueBoard,cardFor:readCard,gem:true,currentRecruit}),
  use=keywordRules.length?primaryUseEstimate(ctx,gems.length,quality.strength,baseline,{valueBoard,targetKeywords,cardFor:readCard,gem:true,currentRecruit}):statUse,
  value=use.value,statUseValue=statUse.value;
 return {...empty,value,statUseValue,use,keywordOptionValue:Math.max(0,value-statUseValue),strength:quality.strength,sources:quality.sources,
  keywordOptions:[...targetKeywords].map(([entityId,keywords])=>({entityId,keywords})),
  unpriced:['future-gem-targets-callbacks-and-resource-order-unobserved',
   ...(unknownTypes.length?['future-gem-keyword-target-types-unobserved']:[])]};
}
function heldPotential(ctx,baseline){
 const base=ctx.bloodGemStats,cardFor=id=>ctx.cards?.getCard?.(id,false)??ctx.brain?.card?.(id),inspectSource=require('./guide-spell-source').inspectBloodGemSource;
 if(!base||![base.attack,base.health].every(integer)||!Number.isFinite(baseline?.tempo))return {count:0,total:0};
 const binding=require('./hand-gem-strength').inspect(ctx,cardFor);
 if(binding.status!=='known')return {count:0,total:0,status:binding.status,reasons:binding.reasons};
 const strength=binding.strength;
 const held=(ctx.hand||[]).filter(e=>_reqDataBloodGemFamily().isGem(e.cardId)&&current.visible(e,{types:['SPELL'],zones:['HAND']})
  &&inspectSource(e,cardFor,ctx.playerId,base,binding,{context:ctx,
   projection:(ctx.gemQualityHandSources??ctx.flags?.gemQualityHandSources)?.[id(e)]})),ids=held.map(id);
 const projected=(ctx.hand||[]).filter(e=>e.generated===true&&e.projectionOnly===true
  &&_reqDataBloodGemFamily().isGem(e.cardId)&&e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='HAND'
  &&(e.resourceFamily==='discard-gem'&&ctx.flags?.activated?.[e.resourceSourceId]===true
   ||e.resourceFamily==='sale-gem'&&ctx.flags?.gemSaleSources?.[e.resourceSourceId]?.generatedCardId===e.cardId));
 const spellPayout=ctx.pendingKnownSpellPayout?.expected??ctx.flags?.knownSpellPayoutObservationRequired?.expected,
  replayGems=spellPayout?.mode==='surging-scales-fixed-spell'&&_reqDataBloodGemFamily().isGem(spellPayout.generatedCardId)
   ?require('./surging-scales-receipt').spellResource.pending(ctx,spellPayout,cardFor):0,
  projectedCount=projected.length+replayGems;
 if(new Set(ids).size!==ids.length)return {count:0,total:0};
 const use=primaryUseEstimate(ctx,held.length+projectedCount,strength,baseline,{gem:true});
 return {count:held.length,total:use.value,use,entityIds:ids,strength:{...strength},
  ...(projectedCount?{projectedCount,actualGainConfirmed:false,executionAuthority:false}:{}),
  ...(binding.sources.length?{baseStrength:{attack:base.attack,health:base.health},sources:binding.sources}:{}),
  scope:projectedCount?'owned and known projected gem quantities; conditional current use with explicitly sampled Roogug callbacks; projected identities unavailable for input'
   :'owned-current-gem-inventory conditional current use; Roogug allocation sampled, other callbacks and future production separate'};
}
function trainingUsePotential(ctx,count,baseline,{held:pricedHeld=null,generated:pricedGenerated=null}={}){
 const none={value:0,trainingCount:count,usedTrainingCount:0,heldGemCount:0,generatedGemCount:0,actualGainConfirmed:false},
  strength=ctx.bloodGemStats,cardFor=cid=>ctx.cards?.getCard?.(cid,false)??ctx.brain?.card?.(cid);
 if(!integer(count)||count<1||!strength||![strength.attack,strength.health].every(integer)||!Number.isFinite(baseline?.tempo)
  ||!require('./quilboar-cycle').rule({cardId:'BG31_893',tags:{}},cardFor))return none;
 const held=pricedHeld??heldPotential(ctx,baseline),generated=pricedGenerated??potential({...ctx,pendingGemPayout:ctx.pendingGemPayout??ctx.flags?.gemPayoutObservationRequired},baseline),
  gems=held.count+(held.projectedCount??0)+generated.count,
  original=primaryUseEstimate(ctx,gems,strength,baseline,{gem:true});
 let best={...none,heldGemCount:held.count,generatedGemCount:generated.count,projectedGemCount:held.projectedCount??0,
  before:{...strength},after:{...strength},beforeUse:original.value,afterUse:original.value,
  scope:'conditional training increment on current owned/known-generated gems only; no future production, card identity or current buff'};
 // The existing Training rule increases one axis per physical card. Do not
 // assume that its future arrival will carry Both or spend a Pioneer charge.
 const trainingBudget=require('./decision-budget').resourcePlayBudget(ctx,{inputAction:{kind:'play',subOptionCount:2}}),
  availableTraining=trainingBudget.known?Math.min(count,trainingBudget.physicalPlays):count;
 for(let used=1;gems>0&&used<=availableTraining;used++)for(let attack=0;attack<=used;attack++){
  const quality={attack:strength.attack+attack,health:strength.health+used-attack},
   use=primaryUseEstimate(ctx,gems,quality,baseline,{gem:true,priorMs:used*trainingBudget.perCardMs}),gain=use.value-original.value;
  if(gain>best.value)best={...best,value:gain,usedTrainingCount:used,after:quality,afterUse:use.value};
 }
 return best;
}
function arrival(before,draft,candidate,cards){
 const e=draft.flags?.gemPayoutObservationRequired?.expected;
 if(!e||candidate.action?.kind!=='activate'||!IDS.has(candidate.action.cardId)
  ||candidate.action.entityId!==e.sourceEntityId||candidate.action.cardId!==e.sourceCardId
  ||candidate.cost!==e.cost||!draft.flags?.activated?.[e.sourceEntityId])return null;
 const r=inspect(before,before.board.find(s=>id(s)===e.sourceEntityId),cid=>cards?.getCard?.(cid,false));
 return r.status==='known'&&equal(e,_reqResourcePaymentJoin().selectPrimary(r.expected,candidate.paymentAllocationChoice))?{count:e.arrivals,cardId:'BG20_GEM'}:null;
}
module.exports={IDS,inspect,bindCandidate,buildCandidates,setupMoves,validateAction,capture,verify,projectOverflow,potential,heldPotential,trainingUsePotential,primaryUseValue,primaryUseEstimate,generatedPotential,handRow,arrival};
