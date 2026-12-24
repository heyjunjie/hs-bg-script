'use strict';

const {SEASON_15_BUILD,seasonCardData}=require('../../data/season-card-data');
const current=require('../../data/current-visible-state');
const activity=require('../../data/current-activity');
const slots=require('../../data/current-script-slots');

const rules={
  BG34_Giant_586:{race:'ELEMENTAL',frozen:true},
  BG34_Giant_589:{race:'PIRATE',frozen:false},
  BG34_Giant_313:{race:'DEMON',frozen:false,buffed:true},
};
const observations=new WeakMap();
const ruleFor=id=>rules[id?.replace(/_G$/,'')];

function bind(source,owner,cardFor){
  const rule=ruleFor(source?.cardId);
  if(!rule||source.tags.CONTROLLER!==owner||!current.visible(source,{zones:['PLAY']})
    ||['SILENCED','DORMANT'].some(tag=>activity.read(source,tag).value!==false))return null;
  const record=seasonCardData(SEASON_15_BUILD).catalog.records[source.cardId],card=cardFor(source.cardId);
  if(card?.dbfId!==record.identity.dbfId||card.text!==record.printed.templateText)return null;
  return {sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:record.identity.dbfId,race:rule.race,
    count:rule.buffed||source.cardId.endsWith('_G')?2:1,frozen:rule.frozen,
    ...(rule.buffed?{bonusExpected:slots.read(source,1).value}:{})};
}

function expected(ctx,cardFor){
  if(ctx.mode!=='solo'||(ctx.game?.clientBuild??ctx.clientBuild)!==SEASON_15_BUILD)return [];
  return (ctx.board??[]).map(source=>bind(source,ctx.playerId,cardFor)).filter(Boolean);
}

function observe(state,block,cards){
  if(!ruleFor(block.cardId)||!block.completed||block.type!=='TRIGGER'||block.channel!=='PowerTaskList'
    ||state.parser.clientBuild!==SEASON_15_BUILD||state.parser.gameType!=='GT_BATTLEGROUNDS')return null;
  const owner=state.humanPlayer()?.playerId,bob=state.botPlayer()?.playerId,source=state.entities.get(block.entityId);
  const cardFor=id=>cards.getCard(id,false),rule=bind(source,owner,cardFor);
  if(!rule||block.owner!==owner||!bob)return null;
  const {attributedOfferInsertions}=require('../../data/shop-offer-origin');
  const endLine=block.completedAtSource.line;
  const arrivals=attributedOfferInsertions(state,block,{source,dbfId:rule.dbfId,owner,bob,cardFor}).flatMap(row=>{
    const entity=state.entities.get(row.entityId),types=cardFor(entity.cardId)?.races;
    if(!types?.some(race=>race===rule.race||race==='ALL'))return [];
    const freeze=entity.tagSources?.FROZEN;
    const frozen=entity.tags.FROZEN===1&&freeze?.channel==='PowerTaskList'&&freeze.line>=row.line&&freeze.line<=endLine;
    if(rule.frozen&&!frozen)return [];
    return [{...row,frozen,...(frozen?{freezeLine:freeze.line}:{})}];
  });
  if(arrivals.length!==rule.count)return null;
  let history=observations.get(state);
  if(history?.gameId!==state.gameId){history={gameId:state.gameId,byOffer:new Map()};observations.set(state,history);}
  const proof={type:'tribalShopOffers',status:'confirmed',gameId:state.gameId,turn:state.turn,...rule,
    ...('bonusExpected' in rule?{bonusStatus:'unobserved'}:{}),frameId:block.frameId,endLine,arrivals,trainingLabel:false};
  for(const arrival of arrivals)history.byOffer.set(arrival.entityId,{proof,arrival});
  return proof;
}

function shelf(state,offers,bob){
  const history=observations.get(state);
  if(!history||history.gameId!==state.gameId)return [];
  const {frozenShopOrigin}=require('../../data/shop-offer-origin');
  return offers.flatMap(offer=>{
    const id=offer.entityId??offer.id;
    let entity=state.entities.get(id),entry;
    while(entity){
      entry=history.byOffer.get(entity.id);
      if(entry)break;
      entity=frozenShopOrigin(entity,state.entities,bob);
    }
    if(!entry||offer.cardId!==entry.arrival.cardId)return [];
    const {proof,arrival}=entry;
    return [{...arrival,entityId:id,originEntityId:arrival.entityId,sourceEntityId:proof.sourceEntityId,
      sourceCardId:proof.sourceCardId,race:proof.race,endLine:proof.endLine,carriedFromFreeze:id!==arrival.entityId}];
  });
}

function comparisonKey(base,ctx,cardFor,state){
  if(base==null)return null;
  const sources=expected(ctx,cardFor);
  if(state){
    const observed=shelf(state,ctx.shop,ctx.botPlayerId);
    if(observed.length!==sources.reduce((sum,row)=>sum+row.count,0)
      ||sources.some(row=>observed.filter(offer=>offer.sourceEntityId===row.sourceEntityId).length!==row.count))return null;
  }
  if(!sources.length)return base;
  const signature=sources.map(row=>[row.race,row.count,row.frozen,row.bonusExpected??null]).sort();
  return base+':tribal-stock:'+JSON.stringify(signature);
}

module.exports={expected,observe,shelf,comparisonKey};
