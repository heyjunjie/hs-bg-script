'use strict';
const equal=require('node:util').isDeepStrictEqual,growth=require('./recruit-death-growth-receipt'),
 runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),triple=require('./triple-reward'),
 frozen=require('../data/card-catalog.json').records,
 SKELETON='BG_ICC_026t',
 POLICIES={BG25_HERO_100_Buddy:{product:'BG25_HERO_100pt',zones:['HAND','PLAY']},
  BG25_HERO_100_Buddy_G:{product:'BG25_HERO_100pt',zones:['HAND','PLAY']},
  BG25_399:{product:null,zones:['HAND']},BG25_399_G:{product:null,zones:['HAND']},
  BG34_633:{product:null,zones:['HAND'],pool:'chromadrake'},BG34_633_G:{product:null,zones:['HAND'],pool:'chromadrake'},
  BG30_125:{product:SKELETON,zones:['PLAY'],arrivalsPerZone:3},
  BG30_125_G:{product:SKELETON,zones:['PLAY'],arrivalsPerZone:6}},
 IDS=new Set(Object.keys(POLICIES)),PRODUCTS=[...new Set(Object.values(POLICIES).map(rule=>rule.product).filter(Boolean))],
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId,
 plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),
 scope='observed recruit deathrattle arrivals in their actual initial zone; retained entities and independently observed merges are separate from initial arrivals; total callback quantity, burn events and natural-game acceptance require independent evidence';

const applicable=growth.applicable;
function definition(card,cardId,anyFixedMinion=false){
 const f=frozen[cardId];
 return !!f&&card?.id===cardId&&card.dbfId===f.identity.dbfId&&card.type==='Minion'
  &&(anyFixedMinion?String(card.set).toUpperCase()===f.printed.set:card.set==='Battlegrounds')
  &&plain(card.text)===plain(f.printed.templateText??f.printed.text)
  &&(card.battlegroundsNormalDbfId??null)===(f.identity.normalDbfId??null)
  &&(card.battlegroundsPremiumDbfId??null)===(f.identity.goldenDbfId??null)
  &&(card.premium===true)===(f.printed.rawTags?.PREMIUM===1);
}
function binding(view,ctx,cardFor){
 const cardId=view.cardId,card=cardFor(cardId),f=frozen[cardId];
 if(!IDS.has(cardId)||view.tags?.CONTROLLER!==ctx.playerId
  ||!current.visible(view,{zones:['PLAY','HAND']})
  ||['SILENCED','DORMANT'].some(k=>activity.read(view,k).value!==false)
  ||!definition(card,cardId)||view.tags.CARDTEXT!=null&&plain(view.tags.CARDTEXT)!==plain(f.printed.templateText))return null;
 return {entityId:id(view),cardId,owner:ctx.playerId,arrivalsPerZone:POLICIES[cardId].arrivalsPerZone??(cardId.endsWith('_G')?2:1),
  ...(POLICIES[cardId].pool==='chromadrake'?{poolCardIds:[...require('./sdk-end-turn').sdk(ctx).chromadrakeIds]}:{}),
  requiredZones:[...POLICIES[cardId].zones]};
}
function capture(state,action,cardFor){
 if(!applicable(action))return null;
 const context=runtime.observedStamp(state),ctx=runtime.fromState(state,cardFor),
  victimId=action.kind==='play'?action.entityId:action.target,
  views=ctx&&equal(runtime.stamp(ctx),context)?[...ctx.board,
   ...ctx.hand.filter(e=>id(e)===victimId)]:[],
  sources=views.filter(e=>IDS.has(e.cardId)).map(view=>({entityId:id(view),cardId:view.cardId,
   owner:view.tags.CONTROLLER,zone:view.tags.ZONE,visible:current.visible(view),binding:binding(view,ctx,cardFor)}));
 return {...require('./activation-spell-payout').captureArrivalInventory(state),
  context,line:state.parser?.lineNumber,sources,
  productDefinitions:Object.fromEntries(PRODUCTS.map(product=>[product,definition(cardFor(product),product,true)])),
  generatedAcquisition:triple.captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId})};
}
function canObserve(proof){return !!proof?.sources?.some(s=>s.binding);}
function receipt(action,before,after){
 const a=before?.recruitDeathCreationProof,b=after?.recruitDeathCreationProof,
  result={schema:'recruit-death-creation-arrival/v1',status:'unobserved',actualGainConfirmed:false,
   sourceEntityId:null,sourceArrivals:[],arrivals:[],observedHandCount:0,observedBoardCount:0,
   observedArrivalCount:0,callbackComplete:false,componentsKnown:false,killerCausalityConfirmed:false,
   originalStatsConfirmed:false,scope,trainingLabel:false},
  no=reason=>({...result,reason});
 if(!applicable(action))return {...result,status:'not-applicable'};
 if(!a||!b||!a.context||!equal(a.context,b.context))return no('same-recruit-context-unobserved');
 const deathReceipt=growth.receipt(action,before,after),p=before.recruitDeathGrowthProof,
  q=after.recruitDeathGrowthProof,owner=a.context.playerId;
 if(!integer(deathReceipt.actorFrameId)||!equal(a.context,p?.context)||!equal(b.context,q?.context)
  ||a.line!==p.line||b.line!==q.line)return no('causal-primary-death-unobserved');
 const identity=q.identity,
  sameRoot=f=>f.frameId===deathReceipt.actorFrameId&&f.entityId===action.entityId
   &&f.cardId===action.cardId&&f.owner===owner&&f.channel==='PowerTaskList',
  oldIds=new Set(p.identity.entityIds),oldRows=new Set((a.generatedAcquisition?.rows||[]).map(e=>e.id));
 result.actorFrameId=deathReceipt.actorFrameId;
 for(const source of a.sources.filter(s=>s.binding&&s.visible&&s.owner===owner)){
  const policy=POLICIES[source.cardId];
  const out={sourceEntityId:source.entityId,sourceCardId:source.cardId,status:'unobserved',frameIds:[],
   arrivals:[],observedHandCount:0,observedBoardCount:0};
  result.sourceArrivals.push(out);
  if(policy.product&&(!a.productDefinitions?.[policy.product]||!b.productDefinitions?.[policy.product]))continue;
  const body=identity.bodies.find(e=>e.id===source.entityId&&e.cardId===source.cardId&&e.owner===owner),
   death=body?.transitions.find(t=>t.cardId===source.cardId&&!t.initial&&t.from==='PLAY'&&t.to==='GRAVEYARD'
    &&t.channel==='PowerTaskList'&&t.line>a.line&&t.line<=b.line&&t.causes?.some(sameRoot));
  if(!death)continue;
  const frames=identity.frames.filter(f=>['TRIGGER','POWER'].includes(f.type)&&f.entityId===source.entityId
   &&f.cardId===source.cardId&&f.owner===owner&&f.channel==='PowerTaskList'&&f.line>=death.line
   &&f.completed&&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line>=f.line
   &&f.completedAtSource.line<=b.line&&f.parents?.some(sameRoot)
   &&!identity.open.some(o=>o.frameId===f.frameId));
  out.frameIds=frames.map(f=>f.frameId);
  for(const raw of b.generatedAcquisition?.rows||[]){
   const cardId=raw.cardId;
   if(oldIds.has(raw.id)||oldRows.has(raw.id)||policy.product&&cardId!==policy.product
    ||policy.pool==='chromadrake'&&!source.binding.poolCardIds.includes(cardId)
    ||!definition(raw.card,cardId,!policy.product||policy.product===SKELETON)
    ||result.arrivals.some(e=>e.entityId===raw.id))continue;
   const product=identity.bodies.find(e=>e.id===raw.id&&e.cardId===cardId&&e.owner===owner),
    snapshot=raw.tagSnapshot,tags=raw.tags;
   const fullSnapshot=snapshot?.kind==='full'||policy.product===SKELETON&&snapshot?.kind==='full-update';
   if(!product||!fullSnapshot||snapshot.complete!==true||snapshot.cardId!==cardId
    ||snapshot.channel!=='PowerTaskList'||!['public','local-known'].includes(snapshot.visibility)
    ||!integer(snapshot.line)||snapshot.line<=a.line||snapshot.line>b.line
    ||Object.hasOwn(snapshot,'hiddenAt')||tags?.CARDTYPE!=='MINION'||tags.CONTROLLER!==owner
    ||tags.CREATOR!==source.entityId||!integer(tags.ATK)||!integer(tags.HEALTH)||tags.HEALTH===0
    ||['CARDTYPE','CONTROLLER','CREATOR','ATK','HEALTH'].some(k=>{
     const tag=raw.tagSources?.[k];return !current.currentTag(raw,k)||tag?.channel!=='PowerTaskList'
      ||tag.cardId!==cardId||!integer(tag.line)||tag.line<snapshot.line||tag.line>b.line;
    }))continue;
   const arrivals=(product.transitions||[]).filter(t=>['HAND','PLAY'].includes(t.to))
    .sort((x,y)=>x.line-y.line),first=arrivals[0];
   if(!first||!policy.zones.includes(first.to)||first.cardId!==cardId||first.channel!=='PowerTaskList'||first.line<snapshot.line
    ||first.line<=a.line||first.line>b.line||!first.causes?.some(sameRoot)
    ||product.transitions.some(t=>t.line>=snapshot.line&&t.line<=b.line&&t.cardId!==cardId))continue;
   const frame=frames.find(f=>first.line>=f.line&&first.line<=f.completedAtSource.line
    &&first.causes.some(c=>c.frameId===f.frameId&&c.entityId===source.entityId&&c.cardId===source.cardId
     &&c.owner===owner&&c.channel==='PowerTaskList'&&c.type===f.type&&c.line===f.line));
   if(!frame)continue;
   const arrival={entityId:raw.id,cardId,sourceEntityId:source.entityId,initialZone:first.to,
    attack:tags.ATK,health:tags.HEALTH,statsBasis:'observed-after-current',arrivalLine:first.line,frameId:frame.frameId,
    ...(policy.product===SKELETON?{currentZone:tags.ZONE}:{})};
   out.arrivals.push(arrival);result.arrivals.push(arrival);
  }
  out.observedHandCount=out.arrivals.filter(e=>e.initialZone==='HAND').length;
  out.observedBoardCount=out.arrivals.filter(e=>e.initialZone==='PLAY').length;
  out.status=policy.zones.every(zone=>out.arrivals.some(e=>e.initialZone===zone))?'confirmed'
   :out.arrivals.length?'partial':'unobserved';
  if(policy.pool==='chromadrake'&&out.arrivals.length){
   const pool=new Set(source.binding.poolCardIds),incoming=new Set(out.arrivals.map(e=>e.entityId)),
    deathIds=new Set([deathReceipt.victimEntityId,...a.sources.filter(s=>s.binding&&POLICIES[s.cardId].pool==='chromadrake').map(s=>s.entityId)]),
    firstArrival=Math.min(...out.arrivals.map(e=>e.arrivalLine)),
    removedEntityIds=identity.bodies.filter(e=>deathIds.has(e.id)&&e.owner===owner&&!pool.has(e.cardId)
     &&a.generatedAcquisition.rows.some(old=>old.id===e.id&&old.cardId===e.cardId&&old.definitionBound
      &&(old.tags.ZONE==='PLAY'||old.tags.ZONE==='HAND'&&action.kind==='play'&&action.entityId===e.id))
     &&e.transitions.some(t=>!t.initial&&t.cardId===e.cardId&&t.from==='PLAY'&&t.to==='GRAVEYARD'
      &&t.channel==='PowerTaskList'&&t.line>a.line&&t.line<firstArrival&&t.causes?.some(sameRoot))).map(e=>e.id),
    handBefore=(before.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((x,y)=>x.id-y.id),
    acquired=triple.verifyGeneratedAcquisition({sourceEntityId:source.entityId,sourceCardId:source.cardId,owner,
     requested:out.arrivals.length,arrivals:out.arrivals.length,handBefore,handMax:a.handMax,
     heroCardId:a.generatedAcquisition.heroCardId},a,b,before,after,{creatorIds:[source.entityId],removedEntityIds,
      acceptCard:(row,raw)=>incoming.has(row.id)&&pool.has(row.cardId)&&raw.definitionBound});
   if(acquired.confirmed)out.generatedAcquisitionReceipt={...acquired,status:'confirmed',burned:null,
    totalQuantityConfirmed:false,sourceEntityId:source.entityId,sourceCardId:source.cardId,
    scope:'observed original Chromadrake HAND arrivals and same-source native merges; no total quantity, burn, projected stats or natural-game claim'};
  }
  if(policy.product===SKELETON&&action.entityId===source.entityId&&out.arrivals.some(e=>e.currentZone!=='PLAY')){
   const checkers=identity.frames.filter(f=>f.type==='POWER'&&f.cardId==='TB_BaconShop_CheckTriples'
    &&f.owner===owner&&f.completedAtSource?.channel==='PowerTaskList'&&f.parents.some(sameRoot)),
    selectedBoardArrivals=out.arrivals.map(e=>({entityId:e.entityId,cardId:e.cardId,arrivalLine:e.arrivalLine})),
    incoming=new Set(selectedBoardArrivals.map(e=>e.entityId)),
    handBefore=(before.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone}))
     .sort((x,y)=>x.id-y.id);
   const acquired=triple.verifyGeneratedAcquisition({sourceEntityId:source.entityId,sourceCardId:source.cardId,owner,
    handBefore,handMax:a.handMax,heroCardId:a.generatedAcquisition.heroCardId,
    requested:incoming.size,arrivals:incoming.size},a,b,before,after,{
     creatorIds:[source.entityId],removedEntityId:source.entityId,selectedBoardArrivals,tripleCheckerFrames:checkers,
     acceptCard:row=>incoming.has(row.id),
    });
   if(acquired.confirmed)out.generatedAcquisitionReceipt={...acquired,status:'confirmed',burned:null,
    totalQuantityConfirmed:false,sourceEntityId:source.entityId,sourceCardId:source.cardId};
  }
 }
 result.observedArrivalCount=result.arrivals.length;
 result.observedHandCount=result.arrivals.filter(e=>e.initialZone==='HAND').length;
 result.observedBoardCount=result.arrivals.filter(e=>e.initialZone==='PLAY').length;
 result.sourceEntityId=result.sourceArrivals.length===1?result.sourceArrivals[0].sourceEntityId:null;
 if(result.sourceArrivals.length===1&&result.sourceArrivals[0].generatedAcquisitionReceipt)
  result.generatedAcquisitionReceipt=result.sourceArrivals[0].generatedAcquisitionReceipt;
 result.status=result.sourceArrivals.length&&result.sourceArrivals.every(s=>s.status==='confirmed')?'confirmed'
  :result.arrivals.length?'partial':'unobserved';
 result.actualGainConfirmed=result.status==='confirmed';
 return result;
}
module.exports={applicable,capture,receipt,canObserve};
