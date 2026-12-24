'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modUtil = require('node:util');
const _reqSpendBounty = () => require('./spend-bounty');
const _reqPlayedDragonGrowth = () => require('./played-dragon-growth');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqGeneratedTavernCast = () => require('./generated-tavern-cast');
const {copyAcquisition}=require('./copy-eligibility');

// One source-scoped expenditure effect. Costs belong to the parent candidate;
// this module grants no legality, input authority, random outcomes or reset.
// Complete captured template: test/fixtures/year-spend-trinket-cards.json.
const CANNON='BG32_MagicItem_232';
const TEXT='在你花掉{4}枚铸币后，使你的海盗获得+{2}/+{2}并提升此效果。（还剩{0}枚！）';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const idOf=e=>e?.id??e?.entityId;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o||{},k);
const plain=t=>typeof t==='string'?t.replace(/<[^>]*>/g,'').replace(/\s/g,''):'';
const cardFor=(cards,id)=>cards?.getCard?.(id,false)||null;
function slot(e,n){
 const tag=`TAG_SCRIPT_DATA_NUM_${n}`,field=`scriptDataNum${n}`;
 if(own(e?.tags,tag)&&own(e,field)&&e.tags[tag]!==e[field])return null;
 const value=own(e?.tags,tag)?e.tags[tag]:e?.[field];
 return integer(value)?value:null;
}
function pirate(e,cards,ctx){
 const playerId=ctx.playerId;
 const t=e.tags||{},c=cardFor(cards,e.cardId);
 if(!(Number.isSafeInteger(idOf(e))&&idOf(e)>0||require('./planning-state').isGeneratedProjection(e))||t.CONTROLLER!==playerId||t.ZONE!=='PLAY'
  ||t.CARDTYPE!=='MINION'||t.DORMANT||e.dormant||c?.id!==e.cardId||c.set!=='Battlegrounds'
  ||c.type!=='Minion'||!integer(t.ATK)||!integer(t.HEALTH)||t.HEALTH===0||!integer(t.DAMAGE)||t.DAMAGE>=t.HEALTH)return null;
 const normalize=require('../data/current-static-races').normalize,
  view=require('../data/current-effective-races').read(e,ctx,id=>cardFor(cards,id)),
  races=view?.races.map(normalize),printed=(c.races??(c.race?[c.race]:[])).map(normalize);
 if(!races)return 'type-unobserved';
 const yes=races.includes('PIRATE')||races.includes('ALL');
 if(['CARDRACE','CARDRACE2'].some(k=>t[k]!=null&&!printed.includes(normalize(t[k]))
  &&!(view.modifier&&races.includes(normalize(t[k])))))return null;
 if(t.BACON_SUBSET_PIRATE===1&&!yes)return null;
 return yes;
}
function setActivationBinding(node,candidate,cards){
 const action=candidate.action;
 if(action?.kind!=='activate'||!['BG36_356','BG36_356_G'].includes(action.cardId))return null;
 const result=require('./plan-commitment').validateTyraelActivation(action,{playerId:node.playerId,gold:node.gold,
  entities:new Map([...(node.board||[]),...(node.hand||[])].map(e=>[idOf(e),e])),cardFor:id=>cardFor(cards,id)},{bind:true});
 if(!result.ok)return null;
 const expected=result.activationExpected,p=expected.parameters,before=expected.targetBefore;
 if(p.cost!==candidate.cost)return null;
 return {sourceEntityId:expected.source.entityId,sourceCardId:expected.source.cardId,
  targetEntityId:expected.target.entityId,targetCardId:expected.target.cardId,cost:p.cost,mode:'set',
  attack:p.attack-before.attack,health:p.health-before.health,absoluteAfter:{attack:p.attack,health:p.health,damage:0},
  activationExpected:expected};
}
function payoutBaseline(recipient,primary){
 if(primary?.mode==='hero-current-stats'){
  const row=primary.heroStatsExpected.recipients.find(r=>r.id===recipient.entityId&&r.cardId===recipient.cardId);
  return {attack:recipient.attack+(row?.attackGain??0),health:recipient.health+(row?.healthGain??0),damage:recipient.damage??0};
 }
 if(primary?.targetEntityId!==recipient.entityId)return {attack:recipient.attack,health:recipient.health,damage:recipient.damage??0};
 return primary.mode==='set'?primary.absoluteAfter:
  {attack:recipient.attack+primary.attack,health:recipient.health+primary.health,damage:recipient.damage??0};
}
function inspectSpendTrinket(node,candidate,{cards,enabled=true}={}){
 const out={status:'not-applicable',sources:[],counterUpdates:[],recipients:[],reasons:[],expected:null};
 const sources=Array.isArray(node?.trinkets)?node.trinkets.filter(e=>e.cardId===CANNON):[];
 if(!enabled||!sources.length||candidate?.cost===0)return out;
 const boundary=reason=>{out.status='observation_boundary';out.reasons.push(reason);return out;};
 if(!integer(candidate?.cost)||candidate.cost===0||!['buy','play','heroPower','activate','techUp','refresh'].includes(candidate.action?.kind))
  return boundary('SPENT_GOLD_OR_ACTION_UNVERIFIED');
 const binding=cards?.cardsSource,c=cardFor(cards,CANNON),owner=node.playerId;
 if(binding?.immutable!==true||!/^[a-f0-9]{64}$/i.test(binding.sha256||'')
  ||node.cardsHash!=null&&node.cardsHash!==binding.sha256)return boundary('SPEND_TRINKET_CARD_BINDING_UNVERIFIED');
 if(c?.id!==CANNON||c.dbfId!==120939||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.spellSchool!=='GREATER_TRINKET'||plain(c.text)!==TEXT)return boundary('COMPLETE_SPEND_TRINKET_RULE_UNVERIFIED');
 if(sources.length!==1||!Number.isSafeInteger(owner)||owner<=0)return boundary('SPEND_TRINKET_OWNER_OR_ID_UNVERIFIED');
 const e=sources[0],t=e.tags||{},id=idOf(e);
 if(!Number.isSafeInteger(id)||id<=0||t.CONTROLLER!==owner||t.ZONE!=='PLAY'
  ||t.CARDTYPE!=='BATTLEGROUND_TRINKET'||t.BACON_TRINKET!==1||t.DORMANT||t.SILENCED
  ||e.dormant||e.silenced||t.CARDTEXT!=null&&plain(t.CARDTEXT)!==TEXT)
  return boundary('OWNED_SPEND_TRINKET_UNVERIFIED');
 const remaining=slot(e,1),amount=slot(e,3),threshold=slot(e,5);
 // Printed initial ten is not a live threshold or amount. The placeholder
 // template remains the same in the seven-gold edition and after improvement.
 if(remaining==null||remaining<1||threshold==null||threshold<1||remaining>threshold||amount==null||amount<1)
  return boundary('LIVE_SPEND_COUNTER_UNVERIFIED');
 const source={entityId:id,cardId:CANNON,controller:owner,remaining,threshold,amount,sourceSha256:binding.sha256};
 out.sources=[source];
 const triggered=candidate.cost>=remaining;
 if(!triggered){
  out.status='known';out.counterUpdates=[{...source,slot:1,before:remaining,after:remaining-candidate.cost}];
  out.expected={scope:'observed-expenditure-counter',source,cost:candidate.cost,triggered:false,recipients:[]};
  return out;
 }
 out.status='observation_boundary';out.reasons=['CANNON_IMPROVEMENT_RESET_AND_OVERFLOW_REQUIRE_OBSERVATION'];
 const purchase=candidate.action.kind==='buy'&&(node.shop||[]).find(e=>idOf(e)===candidate.action.entityId);
 if(candidate.action.kind==='buy'&&(candidate.satisfiesSale===true||candidate.tripleBoundary===true
  ||purchase&&copyAcquisition(purchase,node,cards).completes)){
  out.reasons.push('CANNON_TRIPLE_RECIPIENT_ORDER_UNVERIFIED');return out;
 }
 // A paid primary can change the recipient row in the same event. Only
 // unchanged-row expenditures support this bounded first-trigger projection.
 const zeroArrivalUse=require('./resource-payment-join').zeroArrivalSpellUse(candidate.action,node,candidate.cost);
 // A source-bound stat edit preserves recipient identity. Its native
 // callbacks share the complete transition's represented source orders;
 // replacements and sacrifices retain the existing observation boundary.
 const primary=candidate.action.kind==='activate'&&candidate.action.fundedActivationExpected,
  additiveBinding=primary&&require('./funded-activation').expected(node,candidate.action,id=>cardFor(cards,id)),
  primaryBinding=additiveBinding&&additiveBinding.cost===candidate.cost
   &&_modUtil.isDeepStrictEqual(additiveBinding,primary)?additiveBinding:setActivationBinding(node,candidate,cards),
  heroStats=candidate.action.kind==='heroPower'&&candidate.action.heroStatsExpected,
  heroBinding=heroStats?.schema==='hero-current-stats/v1'&&heroStats.cost===candidate.cost
   &&!heroStats.goldenForm&&heroStats.additionalTargetId==null
   ?{mode:'hero-current-stats',heroStatsExpected:heroStats}:null,
  statPrimary=primaryBinding??heroBinding,
  heroRefresh=candidate.action.kind==='heroPower'&&candidate.action.heroRefreshExpected,
  refreshSource=heroRefresh&&(node.heroPowers||[]).find(e=>idOf(e)===candidate.action.entityId&&e.cardId===candidate.action.cardId),
  refreshExpected=refreshSource&&require('./hero-resource-plan').heroRefreshBinding(node,refreshSource,cards),
  refreshBinding=refreshExpected&&heroRefresh.sourceEntityId===candidate.action.entityId
   &&heroRefresh.sourceCardId===candidate.action.cardId&&heroRefresh.cost===candidate.cost&&candidate.action.target==null
   &&_modUtil.isDeepStrictEqual(heroRefresh,refreshExpected);
 const replay=candidate.action.tribalBattlecryReplayExpected,
  nativeReplay=replay?.battlecry.randomNative===true&&replay.actor.cost===candidate.cost
   &&replay.sourceEntityId===candidate.action.entityId&&replay.targetEntityId===candidate.action.target;
 if(!['buy','techUp','refresh'].includes(candidate.action.kind)&&!zeroArrivalUse&&!statPrimary&&!nativeReplay&&!refreshBinding||!Array.isArray(node.board)
  ||new Set(node.board.map(idOf)).size!==node.board.length){out.reasons.push('CANNON_RECIPIENT_ORDER_UNVERIFIED');return out;}
 for(const body of node.board){
  const yes=pirate(body,cards,node);
  // An unobserved modifier can add recipients, but cannot remove the direct
  // buff from other bound Pirates. Keep that known prefix and stop at the
  // same observation boundary; do not price the uncertain recipient.
  if(yes==='type-unobserved'){out.reasons.push('CANNON_CURRENT_TYPE_UNOBSERVED:'+idOf(body));continue;}
  if(yes==null){out.recipients=[];out.reasons.push('CANNON_RECIPIENT_OBSERVATIONS_UNVERIFIED');return out;}
  if(yes){
   if(!integer(body.tags.ATK+amount)||!integer(body.tags.HEALTH+amount)){
    out.recipients=[];out.reasons.push('CANNON_STAT_RANGE_UNVERIFIED');return out;
   }
   out.recipients.push({entityId:idOf(body),cardId:body.cardId,controller:owner,
    attack:body.tags.ATK,health:body.tags.HEALTH,...(body.tags.DAMAGE?{damage:body.tags.DAMAGE}:{}),amount});
  }
 }
 out.expected={scope:'observed-current-trigger-minimum',source,cost:candidate.cost,triggered:true,
  ...(statPrimary?{primaryStatActivation:statPrimary}:{}),
  ...(refreshBinding?{primaryHeroRefresh:structuredClone(heroRefresh)}:{}),
  recipients:structuredClone(out.recipients),unknown:['effect-improvement-increment','counter-reset','excess-gold-carry','additional-triggers',
   ...out.reasons.filter(r=>r.startsWith('CANNON_CURRENT_TYPE_UNOBSERVED:'))]};
 return out;
}
function bindSpendTrinketAction(node,candidate,options){
 const r=inspectSpendTrinket(node,candidate,options);
 const {nativeStats,...previous}=candidate.action.spendTrinketExpected||{};
 return r.expected?{...candidate.action,spendTrinketExpected:{...structuredClone(r.expected),
  ...(nativeStats&&_modUtil.isDeepStrictEqual(previous,r.expected)?{nativeStats}:{})}}:candidate.action;
}
function complete(node,candidate,options,transition,spending){
 const source=spending.sources[0],sdk=_reqSdkEndTurn(),frames=_reqPlayedDragonGrowth(),
  orderUnknown=spending.expected.primaryStatActivation?.mode==='hero-current-stats',
  r=sdk.enumerate(node,source.entityId,{forecastBudget:options.forecastBudget,
   completeTransition:(ctx,random)=>{
    try{return transition(ctx,{...candidate,spendNativeBound:true,spendNativeRandom:random,
     spendNativeFirst:orderUnknown?sdk.pickProjected([true,false],random,{probabilityKnown:false}):false});}
    catch(error){if(!error.sdkBoundary)throw error;return error.choiceCount
     ?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}
     :{status:'observation-boundary',reason:error.message};}
   }});
 if(r.status!=='enumerated')return transition(node,{...candidate,spendNativeBound:true,spendNativeSkip:true});
 const results=r.worlds.map(w=>w.result),outcomes=results.flatMap(r=>r.admissibleOutcomes?.outcomes??[r.nextState]),
  knownIds=[...node.board,...node.hand].map(idOf).filter(n=>Number.isSafeInteger(n)&&n>0),
  nativeStats=results.every(r=>r.spendTrinketNativeApplied)?{
   schema:'spent-gold-native-stats/v1',context:_reqSpellRuntimeContext().stamp(node),knownIds,
   before:frames.frame(node,knownIds),outcomes:outcomes.map(s=>frames.frame(s,knownIds)),
   scope:'current-first-trigger-minimum',generatedTargetsAttributed:false,probabilityKnown:false}:null;
 const spendExpected=mergeNativeSpendExpected(node,results,spending.expected,nativeStats);
 return {...results[0],...(spendExpected?{spendTrinketExpected:spendExpected}:{}),
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
   expectedCount:outcomes.length,outcomes,source:{scope:'spent-gold-native-stats',sources:spending.sources,
    probabilityKnown:false,actualGainConfirmed:false}}};
}
function mergeNativeSpendExpected(node,results,parentExpected,nativeStats=null){
 const frames=_reqPlayedDragonGrowth(),knownIds=[...new Set([...node.board,...node.hand,...node.shop].map(idOf)
  .filter(n=>Number.isSafeInteger(n)&&n>0))],
  receipts=results.flatMap(r=>['spent-gold-generated-spell','spent-gold-trinket-replacement'].includes(r.spendTrinketExpected?.mode)
   ?(r.spendTrinketExpected.outcomeReceipts??[r.spendTrinketExpected]).map(e=>{
    const proof=nativeStats?{...nativeStats,includeShop:true,knownIds,
     before:frames.frame(node,knownIds,null,{includeShop:true}),
     outcomes:e.nativeStats?.outcomes??(r.admissibleOutcomes?.outcomes??[r.nextState]).map(s=>frames.frame(s,knownIds,null,{includeShop:true}))}:null;
    if(proof&&r.status==='observation_boundary')proof.scope='known-prefix-only';
    return bindNativeSpendExpected(e,proof,parentExpected);
   }):[]);
 return receipts.length?{...receipts[0],...(receipts.length>1?{outcomeReceipts:receipts}:{})}
  :parentExpected?(nativeStats?{...parentExpected,nativeStats}:parentExpected):null;
}
function bindNativeSpendExpected(expected,proof,parentExpected=null){
 if(expected.outcomeReceipts?.length){const receipts=expected.outcomeReceipts.map(e=>bindNativeSpendExpected(e,
   proof&&e.nativeStats?.outcomes?{...proof,outcomes:e.nativeStats.outcomes}:proof,parentExpected));
  return {...receipts[0],outcomeReceipts:receipts};}
 const parent=expected.mode==='spent-gold-trinket-replacement'&&expected.parentExpected
  ?bindNativeSpendExpected(expected.parentExpected,proof,parentExpected)
  :parentExpected??expected.parentExpected;
 return {...expected,...(proof?{nativeStats:proof}:{}),...(parent?{parentExpected:{...parent,...(proof?{nativeStats:proof}:{})}}:{})};
}
function applySpendTrinketProjection(before,draft,result,{cards,random,skipNative=false,beforePrimary=false}={}){
 if(result.status==='not-applicable')return true;
 const source=result.sources[0];
 if(source){
  const e=draft.trinkets?.find(e=>idOf(e)===source.entityId);
  if(!e||e.cardId!==source.cardId||slot(e,1)!==source.remaining||slot(e,3)!==source.amount||slot(e,5)!==source.threshold)return false;
 }
 if(result.counterUpdates.length){
  const u=result.counterUpdates[0];draft.trinkets=draft.trinkets.map(e=>idOf(e)!==u.entityId?e:{...e,
   tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:u.after},scriptDataNum1:u.after});
 }
 if(result.expected?.triggered){
  // Preserve identities and the known pre/post-primary baseline for this
  // represented order; a set may overwrite earlier growth.
  const primary=beforePrimary?null:result.expected.primaryStatActivation;
  if(!result.recipients.every(p=>{
   const baseline=payoutBaseline(p,primary);
   return draft.board.some(e=>idOf(e)===p.entityId&&e.cardId===p.cardId
    &&e.tags?.CONTROLLER===p.controller&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
    &&e.tags.ATK>=baseline.attack&&e.tags.HEALTH>=baseline.health&&e.tags.DAMAGE===baseline.damage
    &&integer(e.tags.ATK+p.amount)&&integer(e.tags.HEALTH+p.amount));
  }))return false;
  if(result.recipients.length&&!skipNative){
   const native=_reqSdkEndTurn().project(draft,draft.trinkets.find(e=>idOf(e)===source.entityId),{
    cards,random,projectedOrder:true,primaryStatSequence:result.recipients.map(p=>({targetId:p.entityId,
     targetZone:'BOARD',attack:p.amount,health:p.amount}))});
   if(native.status==='random-branch')return native;
   if(native.status==='modeled'){
    result.nativeApplied=true;
    draft.transitionEvents=[...(draft.transitionEvents||[]),...native.events.map(e=>({
     sourceId:`trinket:${source.entityId}`,targetId:String(e.targetId),effectId:`shark-cannon:${result.expected.cost}`,
     phase:'recruit',lifetime:e.lifetime??'permanent',cost:null,benefit:null,uncertainty:'deterministic',
     scope:'current-first-trigger-only',attack:e.attack,health:e.health,
     ...(e.temporaryStatKey?{temporaryStatKey:e.temporaryStatKey}:{})}))];
   }else result.reasons.push(native.reason??'CANNON_NATIVE_CALLBACK_UNOBSERVED');
  }
 }
 if(result.status==='observation_boundary')draft.flags={...draft.flags,spendTrinketObservationRequired:{
  sources:structuredClone(result.sources),reasons:[...result.reasons]}};
 return true;
}
const spendReceiptFields=['spendTrinketStatsReceipt','spendSpellbookReceipt','spendTrinketReplacementReceipt',
 'spellGeneratedResourceReceipt','trinketGoldReceipt'];
function copySpendReceipt(action,observed){
 for(const key of spendReceiptFields)if(observed[key])action[key]=observed[key];
}
function verifySpendOutcomes(action,before,after,receipts){
 for(const [index,expected]of receipts.entries()){
  const variant={...action,spendTrinketExpected:expected};
  const result=verifySpendTrinket(variant,before.spendTrinketOutcomes?.[index]??before,
   after.spendTrinketOutcomes?.[index]??after);
  if(result==='confirmed'){
   copySpendReceipt(action,variant);
   return result;
  }
 }
 return 'unobserved';
}
function verifyParentSpend(action,before,after,expected){
 if(!expected)return true;
 const parent={...action,spendTrinketExpected:expected};
 if(verifySpendTrinket(parent,before.spendTrinketParent,after.spendTrinketParent)!=='confirmed')return false;
 copySpendReceipt(action,parent);
 return true;
}
function verifySpendTrinket(action,before,after){
 const e=action?.spendTrinketExpected,s=e?.source,a=before?.spendTrinketSource,b=after?.spendTrinketSource;
 if(e?.outcomeReceipts?.length)return verifySpendOutcomes(action,before,after,e.outcomeReceipts);
 if(e?.mode==='spent-gold-trinket-replacement')return verifyReplacement(action,before,after);
 if(e?.mode==='spent-gold-generated-spell')return verifySpellbook(action,before,after);
 if(e?.primaryHeroRefresh&&!_modUtil.isDeepStrictEqual(e.primaryHeroRefresh,action.heroRefreshExpected))return 'unobserved';
 if(e?.nativeStats){
  const proof=e.nativeStats,x=before.spendTrinketStats,y=after.spendTrinketStats,
   frames=_reqPlayedDragonGrowth(),equal=_modUtil.isDeepStrictEqual;
  if(!x||!y||!equal(x.context,proof.context)||!equal(y.context,proof.context)
   ||!frames.matches(proof.before,x.frame)||!proof.outcomes.some(f=>frames.matches(f,y.frame,{minimum:true})))return 'unobserved';
 }
 if(e?.primaryStatActivation){
  const primary=e.primaryStatActivation,equal=_modUtil.isDeepStrictEqual;
  if(primary.mode==='hero-current-stats'?!equal(primary.heroStatsExpected,action.heroStatsExpected)
   :primary.mode==='set'?!equal(primary.activationExpected,action.activationExpected):!equal(primary,action.fundedActivationExpected))return 'unobserved';
 }
 if(!s||!integer(e.cost)||e.cost===0||s.cardId!==CANNON||!Number.isSafeInteger(s.entityId)
  ||s.entityId<=0||!integer(s.remaining)||s.remaining<1||!integer(s.threshold)||s.threshold<s.remaining
  ||!integer(s.amount)||s.amount<1||!Number.isSafeInteger(s.controller)||s.controller<=0
  ||!a||!b||a.id!==s.entityId||b.id!==a.id||a.cardId!==s.cardId||b.cardId!==a.cardId
  ||a.controller!==s.controller||b.controller!==a.controller||a.zone!=='PLAY'||b.zone!=='PLAY'
  ||a.cardType!=='BATTLEGROUND_TRINKET'||b.cardType!==a.cardType||a.trinket!==true||b.trinket!==true
  ||a.silenced||b.silenced||a.dormant||b.dormant)return 'unobserved';
 const raw=(x,n)=>x.scriptData?.[`TAG_SCRIPT_DATA_NUM_${n}`];
 if(raw(a,1)!==s.remaining||raw(a,3)!==s.amount||raw(a,5)!==s.threshold||raw(b,5)!==s.threshold)return 'unobserved';
 if(e.triggered===false)return e.cost<s.remaining&&raw(b,1)===s.remaining-e.cost&&raw(b,3)===s.amount?'confirmed':'unobserved';
 if(e.triggered!==true||e.cost<s.remaining||!integer(raw(b,1))||raw(b,1)<1||raw(b,1)>s.threshold
  ||!integer(raw(b,3))||raw(b,3)<=s.amount||!Array.isArray(e.recipients)
  ||new Set(e.recipients.map(p=>p.entityId)).size!==e.recipients.length)return 'unobserved';
 const grew=e.recipients.every(p=>{
  const x=before?.spendTrinketRecipients?.find(x=>x?.id===p.entityId),y=after?.spendTrinketRecipients?.find(x=>x?.id===p.entityId);
  const baseline=payoutBaseline(p,e.primaryStatActivation);
  return Number.isSafeInteger(p.entityId)&&p.entityId>0&&p.controller===s.controller&&p.amount===s.amount
   &&integer(p.attack)&&integer(p.health)&&p.health>0&&x&&y&&x.cardId===p.cardId&&y.cardId===x.cardId
   &&x.controller===p.controller&&y.controller===x.controller&&x.zone==='PLAY'&&y.zone==='PLAY'
   &&x.cardType==='MINION'&&y.cardType===x.cardType&&x.damage===(p.damage??0)&&y.damage===baseline.damage
   &&x.attack===p.attack&&x.health===p.health&&integer(y.attack)&&integer(y.health)
   &&y.attack>=baseline.attack+p.amount&&y.health>=baseline.health+p.amount;
 });
 if(grew&&e.nativeStats)action.spendTrinketStatsReceipt={status:'confirmed-current-first-trigger-minimum',
  generatedTargetsAttributed:false,probabilityKnown:false,trainingLabel:false};
 return grew?'confirmed':'unobserved';
}
function inspectSpellbook(node,candidate,{cards}={}){
 const generated=_reqGeneratedTavernCast(),rows=(node.trinkets||[]).filter(e=>e.cardId===generated.SPELLBOOK);
 if(!rows.length||candidate.cost===0)return {status:'none',sources:[],triggered:false};
 const sources=rows.map(e=>generated.inspectSpellbook(e,node.playerId,cid=>cardFor(cards,cid)));
 if(!integer(candidate.cost)||!_reqSpellRuntimeContext().stamp(node)||sources.some(s=>!s))
  return {status:'unmodeled',sources:[],triggered:false,reason:'spent-gold-spellbook-current-source-unbound'};
 const bound=sources.map(s=>spendCountdown(s,candidate.cost));
 return {status:'bound',sources:bound,cost:candidate.cost,triggered:bound.some(s=>s.triggers>0)};
}
function applySpellbook(before,draft,candidate,{cards,random=null,skipNative=false,parentExpected=null}={}){
 const bound=inspectSpellbook(before,candidate,{cards});if(bound.status==='none')return bound;
 if(bound.status!=='bound'){
  draft.flags={...draft.flags,spendTrinketObservationRequired:{sources:[],reasons:[bound.reason]}};
  return {status:'observation_boundary',reasons:[bound.reason]};
 }
 draft.trinkets=draft.trinkets.map(e=>{const s=bound.sources.find(s=>s.entityId===idOf(e));if(!s)return e;
  const rendered=s.text.replaceAll('{0}',String(s.remainingAfter)).replaceAll('{2}',String(s.threshold));
  return {...e,scriptDataNum1:s.remainingAfter,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:s.remainingAfter,
   ...(e.tags.CARDTEXT!=null?{CARDTEXT:rendered}:{})},...(e.cardText!=null?{cardText:rendered}:{})};});
 const generated=_reqGeneratedTavernCast(),results=[];let issue=null;
 for(const source of bound.sources){
  for(let n=0;n<source.triggers;n++){
   const r=generated.project(draft,source,null,cid=>cardFor(cards,cid),{cards,magneticRandom:random,skipMagneticNative:skipNative});
   if(r.status==='random-branch')return r;
   if(!r.nextState){issue=(r.reasons||[])[0]??'spent-gold-generated-spell-unmodeled';break;}
   require('./spell-forecast-state').applySpellForecast(draft,r,{allowKnownPrefix:true,prefix:'spent-gold-generated-spell'});
   draft.gold=r.nextState.gold;results.push(r);
   if(r.status!=='deterministic'){issue=(r.reasons||[])[0]??'spent-gold-generated-spell-suffix-unobserved';break;}
  }
  if(issue)break;
 }
 if(skipNative&&!issue)issue='spent-gold-generated-spell-native-outcomes-unobserved';
 const origin=bound.sources.find(s=>s.triggers>0)??bound.sources[0],
  guideSpellExpected=results.length?require('./guide-spell-growth').combineGeneratedSpellEffects(before,results,origin,
  {parentExpected:candidate.action.guideSpellExpected}):null,
  expected={mode:'spent-gold-generated-spell',context:_reqSpellRuntimeContext().stamp(before),cost:candidate.cost,
   action:_reqSpendBounty().actionIdentity(candidate.action),source:bound.sources[0],recipients:guideSpellExpected?.recipients??[],
   spellbook:{sources:bound.sources,origin,guideSpellExpected,
    requestedCasts:bound.sources.reduce((n,s)=>n+s.triggers,0),completedCasts:results.length,
    scope:issue?'known-prefix-only':'known-cast-chain'},
   ...(parentExpected?{parentExpected}:candidate.action.spendTrinketExpected?.mode!=='spent-gold-generated-spell'
    &&candidate.action.spendTrinketExpected?{parentExpected:candidate.action.spendTrinketExpected}:{})};
 if(issue)draft.flags={...draft.flags,spendTrinketObservationRequired:{sources:bound.sources,reasons:[issue]}};
 return {status:issue?'observation_boundary':'known',expected,...(issue?{reasons:[issue]}:{})};
}
function completeSpellbook(node,candidate,options,transition){
 const bound=inspectSpellbook(node,candidate,options),sdk=_reqSdkEndTurn(),frames=_reqPlayedDragonGrowth(),
  enumerated=sdk.enumerate(node,bound.sources[0].entityId,{forecastBudget:options.forecastBudget,
   completeTransition:(ctx,random)=>transition(ctx,{...candidate,spendSpellbookBound:true,spendSpellbookRandom:random})});
 if(enumerated.status!=='enumerated')return transition(node,{...candidate,spendSpellbookBound:true,spendSpellbookSkip:true});
 const results=enumerated.worlds.map(w=>w.result),outcomes=results.flatMap(r=>r.admissibleOutcomes?.outcomes??[r.nextState]),
  knownIds=[...node.board,...node.hand,...node.shop||[]].map(idOf).filter(n=>Number.isSafeInteger(n)&&n>0),
  nativeStats={schema:'spent-gold-native-stats/v1',context:_reqSpellRuntimeContext().stamp(node),knownIds,includeShop:true,
   before:frames.frame(node,knownIds,null,{includeShop:true}),outcomes:outcomes.map(s=>frames.frame(s,knownIds,null,{includeShop:true})),
   scope:'parent-payment-and-generated-spell-effects',generatedTargetsAttributed:false,probabilityKnown:false},
  receipts=results.flatMap(r=>(r.spendTrinketExpected?.outcomeReceipts??[r.spendTrinketExpected]).filter(Boolean)
   .map(e=>{const proof={...nativeStats,scope:r.status==='known'?'parent-payment-and-generated-spell-effects':'known-prefix-only',outcomes:e.mode==='spent-gold-generated-spell'&&e.nativeStats?.outcomes
     ?e.nativeStats.outcomes:(r.admissibleOutcomes?.outcomes??[r.nextState]).map(s=>frames.frame(s,knownIds,null,{includeShop:true}))};
    return bindNativeSpendExpected(e,proof);})),
  expected={...receipts[0],...(receipts.length>1?{outcomeReceipts:receipts}:{})};
 return {...results[0],spendTrinketExpected:expected,
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
   terminalObservation:results.some(r=>r.status==='observation_boundary'),expectedCount:outcomes.length,outcomes,
   source:{scope:'spent-gold-generated-spell',sources:bound.sources,probabilityKnown:false,actualGainConfirmed:false}}};
}
function spellbookCaptureAction(action){const {spendTrinketExpected,...parent}=action;
 return {...parent,guideSpellExpected:spendTrinketExpected?.spellbook?.guideSpellExpected};}
function validateSpellbookAction(state,action,cardFor){
 const expected=action.spendTrinketExpected,ctx=_reqSpellRuntimeContext().fromState(state,cardFor),
  cost=_reqSpendBounty().actualCost(state,action,cardFor),equal=_modUtil.isDeepStrictEqual;
 if(!ctx||expected?.mode!=='spent-gold-generated-spell'||!equal(expected.context,_reqSpellRuntimeContext().stamp(ctx))
  ||!equal(expected.action,_reqSpendBounty().actionIdentity(action))||cost!==expected.cost)return false;
 const bound=inspectSpellbook(ctx,{action,cost},{cards:{getCard:cardFor}});
 return bound.status==='bound'&&equal(bound.sources,expected.spellbook.sources);
}
function verifySpellbook(action,before,after){
 const e=action.spendTrinketExpected;
 const book=e.spellbook,equal=_modUtil.isDeepStrictEqual,frames=_reqPlayedDragonGrowth();
 if(!book||!equal(e.action,_reqSpendBounty().actionIdentity(action))||!integer(e.cost)||e.cost<=0
  ||!_reqSpellRuntimeContext().receiptMatches(e.context,before,after,{required:true}))return 'unobserved';
 if(!verifyParentSpend(action,before,after,e.parentExpected))return 'unobserved';
 for(const source of book.sources){
  const a=before.spendTrinketSources?.find(r=>r?.id===source.entityId)??before.spendTrinketSource,
   b=after.spendTrinketSources?.find(r=>r?.id===source.entityId)??after.spendTrinketSource;
  if(!_reqGeneratedTavernCast().verify(source,a,b,source.owner)
   ||_reqDataCurrentScriptSlots().captured(a,1)!==source.remainingBefore
   ||_reqDataCurrentScriptSlots().captured(b,1)!==source.remainingAfter
   ||source.remainingAfter!==source.remainingBefore-e.cost+source.triggers*source.threshold)return 'unobserved';
 }
 if(!book.requestedCasts)return 'confirmed';
 const proof=e.nativeStats,x=before.spendTrinketStats,y=after.spendTrinketStats;
 if(proof?(!x||!y||!equal(x.context,proof.context)||!equal(y.context,proof.context)
  ||!frames.matches(proof.before,x.frame)||!proof.outcomes.some(f=>frames.matches(f,y.frame,{minimum:proof.scope==='known-prefix-only'}))):book.scope!=='known-prefix-only')return 'unobserved';
 if(book.guideSpellExpected&&!require('./guide-spell-growth').verifyGeneratedSpellEffects(action,book.guideSpellExpected,
  before.spendSpellbookEffects,after.spendSpellbookEffects,book.origin,{nativeOutcomeSettled:!!proof}))return 'unobserved';
 if(!book.guideSpellExpected&&book.completedCasts)return 'unobserved';
 action.spendSpellbookReceipt={status:book.scope==='known-cast-chain'?'confirmed':'confirmed-known-prefix',
  requestedCasts:book.requestedCasts,completedCasts:book.completedCasts,
  actualGainConfirmed:!!book.guideSpellExpected?.recipients?.some(r=>r.attack>0||r.health>0||r.keywordChanges?.length)};
 return 'confirmed';
}
const {QUARTERMASTER_HOOK:REPLACEMENT,greaterPirateTrinket}=_reqDataCurrentVisibleState();
const {captureGoldPayment,observedGoldPayment}=require('./receipts/gold-payment');
const paymentKinds=['buy','play','heroPower','activate','techUp','refresh'];
function paidReplacement(source,reward,p,q,payment){
 if(!greaterPirateTrinket(reward?.cardId))return false;
 if(idOf(reward)===source.entityId)return reward.trinketReplacementChanges.some(change=>
  change.from===source.cardId&&change.to===reward.cardId&&change.frameLine>p.watermark&&change.line<=q.watermark
  &&change.paymentFrames?.includes(payment.frameId));
 return reward.zoneTransitions?.some(z=>z.to==='PLAY'&&z.cardId===reward.cardId&&z.channel==='PowerTaskList'
  &&z.line>p.watermark&&z.line<=q.watermark&&z.causes?.some(f=>f.frameId===payment.frameId)
  &&z.causes.some(f=>f.entityId===source.entityId&&f.cardId===source.cardId&&f.owner===source.owner));
}
function spendCountdown(source,cost,{repeat=true}={}){
 const triggers=cost<source.remainingBefore?0:repeat?1+Math.floor((cost-source.remainingBefore)/source.threshold):1;
 return {...source,triggers,remainingAfter:triggers&&!repeat?null:source.remainingBefore-cost+triggers*source.threshold};
}
function inspectReplacement(node,candidate,{cards}={}){
 const rows=(node.trinkets||[]).filter(e=>e.cardId===REPLACEMENT);
 if(!rows.length||candidate.cost===0)return {status:'none',sources:[],triggered:false};
 const facts=require('../data/card-catalog.json').records[REPLACEMENT],c=cardFor(cards,REPLACEMENT),
  slots=_reqDataCurrentScriptSlots(),current=_reqDataCurrentVisibleState(),text=facts.printed.templateText;
 const sources=rows.map(e=>{const remaining=slots.read(e,1).value,threshold=slots.read(e,3).value,
   rendered=text.replaceAll('{0}',String(remaining)).replaceAll('{2}',String(threshold));
  return c?.id===REPLACEMENT&&c.dbfId===facts.identity.dbfId&&c.type==='Battleground_trinket'&&c.set==='Battlegrounds'
   &&c.text===text&&facts.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)
   &&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})&&e.tags.CONTROLLER===node.playerId
   &&!e.tags.SILENCED&&!e.tags.DORMANT&&integer(remaining)&&remaining>=1&&threshold===facts.printed.scriptSlots[2]&&threshold>=remaining
   &&(e.tags.TAG_SCRIPT_DATA_NUM_2==null||slots.read(e,2).value===0)
   &&require('../data/current-trinket-script-metadata').inspect(e)
   &&[e.tags.CARDTEXT,e.cardText].every(t=>t==null||t===text||t===rendered)
   ?{family:'spent-gold-trinket-replacement',entityId:idOf(e),cardId:REPLACEMENT,owner:node.playerId,text,remainingBefore:remaining,threshold}:null;
 });
 if(!integer(candidate.cost)||!paymentKinds.includes(candidate.action?.kind)||!_reqSpellRuntimeContext().stamp(node)||sources.some(s=>!s))
  return {status:'unmodeled',sources:[],triggered:false,reason:'spent-gold-replacement-current-source-unbound'};
 const bound=sources.map(s=>spendCountdown(s,candidate.cost,{repeat:false}));
 return {status:'bound',sources:bound,cost:candidate.cost,triggered:bound.some(s=>s.triggers>0)};
}
function applyReplacement(before,draft,candidate,{cards,parentExpected=null}={}){
 const bound=inspectReplacement(before,candidate,{cards});if(bound.status==='none')return bound;
 if(bound.status!=='bound'){
  draft.flags={...draft.flags,spendTrinketObservationRequired:{sources:[],reasons:[bound.reason]}};
  return {status:'observation_boundary',reasons:[bound.reason]};
 }
 draft.trinkets=draft.trinkets.map(e=>{const source=bound.sources.find(s=>s.entityId===idOf(e));if(!source)return e;
  const text=source.triggers?source.text:source.text.replaceAll('{0}',String(source.remainingAfter)).replaceAll('{2}',String(source.threshold));
  return {...e,scriptDataNum1:source.remainingAfter,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:source.remainingAfter,
   ...(e.tags.CARDTEXT!=null?{CARDTEXT:text}:{})},...(e.cardText!=null?{cardText:text}:{})};});
 const expected={mode:'spent-gold-trinket-replacement',context:_reqSpellRuntimeContext().stamp(before),
  cost:candidate.cost,action:_reqSpendBounty().actionIdentity(candidate.action),source:bound.sources[0],recipients:[],
  replacement:{sources:bound.sources,scope:bound.triggered?'known-payment-prefix; replacement-identity-unobserved':'known-current-counter'},
  ...(parentExpected?{parentExpected}:{})};
 if(bound.triggered)draft.flags={...draft.flags,spendTrinketObservationRequired:{sources:bound.sources,
  reasons:['spent-gold-random-trinket-replacement-requires-observation']}};
 return {status:bound.triggered?'observation_boundary':'known',expected,
  ...(bound.triggered?{reasons:['spent-gold-random-trinket-replacement-requires-observation']}:{})};
}
function validateReplacementAction(state,action,cardFor){
 const expected=action.spendTrinketExpected,ctx=_reqSpellRuntimeContext().fromState(state,cardFor),actor=state.entities.get(action.entityId),
  refresh=action.kind==='refresh'&&require('./refresh-quote').inspect({refreshEntity:state.currentEntity?.(actor)??actor,
   playerId:ctx?.playerId,cardFor}),
  cost=refresh?refresh.status==='bound'&&refresh.goldCost:actor?.tags.CARD_ALTERNATE_COST===1?0:_reqSpendBounty().actualCost(state,action,cardFor),
  equal=_modUtil.isDeepStrictEqual;
 if(!ctx||expected?.mode!=='spent-gold-trinket-replacement'||!equal(expected.context,_reqSpellRuntimeContext().stamp(ctx))
  ||!equal(expected.action,_reqSpendBounty().actionIdentity(action))||cost!==expected.cost)return false;
 const bound=inspectReplacement(ctx,{action,cost},{cards:{getCard:cardFor}});
 return bound.status==='bound'&&equal(bound.sources,expected.replacement.sources)
  &&(!expected.parentExpected||expected.parentExpected.mode!=='spent-gold-generated-spell'
    ||validateSpellbookAction(state,{...action,spendTrinketExpected:expected.parentExpected},cardFor));
}
function verifyReplacement(action,before,after){
 const expected=action.spendTrinketExpected,equal=_modUtil.isDeepStrictEqual,runtime=_reqSpellRuntimeContext(),
  slots=_reqDataCurrentScriptSlots(),current=_reqDataCurrentVisibleState();
 const p=before.spendTrinketReplacement,q=after.spendTrinketReplacement;
 if(!p||!q||!equal(expected.action,_reqSpendBounty().actionIdentity(action))||!integer(expected.cost)||!expected.cost
  ||!runtime.receiptMatches(expected.context,{castContext:p.context},{castContext:q.context},{required:true}))return 'unobserved';
 const payment=observedGoldPayment(p.payment,q.payment,expected);
 if(!payment)return 'unobserved';
 if(!verifyParentSpend(action,before,after,expected.parentExpected))return 'unobserved';
 const records=[];
 for(const source of expected.replacement.sources){
  const a=p.trinkets.find(e=>idOf(e)===source.entityId),b=q.trinkets.find(e=>idOf(e)===source.entityId),
   calculated=spendCountdown(source,expected.cost,{repeat:false});
  if(source.cardId!==REPLACEMENT||source.owner!==expected.context.playerId||!a||a.cardId!==REPLACEMENT
   ||!current.visible(a,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||a.tags.CONTROLLER!==source.owner
   ||slots.read(a,1).value!==source.remainingBefore||slots.read(a,3).value!==source.threshold
   ||source.threshold!==require('../data/card-catalog.json').records[REPLACEMENT].printed.scriptSlots[2]
   ||source.triggers!==calculated.triggers||source.remainingAfter!==calculated.remainingAfter)return 'unobserved';
  if(!source.triggers){
   if(!b||b.cardId!==REPLACEMENT||b.tags.CONTROLLER!==source.owner||!current.visible(b,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
    ||slots.read(b,1).value!==source.remainingAfter||slots.read(b,3).value!==source.threshold)return 'unobserved';
   records.push({sourceEntityId:source.entityId,counterObserved:true,remainingBefore:source.remainingBefore,
    remainingAfter:source.remainingAfter,replacementRequired:false});continue;
  }
  const observed=current.observedTrinketReplacement(source,p,{...q,sources:after.spendTrinketSources}),
   replacement=paidReplacement(source,observed,p,q,payment)?observed:null,
   zeroObserved=b?.cardId===REPLACEMENT&&slots.read(b,1).value===0;
  records.push({sourceEntityId:source.entityId,counterObserved:zeroObserved,remainingBefore:source.remainingBefore,
   ...(zeroObserved?{remainingAfter:0}:{}),replacementRequired:true,replacementObserved:!!replacement,
   ...(replacement?{entityId:idOf(replacement),cardId:replacement.cardId,edition:'greater',race:'PIRATE',
    sameEntity:idOf(replacement)===source.entityId}:{}),actualGainConfirmed:false,
   scope:replacement?'source-attributed-observed-greater-pirate-replacement':'payment-prefix; replacement-unobserved'});
 }
 const pending=records.some(r=>r.replacementRequired&&!r.replacementObserved);
 action.spendTrinketReplacementReceipt={status:pending?'confirmed-payment-prefix':'confirmed',paymentConfirmed:true,payment,records,
  replacementObserved:records.some(r=>r.replacementRequired)&&!pending,actualGainConfirmed:false};
 return pending?'unobserved':'confirmed';
}
module.exports={inspectSpendTrinket,bindSpendTrinketAction,applySpendTrinketProjection,verifySpendTrinket,complete,
 inspectSpellbook,applySpellbook,completeSpellbook,spellbookCaptureAction,validateSpellbookAction,mergeNativeSpendExpected,
 inspectReplacement,applyReplacement,validateReplacementAction,captureReplacementPayment:captureGoldPayment,captureGoldPayment,
 observedGoldPayment,verifyReplacement};
