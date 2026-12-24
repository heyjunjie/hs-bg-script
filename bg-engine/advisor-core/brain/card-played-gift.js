'use strict';
const _reqSpellSiphon = () => require('./spell-siphon');
const _reqMinionCopy = () => require('./minion-copy');
// This frozen gift has no implementation in SDK773. Reuse the existing
// per-physical-card-play model; a spell repeat is not another hand play.
const rules=new Map([['BG36_MidGameEffect_000t64e',{gift:'BG36_MidGameEffect_000t64',amount:2}],
 ['BG36_MidGameEffect_000t64te',{gift:'BG36_MidGameEffect_000t64t',amount:4}],
 ['BG36_MidGameEffect_000t74e',{gift:'BG36_MidGameEffect_000t74',amount:3,healthAmount:0,text:'每当你使用一张牌，获得+3攻击力。'}],
 ['BG36_MidGameEffect_000t75e',{gift:'BG36_MidGameEffect_000t75',amount:0,healthAmount:2,text:'每当你使用一张牌，获得+2生命值。'}],
 ['BG36_MidGameEffect_000t10e2',{gift:'BG36_MidGameEffect_000t10',family:'end-turn-battlecry-gift',amount:0,
  healthAmount:0,slot6:120225,text:'在你的回合结束时，触发本随从的<b>战吼</b>。'}]]);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function typedGiftRoster(e){
 const rows=e?.enchantments?.filter(a=>a.sourceTags?.IS_NIGHTMARE_BONUS===1||a.copiedGiftBinding)||[],byFamily={};
 let complete=rows.length>0;
 for(const mark of rows){
  const rule=rules.get(mark.cardId),family=rule?(rule.family??'card-played-gift'):
   mark.cardId==='BG36_MidGameEffect_000t51e'?'end-turn-stat-gift':
    mark.cardId==='BG36_MidGameEffect_000t22e'?'all-type-gift':
     _reqSpellSiphon().RULES[mark.cardId]?'spell-siphon':
      _reqSpellSiphon().existingNonCastRule(mark.cardId)?'non-cast-gift':null;
  if(family)(byFamily[family]??=[]).push(mark);else complete=false;
 }
 return {rows,byFamily,complete};
}
function familyGiftRows(e,family){
 const roster=typedGiftRoster(e);
 return roster.complete?roster.byFamily[family]??[]:roster.rows;
}
const { projectedSource } = require('../data/projection-identity');
function inspect(e,owner,cardFor,{family='card-played-gift',includeHand=false}={}){
 const current=require('../data/current-visible-state'),activity=require('../data/current-activity'),t=e?.tags,
  projected=_reqMinionCopy().isCopiedProjection(e)||!!require('./triple-reward').mergedFormSource(e,owner);
 if(!t||t.CONTROLLER!==owner||t.CARDTYPE!=='MINION'||!(t.ZONE==='PLAY'||t.ZONE==='HAND'&&(includeHand||family==='end-turn-battlecry-gift'))||!require('./dark-discovery').giftFlagsValid(e)
  ||!projected&&!current.visible(e)||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||![t.ATK,t.HEALTH].every(integer)||!t.HEALTH||family!=='card-played-gift'&&t.DAMAGE>0)return null;
 const rows=familyGiftRows(e,family);
 if(rows.length!==1)return null;
 const a=rows[0],r=rules.get(a.cardId),raw=a.sourceTags;if(!r||(r.family??'card-played-gift')!==family)return null;
 const damage=family==='card-played-gift'?_reqMinionCopy().currentDamage(e):null;
 if(family==='card-played-gift'&&(!integer(damage)||damage>=t.HEALTH))return null;
 const c=cardFor(a.cardId),g=cardFor(r.gift),f=require('../data/card-catalog.json').records,
  text=r.text??`每当你使用一张牌，获得+${r.amount}/+${r.amount}。`,
  observed={id:a.entityId,cardId:a.cardId,tags:raw,tagSnapshot:a.tagSnapshot,tagSources:a.tagSources,memoryScriptSlots:a.memoryScriptSlots,live:a.live};
 if(c?.id!==a.cardId||g?.id!==r.gift||c.dbfId!==f[a.cardId]?.identity.dbfId||g.dbfId!==f[r.gift]?.identity.dbfId
  ||c.type!=='Enchantment'||g.type!=='Spell'||c.set!=='Battlegrounds'||g.set!=='Battlegrounds'
  ||c.text!==text||g.text!==text||c.tags?.IS_NIGHTMARE_BONUS!==1||g.tags?.IS_NIGHTMARE_BONUS!==1)return null;
 if(a.copiedGiftBinding){
  const p=projectedSource(e,a,owner,family);
  if(!p||p.amount!==r.amount||p.healthAmount!==(r.healthAmount??r.amount))return null;
  return {family,entityId:e.id,cardId:e.cardId,controller:owner,attack:t.ATK,health:t.HEALTH,...(family==='card-played-gift'?{damage}:{}),
   amount:p.amount,healthAmount:p.healthAmount,attachment:{cardId:a.cardId,attached:e.id,
    projectionAttachmentKey:a.projectionAttachmentKey,sourceEntityId:p.entityId,sourceAttachment:structuredClone(p.attachment)}};
 }
 if(!raw||a.cardText!=null&&a.cardText!==text||raw.CARDTEXT!=null&&raw.CARDTEXT!==text
  ||raw.ENTITY_ID!==a.entityId||raw.ATTACHED!==e.id||a.attachedEntityId!==e.id||raw.CONTROLLER!==owner
  ||raw.CARDTYPE!=='ENCHANTMENT'||raw.ZONE!=='PLAY'||raw.CREATOR_DBID!==g.dbfId
  ||!integer(raw.CREATOR)||!raw.CREATOR||a.originEntityId!==raw.CREATOR
  ||r.marker&&raw[r.marker]!==1||r.slot6!=null&&raw.TAG_SCRIPT_DATA_NUM_6!==r.slot6
  ||Object.entries(raw).some(([k,v])=>/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(k)&&v!=null&&!(k==='TAG_SCRIPT_DATA_NUM_6'&&v===r.slot6)&&(v!==0||!current.currentTag(observed,k)))
  ||['CONTROLLER','CARDTYPE','ZONE','HAS_DARK_GIFT','DARK_GIFT_ENTITY','COPIED_FROM_ENTITY_ID'].some(k=>Object.hasOwn(t,k)&&!current.currentTag(e,k))
  ||['ENTITY_ID','CONTROLLER','CARDTYPE','ZONE','ATTACHED','CREATOR','CREATOR_DBID','IS_NIGHTMARE_BONUS','COPIED_FROM_ENTITY_ID','CARDTEXT',...(r.marker?[r.marker,'TAG_SCRIPT_DATA_NUM_6']:[])].some(k=>Object.hasOwn(raw,k)&&!current.currentTag(observed,k)))return null;
 if(!require('./dark-discovery').giftLink(e,a))return null;
 return {family,entityId:e.id,cardId:e.cardId,controller:owner,attack:t.ATK,health:t.HEALTH,...(family==='card-played-gift'?{damage}:{}),
  amount:r.amount,healthAmount:r.healthAmount??r.amount,attachment:{entityId:a.entityId,cardId:a.cardId,attached:e.id,creator:raw.CREATOR,
   creatorDbf:raw.CREATOR_DBID,carrierCopiedFrom:t.COPIED_FROM_ENTITY_ID??null,copiedFrom:raw.COPIED_FROM_ENTITY_ID??null}};
}
function currentAllTypeGift(source,ctx,cardFor){
 const typeMark=(source.enchantments||[]).find(m=>m.cardId==='BG36_MidGameEffect_000t22e');
 if(!typeMark)return null;
 const type=require('../data/current-effective-races').read(source,ctx,cardFor);
 if(type?.races.length!==1||type.races[0]!=='ALL'||!['enchantment','copied-enchantment'].includes(type.modifier?.kind))return null;
 return {family:'all-type-gift',entityId:source.id??source.entityId,cardId:source.cardId,controller:ctx.playerId,
  races:['ALL'],typeModifier:structuredClone(type.modifier),attachment:{cardId:typeMark.cardId,
   ...(typeMark.entityId!=null?{entityId:typeMark.entityId}:{}),
   ...(typeMark.projectionAttachmentKey?{projectionAttachmentKey:typeMark.projectionAttachmentKey}:{})}};
}
function copyableGifts(source,ctx,cards){
 const out=[],cardFor=id=>cards.getCard(id,false);
 for(const family of ['card-played-gift','end-turn-battlecry-gift']){
  const bound=inspect(source,ctx.playerId,cardFor,{family});if(bound)out.push(bound);
 }
 const stats=_reqSpellSiphon().currentEndTurnStats(source,ctx.playerId,cardFor);
 if(stats){const mark=source.enchantments.find(m=>m.cardId===stats.attachmentCardId
   &&(stats.attachmentId!=null?m.entityId===stats.attachmentId:m.projectionAttachmentKey===stats.attachmentProjectionKey));
  out.push({family:'end-turn-stat-gift',entityId:source.id??source.entityId,cardId:source.cardId,controller:ctx.playerId,
  amount:stats.attack,healthAmount:stats.health,attachment:{cardId:stats.attachmentCardId,
   ...(stats.attachmentId!=null?{entityId:stats.attachmentId}:{}),
   ...(stats.attachmentProjectionKey?{projectionAttachmentKey:stats.attachmentProjectionKey}:{}),
   ...(mark?.originEntityId!=null?{creator:mark.originEntityId}:{}),
   ...(mark?.copiedGiftBinding?{sourceAttachment:structuredClone(mark.copiedGiftBinding.attachment)}:{})}});
 }
 const type=currentAllTypeGift(source,ctx,cardFor);if(type)out.push(type);
 out.push(...require('./spell-siphon').copyableNonCastGifts(source,ctx.playerId,cardFor));
 out.push(...require('./spell-siphon').copyableSpellSiphonGifts(source,ctx.playerId,cardFor));
 return out;
}
function projectCopyBindings(source,projected,ctx,cards){
 for(const bound of copyableGifts(source,ctx,cards)){
  const index=(source.enchantments||[]).findIndex(m=>m.entityId!=null&&m.entityId===bound.attachment.entityId
   ||m.projectionAttachmentKey!=null&&m.projectionAttachmentKey===bound.attachment.projectionAttachmentKey);
  if(index>=0&&projected.enchantments?.[index])projected.enchantments[index].copiedGiftBinding=structuredClone(bound);
 }
}
function capture(state,action,cardFor){
 if(typeof cardFor!=='function')return [];
 return (action.playedCardGrowthExpected?.sources||[]).filter(p=>p.family==='card-played-gift').map(p=>{
  const raw=state.entities.get(p.entityId),e=raw&&(state.currentEntity?.(raw)||raw);
  return e&&inspect(require('./copied-timed-effects').view(state,{...e,enchantments:state.enchantmentsOn(e.id)},cardFor),p.controller,cardFor);
 });
}
function validateAction(state,action,cardFor){
 const expected=action.playedCardGrowthExpected?.sources?.filter(p=>p.family==='card-played-gift')||[],
  actual=capture(state,action,cardFor),equal=require('node:util').isDeepStrictEqual;
 return expected.every(({sourceSha256,...p})=>equal(p,actual.find(e=>e?.entityId===p.entityId)));
}
function verify(p,before,after,{completeTransitionVerified=false}={}){
 const a=before.cardPlayedGiftProof?.find(e=>e?.entityId===p.entityId),b=after.cardPlayedGiftProof?.find(e=>e?.entityId===p.entityId),equal=require('node:util').isDeepStrictEqual;
 return a&&b&&a.cardId===p.cardId&&b.cardId===p.cardId&&a.controller===p.controller&&b.controller===p.controller
  &&equal(a.attachment,p.attachment)&&equal(b.attachment,p.attachment)&&a.amount===p.amount&&b.amount===p.amount
  &&a.healthAmount===p.healthAmount&&b.healthAmount===p.healthAmount&&a.attack===p.attack&&a.health===p.health
  &&integer(p.damage)&&a.damage===p.damage
  &&(completeTransitionVerified||b.damage===p.damage&&b.attack>=a.attack+p.amount&&b.health>=a.health+p.healthAmount);
}
const endTurnCandidate=e=>e?.enchantments?.some(a=>a.cardId==='BG36_MidGameEffect_000t10e2');
module.exports={inspect,capture,verify,validateAction,endTurnCandidate,projectCopyBindings,copyableGifts,projectedSource,typedGiftRoster,familyGiftRows,currentAllTypeGift};
