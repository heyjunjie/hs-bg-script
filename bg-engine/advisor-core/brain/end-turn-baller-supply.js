'use strict';
const {checkForecastBudget}=require('./decision-budget');
const spellId='BG31_819',id=e=>e.id??e.entityId;
function saleOrders(fire,ice,count){
 if(count==null)return [[fire,ice]];
 const first=count+1,firstFire=fire*first+fire*(fire-1)/2,sales=fire+ice,
  total=sales*first+sales*(sales-1)/2;
 // Moving one Fire sale past one Ice sale transfers one point to attack.
 return Array.from({length:fire*ice+1},(_,i)=>[firstFire+i,total-firstFire-i]);
}
function projectUse(next,generated,{cards,forecastBudget},events){
 const spells=generated.filter(e=>e.cardId===spellId&&e.tags?.ZONE==='HAND'),count=spells.length;
 const no={count:0};
 if(!count||!cards?.getCard||!Number.isInteger(next.handMax))return no;
 const acquisition=require('./minion-acquisition-native'),config=acquisition.configs[spellId],cardFor=cid=>cards.getCard(cid,false);
 if(!acquisition.definitionMatches(spellId,cardFor(spellId)))return no;
 const rules=config.outputs.map(cid=>require('./baller-sale-effect').ballerRule(cardFor(cid),cid));
 if(rules.some(r=>!r?.paired))return no;
 // Each cast frees its own hand slot. No future purchase, sale or income
 // creates capacity for these source-bound conditional arrivals.
 let size=next.hand.length,paired=0,single=0;
 for(let i=0;i<count;i++){
  const room=next.handMax-size+1;if(room<=0)break;
  if(room>=2){paired++;size++;}else single++;
 }
 const owned=[...next.board,...next.hand];
 if(config.outputs.some(cid=>owned.filter(e=>e.cardId===cid).length+paired+single>=3))
  return {count,unknown:['specified-baller-triple-arrival-unobserved']};
 const accepted=2*paired+single,out={count,accepted,capacityLimited:single,cycles:[]};
 if(!accepted||!Number.isInteger(next.boardMax)||next.board.length>next.boardMax)return out;
 const expiry=require('./hero-current-stats').expireTurnEffects(next,{cards});
 if(expiry.status!=='modeled')return out;
 const recruit=require('./battlecry-repeat').prepareNextRecruit({...expiry.nextState,shop:[]},cardFor),
  {board,hand}=recruit,full=board.length===next.boardMax,
  sources=new Set(events.filter(e=>['sdk-end-turn','end-turn-copy'].includes(e.trigger)&&e.cardId===spellId).map(e=>e.sourceEntityId)),
  refill=full?hand.filter(e=>{
   const t=e.tags,card=cardFor(e.cardId);
   return Number.isSafeInteger(id(e))&&id(e)>0&&t.CONTROLLER===next.playerId&&t.ZONE==='HAND'&&t.CARDTYPE==='MINION'
    &&t.HEALTH>0&&card?.type==='Minion'&&!['BATTLECRY','CHOOSE_ONE','MODULAR','MAGNETIC'].some(k=>
      t[k]===1||card.tags?.[k]===1||card.mechanics?.includes(k));
  }):[null];
 const tribal=require('./tribal-battlecry'),randomShop=require('./random-refresh-shop'),
  battlecryRefill=full?hand.filter(e=>{
  const t=e.tags,card=cardFor(e.cardId);
  return Number.isSafeInteger(id(e))&&id(e)>0&&t.CONTROLLER===next.playerId&&t.ZONE==='HAND'&&t.CARDTYPE==='MINION'
   &&t.HEALTH>0&&card?.type==='Minion'&&(t.BATTLECRY===1||card.mechanics?.includes('BATTLECRY'))
   &&!['CHOOSE_ONE','MODULAR','MAGNETIC'].some(k=>t[k]===1||card.tags?.[k]===1||card.mechanics?.includes(k));
 }).map(body=>({body,randomBinding:randomShop.trigger(body,cardFor)})).filter(({body,randomBinding})=>
  randomBinding?.trigger==='battlecry'||tribal.nativeIds.has(body.cardId)
   ||tribal.forecastTribalBattlecry(recruit,body,cardFor,{cards}).status!=='unmodeled'):[];
 if(!refill.length&&!battlecryRefill.length)return out;
 out.baseBoard=board;
 const history=next.ballerSaleCounter,countBefore=['bound','projected'].includes(history?.status)
  &&history.owner===next.playerId&&Number.isSafeInteger(history.count)&&history.count>=0?history.count:null,
  removed=full?board.filter(e=>!sources.has(id(e))):[null],
  capacityOutcomes=Array.from({length:single+1},(_,i)=>saleOrders(paired+i,paired+single-i,countBefore)),
  sums=capacityOutcomes.flat();
 out.saleOrdersPerOutcome=capacityOutcomes.map(orders=>orders.length);
 for(const sold of removed){
  const kept=sold?board.filter(e=>e!==sold):board,
   buff=(atk,hp)=>kept.map(e=>({...e,tags:{...e.tags,ATK:e.tags.ATK+atk,HEALTH:e.tags.HEALTH+hp}})),
   buffed=sums.map(([fire,ice])=>buff(fire*rules[0].bases[0]+ice*rules[1].bases[0],fire*rules[0].bases[1]+ice*rules[1].bases[1])),
   pos=board.indexOf(sold),insert=(units,card)=>card?[...units.slice(0,pos),card,...units.slice(pos)]:units,
   cycle={cycleSlotEntityId:sold?id(sold):null,plain:[],battlecries:[]};
  for(const body of refill){
   checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-body');
   const fill=body?{...body,tags:{...body.tags,ZONE:'PLAY',ZONE_POSITION:pos+1}}:null;
   cycle.plain.push({refillEntityId:fill?id(fill):null,unfundedBoard:insert(kept,fill),
    buffedBoards:buffed.map(units=>insert(units,fill))});
  }
  // Use the recruit transition's current primary projectors in both worlds.
  // The root fork shares read-only client evidence instead of cloning it.
  const deployBattlecry=(units,body,randomBinding)=>{
   const node={...recruit,board:units.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}))},
    candidate={action:{kind:'play',entityId:id(body),cardId:body.cardId},handEntity:id(body),addBoard:body,cost:0},
    forecast=randomBinding?.trigger==='battlecry'?null:tribal.forecastTribalBattlecry(node,body,cardFor,{cards});
   if(forecast&&!(forecast.status==='known'&&!forecast.primaryGrowthBounds&&!forecast.summonBounds))return null;
   const draft={...require('./state-semantics').makeSearchState(node,{copyValues:false}),
    hand:node.hand.filter(e=>id(e)!==id(body)),
    board:insert(node.board,{...body,tags:{...body.tags,ZONE:'PLAY',ZONE_POSITION:pos+1}})
     .map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}))};
   if(forecast)tribal.applyTribalBattlecry(draft,node,body,cardFor,{cards,forecast});
   else{
    const before=draft.shopRaceBuffs?.entries.length??0;
    randomShop.projectBattlecry(node,draft,candidate,cards);
    if((draft.shopRaceBuffs?.entries.length??0)!==before+1)return null;
   }
   return draft.board.length===next.boardMax?draft.board:null;
  };
  for(const {body,randomBinding} of battlecryRefill){
   checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-battlecry-body');
   const unfundedBoard=deployBattlecry(kept,body,randomBinding);
   checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-battlecry-body-complete');
   if(!unfundedBoard)continue;
   if(randomBinding?.trigger==='battlecry'){
    const deployedBody={...body,tags:{...body.tags,ZONE:'PLAY',ZONE_POSITION:pos+1}};
    cycle.battlecries.push({refillEntityId:id(body),unfundedBoard,
     buffedBoards:buffed.map(units=>insert(units,deployedBody).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}})))});
    continue;
   }
   const buffedBoards=buffed.map(units=>{
    checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-battlecry-buffed');
    const final=deployBattlecry(units,body,randomBinding);
    checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-battlecry-buffed-complete');
    return final;
   });
   if(buffedBoards.some(value=>value===null))continue;
   cycle.battlecries.push({refillEntityId:id(body),unfundedBoard,buffedBoards});
  }
  out.cycles.push(cycle);
 }
 checkForecastBudget(forecastBudget,'end-turn-baller-supply.projection-complete');
 return out;
}
function valueUse(projection,{valueBoard,forecastBudget}){
 if(projection.accepted===undefined)return {value:0,count:projection.count,...(projection.unknown?{unknown:projection.unknown}:{})};
 const {count,accepted,capacityLimited}=projection,quantityIncrement=Math.max(0,accepted-count)*.25,
  out={count,accepted,capacityLimited,quantityIncrement,conditionalSaleValue:0,value:quantityIncrement,
   scope:'next recruit: cast the generated spell, deploy and sell its actual Ballers, refill with a retained body',
   actualGainConfirmed:false,executionAuthority:false,unknown:['actual-arrivals-sale-parameters-and-next-turn-actions']};
 if(!projection.baseBoard)return out;
 checkForecastBudget(forecastBudget,'end-turn-baller-supply.base');
 const base=valueBoard(projection.baseBoard);
 checkForecastBudget(forecastBudget,'end-turn-baller-supply.base-complete');
 let best=0;
 const priceBuffed=(row,unfunded)=>{
  let index=0;
  return Math.min(...projection.saleOrdersPerOutcome.map(orderCount=>{
   let bestOrder=-Infinity;
   for(let i=0;i<orderCount;i++){
    checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-buffed');
    bestOrder=Math.max(bestOrder,valueBoard(row.buffedBoards[index++]));
    checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-buffed-complete');
   }
   return bestOrder-Math.max(base,unfunded);
  }));
 };
 for(const cycle of projection.cycles){
  let replacement=null,unfunded=-Infinity;
  // Preserve the existing plain-body policy: select the highest unbuffed
  // refill first, then price only that body's Baller outcomes.
  for(const row of cycle.plain){
   checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-body');
   const value=valueBoard(row.unfundedBoard);
   checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-body-complete');
   if(value>unfunded){unfunded=value;replacement=row;}
  }
  if(replacement){
   const delta=priceBuffed(replacement,unfunded);
   if(Number.isFinite(delta)&&delta>best){best=delta;out.cycleSlotEntityId=cycle.cycleSlotEntityId;out.refillEntityId=replacement.refillEntityId;}
  }
  for(const row of cycle.battlecries){
   checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-battlecry-unfunded');
   const value=valueBoard(row.unfundedBoard);
   checkForecastBudget(forecastBudget,'end-turn-baller-supply.sold-battlecry-unfunded-complete');
   const delta=priceBuffed(row,value);
   if(Number.isFinite(delta)&&delta>best){best=delta;out.cycleSlotEntityId=cycle.cycleSlotEntityId;out.refillEntityId=row.refillEntityId;}
  }
 }
 out.conditionalSaleValue=.5*best;out.value+=out.conditionalSaleValue;
 return out;
}
function conditionalUse(next,generated,{cards,valueBoard,forecastBudget},events){
 if(typeof valueBoard!=='function')return {value:0,count:0};
 return valueUse(projectUse(next,generated,{cards,forecastBudget},events),{valueBoard,forecastBudget});
}
module.exports={spellId,projectUse,valueUse,conditionalUse};
