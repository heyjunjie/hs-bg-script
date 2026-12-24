'use strict';
// Current pot progress, not an invented discovery, pool or received minion.
const runtime=require('./spell-runtime-context'),slots=require('../data/current-script-slots'),
 current=require('../data/current-visible-state'),equal=require('node:util').isDeepStrictEqual;
const ID='BG21_HERO_020p',DBF=77434,integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=t=>String(t??'').replace(/<[^>]*>|\[x\]|\s/g,''),
 frozen=require('../data/card-catalog.json').records[ID],template=plain(frozen.printed.templateText??frozen.printed.text);
const find=(ctx,id)=>(ctx.heroPowers||[]).find(e=>(e.id??e.entityId)===id&&e.cardId===ID);
function definition(card){return card?.id===ID&&card.dbfId===DBF&&card.type==='Hero_power'&&card.set==='Battlegrounds'
 &&plain(card.text)===template&&card.scriptNums?.[0]===3;}
function source(ctx,e,cardFor,{allowUsed=false}={}){
 const t=e?.tags||{},remaining=slots.read(e,1).value;
 if(!runtime.stamp(ctx)||!definition(cardFor(ID))||!current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})
  ||e.cardId!==ID||t.CONTROLLER!==ctx.playerId||!integer(t.COST)||!current.currentTag(e,'COST')
  ||!integer(remaining)||remaining<1||remaining>3||!find(ctx,e.id)
  ||!allowUsed&&(find(ctx,e.id).used===true||require('../data/live-card-state').projectCardState(e).current.keywords.EXHAUSTED!==false)
  ||t.CARDTEXT!=null&&![template,template.replace('@',String(remaining))].includes(plain(t.CARDTEXT)))return null;
 return {entityId:e.id,cardId:ID,cost:t.COST,remaining};
}
function inspect(ctx,e,targetId,cardFor){
 const actor=source(ctx,e,cardFor),target=[...ctx.board||[],...ctx.shop||[]].find(e=>e.id===targetId);
 if(!actor||!integer(ctx.gold)||ctx.gold<actor.cost||!target||!current.visible(target,{zones:['PLAY']})
  ||!['MINION'].includes(target.tags.CARDTYPE)||![ctx.playerId,ctx.botPlayerId].includes(target.tags.CONTROLLER))return null;
 return {schema:'cookie-pot-progress/v1',context:runtime.stamp(ctx),sourceEntityId:actor.entityId,sourceCardId:ID,
  owner:ctx.playerId,cost:actor.cost,remainingBefore:actor.remaining,remainingAfter:actor.remaining>1?actor.remaining-1:null,
  rewardDue:actor.remaining===1,...(actor.remaining===1?{rewardCapacity:{handSize:ctx.hand.length,
   handMax:integer(ctx.handMax)?ctx.handMax:null,freeSlots:integer(ctx.handMax)?Math.max(0,ctx.handMax-ctx.hand.length):null}}:{}),
  target:{id:target.id,cardId:target.cardId,controller:target.tags.CONTROLLER,
   zone:target.tags.ZONE,cardType:target.tags.CARDTYPE,stats:[target.tags.ATK??null,target.tags.HEALTH??null,target.tags.DAMAGE??null]},
  targetRow:target.tags.CONTROLLER===ctx.playerId?'board':'shop'};
}
function progressValue(remaining){return require('./minion-acquisition-native').unnamedAssetValue(1)/(remaining+1);}
function entry(expected){const receivable=!expected.rewardDue||expected.rewardCapacity?.freeSlots>0;
 return {...expected.context,kind:'hero-pot-progress-option',sourceEntityId:expected.sourceEntityId,sourceCardId:ID,
 expected,value:receivable?progressValue(expected.remainingAfter??0):0,pendingCount:expected.rewardDue&&receivable?1:0,currentGoldGain:0,
 ...(expected.rewardDue&&!receivable?{unknown:['selected-reward-arrival-or-merge-without-observed-hand-space-unpriced']}:{}),
 basis:'existing-unnamed-minion-asset discounted by observed remaining uses; no reward identity/body/gold',
 conditions:['observe-actual-target-removal','observe-counter-or-source-bound-discovery','observe-current-offers-and-actual-reward']};}
function buildCandidates({brain,ctx,state,action,durationMs=1600}){
 if(action.kind!=='heroPower'||(action.cardId||state.entities.get(action.entityId)?.cardId)!==ID)return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const inspectNode=node=>inspect(node,find(node,action.entityId),target,id=>brain.card(id)),initial=inspectNode(ctx);
  if(!initial)return [];
  const bind=node=>{const e=inspectNode(node);return e?{...action,cardId:ID,target,cookiePotExpected:e,
   reason:e.rewardDue?'投入当前随从后，按实际出现的发现选项继续选择':'比较汤锅进度与当前购买；不预支未来发现随从'}:null;};
  const terminal=initial.rewardDue;
  return [{action:bind(ctx),cost:initial.cost,durationMs,utility:0,growthRouteIds:['observed-pot-counter-progress'],
   ...(initial.targetRow==='shop'?{shopEntity:target}:{removeBoard:target}),terminal,
   ...(terminal?{modelBoundary:'pot-discovery-requires-observation'}:{}),
   actionForState:bind,validate:node=>!node.flags?.activated?.[action.entityId]&&!!inspectNode(node),
   apply:(draft,node)=>{const e=inspectNode(node);if(!e||node.flags?.activated?.[action.entityId])return false;
    draft.heroPowers=draft.heroPowers.map(p=>{
     if((p.id??p.entityId)!==action.entityId)return p;
     const tags={...p.tags,EXHAUSTED:1,...(e.remainingAfter!=null?{TAG_SCRIPT_DATA_NUM_1:e.remainingAfter}:{})};
     if(e.remainingAfter!=null&&plain(tags.CARDTEXT)===template.replace('@',String(e.remainingBefore)))
      tags.CARDTEXT=frozen.printed.templateText.replace('@',String(e.remainingAfter));
     return {...p,used:true,tags,...(e.remainingAfter!=null?{scriptDataNum1:e.remainingAfter}:{})};
    });
    draft.flags={...draft.flags,activated:{...draft.flags?.activated,[action.entityId]:true}};return true;
   }}];
 });
}
function pendingEntry(before,candidate,cards){
 if(!candidate.terminal||candidate.action.cardId!==ID||!candidate.action.cookiePotExpected)return null;
 const e=inspect(before,find(before,candidate.action.entityId),candidate.action.target,id=>cards?.getCard?.(id,false));
 return e&&equal(e,candidate.action.cookiePotExpected)?entry(e):null;
}
function pendingBound(ctx,e,cards){
 const a=find(ctx,e.sourceEntityId),p=a&&source(ctx,a,id=>cards?.getCard?.(id,false),{allowUsed:true}),x=e.expected;
 if(!x||x.schema!=='cookie-pot-progress/v1'||x.sourceEntityId!==e.sourceEntityId||x.sourceCardId!==ID)return false;
 return !!p&&p.entityId===e.sourceEntityId&&a.used===true&&equal(entry(x),Object.fromEntries(Object.keys(entry(x)).map(k=>[k,e[k]])))
  &&equal(x.context,runtime.stamp(ctx))&&p.remaining===(x.remainingAfter??x.remainingBefore)
  &&![...ctx.board||[],...ctx.shop||[]].some(t=>t.id===x.target.id);
}
function ownedEntries(ctx,cards,excluded=[]){
 if(!runtime.stamp(ctx))return [];
 return (ctx.heroPowers||[]).flatMap(e=>{
  if(e.cardId!==ID||excluded.includes(e.id??e.entityId))return [];
  const p=source(ctx,e,id=>cards?.getCard?.(id,false),{allowUsed:true});if(!p)return [];
  return [{...runtime.stamp(ctx),kind:'hero-pot-owned-progress',sourceEntityId:p.entityId,sourceCardId:ID,
   value:progressValue(p.remaining),pendingCount:0,currentGoldGain:0,actualGainConfirmed:false,
   basis:'owned current counter; valued on both sides of a plan; future costs/survival and reward remain conditional'}];
 });
}
function validateAction(state,action,cardFor){const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,find(ctx,action.entityId),action.target,cardFor);
 return action.kind==='heroPower'&&action.cardId===ID&&!!e&&equal(e,action.cookiePotExpected);}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),target=state.entities.get(action.target);
 return {castContext:runtime.observedStamp(state),watermark:state.parser.lineNumber,
  definitionBound:definition(cardFor(ID)),validBefore:validateAction(state,action,cardFor),
  source:source?structuredClone(source):null,target:target?structuredClone(target):null,
  choice:require('../bg-choice').captureChoiceOffer(state,cardFor),
  choices:[...(state.choiceHistory?.values()||[])].filter(c=>c.sourceEntityId===action.entityId)
   .map(c=>require('../bg-choice').captureChoiceOffer(state,cardFor,c))};
}
function verify(action,before,after){
 const e=action.cookiePotExpected,p=before?.cookiePotProof,q=after?.cookiePotProof,a=p?.source,b=q?.source,t=q?.target;
 if(action.kind!=='heroPower'||action.cardId!==ID||e?.schema!=='cookie-pot-progress/v1'||!p?.validBefore
  ||!p.definitionBound||!q?.definitionBound||!runtime.receiptMatches(e.context,p,q,{required:true})
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark||before.gold-after.gold!==e.cost
  ||!a||!b||a.id!==e.sourceEntityId||b.id!==a.id||a.cardId!==ID||b.cardId!==ID
  ||a.tags.CONTROLLER!==e.owner||b.tags.CONTROLLER!==e.owner||a.tags.ZONE!=='PLAY'||b.tags.ZONE!=='PLAY'
  ||slots.read(a,1).value!==e.remainingBefore||!t||t.id!==e.target.id||t.cardId!==e.target.cardId
  ||!['GRAVEYARD','REMOVEDFROMGAME','SETASIDE'].includes(t.tags.ZONE))return false;
 if(!e.rewardDue)return slots.read(b,1).value===e.remainingAfter&&slots.currentUpdate(b,'TAG_SCRIPT_DATA_NUM_1',p.watermark,q.watermark);
 // A server-confirmed selection can close the modal before this capture.
 // Its normalized offer survives in the existing choice history; an older
 // offer or another source is not this activation's discovery prefix.
 return [...q.choices||[],...(q.choice?[q.choice]:[])].some(c=>c.complete===true&&!c.conflict
  &&c.id!==p.choice?.id&&!(p.choices||[]).some(old=>old.id===c.id)
  &&c.gameId===e.context.gameId&&c.turn===e.context.turn&&c.sourceEntityId===action.entityId&&c.source===ID
  &&[c.playerId,c.sourcePlayerId].includes(e.owner)&&c.countMin===1&&c.countMax===1&&c.entities.length>0
  &&c.entities.every(e=>e.cardId&&e.cardType==='Minion'&&e.set==='Battlegrounds'));
}
module.exports={ID,definition,inspect,buildCandidates,pendingEntry,pendingBound,ownedEntries,validateAction,capture,verify};
