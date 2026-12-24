'use strict';

const equal=require('node:util').isDeepStrictEqual;
const catalog=require('../data/card-catalog.json').records;
const current=require('../data/current-visible-state');
const activity=require('../data/current-activity');
const runtime=require('./spell-runtime-context');

const IDS=new Set(['BG28_303','BG28_303_G']);
const id=e=>e?.id??e?.entityId;

function inspect(ctx,action,cardFor){
 const context=runtime.stamp(ctx),
  source=ctx?.hand?.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  target=ctx?.board?.find(e=>id(e)===action.target);
 if(!context||!source||!IDS.has(source.cardId)||!target||id(source)===id(target)
  ||!Number.isSafeInteger(ctx.handMax)||ctx.hand.length>ctx.handMax)return null;
 const definition=catalog[source.cardId],card=cardFor(source.cardId);
 if(card?.id!==source.cardId||card.dbfId!==definition?.identity.dbfId||card.type!=='Minion'
  ||card.set!=='Battlegrounds'||card.text!==definition.printed.templateText
  ||[source.tags.CARDTEXT,source.cardText].some(text=>text!=null&&text!==card.text)
  ||source.tags.CONTROLLER!==context.playerId||source.tags.BATTLECRY!==1
  ||!current.visible(source,{types:['MINION'],zones:['HAND']}))return null;
 const targetDef=catalog[target.cardId],targetCard=cardFor(target.cardId);
 if(!targetDef||targetCard?.id!==target.cardId||targetCard.dbfId!==targetDef.identity.dbfId
  ||targetCard.type!=='Minion'||targetCard.set!=='Battlegrounds'
  ||target.tags.CONTROLLER!==context.playerId
  ||!current.visible(target,{types:['MINION'],zones:['PLAY']})
  ||activity.read(target,'DORMANT').value!==false)return null;
 const tribes=require('../data/current-effective-races').read(target,ctx,cardFor);
 if(!tribes?.races.some(race=>race==='UNDEAD'||race==='ALL'))return null;
 const repeats=require('./battlecry-repeat').battlecryRepeats(ctx,cardFor,{source});
 if(repeats.status!=='known')return null;
 const copyCountPerBattlecry=source.cardId==='BG28_303_G'?2:1,
  mysticEssence=require('./activation-spell-payout').mysticEssenceBinding(target,ctx.playerId,cardFor),
  portraitSources=require('./undead-sacrifice-models').plaguewalker.inspect(ctx,target,cardFor),
  victimDeathrattleAttack=require('./recruit-death-growth').plaguewalkerDeathAttack(target,cardFor),
  handBefore=ctx.hand.map(require('./activation-spell-payout').handRow).sort((a,b)=>a.id-b.id);
 return {
  schema:'graverobber-copy/v1',context,
  sourceEntityId:id(source),sourceCardId:source.cardId,
  targetEntityId:id(target),targetCardId:target.cardId,copyCardId:target.cardId,
  copyCountPerBattlecry,requested:copyCountPerBattlecry,
  maxRequested:copyCountPerBattlecry*repeats.count,
  battlecryRepeats:repeats.count,repeatSources:repeats.sources,consumed:repeats.consumed,
  portraitSources,
  ...(mysticEssence?{mysticEssence}:{}),
  ...(victimDeathrattleAttack!=null?{victimDeathrattleAttack}:{}),
  handMax:ctx.handMax,handBefore,
 };
}

function candidates({brain,ctx,action,entity,durationMs,forecastOnly=false}){
 const cardFor=cid=>brain.card(cid);
 return [...new Set(action.targets??[])].flatMap(target=>{
  const bind=node=>{
   const position=node.board.length,play={...action,cardId:entity.cardId,target,position},
    expected=inspect(node,play,cardFor);
   return expected?{...play,graverobberExpected:expected,reason:'消灭友方亡灵并获取其原始版复制，比较亡语、复生与三连收益'}:null;
  };
  const ready=bind(ctx);
  if(!ready)return [];
  return [{
   action:ready,handEntity:id(entity),addBoard:entity,cost:0,durationMs,terminal:true,
   modelBoundary:'graverobber-original-copy-arrival-requires-observation',
   ...(forecastOnly?{forecastOnly:true}:{}),actionForState:bind,validate:node=>!!bind(node),
  }];
 });
}

function validate(state,action,cardFor){
 const context=runtime.fromState(state,cardFor);
 return !!context&&!!action.graverobberExpected
  &&equal(action.graverobberExpected,inspect(context,action,cardFor));
}

function transition(node,candidate,options,apply){
 const action=candidate.actionForState?candidate.actionForState(node):candidate.action,
  expected=action?.graverobberExpected;
 if(!expected)return {status:'illegal',reasons:['graverobber-target-unbound']};
 const held=node.hand.find(e=>id(e)===expected.sourceEntityId&&e.cardId===expected.sourceCardId),
  goldenRewardSlots=held?(require('./triple-reward').earnedGoldenReward(held,node,options.cards).handSlots||0):0,
  contestedGoldenReward=goldenRewardSlots>0
   &&(node.handMax-node.hand.length+1)<expected.copyCountPerBattlecry+expected.portraitSources.length+goldenRewardSlots;
 const base=apply(node,{...candidate,action,actionForState:undefined,graverobberBound:true,terminal:false,modelBoundary:undefined},options);
 if(!base.nextState||!['known','observation_boundary'].includes(base.status))return base;
 const outcomes=[],unpriced=new Set(),sdk=require('./sdk-end-turn'),
  cardFor=cid=>options.cards.getCard(cid,false);
 for(const state of base.admissibleOutcomes?.outcomes??[base.nextState]){
  const projected=sdk.enumerate(state,expected.sourceEntityId,{
   cards:options.cards,forecastBudget:options.forecastBudget,projectedOrder:true,
   primaryRecruitDeath:{
    targetId:expected.targetEntityId,portraitSources:expected.portraitSources,portraitBeforeDeathrattle:true,
    originalHandCopies:{
     generatorEntityId:expected.sourceEntityId,generatorCardId:expected.sourceCardId,
     cardId:expected.copyCardId,count:expected.copyCountPerBattlecry,
    },
   },
  });
  if(projected.status!=='enumerated')return {status:'unsupported',reasons:[projected.reason??'graverobber-native-death-unobserved']};
  for(const world of projected.worlds){
   const draft=world.draft;
   require('./tavern-spell-primary').projectQualityChange(draft,world.result.nativeGlobalGrowth?.delta??{},cardFor);
   for(const reason of world.result.unpriced||[])unpriced.add(reason);
   draft.transitionEvents=[...(state.transitionEvents||[]),...(world.events||[]).map(event=>({
    ...event,sourceId:String(expected.sourceEntityId),targetId:String(event.targetId??expected.targetEntityId),
    effectId:'graverobber-recruit-death-and-copy',phase:'recruit',uncertainty:'admissible-not-probabilistic',actualGainConfirmed:false,
   }))];
   outcomes.push(draft);
  }
 }
 const nextState=outcomes[0],
  reasons=[...(base.reasons||[]),'graverobber-original-copy-arrival-requires-observation',
   ...(expected.battlecryRepeats>1?['graverobber-repeat-on-dead-target-unobserved']:[]),
   ...(contestedGoldenReward?['graverobber-golden-play-reward-capacity-order-unobserved']:[]),...unpriced];
 return {
  ...base,status:'observation_boundary',nextState,events:nextState.transitionEvents,
  reasons:[...new Set(reasons)],
  graverobberProjection:{expected,expectedCount:outcomes.length,actualGainConfirmed:false},
  admissibleOutcomes:{
   scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
   expectedCount:outcomes.length,outcomes,
   source:{scope:'graverobber-recruit-death-and-copy',entityId:expected.sourceEntityId,targetEntityId:expected.targetEntityId},
  },
 };
}

module.exports={IDS,inspect,candidates,validate,transition};
