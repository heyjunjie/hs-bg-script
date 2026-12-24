'use strict';
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _modDataCardCatalog = require('../data/card-catalog.json');
const tempo=require('./tempo-plan');
const runtime=require('./spell-runtime-context');
const slots=require('../data/current-script-slots');
const equal=require('node:util').isDeepStrictEqual;
const WALLET='BG35_MagicItem_814',OMU='TB_BaconShop_HP_082',OIL='BG30_MagicItem_705',OIL_REDUCTION=3;
const DISCOUNTS={BGS_055:{dbfId:61055,amount:1},TB_BaconUps_126:{dbfId:62186,amount:2}},
 AURAS={BG30_118:{dbfId:113146,amount:1},BG30_118_G:{dbfId:113147,amount:2}},
 FLOWER='BG36_MagicItem_300',integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=text=>String(text??'').replace(/<[^>]*>|\s/g,'');
function quoteCost(node,action=null){
 const e=node.upgradeEntity,t=e?.tags||{},fixed=_modDataCardCatalog.records[e?.cardId],
  current=_reqDataCurrentVisibleState();
 if(!e||!/^TB_BaconShopTechUp\d+_Button$/.test(e.cardId)||fixed?.printed.type!=='GAME_MODE_BUTTON'
  ||fixed.printed.tier!==node.tier+1||!Number.isSafeInteger(node.tier)||node.tier<1
  ||!Number.isSafeInteger(node.playerId)||node.playerId<=0
  ||!Number.isSafeInteger(e.id??e.entityId)||(e.id??e.entityId)<=0
  ||t.CONTROLLER!==node.playerId||t.ZONE!=='PLAY'
  ||t.CARDTYPE!=null&&!['GAME_MODE_BUTTON','BATTLEGROUND_HERO_BUDDY'].includes(t.CARDTYPE)
  ||!integer(t.COST)||!current.currentTag(e,'COST')
  ||action&&(action.kind!=='techUp'||action.entityId!==(e.id??e.entityId)||action.cardId!==e.cardId))return null;
 return t.COST;
}
function buttonExpectation(node,action){
 const cost=quoteCost(node,action),context=runtime.stamp(node);
 return cost!=null&&context?{context,entityId:action.entityId,cardId:action.cardId,tier:node.tier,cost}:null;
}
function captureButton(state,action,{receipt=true}={}){
 const context=runtime.observedStamp(state),raw=state.entities.get(action.entityId);
 const upgradeEntity=raw&&(state.currentEntity?.(raw)??raw);
 const rawHero=state.myHero?.(),hero=rawHero&&(state.currentEntity?.(rawHero)??rawHero);
 const tier=hero?.tags.PLAYER_TECH_LEVEL??hero?.tags.TECH_LEVEL;
 return {context,tier,quote:buttonExpectation({...context,tier,upgradeEntity},action),
  gold:state.snapshot()?.me?.gold,
  ...(receipt?{payment:require('./spend-trinket-model').captureGoldPayment(state,action)}:{})};
}
function validateButton(state,action){
 const current=captureButton(state,action,{receipt:false});
 return !!current.quote&&equal(current.quote,action.upgradeButtonExpected)&&current.gold>=current.quote.cost;
}
function verifyButton(action,before,after){
 const expected=action.upgradeButtonExpected,p=before?.upgradeButtonProof,q=after?.upgradeButtonProof;
 if(!p||!q||!equal(p.quote,expected)||!equal(q.context,expected.context)
  ||q.tier!==expected.tier+1||!integer(p.gold)||!integer(q.gold)||p.gold<expected.cost)return false;
 if(action.upgradeRefundExpected)return verify(action,before,after);
 return p.gold-q.gold===expected.cost||expected.cost>0
  &&!!require('./spend-trinket-model').observedGoldPayment(p.payment,q.payment,expected);
}
function oilDefinition(card){
 const fixed=_modDataCardCatalog.records[OIL];
 return card?.id===OIL&&card.dbfId===fixed.identity.dbfId&&card.set==='Battlegrounds'
  &&card.type==='Battleground_trinket'&&card.spellSchool==='LESSER_TRINKET'&&card.text===fixed.printed.templateText;
}
function oilQuote(ctx){
 const cap=ctx.maxTavernTier??ctx.game?.maxTavernTier,cost=quoteCost(ctx);
 if(integer(cap)&&integer(ctx.tier)&&ctx.tier>=cap)return {costBefore:null,costAfter:null,saved:0,repeatReduction:0};
 return {costBefore:cost,costAfter:cost==null?null:Math.max(0,cost-OIL_REDUCTION),
  saved:cost==null?null:Math.min(OIL_REDUCTION,cost),repeatReduction:OIL_REDUCTION};
}
function beginOil(state,block,source,cards){
 if(block.type!=='TRIGGER'||block.observation?.channel!=='PowerTaskList'||state.turn%2!==1
  ||!oilDefinition(cards?.getCard?.(OIL,false)))return null;
 const player=state.humanPlayer(),owner=player?.playerId,
  current=_reqDataCurrentVisibleState(),step=state.entities.get(state.parser.gameEntityId)?.tags.STEP,
  startStep=['MAIN_READY','MAIN_START_TRIGGERS'].includes(step),
  acquired=block.effectIndex===1&&block.triggerKeyword==='TAG_NOT_SET'&&(state.phase==='recruit'||startStep),
  start=block.effectIndex===0&&block.triggerKeyword==='TRIGGER_VISUAL'&&startStep,tier=state.heroInfo(state.myHero())?.tier;
 if((!acquired&&!start)||source.tags.CONTROLLER!==owner||source.tags.BACON_TRINKET!==1
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
 const cardId=`TB_BaconShopTechUp${String(tier+1).padStart(2,'0')}_Button`;
 const button=[...state.entities.values()].find(e=>e.cardId===cardId&&e.tags.CONTROLLER===owner&&e.tags.ZONE==='PLAY'),
  cost=quoteCost({upgradeEntity:button,tier,playerId:owner});
 if(cost==null)return null;
 return {gameId:state.gameId,turn:state.turn,owner,playerEntityId:player.entityId,tier,
  frameId:block.frameId,streamId:block.streamId,epoch:block.epoch,startLine:block.observation.line,
  sourceEntityId:block.entityId,sourceCardId:OIL,timing:acquired?'acquisition':'turn-start',
  buttonEntityId:button.id,buttonCardId:button.cardId,costBefore:cost,expectedCost:Math.max(0,cost-OIL_REDUCTION)};
}
function observeOilTag(state,oil,event){
 if(!oil||oil.gameId!==state.gameId||oil.turn!==state.turn||!['COST','1469'].includes(String(event.tag)))return null;
 const ledger=state.parser.lifeResourceLedger(),mark=event.entity.tagSources?.[event.tag];
 if(ledger.streamId!==oil.streamId||ledger.epoch!==oil.epoch||ledger.lost||mark?.channel!=='PowerTaskList'
  ||mark.line<=oil.startLine)return null;
 // The client updates the player's upgrade discount inside the trinket
 // trigger, then may publish the button price in a subsequent task.
 if(String(event.tag)==='1469'&&event.entity.id===oil.playerEntityId&&ledger.frames.at(-1)?.frameId===oil.frameId
  &&integer(event.prev)&&event.value-event.prev===OIL_REDUCTION)
  oil.accumulator={before:event.prev,after:event.value,line:mark.line};
 if(event.tag==='COST'&&event.entity.id===oil.buttonEntityId&&event.entity.cardId===oil.buttonCardId
  &&event.entity.tags.CONTROLLER===oil.owner&&event.entity.tags.ZONE==='PLAY'
  &&event.prev===oil.costBefore&&event.value===oil.expectedCost&&oil.accumulator)
  oil.costLine=mark.line;
 return oilReceipt(oil);
}
function closeOil(oil,block){
 if(!oil||block.frameId!==oil.frameId||block.streamId!==oil.streamId||block.epoch!==oil.epoch
  ||!block.completed||block.lost)return null;
 oil.triggerClosedLine=block.completedAtSource.line;
 return oilReceipt(oil);
}
function oilReceipt(oil){
 if(!oil.triggerClosedLine||!oil.accumulator||!oil.costLine)return null;
 return {type:'trinketUpgradeDiscount',schema:'trinket-upgrade-discount/v1',...oil,costAfter:oil.expectedCost,
  saved:oil.costBefore-oil.expectedCost,status:'confirmed',actualGainConfirmed:true,trainingLabel:false};
}
function discountDefinition(entity,cards,kind){
 const c=cards?.getCard?.(entity.cardId,false),rule=DISCOUNTS[entity.cardId],
  text=kind==='battlecry'?`战吼：升级酒馆所需的铸币减少（${rule.amount}）枚。`
   :'在你刷新后，升级酒馆所需的铸币减少（1）枚。';
 return c?.id===entity.cardId&&c.dbfId===(kind==='battlecry'?rule.dbfId:133340)
  &&c.set==='Battlegrounds'&&c.type===(kind==='battlecry'?'Minion':'Battleground_trinket')
  &&plain(c.text)===text&&[entity.tags?.CARDTEXT,entity.cardText].every(value=>value==null||plain(value)===text);
}
function isDiscountBattlecry(entity,cards){
 return Object.hasOwn(DISCOUNTS,entity?.cardId)&&discountDefinition(entity,cards,'battlecry');
}
function inspectBattlecryDiscount(node,source,cards,{zone='HAND',replays=1}={}){
 const current=_reqDataCurrentVisibleState(),activity=require('../data/current-activity');
 if(!source||source.tags?.CONTROLLER!==node.playerId||!current.visible(source,{zones:[zone]})
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||!isDiscountBattlecry(source,cards))return {status:'observation-boundary',
   reason:zone==='PLAY'?'upgrade-discount-current-replay-source-unbound':'upgrade-discount-current-battlecry-source-unbound'};
 const repeat=require('./battlecry-repeat').battlecryRepeats(node,id=>cards.getCard(id,false),{source,replays});
 if(repeat.status!=='known')return {status:'observation-boundary',reason:repeat.reason};
 return {status:'known',source:{entityId:source.id??source.entityId,cardId:source.cardId,kind:'battlecry',
  amount:DISCOUNTS[source.cardId].amount,count:repeat.count,repeatSources:repeat.sources,consumed:repeat.consumed}};
}
function applySingleDiscount(node,draft,candidate,cards,{zone='HAND'}={}){
 const action=candidate.action,cardFor=id=>cards?.getCard?.(id,false),sources=[],
  current=_reqDataCurrentVisibleState(),
  actors=require('./battlecry-replay-actor'),
  boundary=reason=>({status:'observation-boundary',reason});
 let replayActor=null;
 if(action.kind==='play'){
  const source=(zone==='PLAY'?node.board:node.hand||[]).find(e=>(e.id??e.entityId)===action.entityId),rule=DISCOUNTS[action.cardId??source?.cardId];
  if(!rule)return {status:'none'};
  if(!source||action.cardId!=null&&action.cardId!==source.cardId)return boundary('upgrade-discount-current-battlecry-source-unbound');
  const bound=inspectBattlecryDiscount(node,source,cards,{zone});
  if(bound.status!=='known')return bound;
  sources.push(bound.source);
 }else if(actors.matchesAction(action)){
  const source=(node.board||[]).find(e=>(e.id??e.entityId)===action.target),rule=DISCOUNTS[source?.cardId];
  if(!rule)return {status:'none'};
  const actor=actors.sourceBinding(node,actors.findSource(node,action.entityId),cardFor);
  if(!actors.parametersMatch(action,actor)||(source.id??source.entityId)===actor.entityId)return boundary('upgrade-discount-current-replay-source-unbound');
  const bound=inspectBattlecryDiscount(node,source,cards,{zone:'PLAY',replays:actor.replays});
  if(bound.status!=='known')return bound;
  replayActor={kind:action.kind,...actor};
  sources.push(bound.source);
 }else if(action.kind==='refresh'){
  const maxTier=node.maxTavernTier??node.game?.maxTavernTier;
  if(integer(maxTier)&&node.tier>=maxTier)return {status:'none'};
  for(const source of (node.trinkets||[]).filter(e=>e.cardId===FLOWER)){
   if(source.tags?.CONTROLLER!==node.playerId
    ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
    ||!discountDefinition(source,cards,'refresh'))return boundary('upgrade-discount-current-refresh-source-unbound');
   sources.push({entityId:source.id??source.entityId,cardId:source.cardId,kind:'refresh',amount:1});
  }
 }else return {status:'none'};
 if(!sources.length)return {status:'none'};
 const costBefore=quoteCost(node),context=runtime.stamp(node);
 if(action.kind==='refresh'&&costBefore===0)return {status:'none'};
 if(costBefore==null||!context)return boundary('upgrade-discount-current-button-quote-unobserved');
 const reduction=sources.reduce((sum,source)=>sum+source.amount*(source.count??1),0),
  costAfter=Math.max(0,costBefore-reduction),e=node.upgradeEntity,
  expected={schema:'current-upgrade-discount/v1',context,
   button:{entityId:e.id??e.entityId,cardId:e.cardId,owner:node.playerId,tier:node.tier,costBefore,costAfter},sources,reduction,
   ...(replayActor?{replayActor}:{})};
 const {upgradeAuraBasis,...observed}=e;
 draft.upgradeEntity={...observed,tags:{...e.tags,COST:costAfter}};
 // The existing battlecry-board-growth owner consumes one-shot repeats.
 // This primary only reads the pre-action entitlement and changes its quote.
 return {status:'known',expected};
}
function observeAura(ctx,cards){
 const sources=[],unknown=[],activity=require('../data/current-activity');
 for(const source of ctx.board||[]){
  const rule=AURAS[source.cardId];if(!rule)continue;
  const t=source.tags||{},identity={entityId:source.id??source.entityId,cardId:source.cardId},
   unresolved=reason=>unknown.push({...identity,reason});
  if(t.CONTROLLER!==ctx.playerId){if(t.CONTROLLER==null)unresolved('upgrade-aura-source-owner-unobserved');continue;}
  if(t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'||!Number.isSafeInteger(identity.entityId)||identity.entityId<=0){unresolved('upgrade-aura-current-source-unbound');continue;}
  const silenced=activity.read(source,'SILENCED').value,dormant=activity.read(source,'DORMANT').value;
  if(silenced===true||dormant===true)continue;
  if(silenced==null||dormant==null){unresolved('upgrade-aura-source-activity-unobserved');continue;}
  const c=cards?.getCard?.(source.cardId,false),text=`升级酒馆消耗的铸币减少（${rule.amount}）枚。`;
  if(c?.id!==source.cardId||c.dbfId!==rule.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
   ||plain(c.text)!==text||[t.CARDTEXT,source.cardText].some(value=>value!=null&&plain(value)!==text)){
   unresolved('upgrade-aura-definition-unbound');continue;
  }
  sources.push({...identity,amount:rule.amount});
 }
 const order=(a,b)=>String(a.entityId).localeCompare(String(b.entityId))||a.cardId.localeCompare(b.cardId);
 sources.sort(order);unknown.sort(order);
 return {status:unknown.length?'unknown':'known',amount:unknown.length?null:sources.reduce((sum,s)=>sum+s.amount,0),sources,
  ...(unknown.length?{unknown}:{})};
}
function clearAuraQuote(node,draft){
 const e=draft.upgradeEntity??node.upgradeEntity;if(!e)return;
 const {upgradeAuraBasis,...observed}=e,{COST,...tags}=e.tags||{};
 draft.upgradeEntity={...observed,tags};
}
function projectSingleAuraQuote(node,draft,candidate,cards,{primaryExpected=null,forceReceipt=false}={}){
 const before=observeAura(node,cards),after=observeAura(draft,cards),
  e=node.upgradeEntity,context=runtime.stamp(node),costBefore=quoteCost(node),
  prior=e?.upgradeAuraBasis;
 if(draft.tier!==node.tier)return {status:'none'};
 if(equal(before,after)&&(!forceReceipt||before.status!=='known'||costBefore==null))return {status:'none'};
 const unknown=reason=>{clearAuraQuote(node,draft);return {status:'quote-unknown',reason};};
 if(costBefore==null||!context||!draft.upgradeEntity
  ||(draft.upgradeEntity.id??draft.upgradeEntity.entityId)!==(e.id??e.entityId)||draft.upgradeEntity.cardId!==e.cardId)
  return unknown('upgrade-aura-current-button-quote-unobserved');
 if(before.status!=='known'||after.status!=='known')return unknown('upgrade-aura-current-sources-unobserved');
 const identity={entityId:e.id??e.entityId,cardId:e.cardId,owner:node.playerId,tier:node.tier,context},
  sameBasis=prior&&['entityId','cardId','owner','tier'].every(key=>prior[key]===identity[key])&&equal(prior.context,context)
   &&integer(prior.cost)&&integer(prior.amount)&&Math.max(0,prior.cost+prior.amount-before.amount)===costBefore;
 let basis=primaryExpected?{...identity,cost:primaryExpected.button.costAfter,amount:before.amount}
  :sameBasis?prior:costBefore>0||before.amount===0?{...identity,cost:costBefore,amount:before.amount}:null;
 const delta=after.amount-before.amount,
  maxAfter=basis?Math.max(0,basis.cost+basis.amount-after.amount):Math.max(0,before.amount-after.amount),
  costAfter=basis||maxAfter===0?maxAfter:null,
  expected={...(primaryExpected||{}),schema:'current-upgrade-discount/v1',context,
   button:{entityId:identity.entityId,cardId:e.cardId,owner:node.playerId,tier:node.tier,costBefore,costAfter,
    ...(costAfter==null?{costAfterBounds:{min:0,max:maxAfter}}:{})},
   sources:primaryExpected?.sources||[],reduction:primaryExpected?.reduction??0,
   aura:{before,after,delta},...(primaryExpected?{primary:primaryExpected}:{})};
 if(costAfter==null){clearAuraQuote(node,draft);return {status:'unknown',expected};}
 const {upgradeAuraBasis,...observed}=draft.upgradeEntity;
 draft.upgradeEntity={...observed,tags:{...observed.tags,COST:costAfter},...(basis?{upgradeAuraBasis:basis}:{})};
 return {status:'known',expected};
}
function currentDiscountContract(ctx,action,cards){
 const expected=action.upgradeDiscountExpected;if(expected?.schema!=='current-upgrade-discount/v1')return null;
 if(expected.hp088)return bindHp088Contract(ctx,action,cards);
 if(!expected.aura&&!expected.primary){
  const current=applyDiscount(ctx,{...ctx},{action},cards);
  return current.status==='known'&&equal(current.expected,expected)?current.expected:null;
 }
 const e=ctx.upgradeEntity,b=expected.button;
 if(!e||!equal(runtime.stamp(ctx),expected.context)||quoteCost(ctx)!==b.costBefore
  ||(e.id??e.entityId)!==b.entityId||e.cardId!==b.cardId||ctx.playerId!==b.owner||ctx.tier!==b.tier
  ||expected.aura&&!equal(observeAura(ctx,cards),expected.aura.before))return null;
 if(expected.primary){
  const primary=applyDiscount(ctx,{...ctx},{action},cards);
  if(primary.status!=='known'||!equal(primary.expected,expected.primary))return null;
 }
 return expected;
}
function validateDiscountAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return false;
 if(action.upgradeDiscountExpected?.aura){
  const actions=require('../actions');
  if(!actions.legalActions(state,state.parser?.options).some(live=>actions.matchesLegalAction(action,live)))return false;
 }
 return !!currentDiscountContract(ctx,action,{getCard:cardFor});
}
function bindRefreshDiscount(action,ctx,cardFor){
 if(action.kind!=='refresh'||!(ctx.trinkets||[]).some(e=>e.cardId===FLOWER))return action;
 const projected=applyDiscount(ctx,{...ctx},{action},{getCard:cardFor});
 return projected.status==='known'?{...action,upgradeDiscountExpected:projected.expected}:action;
}
function resolveForecast(action,state,live){
 const cardFor=state.cardFor,prior=action.upgradeDiscountExpected,
  ctx=state.recruitContextForActivation?.()??runtime.fromState(state,cardFor);
 if(typeof cardFor!=='function'||!ctx||prior?.schema!=='current-upgrade-discount/v1'
  ||ctx.gameId!==state.gameId||ctx.turn!==state.turn||!equal(runtime.stamp(ctx),prior.context)
  ||!require('../actions').matchesLegalAction({...action,optionIndex:null,subOptionPosition:null,subOptionCount:null},live))return null;
 const selected={...action,...live,...require('./plan-commitment').growthActionMetadata(action),
  target:action.target??null,...(action.position!=null?{position:action.position}:{}),
  forecastOnly:false,optionIndex:live.optionIndex,
  basedOnRevision:state.stateRevision??state.optionsSeq??live.basedOnRevision},
  current=currentDiscountContract(ctx,selected,{getCard:cardFor});
 return current?{...selected,upgradeDiscountExpected:current}:null;
}
function walletSource(entity,playerId){
 if(entity?.cardId!==WALLET||entity.tags?.CONTROLLER!==playerId||
    entity.tags.ZONE!=='PLAY'||entity.tags.CARDTYPE!=='BATTLEGROUND_TRINKET')return null;
 const targetTier=slots.read(entity,1).value,amount=slots.read(entity,2).value;
 // Fixed lesser trinket 130832. Both values come from its equipped entity.
 const printed=_modDataCardCatalog.records[WALLET].printed.scriptSlots;
 return targetTier===printed[0]&&amount===printed[1]?{entityId:entity.id??entity.entityId,cardId:WALLET,targetTier,amount}:null;
}
function terms(ctx,state){
 const wallets=ctx.tier===5?(ctx.trinkets||[]).map(e=>walletSource(e,ctx.playerId)).filter(Boolean):[];
 const powerRefund=tempo.knownUpgradeRefund(ctx.heroPowers);
 return {powerRefund,wallets,refund:powerRefund+wallets.reduce((n,w)=>n+w.amount,0),
  capacity:wallets.length?require('./economy-investment').captureCapacity(state).capacity:null};
}
function expectation(node,action,cost,terms){
 if(!terms.refund)return null;
 return {schema:'known-upgrade-refund/v1',context:runtime.stamp(node),sourceEntityId:action.entityId,sourceCardId:action.cardId,
  ...(terms.powerRefund?{powerCardId:OMU}:{}),...(terms.wallets.length?{wallets:terms.wallets,capacity:terms.capacity}:{}),
  cost,refund:terms.refund,goldBefore:node.gold,goldAfter:tempo.goldAfterUpgrade(node.gold,cost,terms.refund,terms.capacity),
  tierBefore:node.tier,tierAfter:node.tier+1,scope:'owned upgrade rewards after full payment; client balance can exceed modeled floor'};
}
function capture(state,action){
 const e=action.upgradeRefundExpected,owner=state.humanPlayer()?.playerId;
 const current=id=>{const raw=state.entities.get(id);return raw&&(state.currentEntity?.(raw)??raw);};
 return {context:runtime.observedStamp(state),cost:current(action.entityId)?.tags.COST,
  ownsPassive:!!e.powerCardId&&[...state.entities.values()].some(p=>p.cardId===OMU&&p.tags.CONTROLLER===owner
   &&p.tags.ZONE==='PLAY'&&p.tags.CARDTYPE==='HERO_POWER'),
  ...(e.wallets?{wallets:e.wallets.map(w=>walletSource(current(w.entityId),owner)),
   capacity:require('./economy-investment').captureCapacity(state).capacity}:{})};
}
function verify(action,before,after){
 const e=action.upgradeRefundExpected,p=before.upgradeRefundProof,q=after.upgradeRefundProof;
 if(!p||!q||e.schema!=='known-upgrade-refund/v1'||!e.context||!equal(p.context,e.context)||!equal(q.context,e.context)
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||p.cost!==e.cost
  ||before.gold!==e.goldBefore||before.gold<e.cost||before.tier!==e.tierBefore||after.tier!==e.tierBefore+1
  ||after.tier!==e.tierAfter||e.powerCardId&&(e.powerCardId!==OMU||!p.ownsPassive||!q.ownsPassive))return false;
 if(e.wallets&&(!equal(e.wallets,p.wallets)||e.capacity!==p.capacity||e.wallets.some(w=>w.targetTier!==after.tier)))return false;
 const nominal=(e.powerCardId?tempo.upgradeRefundForPower(OMU):0)+(e.wallets||[]).reduce((n,w)=>n+w.amount,0);
 return nominal>0&&e.refund===nominal&&e.goldAfter===tempo.goldAfterUpgrade(before.gold,e.cost,nominal,e.capacity)
  &&Number.isFinite(after.gold)&&after.gold>=e.goldAfter;
}
const HP088='TB_BaconShop_HP_088',WORLD_SCHEMA='hp088-upgrade-worlds/v1';
function hp088Sources(ctx,cards){
 const current=_reqDataCurrentVisibleState(),c=cards?.getCard?.(HP088,false),
  text='在你使用3张元素牌后，升级酒馆所需的铸币减少（3）枚。';
 return (ctx.heroPowers||[]).filter(e=>e.cardId===HP088).flatMap(e=>
  c?.id===HP088&&c.dbfId===64476&&c.type==='Hero_power'&&c.set==='Battlegrounds'&&plain(c.text)===text
   &&e.tags?.CONTROLLER===ctx.playerId&&current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})
   &&!e.tags.SILENCED&&!e.tags.DORMANT&&[e.tags.CARDTEXT,e.cardText].every(t=>t==null||plain(t)===text)
   ?[{entityId:e.id??e.entityId,cardId:HP088,owner:ctx.playerId,dbfId:64476,text}]:[])
  .sort((a,b)=>a.entityId-b.entityId);
}
const uniqueWorlds=worlds=>[...new Map(worlds.map(w=>[JSON.stringify(w),w])).values()];
function hp088Progress(node,sources){
 const stored=(node.heroPowers||[]).map(e=>e.hp088ProgressKnowledge).find(k=>k?.schema===WORLD_SCHEMA
  &&k.gameId===node.gameId&&k.owner===node.playerId&&k.sources.some(s=>sources.some(current=>current.entityId===s.entityId&&current.cardId===s.cardId)));
 return stored?.progressWorlds.map(progress=>progress.filter(p=>sources.some(s=>s.entityId===p.entityId)))??null;
}
function priceWorld(node,world){
 const {upgradeDiscountWorlds,upgradeAuraBasis,...e}=node.upgradeEntity;
 return {...node,upgradeEntity:{...e,tags:{...e.tags,COST:world.cost},...(world.auraBasis?{upgradeAuraBasis:world.auraBasis}:{})}};
}
function hp088Worlds(node,sources){
 const e=node.upgradeEntity,prior=e?.upgradeDiscountWorlds,cost=quoteCost(node),context=runtime.stamp(node);
 if(!e||!context)return [];
 const same=prior?.schema===WORLD_SCHEMA&&prior.context?.gameId===context.gameId&&prior.context.playerId===context.playerId,
  sameQuote=same&&equal(prior.context,context)&&prior.entityId===(e.id??e.entityId)&&prior.cardId===e.cardId&&prior.tier===node.tier;
 let worlds=same?prior.worlds.map(w=>({...w,progress:w.progress.filter(p=>sources.some(s=>s.entityId===p.entityId))})):[];
 if(worlds.length&&cost!=null)worlds=sameQuote?worlds.filter(w=>w.cost===cost):worlds.map(w=>({...w,cost,auraBasis:e.upgradeAuraBasis??null}));
 if(sameQuote&&prior.worlds.length&&!worlds.length){
  const progress=hp088Progress(node,sources);
  if(!progress)return [];
  worlds=progress.map(progress=>({cost,progress,auraBasis:e.upgradeAuraBasis??null}));
 }
 if(!worlds.length){if(cost==null)return [];
  worlds=(hp088Progress(node,sources)??[[]]).map(progress=>({cost,progress,auraBasis:e.upgradeAuraBasis??null}));}
 for(const source of sources)worlds=worlds.flatMap(w=>w.progress.some(p=>p.entityId===source.entityId)?[w]
  :[0,1,2].map(value=>({...w,progress:[...w.progress,{entityId:source.entityId,value}].sort((a,b)=>a.entityId-b.entityId)})));
 return uniqueWorlds(worlds);
}
function storeHp088Worlds(draft,node,sources,worlds){
 const e=draft.upgradeEntity??node.upgradeEntity,{COST,...tags}=e.tags||{},
  {upgradeAuraBasis,upgradeDiscountWorlds,...base}=e,values=worlds.map(w=>w.cost),known=values.length&&values.every(n=>n===values[0]);
 draft.upgradeEntity={...base,tags:{...tags,...(known?{COST:values[0]}:{})},
  ...(known&&worlds.every(w=>equal(w.auraBasis,worlds[0].auraBasis))&&worlds[0].auraBasis?{upgradeAuraBasis:worlds[0].auraBasis}:{}),
  upgradeDiscountWorlds:{schema:WORLD_SCHEMA,context:runtime.stamp(node),entityId:e.id??e.entityId,cardId:e.cardId,tier:node.tier,sources,worlds:uniqueWorlds(worlds)}};
}
function hp088Expected(node,sources,worlds,play){
 const e=node.upgradeEntity,after=worlds.map(w=>w.after.cost),before=worlds.map(w=>w.before.cost),
  sameAfter=after.every(n=>n===after[0]),sameBefore=before.every(n=>n===before[0]),
  primary=worlds[0].primary&&worlds.every(w=>equal(w.primary,worlds[0].primary))?worlds[0].primary:null,
  reduction=worlds.every(w=>w.reduction===worlds[0].reduction)?worlds[0].reduction:null;
 return {...(primary||{}),schema:'current-upgrade-discount/v1',context:runtime.stamp(node),
  button:{entityId:e.id??e.entityId,cardId:e.cardId,owner:node.playerId,tier:node.tier,
   costBefore:sameBefore?before[0]:null,costAfter:sameAfter?after[0]:null,
   ...(!sameBefore?{costBeforeBounds:{min:Math.min(...before),max:Math.max(...before)}}:{}),
   ...(!sameAfter?{costAfterBounds:{min:Math.min(...after),max:Math.max(...after)}}:{})},
  sources:[...(primary?.sources||[]),...sources.map(s=>({...s,kind:'elemental-play',amount:3}))],reduction,
  ...(primary?{primary}:{}),...(worlds[0].aura&&worlds.every(w=>equal(w.aura,worlds[0].aura))?{aura:worlds[0].aura}:{}),
  hp088:{sources,play,worlds}};
}
function applyDiscount(node,draft,candidate,cards,options={}){
 const sources=hp088Sources(node,cards),prior=node.upgradeEntity?.upgradeDiscountWorlds;
 if(!sources.length&&!prior)return applySingleDiscount(node,draft,candidate,cards,options);
 const worlds=hp088Worlds(node,sources);
 if(!worlds.length){clearAuraQuote(node,draft);return {status:'quote-unknown',reason:'hp088-current-quote-world-unobserved'};}
 const binding=require('./board-entry').elementalPlayBinding(node,candidate,cards),play=binding?.source?
  {entityId:binding.source.id??binding.source.entityId,cardId:binding.source.cardId,typesKnown:binding.typesKnown,elemental:binding.elemental}:null,
  advances=!sources.length||!play?[0]:play.typesKnown?[play.elemental?1:0]:[0,1],transitions=[];
 let affected=false;
 for(const world of worlds){
  const ctx=priceWorld(node,world),projected={...ctx},single=applySingleDiscount(ctx,projected,candidate,cards,options);
  if(single.status==='observation-boundary')return single;
  for(const advance of advances){
   const progress=world.progress.map(p=>({entityId:p.entityId,value:(p.value+advance)%3})),
    cycleReduction=world.progress.reduce((n,p)=>n+(advance&&p.value===2?3:0),0),
    cost=Math.max(0,projected.upgradeEntity.tags.COST-cycleReduction),reduction=(single.expected?.reduction??0)+cycleReduction,
    basis=reduction?null:projected.upgradeEntity.upgradeAuraBasis??null;
   transitions.push({before:world,after:{cost,progress,auraBasis:basis},discountCost:cost,reduction,advance,
    ...(single.expected?{primary:single.expected}:{})});
   affected||=advance>0||!!single.expected;
  }
 }
 storeHp088Worlds(draft,node,sources,transitions.map(w=>w.after));
 return affected?{status:'known',expected:hp088Expected(node,sources,uniqueWorlds(transitions),play)}:{status:'none'};
}
function projectAuraQuote(node,draft,candidate,cards,{primaryExpected=null,forceReceipt=false}={}){
 const sources=hp088Sources(node,cards);
 if(!sources.length&&!node.upgradeEntity?.upgradeDiscountWorlds&&!primaryExpected?.hp088)
  return projectSingleAuraQuote(node,draft,candidate,cards,{primaryExpected,forceReceipt});
 if(draft.tier!==node.tier)return {status:'none'};
 const input=primaryExpected?.hp088?.worlds??hp088Worlds(node,sources).map(w=>({before:w,after:w,discountCost:w.cost,reduction:0,advance:0})),
  transitions=[];let changed=false;
 for(const world of input){
  const before=priceWorld(node,world.before),after=priceWorld({...draft,upgradeEntity:draft.upgradeEntity??node.upgradeEntity},world.after),
   primary=world.primary||world.reduction?{...(world.primary||{}),button:{...(world.primary?.button||primaryExpected?.button),costAfter:world.discountCost}}:null,
   quote=projectSingleAuraQuote(before,after,candidate,cards,{primaryExpected:primary,forceReceipt});
  if(quote.status==='quote-unknown'){clearAuraQuote(node,draft);return quote;}
  changed||=quote.status!=='none';
  const b=quote.expected?.button,cost=b?.costAfter??after.upgradeEntity.tags.COST,
   costs=b?.costAfter===null?Array.from({length:b.costAfterBounds.max-b.costAfterBounds.min+1},(_,i)=>b.costAfterBounds.min+i):[cost];
  for(const value of costs)transitions.push({...world,after:{...world.after,cost:value,auraBasis:after.upgradeEntity.upgradeAuraBasis??null},
   ...(quote.expected?.aura?{aura:quote.expected.aura}:{})});
 }
 if(!transitions.length){clearAuraQuote(node,draft);return {status:'quote-unknown',reason:'hp088-current-quote-world-unobserved'};}
 storeHp088Worlds(draft,node,sources,transitions.map(w=>w.after));
 if(!changed)return {status:'none'};
 return {status:'known',expected:hp088Expected(node,sources,uniqueWorlds(transitions),primaryExpected?.hp088?.play??null)};
}
function bindHp088Contract(ctx,action,cards){
 const expected=action.upgradeDiscountExpected,e=ctx.upgradeEntity,cost=quoteCost(ctx),hp=expected.hp088;
 if(cost==null||!e||!equal(runtime.stamp(ctx),expected.context)||ctx.playerId!==expected.button.owner||ctx.tier!==expected.button.tier
  ||(e.id??e.entityId)!==expected.button.entityId||e.cardId!==expected.button.cardId||!equal(hp088Sources(ctx,cards),hp.sources))return null;
 const binding=require('./board-entry').elementalPlayBinding(ctx,{action},cards),play=binding?.source?
  {entityId:binding.source.id??binding.source.entityId,cardId:binding.source.cardId,typesKnown:binding.typesKnown,elemental:binding.elemental}:null,
  advances=!hp.sources.length||!play?[0]:play.typesKnown?[play.elemental?1:0]:[0,1],
  worlds=hp.worlds.filter(w=>w.before.cost===cost&&advances.includes(w.advance)&&(!w.aura||equal(observeAura(ctx,cards),w.aura.before))
   &&(!hp.play||play&&play.entityId===hp.play.entityId&&play.cardId===hp.play.cardId));
 const valid=worlds.filter(w=>{const projected={...priceWorld(ctx,w.before)},single=applySingleDiscount(priceWorld(ctx,w.before),projected,{action},cards);
  return single.status!=='observation-boundary'&&equal(single.expected??null,w.primary??null)
   &&w.discountCost===Math.max(0,projected.upgradeEntity.tags.COST-w.before.progress.reduce((n,p)=>n+(w.advance&&p.value===2?3:0),0));});
 return valid.length?hp088Expected(ctx,hp.sources,valid,play):null;
}
function verifyHp088QuoteWorlds(expected,p,q){
 const b=expected.button,hp=expected.hp088;
 if(!hp||!equal(p?.context,expected.context)||!equal(q?.context,expected.context)
  ||!(q.optionsRevision>p.optionsRevision)||q.optionsComplete!==true||q.physicalReady!==true
  ||!equal(p.hp088Sources,hp.sources)||!equal(q.hp088Sources,hp.sources)
  ||[p,q].some(x=>!x.button||['entityId','cardId','owner','tier'].some(k=>x.button[k]!==b[k]))
  ||!integer(p.button.cost)||!integer(q.button.cost))return {confirmed:false};
 const worlds=hp.worlds.filter(w=>w.before.cost===p.button.cost&&w.after.cost===q.button.cost
  &&(!w.aura||equal(p.aura,w.aura.before)&&equal(q.aura,w.aura.after)));
 return worlds.length?{confirmed:true,status:'confirmed',sources:hp.sources,matchedAfterWorlds:uniqueWorlds(worlds.map(w=>w.after)),
  beforeCost:p.button.cost,afterCost:q.button.cost,progressBasis:'admissible-cycle-worlds-filtered-by-observed-price; not-observed-quota'}:{confirmed:false};
}
function observedDiscountQuote(discount, before, after) {
 if(!discount||discount.quoteUnknown===true&&discount.primary)return true;
 return (discount.outcomeReceipts??[discount]).some(expected=>{
  if(expected.hp088)return verifyHp088QuoteWorlds(expected,before,after).confirmed;
  const price=expected.button.costAfter,bounds=expected.button.costAfterBounds,actual=after?.button?.cost,
   afterPriceObserved=Number.isFinite(actual)&&(Number.isFinite(price)?actual===price
    :price===null&&Number.isFinite(bounds?.min)&&Number.isFinite(bounds?.max)&&actual>=bounds.min&&actual<=bounds.max);
  return expected.schema==='current-upgrade-discount/v1'&&!!expected.context
   &&equal(before?.context,expected.context)&&equal(after?.context,expected.context)
   &&expected.button.owner===expected.context.playerId&&before?.button&&after?.button
   &&['entityId','cardId','owner','tier'].every(key=>before.button[key]===expected.button[key]&&after.button[key]===expected.button[key])
   &&before.button.cost===expected.button.costBefore&&afterPriceObserved
   &&(!expected.aura||equal(before.aura,expected.aura.before)&&equal(after.aura,expected.aura.after));
 });
}
function rememberHp088QuoteWorlds(state,action,p=null,q=null){
 const expected=action.upgradeDiscountExpected,receipt=action.upgradeDiscountReceipt,
  result=p&&q?verifyHp088QuoteWorlds(expected,p,q):receipt?.hp088??receipt;
 if(!expected?.hp088||result?.confirmed!==true||!result.matchedAfterWorlds?.length)return false;
 const raw=state.entities.get(expected.button.entityId);
 raw.upgradeDiscountWorlds={schema:WORLD_SCHEMA,context:expected.context,entityId:expected.button.entityId,
  cardId:expected.button.cardId,tier:expected.button.tier,sources:expected.hp088.sources,worlds:structuredClone(result.matchedAfterWorlds)};
 const knowledge={schema:WORLD_SCHEMA,gameId:expected.context.gameId,owner:expected.context.playerId,sources:expected.hp088.sources,
  progressWorlds:uniqueWorlds(result.matchedAfterWorlds.map(w=>w.progress))};
 for(const source of expected.hp088.sources)state.entities.get(source.entityId).hp088ProgressKnowledge=structuredClone(knowledge);
 return true;
}
function clearHp088Knowledge(state){
 for(const entity of state.entities.values()){
  delete entity.upgradeDiscountWorlds;delete entity.hp088ProgressKnowledge;
 }
}
module.exports={terms,expectation,capture,verify,quoteCost,buttonExpectation,captureButton,validateButton,verifyButton,applyDiscount,DISCOUNTS,inspectBattlecryDiscount,isDiscountBattlecry,observeAura,projectAuraQuote,validateDiscountAction,bindRefreshDiscount,resolveForecast,
 OIL,oilQuote,beginOil,observeOilTag,closeOil,
 hp088Sources,verifyHp088QuoteWorlds,observedDiscountQuote,rememberHp088QuoteWorlds,clearHp088Knowledge};
