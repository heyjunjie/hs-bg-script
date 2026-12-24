'use strict';
const _reqLifePayment = () => require('./life-payment');
// Apply current play triggers through the fixed native callbacks. Actual
// growth and the next shop quote are observed by the existing receipt chain.
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const rules=require('../data/minion-mechanisms.json').rules;
const facts=require('../data/card-catalog.json').records;
const slots=require('../data/current-script-slots');
const normalize=require('../data/current-static-races').normalize;
const nativeAvailable=cards=>require('../engine/adapters/engine-retention-stats-adapter').supportsRecruit(require('./sdk-end-turn').sdk(cards).engine,cards);
function ashenRewindSource(entity,cardFor,owner,zone='PLAY'){
 if(!['BG32_873','BG32_873_G'].includes(entity.cardId)||entity.tags?.CONTROLLER!==owner||entity.tags.ZONE!==zone)return false;
 const card=cardFor(entity.cardId),fact=facts[entity.cardId],activity=require('../data/current-activity');
 return card?.dbfId===fact.identity.dbfId&&card.text===fact.printed.templateText
  &&['SILENCED','DORMANT'].every(tag=>activity.read(entity,tag).value===false);
}
function soulRewinderSource(entity,cardFor,owner,zone='PLAY'){
 if(!['BG26_174','BG26_174_G'].includes(entity?.cardId)||entity.tags?.SILENCED||entity.tags?.DORMANT)return null;
 const c=cardFor(entity.cardId),f=facts[entity.cardId],t=entity.tags||{},amount=slots.read(entity,3).value;
 return c?.id===entity.cardId&&c.dbfId===f?.identity.dbfId&&c.text===f.printed.templateText
  &&t.ZONE===zone&&t.CARDTYPE==='MINION'&&t.CONTROLLER===owner
  &&integer(t.ATK)&&integer(t.HEALTH)&&integer(amount)?{entityId:entity.id,cardId:entity.cardId,amount}:null;
}
function ashenPurchaseHealthLoss(offer,ctx){
 if(offer?.tags?.CARDTYPE!=='MINION'||offer.tags.CONTROLLER!==ctx.botPlayerId||offer.tags.ZONE!=='PLAY')return 0;
 // The current shop shows Ashen's asymmetric bonus. The same attachment
 // stays on the purchased body with only its count on the health axis.
 const adjustment=(offer.enchantments||[]).reduce((total,marker)=>{
  const tags=marker.sourceTags;
  if(marker.cardId!=='BG32_873e'||marker.attachedEntityId!==offer.id||tags?.CONTROLLER!==ctx.playerId
   ||tags.CREATOR_DBID!==facts.BG31_873pe2.identity.dbfId)return total;
  return total+(slots.read({...marker,tags},1).value??0);
 },offer.projectedAshenPurchaseHealthLoss??0);
 return adjustment<offer.tags.HEALTH?adjustment:0;
}
function currentAshenShopRecipients(ctx){
 return ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION'&&e.tags.CONTROLLER===ctx.botPlayerId
  &&e.tags.ZONE==='PLAY'&&[e.tags.ATK,e.tags.HEALTH].every(integer)&&e.tags.HEALTH>0);
}
function ashenShopGrowth(sources){
 const amounts=sources.map(e=>[slots.read(e,1).value,slots.read(e,2).value]);
 if(amounts.some(pair=>!pair.every(integer)))return null;
 return amounts.reduce((sum,[attack,health])=>({attack:sum.attack+attack,health:sum.health+health}),{attack:0,health:0});
}
function decorateAshenPurchase(candidate,ctx,cards){
 if(candidate.action.kind!=='buy'||candidate.addHand?.tags?.CARDTYPE!=='MINION')return candidate;
 const undead=require('./undead-player-bonus'),runtime=require('./spell-runtime-context'),cardFor=id=>cards?.getCard?.(id,false);
 const bind=node=>{
  const action=candidate.actionForState?candidate.actionForState(node):candidate.action;
  if(!action||action.tripleExpected||action.mixedTripleExpected)return action;
  const offer=node.shop.find(e=>e.id===action.entityId),loss=ashenPurchaseHealthLoss(offer,node),context=runtime.stamp(node);
  if(!loss||!context)return action;
  const payment=action.healthPurchaseExpected,rewind=payment?.ashenRewind,
   growth=rewind?.shopGrowth,owned={...offer,tags:{...offer.tags,CONTROLLER:node.playerId,ZONE:'HAND'}},layer=undead.layerFor(owned,node,cardFor),
   conditional=_reqLifePayment().acquisitionHealthStats(offer,node,cardFor,rewind?node.rawHealth:payment?.payment?.afterRawHealth);
  if(!undead.knownHealth(layer)||conditional.status==='observation-boundary')return action;
  const handGrowth=growth?growth.health-growth.attack:0;
  return {...action,ashenPurchaseExpected:{context,entityId:offer.id,cardId:offer.cardId,shopOwner:node.botPlayerId,
   owner:node.playerId,healthBefore:offer.tags.HEALTH,healthAfter:offer.tags.HEALTH-loss+handGrowth+layer.health+(conditional.health??0),loss}};
 };
 // An unmarked offer can gain Ashen's attachment in an earlier planned step.
 return {...candidate,action:bind(ctx)??candidate.action,actionForState:bind};
}
function ashenPurchaseReceipt(expected,before,after){
 const a=before?.entity,b=after?.entity,equal=require('node:util').isDeepStrictEqual;
 if(!equal(expected.context,before?.ashenPurchaseContext)||!equal(expected.context,after?.ashenPurchaseContext)
  ||a?.id!==expected.entityId||a.cardId!==expected.cardId||a.zone!=='PLAY'||a.controller!==expected.shopOwner||a.health!==expected.healthBefore
  ||b?.id!==a.id||b.cardId!==a.cardId||b.zone!=='HAND'||b.controller!==expected.owner)return {status:'unobserved'};
 // A composed purchase can carry a different total in its ready snapshot.
 // Record the observed total separately from agreement with the forecast.
 return b.health===expected.healthAfter?{status:'confirmed',healthBefore:a.health,healthAfter:b.health,matchesModeledHealth:true}
  :after.ashenPurchaseReady&&integer(b.health)&&b.health>0
   ?{status:'observed-composite',healthBefore:a.health,healthAfter:b.health}
   :{status:'unobserved'};
}
function inspect(node,candidate,cards){
 const result={status:'not-applicable',sources:[]},action=candidate.action;
 if(action?.kind!=='play')return result;
 const sources=(node.board||[]).filter(e=>{
  const base=rules[e.cardId]?e.cardId:facts[e.cardId]?.identity.normalId,r=rules[base];
  return r?.triggers?.some(t=>t.event==='friendly-demon-played')
   &&r.effects?.some(x=>x.operation==='add-stats'&&x.targets?.owner==='self')
   &&r.effects?.some(x=>x.operation==='deal-damage'&&x.targets==='friendly-hero')
   &&!e.tags?.SILENCED&&!e.tags?.DORMANT;
 });
 if(!sources.length)return result;
 const boundary=reason=>({status:'observation_boundary',sources:[],reason});
 const played=(node.hand||[]).find(e=>e.id===action.entityId),cardFor=id=>cards?.getCard?.(id,false);
 if(!played||played.tags?.CARDTYPE!=='MINION')return result;
 if(played.tags.ZONE!=='HAND'||played.tags.CONTROLLER!==node.playerId)return boundary('DEMON_PLAY_SOURCE_UNOBSERVED');
 const races=require('../data/current-effective-races').read(played,node,cardFor);
 if(!races)return boundary('DEMON_PLAY_TYPE_UNOBSERVED');
 const normalized=races.races.map(normalize),current=require('../data/current-visible-state');
 if(!races.modifier&&['CARDRACE','CARDRACE2'].some(key=>played.tags[key]!=null
  &&(!current.currentTag(played,key)||!normalized.includes(normalize(played.tags[key])))))return boundary('DEMON_PLAY_TYPE_CONFLICT');
 if(!normalized.some(r=>r==='DEMON'||r==='ALL'))return result;
 const playedText=String(cardFor(played.cardId)?.text||'').replace(/<[^>]*>|\s/g,'');
 let discovery=null;
 if(/发现一张恶魔.*伤害/.test(playedText)||played.cardId==='BG26_525_G'&&node.clientBuild===260747&&node.mode==='solo'){
  discovery=require('./demon-play-growth').demonDiscoveryPreview(played,node,{cards,card:cardFor});
  if(!discovery)return boundary('DEMON_PLAY_ADDITIONAL_DAMAGE_UNOBSERVED');
 }
 for(const e of sources){
  const base=rules[e.cardId]?e.cardId:facts[e.cardId]?.identity.normalId,r=rules[base],golden=e.cardId!==base,
   buff=r.effects.find(x=>x.operation==='add-stats'&&x.targets?.owner==='self'),damage=r.effects.find(x=>x.operation==='deal-damage'&&x.targets==='friendly-hero'),
   c=cardFor(e.cardId),a=slots.read(e,buff.attack?.slot).value,h=slots.read(e,buff.health?.slot).value,
   expected=golden?r.sourceText.replace(/。$/,'，触发两次。'):r.sourceText,t=e.tags||{};
  if(!c||c.id!==e.cardId||c.dbfId!==facts[e.cardId]?.identity.dbfId||c.text!==expected
   ||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'||t.CONTROLLER!==node.playerId
   ||![a,h,damage.amount,t.ATK,t.HEALTH].every(integer)||t.HEALTH===0)
   return boundary('DEMON_GROWTH_SOURCE_UNOBSERVED');
  const repeat=golden?2:1;result.sources.push({entityId:e.id,cardId:e.cardId,attack:a*repeat,health:h*repeat,damage:damage.amount*repeat,
   damageEvents:repeat,damagePerEvent:damage.amount});
 }
 // A currently retained Soul Rewinder converts each Weaver damage event into
 // its own health growth. Multiple retained sources share the native damage
 // event; native payment reversal retains the original life/armor split.
 const rewinders=(node.board||[]).filter(e=>['BG26_174','BG26_174_G'].includes(e.cardId)
  &&!e.tags?.SILENCED&&!e.tags?.DORMANT);
 // Complete native play binds entry before the later damage event. A
 // legacy prefix alone cannot establish that newly deployed passive source.
 const incomingRewinder=['BG26_174','BG26_174_G'].includes(played.cardId)&&!played.tags?.SILENCED&&!played.tags?.DORMANT;
 const native=nativeAvailable(cards);
 if(incomingRewinder){
  if(!native)return boundary('PLAYED_REWINDER_ENTRY_ORDER_UNOBSERVED');
  // T deploys the current card before dispatching the existing Weaver's
  // after-play damage. The later damage event sees this new passive source.
  rewinders.push(played);
 }
 const ashens=node.board.filter(e=>ashenRewindSource(e,cardFor,node.playerId));
 // The card is already on the board when the existing Weavers react to
 // its play. Bind its current hand parameters for that entry as well.
 if(native&&ashenRewindSource(played,cardFor,node.playerId,'HAND'))ashens.push(played);
 const maxWeaverDamage=Math.max(...result.sources.map(s=>s.damagePerEvent)),effectiveHealth=node.rawHealth+node.armor;
 if(native&&ashens.length&&[node.rawHealth,node.armor].every(integer)
  &&effectiveHealth>=maxWeaverDamage&&(!discovery||effectiveHealth>discovery.heroDamage.max)){
  const payment=_reqLifePayment().plan({...node,price:0});
  // The choice is still pending. Price the restored life split and leave
  // the chosen Demon, its damage event and the resulting shop for observation.
  if(discovery)return {...result,status:'observation_boundary',payment,discoveryDamage:discovery.heroDamage,
   reason:'DEMON_DISCOVERY_DAMAGE_AND_GROWTH_REQUIRE_OBSERVATION'};
  const exactGrowth=ashenShopGrowth(ashens),
   shopGrowth=exactGrowth??ashenShopGrowth(ashens.filter(e=>[1,2].every(n=>integer(slots.read(e,n).value))));
  const purchaseHealthLoss=exactGrowth&&exactGrowth.health===2*exactGrowth.attack?exactGrowth.attack:null;
  return {...result,status:'observation_boundary',payment,
   rewindAtZero:true,shopGrowth,purchaseHealthLoss,
   armorCoveredRewind:purchaseHealthLoss!==null&&node.armor>=maxWeaverDamage,
   reason:'DEMON_GROWTH_AND_REWIND_REQUIRE_CLIENT_RECEIPT'};
 }
 if(!discovery&&rewinders.length&&(native||node.armor===0&&rewinders.length===1)){
  const count=result.sources.reduce((n,s)=>n+s.damageEvents,0),rawHealth=node.rawHealth,
   bound=rewinders.map(e=>{
    const source=soulRewinderSource(e,cardFor,node.playerId,e===played?'HAND':'PLAY');
    return source?{entityId:source.entityId,cardId:source.cardId,health:source.amount*count,damageEvents:count}:null;
   });
  if(bound.every(Boolean)&&integer(rawHealth)&&integer(node.armor)&&effectiveHealth>maxWeaverDamage){
   const payment=_reqLifePayment().plan({rawHealth,armor:node.armor,price:0});
   return {...result,status:'observation_boundary',payment,
    armorCoveredRewind:native&&!incomingRewinder&&node.armor>=maxWeaverDamage,
    ...(bound.length===1?{rewinder:bound[0]}:{rewinders:bound}),reason:'DEMON_GROWTH_AND_REWIND_REQUIRE_CLIENT_RECEIPT'};
  }
 }
 if(rewinders.length)return boundary('DEMON_DAMAGE_REWIND_INTERACTION_UNOBSERVED');
 const total=result.sources.reduce((n,s)=>n+s.damage,0),life=effectiveHealth;
 if(discovery&&(!integer(life)||life<=total+discovery.heroDamage.max))return boundary('DEMON_DISCOVERY_MAX_DAMAGE_SURVIVAL_UNOBSERVED');
 const payment=_reqLifePayment().plan({rawHealth:node.rawHealth,armor:node.armor,
  price:total+(discovery?.heroDamage.min||0)});
 if(!payment?.allowed)return boundary('DEMON_GROWTH_HERO_SURVIVAL_UNOBSERVED_OR_INSUFFICIENT');
 return {...result,status:'observation_boundary',payment,...(discovery?{discoveryDamage:discovery.heroDamage}:{}),
  reason:discovery?'DEMON_DISCOVERY_DAMAGE_AND_GROWTH_REQUIRE_OBSERVATION':'DEMON_GROWTH_REQUIRES_CLIENT_RECEIPT'};
}
function apply(draft,result,{cards,random=null}={}){
 if(result.status==='not-applicable')return true;
 if(result.payment){
  if(nativeAvailable(cards)&&!result.discoveryDamage){
   const sdk=require('./sdk-end-turn'),remaining=[...result.sources],
    beforeHealth=draft.rawHealth,beforeArmor=draft.armor,beforeEffective=beforeHealth+beforeArmor;
   try{while(remaining.length){
    const s=sdk.pickProjected(remaining,random,{probabilityKnown:false});remaining.splice(remaining.indexOf(s),1);
    const source=draft.board.find(e=>e.id===s.entityId&&e.cardId===s.cardId);if(!source)return false;
    const sequence=Array.from({length:s.damageEvents},()=>({targetZone:'BOARD',targetId:s.entityId,
     attack:s.attack/s.damageEvents,health:s.health/s.damageEvents,heroDamageBefore:s.damagePerEvent,
     ...(result.rewindAtZero?{rewindAtZero:true}:{})}));
    if(result.shopGrowth?.attack||result.shopGrowth?.health)
     for(const target of currentAshenShopRecipients(draft))
      sequence.push({targetZone:'SHOP',targetId:target.id,attack:s.damageEvents*result.shopGrowth.attack,
       health:s.damageEvents*result.shopGrowth.health});
    const native=sdk.project(draft,source,{cards,random,projectedOrder:true,primaryStatSequence:sequence});
    if(native.status==='random-branch')return native;if(native.status!=='modeled')return false;
    draft.transitionEvents=[...draft.transitionEvents||[],...native.events.map(e=>({
     sourceId:String(s.entityId),targetId:String(e.targetId),effectId:e.zone==='shop'?'ashen-current-shop-stats':'weaver-native-damage-and-stats',
     phase:'recruit',lifetime:e.zone==='shop'?'until-next-turn':e.lifetime??'permanent',
     attack:e.attack,health:e.health,uncertainty:'deterministic'}))];
   }}catch(error){if(!error.sdkBoundary)throw error;
    return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}:false;}
   if(result.purchaseHealthLoss){
    const loss=result.sources.reduce((count,source)=>count+source.damageEvents,0)*result.purchaseHealthLoss;
    for(const shop of currentAshenShopRecipients(draft))
     shop.projectedAshenPurchaseHealthLoss=(shop.projectedAshenPurchaseHealthLoss??0)+loss;
   }
   result.nativeLifeDamage=Math.max(0,beforeEffective-draft.health);
   // In this path no individual damage event touches raw life. The native
   // sequence owns all bound after-damage callbacks and restores the original
   // armor before the next event. Fresh quotes still govern actual execution.
   if(result.armorCoveredRewind&&draft.rawHealth===beforeHealth&&draft.armor===beforeArmor){
    result.status='known';
    delete result.reason;
    return true;
   }
  }else{
  const beforeLife={...draft};
  for(const s of result.sources){const e=draft.board.find(x=>x.id===s.entityId&&x.cardId===s.cardId);
   if(!e||!integer(e.tags?.ATK+s.attack)||!integer(e.tags?.HEALTH+s.health))return false;
   e.tags.ATK+=s.attack;e.tags.HEALTH+=s.health;
  }
  if(result.rewinder){const s=result.rewinder,e=draft.board.find(x=>x.id===s.entityId&&x.cardId===s.cardId);
   if(!e||!integer(e.tags?.HEALTH+s.health))return false;e.tags.HEALTH+=s.health;}
  draft.rawHealth=result.payment.afterRawHealth;draft.armor=result.payment.afterArmor;draft.health=draft.rawHealth+draft.armor;
  _reqLifePayment().applyHealthThreshold(draft,beforeLife);
  }
 }
 draft.flags={...draft.flags,weaverPlayGrowthObservationRequired:result};return true;
}
function bind(node,action,cards){
 const predicted=inspect(node,{action},cards);
 return predicted.payment&&!predicted.discoveryDamage&&!predicted.rewindAtZero&&!predicted.rewinder&&!predicted.rewinders?.length?{...action,weaverGrowthExpected:{gameId:node.gameId,turn:node.turn,
  playerId:node.playerId,playedEntityId:action.entityId,sources:predicted.sources,payment:predicted.payment,
  scope:'conditional-prediction-not-client-receipt'}}:action;
}
function receipt(action,before,after,baseVerdict){
 const expected=action.weaverGrowthExpected,b=before?.weaverGrowthObservation,a=after?.weaverGrowthObservation;
 const result={status:'unobserved',growth:'unobserved',life:'unobserved',attribution:'not-established'};
 if(baseVerdict!=='confirmed'||!expected||!b||!a||!expected.gameId||b.gameId!==expected.gameId||a.gameId!==b.gameId
  ||b.turn!==expected.turn||a.turn!==b.turn||b.playerId!==expected.playerId||a.playerId!==b.playerId)return result;
 const matches=expected.sources.every(s=>{
  const x=b.sources.find(e=>e?.id===s.entityId),y=a.sources.find(e=>e?.id===s.entityId);
  return x&&y&&x.cardId===s.cardId&&y.cardId===s.cardId&&x.zone==='PLAY'&&y.zone==='PLAY'
   &&x.controller===b.playerId&&y.controller===b.playerId&&Number.isFinite(x.attack)&&Number.isFinite(x.health)
   &&y.attack===x.attack+s.attack&&y.health===x.health+s.health;
 });
 if(matches)result.growth='consistent';
 const {afterRawHealth,afterArmor,healthPaid,armorPaid}=expected.payment;
 if(b.rawHealth===afterRawHealth+healthPaid&&b.armor===afterArmor+armorPaid
  &&a.rawHealth===afterRawHealth&&a.armor===afterArmor)result.life='consistent';
 if(result.growth==='consistent'&&result.life==='consistent')result.status='consistent-not-attributed';
 return result;
}
module.exports={inspect,apply,bind,receipt,nativeAvailable,soulRewinderSource,ashenRewindSource,ashenPurchaseHealthLoss,currentAshenShopRecipients,
 ashenShopGrowth,decorateAshenPurchase,ashenPurchaseReceipt};
