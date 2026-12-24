'use strict';
const _reqHandKnownSpells = () => require('./hand-known-spells');

// Learned from the recorded Cenarius spectator game, not a forecast of its
// shops or survival. Capacity is not spendable Gold, nor proof of future income.
const clean=card=>String(card?.text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
function investmentWindow(ctx){
 if(!Number.isInteger(ctx.round)||ctx.round<1||!Number.isFinite(ctx.health))return 0;
 if(ctx.health<=12)return 0;
 return ctx.health>20?(ctx.round<=4?4:ctx.round<=7?3:2):(ctx.round<=10?2:1);
}
function capacityInvestment(ctx,{amount,cost=0,alternativeGold=0}={}){
 if(!Number.isSafeInteger(amount)||amount<=0||!Number.isFinite(cost)||cost<0
  ||!Number.isFinite(alternativeGold)||alternativeGold<0)return null;
 const window=investmentWindow(ctx),conditionalGold=amount*window;
 if(!window||conditionalGold<=cost+alternativeGold)return null;
 return {kind:'gold-cap-investment',capacityIncrease:amount,currentGoldGain:0,
  conditionalWindow:window,conditionalGoldRange:[0,conditionalGold],
  alternativeGold,cost,utility:Math.min(.8,.15*(conditionalGold-alternativeGold)-.08*cost),
  goldPaymentValue:Math.min(.8,.15*(conditionalGold-alternativeGold))-Math.min(.8,.15*(conditionalGold-alternativeGold)-.08*cost),
  basis:'bounded-economy-prior-not-guaranteed-income',
  conditions:['survive-each-combat','actual-income-uses-incremental-capacity'],
  reobserveAfterAction:true};
}
function cenariusSource(entity,cardFor){
 const card=cardFor(entity?.cardId),cost=entity?.tags?.COST;
 return entity?.cardId==='BG32_HERO_001p'&&card?.id===entity.cardId&&card.dbfId===116921
  &&card.set==='Battlegrounds'&&card.type==='Hero_power'&&clean(card)==='你的铸币上限提高1枚。'
  &&(entity.tags?.CARDTEXT==null||clean({text:entity.tags.CARDTEXT})===clean(card))&&Number.isFinite(cost)&&cost>=0;
}
function cenariusInvestment({entity,ctx,cardFor=()=>null}){
 const cost=entity?.tags?.COST;
 if(!cenariusSource(entity,cardFor)||!Number.isFinite(ctx.gold)||cost>ctx.gold)return null;
 return capacityInvestment(ctx,{amount:1,cost});
}
function corruptedCoinSource(entity,ctx,cardFor){
 const card=cardFor(entity?.cardId);
 // A legal target alone cannot turn other spells, triples or coins into this
 // payoff. Require the exact current rule and an actually owned hand entity.
 if(entity?.cardId!=='BG36_303'||card?.id!==entity.cardId||card.dbfId!==132153
  ||card.set!=='Battlegrounds'||card.type!=='Battleground_spell'
  ||clean(card)!=='获得2枚铸币。如果你弃掉本牌，你的铸币上限提高2枚。'
  ||entity.tags?.CARDTEXT!=null&&clean({text:entity.tags.CARDTEXT})!==clean(card)
  ||entity.tags?.ZONE!=='HAND'||!['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags?.CARDTYPE)
  ||!Number.isSafeInteger(ctx.playerId)||ctx.playerId<=0||entity.tags.CONTROLLER!==ctx.playerId)return false;
 return true;
}
function corruptedCoinInvestment({entity,ctx,cardFor=()=>null}){
 if(!corruptedCoinSource(entity,ctx,cardFor))return null;
 // Forgo the known cast's two coins. Other discard triggers receive no bonus
 // here; their real effects must arrive before another plan can spend them.
 return capacityInvestment(ctx,{amount:2,alternativeGold:2});
}
const CORRUPTED_COIN_PORTRAIT='BG36_MagicItem_400';
function corruptedCoinPortraitRule(cardFor){
 const c=cardFor(CORRUPTED_COIN_PORTRAIT),coin=cardFor('BG36_303'),facts=require('../data/card-catalog.json').records;
 return c?.id===CORRUPTED_COIN_PORTRAIT&&c.dbfId===134315&&c.type==='Battleground_trinket'&&c.set==='Battlegrounds'
  &&c.spellSchool==='LESSER_TRINKET'&&c.text===facts[CORRUPTED_COIN_PORTRAIT].printed.templateText
  &&coin?.id==='BG36_303'&&coin.dbfId===132153&&coin.type==='Battleground_spell'&&coin.spellSchool==='TAVERN'
  &&coin.text===facts.BG36_303.printed.templateText&&c.tags?.BACON_EVOLUTION_CARD_ID===coin.dbfId
  ?{dbfId:c.dbfId,count:2,fixedInitialOnly:true,fixedTavernSpell:{cardId:coin.id,dbfId:coin.dbfId}}:null;
}
module.exports={investmentWindow,capacityInvestment,cenariusInvestment,corruptedCoinInvestment};

const runtime=require('./spell-runtime-context'),equal=require('node:util').isDeepStrictEqual;
const goldCapTag='BACON_MAX_RESOURCES',goldCapTagId=String(require('@firestone-hs/reference-data').GameTag[goldCapTag]);
const isGoldCapTag=tag=>tag===goldCapTag||tag===goldCapTagId;
const balanceTags=new Set(['RESOURCES','TEMP_RESOURCES','RESOURCES_USED']);
const GOBLIN_WALLET='BG30_MagicItem_847',walletText='在每个回合结束时，你的铸币上限提高1枚。';
function walletDefinition(card){
 return card?.id===GOBLIN_WALLET&&card.dbfId===111448&&card.set==='Battlegrounds'
  &&card.type==='Battleground_trinket'&&card.spellSchool==='LESSER_TRINKET'&&clean(card)===walletText;
}
function walletSelectionValue(id,ctx,offer,card){
 if(id!==GOBLIN_WALLET)return undefined;
 if(!walletDefinition(card)||offer.tags?.CARDTEXT!=null&&clean({text:offer.tags.CARDTEXT})!==walletText)return null;
 const installed=(ctx.trinkets||[]).some(e=>(e.id??e.entityId)===(offer.id??offer.entityId));
 const investment=installed?null:capacityInvestment(ctx,{amount:1});
 return {requiredCapabilities:[],immediate:investment?{economy:investment.utility}:{},
  source:'current-wallet-capacity-rule',reason:'每次回合末提高铸币上限；到账时使用实际金币',
  capacityInvestment:investment,nextEndTurn:{capacityIncrease:1,currentGoldGain:0,actualGainConfirmed:false},
  unknown:['next-recruit-gold-and-wallet-retention-conditional']};
}
function projectEndTurnWallets(draft,cards,{sourceId=null,repeats=1}={}){
 const events=[],unknown=[],current=require('../data/current-visible-state');
 for(const e of draft.trinkets||[]){
  if(e.cardId!==GOBLIN_WALLET||sourceId!=null&&e.id!==sourceId||e.tags.SILENCED||e.tags.DORMANT)continue;
  if(!walletDefinition(cards.getCard(e.cardId,false))||e.tags.CONTROLLER!==draft.playerId||e.tags.BACON_TRINKET!==1||!current.currentTag(e,'BACON_TRINKET')
   ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})){
   unknown.push('wallet-current-end-turn-source-unobserved');continue;
  }
  const delta=projectGoldCap(draft,draft,1,{raisesRecruitBase:true});
  events.push({kind:'gold-cap-increase',sourceEntityId:e.id,sourceCardId:e.cardId,...delta,
   phase:'end-turn',lifetime:'permanent',actualGainConfirmed:false});
  if(sourceId==null&&repeats>1)unknown.push('wallet-extra-end-turn-trigger-count-unobserved');
 }
 return {events,unknown};
}
function observeEndTurnCapacity(state,before,after,block,{sourceCardId,capacityIncrease}){
 const ledger=state.parser.lifeResourceLedger(),me=state.humanPlayer(),end=block.completedAtSource?.line;
 const rows=ledger.events.filter(row=>row.entityId===me.entityId&&row.owner===me.playerId&&row.gameTurn===before.turn
  &&row.gameStep==='MAIN_END'&&row.channel==='PowerTaskList'&&row.line<=end
  &&row.causes?.at(-1)?.frameId===block.frameId&&row.sourceWindow?.completed===true),
  cap=rows.filter(row=>isGoldCapTag(row.tag)),
  amount=cap.length===1&&Number.isSafeInteger(cap[0].prev)?cap[0].value-cap[0].prev:null,
  capacityAfter=after.goldCap,afterGold=after.gold;
 const confirmed=amount===capacityIncrease&&cap[0].prev===before.capacity&&capacityAfter===cap[0].value
  &&Number.isSafeInteger(before.gold)&&before.gold===afterGold;
 return {status:confirmed?'confirmed':'unobserved',sourceEntityId:block.entityId,sourceCardId,
  capacityBefore:before.capacity,capacityAfter,capacityIncrease:confirmed?amount:null,
  recruitBaseIncrease:null,...(confirmed?recruitBaseApplication(rows,amount):{}),
  currentGoldBefore:before.gold,currentGoldAfter:afterGold,currentGoldGain:confirmed?0:null,
  ...(confirmed?{frameId:block.frameId,tagLine:cap[0].line}:{}),
  actualGainConfirmed:confirmed,futureIncomeConfirmed:false};
}
function observeEndTurnWallet(state,before,after,block){
 return observeEndTurnCapacity(state,before,after,block,{sourceCardId:GOBLIN_WALLET,capacityIncrease:1});
}
function cenariusBinding(ctx,entity,cardFor){
 const context=runtime.stamp(ctx);
 if(!context||!cenariusSource(entity,cardFor)||!Number.isFinite(ctx.gold)||entity.tags.COST>ctx.gold
  ||entity.tags.CONTROLLER!==ctx.playerId||entity.tags.ZONE!=='PLAY'||entity.tags.CARDTYPE!=='HERO_POWER'
  ||!(ctx.heroPowers||[]).some(e=>(e.id??e.entityId)===entity.id&&e.cardId===entity.cardId&&e.used!==true))return null;
 return {context,sourceEntityId:entity.id,sourceCardId:entity.cardId,owner:ctx.playerId,cost:entity.tags.COST,
  goldBefore:ctx.gold,capacityIncrease:1,currentGoldGain:0};
}
function cenariusCandidate({action,entity,ctx,brain,durationMs}){
 const inspect=node=>cenariusBinding({...ctx,...node},entity,id=>brain.card(id)),initial=inspect(ctx);if(!initial)return null;
 const bind=node=>{const expected=inspect(node);return expected?{...action,cardId:entity.cardId,target:null,
  capacityInvestmentExpected:expected,reason:'使用古树的智慧：比较费用与上限收益，按实际金币变化重新决策'}:null;};
 return {action:bind(ctx),cost:initial.cost,utility:0,durationMs,terminal:true,
  modelBoundary:'gold-cap-installation-requires-observation',investment:cenariusInvestment({entity,
   ctx:{...ctx,round:ctx.round??Math.ceil(ctx.turn/2)},cardFor:id=>brain.card(id)}),
  capacityInvestmentSource:structuredClone(entity),actionForState:bind,
  validate:node=>!node.flags?.capacityInvestmentUsed?.[entity.id]&&!!inspect(node),
  apply:(draft,node)=>{projectGoldCap(node,draft,1);
   draft.flags={...draft.flags,capacityInvestmentUsed:{...draft.flags?.capacityInvestmentUsed,[entity.id]:true}};}};
}
function validateCenarius(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),expected=ctx&&cenariusBinding(ctx,state.entities.get(action.entityId),cardFor);
 return !!expected&&equal(expected,action.capacityInvestmentExpected);
}
function captureCapacity(state){
 const player=state.humanPlayer?.(),ledger=state.parser?.lifeResourceLedger?.(),capacity=goldCapObservation(state);
 return {context:runtime.observedStamp(state),watermark:state.parser?.lineNumber,
  capacity:capacity?.value??null,capacityTag:capacity?.tag??null,
  ...(ledger?{capEvidence:{streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
   changes:structuredClone(ledger.events.filter(row=>(isGoldCapTag(row.tag)||balanceTags.has(row.tag))&&row.entityId===player?.entityId
    &&row.owner===player?.playerId&&row.channel==='PowerTaskList'&&row.prev!==row.value))}}:{})};
}
function goldCapObservation(state,{throughLine=Infinity}={}){
 const player=state.entities.get(state.humanPlayer?.()?.entityId),current=require('../data/current-visible-state');
 const [latest]=[goldCapTag,goldCapTagId]
  .filter(tag=>Number.isSafeInteger(player?.tags[tag])&&current.currentTag(player,tag)
   &&(player.tagSources?.[tag]?.line??0)<=throughLine)
  .sort((a,b)=>(player.tagSources?.[b]?.line??0)-(player.tagSources?.[a]?.line??0));
 return latest==null?null:{tag:latest,value:player.tags[latest]};
}
function observedGoldCap(state,options){return goldCapObservation(state,options)?.value??null;}
function projectGoldCap(before,draft,amount,{raisesRecruitBase=false}={}){
 const capacityBefore=Number.isSafeInteger(before.goldCap)?before.goldCap:null;
 draft.goldCap=capacityBefore===null||amount===null?null:capacityBefore+amount;
 // These sources raise Resources and Resources Used together. Only the
 // projected recruit baseline changes, while current gold stays untouched.
 const base=before.projectedRecruitBaseGold??before.observedRecruitBaseGold,
  recruitBaseIncrease=raisesRecruitBase&&Number.isSafeInteger(base)&&capacityBefore!==null&&base<=capacityBefore
   &&Number.isSafeInteger(amount)&&amount>0?amount:0;
 if(recruitBaseIncrease)draft.projectedRecruitBaseGold=base+recruitBaseIncrease;
 return {capacityBefore,capacityAfter:draft.goldCap,capacityIncrease:amount,currentGoldGain:0,
  ...(raisesRecruitBase?{recruitBaseIncrease}:{})};
}
function projectGoldCapSpell(draft,effect,spell,cardFor){
 const source=_reqHandKnownSpells().definitionBound(spell,{card:cardFor});
 if(source?.kind!=='gold-cap'||spell.tags.CONTROLLER!==draft.playerId||source.amount!==effect.amount)
  return {status:'observation-boundary',reasons:['gold-cap-current-source-unbound']};
 const nextState={...draft},capacity=projectGoldCap(draft,nextState,source.amount,{raisesRecruitBase:true});
 return {status:'deterministic',nextState,events:[{kind:'gold-cap-increase',
  sourceEntityId:spell.id??spell.entityId,sourceCardId:spell.cardId,...capacity}]};
}
function nextRecruitBaseGold({observedRecruitBaseGold,projectedRecruitBaseGold,goldCap}){
 const base=projectedRecruitBaseGold??observedRecruitBaseGold;
 if(!Number.isSafeInteger(base)||base<0)return null;
 const ceiling=goldCap??Math.max(10,base);
 return Math.min(ceiling,base+1);
}
function nextRecruitBaseIncrease(before,cycle,observedBaseGold){
 const oldCap=before.goldCap,newCap=cycle.nextState.goldCap;
 const base=before.projectedRecruitBaseGold??observedBaseGold;
 if(!Number.isSafeInteger(base)||!Number.isSafeInteger(oldCap)||!Number.isSafeInteger(newCap)||newCap<=oldCap)return 0;
 const changes=cycle.events.filter(e=>e.kind==='gold-cap-increase');
 if(changes.reduce((n,e)=>n+e.capacityIncrease,0)!==newCap-oldCap)return 0;
 const baseIncrease=changes.reduce((n,e)=>n+(e.recruitBaseIncrease??0),0);
 return nextRecruitBaseGold({projectedRecruitBaseGold:base+baseIncrease,goldCap:newCap})
  -nextRecruitBaseGold({projectedRecruitBaseGold:base,goldCap:oldCap});
}
function combatGoldCapCredit(samples,providers,context) {
 const bound=new Map(providers.map(row=>[row.entityId,row]));
 const base=context.projectedRecruitBaseGold??context.observedRecruitBaseGold;
 const capacityKnown=Number.isSafeInteger(context.goldCap)&&context.goldCap>0;
 const baseKnown=Number.isSafeInteger(base)&&base>=0;
 let total=0,nextRecruit=0,unobserved=0;
 for(const sample of samples){
  if(sample.nextRecruitPossible!==true)continue;
  let amount=0;
  for(const gain of sample.deferredRecruitEffects??[]){
   if(gain.kind!=='gold-cap-increase'||!['avenge','deathrattle'].includes(gain.trigger))continue;
   const provider=bound.get(gain.sourceEntityId);
   if(provider?.cardId!==gain.sourceCardId||provider.trigger!==gain.trigger||!Number.isSafeInteger(gain.amount)||gain.amount<=0){
    unobserved++;continue;
   }
   amount+=gain.amount;
  }
  total+=amount;
  if(amount&&capacityKnown&&baseKnown){
   const draft={};
   const effect=projectGoldCap(context,draft,amount);
   nextRecruit+=nextRecruitBaseIncrease(context,
    {nextState:draft,events:[{kind:'gold-cap-increase',...effect}]},context.observedRecruitBaseGold);
  }
 }
 const lowerBound=total/samples.length, pricedNextRecruit=nextRecruit/samples.length;
 return {scope:'surviving-combat-gold-cap',capacityBefore:capacityKnown?context.goldCap:null,
  expectedCapacityIncrease:unobserved?null:lowerBound,knownCapacityIncrease:lowerBound,unobserved,
  conditionalNextRecruitBaseGold:!unobserved&&(!total||capacityKnown&&baseKnown)?pricedNextRecruit:null,
  value:require('./value-ledger').goldUtility(pricedNextRecruit)*.8,currentGoldGain:0,actualGainConfirmed:false,
  nextRecruitObservationRequired:true};
}
Object.assign(module.exports,{nextRecruitBaseGold,nextRecruitBaseIncrease,combatGoldCapCredit});
function projectDiscardCapacity(before,draft,discarded,cardFor){
 if(!corruptedCoinSource(discarded,before,cardFor))return null;
 const capacity=projectGoldCap(before,draft,2,{raisesRecruitBase:true});
 return {kind:'gold-cap-increase',sourceEntityId:discarded.id??discarded.entityId,sourceCardId:discarded.cardId,
  context:runtime.stamp(before),targetEntityId:discarded.id??discarded.entityId,targetCardId:discarded.cardId,
  ...capacity,
  lifetime:'permanent',actualGainConfirmed:false};
}
function captureCenarius(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),source=state.entities.get(action.entityId),
  live=source&&require('../data/live-card-state').projectCardState(source);
 return {...captureCapacity(state),
  expected:ctx&&cenariusBinding(ctx,source,cardFor),source:source&&{id:source.id,cardId:source.cardId,
   owner:source.tags.CONTROLLER,zone:source.tags.ZONE,cost:source.tags.COST,uses:source.tags.HEROPOWER_ACTIVATIONS_THIS_TURN??null,
   exhausted:live?.current.keywords.EXHAUSTED??null}};
}
function recruitBaseApplication(rows,amount){
 const read=tag=>rows.filter(row=>row.tag===tag&&row.prev!==row.value),
  base=read('RESOURCES'),spent=read('RESOURCES_USED'),
  delta=changes=>changes.every(row=>Number.isSafeInteger(row.prev)&&Number.isSafeInteger(row.value))
   ?changes.reduce((sum,row)=>sum+row.value-row.prev,0):null;
 if(delta(base)!==amount||delta(spent)!==amount)return null;
 return {recruitBaseIncrease:amount,recruitBaseBefore:base[0].prev,recruitBaseAfter:base.at(-1).value,
  recruitBaseLines:base.map(row=>row.line),usedLines:spent.map(row=>row.line)};
}
function capacityApplication(action,p,q,amount,{discarded=null,fee=0,castFrame=null}={}){
 const before=p.capEvidence,after=q.capEvidence;
 if(!before||!after||before.lost||after.lost||before.streamId!==after.streamId||before.epoch!==after.epoch
  ||!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(p.capacity)||!Number.isSafeInteger(q.capacity))return null;
 const changes=after.changes.filter(row=>row.line>p.watermark&&row.line<=q.watermark
  &&(row.gameTurn==null||row.gameTurn===p.context.turn)),
  owns=f=>f?.owner===p.context.playerId&&f.channel==='PowerTaskList',
  actor=f=>owns(f)&&f.entityId===action.entityId&&f.cardId===action.cardId
   &&(castFrame==null?['PLAY','POWER'].includes(f.type):f.type==='POWER'&&f.frameId===castFrame),
  discardedCoin=f=>owns(f)&&f.entityId===discarded?.id&&f.cardId===discarded?.cardId&&f.type==='TRIGGER',
  lines=[],frames=new Set();
 let value=p.capacity,applied=0,priorTag=p.capacityTag;
 for(const row of changes.filter(row=>isGoldCapTag(row.tag))){
  // The same field can be printed symbolically or as 3148. Its first
  // update under the other spelling inherits the last observed value.
  const aliasChange=row.prev==null&&isGoldCapTag(priorTag)&&row.tag!==priorTag;
  if(row.prev!==value&&!aliasChange||!Number.isSafeInteger(row.value)||row.value<value)return null;
  const leaf=row.causes?.at(-1);
  if(row.value>value&&(discarded?discardedCoin(leaf)&&row.causes.some(actor):actor(leaf))){
   applied+=row.value-value;lines.push(row.line);frames.add(leaf.frameId);
  }
  value=row.value;priorTag=row.tag;
 }
 if(value!==q.capacity||applied!==amount)return null;
 const gold=changes.filter(row=>balanceTags.has(row.tag)&&(frames.has(row.causes?.at(-1)?.frameId)
  ||fee>0&&actor(row.causes?.at(-1)))),
  net=gold.reduce((n,row)=>n+(row.tag==='RESOURCES_USED'?row.prev-row.value:row.value-row.prev),fee),
  zeroConfirmed=net===0&&gold.every(row=>Number.isSafeInteger(row.prev)&&Number.isSafeInteger(row.value));
 return {sourceEntityId:discarded?.id??action.entityId,sourceCardId:discarded?.cardId??action.cardId,lines,
  currentGoldGain:zeroConfirmed?0:null,goldLines:gold.map(row=>row.line),
  ...(zeroConfirmed?recruitBaseApplication(gold,applied):{})};
}
function recordCapacityUse(action,p,q,amount,application=capacityApplication(action,p,q,amount)){
 const observed=!!application;
 action.capacityInvestmentReceipt={status:'confirmed',currentUseConfirmed:true,currentGoldGain:observed?application.currentGoldGain:0,
  capacityIncrease:amount,capacityBefore:p.capacity,capacityAfter:q.capacity,
  capacityStatus:observed?'observed':amount==null?'unobserved':'rule-inferred-unobserved',actualGainConfirmed:observed,
  ...(application?{application}:{}),futureIncomeConfirmed:false,
  scope:'current source use; capacity application separate from future income'};
}
// The Choose One owner confirms the selected branch and HAND -> PLAY first.
// Reuse the capacity receipt without treating its future income as Gold now.
function observeChoiceCapacity(action,before,after,expected){
 const p=before?.capacityInvestmentProof,q=after?.capacityInvestmentProof,amount=expected?.capacityIncrease;
 if(expected?.sourceEntityId!==action.entityId||expected.sourceCardId!==action.cardId
  ||expected.owner!==before?.entity?.controller||expected.currentGoldGain!==0
  ||!Number.isSafeInteger(amount)||amount<=0||before.entity.scriptData?.TAG_SCRIPT_DATA_NUM_1!==amount
  ||!equal(expected.context,p?.context)||!equal(expected.context,q?.context)||before.gold!==after.gold)return false;
 if(Number.isSafeInteger(p.capacity)&&Number.isSafeInteger(q.capacity)&&q.capacity!==p.capacity+amount)return false;
 recordCapacityUse(action,p,q,amount);return true;
}
function verifyCenarius(action,before,after){
 const e=action.capacityInvestmentExpected,p=before?.capacityInvestmentProof,q=after?.capacityInvestmentProof;
 if(!e||!equal(e,p?.expected)||!equal(e.context,p.context)||!equal(e.context,q?.context)||!(q.watermark>p.watermark)
  ||before.gold!==e.goldBefore||after.gold!==before.gold-e.cost
  ||[p.source,q.source].some(s=>s?.id!==e.sourceEntityId||s.cardId!==e.sourceCardId||s.owner!==e.owner||s.zone!=='PLAY')
  ||p.source.cost!==e.cost)return false;
 const used=Number.isSafeInteger(p.source.uses)&&q.source.uses===p.source.uses+1
  ||p.source.exhausted===false&&q.source.exhausted===true;
 if(!used)return false;
 const application=capacityApplication(action,p,q,e.capacityIncrease,{fee:e.cost});
 if(Number.isSafeInteger(p.capacity)&&!application)return false;
 recordCapacityUse(action,p,q,e.capacityIncrease,application);
 return true;
}
function captureGoldCapSpell(state,action,cardFor){
 const source=state.entities.get(action.entityId),spec=_reqHandKnownSpells().definitionBound(source,{card:cardFor});
 return {...captureCapacity(state),spec:spec?.kind==='gold-cap'?{sourceEntityId:source.id,sourceCardId:source.cardId,
  singleCastAmount:spec.amount}:null,handUse:_reqHandKnownSpells().captureHandUse(state,action,cardFor)};
}
function verifyGoldCapSpell(action,before,after){
 const e=action.goldCapCastExpected,p=before?.capacityInvestmentProof,q=after?.capacityInvestmentProof;
 if(action.kind!=='play'||action.cardId!=='BG28_805'||!p?.spec||e?.sourceEntityId!==action.entityId
  ||p.spec.sourceEntityId!==action.entityId||p.spec.sourceCardId!==action.cardId||p.spec.singleCastAmount!==e.singleCastAmount
  ||(e.castCount==null?e.capacityIncrease!==null:!Number.isSafeInteger(e.castCount)||e.castCount<1
    ||e.castCount!==(action.guideSpellExpected?.castCount??1)||e.capacityIncrease!==p.spec.singleCastAmount*e.castCount)
  ||before.gold!==after.gold)return false;
 const application=q&&capacityApplication(action,p,q,e.capacityIncrease),open=q?.handUse?.openFrameIds;
 // The inner POWER may finish and publish the capacity before the client
 // retires the outer PLAY. The observed increase must belong to that PLAY.
 const closedPrimary=application?.currentGoldGain===0&&after.entity?.zone==='GRAVEYARD'&&Array.isArray(open)
  ?play=>application.lines.every(line=>{
   const causes=q.capEvidence.changes.find(row=>row.line===line)?.causes;
   const power=causes?.at(-1);
   return power?.type==='POWER'&&!open.includes(power.frameId)
    &&causes.some(frame=>frame.type==='PLAY'&&frame.frameId===play.frameId);
  }):null;
 if(!_reqHandKnownSpells().verifyHandUse(action,{...p.spec,context:p.context},p.handUse,q?.handUse,before,after,closedPrimary))return false;
 recordCapacityUse(action,p,q,e.capacityIncrease,application);return true;
}
// Called only after the existing discard primary has actually confirmed.
// Its independent payment/summon/spell result retains its original verifier.
function observeDiscardCapacity(action,before,after){
 const e=action.discardCapacityExpected??action.resourceGrowthExpected?.discardCapacity,p=before?.capacityInvestmentProof,q=after?.capacityInvestmentProof,
  old=before.targetEntity,next=after.targetEntity;
 if(!e||!equal(e.context,p?.context)||!equal(e.context,q?.context)||!e.context
  ||old?.id!==e.targetEntityId||old.cardId!=='BG36_303'||old.zone!=='HAND'||old.controller!==e.context.playerId
  ||next?.id!==old.id||next.cardId!==old.cardId||next.controller!==old.controller
  ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(next.zone))return;
 recordCapacityUse(action,p,q,e.capacityIncrease,capacityApplication(action,p,q,e.capacityIncrease,{discarded:old}));
}
function observeAutomaticCastCapacity(spell,before,after){
 const spec=require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[spell.cardId];
 if(spec?.kind!=='gold-cap')return null;
 return capacityApplication({entityId:spell.entityId,cardId:spell.cardId},before,after,spec.amount,
  {castFrame:spell.frameId});
}
const GOLD_SPENT_IDS=new Set(['BG32_HERO_001_Buddy','BG32_HERO_001_Buddy_G']),
 GOLD_SPENT_KINDS=new Set(['buy','play','heroPower','activate','techUp','refresh']),
 gsInt=n=>Number.isSafeInteger(n)&&n>=0,gsId=e=>e?.id??e?.entityId;
function gsOperationSource(node,candidate){
 return [...node.board,...node.hand,...node.shop,...(node.heroPowers||[]),...(node.trinkets||[]),node.refreshEntity,node.upgradeEntity]
  .find(e=>e&&gsId(e)===candidate.action.entityId);
}
function gsPrivateRemainder(node){
 const r=node.flags?.goldSpentRemainder;
 return r?.schema==='admissible-gold-spent-remainder/v1'&&r.gameId===(node.gameId??null)
  &&r.playerId===node.playerId&&gsInt(r.value)&&r.value<3?r.value:null;
}
function gsPayment(candidate){
 const cost=candidate.cost;
 return gsInt(cost)&&GOLD_SPENT_KINDS.has(candidate.action?.kind)?cost:0;
}
function gsInspect(node,candidate,cards){
 const cost=candidate.cost,out={status:'not-applicable',sources:[],unknownSources:[],cost};
 if(!gsPayment(candidate))return out;
 const n=require('./global-info-state').select(node)?.GoldSpentThisGame,
  before=gsInt(n)?n:null,remainder=before===null?gsPrivateRemainder(node):null,
  steps=before!==null?Math.floor((before+cost)/3)-Math.floor(before/3)
   :remainder!==null?Math.floor((remainder+cost)/3):cost%3===0?cost/3:null,
  activity=require('../data/current-activity'),catalog=require('../data/card-catalog.json').records;
 for(const entity of [...node.board,...node.hand]){
  if(!GOLD_SPENT_IDS.has(entity.cardId)||entity.tags?.CONTROLLER!==node.playerId||!['PLAY','HAND'].includes(entity.tags.ZONE))continue;
  const silenced=activity.read(entity,'SILENCED').value,dormant=activity.read(entity,'DORMANT').value;
  if(silenced===true||dormant===true)continue;
  const unknown=reason=>out.unknownSources.push({entityId:gsId(entity),cardId:entity.cardId,zone:entity.tags.ZONE,
   reason:reason+':'+entity.cardId+':'+gsId(entity)}),c=cards?.getCard?.(entity.cardId,false),f=catalog[entity.cardId];
  if(silenced!==false||dormant!==false){unknown('gold-spend-source-activity-unobserved');continue;}
  if(c?.id!==entity.cardId||c.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
   ||c.text!==f.printed.templateText||[entity.tags.CARDTEXT,entity.cardText].some(text=>text!=null&&text!==c.text)){
   unknown('gold-spend-source-rule-unbound');continue;
  }
  out.sources.push({entityId:gsId(entity),cardId:entity.cardId,zone:entity.tags.ZONE,multiplier:entity.cardId.endsWith('_G')?2:1});
 }
 if(before===null&&remainder===null&&!out.sources.length&&!out.unknownSources.length)return out;
 return {...out,status:'bound',before,after:before===null?null:before+cost,steps,remainder,
  operationSource:gsOperationSource(node,candidate)};
}
function gsNativeSources(node,candidate,cards){
 const binding=gsInspect(node,candidate,cards);if(binding.status!=='bound')return [];
 const out=binding.sources.map(source=>({...source,family:'gold-spend-owned-growth',steps:binding.steps}));
 if(binding.before!==null&&binding.operationSource)out.push({family:'physical-entry-history',
  entityId:gsId(binding.operationSource),cardId:binding.operationSource.cardId,globalKey:'GoldSpentThisGame',before:binding.before,after:binding.after});
 return out;
}
function gsHasGrowth(node,cost,cards){
 const binding=gsInspect(node,{action:{kind:'refresh'},cost},cards);
 return binding.status==='bound'&&binding.sources.length>0
  &&(binding.before===null&&binding.remainder===null?Math.floor(cost/3)>0:binding.steps>0);
}
function gsApply(node,draft,candidate,cards){
 const binding=gsInspect(node,candidate,cards);if(binding.status!=='bound')return {status:'not-applicable'};
 const source=binding.sources[0]&&[...node.board,...node.hand].find(e=>gsId(e)===binding.sources[0].entityId)
  ||binding.operationSource||[...node.board,...node.hand].find(e=>binding.unknownSources.some(s=>s.entityId===gsId(e))),
  unknown=[...binding.unknownSources],reasons=[];
 let remainder=binding.remainder,steps=binding.steps,settled=false;
 if(steps===null&&!unknown.length&&!candidate.playedDragonSkip){
  try{remainder=require('./sdk-end-turn').pickProjected([0,1,2],candidate.playedDragonRandom,{probabilityKnown:false});}
  catch(error){
   if(!error.sdkBoundary||!error.choiceCount)throw error;
   return {status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false};
  }
  steps=Math.floor((remainder+binding.cost)/3);
 }
 if(!binding.sources.length&&!unknown.length&&(binding.before!==null||remainder!==null))settled=true;
 else if(source){
  const result=require('./sdk-end-turn').project(draft,source,{cards,projectedOrder:true,
   primaryGoldSpend:{cost:binding.cost,providerIds:binding.sources.map(s=>s.entityId),remainder}});
  if(result.status==='random-branch')return result;
  if(result.status==='modeled'){
   settled=true;
   reasons.push(...(result.unpriced||[]));
   draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(row=>({...row,
    sourceId:String(row.sourceEntityId),targetId:String(row.targetId),effectId:'gross-gold-spend',phase:'recruit',
    lifetime:row.lifetime??'while-source-active',uncertainty:'deterministic'}))];
  }else reasons.push(result.reason??'gold-spend-native-increment-unobserved');
 }else reasons.push('gold-spend-actual-action-source-unobserved');
 if(settled){
  if(binding.before!==null&&draft.flags?.goldSpentRemainder){
   draft.flags={...draft.flags};delete draft.flags.goldSpentRemainder;
  }else if(remainder!==null)draft.flags={...draft.flags,goldSpentRemainder:{
   schema:'admissible-gold-spent-remainder/v1',gameId:node.gameId??null,playerId:node.playerId,value:(remainder+binding.cost)%3}};
 }
 // The quoted gross debit advances the known history even if a unit's growth needs observation.
 if(binding.before!==null)draft.globalInfo={...draft.globalInfo,GoldSpentThisGame:binding.after};
 reasons.push(...unknown.map(s=>s.reason));
 if(reasons.length)draft.flags={...draft.flags,goldSpendObservationRequired:[...new Set(reasons)]};
 return {status:reasons.length?'observation_boundary':'modeled',cost:binding.cost,before:binding.before,
  after:require('./global-info-state').select(draft)?.GoldSpentThisGame??null,steps,sources:binding.sources,reasons};
}
const goldSpentGrowth={payment:gsPayment,inspect:gsInspect,nativeSources:gsNativeSources,hasGrowth:gsHasGrowth,apply:gsApply};
const { compileResourceRoute, inspectResourceRoutes, ROUTES, compileCandidateRoutes } = (() => {
const _reqPerfHooks = () => require('perf_hooks');
const _reqEffectTransition = () => require('./effect-transition');
const {makeSearchState}=require('./state-semantics');
const applyKnownTransition=(state,action,rules)=>{const r=_reqEffectTransition().applyKnownTransition(state,action,rules);return {...r,status:({'deterministic':'known','observation-boundary':'observation_boundary','invalid':'illegal'})[r.status]||r.status};};
// Coverage is of existing deterministic effect models, not a current-patch tier list.
const ROUTES=Object.freeze([
 {routeId:'observed-stat-spell',cardId:'EBG_Spell_014',effectKind:'stats',source:'src/data/effects.js'},
 {routeId:'arcane-absorption-prefix',cardId:'BG35_911',effectKind:'tavern-half-stats',source:'src/brain/effect-transition.js'},
]);
function compileResourceRoute(def,state,budget={}){
 const missingFacts=[],plans=[];let boundary=null;
 const result=coverage=>({plans,missingFacts,boundary,coverage});
 if(!def?.rulesVersion||def.rulesVersion!==state?.rulesVersion){missingFacts.push('RULE_VERSION_UNKNOWN_OR_CONFLICT');return result('unsupported');}
 if(!def.evidenceRefs?.length){missingFacts.push('RULE_EVIDENCE_MISSING');return result('unsupported');}
 for(const axis of ['core','supply','payoff'])if(def[axis]!==true)missingFacts.push(axis);
 if(missingFacts.length)return result('partial_support');
 if(!Number.isInteger(state.boardMax)||state.boardMax<=0||!Number.isInteger(state.handMax)||state.handMax<=0||(state.board||[]).length>state.boardMax||(state.hand||[]).length>state.handMax){missingFacts.push('CAPACITY_RULE_UNKNOWN_OR_INVALID');return result('unsupported');}
 if(!Number.isInteger(def.triggerCap)||def.triggerCap<1||!Number.isFinite(budget.remainingMs)||!Number.isFinite(budget.deadline)){missingFacts.push('COUNTER_OR_TIME_UNKNOWN');return result('unsupported');}
 const now=budget.now||(()=>_reqPerfHooks().performance.now());let next=makeSearchState(state),duration=0;const steps=[],events=[];
 for(const action of (def.actions||[]).slice(0,Math.min(6,def.triggerCap))){
  if(now()>=budget.deadline){missingFacts.push('SEARCH_BUDGET_EXHAUSTED');break;}
  const actionMs=action.durationMs??1200;if(!Number.isFinite(actionMs)||actionMs<0||duration+actionMs+600>budget.remainingMs){missingFacts.push('TIME_INSUFFICIENT');break;}
  const transition=applyKnownTransition(next,action);
  if(!['known','observation_boundary'].includes(transition.status)){missingFacts.push(...(transition.reasons||[transition.status]));break;}
  steps.push({...action});duration+=actionMs;events.push(...(transition.events||[]));
  if(transition.status==='observation_boundary'){boundary='observation_boundary';next=null;break;}
  next=transition.nextState;
 }
 if(steps.length)plans.push({routeId:def.routeId,steps,events,estimatedDurationMs:duration,closure:boundary||'closed',predictedState:next,initialGold:state.gold,resourceOutcome:next?{gold:next.gold,boardSize:next.board.length,handSize:next.hand.length}:null,completeRoute:steps.length===(def.actions||[]).length&&!boundary&&!missingFacts.length});
 return result(boundary?'observation_boundary':missingFacts.length?'partial_support':'modeled');
}
function inspectResourceRoutes({candidates=[],snapshot,cards,budget}){
 const {effectProfile}=require('../data/effects');const reports=[];
 for(const c of candidates){const def=ROUTES.find(r=>r.cardId===c.action.cardId);if(!def)continue;
  if((budget.now||(()=>_reqPerfHooks().performance.now()))()>=budget.deadline){reports.push({plans:[],coverage:'partial_support',missingFacts:['SEARCH_BUDGET_EXHAUSTED']});break;}
  const profile=effectProfile(c.action.cardId,cards);
  const action={...c.action,cost:c.cost,effect:profile?.effect,allTriggersModeled:c.terminal===false,durationMs:c.durationMs};
  reports.push(compileResourceRoute({...def,rulesVersion:snapshot.rulesVersion,evidenceRefs:[def.source],core:!!snapshot.board?.some(e=>e.id===action.target),supply:!!snapshot.hand?.some(e=>e.id===action.entityId),payoff:profile?.effect?.kind===def.effectKind&&c.terminal===false,triggerCap:1,actions:[action]},snapshot,budget));
 }
 return reports;
}

// Compile observed purchase/cast chains with exactly the candidate transition used by search.
function compileCandidateRoutes({snapshot,candidates=[],legal=[],budget={}}) {
 const plans=[],missingFacts=[];const now=budget.now||(()=>_reqPerfHooks().performance.now());
 if(!snapshot.rulesVersion||!Number.isInteger(snapshot.boardMax)||!Number.isInteger(snapshot.handMax)||!Number.isFinite(budget.remainingMs)||!Number.isFinite(budget.deadline))return {plans,missingFacts:['RULE_CAPACITY_OR_TIME_UNKNOWN']};
 const {applyCandidateTransition}=require('./effect-transition');
 const casts=candidates.filter(c=>c.action?.kind==='play'&&c.terminal===false&&ROUTES.some(r=>r.cardId===c.action.cardId));
 for(const cast of casts){
  if(now()>=budget.deadline){missingFacts.push('SEARCH_BUDGET_EXHAUSTED');break;}
  const buy=candidates.find(c=>c.action.kind==='buy'&&c.action.entityId===cast.action.entityId);
  const held=snapshot.hand.some(e=>e.id===cast.action.entityId);
  if(!held&&!buy)continue;
  const chain=held?[cast]:[buy,cast];
  if(chain.some(c=>c.terminal))continue;
  const first=chain[0].action;
  if(!legal.some(a=>a.kind===first.kind&&a.entityId===first.entityId&&(first.optionIndex==null||a.optionIndex===first.optionIndex)&&(first.target==null||a.target===first.target||a.targets?.includes(first.target))))continue;
  let node={...makeSearchState(snapshot),steps:[],transitionEvents:[]},duration=0;const checks=[];let valid=true;
  for(const c of chain){
   if(now()>=budget.deadline){valid=false;missingFacts.push('SEARCH_BUDGET_EXHAUSTED');break;}
   duration+=c.durationMs??1200;if(duration+600>budget.remainingMs){valid=false;break;}
   const prev=node;const result=applyCandidateTransition(node,c,{strict:true});
   if(result.status!=='known'){valid=false;break;}
   node={...result.nextState,steps:[...prev.steps,c.action]};
   checks.push({cost:c.cost,gainGold:node.gold-prev.gold+c.cost,gold:node.gold,boardSize:node.board.length,handSize:node.hand.length,known:true});
  }
  if(!valid)continue;
  const def=ROUTES.find(r=>r.cardId===cast.action.cardId);
  plans.push({routeId:def.routeId,completeRoute:true,steps:node.steps,firstAction:first,candidateChain:chain,predictedState:node,estimatedDurationMs:duration,completion:{closed:true,obligations:[]},resourceOutcome:{gold:node.gold,boardSize:node.board.length,handSize:node.hand.length},foundationProof:{initial:{gold:snapshot.gold,boardSize:snapshot.board.length,handSize:snapshot.hand.length},boardMax:snapshot.boardMax,handMax:snapshot.handMax,steps:checks,closed:true},coverage:'known-prefix',rulesVersion:snapshot.rulesVersion});
 }
 return {plans,missingFacts};
}
return { compileResourceRoute, inspectResourceRoutes, ROUTES, compileCandidateRoutes };
})();
const { deferredKind, deferredPurchaseBonus, shouldHoldDeferred } = (() => {
// 「越晚打出越值钱」的牌：价值随**当前本数**走，不随购买时的本数走。
//
// 典型：附魔链索（BG28_512，1 本）——「随机偷取酒馆中的一个随从」。
// 1 本时买下来只要 2-3 金，等到 5-6 本再打出，偷到的就是 5-6 本随从，
// 回报率远高于任何同价位的即时收益。类似还有"发现等级X的随从""获取一张等级X的牌"。
//
// 之前的问题：这类牌按"现在打出的收益"估值（偷一个 1 本随从），
// 于是永远不值得买，也永远想不起来留。用户的原话：
// "前期买下来、后期高本回报率很高的卡也应该提升权重"。

const DEFERRED_KINDS = [
  { id: 'steal-tavern-minion', re: /偷取酒馆中的一个随从|偷取酒馆中随机一个随从/ },
  { id: 'discover-by-tier', re: /发现.{0,10}等级\s*\d/ },
  { id: 'gain-by-tier', re: /获取.{0,8}等级\s*\d/ },
];

const cache = new Map();

function deferredKind(cardId, card) {
  if (!cardId) return null;
  const text = String((card && (card.text || card.textPlain)) || '').replace(/<[^>]*>/g, '');
  const key=cardId+':'+text;if(cache.has(key))return cache.get(key);
  const hit = text ? DEFERRED_KINDS.find(k => k.re.test(text)) : null;
  const result = hit ? hit.id : null;
  if(cache.size>2048)cache.clear();cache.set(key, result);
  return result;
}

// 值不值得为了"晚点打"而先买下来。剩余回合越多、当前本数越低，越值钱。
function deferredPurchaseBonus({ kind, tier, round }) {
  if (!kind) return 0;
  const r = Number.isFinite(round) ? round : 0;
  const t = Number.isFinite(tier) ? tier : 1;
  if (r < 3 || r > 11) return 0;
  const roundsLeft = Math.max(0, 12 - r);
  // 现在就能吃到高档收益时不再溢价（已经该直接打出了）。
  const tierGap = Math.max(0, 6 - t);
  if (tierGap === 0) return 0;
  return Math.min(1.2, 0.12 * roundsLeft + 0.08 * tierGap);
}

// 该不该继续捏在手里：本数没起来之前不打。
function shouldHoldDeferred({ kind, tier, round,upgradeReachable=false,expectedCashoutRound=null,handSize=0,lethalRisk=false }) {
  if (!kind) return false;
  const t = Number.isFinite(tier) ? tier : 0;
  const r = Number.isFinite(round) ? round : 0;
  if (r < 3) return false;   // 太早，先留着没意义，但也不至于打
  if(r>=10||handSize>=9||lethalRisk)return false;
  // A fixed-level discover does not improve by holding it at a higher Tavern.
  if(kind!=='steal-tavern-minion')return false;
  return t<5&&upgradeReachable===true&&Number.isFinite(expectedCashoutRound)
    &&expectedCashoutRound<=r+2;
}
return { deferredKind, deferredPurchaseBonus, shouldHoldDeferred };
})();
const { growthEconomy, rankGrowthPlans } = (() => {
const id=e=>e?.id??e?.entityId;
const stats=e=>[e?.tags?.ATK??e?.attack,e?.tags?.HEALTH??e?.health];
function growthEconomy(line,snapshot){
 const unknown=[];const proof=line.foundationProof,steps=line.steps||[];
 const empty=(status,reason)=>({status,unknown:[reason],knownCycles:null,retainedStatGain:null,
  statPerGold:null,statPerSecond:null,goldSpent:null,goldReturned:null,netGoldSpent:null});
 if(line.searchStatus!=='complete'||line.completion?.closed===false||line.completion?.obligations?.length
  ||!proof?.closed||proof.steps?.length!==steps.length)return empty('unknown','incomplete-proof');
 if(!Number.isInteger(proof.boardMax)||!Number.isInteger(proof.handMax)||proof.boardMax<1||proof.handMax<1)
  return empty('unknown','capacity-proof-missing');
 if(proof.initial?.gold!==snapshot.gold||proof.initial?.boardSize!==snapshot.board.length
  ||proof.initial?.handSize!==snapshot.hand.length)return empty('unknown','snapshot-proof-mismatch');
 let gold=snapshot.gold,goldSpent=0,goldReturned=0,peakBoard=snapshot.board.length,peakHand=snapshot.hand.length;
 const resources=[];
 for(let i=0;i<steps.length;i++){
  const p=proof.steps[i];
  if(!p.known||![p.cost,p.gainGold,p.gold,p.boardSize,p.handSize].every(Number.isFinite)
   ||p.cost<0||p.gainGold<0||p.gold<0||p.boardSize<0||p.boardSize>proof.boardMax
   ||p.handSize<0||p.handSize>proof.handMax||gold-p.cost+p.gainGold!==p.gold)return empty('unknown','resource-proof-mismatch');
  gold=p.gold;goldSpent+=p.cost;goldReturned+=p.gainGold;
  peakBoard=Math.max(peakBoard,p.boardSize);peakHand=Math.max(peakHand,p.handSize);
  resources.push({kind:steps[i].kind,entityId:steps[i].entityId,cost:p.cost,returned:p.gainGold,gold});
 }
 const end=proof.steps.at(-1),out=line.resourceOutcome;
 if(!end||out?.gold!==gold||out.boardSize!==end.boardSize||out.handSize!==end.handSize
  ||line.board?.length!==end.boardSize)return empty('unknown','terminal-proof-mismatch');
 const duration=line.estimatedDurationMs??line.durationMs;
 if(!Number.isFinite(duration)||duration<=0)return empty('unknown','duration-unknown');
 if(Number.isFinite(snapshot.remainingMs)&&duration+600>snapshot.remainingMs)return empty('unfinishable','insufficient-time');
 let gain=0,loss=0,permanentGain=0;
 const facts=[...new Map((line.valueLedger?.facts||[]).map(f=>[f.key,f])).values()];
 for(const old of snapshot.board){
  const next=line.board.find(e=>id(e)===id(old)&&e.cardId===old.cardId);
  const prior=stats(old);
  if(!prior.every(Number.isFinite)){unknown.push('unknown-board-stats');continue;}
  if(!next){loss+=prior[0]+prior[1];continue;}
  const after=stats(next);
  if(!after.every(Number.isFinite)){unknown.push('unknown-board-stats');continue;}
  const delta=Math.max(0,after[0]-prior[0])+Math.max(0,after[1]-prior[1]);
  gain+=delta;
  const related=facts.filter(f=>String(f.targetId)===String(id(old))||f.targetId==='board');
  const permanent=related.filter(f=>f.phase==='recruit'&&f.lifetime==='permanent'&&f.uncertainty==='deterministic'
    &&Number.isFinite(f.benefit)&&f.benefit>=0);
  // Only quantified ledger evidence can explain permanent growth. Unknown
  // and temporary effects cannot borrow a different effect's attribution.
  if(!line.valueLedger?.conflicts?.length&&related.length&&related.every(f=>permanent.includes(f)))
   permanentGain+=Math.min(delta,permanent.reduce((n,f)=>n+f.benefit,0));
  loss+=Math.max(0,prior[0]-after[0])+Math.max(0,prior[1]-after[1]);
 }
 if(gain>permanentGain)unknown.push('unattributed-stat-delta-not-permanent-growth');
 const casts=new Set(steps.filter(s=>s.growthRouteIds?.length||s.spellGrowthExpected||s.shopGrowthExpected||s.purchaseGrowthExpected||s.purchaseCopyExpected)
  .map(s=>[s.kind,s.entityId,s.target??'',s.subOptionIndex??''].join(':')));
 return {status:unknown.length?'partial':'modeled',basis:'predicted-from-known-transitions-requires-receipt',unknown,
  resources,goldSpent,goldReturned,netGoldSpent:snapshot.gold-gold,peakBoard,peakHand,
  retainedStatGain:gain,permanentStatGain:permanentGain,permanentGainBasis:'quantified-ledger-lower-bound',
  lostStats:loss,knownCycles:casts.size,estimatedDurationMs:duration,
  statPerGold:goldSpent>0?permanentGain/goldSpent:null,statPerSecond:permanentGain/(duration/1000)};
}
function rankGrowthPlans(lines,snapshot){
 return lines.map(line=>{
  const economy=growthEconomy(line,snapshot),originalScore=line.originalScore??line.score;
  // Terminal board value already prices stats. This bounded efficiency prior
  // separates close alternatives, never multiplies or re-adds raw stat gain.
  const bonus=economy.status==='modeled'&&economy.knownCycles>0&&economy.lostStats===0
   ?Math.min(.2,Math.log1p(economy.statPerSecond)*.04):0;
  return {...line,originalScore,growthEconomy:economy,efficiencyAdjustment:bonus,score:originalScore+bonus};
 }).sort((a,b)=>b.score-a.score||(a.durationMs||0)-(b.durationMs||0));
}
return { growthEconomy, rankGrowthPlans };
})();
Object.assign(module.exports,{cenariusBinding,cenariusCandidate,validateCenarius,captureCapacity,captureCenarius,verifyCenarius,
 captureGoldCapSpell,verifyGoldCapSpell,observeDiscardCapacity,observedGoldCap,corruptedCoinSource,
 CORRUPTED_COIN_PORTRAIT,corruptedCoinPortraitRule,
 projectGoldCap,projectGoldCapSpell,projectDiscardCapacity,capacityApplication,observeChoiceCapacity,observeAutomaticCastCapacity,
 GOBLIN_WALLET,walletDefinition,walletSelectionValue,projectEndTurnWallets,observeEndTurnWallet,observeEndTurnCapacity,goldSpentGrowth});

Object.assign(module.exports,{compileResourceRoute,inspectResourceRoutes,ROUTES,compileCandidateRoutes,deferredKind,deferredPurchaseBonus,shouldHoldDeferred,growthEconomy,rankGrowthPlans});
