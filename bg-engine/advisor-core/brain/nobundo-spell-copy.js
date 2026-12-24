'use strict';
const powerActivity=require('../data/current-hero-power');

// Reuse confirmed local cast history and known-spell arrival verification.
// This copies a known identity only; the received card's COST, spell quality,
// callbacks and the power's next discount are re-read after the receipt.
const {isDeepStrictEqual:equal}=require('node:util'),current=require('../data/current-visible-state'),
 runtime=require('./spell-runtime-context'),knownSpells=require('./activation-spell-payout'),globalInfo=require('./global-info-state'),
 catalog=require('../data/card-catalog.json').records;
const ID='BG31_HERO_003p',DBF=116924,
 TEXT='获取你施放的上一个酒馆法术的一张复制。每个回合，你的下一个英雄技能消耗的铸币减少（1）枚。',
 COUNTER='TavernSpellsCastThisGame',integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
const isAction=a=>a?.kind==='heroPower'&&a.cardId===ID;
const untargeted=a=>(a.target==null||a.target===0)&&!(a.targets||[]).length&&!(a.subOptions||[]).length
 &&a.subOptionIndex==null&&a.subOptionCardId==null&&(a.subOption==null||a.subOption===-1);
function definitionMatches(c){
 return c?.id===ID&&c.dbfId===DBF&&c.type==='Hero_power'&&c.set==='Battlegrounds'&&c.cost===3&&c.text===TEXT
  &&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===TEXT)
  &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===null);
}
function lastSpell(ctx,cardFor){
 const x=ctx.lastTavernSpell,c=x&&cardFor(x.cardId),f=catalog[x?.cardId],count=globalInfo.select(ctx)?.[COUNTER],casts=x?.castCount??1;
 const generated=x?.castOrigin==='trinket-generated',trigger=x?.triggerInput,
  applied=x?.basis==='confirmed-applied-tavern-cast',proof=x?.castProof,barrages=x?.nonReplacingBarrageCasts??0,
  discards=x?.nonReplacingDiscardCasts??0,
  observed=applied?!generated&&typeof proof?.streamId==='string'&&proof.streamId&&integer(proof.epoch)
   &&integer(proof.startLine)&&integer(proof.endLine)&&proof.endLine>proof.startLine
   :x?.basis==='confirmed-local-cast'&&typeof x.actionAttemptId==='string'&&x.actionAttemptId,
  sourceBound=generated?x.sourceCardId==='BG35_MagicItem_925'&&x.sourceZone==='PLAY'&&x.sourceCardType==='BATTLEGROUND_TRINKET'
   &&x.cardId==='BG35_951'&&x.nativeRequest?.cardId===x.cardId&&x.nativeRequest.castSource==='hero'
   &&x.nativeRequest.origin?.entityId===x.sourceEntityId&&x.nativeRequest.origin.cardId===x.sourceCardId
   &&trigger?.zone==='HAND'&&['SPELL','BATTLEGROUND_SPELL'].includes(trigger.cardType)&&trigger.controller===ctx.playerId
   &&integer(trigger.entityId)&&trigger.entityId>0&&cardFor(trigger.cardId)?.spellSchool==='SPELLCRAFT'
   :x?.sourceZone==='HAND'&&['SPELL','BATTLEGROUND_SPELL'].includes(x?.sourceCardType);
 if(!observed||x.gameId!==ctx.gameId||x.playerId!==ctx.playerId
  ||!integer(x.turn)||x.turn%2!==1||x.turn>ctx.turn
  ||!integer(x.sourceEntityId)||!x.sourceEntityId||!sourceBound
  ||!integer(casts)||casts<1||casts>32||!integer(x.tavernSpellsCastThisGameBefore)
  ||x.tavernSpellsCastThisGame!==x.tavernSpellsCastThisGameBefore+casts
  ||!integer(x.tavernSpellsCastThisGame)||!x.tavernSpellsCastThisGame||!globalInfo.fields(ctx).includes(COUNTER)
  ||!integer(barrages)||!integer(discards)||!applied&&(barrages||discards)
  ||count!==require('./tavern-spell-turn-progress').copyHistoryCount(x)
  ||!f||f.status!=='resolved'||c?.id!==x.cardId||c.dbfId!==f.identity.dbfId
  ||c.set!=='Battlegrounds'||!['Spell','Battleground_spell'].includes(c.type)||c.spellSchool!=='TAVERN'
  ||c.text!==(f.printed.templateText??f.printed.text))return null;
 return {...Object.fromEntries(['gameId','turn','playerId','cardId','basis','sourceEntityId',
  'sourceCardType','sourceZone','tavernSpellsCastThisGameBefore','tavernSpellsCastThisGame'].map(k=>[k,x[k]])),castCount:casts,
  ...(applied?{castProof:{...proof},...(barrages?{nonReplacingBarrageCasts:barrages}:{}),
   ...(discards?{nonReplacingDiscardCasts:discards}:{})}:{actionAttemptId:x.actionAttemptId}),
  ...(generated?{castOrigin:x.castOrigin,sourceCardId:x.sourceCardId,nativeRequest:structuredClone(x.nativeRequest),triggerInput:{...trigger}}:{})};
}
function lastSpellFromState(state,local){
 return require('./tavern-spell-turn-progress').latestCast(state,local);
}
const copyableTavernSpells=new Map();
for(const [cardId,fact]of Object.entries(catalog)){
 if(fact.status!=='resolved'||fact.printed.type!=='BATTLEGROUND_SPELL'||fact.printed.set!=='BATTLEGROUNDS'
  ||fact.printed.rawTags.SPELL_SCHOOL!==9)continue;
 const dbfId=fact.identity.dbfId;
 copyableTavernSpells.set(dbfId,copyableTavernSpells.has(dbfId)?null:cardId);
}
function copyTarget(context,cardFor){
 const info=globalInfo.select(context),fields=globalInfo.fields(context),
  marker=fields.includes('LastTavernSpellDbfId')?info?.LastTavernSpellDbfId:null,
  last=context.lastTavernSpell,projected=last?.basis==='projected-known-cast',
  cardId=projected?last.cardId:integer(marker)?copyableTavernSpells.get(marker):lastSpell(context,cardFor)?.cardId,
  card=cardId&&cardFor(cardId);
 if(card?.id===cardId&&card?.spellSchool==='TAVERN'&&card.set==='Battlegrounds'
  &&['Spell','Battleground_spell'].includes(card.type)&&copyableTavernSpells.get(card.dbfId)===cardId)
  return {status:'known',cardId,dbfId:card.dbfId,basis:!projected&&integer(marker)?'applied-player-copy-marker':last.basis};
 if(!projected&&(marker===0||!integer(marker)&&fields.includes(COUNTER)&&info?.[COUNTER]===0))return {status:'none'};
 return {status:'unobserved'};
}
function inspect(ctx,source,cardFor){
 const fail=reason=>({status:'observation-boundary',reason}),t=source?.tags||{},context=runtime.stamp(ctx);
 if(typeof cardFor!=='function'||!definitionMatches(cardFor(ID)))return fail('nobundo-definition-unbound');
 if(!context||ctx.turn%2!==1||source?.cardId!==ID||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId||!integer(t.COST)||!current.currentTag(source,'COST')
  ||!integer(ctx.gold)||ctx.gold<t.COST||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||['EXHAUSTED','HERO_POWER_DISABLED','HERO_POWER_DEACTIVATED','CARDTEXT'].some(k=>Object.hasOwn(t,k)&&!current.currentTag(source,k))
  ||t.CARDTEXT!=null&&t.CARDTEXT!==TEXT||source.cardText!=null&&source.cardText!==TEXT)
  return fail('nobundo-current-source-cost-or-gold-unbound');
 const last=lastSpell(ctx,cardFor);if(!last)return fail('nobundo-latest-confirmed-tavern-cast-unbound');
 const hand=ctx.hand,max=ctx.handMax;
 if(!Array.isArray(hand)||!integer(max)||!max||hand.length>=max||new Set(hand.map(id)).size!==hand.length
  ||hand.some(e=>!integer(id(e))||!id(e)||!e.cardId||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'))
  return fail('nobundo-current-hand-capacity-unbound');
 return {status:'known',expected:{schemaVersion:1,context,sourceEntityId:id(source),sourceCardId:ID,dbfId:DBF,
  owner:ctx.playerId,cost:t.COST,goldBefore:ctx.gold,handMax:max,handBefore:hand.map(knownSpells.handRow).sort((a,b)=>a.id-b.id),
  lastTavernSpell:last,generatedCardId:last.cardId,count:1,arrivals:1,
  scope:'known-copied-identity-only; received-card-price-strength-callbacks-and-next-power-discount-unobserved'}};
}
function optionBound(state,action,{forecastOnly=false}={}){
 const options=state.parser?.options;
 if(!isAction(action)||!untargeted(action)||state.phase!=='recruit'||state.pendingChoice||!options||options.sent
  ||!integer(options.seq)||action.basedOnRevision!==options.seq||!integer(action.optionIndex)
  ||typeof state.parser.optionsCaughtUp==='function'&&!state.parser.optionsCaughtUp())return false;
 if(forecastOnly)return options.list?.some(o=>o.type==='POWER'&&o.entityId===action.entityId&&o.cardId===ID
  &&o.index===action.optionIndex&&['REQ_HAND_NOT_FULL','REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(o.error)
  &&!(o.targets||[]).length&&!(o.subOptions||[]).length)===true;
 return require('../actions').legalActions(state,options).some(a=>isAction(a)&&a.entityId===action.entityId
  &&a.optionIndex===action.optionIndex&&untargeted(a)&&require('../actions').matchesLegalAction(action,a));
}
function buildCandidates({brain,ctx,state,action,durationMs,forecastOnly=false}){
 const boundAction={...action,cardId:action.cardId||state.entities.get(action.entityId)?.cardId,
  basedOnRevision:state.parser?.options?.seq,target:null};
 if(!optionBound(state,boundAction,{forecastOnly}))return [];
 const cardFor=cid=>brain.card(cid),expectedFor=node=>{
  if(node.steps?.some(a=>a.kind==='play'&&cardFor(a.cardId)?.spellSchool==='TAVERN'))return null;
  const source=(node.heroPowers||[]).find(e=>id(e)===boundAction.entityId&&e.cardId===ID),r=inspect(node,source,cardFor);
  return r.status==='known'?r.expected:null;
 };
 // Match the existing reversible-option path: preview only observed capacity
 // or funding relief. The actual successor must bind again; no received card,
 // discount or cast history is fabricated to make the copy possible.
 const blocked=forecastOnly&&state.parser.options.list.find(o=>o.index===boundAction.optionIndex),
  cost=state.entities.get(boundAction.entityId)?.tags?.COST;
 if(blocked&&(blocked.error==='REQ_HAND_NOT_FULL'?ctx.hand.length!==ctx.handMax:!(ctx.gold<cost)))return [];
 const preview=forecastOnly?{...ctx,hand:ctx.hand.length===ctx.handMax?ctx.hand.slice(1):ctx.hand,
  gold:Math.max(ctx.gold,cost)}:ctx,expected=expectedFor(preview);if(!expected)return [];
 const actionFor=node=>{const e=expectedFor(node);return e?{...boundAction,nobundoSpellCopyExpected:e,
  reason:`使用星系投影，复制已确认的「${cardFor(e.generatedCardId)?.name||e.generatedCardId}」；到账后重读费用与效果`}:null;};
 return [{action:{...actionFor(preview),...(forecastOnly?{forecastOnly:true}:{})},cost:expected.cost,utility:0,durationMs,terminal:true,
  ...(forecastOnly?{forecastOnly:true}:{}),
  modelBoundary:'nobundo-copy-requires-source-attributed-hand-arrival',actionForState:actionFor,validate:node=>!!expectedFor(node),
  apply:(draft,node)=>!!expectedFor(node)}];
}
function conditionalOpportunity(expected,ctx,cards){
 // Reuse coin amounts and the shared printed-primary use policy first;
 // composition is a fallback. None assigns received stats or a live target.
 const cid=expected.generatedCardId,c=cards?.getCard?.(cid,false),spec=require('./hand-known-spells').SPECS[cid],
  coinAmount=spec?.kind==='coin'&&c?.dbfId===spec.dbfId&&c.text===spec.text?spec.amount
   :cid==='BG28_810'&&c?.isCoin===true&&c.isBaconPool===true&&c.text==='获得1枚铸币。'?1:null;
 if(integer(coinAmount)&&coinAmount>0)return {value:require('./value-ledger').goldUtility(coinAmount),
  basis:'existing-known-coin-amount-and-gold-utility; conditional-on-actual-received-card-and-cast',unpriced:[]};
 const primary=knownSpells.primaryOpportunity(cid,ctx,cards);if(primary)return primary;
 const value=Math.min(.8,Math.max(0,require('../data/card-behaviors').tavernSpellValueBonus(
  cid,ctx,id=>cards?.getCard?.(id,false)?.races||[])));
 return {value,basis:'existing-tavern-spell-current-composition-prior; copied-card-not-owned-or-cast-yet',
  unpriced:value?[]:[`copied-spell-primary-and-current-use-unpriced:${cid}`]};
}
function pendingEntry(before,candidate,cards){
 const a=candidate.action;if(!isAction(a)||!a.nobundoSpellCopyExpected||candidate.terminal!==true)return null;
 const source=(before.heroPowers||[]).find(e=>id(e)===a.entityId&&e.cardId===ID),r=inspect(before,source,cid=>cards?.getCard?.(cid,false));
 if(r.status!=='known'||!equal(r.expected,a.nobundoSpellCopyExpected)||candidate.cost!==r.expected.cost)return null;
 return {...r.expected.context,kind:'nobundo-spell-copy-option',sourceEntityId:a.entityId,sourceCardId:ID,
  expected:r.expected,pendingCount:1,currentGoldGain:0,...conditionalOpportunity(r.expected,before,cards),
  conditions:['observe-source-attributed-copied-spell-in-hand','reobserve-generated-cost-parameters-and-legal-cast-targets',
   'replan-actual-spell-use-before-crediting-primary-or-callback-effects']};
}
function pendingBound(ctx,entry,cards){
 const e=entry.expected,source=(ctx.heroPowers||[]).find(s=>id(s)===entry.sourceEntityId&&s.cardId===ID);
 if(!e||entry.sourceCardId!==ID||entry.sourceEntityId!==e.sourceEntityId||entry.pendingCount!==1
  ||ctx.gold!==e.goldBefore-e.cost||!equal(e.context,runtime.stamp(ctx)))return false;
 const r=inspect({...ctx,gold:e.goldBefore},source,cid=>cards?.getCard?.(cid,false));
 const opportunity=conditionalOpportunity(e,ctx,cards);
 return r.status==='known'&&equal(r.expected,e)&&entry.value===opportunity.value&&entry.basis===opportunity.basis&&equal(entry.unpriced,opportunity.unpriced);
}
function contextFromState(state,cardFor,lastTavernSpell){
 const ctx=runtime.fromState(state,cardFor);
 return ctx?{...ctx,lastTavernSpell:lastSpellFromState(state,lastTavernSpell)}:null;
}
function validateAction(state,action,cardFor,lastTavernSpell){
 if(!isAction(action)||!action.nobundoSpellCopyExpected||!optionBound(state,action))return false;
 const ctx=contextFromState(state,cardFor,lastTavernSpell),r=ctx&&inspect(ctx,ctx.heroPowers.find(e=>id(e)===action.entityId),cardFor);
 return r?.status==='known'&&equal(r.expected,action.nobundoSpellCopyExpected);
}
function capture(state,action,{cardFor,lastTavernSpell}={}){
 const ctx=typeof cardFor==='function'&&contextFromState(state,cardFor,lastTavernSpell),rows=[...state.entities.values()],
  owner=state.humanPlayer?.()?.playerId,raw=state.entities.get(action.entityId),
  source=raw&&(state.currentEntity?.(raw)??raw),r=ctx&&inspect(ctx,source,cardFor);
 return {context:runtime.observedStamp(state),definitionBound:typeof cardFor==='function'&&definitionMatches(cardFor(ID)),
  selection:r?.status==='known'?r.expected:null,optionBound:optionBound(state,action),
  lastTavernSpell:ctx&&lastSpell(ctx,cardFor),gold:ctx?.gold,handMax:ctx?.handMax,pendingChoice:!!state.pendingChoice,
  source:source?structuredClone(source):null,watermark:state.parser?.lineNumber??null,existingIds:rows.map(id),
  hand:rows.filter(e=>e.tags.CONTROLLER===owner&&e.tags.ZONE==='HAND').map(e=>structuredClone(e))};
}
function verify(action,before,after){
 const e=action.nobundoSpellCopyExpected,p=before?.nobundoSpellCopyProof,q=after?.nobundoSpellCopyProof;
 if(!isAction(action)||!untargeted(action)||e?.schemaVersion!==1||e.sourceEntityId!==action.entityId||e.sourceCardId!==ID||e.dbfId!==DBF
  ||e.count!==1||e.arrivals!==1||e.generatedCardId!==e.lastTavernSpell?.cardId||!integer(e.cost)
  ||!equal(p?.context,e.context)||!equal(q?.context,e.context)||!equal(p.selection,e)||!p.optionBound
  ||!equal(p.lastTavernSpell,e.lastTavernSpell)||!equal(q.lastTavernSpell,e.lastTavernSpell)
  ||!p.definitionBound||!q.definitionBound||p.pendingChoice||q.pendingChoice||p.handMax!==e.handMax||q.handMax!==e.handMax
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||!integer(p.gold)||!integer(q.gold)||p.gold!==e.goldBefore||p.gold<e.cost||q.gold!==p.gold-e.cost
  ||[p.source,q.source].some(source=>source?.id!==e.sourceEntityId||source.cardId!==ID||source.tags?.CONTROLLER!==e.owner
   ||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']}))||p.source.tags.COST!==e.cost)return 'unobserved';
 const view=proof=>({handCards:proof.hand.map(row=>({...knownSpells.handRow(row),creator:row.tags.CREATOR}))});
 if(!knownSpells.verifyArrivals(e,p,q,view(p),view(q)))return 'unobserved';
 const arrived=q.hand.find(row=>!p.existingIds.includes(id(row)));
 return arrived&&(arrived.tags.CREATOR_DBID==null||arrived.tags.CREATOR_DBID===DBF)?'confirmed':'unobserved';
}

module.exports={ID,TEXT,definitionMatches,lastSpell,lastSpellFromState,copyTarget,inspect,buildCandidates,conditionalOpportunity,pendingEntry,pendingBound,validateAction,capture,verify};
