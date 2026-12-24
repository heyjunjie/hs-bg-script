'use strict';
const _reqBgExtras = () => require('../bg-extras');
const _reqFirestoneHsReferenceData = () => require('@firestone-hs/reference-data');
const equal=require('node:util').isDeepStrictEqual,runtime=require('./spell-runtime-context'),
 policy=require('./recruit-death-growth'),current=require('../data/current-visible-state'),
 races=require('../data/current-effective-races'),identity=require('../life-resource-events'),
 portraits=new Set(Object.values(require('../data/static-race-scope').portraits)),
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId,
 scope='source-bound permanent Beast self growth and Eternal Portrait growth of previously observed BOARD/HAND Knights; generated bodies, Reborn, rewards and other death callbacks unconfirmed';
const knight=e=>['BG25_008','BG25_008_G'].includes(e.cardId);
const vines=new Set(['BG35_437','BG35_437_G']),hogs=new Set(['BG31_332','BG31_332_G']),
 deathQuality=new Set(['BG23_017','BG23_017_G']),qualityModel=require('./gem-quality-combat'),
 deityArrivals=new Set(['BG36_109','BG36_109_G']),deityState=require('./deity-state'),
 historySelf=new Set(['BG35_342','BG35_342_G']),historyModel=require('../data/history-self-scaling'),
 callbackIds=new Set([...vines,...hogs,...deathQuality,...deityArrivals,...historySelf]),activity=require('../data/current-activity'),
 fixed=require('../data/card-catalog.json').records;
function callbackSource(view,ctx,cardFor){
 const c=cardFor(view.cardId),f=fixed[view.cardId],plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
  count=hogs.has(view.cardId)?require('../data/current-script-slots').read(view,1).value:null,
  deityRule=deityArrivals.has(view.cardId)?require('./resource-growth').sourceRule(view,{getCard:cardFor},ctx.playerId,ctx.board,true):null,
  pair=historySelf.has(view.cardId)?historyModel.currentPair(view,cardFor):deityRule?[deityRule.attack,deityRule.health]:deathQuality.has(view.cardId)?qualityModel.parameters(view.cardId,
   Array.from({length:6},(_,i)=>require('../data/current-script-slots').read(view,i+1).value),view.tags.CARDTEXT):null,
  definitionBound=historySelf.has(view.cardId)?historyModel.definitionMatches(view.cardId,c):deityArrivals.has(view.cardId)?!!deityRule:deathQuality.has(view.cardId)?qualityModel.definition(view.cardId,cardFor)
   :c?.id===view.cardId&&c.dbfId===f?.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
    &&plain(c.text)===plain(f.printed.templateText),
  active=definitionBound&&current.visible(view,{types:['MINION'],zones:historySelf.has(view.cardId)?['PLAY','HAND']:['PLAY']})&&view.tags.CONTROLLER===ctx.playerId
   &&['SILENCED','DORMANT'].every(k=>activity.read(view,k).value===false);
 return {...row(view),definitionBound,active,count,...(deathQuality.has(view.cardId)?{pair,sourceType:'deathrattle-quality'}:{}),
  ...(deityArrivals.has(view.cardId)?{pair,binding:deityRule,sourceType:'deity-hand-arrival'}:{}),
  ...(historySelf.has(view.cardId)?{pair,sourceType:'deathrattle-history-self'}:{}),
  kind:historySelf.has(view.cardId)?'deathrattle-history-self':deityArrivals.has(view.cardId)?'deity-hand-arrival':vines.has(view.cardId)||deathQuality.has(view.cardId)?'gem-quality':'hand-arrival-growth'};
}
function layer(schema){return {schema,status:'unobserved',actualGainConfirmed:false,observedSources:0,expectedSources:0,sources:[],
 reason:'causal-owned-victim-death-unobserved'};}

function applicable(action){
 return action?.kind==='play'&&(!!action.playDeathExpected||!!action.butcheringExpected)
  ||action?.kind==='heroPower'&&action.cardId==='TB_BaconShop_HP_702t'&&!!action.heroChoiceExpected;
}
function row(raw){
 if(!raw)return null;
 const health=integer(raw.tags?.HEALTH)&&current.currentTag(raw,'HEALTH')?raw.tags.HEALTH:null,
  damage=integer(raw.tags?.DAMAGE)&&current.currentTag(raw,'DAMAGE')?raw.tags.DAMAGE:null;
 return {id:id(raw),cardId:raw.cardId,owner:raw.tags?.CONTROLLER,zone:raw.tags?.ZONE,
  cardType:raw.tags?.CARDTYPE,visible:current.visible(raw,{types:['MINION','BATTLEGROUND_TRINKET'],zones:['PLAY','HAND']}),
  attack:integer(raw.tags?.ATK)&&current.currentTag(raw,'ATK')?raw.tags.ATK:null,
  health,damage,currentHealth:integer(health)&&integer(damage)?health-damage:null};
}
function capture(state,action,cardFor){
 if(!applicable(action))return null;
 const ctx=runtime.fromState(state,cardFor),context=runtime.observedStamp(state),
  victimId=action.kind==='play'&&!action.butcheringExpected?action.entityId:action.target,
  victimRaw=state.entities.get(victimId),victimView=[...ctx?.board||[],...ctx?.hand||[]].find(e=>id(e)===victimId),
  carriers=[...state.entities.values()].filter(e=>policy.IDS.has(e.cardId)&&e.tags?.CONTROLLER===context?.playerId
   &&e.tags.ZONE==='PLAY').map(raw=>{
    const view=[...ctx?.board||[],...ctx?.trinkets||[]].find(e=>id(e)===id(raw));
    return {...row(raw),binding:ctx&&view?policy.binding(view,ctx,cardFor):null};
   }),cohort=[...ctx?.board||[],...(victimView?.tags?.ZONE==='HAND'?[victimView]:[])]
    .filter(e=>e.tags?.CONTROLLER===context?.playerId&&e.tags.CARDTYPE==='MINION')
    .map(view=>{const c=cardFor(view.cardId),f=fixed[view.cardId];return {...row(state.entities.get(id(view))),races:races.read(view,ctx,cardFor),
     printedDeathrattle:c?.id===view.cardId&&c.dbfId===f?.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
      ?c.mechanics?.includes('DEATHRATTLE')===true:null,
     silenced:activity.read(view,'SILENCED').value,dormant:activity.read(view,'DORMANT').value};}),
   rows=[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===context?.playerId&&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)
    ||id(e)===victimId||id(e)===action.entityId||policy.IDS.has(e.cardId)).map(e=>row(e)),
   actualKnightRecipients=rows.filter(e=>knight(e)&&e.owner===context?.playerId&&['PLAY','HAND'].includes(e.zone)),
   typeContext=ctx?structuredClone({playerId:ctx.playerId,botPlayerId:ctx.botPlayerId,typeModifiers:ctx.typeModifiers,
    trinkets:(ctx.trinkets||[]).filter(e=>portraits.has(e.cardId))}):null,
   frames=identity.captureIdentityFrames(state,rows),deity=deityState.observedDeity(state),
   deityPlayer=state.entities.get(deity.playerEntityId);
 for(const body of frames?.bodies||[]){
  const raw=state.entities.get(body.id),birth=body.birth;
  body.birthRaces=birth&&typeContext?historicalRaces(birth,raw,typeContext,cardFor):null;
 }
 return {context,line:state.parser?.lineNumber,identity:frames,typeContext,
  actor:row(state.entities.get(action.entityId)),victim:row(victimRaw),
  victimRaces:ctx&&victimView?races.read(victimView,ctx,cardFor):null,carriers,cohort,actualKnightRecipients,
  callbackSources:ctx?[...state.entities.values()].filter(e=>callbackIds.has(e.cardId)&&e.tags.CONTROLLER===context.playerId)
   .map(e=>callbackSource([...ctx.board,...ctx.hand].find(v=>id(v)===id(e))??e,ctx,cardFor)):[],
  handEntities:rows,
  deity,deityPlayer:deityPlayer?structuredClone(deityPlayer):null,
  actualGodBodies:rows.filter(e=>['BGFYM_000','BGFYM_011'].includes(e.cardId)&&e.owner===context?.playerId),
  gemQuality:require('./gem-quality-battlecry').captureQuality(state,cardFor),
  gemGlobals:_reqBgExtras().currentPlayerGlobals(state,{fields:Object.keys(_reqBgExtras().GEM_COUNTERS)}).globalInfo,
  deathrattleHistory:{playerEntityId:state.humanPlayer?.()?.entityId??null,
   value:_reqBgExtras().currentPlayerGlobals(state,{fields:['DeathrattlesTriggeredThisGame']}).globalInfo.DeathrattlesTriggeredThisGame??null}};
}
function historicalRaces(birth,raw,typeContext,cardFor){
 const s=birth.snapshot,t=birth.tags,
  entity={id:birth.entityId,cardId:birth.cardId,tags:t,tagSnapshot:s,tagSources:birth.tagSources};
 if(birth.schema!=='public-minion-birth/v1'||s?.complete!==true||s.kind!=='full'
  ||s.visibility!=='public'||s.channel!=='PowerTaskList'||s.cardId!==birth.cardId
  ||raw?.cardId!==birth.cardId||raw.originalCardId!=null
  ||raw.tagSnapshot?.kind==='reveal-or-change'&&raw.tagSnapshot.line>s.line
  ||['HAS_DARK_GIFT','DARK_GIFT_ENTITY'].some(k=>t?.[k]!=null&&t[k]!==0||raw.tags?.[k]!=null&&raw.tags[k]!==0)
  ||['CARDRACE','CARDRACE2'].some(k=>birth.tagSources?.[k]&&!equal(birth.tagSources[k],raw.tagSources?.[k])))return null;
 return races.read(entity,typeContext,cardFor);
}
function canObserve(proof){
 return !!proof?.callbackSources?.some(s=>s.active&&(hogs.has(s.cardId)||deathQuality.has(s.cardId)||deityArrivals.has(s.cardId)||historySelf.has(s.cardId)
  ||proof.cohort?.some(e=>e.printedDeathrattle&&e.silenced===false&&e.dormant===false)))
  ||!!proof?.carriers?.some(source=>source.binding&&proof.cohort?.some(e=>e.visible
  &&e.races?.races?.some(r=>r===(source.binding.triggerRace||'BEAST')||r==='ALL')));
}
function receipt(action,before,after){
 const a=before?.recruitDeathGrowthProof,b=after?.recruitDeathGrowthProof,
  result={status:'unobserved',actualGainConfirmed:false,sourceGrowth:[],observedSources:0,
   expectedSources:0,beastDeathCount:0,beastDeathEntityIds:[],bornBeastEntityIds:[],undeadDeathCount:0,
   undeadDeathEntityIds:[],recipientGrowth:[],scope,trainingLabel:false,
   gemQualityReceipt:layer('recruit-death-gem-quality/v1'),handArrivalGrowthReceipt:layer('recruit-death-hand-arrival-growth/v1'),
   deityArrivalReceipt:layer('recruit-death-deity-arrival/v1'),
   deathrattleHistoryGrowthReceipt:layer('recruit-death-history-self-growth/v1')},no=reason=>({...result,reason});
 if(!applicable(action))return {...result,status:'not-applicable'};
 if(!a||!b||!a.context||!equal(a.context,b.context))return no('same-recruit-context-unobserved');
 const owner=a.context.playerId,mark=a.identity?.watermark,next=b.identity?.watermark,
  butch=!!action.butcheringExpected,selfPlay=action.kind==='play'&&!butch,
  old=a.victim,now=b.victim,actor=a.actor,actorType=action.kind==='play'?'PLAY':'POWER',
  victimId=selfPlay?action.entityId:action.target,
  expected=butch?action.butcheringExpected:action.kind==='play'?action.playDeathExpected:action.heroChoiceExpected;
 if(!equal(expected.context,a.context)||actor?.id!==action.entityId||actor.cardId!==action.cardId
  ||actor.owner!==owner||old?.id!==victimId||now?.id!==victimId||old.cardId!==now.cardId
  ||old.owner!==owner||now.owner!==owner||old.cardType!=='MINION'||now.cardType!=='MINION'
  ||!old.visible||old.zone!==(selfPlay?'HAND':'PLAY')
  ||action.kind==='heroPower'&&(actor.zone!=='PLAY'||expected.target?.entityId!==victimId
   ||expected.target?.cardId!==old.cardId||expected.sourceEntityId!==action.entityId||expected.sourceCardId!==action.cardId)
  ||selfPlay&&(expected.entityId!==victimId||expected.cardId!==old.cardId)
  ||butch&&(actor.zone!=='HAND'||expected.sourceEntityId!==action.entityId||expected.sourceCardId!==action.cardId
   ||expected.targetEntityId!==victimId||expected.targetCardId!==old.cardId))
  return no('current-owned-actor-victim-unbound');
 if(!mark||!next||a.identity.lost||b.identity.lost||typeof mark.streamId!=='string'
  ||mark.streamId!==next.streamId||mark.epoch!==next.epoch||!integer(mark.frameSequence)
  ||!integer(next.frameSequence)||next.frameSequence<mark.frameSequence
  ||!integer(a.line)||!integer(b.line)||b.line<=a.line)return no('source-stream-or-watermark-unobserved');
 const actorMatch=f=>f.frameId>mark.frameSequence&&(butch?['PLAY','POWER'].includes(f.type):f.type===actorType)&&f.entityId===action.entityId
  &&f.cardId===action.cardId&&f.owner===owner&&f.channel==='PowerTaskList'&&f.line>a.line,
  moves=b.identity.bodies.find(e=>e.id===victimId)?.transitions.filter(t=>t.cardId===old.cardId
   &&t.channel==='PowerTaskList'&&!t.initial&&t.line>a.line&&t.line<=b.line)||[],
  play=selfPlay?moves.find(t=>t.from==='HAND'&&t.to==='PLAY'&&t.causes?.some(actorMatch)):null,
  playActor=play?.causes.find(actorMatch),
  death=moves.find(t=>t.from==='PLAY'&&t.to==='GRAVEYARD'&&t.causes?.some(f=>actorMatch(f)
   &&(!selfPlay||f.frameId===playActor?.frameId&&f.line===playActor.line&&t.line>play.line))),
  root=death?.causes.find(f=>actorMatch(f)&&(!selfPlay||f.frameId===playActor?.frameId)),
  sameRoot=f=>f.frameId===root?.frameId&&f.type===root.type&&f.entityId===root.entityId
   &&f.cardId===root.cardId&&f.owner===root.owner&&f.channel===root.channel&&f.line===root.line;
 if(!root||b.identity.open.some(f=>f.frameId===root.frameId))return no('causal-owned-victim-death-unobserved');
 if((action.kind==='heroPower'||butch)&&!b.identity.frames.some(f=>sameRoot(f)&&f.completed
   &&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line>=death.line
   &&f.completedAtSource.line<=b.line))return no('completed-rune-source-power-unobserved');
 if(butch&&!b.identity.bodies.find(e=>e.id===action.entityId)?.transitions.some(t=>!t.initial
  &&t.cardId===action.cardId&&t.from==='HAND'&&t.to!=='HAND'&&t.channel==='PowerTaskList'
  &&t.line>a.line&&t.line<=b.line&&t.causes?.some(sameRoot)))return no('butchering-source-hand-use-unobserved');
 Object.assign(result,{actorFrameId:root.frameId,victimEntityId:victimId,victimDeathLine:death.line});
 const deaths=b.identity.bodies.flatMap(body=>(body.transitions||[]).filter(t=>body.owner===owner
   &&t.channel==='PowerTaskList'&&!t.initial&&t.from==='PLAY'&&t.to==='GRAVEYARD'
   &&t.line>a.line&&t.line<=b.line&&t.causes?.some(sameRoot)).map(t=>({body,transition:t}))),
  beastDeaths=[],undeadDeaths=[],unknownDeaths=[],bornBeasts=[];
 Object.assign(result,callbackReceipts(a,b,deaths,sameRoot,root));
 for(const event of deaths){
  const {body,transition}=event,known=a.cohort?.find(e=>e.id===body.id&&e.cardId===body.cardId
   &&e.cardId===transition.cardId&&e.owner===owner&&e.visible),
   born=!known&&observedBirth(a,b,body,transition,sameRoot),tribe=known?.races?.races||(born?body.birthRaces?.races:null);
  if(!tribe){unknownDeaths.push(body.id);continue;}
  if(tribe.includes('BEAST')||tribe.includes('ALL')){
   beastDeaths.push(event);if(born)bornBeasts.push(body.id);
  }
  if(tribe.includes('UNDEAD')||tribe.includes('ALL'))undeadDeaths.push(event);
 }
 Object.assign(result,{beastDeathCount:beastDeaths.length,beastDeathEntityIds:beastDeaths.map(e=>e.body.id),
  bornBeastEntityIds:bornBeasts,undeadDeathCount:undeadDeaths.length,
  undeadDeathEntityIds:undeadDeaths.map(e=>e.body.id),unknownDeathEntityIds:unknownDeaths});
 const relevantDeaths=source=>((source.binding?.triggerRace||(source.cardId==='BG36_MagicItem_216'?'UNDEAD':'BEAST'))==='UNDEAD'?undeadDeaths:beastDeaths);
 if(!a.carriers.some(source=>relevantDeaths(source).length))return unknownDeaths.length?no('causal-death-effective-races-unobserved')
  :{...result,status:'not-triggered',reason:a.carriers.some(source=>source.cardId==='BG36_MagicItem_216')?'no-observed-policy-trigger-death':'no-observed-beast-death'};
 const sources=a.carriers.filter(e=>e.id!==victimId&&relevantDeaths(e).length);
 result.expectedSources=sources.length;
 for(const source of sources){
  const sourceDeaths=relevantDeaths(source),knights=source.binding?.recipientKind==='eternal-knights',
   out={sourceEntityId:source.id,sourceCardId:source.cardId,status:'unobserved',
   pair:source.binding?.pair??null,expectedGrowth:source.binding?.pair.map(n=>n*sourceDeaths.length)??null,
   ...(knights?{undeadDeathCount:sourceDeaths.length,recipientGrowth:[]}:{}),
   actualGrowth:null,frameId:null},
   end=b.carriers.find(e=>e.id===source.id&&e.cardId===source.cardId&&e.owner===source.owner),
   departed=b.identity.bodies.find(e=>e.id===source.id)?.transitions.some(t=>t.channel==='PowerTaskList'
    &&t.line>a.line&&t.line<=b.line&&t.from==='PLAY'&&t.to!=='PLAY');
  result.sourceGrowth.push(out);
  if(!source.binding||!end?.binding||!equal(source.binding,end.binding)||!source.visible||!end.visible
   ||source.zone!=='PLAY'||end.zone!=='PLAY'||departed
   ||!knights&&![source.attack,source.health,end.attack,end.health].every(integer))continue;
  const firstDeathLine=Math.min(...sourceDeaths.map(e=>e.transition.line)),frames=b.identity.frames.filter(f=>
   f.frameId>mark.frameSequence&&f.completed&&f.channel==='PowerTaskList'&&['TRIGGER','POWER'].includes(f.type)
   &&f.entityId===source.id&&f.cardId===source.cardId&&f.owner===owner
   &&f.line>firstDeathLine&&f.line>a.line&&f.completedAtSource?.channel==='PowerTaskList'
   &&f.completedAtSource.line>=f.line&&f.completedAtSource.line<=b.line
   &&f.parents?.some(sameRoot)&&!b.identity.open.some(o=>o.frameId===f.frameId));
  if(!frames.length)continue;
  if(knights){
   for(const old of a.actualKnightRecipients.filter(e=>e.id!==victimId)){
    const next=b.actualKnightRecipients.find(e=>e.id===old.id&&e.cardId===old.cardId&&e.owner===old.owner),
     changes=frames.flatMap(f=>f.statChanges||[]).filter(r=>r.entityId===old.id&&r.cardId===old.cardId&&r.owner===owner),
     departed=b.identity.bodies.find(e=>e.id===old.id)?.transitions.some(t=>!t.initial&&t.channel==='PowerTaskList'
      &&t.line>a.line&&t.line<=b.line&&t.from===old.zone&&t.to!==old.zone),
     confirmed=next&&old.visible&&next.visible&&next.zone===old.zone&&!departed
      &&[old.attack,old.health,old.damage,old.currentHealth,next.attack,next.health,next.damage,next.currentHealth].every(integer)
      &&next.damage===old.damage&&next.currentHealth-old.currentHealth===next.health-old.health
      &&axesMatch(frames,old,next,out.expectedGrowth,{sourceOnly:true}),
     growth={sourceEntityId:source.id,sourceCardId:source.cardId,entityId:old.id,cardId:old.cardId,zone:old.zone,
      status:confirmed?'confirmed':'unobserved',expectedGrowth:out.expectedGrowth,
      actualGrowth:confirmed?out.expectedGrowth.slice():null,
      before:{attack:old.attack,health:old.health,damage:old.damage,currentHealth:old.currentHealth},
      after:next?{attack:next.attack,health:next.health,damage:next.damage,currentHealth:next.currentHealth}:null,
      sourceBefore:Object.fromEntries([['ATK','attack'],['HEALTH','health']].map(([tag,key])=>[key,changes.filter(r=>r.tag===tag).sort((a,b)=>a.line-b.line)[0]?.prev??null])),
      sourceAfter:Object.fromEntries([['ATK','attack'],['HEALTH','health']].map(([tag,key])=>[key,changes.filter(r=>r.tag===tag).sort((a,b)=>a.line-b.line).at(-1)?.value??null])),
      frameIds:frames.map(f=>f.frameId)};
    out.recipientGrowth.push(growth);result.recipientGrowth.push(growth);
   }
   if(!out.recipientGrowth.length||out.recipientGrowth.some(e=>e.status!=='confirmed'))continue;
   Object.assign(out,{status:'confirmed',frameId:frames[0].frameId,frameIds:frames.map(f=>f.frameId)});
   result.observedSources++;continue;
  }
  if(!axesMatch(frames,source,end,out.expectedGrowth))continue;
  Object.assign(out,{status:'confirmed',actualGrowth:[end.attack-source.attack,end.health-source.health],
   frameId:frames[0].frameId,frameIds:frames.map(f=>f.frameId)});
  result.observedSources++;
 }
 result.status=result.observedSources===result.expectedSources&&result.expectedSources>0&&!unknownDeaths.length?'confirmed'
  :result.observedSources?'partial':'unobserved';
 result.actualGainConfirmed=result.status==='confirmed';
 return result;
}
function callbackFrames(a,b,source,sameRoot){
 return b.identity.frames.filter(f=>f.frameId>a.identity.watermark.frameSequence&&f.completed
  &&['TRIGGER','POWER'].includes(f.type)&&f.entityId===source.id&&f.cardId===source.cardId&&f.owner===source.owner
  &&f.channel==='PowerTaskList'&&f.line>a.line&&f.completedAtSource?.channel==='PowerTaskList'
  &&f.completedAtSource.line>=f.line&&f.completedAtSource.line<=b.line&&f.parents?.some(sameRoot)
  &&!b.identity.open.some(o=>o.frameId===f.frameId));
}
function finishLayer(receipt){
 receipt.observedSources=receipt.sources.filter(s=>s.actualGainConfirmed).length;
 receipt.status=receipt.observedSources===receipt.expectedSources&&receipt.expectedSources>0?'confirmed'
  :receipt.observedSources?'partial':receipt.sources.length&&receipt.sources.every(s=>s.status==='not-triggered')?'not-triggered'
   :receipt.expectedSources?'unobserved':'not-applicable';
 receipt.actualGainConfirmed=receipt.status==='confirmed';
 receipt.reason=receipt.actualGainConfirmed?null:receipt.sources.find(s=>!s.actualGainConfirmed)?.reason??'no-current-callback-source';
 return receipt;
}
function callbackReceipts(a,b,deaths,sameRoot,root){
 const gemQualityReceipt=layer('recruit-death-gem-quality/v1'),handArrivalGrowthReceipt=layer('recruit-death-hand-arrival-growth/v1'),
  deityArrivalReceipt=layer('recruit-death-deity-arrival/v1'),
  owner=a.context.playerId,drDeaths=deaths.filter(e=>a.cohort.some(c=>c.id===e.body.id&&c.cardId===e.body.cardId
   &&c.owner===owner&&c.visible&&c.printedDeathrattle===true&&c.silenced===false&&c.dormant===false)),
  handArrivals=b.identity.bodies.flatMap(body=>{
   const card=b.handEntities.find(e=>e.id===body.id&&e.cardId===body.cardId&&e.owner===owner);
   return card&&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(card.cardType)&&body.cardId
    ?(body.transitions||[]).filter(t=>t.cardId===body.cardId&&t.to==='HAND'&&t.from!=='HAND'
     &&t.channel==='PowerTaskList'&&t.line>a.line&&t.line<=b.line&&t.causes?.some(sameRoot))
     .map(t=>({entityId:body.id,cardId:body.cardId,line:t.line,from:t.from,initial:t.initial===true})):[];
  }),
  sameSource=s=>b.callbackSources.find(e=>e.id===s.id&&e.cardId===s.cardId&&e.owner===s.owner
   &&(deityArrivals.has(s.cardId)||e.definitionBound)),
  bonus=(proof,axis)=>{const quality=proof.gemQuality?.quality?.[axis],key=axis==='attack'?'BloodGemAttackBonus':'BloodGemHealthBonus';
   return integer(quality)?quality-1:integer(proof.gemGlobals?.[key])?proof.gemGlobals[key]:null;};
 gemQualityReceipt.actorFrameId=handArrivalGrowthReceipt.actorFrameId=root.frameId;
 deityArrivalReceipt.actorFrameId=root.frameId;deityArrivalReceipt.arrivals=handArrivals;
 deityArrivalReceipt.before=a.deity;deityArrivalReceipt.after=b.deity;
 gemQualityReceipt.knownDeathrattleDeaths=drDeaths.map(e=>({entityId:e.body.id,cardId:e.body.cardId,line:e.transition.line}));
 gemQualityReceipt.before=a.gemQuality?.quality??null;gemQualityReceipt.after=b.gemQuality?.quality??null;
 handArrivalGrowthReceipt.arrivals=handArrivals;
 for(const source of a.callbackSources.filter(s=>s.zone==='PLAY'&&!historySelf.has(s.cardId))){
  const selfQuality=deathQuality.has(source.cardId),receipt=deityArrivals.has(source.cardId)?deityArrivalReceipt:
   vines.has(source.cardId)||selfQuality?gemQualityReceipt:handArrivalGrowthReceipt,
   out={sourceEntityId:source.id,sourceCardId:source.cardId,status:'unobserved',actualGainConfirmed:false,
    ...(selfQuality?{sourceType:'deathrattle-quality',pair:source.pair}:{}),
    reason:'current-active-source-unobserved'},end=sameSource(source),frames=callbackFrames(a,b,source,sameRoot);
  receipt.expectedSources++;receipt.sources.push(out);
  if(!source.active||!end)continue;
  if(deityArrivals.has(source.cardId)){
   Object.assign(out,deityArrivalGrowth(a,b,source,frames,handArrivals));continue;
  }
  if(vines.has(source.cardId)||selfQuality){
   const ownDeath=selfQuality?deaths.find(e=>e.body.id===source.id&&e.body.cardId===source.cardId&&e.body.owner===owner):null;
   if(selfQuality&&(!ownDeath||end.zone!=='GRAVEYARD')){out.reason='actual-original-quality-source-death-unobserved';continue;}
   if(selfQuality&&!source.pair){out.reason='current-deathrattle-quality-pair-unobserved';continue;}
   if(!selfQuality&&!drDeaths.length){out.reason='observed-friendly-printed-deathrattle-death-unobserved';continue;}
   const relevant=frames.filter(f=>f.line>(selfQuality?ownDeath.transition.line:Math.min(...drDeaths.map(e=>e.transition.line)))
    &&(!selfQuality||f.triggerKeyword==='DEATHRATTLE'));
   if(!relevant.length){out.reason=selfQuality?'closed-own-quality-deathrattle-frame-unobserved':'closed-vinespeaker-source-frame-unobserved';continue;}
   out.axes={};out.frameIds=relevant.map(f=>f.frameId);out.expectedAttackDelta=selfQuality?null:(source.cardId.endsWith('_G')?4:2)*drDeaths.length;
   if(selfQuality)Object.assign(out,{deathLine:ownDeath.transition.line,repeatCount:null,observedTriggerFrames:relevant.length,
    repeatBasis:'closed own deathrattle source frames; native repeat quantity independently unobserved'});
   for(const axis of ['attack','health']){
    const old=bonus(a,axis),next=bonus(b,axis),key=axis==='attack'?'BACON_BLOODGEMBUFFATKVALUE':'BACON_BLOODGEMBUFFHEALTHVALUE',
     numeric=String(_reqFirestoneHsReferenceData().GameTag[key]),
     rows=relevant.flatMap(frame=>(frame.globalChanges||[]).filter(r=>r.owner===owner
      &&r.entityId===b.gemQuality?.player?.id&&(r.axis===axis||[key,numeric].includes(String(r.tag))))
      .map(row=>({row,frame}))).sort((x,y)=>x.row.line-y.row.line);
    let value=rows[0]?.row.prev,total=0,lastLine=0,lastFrame=null,valid=rows.length>0;
    const start=value;
    for(const {row:r,frame}of rows){
     if(lastFrame!==null&&lastFrame!==frame.frameId&&r.prev>=value)value=r.prev;
     if(r.channel!=='PowerTaskList'||!integer(r.prev)||!integer(r.value)||r.prev!==value
      ||!integer(r.line)||r.line<lastLine||r.line<frame.line||r.line>frame.completedAtSource.line){valid=false;break;}
     total+=r.value-r.prev;value=r.value;lastLine=r.line;lastFrame=frame.frameId;
    }
    const expected=!selfQuality&&axis==='attack'?out.expectedAttackDelta:null,
     crossed=old!==null&&next!==null&&(rows.length?valid&&start>=old&&value<=next:next===old),
     confirmed=crossed&&(expected===null||total===expected);
    out.axes[axis]={status:confirmed?'confirmed':'unobserved',before:old===null?null:old+1,after:next===null?null:next+1,
     observedTotalDelta:old!==null&&next!==null?next-old:null,
     observedDelta:valid?total:rows.length?null:crossed?0:null,expectedDelta:expected,
     counterBefore:rows[0]?.row.prev??null,counterAfter:valid?value:null,
     independentAmountKnown:!selfQuality&&axis==='attack',reason:confirmed?null:rows.length?'actual-source-global-chain-or-quality-unobserved':'actual-source-global-change-unobserved'};
   }
   out.actualGainConfirmed=['attack','health'].every(axis=>out.axes[axis].status==='confirmed');
   out.status=out.actualGainConfirmed?'confirmed':['attack','health'].some(axis=>out.axes[axis].status==='confirmed')?'partial':'unobserved';
   out.reason=out.actualGainConfirmed?null:'gem-quality-axes-not-fully-observed';continue;
  }
  if(!handArrivals.length){out.status='not-triggered';out.reason='no-observed-owned-hand-arrival';continue;}
  out.before=source.count;out.after=end.count;out.arrivalCount=handArrivals.length;
  if(![source.count,end.count].every(n=>integer(n)&&n>=1&&n<=3)){out.reason='current-hand-arrival-countdown-unobserved';continue;}
  if(!frames.length){out.reason='closed-salty-hog-source-frame-unobserved';continue;}
  const tag=String(_reqFirestoneHsReferenceData().GameTag.TAG_SCRIPT_DATA_NUM_1),
   rows=frames.flatMap(frame=>(frame.counterChanges||[]).filter(r=>r.entityId===source.id&&r.cardId===source.cardId
    &&r.owner===owner&&['TAG_SCRIPT_DATA_NUM_1',tag].includes(String(r.tag))).map(row=>({row,frame})))
    .sort((x,y)=>x.row.line-y.row.line);
  let value=source.count,arrivals=0,triggers=0,line=0,valid=rows.length>0;
  for(const {row:r,frame}of rows){
   if(r.channel!=='PowerTaskList'||!integer(r.prev)||!integer(r.value)||r.prev!==value
    ||!integer(r.line)||r.line<line||r.line<frame.line||r.line>frame.completedAtSource.line){valid=false;break;}
   if(r.value===value){line=r.line;continue;}
   if(value>1&&r.value===value-1)arrivals++;
   else if(value===1&&r.value===0)arrivals++;
   else if(value===1&&r.value===3){arrivals++;triggers++;}
   else if(value===0&&r.value===3)triggers++;
   else {valid=false;break;}
   value=r.value;line=r.line;
  }
  if(!valid||value!==end.count||arrivals!==handArrivals.length
   ||handArrivals.some(t=>!frames.some(f=>f.line>=t.line))){out.reason='actual-hand-arrival-countdown-chain-unobserved';continue;}
  const amount=(source.cardId.endsWith('_G')?2:1)*triggers,pair=[amount,amount];
  out.triggerCount=triggers;out.frameIds=frames.map(f=>f.frameId);out.recipientGrowth=[];
  if(triggers)for(const old of a.cohort.filter(e=>e.id!==source.id&&e.zone==='PLAY')){
   const next=b.cohort.find(e=>e.id===old.id&&e.cardId===old.cardId&&e.owner===owner&&e.zone==='PLAY');
   if(!next)continue;
   const departed=b.identity.bodies.find(e=>e.id===old.id)?.transitions.some(t=>!t.initial&&t.from==='PLAY'&&t.to!=='PLAY'
    &&t.line>a.line&&t.line<=b.line),
    confirmed=old.visible&&next.visible&&!departed&&[old.damage,next.damage,old.currentHealth,next.currentHealth].every(integer)
     &&old.damage===next.damage&&next.currentHealth-old.currentHealth===next.health-old.health
     &&axesMatch(frames,old,next,pair,{sourceOnly:true});
   out.recipientGrowth.push({entityId:old.id,cardId:old.cardId,status:confirmed?'confirmed':'unobserved',
    actualGrowth:confirmed?pair.slice():null,before:{attack:old.attack,health:old.health,damage:old.damage},
    after:{attack:next.attack,health:next.health,damage:next.damage}});
  }
  out.actualGainConfirmed=out.recipientGrowth.every(e=>e.status==='confirmed');
  out.status=out.actualGainConfirmed?'confirmed':'unobserved';out.reason=out.actualGainConfirmed?null:'source-owned-hog-recipient-growth-unobserved';
 }
 return {gemQualityReceipt:finishLayer(gemQualityReceipt),handArrivalGrowthReceipt:finishLayer(handArrivalGrowthReceipt),
  deityArrivalReceipt:finishLayer(deityArrivalReceipt),deathrattleHistoryGrowthReceipt:historyGrowthReceipt(a,b,deaths,sameRoot,root)};
}
function historyGrowthReceipt(a,b,deaths,sameRoot,root){
 const receipt=layer('recruit-death-history-self-growth/v1'),owner=a.context.playerId,
  old=a.deathrattleHistory,next=b.deathrattleHistory,
  frames=b.identity.frames.filter(f=>f.frameId>a.identity.watermark.frameSequence&&f.completed
   &&['TRIGGER','POWER'].includes(f.type)&&f.triggerKeyword==='DEATHRATTLE'&&f.owner===owner
   &&f.channel==='PowerTaskList'&&f.line>a.line&&f.completedAtSource?.channel==='PowerTaskList'
   &&f.completedAtSource.line>=f.line&&f.completedAtSource.line<=b.line&&f.parents?.some(sameRoot)
   &&!b.identity.open.some(o=>o.frameId===f.frameId)&&deaths.some(e=>e.body.id===f.entityId&&e.body.cardId===f.cardId
    &&e.body.owner===owner&&e.transition.line<f.line)),
  rows=frames.flatMap(frame=>(frame.globalChanges||[]).filter(r=>r.key==='DeathrattlesTriggeredThisGame'
   &&r.owner===owner&&r.entityId===old?.playerEntityId).map(row=>({row,frame}))).sort((x,y)=>x.row.line-y.row.line);
 let value=old?.value,line=a.line,valid=integer(value)&&old?.playerEntityId===next?.playerEntityId&&rows.length>0;
 for(const {row:r,frame}of rows){
  if(r.channel!=='PowerTaskList'||!integer(r.prev)||r.prev!==value||r.value!==value+1
   ||!integer(r.line)||r.line<line||r.line<frame.line||r.line>frame.completedAtSource.line){valid=false;break;}
  value=r.value;line=r.line;
 }
 const historyConfirmed=valid&&integer(next?.value)&&value===next.value;
 Object.assign(receipt,{actorFrameId:root.frameId,history:{status:historyConfirmed?'confirmed':'unobserved',
  before:old?.value??null,after:next?.value??null,triggerCount:historyConfirmed?rows.length:null,
  frameIds:frames.map(f=>f.frameId),changes:rows.map(({row,frame})=>({...row,frameId:frame.frameId}))}});
 for(const source of a.callbackSources.filter(s=>historySelf.has(s.cardId)&&s.active&&['PLAY','HAND'].includes(s.zone))){
  const end=b.callbackSources.find(e=>e.id===source.id&&e.cardId===source.cardId&&e.owner===owner),
   sourceFrames=callbackFrames(a,b,source,sameRoot).filter(f=>rows.some(({row})=>row.line<f.line)),
   expected=historyConfirmed&&source.pair?.every(integer)?source.pair.map(n=>n*rows.length):null,
   departed=b.identity.bodies.find(e=>e.id===source.id)?.transitions.some(t=>!t.initial&&t.channel==='PowerTaskList'
    &&t.line>a.line&&t.line<=b.line&&t.from===source.zone&&t.to!==source.zone),
   confirmed=!!(expected&&end?.active&&end.zone===source.zone&&equal(source.pair,end.pair)&&!departed
    &&source.visible&&end.visible&&sourceFrames.length
    &&[source.damage,end.damage,source.currentHealth,end.currentHealth].every(integer)
    &&source.damage===end.damage&&end.currentHealth-source.currentHealth===end.health-source.health
    &&axesMatch(sourceFrames,source,end,expected,{sourceOnly:true})),
   out={sourceEntityId:source.id,sourceCardId:source.cardId,zone:source.zone,sourceType:'deathrattle-history-self',
    pair:source.pair,triggerCount:historyConfirmed?rows.length:null,status:confirmed?'confirmed':'unobserved',
    actualGainConfirmed:confirmed,expectedGrowth:expected,actualGrowth:confirmed?expected.slice():null,
    before:{attack:source.attack,health:source.health,damage:source.damage,currentHealth:source.currentHealth},
    after:end?{attack:end.attack,health:end.health,damage:end.damage,currentHealth:end.currentHealth}:null,
    frameIds:sourceFrames.map(f=>f.frameId),reason:confirmed?null:!historyConfirmed?'actual-deathrattle-history-source-chain-unobserved'
     :!source.pair?'current-deathrattle-history-pair-unobserved':'source-owned-history-growth-stats-or-damage-unobserved'};
  receipt.expectedSources++;receipt.sources.push(out);
 }
 return finishLayer(receipt);
}
function deityArrivalGrowth(a,b,source,frames,arrivals){
 const out={sourceType:'deity-hand-arrival',pair:source.pair,arrivalCount:arrivals.length,
  status:'unobserved',actualGainConfirmed:false,reason:'actual-deity-player-resource-unobserved'},
  owner=a.context.playerId,p=a.deity,q=b.deity,oldPlayer=a.deityPlayer,nextPlayer=b.deityPlayer;
 if(!arrivals.length)return {...out,status:'not-triggered',reason:'no-observed-owned-hand-arrival'};
 if(!source.pair?.every(integer))return {...out,reason:'current-deity-arrival-source-pair-unobserved'};
 if(!deityState.deityReady(p)||!deityState.deityReady(q)||p.playerId!==owner||q.playerId!==owner
  ||p.playerEntityId!==q.playerEntityId||p.cardId!==q.cardId||p.dbfId!==q.dbfId
  ||[oldPlayer,nextPlayer].some(e=>e?.id!==p.playerEntityId||e.tags?.CARDTYPE!=='PLAYER'
   ||e.tags.CONTROLLER!==owner||e.tags.PLAYER_ID!==owner))return out;
 if(!frames.length||arrivals.some(t=>!frames.some(f=>f.line>=t.line)))
  return {...out,reason:'closed-source-owned-deity-arrival-frame-unobserved'};
 out.frameIds=frames.map(f=>f.frameId);out.axes={};
 const expected=source.pair.map(n=>n*arrivals.length);
 for(const [i,axis]of ['attack','health'].entries()){
  const key=axis==='attack'?'BACON_OLD_GOD_ATTACK':'BACON_OLD_GOD_HEALTH',
   numeric=String(_reqFirestoneHsReferenceData().GameTag[key]),
   rawBefore=_reqBgExtras().currentCounter(oldPlayer,key),rawAfter=_reqBgExtras().currentCounter(nextPlayer,key),
   rows=frames.flatMap(frame=>(frame.deityChanges||[]).filter(r=>r.owner===owner&&r.entityId===p.playerEntityId
    &&(r.axis===axis||[key,numeric].includes(String(r.tag)))).map(row=>({row,frame})))
    .sort((x,y)=>x.row.line-y.row.line);
  let value=rows[0]?.row.prev,total=0,line=0,lastFrame=null,valid=rows.length>0;
  const start=value;
  for(const {row:r,frame}of rows){
   if(lastFrame!==null&&lastFrame!==frame.frameId&&r.prev>=value)value=r.prev;
   if(r.channel!=='PowerTaskList'||!integer(r.prev)||!integer(r.value)||r.prev!==value
    ||!integer(r.line)||r.line<line||r.line<frame.line||r.line>frame.completedAtSource.line){valid=false;break;}
   total+=r.value-r.prev;value=r.value;line=r.line;lastFrame=frame.frameId;
  }
  const actual=integer(rawBefore)&&integer(rawAfter)&&rawBefore===p[axis]&&rawAfter===q[axis],
   crossed=actual&&(rows.length?valid&&start>=rawBefore&&value<=rawAfter:rawBefore===rawAfter),
   confirmed=crossed&&total===expected[i];
  out.axes[axis]={status:confirmed?'confirmed':'unobserved',before:actual?rawBefore:null,after:actual?rawAfter:null,
   expectedDelta:expected[i],observedDelta:valid?total:rows.length?null:crossed?0:null,
   observedTotalDelta:actual?rawAfter-rawBefore:null,reason:confirmed?null:'actual-source-deity-counter-chain-unobserved'};
 }
 out.actualGainConfirmed=['attack','health'].every(axis=>out.axes[axis].status==='confirmed');
 out.status=out.actualGainConfirmed?'confirmed':['attack','health'].some(axis=>out.axes[axis].status==='confirmed')?'partial':'unobserved';
 out.reason=out.actualGainConfirmed?null:'actual-deity-resource-axes-not-fully-observed';
 const bodies=a.actualGodBodies.filter(e=>e.zone==='PLAY'&&e.cardId===p.cardId&&e.owner===owner);
 out.bodyReceipt={status:bodies.length?'unobserved':'not-applicable',actualGainConfirmed:false,observedBodies:0,bodies:[]};
 if(bodies.length!==1){if(bodies.length)out.bodyReceipt.reason='unique-actual-deity-body-unobserved';return out;}
 const old=bodies[0],next=b.actualGodBodies.find(e=>e.id===old.id&&e.cardId===old.cardId&&e.owner===owner&&e.zone==='PLAY'),
  departed=b.identity.bodies.find(e=>e.id===old.id)?.transitions.some(t=>!t.initial&&t.from==='PLAY'&&t.to!=='PLAY'
   &&t.line>a.line&&t.line<=b.line),
  confirmed=next&&old.visible&&next.visible&&!departed&&[old.damage,next.damage,old.currentHealth,next.currentHealth].every(integer)
   &&old.damage===next.damage&&next.currentHealth-old.currentHealth===next.health-old.health
   &&axesMatch(frames,old,next,expected);
 out.bodyReceipt.bodies.push({entityId:old.id,cardId:old.cardId,status:confirmed?'confirmed':'unobserved',
  before:{attack:old.attack,health:old.health,damage:old.damage,currentHealth:old.currentHealth},
  after:next?{attack:next.attack,health:next.health,damage:next.damage,currentHealth:next.currentHealth}:null,
  expectedGrowth:expected,actualGrowth:confirmed?expected.slice():null});
 out.bodyReceipt.status=confirmed?'confirmed':'unobserved';out.bodyReceipt.actualGainConfirmed=!!confirmed;
 out.bodyReceipt.observedBodies=confirmed?1:0;out.bodyReceipt.reason=confirmed?null:'actual-source-deity-body-stats-or-damage-unobserved';
 return out;
}
function observedBirth(before,after,body,death,sameRoot){
 const birth=body.birth,s=birth?.snapshot,t=birth?.tags,done=birth?.completedAt,
  sources=birth?.tagSources,owner=before.context.playerId;
 if(before.identity.entityIds.includes(body.id)||!before.typeContext||!equal(before.typeContext,after.typeContext)
  ||birth?.schema!=='public-minion-birth/v1'||birth.entityId!==body.id||birth.cardId!==body.cardId
  ||birth.cardId!==death.cardId||t?.CARDTYPE!=='MINION'||t.CONTROLLER!==owner||t.ZONE!=='PLAY'
  ||s?.cardId!==birth.cardId||s.kind!=='full'||s.complete!==true||s.visibility!=='public'
  ||s.channel!=='PowerTaskList'||!integer(s.line)||s.line<=before.line||s.line>=death.line
  ||done?.channel!=='PowerTaskList'||!integer(done.line)||done.line<s.line||done.line>death.line
  ||!birth.causes?.some(sameRoot)||!body.birthRaces)return false;
 for(const key of ['CARDTYPE','CONTROLLER','ZONE',...Object.keys(t).filter(k=>!['CARDTYPE','CONTROLLER','ZONE'].includes(k))]){
  const p=sources?.[key];
  if(p?.cardId!==birth.cardId||p.channel!=='PowerTaskList'||!integer(p.line)
   ||p.line<s.line||p.line>done.line||p.line>=death.line)return false;
 }
 return body.transitions.some(t=>t.cardId===birth.cardId&&t.to==='PLAY'&&t.channel==='PowerTaskList'
  &&t.line>=s.line&&t.line>before.line&&t.line<death.line&&t.causes?.some(sameRoot))
  &&!body.transitions.some(t=>t.line>=s.line&&t.line<=death.line&&t.cardId!==birth.cardId);
}
function axesMatch(frames,before,after,pair,{sourceOnly=false}={}){
 return [['ATK','attack'],['HEALTH','health']].every(([tag,key],i)=>{
  if(!sourceOnly&&after[key]-before[key]!==pair[i])return false;
  const rows=frames.flatMap(frame=>(frame.statChanges||[]).filter(r=>r.entityId===before.id&&r.cardId===before.cardId
   &&r.owner===before.owner&&r.tag===tag).map(r=>({row:r,frame}))).sort((a,b)=>a.row.line-b.row.line);
  if(sourceOnly&&!rows.length)return pair[i]===0&&integer(before[key])&&after[key]===before[key];
  let value=sourceOnly?rows[0]?.row.prev:before[key],line=0,total=0,lastFrame=null;
  if(sourceOnly&&(!integer(value)||value<before[key]))return false;
  for(const {row:r,frame} of rows){
   if(sourceOnly&&lastFrame!==frame.frameId&&lastFrame!==null){if(r.prev<value)return false;value=r.prev;}
   if(r.channel!=='PowerTaskList'||!integer(r.prev)||!integer(r.value)||r.prev!==value
    ||!integer(r.line)||r.line<line||r.line<frame.line||r.line>frame.completedAtSource.line)return false;
   total+=r.value-r.prev;value=r.value;line=r.line;lastFrame=frame.frameId;
  }
  if(sourceOnly)return value<=after[key]&&total===pair[i]&&(pair[i]===0||rows.length>0);
  return value===after[key]&&(pair[i]===0||rows.length>0);
 });
}
module.exports={applicable,capture,receipt,canObserve};
