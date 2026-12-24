'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const { CARD, DBF, boundHandLayer, knownHealth, ready } = require('../data/undead-aura-state');
const { TEXT, BATTLECRIES, battlecryDefinition, definition, currentAuraHealth, observe } = require('../data/undead-bonus-observe');
const CHILD='BG25_011e2',CHILD_DBF=100132;
const integer=n=>Number.isSafeInteger(n)&&n>=0,positive=n=>integer(n)&&n>0;
const plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
function verify(expected,before,after,owner){
 const a=expected?.before,b=expected?.after,keys=['schema','cardId','dbfId','playerId','playerEntityId','auraEntityId','gameId','turn','phase'];
 return [a,b,before,after].every(ready)&&a.playerId===owner&&b.attack>=a.attack
  &&keys.every(k=>a[k]===b[k]&&a[k]===before[k]&&a[k]===after[k])
  &&before.attack===a.attack&&after.attack===b.attack
  &&before.health===a.health&&after.health===b.health
  &&(knownHealth(a)&&knownHealth(b)?b.health>=a.health:a.health===b.health);
}
// This is the owner's current aura amount, not proof that an input body
// already includes it. Callers own SHOP/owned/native layer accounting.
// A card id predicts a new printed form through the same type rules without
// inventing a live entity or an observed tag packet.
function layerFor(entity,ctx,cardFor){
 if(typeof entity==='string')entity={cardId:entity};
 const type=require('../data/current-effective-races').read(entity,ctx,cardFor);
 if(!type)return {status:'unknown',attack:null,health:null,reason:'UNDEAD_LAYER_EFFECTIVE_TYPE_UNKNOWN'};
 const facts={races:type.races,modifier:type.modifier};
 if(!type.races.some(r=>r==='UNDEAD'||r==='ALL'))return {status:'known',attack:0,health:0,...facts};
 const aura=ctx.undeadPlayerBonus;
 if(!ready(aura)||['gameId','turn','phase','playerId'].some(k=>aura[k]!==ctx[k]))
  return {status:'unknown',attack:null,health:null,...facts,reason:'UNDEAD_PLAYER_BONUS_UNOBSERVED'};
 return {status:'known',attack:aura.attack,health:aura.health,...facts,aura,
  ...(aura.health===null?{reason:'UNDEAD_PLAYER_HEALTH_BONUS_UNOBSERVED'}:{})};
}
function observedShopLayer(entity,ctx,layer,cardFor){
 if(entity?.tags?.ZONE!=='PLAY'||entity.tags.CONTROLLER!==ctx.botPlayerId)return null;
 return observedAttachedLayer(entity,ctx,layer,cardFor);
}
function observedDiscoverLayer(entity,ctx,layer,cardFor){
 if(entity?.tags?.ZONE!=='SETASIDE'||entity.tags.CONTROLLER!==ctx.playerId
  ||!ctx.discoveryHandScope?.offers.some(offer=>offer.id===entity.id&&offer.cardId===entity.cardId))return null;
 return observedAttachedLayer(entity,ctx,layer,cardFor);
}
function observedAttachedLayer(entity,ctx,layer,cardFor){
 if(!ready(layer?.aura))return null;
 const card=cardFor(CHILD),current=_reqDataCurrentVisibleState(),
  marks=(entity.enchantments||[]).filter(row=>row.cardId===CHILD&&row.sourceTags?.CREATOR===layer.aura.auraEntityId);
 if(marks.length!==1||card?.id!==CHILD||card.dbfId!==CHILD_DBF||card.type!=='Enchantment'
  ||card.set!=='Battlegrounds'||plain(card.text)!=='+{0}/+{1}。')return null;
 const row=marks[0],tags=row.sourceTags,source={id:row.entityId,cardId:row.cardId,tags,
  tagSnapshot:row.tagSnapshot,tagSources:row.tagSources},slots=require('../data/current-script-slots');
 if(!current.visible(source,{types:['ENCHANTMENT'],zones:['PLAY']})
  ||tags.CONTROLLER!==ctx.playerId||tags.CREATOR_DBID!==DBF||tags.ATTACHED!==entity.id)return null;
 const attack=slots.read(source,1).value,health=slots.read(source,2).value;
 return integer(attack)&&attack<=layer.attack
  &&(health===null||knownHealth(layer)&&integer(health)&&health<=layer.health)?{attack,health}:null;
}
// These ownership bonuses are additive. Compare the already observed body
// without assigning a value to the missing owner layer.
function purchasedBodyFloor(before,after,action,layers){
 const {entityId,cardId}=action;
 if(action.kind!=='buy'||layers.length!==1||layers[0].entityId!==entityId
  ||!['UNDEAD_PLAYER_BONUS_UNOBSERVED','UNDEAD_PLAYER_HEALTH_BONUS_UNOBSERVED'].includes(layers[0].reason)
  ||after.hand.length!==before.hand.length+1||after.board.length!==before.board.length)return null;
 const stock=before.shop.find(e=>e.id===entityId&&e.cardId===cardId),
  body=after.hand.find(e=>e.id===entityId&&(e.cardId===cardId
   ||e.gildedByPurchaseAura?.schema==='gilded-purchase/v1'
    &&e.gildedByPurchaseAura.normalCardId===cardId
    &&e.cardId===e.gildedByPurchaseAura.goldenCardId));
 if(!stock||!body||stock.generated||stock.projectionOnly||!positive(before.botPlayerId)
  ||stock.tags.CONTROLLER!==before.botPlayerId
  ||stock.tags.ZONE!=='PLAY'||stock.tags.CARDTYPE!=='MINION'
  ||body.tags.ZONE!=='HAND'||body.tags.CONTROLLER!==before.playerId)return null;
 const {ATK:attack,HEALTH:health}=stock.tags,observed=_reqDataCurrentVisibleState();
 if(!integer(attack)||!positive(health)||!['ATK','HEALTH'].every(key=>observed.currentTag(stock,key))
  ||!(body.tags.ATK>=attack&&body.tags.HEALTH>=health))return null;
 return {scope:'observed-shop-body-before-unknown-owner-layer',entityId,cardId,
  ...(body.cardId!==cardId?{deployedCardId:body.cardId}:{}),attack,health};
}
function nativePurchaseFloorOnly(reasons,cardId){
 return Array.isArray(reasons)&&reasons.length===1
  &&reasons[0]==='native-new-hand-undead-health-aura-baseline-unobserved:'+cardId;
}
function floorDeploymentCandidate(floor,candidate){
 const {action,addBoard}=candidate,deployedCardId=floor.deployedCardId??floor.cardId;
 if(action.kind!=='play'||action.entityId!==floor.entityId||action.cardId!==deployedCardId
  ||candidate.cost!==0||candidate.removeBoard!=null||action.target!=null||action.subOptionIndex!=null
  ||action.sacrificesFriendly)return false;
 const magnetic=action.magneticExpected;
 return magnetic?magnetic.source.id===floor.entityId&&magnetic.source.cardId===deployedCardId
  :addBoard?.id===floor.entityId&&!action.magneticOnly;
}
function hasClosedPurchaseFloor(line,root){
 const floor=line.undeadPurchaseFloor,steps=line.steps||[],[buy,play]=steps.slice(-2),
  sale=steps.length===3?steps[0]:null,key=e=>e.id??e.entityId,deployedCardId=floor?.deployedCardId??floor?.cardId;
 if(floor?.scope!=='observed-shop-body-before-unknown-owner-layer'||steps.length!==2&&sale?.kind!=='sell'
  ||buy?.kind!=='buy'||play?.kind!=='play'||buy.entityId!==floor.entityId||buy.cardId!==floor.cardId
  ||play.entityId!==floor.entityId||play.cardId!==deployedCardId
  ||play.target!=null||play.subOptionIndex!=null||play.sacrificesFriendly)return false;
 const stock=root.shop?.find(e=>e.id===floor.entityId&&e.cardId===floor.cardId),
  checks=line.foundationProof?.steps||[],[b,p]=checks.slice(-2),board=line.board;
 if(!Array.isArray(board)||checks.length!==steps.length)return false;
 if(!stock||stock.tags?.ATK!==floor.attack||stock.tags.HEALTH!==floor.health
  ||stock.tags.CONTROLLER!==root.botPlayerId||stock.tags.ZONE!=='PLAY'
  ||b?.known!=='bounded'||b.boardSize!==root.board.length-(sale?1:0)||b.handSize!==root.hand.length+1
  ||p?.known!==false||p.cost!==0||p.handSize!==root.hand.length||p.boardSize!==board.length)return false;
 if(sale&&(checks[0].known!==true||checks[0].boardSize!==b.boardSize||checks[0].handSize!==root.hand.length
  ||!root.board.some(e=>key(e)===sale.entityId&&e.cardId===sale.cardId)
  ||board.some(e=>e.id===sale.entityId)
  ||!root.board.every(e=>key(e)===sale.entityId||board.some(next=>next.id===key(e)&&next.cardId===e.cardId))))return false;
 const magnetic=play.magneticExpected;
 if(magnetic){
  const host=root.board.find(e=>key(e)===magnetic.host.id&&e.cardId===magnetic.host.cardId),
   after=host&&board.find(e=>e.id===key(host)&&e.cardId===host.cardId);
  return !sale&&magnetic.source.id===floor.entityId&&magnetic.source.cardId===deployedCardId
   &&p.boardSize===b.boardSize&&after?.tags.ZONE==='PLAY'&&after.tags.CONTROLLER===root.playerId
   &&root.board.every(e=>board.some(next=>next.id===key(e)&&next.cardId===e.cardId))
   &&after.tags.ATK>=(host.tags?.ATK??host.attack)+floor.attack
   &&after.tags.HEALTH>=(host.tags?.HEALTH??host.health)+floor.health;
 }
 const body=board.find(e=>e.id===floor.entityId&&e.cardId===deployedCardId);
 return !play.magneticOnly&&body?.tags.ZONE==='PLAY'&&body.tags.CONTROLLER===root.playerId
  &&body.tags.ATK>=floor.attack&&body.tags.HEALTH>=floor.health&&p.boardSize===b.boardSize+1;
}
// The SDK owns the effect. Its additive delta is known even when the absolute
// player aura has not been observed; that missing baseline must remain null.
function forecastBattlecry(node,source,cards,{zone='HAND',replays=1}={}){
 const boundary=reason=>({status:'observation-boundary',reason}),runtime=_reqSpellRuntimeContext();
 source=(zone==='PLAY'?node.board:zone==='HAND'?node.hand:[])?.find(e=>e.id===source?.id&&e.cardId===source?.cardId);
 if(!source||!battlecryDefinition(cards.getCard(source.cardId,false),source.cardId)
  ||!runtime.stamp(node)||source.tags.CONTROLLER!==node.playerId||source.tags.ZONE!==zone
  ||source.tags.CARDTYPE!=='MINION'||source.tags.SILENCED||source.tags.DORMANT
  ||source.tags.CARDTEXT!=null&&plain(source.tags.CARDTEXT)!==plain(cards.getCard(source.cardId,false).text))
  return boundary('undead-battlecry-current-source-unbound');
 const repeats=require('./battlecry-repeat').battlecryRepeats(node,id=>cards.getCard(id,false),{replays,source});
 if(repeats.status!=='known')return repeats;
 const draft={...node,board:structuredClone(node.board),hand:structuredClone(node.hand),
  trinkets:structuredClone(node.trinkets||[]),globalInfo:{...node.globalInfo}};
 if(zone==='HAND'){
  draft.hand=draft.hand.filter(e=>e.id!==source.id);
  draft.board.push({...structuredClone(source),tags:{...source.tags,ZONE:'PLAY',ZONE_POSITION:draft.board.length+1}});
 }
 const result=require('./sdk-end-turn').project(draft,draft.board.find(e=>e.id===source.id),{cards,projectedOrder:true,
  primaryBattlecry:{count:repeats.count,undeadHandAura:true}});
 if(result.status!=='modeled')return result;
 const delta=result.undeadAttackDelta;
 if(!positive(delta))return boundary('undead-battlecry-sdk-delta-unbound');
 const recipients=[];
 for(const [zone,rows]of [['board',draft.board],['hand',draft.hand]])for(const next of rows){
  const old=(next.id===source.id?[source]:node[zone]).find(e=>e.id===next.id&&e.cardId===next.cardId);
  if(!old||old.tags.CARDTYPE!=='MINION')continue;
  const attack=next.tags.ATK-old.tags.ATK,health=next.tags.HEALTH-old.tags.HEALTH;
  if(!integer(attack)||!integer(health))return boundary('undead-battlecry-current-stats-unobserved');
  if(attack||health)recipients.push({entityId:old.id,cardId:old.cardId,zone,attack,health,
   beforeAttack:old.tags.ATK,beforeHealth:old.tags.HEALTH});
 }
 const aura=ready(node.undeadPlayerBonus)?node.undeadPlayerBonus:null;
 if(aura&&['gameId','turn','phase','playerId'].some(k=>aura[k]!==node[k]))return boundary('undead-battlecry-aura-context-unbound');
 return {status:'known',context:runtime.stamp(node),sourceEntityId:source.id,sourceCardId:source.cardId,
  owner:node.playerId,count:repeats.count,repeatSources:repeats.sources,consumed:repeats.consumed,delta,recipients,
  beforeAura:aura,undeadPlayerBonus:ready(draft.undeadPlayerBonus)?draft.undeadPlayerBonus:null,
  board:draft.board,hand:draft.hand,globalInfo:draft.globalInfo,events:result.events};
}
const battlecryExpected=f=>Object.fromEntries(['status','context','sourceEntityId','sourceCardId','owner','count',
 'repeatSources','consumed','delta','recipients','beforeAura','undeadPlayerBonus'].map(k=>[k,f[k]]));
function bindBattlecry(candidate,ctx,brain){
 if(candidate.action.kind!=='play'||candidate.action.target!=null||!BATTLECRIES.has(candidate.addBoard?.cardId))return null;
 const id=candidate.action.entityId,cid=candidate.addBoard.cardId,
  inspect=node=>forecastBattlecry(node,{id,cardId:cid},brain.cards),initial=inspect(ctx);
 if(initial.status!=='known')return null;
 const actionForState=node=>{const f=inspect(node),base=candidate.actionForState?candidate.actionForState(node):candidate.action;
  return base&&f.status==='known'?{...base,undeadBattlecryExpected:battlecryExpected(f),
   reason:'兑现亡灵永久攻击战吼，并比较腾场、回收和补场的完整收益'}:null;};
 return {...candidate,action:actionForState(ctx),terminal:false,utility:0,actionForState,
  validate:node=>(!candidate.validate||candidate.validate(node))&&inspect(node).status==='known',
  apply:(draft,node)=>{
   const f=inspect(node);if(f.status!=='known'||candidate.apply?.(draft,node)===false)return false;
   draft.board=f.board;draft.hand=f.hand;draft.globalInfo=f.globalInfo;draft.undeadPlayerBonus=f.undeadPlayerBonus;
   if(f.consumed.length)draft.trinkets=draft.trinkets.map(e=>f.consumed.some(s=>s.entityId===e.id)
    ?{...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:e);
   draft.transitionEvents=[...(draft.transitionEvents||[]),...f.recipients.map(e=>({sourceId:String(id),targetId:String(e.entityId),
    effectId:`undead-battlecry:${id}`,phase:'recruit',lifetime:'permanent',attack:e.attack,health:e.health,
    benefit:e.attack+e.health,uncertainty:'deterministic'}))];
   return true;
  }};
}
function validateBattlecry(state,action,cardFor,cards=null){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);if(!ctx)return false;
 const f=forecastBattlecry(ctx,state.entities.get(action.entityId),cards??require('./automatic-gem-battlecry').forCardFunction(cardFor));
 return f.status==='known'&&require('node:util').isDeepStrictEqual(battlecryExpected(f),action.undeadBattlecryExpected);
}
function captureBattlecry(state,action,cardFor){
 const e=action.undeadBattlecryExpected;
 const row=id=>{const x=state.entities.get(id);return x?{id,cardId:x.cardId,zone:x.tags.ZONE,
  controller:x.tags.CONTROLLER,cardType:x.tags.CARDTYPE,attack:x.tags.ATK,health:x.tags.HEALTH,
  damage:integer(x.tags.DAMAGE)?x.tags.DAMAGE:null,
  currentHealth:integer(x.tags.HEALTH)&&integer(x.tags.DAMAGE)?x.tags.HEALTH-x.tags.DAMAGE:null,
  silenced:!!x.tags.SILENCED,dormant:!!x.tags.DORMANT,cardText:x.tags.CARDTEXT??null,
  scriptData:Object.fromEntries([1,2].map(n=>['TAG_SCRIPT_DATA_NUM_'+n,x.tags['TAG_SCRIPT_DATA_NUM_'+n]]))}:null;};
 return {castContext:_reqSpellRuntimeContext().observedStamp(state),aura:observe(state,cardFor),
  definition:typeof cardFor==='function'&&battlecryDefinition(cardFor(e.sourceCardId),e.sourceCardId)&&definition(cardFor(CARD)),
  source:row(e.sourceEntityId),recipients:e.recipients.map(r=>row(r.entityId)),
  modifiers:[...e.repeatSources,...e.consumed].map(r=>row(r.entityId))};
}
function verifyBattlecry(action,before,after,{zone='HAND',replays=1}={}){
 const e=action.undeadBattlecryExpected,a=before?.undeadBattlecryProof,b=after?.undeadBattlecryProof,
  equal=require('node:util').isDeepStrictEqual;
 if(!e||!a?.definition||!b?.definition||!_reqSpellRuntimeContext().receiptMatches(e.context,a,b,{required:true})
  ||!equal(a.aura,e.beforeAura)||!ready(b.aura)||b.aura.playerId!==e.owner
  ||!require('./battlecry-repeat').verifyRepeatSources(e,a.modifiers,b.modifiers,e.owner,{replays})
  ||!a.source||!b.source||a.source.id!==e.sourceEntityId||a.source.cardId!==e.sourceCardId
  ||b.source.id!==a.source.id||b.source.cardId!==a.source.cardId||a.source.zone!==zone||b.source.zone!=='PLAY'
  ||a.source.controller!==e.owner||b.source.controller!==e.owner)return false;
 if(e.beforeAura?!verify({before:e.beforeAura,after:e.undeadPlayerBonus},a.aura,b.aura,e.owner):b.aura.attack<e.delta)return false;
 return e.recipients.every(r=>{const old=a.recipients.find(x=>x?.id===r.entityId),next=b.recipients.find(x=>x?.id===r.entityId);
  return old&&next&&old.cardId===r.cardId&&next.cardId===r.cardId&&old.controller===e.owner&&next.controller===e.owner
   &&old.zone===(r.entityId===e.sourceEntityId?zone:r.zone==='board'?'PLAY':'HAND')
   &&next.zone===(r.zone==='board'?'PLAY':'HAND')&&old.attack===r.beforeAttack&&old.health===r.beforeHealth
   &&next.attack>=old.attack+r.attack&&next.health>=old.health+r.health
   &&(!integer(old.damage)||next.damage===old.damage)
   &&(!r.health||integer(old.damage)&&next.damage===old.damage
    &&integer(old.currentHealth)&&integer(next.currentHealth)&&next.currentHealth>=old.currentHealth+r.health);
 });
}
const ETERNAL_KNIGHT_KEYS=['EternalKnightsDeadThisGame','EternalKnightAttackBuff','EternalKnightHealthBuff'];
function calculateEternalKnightBonus(cardId,input){
 if(cardId!=='BG25_008'&&cardId!=='BG25_008_G')return null;
 const records=require('../data/card-catalog.json').records;
 const counters=Object.fromEntries(ETERNAL_KNIGHT_KEYS.map(key=>[key,integer(input?.[key])?input[key]:null])),
  unknownFields=ETERNAL_KNIGHT_KEYS.filter(key=>counters[key]===null),pair=records[cardId].printed.scriptSlots,
  deaths=counters.EternalKnightsDeadThisGame;
 return {schemaVersion:1,status:unknownFields.length?'partial':'bound',
  attack:(deaths===null?0:deaths*pair[0])+(counters.EternalKnightAttackBuff===null?0:counters.EternalKnightAttackBuff),
  health:(deaths===null?0:deaths*pair[1])+(counters.EternalKnightHealthBuff===null?0:counters.EternalKnightHealthBuff),
  unknownFields,counters,multiplier:cardId==='BG25_008_G'?2:1};
}
module.exports={observe,ready,verify,layerFor,boundHandLayer,knownHealth,observedShopLayer,observedDiscoverLayer,purchasedBodyFloor,nativePurchaseFloorOnly,floorDeploymentCandidate,
 hasClosedPurchaseFloor,BATTLECRIES,battlecryDefinition,forecastBattlecry,bindBattlecry,validateBattlecry,captureBattlecry,verifyBattlecry,
 eternalKnightCalculate:calculateEternalKnightBonus,calculateEternalKnightBonus};
