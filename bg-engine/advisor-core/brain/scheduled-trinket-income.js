'use strict';
const _reqDeferredGoldPrimary = () => require('./deferred-gold-primary');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
// Conditional economy, never spendable gold. Current cohorts/counters and the
// existing finite horizon own this forecast; no future shop or combat invented.
const catalog=require('../data/card-catalog.json'),integer=n=>Number.isSafeInteger(n)&&n>=0,
 id=e=>e?.entityId??e?.id,plain=t=>String(t??'').replace(/<[^>]*>|\s/g,'');
const SALE_BANK='TB_BaconShop_HP_008',IRONFORGE='BG20_HERO_283p_t2',runtime=require('./spell-runtime-context'),globe=require('./trinket-specialists').azerothGlobe,
 equal=require('node:util').isDeepStrictEqual;
const NEXT_TURN_BANK='BACON_PLAYER_EXTRA_GOLD_NEXT_TURN';
const isRecruitOpening=step=>step==='MAIN_READY'||step==='MAIN_START_TRIGGERS';
const RULES=Object.freeze({
 [globe.ID]:{dbf:112001,kind:'fixed',slot:2,damage:0,acquisition:false,cadence:globe.cadence},
 BG32_MagicItem_428:{dbf:112075,kind:'fixed',gold:10,delay:2,countdownSlot:1,damage:0,acquisition:false,once:true},
 BG24_Reward_361:{dbf:97442,kind:'fixed',slot:1,damage:0,acquisition:false,sourceType:'quest',once:true,grows:true},
 BG32_MagicItem_823:{dbf:121034,kind:'fixed',gold:2,damage:2,acquisition:true},
 BG36_MagicItem_220:{dbf:133696,kind:'types',gold:1,damage:0,acquisition:false},
 BG36_MagicItem_424:{dbf:134640,kind:'golden',slot:1,damage:0,acquisition:true},
});
const MINION_RULES=Object.freeze({
 BG26_812:{gold:2,pirateThreshold:3},BG26_812_G:{gold:4,pirateThreshold:3},
 BG32_232:{gold:1,perGolden:true},BG32_232_G:{gold:2,perGolden:true},
});
const scheduledEntities=ctx=>[...ctx.trinkets||[],...ctx.questRewardEntities||[],
 ...(ctx.heroPowers||[]).filter(e=>e.cardId===IRONFORGE)];
// Attribute only deposits still present in the observed balance. An
// intervening debit leaves the earlier contributions unassigned.
function bankDeposits(state,playerEntityId,context,total,{fromTurn=context.turn,beforeSequence=Infinity}={}){
 if(!total)return [];
 const ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger||ledger.lost)return [];
 const {RULES:rules,TWO_TURN_MARKER}=_reqDeferredGoldPrimary(),deposits=[];
 let balance=total;
 for(let i=ledger.events.length-1;i>=0&&balance>0;i--){
  const row=ledger.events[i];
  if(row.tag!==NEXT_TURN_BANK||row.entityId!==playerEntityId||row.owner!==context.playerId
   ||row.channel!=='PowerTaskList'||row.gameTurn===null||row.sequence>=beforeSequence)continue;
  if(row.gameTurn<fromTurn)break;
  if(row.gameTurn>context.turn)continue;
  if(row.value!==balance||!integer(row.prev)||row.prev>balance)break;
  const amount=balance-row.prev,source=row.causes?.at(-1),rule=rules[source?.cardId];
  const buskerFrame=!rule?.combatDeathrattle||source.type==='POWER'
   ||source.type==='TRIGGER'&&source.triggerKeyword==='DEATHRATTLE';
  if(amount&&buskerFrame&&(rule&&(rule.dueIn??1)===1||source?.cardId===TWO_TURN_MARKER)&&source.owner===context.playerId&&source.channel===row.channel
   &&row.sourceWindow?.completed&&source.frameId===row.sourceWindow.frameId)
   deposits.push({sourceEntityId:source.entityId,cardId:source.cardId,amount,line:row.line,turn:row.gameTurn,
    trigger:source.triggerKeyword==='DEATHRATTLE'?'deathrattle':source.type==='POWER'?rule?.kind??null:null});
  balance=row.prev;
 }
 return deposits.reverse();
}
function observe(state){
 const me=state.humanPlayer?.(),e=state.entities?.get(me?.entityId),context=runtime.observedSourceStamp(state),
  step=state.entities?.get(state.parser?.gameEntityId)?.tags?.STEP;
 if(!e||!context||e.tags?.CARDTYPE!=='PLAYER'||e.tags.PLAYER_ID!==context.playerId)return null;
 if(context.phase!=='recruit'&&(context.turn%2!==1||!isRecruitOpening(step)))return null;
 const current=_reqDataCurrentVisibleState(),complete=e.tagSnapshot?.complete===true&&e.tagSnapshot.kind==='player',unknown=[];
 const read=tag=>{
  if(integer(e.tags[tag])&&current.currentTag(e,tag))return e.tags[tag];
  // The same complete-own-player zero-default protocol used by current
  // RESOURCES. A partial read, hidden or stale explicit tag stays unknown.
  if(!Object.hasOwn(e.tags,tag)&&complete&&!Object.hasOwn(e.tagSnapshot,'hiddenAt'))return 0;
  unknown.push(tag);return null;
 };
 const nextTurnGold=read(NEXT_TURN_BANK),deposits=bankDeposits(state,id(e),context,nextTurnGold),
  twoTurnMarkers=_reqDeferredGoldPrimary().observeTwoTurnMarkers(state,context);
 return {schema:'scheduled-gold/v1',context,playerEntityId:id(e),nextTurnGold,
  overdrawnGold:read('BACON_PLAYER_OVERDRAWN_GOLD_NEXT_TURN'),projected:[],unknown,
  ...(deposits.length?{observedDeposits:deposits}:{}),
  ...(twoTurnMarkers.length?{observedTwoTurnMarkers:twoTurnMarkers}:{}),
  combatOutcomePending:require('./combat-outcome-income').observe(state)};
}
function currentBank(ctx){
 const stamp=runtime.stamp(ctx),bank=ctx.scheduledGold;
 return stamp&&bank?.schema==='scheduled-gold/v1'&&equal(bank.context,stamp)?bank:null;
}
function bankAmounts(bank){
 const projected=(bank?.projected||[]).filter(entry=>integer(entry.amount)&&[1,2].includes(entry.dueIn)),
  included=projected.filter(entry=>entry.dueIn===1&&entry.includedInBank).reduce((sum,entry)=>sum+entry.amount,0);
 return {observed:integer(bank?.nextTurnGold)&&bank.nextTurnGold>=included?bank.nextTurnGold-included:null,projected};
}
const scheduledIncomeRound=ctx=>ctx.flags?.projectedScheduledIncomeRound
 ??(Number.isSafeInteger(ctx.round)?ctx.round:Number.isSafeInteger(ctx.turn)?Math.ceil(ctx.turn/2):null);
// One-round affordability estimate. A paid bank is credited on the
// temporary axis after the regular grant, so the regular cap applies first.
function openingBudget(ctx,cardFor){
 const regular=require('./economy-investment').nextRecruitBaseGold(ctx),bank=currentBank(ctx),
  scheduled=bankAmounts(bank).observed,
  overdraft=integer(bank?.overdrawnGold)?bank.overdrawnGold:null,
  bankComplete=scheduled!==null&&overdraft!==null,creditedBank=bankComplete?scheduled:0,
  budget={gold:regular===null?null:Math.max(0,regular+creditedBank-(overdraft??0)),
   regular,scheduled,overdraft,bankComplete};
 if(!cardFor||regular===null)return budget;
 const events=forecast(ctx,{cardFor,horizon:1}).events,
  opening=events.filter(event=>event.available&&event.futureTurn===1
  &&event.nominalGold>0&&(RULES[event.cardId]||['minion-opening-income','magnetic-start-income','projected-deferred-gold',
   'observed-two-turn-marker','stored-sale-coins','flight-income'].includes(event.kind)));
 const sources=opening.map(event=>({sourceEntityId:event.sourceEntityId,cardId:event.cardId,amount:event.nominalGold,
  overlapsBank:!!RULES[event.cardId]?.delay||event.kind==='observed-two-turn-marker',...(event.damage?{damage:event.damage}:{})}));
 for(const effect of ctx.flags?.projectedOpeningDiscardIncome||[]){
  sources.push({sourceEntityId:effect.sourceEntityId,cardId:effect.sourceCardId,amount:effect.gold,overlapsBank:false});
 }
 if(!sources.length)return budget;
 // Start triggers pay independently of the player's stored counter. The
 // delayed map may already be represented in that counter.
 const delayed=sources.filter(source=>source.overlapsBank).reduce((sum,source)=>sum+source.amount,0),
  direct=sources.filter(source=>!source.overlapsBank).reduce((sum,source)=>sum+source.amount,0),
  overlap=events.find(event=>event.kind==='observed-player-future-gold')?.possibleBankOverlap??0;
 return {...budget,conditionalGold:Math.max(0,regular+creditedBank+delayed+direct-Math.min(creditedBank,overlap)-(overdraft??0)),
  conditionalIncome:{sources,directGold:direct,delayedGold:delayed,
   scope:'next recruit if sources are retained and the player survives; delayed bank overlap unassigned',
   actualGainConfirmed:false}};
}
function nextRecruitBudget(ctx,{cardFor,endTurnState}={}){
 if(!endTurnState)return openingBudget(ctx,cardFor);
 const projected=openingBudget({...ctx,...endTurnState},cardFor);
 const conditionalGold=projected.conditionalGold??projected.gold;
 if(conditionalGold===null)return openingBudget(ctx,cardFor);
 return {...openingBudget(ctx),conditionalGold,
  ...(projected.conditionalIncome?{conditionalIncome:projected.conditionalIncome}:{}),
  endTurnBudget:{regular:projected.regular,scheduled:projected.scheduled,overdraft:projected.overdraft,actualGainConfirmed:false}};
}
function projectNextRecruitEconomy(ctx,{cardFor}={}){
 const opening=nextRecruitBudget(ctx,{cardFor}),bank=currentBank(ctx),knownCap=Number.isSafeInteger(ctx.goldCap),
  round=scheduledIncomeRound(ctx),saleBank=currentSaleBank(ctx,cardFor);
 // Only a detached next-recruit shadow consumes opening credits. Rebase
 // still-pending deposits before newly played income can be scheduled.
 const scheduledGold=bank?{...bank,nextTurnGold:opening.bankComplete?0:null,overdrawnGold:opening.bankComplete?0:null,
  observedDeposits:[],combatOutcomePending:[],
  ...(bank.observedTwoTurnMarkers?.length?{observedTwoTurnMarkers:bank.observedTwoTurnMarkers.filter(m=>m.countdown>1)
   .map(m=>({...m,countdown:m.countdown-1}))}:{}),
  projected:bankAmounts(bank).projected.filter(e=>e.dueIn>1)
   .map(({includedInBank,...entry})=>({...entry,dueIn:entry.dueIn-1}))}:null;
 const timers=scheduledEntities(ctx).flatMap(e=>{
  const rule=RULES[e.cardId];
  if(!cardFor||(!rule?.delay&&!rule?.cadence&&e.cardId!==IRONFORGE))return [];
  const source=readSource(e,ctx,cardFor);
  if(source.reason)return [];
  // A recurring gold timer re-arms on payment. Any simultaneous Discover
  // remains a separate client choice, so this projection changes no hand.
  const dueIn=source.exhausted?0:source.cadence&&source.dueIn===1?source.cadence:source.dueIn-1;
  return [[id(e),{cardId:e.cardId,dueIn}]];
 });
 const damage=(opening.conditionalIncome?.sources||[]).reduce((sum,source)=>sum+(source.damage??0),0),
  payment=damage&&require('./life-payment').plan({rawHealth:ctx.rawHealth,armor:ctx.armor,price:damage}),
  {projectedOpeningDiscardIncome,...flags}=ctx.flags||{},
  projected={...ctx,gold:opening.bankComplete&&knownCap?opening.conditionalGold??opening.gold:null,scheduledGold,
   flags:{...flags,...(timers.length?{projectedScheduledIncomeTimers:Object.fromEntries(timers)}:{}),
    ...(saleBank.status==='bound'?{projectedSaleBank:{...saleBank,stored:0}}:{}),
    ...(round!=null?{projectedScheduledIncomeRound:round+1}:{})},
   ...(knownCap&&Number.isSafeInteger(opening.regular)?{projectedRecruitBaseGold:opening.regular}:{})};
 if(damage){
  projected.health=ctx.health-damage;
  projected.rawHealth=payment?.allowed?payment.afterRawHealth:null;
  projected.armor=payment?.allowed?payment.afterArmor:null;
  if(payment?.allowed&&payment.healthPaid)require('./life-payment').applyHealthThreshold(projected,ctx);
 }
 return projected;
}
// The applied system block transfers the player's aggregate bank to actual
// TEMP_RESOURCES before clearing it. Reuse the existing bounded event stream;
// the paid total and its surviving, directly observed deposits are separate.
function payment(state){
 const context=runtime.observedSourceStamp(state),me=state.humanPlayer?.(),ledger=state.parser?.lifeResourceLedger?.(),
  unknown=reason=>({schema:'scheduled-income-payment/v1',status:'unobserved',reason,context,
   actualGainConfirmed:false,trainingLabel:false});
 if(!context||context.turn%2!==1||!me||!ledger||ledger.lost)return unknown(ledger?.lost??'scheduled-income-current-stream-unobserved');
 const rows=ledger.events.filter(e=>e.entityId===me.entityId&&e.owner===context.playerId&&e.gameTurn===context.turn
  &&e.channel==='PowerTaskList'&&isRecruitOpening(e.gameStep)),
  resets=rows.filter(e=>e.tag===NEXT_TURN_BANK&&integer(e.prev)&&e.prev>0&&e.value===0);
 if(resets.length!==1)return unknown('scheduled-income-unique-reset-unobserved');
 const reset=resets[0],source=reset.causes?.findLast(f=>f.type==='TRIGGER'&&f.cardId==='TB_BaconShop_8P_PlayerE'
  &&f.owner===context.playerId&&f.channel==='PowerTaskList'&&integer(f.line)&&f.line<=reset.line);
 if(!source)return unknown('scheduled-income-applied-transfer-source-unobserved');
 const sameBlock=e=>e.causes?.some(f=>f.frameId===source.frameId&&f.line===source.line&&f.cardId===source.cardId
  &&f.entityId===source.entityId&&f.owner===source.owner&&f.channel===source.channel),
  resourceRows=rows.filter(e=>sameBlock(e)&&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(e.tag)),
  credits=resourceRows.filter(e=>e.tag==='TEMP_RESOURCES'&&integer(e.prev)&&integer(e.value)&&e.value>e.prev);
 if(credits.length!==1||resourceRows.some(e=>e!==credits[0]&&e.prev!==e.value))
  return unknown('scheduled-income-transfer-resource-chain-unobserved-or-mixed');
 const credit=credits[0],r=credit.resources,
  known=r&&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].every(k=>integer(r[k]));
 if(reset.sourceWindow?.completed!==true||credit.sourceWindow?.completed!==true)
  return unknown('scheduled-income-transfer-window-unclosed');
 if(!known||credit.sequence>=reset.sequence||r.TEMP_RESOURCES!==credit.value)
  return unknown('scheduled-income-transfer-current-gold-unobserved');
 const beforeGold=r.RESOURCES+credit.prev-r.RESOURCES_USED,afterGold=r.RESOURCES+r.TEMP_RESOURCES-r.RESOURCES_USED,
  gain=afterGold-beforeGold,confirmed=gain===reset.prev;
 if(beforeGold<0||afterGold<0)return unknown('scheduled-income-transfer-negative-current-gold');
 const deposits=confirmed?bankDeposits(state,me.entityId,context,reset.prev,
  {fromTurn:context.turn-2,beforeSequence:reset.sequence}):[],
  attributedGold=deposits.reduce((sum,row)=>sum+row.amount,0);
 return {schema:'scheduled-income-payment/v1',status:confirmed?'observed-aggregate-payment':'counter-reset-resource-change-unreconciled',
  context:{...context,phase:'recruit'},playerEntityId:me.entityId,nominalGold:reset.prev,observedCurrentGoldGain:gain,
  goldBeforeTransfer:beforeGold,goldAfterTransfer:afterGold,maxResources:integer(r.MAXRESOURCES)?r.MAXRESOURCES:null,
  ordinaryGoldCap:require('./economy-investment').observedGoldCap(state,{throughLine:credit.line}),
  ordinaryGold:r.RESOURCES,temporaryGoldBefore:credit.prev,temporaryGoldAfter:credit.value,
  source:{entityId:source.entityId,cardId:source.cardId,line:source.line,frameId:source.frameId},
  evidence:{streamId:ledger.streamId,epoch:ledger.epoch,credit:structuredClone(credit),reset:structuredClone(reset)},
  ...(confirmed?{depositAttribution:{deposits,attributedGold,unassignedGold:gain-attributedGold}}:{}),
  attribution:'aggregate-player-bank; only matched deposits attributed to sources',actualGainConfirmed:confirmed,trainingLabel:false};
}
// Actual own-start credits use the same bounded applied resource stream. A
// leaf effect ID attributes inherited grants; a natural carrier alone only
// proves that carrier's aggregate credit, never each magnetic layer's share.
function magneticPayments(state,{scheduled=false,sourceCardIds=[]}={}){
 const context=runtime.observedSourceStamp(state),me=state.humanPlayer?.(),ledger=state.parser?.lifeResourceLedger?.();
 if(!context||!me||!ledger||ledger.lost)return [];
 const bodies=new Set(['BG26_147','BG26_147_G']),groups=new Map(),openingDiscard=require('./opening-discard-income');
 const {TWO_TURN_MARKER}=_reqDeferredGoldPrimary();
 for(const row of ledger.events){
  const source=row.causes?.at(-1),r=row.resources,
   scheduledSource=RULES[source?.cardId]||MINION_RULES[source?.cardId]||openingDiscard.supports(source)
    ||source?.cardId===IRONFORGE||source?.cardId===TWO_TURN_MARKER||sourceCardIds.includes(source?.cardId);
  if(row.entityId!==me.entityId||row.owner!==context.playerId||row.gameTurn!==context.turn
   ||row.channel!=='PowerTaskList'||!['MAIN_READY','MAIN_START_TRIGGERS'].includes(row.gameStep)
    &&!(scheduled&&RULES[source?.cardId]?.acquisition&&row.gameStep==='MAIN_ACTION')
   ||!['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(row.tag)
   ||!integer(row.prev)||!integer(row.value)||row.sourceWindow?.completed!==true
   ||source?.type!=='TRIGGER'||source.owner!==context.playerId||source.channel!=='PowerTaskList'
   ||(scheduled?!scheduledSource
    :!(source.effectCardId==='BG26_147e'||bodies.has(source.effectCardId)
     ||bodies.has(source.cardId)&&!catalog.records[source.effectCardId]||source.magneticIncome))
   ||!r||!['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].every(k=>integer(r[k])))continue;
  const key=[ledger.streamId,ledger.epoch,context.turn,source.frameId].join(':'),
   gain=row.tag==='RESOURCES_USED'?row.prev-row.value:row.value-row.prev,
   entry=groups.get(key)??{schema:scheduled?'current-trigger-income-payment/v1':'magnetic-start-income-payment/v1',status:'observed-source-resource-change',context,
    observationId:(scheduled?'source-income:':'magnetic-income:')+key,source:structuredClone(source),observedCurrentGoldGain:0,
    evidence:{streamId:ledger.streamId,epoch:ledger.epoch,credits:[]},actualGainConfirmed:true,trainingLabel:false,
    attribution:scheduled?'closed-leaf-source-player-gold-delta; entitlement and improvement unassigned'
     :source.effectCardId==='BG26_147e'?'explicit-inherited-effect'
      :source.magneticIncome?'carrier-inherited-total; layer shares unassigned':'carrier-total; layer shares unassigned',
    scope:(scheduled?'applied own-start/acquisition':'applied own-start')+' player gold delta; not certification of full expected payout or future income'};
  entry.observedCurrentGoldGain+=gain;entry.evidence.credits.push(structuredClone(row));groups.set(key,entry);
 }
 if(scheduled)for(const entry of groups.values()){
  if(openingDiscard.supports(entry.source))entry.discard=openingDiscard.observedDiscard(state,entry.source);
  const raw=state.entities.get(entry.source.entityId),e=raw&&(state.currentEntity?.(raw)??raw);
  entry.sourceAtRecord=e?.cardId===entry.source.cardId?{entityId:e.id,cardId:e.cardId,
   slots:Array.from({length:6},(_,i)=>_reqDataCurrentScriptSlots().read(e,i+1).value),
   scope:'current feedback read, not the pre-trigger amount or an improvement formula'}:null;
 }
 return [...groups.values()].filter(e=>e.observedCurrentGoldGain>0);
}
const sourceIncomePayments=(state,{sourceCardIds=[]}={})=>magneticPayments(state,{scheduled:true,sourceCardIds});
function definition(cardId,c){
 if(cardId===globe.ID)return globe.definition(c);
 const r=RULES[cardId],f=catalog.records[cardId];return !!r&&c?.id===cardId&&c.dbfId===r.dbf
  &&c.type===(r.sourceType==='quest'?'Battleground_quest_reward':'Battleground_trinket')&&c.set==='Battlegrounds'&&plain(c.text)===plain(f.printed.templateText)
  &&(r.sourceType==='quest'||c.spellSchool===(f.printed.rawTags.SPELL_SCHOOL===11?'LESSER_TRINKET':'GREATER_TRINKET'));
}
function currentBoard(ctx){
 return (ctx.board||[]).every(e=>e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION');
}
function minionDefinition(cardId,dbfId,type,text){
 const f=catalog.records[cardId];
 return MINION_RULES[cardId]&&f.identity.dbfId===dbfId&&type==='MINION'
  &&plain(text)===plain(f.printed.templateText)?MINION_RULES[cardId]:null;
}
function minionOpeningIncome(source,ctx,cardFor,forms){
 const card=cardFor(source.cardId),form=forms.find(m=>m.id===id(source)),
  marker=form?cardFor(form.normalCardId):card,
  observed=minionDefinition(source.cardId,card?.dbfId,card?.type?.toUpperCase(),card?.text),
  rule=minionDefinition(marker?.id,marker?.dbfId,marker?.type?.toUpperCase(),marker?.text),
  activity=require('../data/current-activity'),dormant=e=>activity.read(e,'DORMANT').value;
 if(!observed||!rule||!currentBoard(ctx)||activity.read(source,'SILENCED').value!==false||dormant(source)!==false)
  return {reason:'opening-minion-source-unbound:'+source.cardId};
 let count=0,unknownCount=0;
 for(const e of ctx.board){
  const inactive=dormant(e);
  if(inactive===true)continue;
  const temporary=forms.some(m=>m.id===id(e));
  const matches=rule.perGolden?temporary?false:require('./copy-eligibility').copyEligibility(e,cardFor).golden:
   require('../data/current-effective-races').read(e,ctx,cardFor)?.races.some(type=>type==='PIRATE'||type==='ALL');
  if(matches===true&&inactive===false)count++;
  else if(matches!==false)unknownCount++;
 }
 const bonus=rule.perGolden?count:Number(count>=rule.pirateThreshold),
  exact=unknownCount===0||(!rule.perGolden&&(bonus===1||count+unknownCount<rule.pirateThreshold));
 return {sourceEntityId:id(source),cardId:source.cardId,kind:'minion-opening-income',
  gold:rule.gold*(1+bonus),damage:0,acquisition:false,cohortExact:exact,
  countBasis:exact?'retained-opening-cohort':'known-retained-opening-cohort-lower-bound'};
}
function typeCount(ctx,cardFor){
 if(!currentBoard(ctx))return null;if(!ctx.board.length)return {value:0,exact:true,unknownEntityIds:[]};
 const api=require('./sdk-end-turn').sdk(ctx);if(!api.pinned)return null;
 const effective=new Map(),unknownEntityIds=[];
 for(const e of ctx.board){
  const view=require('../data/current-effective-races').read(e,ctx,cardFor);
  if(!view){unknownEntityIds.push(id(e));continue;}
  const races=view.races.map(r=>api.utils.getRaceEnum(r));
  if(races.some(r=>!integer(r))){unknownEntityIds.push(id(e));continue;}
  effective.set(id(e),races);
 }
 // Reuse the pinned menagerie matching algorithm, including dual/ALL types.
 // Only its type reader is supplied with already resolved current observations.
 const original=api.utils.getEffectiveTribesForEntity,pick=api.random.pickRandom,shuffle=api.random.shuffleArray;
 api.utils.getEffectiveTribesForEntity=(e,...args)=>effective.get(e.entityId)??original(e,...args);
 // Only cardinality is read. Deterministic valid representatives avoid
 // consuming the combat/search random stream during repeated value queries.
 api.random.pickRandom=pool=>pool?.[0];api.random.shuffleArray=values=>[...values];
 try{return {value:api.utils.getMinionsOfDifferentTypes(ctx.board.filter(e=>effective.has(id(e))).map(e=>({entityId:id(e),cardId:e.cardId,
  health:e.tags.HEALTH,maxHealth:e.tags.HEALTH,definitelyDead:e.tags.HEALTH===0})),{trinkets:[]},
  {allCards:{getCard:cardFor},anomalies:[]}).length,exact:unknownEntityIds.length===0,unknownEntityIds};}
 finally{api.utils.getEffectiveTribesForEntity=original;api.random.pickRandom=pick;api.random.shuffleArray=shuffle;}
}
function goldenCount(ctx,cardFor){
 if(!currentBoard(ctx))return null;let count=0;
 for(const e of ctx.board){const r=require('./copy-eligibility').copyEligibility(e,cardFor);
  if(r.golden==null)return null;if(r.golden)count++;}
 return count;
}
function readSource(e,ctx,cardFor,{offer=false,counts={}}={}){
 const cardId=e?.cardId??(typeof e?.id==='string'?e.id:null),r=RULES[cardId];
 const timer=!offer&&ctx.flags?.projectedScheduledIncomeTimers?.[id(e)];
 if(cardId===IRONFORGE&&!offer){
  const flight=require('./hero-resource-plan').flightStageBinding(ctx,e,{getCard:cardFor}),
   dueIn=timer?.cardId===cardId?timer.dueIn:flight?.remainingTurns;
  if(!integer(id(e))||id(e)===0||!flight||!integer(dueIn)||dueIn>flight.printedCountdownTurns)
   return {reason:'scheduled-flight-income-countdown-unobserved'};
  if(dueIn===0)return {exhausted:true};
  return {sourceEntityId:id(e),cardId,kind:'flight-income',gold:flight.nominalGold,damage:0,acquisition:false,once:true,dueIn};
 }
 const c=cardFor(cardId);
 if(!r||!definition(cardId,c))return {reason:'scheduled-income-definition-unbound'};
 if(!offer&&(e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'
  ||(r.sourceType==='quest'?!_reqDataCurrentVisibleState().visible(e,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})
   :e.tags.CARDTYPE!=='BATTLEGROUND_TRINKET'||e.tags.BACON_TRINKET!==1)
  ||!integer(id(e))||id(e)===0))return {reason:'scheduled-income-current-source-unbound'};
 const dueIn=r.delay?(offer?r.delay:timer?.cardId===cardId?timer.dueIn:_reqDataCurrentScriptSlots().read(e,r.countdownSlot).value)
  :r.cadence?(offer?r.cadence:timer?.cardId===cardId?timer.dueIn:globe.countdown(e,ctx.playerId,c)):null;
 if(r.delay&&dueIn===0)return {exhausted:true};
 if(r.delay&&(!integer(dueIn)||dueIn>r.delay))return {reason:'scheduled-income-current-countdown-unobserved'};
 if(r.cadence&&!(dueIn>0))return {reason:'scheduled-income-current-countdown-unobserved'};
 let per=r.gold;
 if(r.slot){
  if(r.sourceType==='quest'||r.cadence&&!offer)per=_reqDataCurrentScriptSlots().read(e,r.slot).value;
  else{
   const tag='TAG_SCRIPT_DATA_NUM_'+r.slot,flat='scriptDataNum'+r.slot,tagged=Object.hasOwn(e.tags||{},tag),flattened=Object.hasOwn(e,flat);
   if(tagged&&flattened&&e.tags[tag]!==e[flat])return {reason:'scheduled-income-counter-conflict'};
   per=tagged?e.tags[tag]:flattened?e[flat]:offer?c.tags?.[tag]:null;
  }
  if(!integer(per))return {reason:'scheduled-income-current-amount-unobserved'};
 }
 let count=1,typeView=null;
 if(r.kind==='types'){typeView=counts.types??=(typeCount(ctx,cardFor));count=typeView?.value;}
 if(r.kind==='golden')count=counts.golden??=(goldenCount(ctx,cardFor));
 if(!integer(count))return {reason:'scheduled-income-current-cohort-unobserved'};
 const temporary=r.kind==='golden'?require('./golden-hammer').temporaryForms(ctx).length:0;
 return {sourceEntityId:integer(id(e))?id(e):null,cardId,kind:r.kind,gold:per*count,perUnit:per,count,
  ...(r.cadence?{cadence:r.cadence,dueIn}:{}),
  ...(r.delay?{dueIn}:{}),
  ...(r.once?{once:true}:{}),...(r.grows?{improvementUnobserved:true,amountBasis:'current-owned-amount-only; no assumed future increment'}:{}),
  ...(temporary?{goldAtNextTurnStart:per*Math.max(0,count-temporary),temporaryGoldenCount:temporary}:{}),
  damage:r.damage,acquisition:r.acquisition,newAcquisition:offer,
  ...(typeView?{cohortExact:typeView.exact,unpricedCohortEntityIds:typeView.unknownEntityIds,
   countBasis:typeView.exact?'pinned-sdk-current-type-matching':'known-current-type-lower-bound'}:{})};
}
function forecast(ctx,{cardFor,horizon=2,offer=null}={}){
 const sources=[],unknown=[],counts={},seen=new Set();
 const magnetic=require('./inherited-magnetic-end-turn'),forms=require('./golden-hammer').temporaryForms(ctx),service={getCard:cardFor};
 for(const e of ctx.board||[]){
  if(e.tags?.SILENCED||e.tags?.DORMANT)continue;
  unknown.push(...(e.copiedTimedEffectsUnknown||[]).filter(r=>r.phase==='start').map(r=>r.reason));
  if(MINION_RULES[e.cardId]){
   const r=minionOpeningIncome(e,ctx,cardFor,forms);
   if(r.reason)unknown.push(r.reason);else sources.push(r);
  }
  if(!magnetic.candidateStart(e))continue;
  const bound=magnetic.inspectStart(e,ctx,service);
  if(bound.status!=='bound'){unknown.push(bound.reason);continue;}
  const form=forms.find(m=>m.id===id(e)),normalGold=form?magnetic.startBodyGold(form.normalCardId,service):bound.naturalGold;
  if(normalGold==null){unknown.push('magnetic-start-normal-body-unmodeled:'+e.cardId);continue;}
  sources.push({sourceEntityId:id(e),cardId:e.cardId,kind:'magnetic-start-income',gold:bound.gold,damage:0,
   ...(form?{goldAtNextTurnStart:bound.gold-bound.naturalGold+normalGold,temporaryGoldenCount:1}:{}),
   acquisition:false,steps:bound.steps,timing:bound.timing});
 }
 for(const e of scheduledEntities(ctx)){if(!RULES[e.cardId]&&e.cardId!==IRONFORGE)continue;
  const key=id(e);if(seen.has(key)){unknown.push('scheduled-income-duplicate-source');continue;}seen.add(key);
  const r=readSource(e,ctx,cardFor,{counts});if(r.reason)unknown.push(r.reason+':'+e.cardId);else if(!r.exhausted)sources.push(r);
 }
 if(offer){const r=readSource(offer,ctx,cardFor,{offer:true,counts});
  if(r.reason)unknown.push(r.reason+':'+(offer.cardId??offer.id));else sources.push(r);}
 const bank=currentBank(ctx),{observed,projected}=bankAmounts(bank),nextKnown=observed!==null,saleBank=currentSaleBank(ctx,cardFor);
 if(observed>0)sources.push({sourceEntityId:bank.playerEntityId,cardId:null,
  kind:'observed-player-future-gold',gold:observed,damage:0,acquisition:false,once:true});
 if(integer(bank?.overdrawnGold)&&bank.overdrawnGold)sources.push({sourceEntityId:bank.playerEntityId,cardId:null,
  kind:'observed-player-overdraft',gold:-bank.overdrawnGold,damage:0,acquisition:false,once:true});
 for(const entry of projected)
  sources.push({...entry,cardId:entry.sourceCardId,kind:'projected-deferred-gold',gold:entry.amount,damage:0,acquisition:false,once:true});
 for(const marker of bank?.observedTwoTurnMarkers||[]){
  const banked=(bank.observedDeposits||[]).filter(d=>d.sourceEntityId===marker.entityId)
   .reduce((sum,d)=>sum+d.amount,0);
  if(marker.amount>banked)sources.push({sourceEntityId:marker.entityId,cardId:_reqDeferredGoldPrimary().TWO_TURN_MARKER,
   kind:'observed-two-turn-marker',gold:marker.amount-banked,dueIn:marker.countdown,damage:0,acquisition:false,once:true});
 }
 if(!nextKnown&&saleBank.status==='unmodeled')unknown.push(saleBank.reason);
 if(bank)unknown.push(...(bank.unknown||[]).map(t=>'scheduled-player-counter-unobserved:'+t));
 for(const s of sources)if(s.cohortExact===false)unknown.push('scheduled-income-type-cohort-incomplete:'+s.cardId);
 for(const s of sources)if(s.improvementUnobserved)unknown.push('scheduled-income-next-improvement-unobserved:'+s.cardId);
 // Pay the recorded sale counter once. The unattributed part of the player
 // bank may already contain those coins; closed deposits from other sources
 // and the separate projected sale entries cannot cover that counter.
 const delayedDue=sources.filter(s=>s.dueIn===1&&(RULES[s.cardId]?.delay||s.kind==='observed-two-turn-marker'))
  .reduce((sum,s)=>sum+s.gold,0),
  boundDeposits=(bank?.observedDeposits||[]).reduce((sum,entry)=>sum+entry.amount,0),
  projectedSales=projected.filter(entry=>entry.dueIn===1&&entry.includedInBank&&entry.sourceCardId===SALE_BANK)
   .reduce((sum,entry)=>sum+entry.amount,0),
  storedSales=saleBank.status==='bound'?Math.max(0,saleBank.stored-projectedSales):0,
  unassigned=Math.max(0,(observed??0)-boundDeposits),
  bankSaleOverlap=Math.min(storedSales,unassigned),
  bankOverlap=Math.min(unassigned-bankSaleOverlap,delayedDue),
  turns=Number.isFinite(horizon)?Math.max(0,Math.min(6,horizon)):0,round=scheduledIncomeRound(ctx),
  events=[];let life=Number.isFinite(ctx.health)?ctx.health:null,value=0,weightedGold=0;
 if(storedSales>bankSaleOverlap)sources.push({sourceEntityId:saleBank.entityId,cardId:SALE_BANK,
  kind:'stored-sale-coins',gold:storedSales-bankSaleOverlap,damage:0,acquisition:false,once:true});
 const trigger=(s,turn,weight,phase)=>{
  if(s.damage&&(!Number.isFinite(life)||!Number.isSafeInteger(round))){unknown.push('scheduled-income-current-life-or-round-unobserved');return;}
  if(s.damage&&life<=s.damage){events.push({...s,futureTurn:turn,phase,available:false,reason:'conditional-self-damage-unavailable'});return;}
  const lifeCost=s.damage?require('./health-cost').lifeValue({round:round+turn,health:life})*s.damage:0;
  const nominalGold=phase==='conditional-acquisition'?s.gold:s.goldAtNextTurnStart??s.gold;
  const overlap=s.kind==='observed-player-future-gold'?bankOverlap:0,countedGold=nominalGold-overlap;
  events.push({...s,futureTurn:turn,phase,weight,nominalGold,lifeCost,available:true,actualGainConfirmed:false,
   ...(overlap?{countedGold,possibleBankOverlap:overlap}:{})});
  // Price future money in the SAME unit as spendable money, discounted by
  // delay. Otherwise buying for3/selling for1 can look profitable solely
  // because one next-turn coin was valued at2.5 current coins.
  value+=weight*(require('./value-ledger').goldUtility(countedGold)*.8**turn-lifeCost);
  weightedGold+=weight*countedGold;if(s.damage)life-=s.damage;
 };
 for(const s of sources.filter(s=>s.newAcquisition&&s.acquisition))trigger(s,0,1,'conditional-acquisition');
 if(!(Number.isFinite(ctx.health)&&ctx.health<=0))for(let turn=1;turn<=Math.ceil(turns);turn++)
  for(const s of sources)if(s.cadence?turn>=s.dueIn&&(turn-s.dueIn)%s.cadence===0:!s.once||turn===(s.dueIn??1))
   trigger(s,turn,Math.min(1,turns-turn+1),'conditional-next-turn-start');
 if(events.some(e=>e.possibleBankOverlap))unknown.push('scheduled-income-bank-source-overlap-unobserved');
 const conditionalGold=events.filter(e=>e.available).reduce((n,e)=>n+(e.countedGold??e.nominalGold),0);
 return {status:sources.length?(unknown.length?'partial':'modeled-conditional'):unknown.length?'unmodeled':'not-applicable',
  value,weightedGold,conditionalGoldRange:[Math.min(0,conditionalGold),Math.max(0,conditionalGold)],
  events,sources,unknown:[...new Set(unknown)],horizon:turns,currentGoldGain:0,actualGainConfirmed:false,
  conditions:['retain-current-sources-and-cohort','survive-each-combat','observe-actual-next-turn-gold-life-and-current-counters'],
  scope:'conditional economy only; no gold/health mutation, no end-turn multiplier or unseen improvement'};
}
function selectionValue(cardId,ctx,choice,cardFor){
 if(!RULES[cardId])return undefined;if(!definition(cardId,cardFor(cardId)))return null;
 if([...ctx.trinkets||[],...ctx.questRewardEntities||[]].some(e=>integer(id(choice))&&id(e)===id(choice)))return {requiredCapabilities:[],immediate:{},
  source:'scheduled-income:'+cardId,unknown:['owned-scheduled-income-already-valued']};
 const horizon=Number.isFinite(ctx.survivalTurns)?Math.max(0,Math.min(3,ctx.survivalTurns)):ctx.health<=10?1:2,
  before=forecast(ctx,{cardFor,horizon}),after=forecast(ctx,{cardFor,horizon,offer:{...choice,cardId}});
 return {requiredCapabilities:[],immediate:{economy:after.value-before.value},source:'scheduled-income:'+cardId,
  reason:'按当前金色/类型数量、资源数值和生命代价比较有限回合收益；金币到账后才能使用',
  scheduledIncome:{before,after,increment:after.value-before.value,currentGoldGain:0,actualGainConfirmed:false},
  unknown:[...after.unknown,'scheduled-income-survival-and-retention-conditional','natural-trigger-and-resource-cap-require-observation']};
}
// An owned sale bank is already earned conditional income, not a new active
// hero-power candidate. Its printed hidden COST is never a payment.
function currentSaleBank(ctx,get){
 const powers=(ctx.heroPowers||[]).filter(e=>e.cardId===SALE_BANK);
 if(!powers.length)return {status:'none'};
 const e=powers[0],c=get?.(SALE_BANK),f=catalog.records[SALE_BANK],current=_reqDataCurrentVisibleState(),
  stored=_reqDataCurrentScriptSlots().read(e,1).value;
 if(powers.length!==1||c?.id!==SALE_BANK||c.dbfId!==f.identity.dbfId||c.type!=='Hero_power'||c.set!=='Battlegrounds'
  ||c.text!==(f.printed.templateText??f.printed.text)||e.tags?.CONTROLLER!==ctx.playerId
  ||!current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})||!integer(stored)
  ||Object.hasOwn(e,'scriptDataNum1')&&e.scriptDataNum1!==stored)
  return {status:'unmodeled',reason:'scheduled-sale-income-current-bank-unobserved'};
 const projected=ctx.flags?.projectedSaleBank;
 return {status:'bound',entityId:id(e),cardId:SALE_BANK,owner:ctx.playerId,
  stored:projected?.entityId===id(e)&&projected.cardId===SALE_BANK&&projected.owner===ctx.playerId?projected.stored:stored};
}
function inspectSale(ctx,action,cards){
 if(action?.kind!=='sell')return {status:'none'};
 const bank=currentSaleBank(ctx,cid=>cards?.getCard?.(cid,false));
 if(bank.status!=='bound')return bank;
 const source=(ctx.board||[]).find(e=>id(e)===action.entityId&&e.cardId===action.cardId),context=runtime.stamp(ctx),
  value=source&&(Object.hasOwn(source.tags||{},'BACON_SELL_VALUE')
    ?require('./baller-sale-effect').observedSaleValue(source):1);
 if(!context||!source||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='MINION'
  ||!_reqDataCurrentVisibleState().visible(source,{zones:['PLAY']})||!integer(value)||!integer(bank.stored+1))
  return {status:'unmodeled',reason:'scheduled-sale-income-current-sale-unobserved'};
 return {status:'bound',schema:'scheduled-sale-income/v1',context,sourceEntityId:bank.entityId,sourceCardId:SALE_BANK,
  soldEntityId:action.entityId,soldCardId:action.cardId,sellValue:value,storedBefore:bank.stored,storedAfter:bank.stored+1,
  nextTurnGoldGain:1,currentGoldGain:value,futureIncomeConfirmed:false};
}
function decorateSale(candidate,ctx,cards){
 if(candidate.action?.kind!=='sell'||currentSaleBank(ctx,cid=>cards?.getCard?.(cid,false)).status!=='bound')return candidate;
 const initial=inspectSale(ctx,candidate.action,cards);
 const original=candidate.actionForState,validate=candidate.validate;
 const actionForState=(node,options)=>{const a=original?original(node,options):candidate.action;
  if(!a)return null;const expected=inspectSale(node,a,cards);
  return expected.status==='bound'?{...a,scheduledSaleIncomeExpected:expected}:null;};
 return {...candidate,action:initial.status==='bound'?actionForState(ctx):candidate.action,actionForState,
  validate:node=>(!validate||validate(node))&&inspectSale(node,candidate.action,cards).status==='bound'};
}
function projectSale(before,draft,candidate,cards){
 const e=inspectSale(before,candidate.action,cards);if(e.status!=='bound')return e;
 if(candidate.removeBoard!==e.soldEntityId||candidate.cost!==0||candidate.gainGold!==e.sellValue
  ||draft.board.some(s=>id(s)===e.soldEntityId))return {status:'unsupported',reason:'scheduled-sale-income-prefix-contradiction'};
 if(integer(before.goldCap)){
  const saleBalance=require('./tempo-plan').goldAfterSale(before.gold,e.sellValue,before.goldCap,
   before.mode==='solo'?before.clientBuild:null);
  draft.gold-=before.gold+e.sellValue-saleBalance;
 }
 const projected=before.flags?.projectedSaleBank;
 if(projected?.entityId===e.sourceEntityId)
  draft.flags={...draft.flags,projectedSaleBank:{...projected,stored:e.storedAfter}};
 else draft.heroPowers=draft.heroPowers.map(p=>id(p)!==e.sourceEntityId?p:{...p,scriptDataNum1:e.storedAfter,
  ...(Object.hasOwn(p,'info')?{info:e.storedAfter}:{}),tags:{...p.tags,TAG_SCRIPT_DATA_NUM_1:e.storedAfter}});
 if(draft.scheduledGold&&integer(draft.scheduledGold.nextTurnGold))
  _reqDeferredGoldPrimary().schedule(draft,1,1,e);
 return {status:'known',expected:e};
}
function captureSale(state,action,cardFor){
 if(typeof cardFor!=='function')return null;
 const playerId=state.humanPlayer?.()?.playerId,raw=state.entities.get(action.entityId),sold=raw&&(state.currentEntity?.(raw)??raw),
  ctx={gameId:state.gameId,turn:state.turn,phase:state.phase,playerId,board:sold?[sold]:[],
   heroPowers:[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===playerId&&e.tags.ZONE==='PLAY'
    &&e.tags.CARDTYPE==='HERO_POWER'&&e.cardId===SALE_BANK).map(e=>state.currentEntity?.(e)??e)};
 return {context:runtime.observedStamp(state),expected:inspectSale(ctx,action,{getCard:cardFor}),
  bank:currentSaleBank(ctx,cardFor)};
}
function validateSale(state,action,cardFor){
 return equal(captureSale(state,action,cardFor)?.expected,action.scheduledSaleIncomeExpected);
}
function verifySale(action,before,after){
 const e=action.scheduledSaleIncomeExpected,a=before.scheduledSaleIncomeProof,b=after.scheduledSaleIncomeProof;
 if(e?.schema!=='scheduled-sale-income/v1'||!a||!b||!equal(a.expected,e)||!equal(a.context,e.context)||!equal(b.context,e.context)
  ||b.bank?.status!=='bound'||b.bank.entityId!==e.sourceEntityId||b.bank.cardId!==e.sourceCardId
  ||b.bank.owner!==e.context.playerId||b.bank.stored!==e.storedAfter||a.bank?.stored!==e.storedBefore
  ||!before.boardMinions?.some(s=>s.id===e.soldEntityId&&s.cardId===e.soldCardId)
  ||after.boardMinions?.some(s=>s.id===e.soldEntityId))return false;
 const saleBalance=require('./tempo-plan').goldAfterSale(before.gold,e.sellValue,before.saleGoldCap,before.saleSoloBuild);
 if(saleBalance===null||!Number.isFinite(after.gold)||after.gold<saleBalance)return false;
 action.scheduledSaleIncomeReceipt={status:'sale-and-stored-counter-confirmed',storedBefore:e.storedBefore,storedAfter:e.storedAfter,
  currentGoldGain:saleBalance-before.gold,nextTurnGoldGain:1,futureIncomeConfirmed:false};return true;
}
module.exports={RULES,MINION_RULES,definition,minionDefinition,typeCount,forecast,selectionValue,observe,nextRecruitBudget,projectNextRecruitEconomy,isRecruitOpening,payment,magneticPayments,sourceIncomePayments,currentSaleBank,inspectSale,decorateSale,projectSale,captureSale,validateSale,verifySale};
