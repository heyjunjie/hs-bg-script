'use strict';

const activity=require('../../data/current-activity');
const {isDeepStrictEqual:equal}=require('node:util');
const stats=unit=>[unit.tags.ATK,unit.tags.HEALTH];
const targeted=/^BG31_301(?:_G)?$/;
const all=/^BG37_Giant_401(?:_G)?$/;
const sourceId=id=>targeted.test(id||'')||all.test(id||'');

function statChanges(ctx,state){
  return ctx.board.flatMap(unit=>{
    const row=state.board.find(other=>other.id===unit.id);
    if(!row)return [];
    const before=stats(unit),after=stats(row);
    return before.some((n,index)=>n!==after[index])?[{id:unit.id,cardId:unit.cardId,owner:unit.tags.CONTROLLER,before,after}]:[];
  });
}

const statOnly=(ctx,result)=>result.status==='modeled'&&!result.unknown?.length&&!result.unpriced?.length
  &&result.events.length>0&&result.events.every(event=>Number.isSafeInteger(event.attack)&&Number.isSafeInteger(event.health)
    &&ctx.board.some(unit=>unit.id===event.targetId));

function fixedReplay(ctx,result,cost,cards) {
  if(result.status!=='modeled'||result.unknown.length||result.unpriced.length||result.nextState.gold!==ctx.gold-cost)return null;
  const oldHand=new Set(ctx.hand.map(row=>row.id));
  const arrivals=result.nextState.hand.filter(row=>!oldHand.has(row.id));
  const generated=result.events.filter(event=>event.generatedCards===1);
  const buffs=result.events.filter(event=>!generated.includes(event));
  if(result.nextState.hand.length!==oldHand.size+arrivals.length||arrivals.length!==generated.length)return null;
  if(!result.events.length||buffs.length&&!statOnly(ctx,{...result,events:buffs}))return null;
  const replayArrivals=arrivals.map(row=>{
    const event=generated.find(e=>e.targetId===row.id&&e.cardId===row.cardId);
    const source=ctx.board.find(unit=>unit.id===event?.sourceEntityId);
    if(!source||!row.projectionOnly)return null;
    return {sourceEntityId:source.id,sourceDbfId:cards.getCard(source.cardId,false).dbfId,cardId:row.cardId,
      row:{id:row.id,cardId:row.cardId,generated:row.generated,projectionOnly:true,tags:{...row.tags},enchantments:row.enchantments}};
  });
  if(replayArrivals.some(row=>!row))return null;
  return {replayStats:statChanges(ctx,result.nextState),replayArrivals};
}

const withArrivalBoundary=replay=>replay&&{...replay,
  ...(replay.replayArrivals.length?{replayBoundary:'timewarp-engineer-arrivals-await-observation'}:{})};

function forecast(ctx, target, cards, count, cost, forecastEndTurnCycle) {
  if(!target||['DORMANT','SILENCED'].some(tag=>activity.read(target,tag).value!==false))return null;
  const result=forecastEndTurnCycle({...ctx,gold:ctx.gold-cost},{cards,observedTriggerSourceId:target.id,
    observedTriggerSources:Array.from({length:count},()=>({entityId:target.id})),projectedOrder:true});
  return withArrivalBoundary(fixedReplay(ctx,result,cost,cards));
}

function planAll(ctx,cards,count,cost){
  const engine=require('../end-turn-cycle'),order=require('../deity-portrait-source').boardOrder(ctx);
  if(!order)return null;
  const replaySources=order.flatMap(position=>{
    const unit=ctx.board.find(row=>row.id===position.entityId);
    const text=String(cards.getCard(unit.cardId,false)?.text??'').replace(/<[^>]*>/g,'');
    if(['DORMANT','SILENCED'].some(tag=>activity.read(unit,tag).value!==false)
      ||!engine.supportsEndTurnSource(unit,cards)&&!/^在你的回合结束时/.test(text))return [];
    return [{id:unit.id,cardId:unit.cardId}];
  });
  if(!replaySources.length)return null;
  const steps=replaySources.map(row=>({entityId:row.id}));
  const run=observedTriggerSources=>engine.forecastEndTurnCycle({...ctx,gold:ctx.gold-cost},
    {cards,projectedOrder:true,observedTriggerSourceId:steps[0].entityId,observedTriggerSources});
  const replay=fixedReplay(ctx,run(Array.from({length:count},()=>steps).flat()),cost,cards);
  if(!replay)return {replaySources,replayStats:[],replayBoundary:'timewarp-engineer-secondary-effect-observation'};
  if(count>1&&steps.length>1){
    const grouped=fixedReplay(ctx,run(steps.flatMap(step=>Array(count).fill(step))),cost,cards);
    const identity=rows=>rows.map(({row,...arrival})=>({...arrival,tags:row.tags,enchantments:row.enchantments}));
    if(!grouped||!equal(replay.replayStats,grouped.replayStats)
      ||!equal(identity(replay.replayArrivals),identity(grouped.replayArrivals)))
      return {replaySources,replayStats:[],replayBoundary:'timewarp-engineer-repeat-order-observation'};
  }
  return {replaySources,...withArrivalBoundary(replay)};
}

function verifyArrivals(expected,before,after,triggers) {
  if(!expected.length)return [];
  const existing=new Set(before.existingIds);
  const matched=[];
  for(const arrival of expected){
    const terminal=after.hand.find(row=>!existing.has(row.id)&&row.cardId===arrival.cardId
      &&row.tags.CREATOR===arrival.sourceEntityId&&row.tags.CREATOR_DBID===arrival.sourceDbfId
      &&row.zoneTransitions?.some(move=>move.to==='HAND'&&move.channel==='PowerTaskList'
        &&move.line>before.watermark&&move.causes?.some(cause=>triggers.some(trigger=>
          trigger.entityId===arrival.sourceEntityId&&trigger.frameId===cause.frameId))));
    if(!terminal)return null;
    existing.add(terminal.id);
    matched.push({entityId:terminal.id,cardId:terminal.cardId,sourceEntityId:arrival.sourceEntityId});
  }
  return matched;
}

function recordStart(frame, frames) {
  if(frame.channel!=='PowerTaskList')return;
  if(frame.type==='POWER'&&(targeted.test(frame.cardId||'')&&frame.targetId
    ||all.test(frame.cardId||'')&&!frame.targetId))frame.targetEndTurns=[];
  if(frame.type==='TRIGGER'&&frame.triggerKeyword==='END_OF_TURN_TRIGGER'){
    const root=frames.findLast(parent=>parent.targetEndTurns&&parent.owner===frame.owner
      &&(all.test(parent.cardId)||parent.targetId===frame.entityId));
    if(root)frame.engineerRoot=root.frameId;
  }
}
function recordEnd(frame,frames) {
  if(!frame.completed||frame.engineerRoot==null)return;
  const root=frames.find(parent=>parent.frameId===frame.engineerRoot);
  root?.targetEndTurns.push({ entityId:frame.entityId,cardId:frame.cardId,frameId:frame.frameId });
}
module.exports={sourceId,forecast,planAll,verifyArrivals,recordStart,recordEnd};
