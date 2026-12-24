'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqFirstSpellRepeat = () => require('./first-spell-repeat');
// Recruit primaries share the existing scheduled-income ledger. A scheduled
// coin is never put into spendable gold; the next observed turn owns payment.
const catalog=require('../data/card-catalog.json'),runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),equal=require('node:util').isDeepStrictEqual,
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
const { RULES, COMBAT_DEATHRATTLE_IDS } = require('../data/deferred-gold-definitions');
const PARENTS=Object.freeze({BG31_825:{kind:'choose'},BG31_825_G:{kind:'choose'}});
const TWO_TURN_MARKER='BG31_825e2';
function definition(cid,get){
 const r=RULES[cid]??PARENTS[cid],f=catalog.records[cid],c=get?.(cid);
 return r&&c?.id===cid&&c.dbfId===f.identity.dbfId&&c.set==='Battlegrounds'
  &&c.type===(r.kind==='spell'?(cid==='BG28_800'?'Battleground_spell':'Spell'):'Minion')
  &&c.text===f.printed.templateText?{...r,dueIn:r.dueIn??1}:null;
}
function profile(cid,cards){
 if(RULES[cid]?.kind!=='spell')return null;
 const r=definition(cid,cid=>cards?.getCard?.(cid,false));
 return {cardId:cid,targetType:'none',targetPolicy:'self-schedule-gold',executionReady:!!r,
  steps:['cast','schedule-gold'],resources:{gold:0},effect:{kind:'schedule-gold',amount:r?.amount,dueIn:r?.dueIn},
  coverage:'conditional future income; future payment requires fresh resource observation'};
}
function source(ctx,action,get,{zone:targetZone='HAND',replays=1,singleSpellCast=false}={}){
 const r=definition(action?.cardId,get);if(!r)return {status:RULES[action?.cardId]||PARENTS[action?.cardId]?'unmodeled':'none',reason:'deferred-gold-definition-unbound'};
 if(action.kind!==(r.kind==='activate'?'activate':'play'))return {status:'none'};
 const zone=r.kind==='activate'||r.kind==='battlecry'&&targetZone==='PLAY'?'board':'hand',e=(ctx[zone]||[]).find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  context=runtime.stamp(ctx),type=r.kind==='spell'?['SPELL','BATTLEGROUND_SPELL']:['MINION'];
 if(!context||!e||e.tags.CONTROLLER!==ctx.playerId||!current.visible(e,{types:type,zones:[zone==='hand'?'HAND':'PLAY']})
  ||!['CARDTEXT','CONTROLLER','ZONE','CARDTYPE'].every(k=>!Object.hasOwn(e.tags,k)||current.currentTag(e,k)))
  return {status:'unmodeled',reason:'deferred-gold-current-source-unobserved'};
 const activity=require('../data/current-activity');
 if(r.kind!=='spell'&&(activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false))
  return {status:'unmodeled',reason:'deferred-gold-current-source-inactive'};
 if(r.kind==='choose'){
  if(!require('./quilboar-cycle').rule(e,get))return {status:'unmodeled',reason:'deferred-gold-choose-current-text-changed'};
  const mode=require('./quilboar-cycle').chooseMode(ctx,e,action,get,{forecast:!!action.deferredSubOptionCardId});
  if(!mode||mode.unknownConsumption?.length)return {status:'unmodeled',reason:'deferred-gold-choose-entitlement-unobserved'};
  const payments=mode.branches.map(branch=>{
   const child=e.cardId+(branch===0?'t':'t2'),d=definition(child,get);return d?{amount:d.amount,dueIn:d.dueIn,branchCardId:child}:null;
  });
  if(payments.some(p=>!p))return {status:'unmodeled',reason:'deferred-gold-choose-branch-unbound'};
  return {status:'bound',schema:'deferred-gold-primary/v1',context,sourceEntityId:id(e),sourceCardId:e.cardId,
   kind:'choose',amount:payments.reduce((n,p)=>n+p.amount,0),dueIn:Math.max(...payments.map(p=>p.dueIn)),payments,cost:0,
   repeatCount:1,repeatSources:[],consumed:[],choice:{mode:mode.both?'both':'single',branches:mode.branches,
    branchCardId:action.subOptionCardId??action.deferredSubOptionCardId??null,subOptionIndex:action.subOptionIndex??null,
    forecast:!!action.deferredSubOptionCardId,
    consume:mode.consume?{entityId:id(mode.consume),cardId:mode.consume.cardId,before:mode.consume.tags.TAG_SCRIPT_DATA_NUM_1,
      after:mode.consume.tags.TAG_SCRIPT_DATA_NUM_1-1}:null,
    enchant:mode.enchant?{entityId:id(mode.enchant),cardId:mode.enchant.cardId}:null},
   bankBefore:structuredClone(ctx.scheduledGold??null),currentGoldGain:0,futureIncomeConfirmed:false};
 }
 const amount=r.slot?_reqDataCurrentScriptSlots().read(e,r.slot).value:r.amount;
 if(!integer(amount))return {status:'unmodeled',reason:'deferred-gold-current-amount-unobserved'};
 let cost=0,repeats={status:'known',count:1,sources:[],consumed:[]};
 if(r.kind==='activate'){
  const api=require('../data/activated-effects'),a=api.activationRuntime(e,api.activationProfile(e.cardId));
  if(!integer(a?.cost)||a.amount!==amount||_reqDataCurrentScriptSlots().read(e,1).value==null
   ||Object.hasOwn(e.tags,'INTERACTABLE_OBJECT_COST')&&!current.currentTag(e,'INTERACTABLE_OBJECT_COST'))
   return {status:'unmodeled',reason:'deferred-gold-current-activation-unobserved'};
  cost=a.cost;
 }else if(r.kind==='battlecry')repeats=require('./battlecry-repeat').battlecryRepeats(ctx,get,{replays,source:e});
 else{
  if(Object.hasOwn(e.tags,'COST')){
   if(!integer(e.tags.COST)||!current.currentTag(e,'COST'))return {status:'unmodeled',reason:'deferred-gold-current-cost-unobserved'};
   cost=e.tags.COST;
  }
  // These untargeted, non-bounty spells use the same ready trinket
  // entitlement as the shared guide-cast loop.
  if(!singleSpellCast){
   const first=_reqFirstSpellRepeat().inspect(ctx,e,get);
   if(first.status!=='known')return {status:'unmodeled',reason:first.reasons[0]};
   repeats={...repeats,count:1+first.extraCasts,sources:first.sources};
  }
 }
 if(repeats.status!=='known')return {status:'unmodeled',reason:repeats.reason};
 const c=get(e.cardId),template=c.text,rendered=template.replaceAll('{0}',String(r.kind==='activate'?cost:amount)).replaceAll('{1}',String(amount));
 if([e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&t!==template&&t!==rendered))return {status:'unmodeled',reason:'deferred-gold-current-text-changed'};
 return {status:'bound',schema:'deferred-gold-primary/v1',context,sourceEntityId:id(e),sourceCardId:e.cardId,
  kind:r.kind,amount:amount*repeats.count,dueIn:r.dueIn,cost,repeatCount:repeats.count,repeatSources:repeats.sources,consumed:repeats.consumed,
  bankBefore:structuredClone(ctx.scheduledGold??null),currentGoldGain:0,futureIncomeConfirmed:false};
}
function schedule(draft,amount,dueIn,origin){
 if(!integer(amount)||!integer(dueIn)||dueIn<1||dueIn>2)return false;
 const bank=structuredClone(draft.scheduledGold??{schema:'scheduled-gold/v1',context:runtime.stamp(draft),nextTurnGold:null,overdrawnGold:null,projected:[]});
 const includedInBank=dueIn===1&&integer(bank.nextTurnGold);
 if(includedInBank)bank.nextTurnGold+=amount;
 if(amount>0||!includedInBank)bank.projected=[...(bank.projected||[]),{amount,dueIn,sourceEntityId:origin.sourceEntityId,sourceCardId:origin.sourceCardId,
  ...(includedInBank?{includedInBank:true}:{})}];
 draft.scheduledGold=bank;
 return true;
}
function projectSpell(draft,effect,spell,get,{conditionalGeneratedSource=false}={}){
 // The production transition removes the played hand entity before applying
 // its primary. Bind the supplied original source without putting it back.
 const generated=conditionalGeneratedSource&&require('./planning-state').isGeneratedProjection(spell)
  &&spell.tags?.ZONE==='HAND'&&spell.tags.CONTROLLER===draft.playerId&&(spell.tags.COST??0)===0
  &&['SPELL','BATTLEGROUND_SPELL'].includes(spell.tags.CARDTYPE)
  &&draft.hand.some(e=>id(e)===id(spell)&&e.cardId===spell.cardId)&&runtime.stamp(draft)
  ?definition(spell.cardId,get):null,
  expected=generated?{...generated,status:'bound',sourceEntityId:id(spell),sourceCardId:spell.cardId}:
  source({...draft,hand:[...(draft.hand||[]).filter(e=>id(e)!==id(spell)),spell].filter(Boolean)},
  {kind:'play',entityId:id(spell),cardId:spell?.cardId},get,{singleSpellCast:true});
 if(expected.status!=='bound'||expected.kind!=='spell'||effect.amount!==expected.amount||effect.dueIn!==expected.dueIn)
  return {status:'observation-boundary',reasons:[expected.reason??'deferred-gold-spell-parameters-changed']};
 const nextState={...draft};schedule(nextState,expected.amount,expected.dueIn,expected);
 return {status:'deterministic',nextState,events:[{kind:'scheduled-gold',amount:expected.amount,dueIn:expected.dueIn,
  sourceEntityId:expected.sourceEntityId,sourceCardId:expected.sourceCardId,currentGoldGain:0,actualGainConfirmed:false}]};
}
function decorate(candidate,ctx,cards){
 const r=RULES[candidate.action?.cardId]??PARENTS[candidate.action?.cardId];if(!r||candidate.action.kind!==(r.kind==='activate'?'activate':'play'))return candidate;
 const get=cid=>cards?.getCard?.(cid,false),original=candidate.actionForState,validate=candidate.validate,
  inspect=node=>source(node,original?.(node)??candidate.action,get),initial=inspect(ctx);
 // A prospective purchased body is bound in its future HAND state, not at root.
 const actionForState=(node,options)=>{const a=original?original(node,options):candidate.action;if(!a)return null;const e=source(node,a,get);
  return e.status==='bound'?{...a,deferredGoldExpected:e}:null;};
 return {...candidate,...(['battlecry','choose'].includes(r.kind)?{terminal:!!candidate.modelBoundary,utility:0}:{}),
  action:initial.status==='bound'?actionForState(ctx):candidate.action,actionForState,
  ...(r.kind==='spell'?{durationForAction:action=>{
   const duration=candidate.durationForAction?.(action)??candidate.durationMs;
   return action.deferredGoldExpected?.repeatCount>1
    ?require('./bounty-repeat').physicalPlayMs(action.deferredGoldExpected.repeatCount,duration):duration;
  }}:{}),
  validate:node=>(!validate||validate(node))&&inspect(node).status==='bound'};
}
function project(before,draft,candidate,cards){
 const r=RULES[candidate.action?.cardId]??PARENTS[candidate.action?.cardId];if(!r||r.kind==='spell')return {status:'none'};
 const e=source(before,candidate.action,cid=>cards?.getCard?.(cid,false));if(e.status==='none')return e;
 if(e.status!=='bound'||candidate.cost!==e.cost)return {status:'unsupported',reason:e.reason??'deferred-gold-cost-contradiction'};
 if(['battlecry','choose'].includes(e.kind)&&(!candidate.addBoard||!draft.board.some(b=>id(b)===e.sourceEntityId)))return {status:'unsupported',reason:'deferred-gold-deployment-unmodeled'};
 applyIncome(draft,e);return {status:'known',expected:e};
}
function applyIncome(draft,e){
 const payments=e.payments??[{amount:e.amount,dueIn:e.dueIn}];
 for(const p of payments)schedule(draft,p.amount,p.dueIn,e);
 if(e.choice?.consume){const c=e.choice.consume;draft.board=draft.board.map(b=>id(b)===c.entityId&&b.cardId===c.cardId
  ?{...b,scriptDataNum1:c.after,tags:{...b.tags,TAG_SCRIPT_DATA_NUM_1:c.after}}:b);}
 if(e.consumed.length)draft.trinkets=draft.trinkets.map(t=>e.consumed.some(s=>s.entityId===id(t)&&s.cardId===t.cardId)
  ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
 draft.transitionEvents=[...(draft.transitionEvents||[]),...payments.map(p=>({sourceId:String(e.sourceEntityId),targetId:'player:'+e.context.playerId,
  effectId:'scheduled-gold:'+p.dueIn,phase:'future',lifetime:'scheduled-owner-turn',amount:p.amount,dueIn:p.dueIn,benefit:0,uncertainty:'conditional-payment'}))];
 return true;
}
function capture(state,action,get){
 const ctx=runtime.fromState(state,get);if(!ctx)return null;
 ctx.scheduledGold=require('./scheduled-trinket-income').observe(state);
 const repeatTrinkets=action.deferredGoldExpected?.repeatSources?.filter(s=>s.family==='first-spell-repeat').map(s=>{
  const e=ctx.trinkets.find(e=>id(e)===s.entityId&&e.cardId===s.cardId);
  return e?{id:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,
   firstSpellRepeatState:_reqFirstSpellRepeat().capture(e)}:null;
 })??[];
 const expected=source(ctx,action,get),contract=action.deferredGoldExpected??expected;
 return {context:runtime.observedStamp(state),bank:ctx.scheduledGold,expected,repeatTrinkets,
  bankSchedule:observedBankSchedule(state,contract),
  ...(contract.dueIn===2?{twoTurnInstallation:captureTwoTurnInstallation(state,ctx.scheduledGold)}:{}),
  payment:contract.cost>0?require('./spend-trinket-model').captureGoldPayment(state,action):null};
}
function observeTwoTurnMarkers(state,context){
 const ledger=state.parser.lifeResourceLedger?.(),player=state.humanPlayer?.(),
  slots=_reqDataCurrentScriptSlots();
 if(!ledger||ledger.lost||!player)return [];
 const roots=new Map(ledger.actions.filter(f=>f.type==='PLAY'&&(PARENTS[f.cardId]||RULES[f.cardId]?.dueIn===2)
  &&f.owner===context.playerId&&f.channel==='PowerTaskList'&&f.completed).map(f=>[f.frameId,f]));
 if(!roots.size)return [];
 const markers=[];
 for(const raw of state.entities.values()){
  if(raw.cardId!==TWO_TURN_MARKER||raw.tags.CONTROLLER!==context.playerId||raw.tags.ATTACHED!==player.entityId
   ||raw.tags.ZONE!=='PLAY'||raw.tags.CARDTYPE!=='ENCHANTMENT')continue;
  const birth=raw.zoneTransitions?.find(z=>z.initial&&z.to==='PLAY'&&z.channel==='PowerTaskList'
   &&z.cardId===TWO_TURN_MARKER);
  const root=birth?.causes?.map(c=>roots.get(c.frameId)).find(Boolean);
  if(!root)continue;
  const current=state.currentEntity?.(raw)??raw,amount=slots.read(current,1).value,countdown=slots.read(current,2).value;
  const paid=ledger.events.some(row=>row.entityId===player.entityId&&row.owner===context.playerId
   &&row.gameTurn===context.turn&&row.channel==='PowerTaskList'&&row.sourceWindow?.completed
   &&row.causes?.at(-1)?.entityId===id(raw)&&row.causes.at(-1).cardId===TWO_TURN_MARKER
   &&(['RESOURCES','TEMP_RESOURCES'].includes(row.tag)&&row.value>row.prev||row.tag==='RESOURCES_USED'&&row.value<row.prev));
  if(!paid&&integer(amount)&&amount>0&&[1,2].includes(countdown))
   markers.push({entityId:id(raw),amount,countdown,birthLine:birth.line,sourceFrameId:root.frameId,
    sourceLine:root.line,sourceEntityId:root.entityId,sourceCardId:root.cardId});
 }
 return markers;
}
function captureTwoTurnInstallation(state,bank){
 const ledger=state.parser.lifeResourceLedger?.();
 return ledger&&!ledger.lost?{streamId:ledger.streamId,epoch:ledger.epoch,atLine:state.parser.lineNumber,
  markers:bank?.observedTwoTurnMarkers??[]}:null;
}
function observedBankSchedule(state,e){
 if(e.dueIn!==1)return null;
 const ledger=state.parser.lifeResourceLedger?.(),unit=state.entities.get(e.sourceEntityId);
 if(!ledger||ledger.lost)return null;
 const me=state.humanPlayer(),player=e.context.playerId,turn=e.context.turn,activate=e.kind==='activate',
  leaves=new Set([e.sourceCardId,...(e.payments||[]).map(p=>p.branchCardId)]),
  rows=ledger.events.filter(row=>row.tag==='BACON_PLAYER_EXTRA_GOLD_NEXT_TURN'&&row.entityId===me?.entityId
   &&row.owner===player&&row.channel==='PowerTaskList'&&row.gameTurn===turn),
  spellOpenOk=f=>e.kind==='spell'&&!f.completed&&(!f.unknownReason||f.unknownReason==='new-play-before-resource-frame-closed'),
  candidates=e.kind==='spell'?[...new Map([...ledger.actions,...ledger.frames].map(f=>[f.frameId,f])).values()]:ledger.actions,
  roots=candidates.filter(f=>f.type===(activate?'POWER':'PLAY')&&f.entityId===e.sourceEntityId
   &&f.cardId===e.sourceCardId&&f.owner===player&&f.channel==='PowerTaskList'&&(f.completed||spellOpenOk(f)));
 const casts=roots.flatMap(root=>{
  const allMoves=(unit?.zoneTransitions||[]).filter(z=>z.cardId===e.sourceCardId&&z.channel==='PowerTaskList'
    &&z.causes?.some(f=>f.frameId===root.frameId)&&(state.parser.lineNumber==null||z.line<=state.parser.lineNumber)),
   departure=e.kind==='spell'?allMoves.find(z=>z.from==='PLAY'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(z.to)):null,
   closedAt=root.completed?root.completedAtSource?.line:departure?.line;
  if(!integer(closedAt))return [];
  const within=rows.filter(row=>row.line<=closedAt&&row.causes?.some(f=>f.frameId===root.frameId)),
   first=within[0],last=within.at(-1);
  if(!first||within.some((row,i)=>!row.sourceWindow?.completed||!leaves.has(row.leafCardId)
    ||!integer(row.prev)||!integer(row.value)||row.value<=row.prev||i>0&&row.prev!==within[i-1].value))return [];
  const moves=allMoves.filter(z=>z.line<=closedAt);
  if(!activate&&!moves.some(z=>z.from==='HAND'&&z.to==='PLAY'&&z.line<first.line))return [];
  if(e.kind==='spell'&&(!departure||departure.line<=last.line||!integer(last.sourceWindow?.endLine)
    ||departure.line<last.sourceWindow.endLine||departure.line>closedAt))return [];
  const {RESOURCES:regular,TEMP_RESOURCES:temporary,RESOURCES_USED:spent}=first.resources??{};
  return [{frameId:root.frameId,playLine:root.line,scheduleLine:last.line,sequence:first.sequence,prev:first.prev,value:last.value,
   gold:[regular,temporary,spent].every(integer)?regular+temporary-spent:null}];
 });
 return {mark:ledger.watermark(),line:state.parser.lineNumber,casts,
  lastBoundWrite:rows.findLast(row=>row.causes?.length&&row.value!==row.prev)?.sequence??null};
}
function historicalBankSchedule(a,b,e,beforeGold){
 const p=a.bankSchedule,q=b.bankSchedule;
 if(!p||!q||p.mark.streamId!==q.mark.streamId||p.mark.epoch!==q.mark.epoch)return null;
 const fresh=q.casts.filter(x=>x.playLine>p.line&&x.sequence>p.mark.sequence);
 const [x]=fresh;
 if(fresh.length!==1||x.prev!==a.bank.nextTurnGold||x.value!==x.prev+e.amount)return null;
 if(e.cost===0)return x.gold===beforeGold?x:null;
 const paid=require('./spend-trinket-model').observedGoldPayment(a.payment,b.payment,e);
 return paid?.frameId===x.frameId?x:null;
}
function verifySpellRepeats(e,before,after){
 return e.repeatSources.filter(s=>s.family==='first-spell-repeat').every((s,i)=>
  _reqFirstSpellRepeat().verify(s,before.repeatTrinkets?.[i],after.repeatTrinkets?.[i],e.context.playerId));
}
function validate(state,action,get){return !action.forecastOnly&&!action.deferredSubOptionCardId&&equal(capture(state,action,get)?.expected,action.deferredGoldExpected);}
function verify(action,before,after){
 const e=action.deferredGoldExpected,a=before.deferredGoldProof,b=after.deferredGoldProof;
 if(e?.schema!=='deferred-gold-primary/v1'||!a||!b||!equal(a.expected,e)||!equal(a.context,e.context)||!equal(b.context,e.context)
  ||!integer(a.bank?.nextTurnGold)||e.dueIn!==1||a.bank.playerEntityId!==b.bank?.playerEntityId)return false;
 if(!verifySpellRepeats(e,a,b))return false;
 const historical=historicalBankSchedule(a,b,e,before.gold),
  boundWrite=b.bankSchedule?.lastBoundWrite>a.bankSchedule?.mark.sequence,
  immediate=!boundWrite&&b.bank.nextTurnGold===a.bank.nextTurnGold+e.amount&&after.gold===before.gold-e.cost;
 if(!immediate&&!historical)return false;
 const source=before.entity,next=after.entity;
 if(source?.id!==e.sourceEntityId||source.cardId!==e.sourceCardId||source.controller!==e.context.playerId)return false;
 if(!historical&&(next?.id!==source.id||next.cardId!==source.cardId||next.controller!==source.controller
  ||['battlecry','choose'].includes(e.kind)&&(source.zone!=='HAND'||next.zone!=='PLAY')
  ||e.kind==='spell'&&(source.zone!=='HAND'||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(next.zone))
  ||e.kind==='activate'&&(source.zone!=='PLAY'||next.zone!=='PLAY')))return false;
 action.deferredGoldReceipt={status:'scheduled-counter-confirmed',amount:e.amount,dueIn:e.dueIn,repeatCount:e.repeatCount,currentGoldGain:0,
  futureIncomeConfirmed:false,scope:'scheduling only; next-turn spendable payment unconfirmed',
  ...(historical?{scheduleLine:historical.scheduleLine,sourcePlayLine:historical.playLine}:{})};
 return true;
}
function verifyPendingPrefix(action,before,after){
 const e=action.deferredGoldExpected,a=before.deferredGoldProof,b=after.deferredGoldProof,s=before.entity,n=after.entity;
 if(e?.schema!=='deferred-gold-primary/v1'||e.dueIn!==2||e.choice?.forecast||!a||!b||!equal(a.expected,e)
  ||!equal(a.context,e.context)||!equal(b.context,e.context)||after.gold!==before.gold-e.cost||!verifySpellRepeats(e,a,b)
  ||s?.id!==e.sourceEntityId||s.cardId!==e.sourceCardId||s.controller!==e.context.playerId||s.zone!=='HAND'
  ||n?.id!==s.id||n.cardId!==s.cardId||n.controller!==s.controller
  ||(e.kind==='choose'?n.zone!=='PLAY':e.kind!=='spell'||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(n.zone)))return false;
 const payments=e.payments??[{amount:e.amount,dueIn:e.dueIn}],near=payments.filter(p=>p.dueIn===1).reduce((v,p)=>v+p.amount,0);
 if(near&&(!integer(a.bank?.nextTurnGold)||b.bank?.nextTurnGold!==a.bank.nextTurnGold+near
  ||a.bank.playerEntityId!==b.bank.playerEntityId))return false;
 const start=a.twoTurnInstallation,finish=b.twoTurnInstallation,
  far=payments.filter(p=>p.dueIn===2).reduce((v,p)=>v+p.amount,0);
 const markers=start&&finish&&start.streamId===finish.streamId&&start.epoch===finish.epoch
  ?finish.markers.filter(m=>m.birthLine>start.atLine&&m.sourceLine>start.atLine&&m.countdown===2
   &&m.sourceEntityId===e.sourceEntityId&&m.sourceCardId===e.sourceCardId):[];
 if(markers.length&&markers.reduce((sum,m)=>sum+m.amount,0)===far){
  action.deferredGoldReceipt={status:'two-turn-marker-installed',currentPrefixConfirmed:true,schedulingConfirmed:true,
   repeatCount:e.repeatCount,observedNextTurnAmount:near,observedTwoTurnAmount:far,markers,currentGoldGain:0,
   futureIncomeConfirmed:false,scope:'source-bound marker installed; spendable payment requires future gold delta'};
  return true;
 }
 action.deferredGoldReceipt={status:'two-turn-pending-unmodeled',currentPrefixConfirmed:true,schedulingConfirmed:false,
  repeatCount:e.repeatCount,
  observedNextTurnAmount:near,unobservedTwoTurnAmount:far,
  futureIncomeConfirmed:false,scope:'physical source used; two-turn scheduling and payment still unknown'};
 return true;
}
function buildParentCandidates({brain,ctx,state,legal,prospective=[],includeOwned=true,durationMs=1600}){
 const out=[],get=cid=>brain.card(cid);
 for(const entity of [...(includeOwned?ctx.hand:[]),...prospective]){
  if(!PARENTS[entity.cardId])continue;
  const raw=state.parser.options?.list.find(o=>o.entityId===id(entity)),live=legal.find(a=>a.kind==='play'&&a.entityId===id(entity)),
   liveAction=live??{kind:'play',entityId:id(entity),cardId:entity.cardId},variants=[],future=prospective.includes(entity),
   action=future||raw?.error==='REQ_MINION_CAP'?{...liveAction,forecastOnly:true}:liveAction,
   modeled=future?{...entity,tags:{...entity.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}}:entity,
   view=future?{...ctx,hand:[...ctx.hand,modeled]}:ctx;
  const both=source(view,action,get);
  if(both.status==='bound'&&both.choice?.mode==='both')variants.push(action);
  else if(!future&&raw?.error==='NONE')for(const [position,sub]of (raw.subOptions||[]).entries()){
   if(sub.error!=='NONE'||![entity.cardId+'t',entity.cardId+'t2'].includes(sub.cardId))continue;
   variants.push({...action,subOptionIndex:sub.index,subOptionCardId:sub.cardId,
    subOptionPosition:position,subOptionCount:raw.subOptions.length});
  }
  else if(future||raw?.error==='REQ_MINION_CAP')for(const branch of ['t','t2'])
   variants.push({...action,deferredSubOptionCardId:entity.cardId+branch});
  for(const a of variants){
   const expected=source(view,a,get);if(expected.status!=='bound')continue;
   out.push({action:{...a,reason:expected.choice.mode==='both'?'打出格蕾丝，分别保留下回合及两回合后的收入'
      :expected.dueIn===1?'打出格蕾丝，选择下回合兑现收入':'打出格蕾丝，选择两回合后较多收入'},
    cost:0,handEntity:id(entity),addBoard:modeled,utility:0,terminal:!!a.deferredSubOptionCardId,
    ...(a.deferredSubOptionCardId?{modelBoundary:'choose-one-needs-fresh-owned-options'}:{}),durationMs});
  }
 }
 return out;
}
function resolveForecast(action,state,live){
 const ctx=state.recruitContextForActivation?.(),get=state.cardFor,expected=action.deferredGoldExpected;
 if(!PARENTS[action.cardId]||!ctx||typeof get!=='function'||!expected)return null;
 const wanted=action.deferredSubOptionCardId??action.subOptionCardId??expected.choice?.branchCardId,
  branch=wanted?live.subOptions?.find(b=>b.cardId===wanted):null;
 if(wanted&&!branch)return null;
 const {deferredSubOptionCardId,forecastOnly,deferredGoldExpected,subOptionIndex,subOptionCardId,
  subOptionPosition,subOptionCount,...prior}=action,
  selected={...prior,...live,...(branch?{subOptionIndex:branch.index,subOptionCardId:branch.cardId,
   subOptionPosition:live.subOptions.indexOf(branch),subOptionCount:live.subOptions.length}:{})},
  current=source(ctx,selected,get),semantic=e=>({sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,payments:e.payments,
   choice:{mode:e.choice.mode,branches:e.choice.branches,consume:e.choice.consume,enchant:e.choice.enchant}});
 if(current.status!=='bound'||!equal(semantic(current),semantic(expected)))return null;
 return {...selected,deferredGoldExpected:current,basedOnRevision:state.optionsSeq,
  reason:'购买或腾场已确认；按当前真实抉择分支重新绑定延迟收入'};
}
module.exports={RULES,PARENTS,COMBAT_DEATHRATTLE_IDS,TWO_TURN_MARKER,observeTwoTurnMarkers,definition,profile,source,schedule,applyIncome,projectSpell,decorate,project,capture,validate,verify,verifyPendingPrefix,buildParentCandidates,resolveForecast};
