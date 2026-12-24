'use strict';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
// Capture the existing applied resource stream at both ends of an action.
// The before watermark, not a net life difference, selects its payment.
function capture(state){
 const me=state.humanPlayer?.(),player=state.entities.get(me?.entityId),raw=state.myHero?.()??state.entities.get(player?.tags?.HERO_ENTITY),
  hero=raw&&(state.currentEntity?.(raw)??raw),resources=require('./life-payment').heroResources(hero,me?.playerId),
  ledger=state.parser?.lifeResourceLedger?.();
 return {known:!!resources,gameId:state.gameId,turn:state.turn,phase:state.phase,owner:me?.playerId,
  heroId:hero?.id,heroCardId:hero?.cardId,rawHealth:resources?.rawHealth,armor:resources?.armor,heroResources:resources,
  evidence:ledger?{known:!ledger.lost,watermark:ledger.watermark(),events:structuredClone(ledger.events),actions:structuredClone(ledger.actions)}:null};
}
function verify(q,a,b,{entityId,cardId,targetId,appliedRefresh}){
 const unknown=reason=>({confirmed:false,reason}),mark=q?.lifeObservation;
 if(mark?.schema!=='life-resource-watermark/v1'||typeof mark.streamId!=='string'||!mark.streamId||!integer(mark.epoch)
  ||!a?.evidence?.known||!b?.evidence?.known||![a.evidence,b.evidence].every(e=>Array.isArray(e.actions)&&Array.isArray(e.events)&&e.watermark))
  return unknown('life-payment-event-interval-unobserved');
 for(const e of [a.evidence,b.evidence])if(e.watermark?.streamId!==mark.streamId||e.watermark.epoch!==mark.epoch)return unknown('life-payment-event-stream-changed');
 if(!integer(mark.sequence)||!integer(mark.actionSequence)||a.evidence.watermark.sequence<mark.sequence)return unknown('life-payment-event-watermark-invalid');
 const matches=x=>x.entityId===entityId&&x.cardId===cardId&&x.owner===q.owner&&x.targetId===targetId
  &&x.actionId>a.evidence.watermark.actionSequence&&x.startedAtSequence>=a.evidence.watermark.sequence;
 const actions=b.evidence.actions.filter(x=>x.completed&&matches(x));
 if(!actions.length&&appliedRefresh&&matches(appliedRefresh))actions.push(appliedRefresh);
 if(actions.length!==1)return unknown('life-payment-completed-action-unobserved');
 const action=actions[0];if(action.channel!=='PowerTaskList')return unknown('life-payment-not-applied-channel');
 const initial=a.heroResources,final=b.heroResources;
 if(!initial||!final||![initial.maxHealth,initial.damage,initial.armor,final.maxHealth,final.damage,final.armor].every(integer))return unknown('life-payment-hero-resources-unobserved');
 const values={HEALTH:initial.maxHealth,DAMAGE:initial.damage,ARMOR:initial.armor},predecessors=[];
 const rewindSources=[...(q.ashenRewind?.sources??[]),...(q.soulRewind?.sources??[])];
 let charged=0,armorPaid=0,healthPaid=0,feedback=false,rewound=0;
 for(const e of b.evidence.events.filter(e=>e.sequence>a.evidence.watermark.sequence&&e.entityId===q.heroId)){
  const field={HEALTH:'maxHealth',DAMAGE:'damage',ARMOR:'armor'}[e.tag],p=initial.provenance?.[field],
   memoryStart=(e.prev==null||e.prevBasis==='complete-visible-zero-default')&&p?.binding?.complete
    &&p.basis===require('../data/current-visible-state').memoryBasis(field),
   previous=memoryStart?values[e.tag]:e.prev;
  if(e.channel!=='PowerTaskList'||e.owner!==q.owner||e.cardId!==q.heroCardId||!Object.hasOwn(values,e.tag)
    ||![previous,e.value].every(integer)||values[e.tag]!==previous)return unknown('life-payment-resource-chain-broken');
  if(memoryStart)predecessors.push({sequence:e.sequence,tag:e.tag,value:previous,basis:'bound-pre-action-memory',loggedPrevious:e.prev});
  const delta=e.value-previous;
  if(e.actionId===action.actionId&&e.primary){
   if(e.tag==='ARMOR'&&delta<0){armorPaid-=delta;charged-=delta;}
   if(e.tag==='DAMAGE'&&delta>0){healthPaid+=delta;charged+=delta;}
  }else if(delta!==0)feedback=true;
  if(e.actionId===action.actionId&&!e.primary&&e.leafOwner===q.owner
   &&rewindSources.some(s=>s.entityId===e.leafEntityId&&s.cardId===e.leafCardId)){
   if(e.tag==='DAMAGE'&&delta<0)rewound-=delta;
   if(e.tag==='ARMOR'&&delta>0)rewound+=delta;
  }
  values[e.tag]=e.value;
 }
 if(charged!==q.price||values.HEALTH!==final.maxHealth||values.DAMAGE!==final.damage||values.ARMOR!==final.armor
   ||initial.maxHealth-initial.damage!==q.rawHealth||initial.armor!==q.armor)return unknown('life-payment-amount-or-final-state-unproved');
 if(rewindSources.length&&(rewound!==charged||initial.damage!==final.damage||initial.armor!==final.armor||initial.maxHealth!==final.maxHealth))
  return unknown(q.ashenRewind?'life-payment-ashen-rewind-unproved':'life-payment-soul-rewind-unproved');
 return {confirmed:true,actionId:action.actionId,charged,armorPaid,healthPaid,feedbackObserved:feedback,
  ...(action===appliedRefresh?{completionEvidence:'applied-native-refresh-and-fresh-options'}:{}),
  ...(rewindSources.length?{rewound}:{}),
  ...(predecessors.length?{predecessors}:{}),scope:'applied-action-resource-events'};
}
function verifyHeroSteal(action,before,after){
 const a=before?.heroStealPayment,b=after?.heroStealPayment,unknown={confirmed:false,status:'unobserved',reason:'hero-steal-life-context-unobserved'};
 if(action.kind!=='heroPower'||action.cardId!=='TB_BaconShop_HP_049'||!a?.known||!b?.known
  ||!['gameId','turn','phase','owner','heroId','heroCardId'].every(k=>a[k]===b[k]))return unknown;
 const payment=verify({...a,price:2,lifeObservation:a.evidence?.watermark},a,b,
  {entityId:action.entityId,cardId:action.cardId,targetId:action.target});
 return {...payment,status:payment.confirmed?'confirmed':'unobserved',
  ...(payment.confirmed?{before:{rawHealth:a.rawHealth,armor:a.armor},after:{rawHealth:b.rawHealth,armor:b.armor}}:{})};
}
module.exports={capture,verify,verifyHeroSteal};
