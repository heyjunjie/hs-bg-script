'use strict';

const { SEASON_15_BUILD, seasonCardData }=require('../../data/season-card-data');
const current=require('../../data/current-visible-state');
const stateSemantics=require('../state-semantics');
const { capturePaidUse }=require('../activation-spell-payout');
const { isDeepStrictEqual:equal }=require('node:util');

const IDS=new Set(['BG37_Giant_526','BG37_Giant_526_G']);
const KIND='discard-hand-for-board-stats', stepKind='timewarpedKthirDiscard';
const MARK='BG37_Giant_526e';
const TYPES=['MINION','SPELL','BATTLEGROUND_SPELL'];
const LEFT=['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'];
const id=row=>row.id??row.entityId;
const whole=value=>Number.isSafeInteger(value)&&value>=0;
const stats=row=>[row.tags.ATK,row.tags.HEALTH];
const identity=row=>({id:id(row),cardId:row.cardId,owner:row.tags.CONTROLLER,zone:row.tags.ZONE});

function definition(cardId, cardFor){
  if(!IDS.has(cardId))return null;
  const fixed=seasonCardData(SEASON_15_BUILD).card(cardId),card=cardFor(cardId);
  return card?.dbfId===fixed.dbfId&&card.text===fixed.text&&card.type==='Minion'?fixed:null;
}

function quote(ctx, expected, cardFor){
  const fixed=definition(expected.source.cardId,cardFor),hand=[...ctx.hand].sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
  if(!fixed||expected.cost!==0||!hand.length||!whole(ctx.handMax)||hand.length>ctx.handMax
    ||!equal([expected.parameters.attack,expected.parameters.health],fixed.scriptNums.slice(0,2))
    ||hand.some((row,index)=>!current.visible(row,{types:TYPES,zones:['HAND']})||row.tags.CONTROLLER!==ctx.playerId
      ||row.tags.ZONE_POSITION!==index+1||!current.currentTag(row,'ZONE_POSITION')||!cardFor(row.cardId))
    ||ctx.board.some(row=>!current.visible(row,{types:['MINION'],zones:['PLAY']})||row.tags.CONTROLLER!==ctx.playerId
      ||!stats(row).every(whole)||!['ATK','HEALTH'].every(key=>current.currentTag(row,key))))return null;
  return {dbfId:fixed.dbfId,handMax:ctx.handMax,discards:hand.map(identity),recipients:ctx.board.map(row=>({...identity(row),stats:stats(row)}))};
}

function stepIsBound(before,action,source,cards){
  return action.kind===stepKind&&before.mode==='solo'&&(before.clientBuild??before.game?.clientBuild)===SEASON_15_BUILD
    &&source?.tags.CONTROLLER===before.playerId&&source.tags.ZONE==='PLAY'
    &&!!definition(source.cardId,id=>cards.getCard(id,false));
}

function* orders(rows){
  if(!rows.length){yield [];return;}
  for(const [index,row] of rows.entries())for(const tail of orders(rows.filter((_,i)=>i!==index)))yield [row,...tail];
}

function project(draft,node,expected,cards,forecastBudget){
  const sdk=require('../sdk-end-turn'),api=sdk.sdk(node),cardFor=id=>cards.getCard(id,false),q=expected.handDiscard;
  const held=new Map(draft.hand.map(row=>[id(row),row])),targets=q.discards.map(row=>held.get(row.id));
  const listeners=[...draft.board,...(draft.trinkets??[]),...(draft.heroPowers??[])].filter(row=>!row.tags.DORMANT&&!row.tags.SILENCED);
  const ordering=targets.some(row=>typeof api.mappings[row.cardId]?.onThisDiscarded==='function')
    ||listeners.some(row=>typeof api.mappings[row.cardId]?.onDiscard==='function'
      ||require('../trinket-specialists').discardGemTrinket.ID===row.cardId);
  const expiry=()=>forecastBudget&&forecastBudget.now('kthir-discard')>=forecastBudget.deadline;
  const unknown=reason=>({status:'observation-boundary',reason});
  if(targets.some(row=>!require('../wandering-spell-link').safeDiscardRoster(draft,row,cardFor)))
    return unknown('timewarped-kthir-discard-listener-unobserved');
  if(ordering&&(targets.length>3||listeners.some(row=>typeof api.mappings[row.cardId]?.onStatsChanged==='function')))
    return unknown('timewarped-kthir-multiple-discard-order-unobserved');
  let outcome=null,outcomeHash=null;
  for(const order of ordering?orders(q.discards):[q.discards]){
    const working=stateSemantics.cloneSharingLive(draft);
    for(const victim of order){
      if(expiry())return unknown('admissible-time-budget');
      const prior=stateSemantics.cloneSharingLive(working);
      if(!prior.hand.some(row=>id(row)===victim.id&&row.cardId===victim.cardId))
        return unknown('timewarped-kthir-original-discard-member-unobserved');
      working.hand=working.hand.filter(row=>id(row)!==victim.id)
        .map((row,index)=>({...row,tags:{...row.tags,ZONE_POSITION:index+1}}));
      const stages=require('../resource-growth').applyResourceGrowth(prior,working,{simulationOnly:true,
        action:{kind:stepKind,entityId:expected.source.id,cardId:expected.source.cardId,target:victim.id},handEntity:victim.id},
      {cards,projectedOrder:true,forecastBudget});
      if(stages.status||stages.reasons.length)return unknown(stages.reasons?.[0]??'timewarped-kthir-sequential-discard-unobserved');
    }
    const source=working.board.find(row=>id(row)===expected.source.id);
    if(!source||!equal(working.board.map(id),q.recipients.map(id)))return unknown('timewarped-kthir-discard-changed-board');
    const primaryStatSequence=order.flatMap(()=>working.board.map(row=>({targetId:id(row),targetZone:'BOARD',
      attack:expected.parameters.attack,health:expected.parameters.health})));
    const native=sdk.project(working,source,{cards,projectedOrder:true,primaryStatSequence,primaryEndOnly:true,forecastBudget});
    if(native.status!=='modeled'||native.unpriced?.length)return unknown(native.reason??native.unpriced?.[0]??'timewarped-kthir-stat-buffs-unobserved');
    working.transitionEvents=[...(working.transitionEvents??[]),...native.events];
    const hash=stateSemantics.hashSearchState(working);
    if(outcomeHash!==null&&hash!==outcomeHash)return unknown('timewarped-kthir-multiple-discard-order-unobserved');
    outcome=working;outcomeHash=hash;
  }
  Object.assign(draft,outcome);
  return true;
}

function capture(state,action){
  const owner=state.humanPlayer()?.playerId,rows=[...state.entities.values()].filter(row=>row.tags.CONTROLLER===owner);
  const ids=new Set(action.seasonActivationExpected.handDiscard.discards.map(row=>row.id));
  return {payment:capturePaidUse(state,action),victims:structuredClone(rows.filter(row=>ids.has(id(row)))),
    handIds:rows.filter(row=>row.tags.ZONE==='HAND').map(id),
    marks:structuredClone(rows.filter(row=>row.cardId===MARK))};
}

function verify(e,a,b,root){
  const q=e.handDiscard,p=a.handDiscard,after=b.handDiscard,actor=e.source;
  const inRoot=move=>move.channel==='PowerTaskList'&&move.line>=root.line&&move.line<=root.completedAtSource.line
    &&move.causes?.some(cause=>cause.frameId===root.frameId);
  if(p.handIds.length!==q.discards.length||q.discards.some(row=>!p.handIds.includes(row.id)))return null;
  const spent=after.payment.payments.filter(inRoot);
  if(spent.some(event=>event.value!==event.prev))return null;
  const discarded=q.discards.filter(old=>{const current=after.victims.find(row=>id(row)===old.id);
    return current?.cardId===old.cardId&&LEFT.includes(current.tags.ZONE)&&current.zoneTransitions?.some(move=>
      move.cardId===old.cardId&&move.from==='HAND'&&LEFT.includes(move.to)&&inRoot(move));
  });
  if(discarded.length!==q.discards.length)return null;
  const existing=new Set(p.marks.map(id)),expectedPair=[e.parameters.attack,e.parameters.health].map(n=>n*discarded.length);
  const grants=[];
  for(const recipient of q.recipients){
    const marks=after.marks.filter(mark=>!existing.has(id(mark))&&mark.tags.ATTACHED===recipient.id&&mark.tags.CREATOR===actor.id
      &&mark.tags.CREATOR_DBID===q.dbfId&&current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']})
      &&['ATTACHED','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].every(key=>current.currentTag(mark,key))
      &&mark.zoneTransitions?.some(move=>move.to==='PLAY'&&inRoot(move)));
    const pair=marks.reduce(([attack,health],mark)=>[attack+mark.tags.TAG_SCRIPT_DATA_NUM_1,health+mark.tags.TAG_SCRIPT_DATA_NUM_2],[0,0]);
    if(!equal(pair,expectedPair))return null;
    grants.push({entityId:recipient.id,cardId:recipient.cardId,attack:pair[0],health:pair[1],markIds:marks.map(id)});
  }
  return {goldPaid:0,discardedEntityIds:discarded.map(row=>row.id),grants,observedHandIds:after.handIds,actualGainConfirmed:true};
}

module.exports={IDS,KIND,stepKind,quote,stepIsBound,project,capture,verify};
