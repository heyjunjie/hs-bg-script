'use strict';
const {maxTavernTier}=require('./tempo-plan');
const plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const id=e=>e?.id??e?.entityId;
const active=e=>!e.tags?.SILENCED&&!e.silenced&&!e.tags?.DORMANT&&!e.dormant;
const boundCards=cards=>cards?.cardsSource?.immutable===true&&/^[a-f0-9]{64}$/i.test(cards.cardsSource.sha256||'');
const DISCOVERY_ID='BG26_525',goldenDiscoveryId='BG26_525_G';
const isDiscoverySource=(cardId,clientBuild,mode)=>cardId===DISCOVERY_ID||cardId===goldenDiscoveryId&&clientBuild===260747&&mode==='solo';
const discoveryDefinition=c=>[DISCOVERY_ID,goldenDiscoveryId].includes(c?.id)
 &&c.dbfId===(c.id===goldenDiscoveryId?99233:99232)&&c.set==='Battlegrounds'&&c.type==='Minion'
 &&plain(c.text)==='战吼：发现'+(c.id===goldenDiscoveryId?'2张':'一张')+'恶魔牌，对你的英雄造成等同于其等级的伤害。'
 &&c.mechanics?.includes('BATTLECRY');
function discoveredDemonTier(card){
 return card?.type==='Minion'&&card.set==='Battlegrounds'&&card.races?.some(r=>['DEMON','ALL'].includes(String(r).toUpperCase()))
  &&integer(card.techLevel)&&card.techLevel>0?card.techLevel:null;
}
const urzulIds=new Map([['BG21_004',72060],['BG21_004_G',72821]]);
const consume=()=>require('./end-turn-shop-consume');
function inspectNativeDemonPlayGrowth(node,candidate,{cards}={}){
 const none={status:'not-applicable',sources:[],reasons:[]};
 if(candidate.action?.kind!=='play'||!require('./spell-runtime-context').stamp(node))return none;
 const current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
  played=node.hand.find(e=>id(e)===candidate.action.entityId),cardFor=cid=>cards?.getCard?.(cid,false),
  playedType=played&&require('./played-resource-growth').typeBinding(node,played,cardFor),
  sources=node.board.filter(e=>urzulIds.has(e.cardId)&&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false);
 if((node.clientBuild??node.game?.clientBuild)===260747&&node.mode==='solo')for(const trinket of node.trinkets||[]){
  if(trinket.cardId===consume().URZUL_STICKER&&trinket.tags?.BACON_TRINKET===1&&trinket.tags.CONTROLLER===node.playerId
   &&['SILENCED','DORMANT'].every(tag=>activity.read(trinket,tag,{types:['BATTLEGROUND_TRINKET']}).value===false))sources.push(trinket);
 }
 if(!playedType?.races.some(r=>r==='DEMON'||r==='ALL')||!sources.length)return none;
 const bindings=[];
 for(const source of sources){
  const sticker=source.cardId===consume().URZUL_STICKER;
  if(!current.visible(source,{types:[sticker?'BATTLEGROUND_TRINKET':'MINION'],zones:['PLAY']}))return none;
  const binding=consume().bind(node,source,cards,{activation:{playedDemon:true,playedEntityId:id(played)},projectedOrder:true});
  if(!binding||binding.status==='observation-boundary')return sticker
   ?{...none,status:'observation_boundary',reasons:['urzul-sticker-current-consume-unbound']}:none;
  if(sticker&&(!binding.recipientIds.length||!node.shop.some(e=>e.tags.CARDTYPE==='MINION')))continue;
  bindings.push({family:'played-demon-consume',entityId:id(source),cardId:source.cardId,controller:node.playerId,
   playedType,factor:binding.factor,highest:binding.highest,demons:binding.demons,
   ...(sticker?{sticker:true,playedEntityId:id(played)}:{}),
   claws:binding.claws.map(e=>({entityId:id(e),cardId:e.cardId,attack:e.attack,health:e.health})),
   statues:binding.statues.map(e=>({entityId:id(e),cardId:e.cardId,remaining:e.remaining}))});
 }
 return bindings.length?{status:'known',nativeConsume:true,sources:bindings,reasons:[]}:none;
}

// The discover is a stopping point. No chosen demon, tier or generated hand
// card is forecast. The health guard covers every tier in this observed mode.
function demonDiscoveryPreview(entity,ctx,brain){
 const current=ctx.clientBuild===260747&&ctx.mode==='solo';
 if(!isDiscoverySource(entity?.cardId,ctx.clientBuild,ctx.mode)||!boundCards(brain.cards))return null;
 const c=brain.card(entity.cardId),t=entity.tags||{};
 if(!discoveryDefinition(c)||t.CARDTYPE!=='MINION'||t.ZONE!=='HAND'
  ||t.CONTROLLER!==ctx.playerId||!Number.isFinite(ctx.health))return null;
 const repeat=current?require('./battlecry-repeat').battlecryRepeats(ctx,cid=>brain.card(cid),{source:entity}):{status:'known',count:1};
 if(repeat.status!=='known')return null;
 const count=(entity.cardId===goldenDiscoveryId?2:1)*repeat.count,max=count*maxTavernTier(ctx.game),
  room=current?ctx.handMax-ctx.hand.length+1:1;
 if(ctx.health<=max)return null;
 return {sourceEntityId:id(entity),heroDamage:{min:Math.min(count,room),max},
  ...(current?{discoveryCount:count}:{}),
  unknown:['discovered-demon-identity','selected-tier','actual-hero-damage'],
  scope:'body-refill-then-observe-discover',observationAfterAction:true};
}

function discoveryLifeOffers(ctx,choice,choices,brain){
 if(!isDiscoverySource(choice?.source,ctx.clientBuild,ctx.mode)||!discoveryDefinition(brain.card(choice.source))||!choice.choicesComplete
  ||choice.gameId!==ctx.gameId||choice.turn!==ctx.turn||choice.playerId!==ctx.playerId
  ||choice.countMin!==1||choice.countMax!==1)return null;
 const source=ctx.board.find(e=>e.id===choice.sourceEntityId&&e.cardId===choice.source&&e.tags.CONTROLLER===ctx.playerId);
 if(!source)return null;
 const projections=new Map(),offers=new Map();
 for(const e of choices){
  if(!choice.entityIds.includes(id(e)))continue;
  const tier=discoveredDemonTier(brain.card(e.cardId));
  if(tier==null)continue;
  if(!projections.has(tier)){
   const assessment=require('./health-cost').assessHealthPayment(ctx,tier);
   if(!assessment)continue;
   let netDamage=null;
   if(assessment.allowed){
    const draft={...ctx};
    for(const key of ['board','hand','shop','flags','trinkets','heroPowers','questEntities','questRewardEntities','deity','globalInfo'])
     draft[key]=structuredClone(ctx[key]);
    const result=require('./sdk-end-turn').project(draft,source,{cards:brain.cards,primaryHeroDamage:{amount:tier}});
    if(result.status==='modeled')netDamage=ctx.rawHealth+ctx.armor-draft.rawHealth-draft.armor;
   }
   projections.set(tier,{amount:tier,netDamage,allowed:assessment.allowed,
    cost:netDamage===null?assessment.cost:netDamage*assessment.risk.unitValue});
  }
  offers.set(id(e),projections.get(tier));
 }
 return offers;
}

function discoveryPayment(state,arrival,sourceEntityId,owner,amount,sourceCardId=DISCOVERY_ID){
 const ledger=state.parser.lifeResourceLedger(),heroId=state.myHero()?.id,
  frame=arrival.causes.findLast(f=>f.type==='POWER'&&f.cardId===sourceCardId
    &&f.entityId===sourceEntityId&&f.owner===owner);
 if(!frame||!heroId||ledger.lost)return {status:'unobserved'};
 // Each observed single-pick menu pays for its own arrival. A later reward
 // can share the parent's original card and cannot be used to fill this bill.
 const next=Math.min(Infinity,...[...state.entities.values()].flatMap(e=>e.tags?.CREATOR===sourceEntityId
  &&e.tags?.CONTROLLER===owner?(e.zoneTransitions??[]).filter(move=>move.line>arrival.line&&move.to==='HAND'
   &&move.channel==='PowerTaskList'&&move.causes?.some(c=>c.frameId===frame.frameId)).map(move=>move.line):[]));
 const paid=ledger.events.filter(e=>e.line>arrival.line&&e.line<next&&e.channel==='PowerTaskList'&&e.entityId===heroId
  &&e.owner===owner&&e.leafFrameId===frame.frameId&&integer(e.prev)&&integer(e.value));
 const armorPaid=paid.filter(e=>e.tag==='ARMOR'&&e.value<e.prev).reduce((sum,e)=>sum+e.prev-e.value,0),
  healthPaid=paid.filter(e=>e.tag==='DAMAGE'&&e.value>e.prev).reduce((sum,e)=>sum+e.value-e.prev,0);
 return armorPaid+healthPaid===amount
  ?{status:'initial-charge-observed',amount,armorPaid,healthPaid,frameId:frame.frameId,
    observationScope:'initial same-battlecry damage before later effects'}
  :{status:'unobserved'};
}

function inspectDemonPlayGrowth(node,candidate,{cards}={}){
 const native=inspectNativeDemonPlayGrowth(node,candidate,{cards});if(native.status!=='not-applicable')return native;
 const out={status:'not-applicable',sources:[],reasons:[]};
 if(candidate.action?.kind!=='play')return out;
 const sources=(node.board||[]).filter(e=>urzulIds.has(e.cardId)&&active(e));
 if(!sources.length)return out;
 const played=(node.hand||[]).find(e=>id(e)===candidate.action.entityId);
 if(played?.tags?.CARDTYPE!=='MINION')return out;
 const c=cards?.getCard?.(played.cardId,false);
 const boundary=reason=>({...out,status:'observation_boundary',reasons:[reason]});
 if(!boundCards(cards)||node.cardsHash!=null&&node.cardsHash!==cards.cardsSource.sha256)
  return boundary('DEMON_PLAY_CARD_BINDING_UNVERIFIED');
 if(c?.id!==played.cardId||c.set!=='Battlegrounds'||c.type!=='Minion')
  return boundary('PLAYED_DEMON_TRIBE_UNVERIFIED');
 const playedType=require('./played-resource-growth').typeBinding(node,played,cid=>cards.getCard(cid,false));
 if(!playedType)return boundary('PLAYED_DEMON_TRIBE_UNVERIFIED');
 const normalize=require('../data/current-static-races').normalize,
  normalized=playedType.races.map(normalize),demon=normalized.includes('DEMON')||normalized.includes('ALL'),
  live=['CARDRACE','CARDRACE2'].filter(k=>played.tags[k]!=null
   &&require('../data/current-visible-state').currentTag(played,k)).map(k=>normalize(played.tags[k]));
 // Live printed tags cannot disprove a bound current modifier such as ALL.
 if(!playedType.modifier&&live.some(r=>r!=='INVALID'&&!normalized.includes(r)))
  return boundary('PLAYED_DEMON_TRIBE_CONFLICT');
 if(!demon)return out;
 const shop=(node.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION');
 if(!shop.length)return out;
 // Multiple consumers can deplete the pool in an unknown order. End at
 // observation without assigning the same random meal to every consumer.
 if(sources.length!==1)return boundary('MULTIPLE_URZUL_CONSUMERS_REQUIRE_OBSERVATION');
 if(shop.some(e=>!integer(e.tags.ATK)||!integer(e.tags.HEALTH)||e.tags.HEALTH===0
  ||e.tags.DAMAGE!=null&&e.tags.DAMAGE!==0))return boundary('RANDOM_TAVERN_STATS_UNVERIFIED');
 const source=sources[0],t=source.tags||{},rule=cards.getCard(source.cardId,false),golden=source.cardId.endsWith('_G');
 if(rule?.id!==source.cardId||rule.dbfId!==urzulIds.get(source.cardId)||rule.set!=='Battlegrounds'||rule.type!=='Minion'
  ||plain(rule.text)!==`嘲讽。在你使用一张恶魔牌后，随机吞食酒馆中的一个随从，获得其${golden?'双倍':''}属性值。`
  ||!Number.isSafeInteger(node.playerId)||t.CONTROLLER!==node.playerId||played.tags.CONTROLLER!==node.playerId
  ||t.CARDTYPE!=='MINION'||t.ZONE!=='PLAY'||!integer(t.ATK)||!integer(t.HEALTH)||t.HEALTH===0
  ||t.DAMAGE!=null&&t.DAMAGE!==0)return boundary('URZUL_SOURCE_OR_RULE_UNVERIFIED');
 const factor=golden?2:1,range=tag=>({min:factor*Math.min(...shop.map(e=>e.tags[tag])),max:factor*Math.max(...shop.map(e=>e.tags[tag]))});
 out.status='observation_boundary';out.reasons=['RANDOM_TAVERN_CONSUME_REQUIRES_OBSERVATION'];
 out.sources=[{entityId:id(source),cardId:source.cardId,attack:t.ATK,health:t.HEALTH,
  gain:{attack:range('ATK'),health:range('HEALTH')},randomTarget:true,
  possibleVictims:shop.map(e=>id(e)),sourceSha256:cards.cardsSource.sha256}];
 return out;
}
function applyDemonPlayGrowth(draft,result,{cards,random=null}={}){
 if(result.status==='not-applicable')return true;
 if(result.nativeConsume){
  const sdk=require('./sdk-end-turn'),remaining=[...result.sources];
  try{while(remaining.length){
   const source=sdk.pickProjected(remaining,random,{probabilityKnown:false});remaining.splice(remaining.indexOf(source),1);
   const actors=source.sticker?draft.trinkets:draft.board;
   const current=actors?.find(e=>id(e)===source.entityId);
   const outcome=sdk.project(draft,current,{cards,random,projectedOrder:true,primaryConsume:{playedDemon:true,
    ...(source.sticker?{playedDemonSticker:true,playedEntityId:source.playedEntityId}:{})}});
   if(outcome.status==='random-branch')return outcome;
   if(outcome.status!=='modeled'){
    result.status='observation_boundary';result.reasons.push(outcome.reason??'played-demon-consume-current-outcome-unbound');
    draft.flags={...draft.flags,demonPlayGrowthObservationRequired:structuredClone(result)};return true;
   }
   draft.transitionEvents=[...(draft.transitionEvents||[]),...outcome.events.map(e=>({sourceId:String(source.entityId),targetId:String(e.targetId),
    effectId:'played-demon-consume',phase:'recruit',lifetime:e.lifetime??'permanent',attack:e.attack??0,health:e.health??0,
    benefit:(e.attack??0)+(e.health??0),uncertainty:'represented-world',implementation:outcome.implementation}))];
  }
  return true;}catch(error){if(!error.sdkBoundary)throw error;
   if(error.choiceCount)return {status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false};
   result.status='observation_boundary';result.reasons.push(error.message);
   draft.flags={...draft.flags,demonPlayGrowthObservationRequired:structuredClone(result)};return true;}
 }
 for(const p of result.sources){
  const e=draft.board.find(e=>id(e)===p.entityId&&e.cardId===p.cardId);
  if(!e||!integer(e.tags?.ATK)||!integer(e.tags?.HEALTH)
   ||!integer(e.tags.ATK+p.gain.attack.max)||!integer(e.tags.HEALTH+p.gain.health.max))return false;
 }
 draft.board=draft.board.map(e=>{const p=result.sources.find(p=>p.entityId===id(e));
  return p?{...e,tags:{...e.tags,ATK:e.tags.ATK+p.gain.attack.min,HEALTH:e.tags.HEALTH+p.gain.health.min}}:e;});
 draft.flags={...draft.flags,demonPlayGrowthObservationRequired:structuredClone(result)};
 // No victim is deleted, no execution expectation is attached, and no later
 // action may use this unknown shop. Only the one-trigger lower bound scores.
 return true;
}
function validateNative(state,action,cardFor){
 const expected=action.playedCardStatsExpected?.nativeSources?.filter(s=>s.family==='played-demon-consume')??[];if(!expected.length)return true;
 const ctx=require('./spell-runtime-context').fromState(state,cardFor),actual=ctx&&inspectNativeDemonPlayGrowth(ctx,{action},{cards:{getCard:cardFor}});
 return actual?.nativeConsume===true&&require('node:util').isDeepStrictEqual(expected,actual.sources);
}
module.exports={DISCOVERY_ID,isDiscoverySource,discoveryDefinition,discoveredDemonTier,discoveryLifeOffers,discoveryPayment,demonDiscoveryPreview,
 inspectDemonPlayGrowth,inspectNativeDemonPlayGrowth,applyDemonPlayGrowth,validateNative};
