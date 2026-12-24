'use strict';
// The source owns the sale delta. Current spell slots already contain the old
// quality, so the shared quality projection applies only this new increment.
const equal=require('node:util').isDeepStrictEqual,runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 slots=require('../data/current-script-slots'),quality=require('./activation-model'),
 sourceBinding=require('./wandering-spell-link'),IDS=new Set(['BG32_860','BG32_860_G']);
function expected(ctx,action,cardFor){
 const source=ctx.board?.find(e=>e.id===action.entityId&&e.cardId===action.cardId),context=runtime.stamp(ctx),
  card=source&&sourceBinding.definition(source.cardId,cardFor);
 if(action.kind!=='sell'||!IDS.has(source?.cardId)||!context||!card||!sourceBinding.liveRuleBound(source,card)
  ||!current.visible(source,{types:['MINION'],zones:['PLAY']})||source.tags.CONTROLLER!==ctx.playerId
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false)return null;
 const amount=n=>{const value=slots.read(source,n).value;return Number.isSafeInteger(value)&&value>=0?value:null;},
  attack=amount(1),health=amount(2),sellValue=source.tags.BACON_SELL_VALUE??1;
 return {schema:'spell-quality-sale/v1',context,sourceEntityId:source.id,sourceCardId:source.cardId,owner:ctx.playerId,
  attack,health,sellValue,parametersKnown:attack!==null&&health!==null,
  scope:'current source sale; permanent player quality delta, not immediate board stats'};
}
function bindCandidate(action,ctx,cardFor){
 const at=node=>expected(node,action,cardFor),initial=at(ctx),
  bound=node=>{const e=at(node);return e?{...action,spellQualitySaleExpected:e}:null;},
  boundary=node=>at(node)?.parametersKnown===false?'sale-spell-quality-parameters-unobserved':null;
 return {action:{...action,...(initial?{spellQualitySaleExpected:initial}:{}),reason:'出售浅鳍秘法师：强化已持酒馆法术，再按当前资源继续经营'},
  cost:0,removeBoard:action.entityId,gainGold:initial?.sellValue??1,utility:0,
  terminal:initial?.parametersKnown===false,modelBoundary:boundary(ctx),terminalForState:node=>at(node)?.parametersKnown===false,
  modelBoundaryForState:boundary,actionForState:bound,validate:node=>!!at(node),
  apply:(draft,node)=>{const e=at(node);if(!e)return false;
   quality.projectKnownSpellQuality(draft,{TavernSpellAttackBuff:e.attack??0,TavernSpellHealthBuff:e.health??0},cardFor);
   draft.transitionEvents=[...(draft.transitionEvents||[]),{kind:'sell-tavern-spell-quality',sourceId:String(e.sourceEntityId),
    effectId:'sale-tavern-spell-quality',phase:'recruit',lifetime:'permanent',attack:e.attack,health:e.health,
    uncertainty:e.parametersKnown?'current observed parameters':'partial observed parameters',receipt:'unobserved'}];
   return true;}
 };
}
function validateAction(state,action,cardFor){
 if(action.kind!=='sell'||!IDS.has(action.cardId))return true;
 const source=state.entities.get(action.entityId);
 if(activity.read(source,'SILENCED').value===true)return !action.spellQualitySaleExpected;
 const ctx=runtime.fromState(state,cardFor),actual=ctx&&expected(ctx,action,cardFor);
 return !!actual&&equal(actual,action.spellQualitySaleExpected);
}
function capture(state,action,cardFor){
 const frame=quality.captureSpellQuality(state,action,cardFor),ctx=runtime.fromState(state,cardFor),source=state.entities.get(action.entityId);
 const dragSales=state.parser.lifeResourceLedger().identityFrames.filter(f=>
  f.cardId==='TB_BaconShop_DragSell'&&f.targetId===action.entityId);
 return {...frame,expected:ctx&&expected(ctx,action,cardFor),
  transitions:structuredClone(source?.zoneTransitions||[]),dragSales:structuredClone(dragSales)};
}
function verify(action,before,after){
 const e=action.spellQualitySaleExpected,p=before.spellQualitySaleProof,q=after.spellQualitySaleProof,a=before.entity,b=after.entity;
 if(!e||!equal(p?.expected,e)||!equal(e.context,p.context)||!equal(e.context,q?.context)
  ||p.lost||q.lost||typeof p.streamId!=='string'||p.streamId!==q.streamId||p.epoch!==q.epoch||!(q.line>p.line)
  ||a?.id!==e.sourceEntityId||a.cardId!==e.sourceCardId||a.controller!==e.owner||a.zone!=='PLAY'
  ||b?.id!==a.id||b.cardId!==a.cardId||b.controller!==a.controller||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(b.zone)
  ||after.gold!==before.gold+e.sellValue
  ||!q.transitions.some(t=>t.cardId===e.sourceCardId&&t.from==='PLAY'&&!t.initial&&t.channel==='PowerTaskList'
   &&t.line>p.line&&t.line<=q.line&&t.causes?.some(f=>['PLAY','POWER'].includes(f.type)
    &&f.owner===e.owner&&f.channel==='PowerTaskList'&&f.line>p.line
    &&f.line<=t.line&&!q.openFrameIds?.includes(f.frameId)
    &&(f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
     ||f.cardId==='TB_BaconShop_DragSell'&&f.targetId===e.sourceEntityId
      &&q.dragSales?.some(sale=>sale.frameId===f.frameId&&sale.completed===true
       &&sale.completedAtSource?.channel==='PowerTaskList'&&sale.completedAtSource.line>=t.line
       &&sale.completedAtSource.line<=q.line)))))return false;
 const {observations,contradicted,applied}=quality.spellQualityApplication(e,p,q);
 action.spellQualitySaleReceipt={status:contradicted?'unobserved':'confirmed',currentUseConfirmed:true,
  attack:e.attack,health:e.health,applicationStatus:applied?'observed':observations.length?'partial-observed':'rule-inferred-unobserved',
  actualGainConfirmed:applied,observations,scope:'closed current sale and gold; permanent quality application independently observed'};
 return !contradicted;
}
module.exports={IDS,expected,bindCandidate,validateAction,capture,verify};
