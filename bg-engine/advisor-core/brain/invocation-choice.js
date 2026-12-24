'use strict';
// Brukan chooses an Element invocation, not a friendly Elemental minion.
// Combat evaluation delegates all four actual invocations to the pinned SDK.
const { ROOT, IDS } = require('../data/invocation-ids');
const WATER=IDS[2],
 plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),
 catalog=require('../data/card-catalog.json');
function definition(cardId,card){
 const f=catalog.records[cardId];return [ROOT,...IDS].includes(cardId)&&card?.id===cardId
  &&card.dbfId===f.identity.dbfId&&card.type==='Hero_power'&&card.set==='Battlegrounds'
  &&plain(card.text)===plain(f.printed.templateText??f.printed.text);
}
function currentInvocation(context){
 const armed=require('../bg-extras').readCombatInvocationArmed;
 return context.invocationPreview??(context.heroPowers||[]).find(e=>IDS.includes(e.cardId)&&(e.combatInvocationArmed===true||armed(e)===true))
  ??(context.auras||[]).find(e=>IDS.includes(e.cardId)&&['single-observed-aura','authoritative-choice'].includes(e.source));
}
function waterTarget(board,context,cardFor){
 const source=currentInvocation(context);
 if(source?.cardId!==WATER||!definition(WATER,cardFor(WATER)))return null;
 const targetIndex=board.findLastIndex(e=>!e.tags?.DORMANT&&!e.dormant&&!e.definitelyDead&&!(e.tags?.HEALTH<=(e.tags?.DAMAGE??0)));
 return targetIndex>=0?{source,targetIndex}:null;
}
function rankInvocationChoices(choices,ctx,brain,state,{deadline=Date.now()+500,makeScorer}={}){
 if(choices.length<2||!choices.every(e=>IDS.includes(e?.cardId)&&definition(e.cardId,brain.card(e.cardId))))return null;
 const board=ctx.board||[],actor=(ctx.heroPowers||[]).find(e=>e.cardId===ROOT&&e.tags?.CONTROLLER===ctx.playerId),
  rows=choices.map((e,index)=>({index,cardId:e.cardId}));
 let combatBoundary='current-root-or-next-opponent-unavailable';
 if(actor&&definition(ROOT,brain.card(ROOT))){
  const scorer=(makeScorer??require('./combat-scorer').makeCombatScorer)({state,cards:brain.cards,simulations:24,
   maxOpponents:1,maxAgeTurns:2,nextOpponentOnly:true,recruitContext:ctx});
  if(scorer){
   const initial={...ctx,stateRevision:state.parser?.options?.seq},project=require('./planning-state').projectCombatState;
   for(const row of rows){
    const heroPowers=ctx.heroPowers.map(e=>e!==actor?e:{...e,cardId:row.cardId,used:true,
     tags:{...e.tags,CARDTEXT:brain.card(row.cardId).text,BACON_HERO_POWER_ACTIVATED:1,EXHAUSTED:1}}),
     projection=project({...initial,board,heroPowers,steps:[]},initial),result=scorer.scoreDetail(board,deadline,projection);
    if(!result||!Number.isFinite(result.value)){combatBoundary=scorer.failure?.reason||'incomplete-invocation-comparison';break;}
    row.score=result.value;row.combat={opponents:scorer.opponents,iterations:24,scenarios:result.scenarios,
     actualGainConfirmed:false,scope:'same-current-board-offered-invocation-fixed-SDK'};
   }
   // A partial comparison must never give the first completed option priority.
   if(rows.every(r=>Number.isFinite(r.score))){
    const best=rows.reduce((a,b)=>b.score>a.score?b:a);
    return {index:best.index,reason:'复用固定战斗模拟，比较四种祈咒与已观察的下个对手',candidates:rows,
     model:'pinned-SDK-current-invocation-combat',actualGainConfirmed:false};
   }
  }
 }
 // No observed opponent: retain a bounded, explicitly heuristic primary
 // comparison. Never use the board maximum as the left/right carrier.
 const active=board.filter(e=>!e.tags?.DORMANT),stats=e=>Number.isFinite(e?.tags?.ATK)&&Number.isFinite(e?.tags?.HEALTH),
  left=stats(active[0])?active[0]:null,right=stats(active.at(-1))?active.at(-1):null,evaluate=require('./board-value').evaluateCurrentCombat,
  context={...ctx,cards:ctx.cards??brain?.cards??brain?.card,
   round:ctx.round??(Number.isInteger(ctx.turn)?Math.ceil(ctx.turn/2):undefined),
   projectEndTurn:false,invocationPreview:{}},base=evaluate(board,context).tempo;
 for(const row of rows){
  delete row.combat;
  const projected=row.cardId===IDS[1]||row.cardId===WATER?evaluate(board,{...context,invocationPreview:row}):null;
  row.score=projected?Math.max(0,projected.tempo-base):row.cardId===IDS[0]?Math.min(4,active.length)*.1:0;
  row.basis='conditional-current-carrier-heuristic';row.actualGainConfirmed=false;
  if(row.cardId===IDS[1]&&projected)row.attackPreparations=projected.attackPreparations;
  if(row.cardId===WATER&&projected)row.combatStartKeywords=projected.combatStartKeywords;
  row.unknown=row.cardId===IDS[0]?['random-carriers-summon-space-and-death-order']
   :row.cardId===IDS[3]?['current-enemy-board-damage-and-shield-outcome-unobserved']:['combat-callbacks-and-opponent-unmodeled'];
 }
 const best=rows.reduce((a,b)=>b.score>a.score?b:a);
 return {index:best.index,reason:`按当前承接位置比较祈咒：最左攻击${left?.tags.ATK??'未知'}、最右攻击${right?.tags.ATK??'未知'}；无完整对手时采用局部收益估计`,
  candidates:rows,model:'conditional-current-invocation-primary',combatBoundary,actualGainConfirmed:false};
}
const opener=require('./hero-choice-opener');
module.exports={ROOT,IDS,definition,currentInvocation,waterTarget,rankInvocationChoices,
 inspect:opener.inspect,buildCandidates:opener.buildCandidates,pendingEntry:opener.pendingEntry,pendingBound:opener.pendingBound,
 validateAction:opener.validateAction,capture:opener.capture,verify:opener.verify};
