'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqDataCastGrowthSource = () => require('../data/cast-growth-source');
const _modDataCardCatalog = require('../data/card-catalog.json');
const { SEASON_15_BUILD } = require('../data/season-card-data');

// Tavern spells become generic SPELL entities in hand. The captured client
// also reports SPELL_SCHOOL=9 and IS_BACON_POOL_SPELL=1 for that same form.
// CARDTYPE=SPELL alone therefore cannot decide which cast triggers fire.
function spellTriggerSource(spell, cardFor = () => null, clientBuild = null) {
  if (!spell || spell.tags?.CARDTYPE === 'MINION') return 'unknown';
  const rawCard = spell.cardId ? cardFor(spell.cardId) : null, card = rawCard?.type ? rawCard : null, tags = spell.tags || {};
  if (card && !['Spell', 'Battleground_spell'].includes(card.type)) return 'unknown';
  if (tags.CARDTYPE === 'BATTLEGROUND_SPELL' || tags.IS_BACON_POOL_SPELL === 1
    || tags.SPELL_SCHOOL === 9 || tags.SPELL_SCHOOL === 'TAVERN') return 'tavern';
  if (spell.cardId === 'BG20_GEM'
    && require('../data/blood-gem-family').bloodbinderGem(spell, clientBuild ?? card?.clientBuild)) return 'tavern';
  // The current market reward applies its keywords without firing Tavern Spell callbacks.
  if (spell.cardId === 'BG37_Giant_889' && card?.clientBuild === SEASON_15_BUILD
    && card.battlegroundsTimewarpCard === 1 && tags.CARDTYPE === 'SPELL' && tags.BACON_TIMEWARPED === 1) return 'ordinary';
  if (card?.type === 'Battleground_spell' || card?.spellSchool === 'TAVERN') return 'tavern';
  if (tags.CARDTYPE === 'SPELL' && card?.set === 'Battlegrounds'
    && card.type === 'Spell') return 'ordinary';
  return 'unknown';
}

function isCurrentTavernOnly(unit, card) {
  const literal=_reqDataCastGrowthSource();
  if(literal.rules[unit.cardId])return literal.isCurrentTavernOnly(unit,card);
  const deity=require('./deity-spell-source'),rule=deity.RULES[unit.cardId];
  return !!rule&&deity.definitionMatches(unit.cardId,card)&&literal.matchesTriggerText(unit,[rule.text]);
}

function hooktailGrowth(unit, cardFor) {
  const literal=_reqDataCastGrowthSource(),rule=literal.rules[unit?.cardId];
  if(rule?.kind!=='hooktail')return null;
  const card=cardFor(unit.cardId),tags=unit.tags||{},golden=unit.cardId.endsWith('_G');
  if(card?.dbfId!=null){
    const attack=_reqDataCurrentScriptSlots().read(unit,1).value,
      health=_reqDataCurrentScriptSlots().read(unit,2).value,repeat=rule.triggers,
      parameters={TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health},valid=n=>Number.isSafeInteger(n)&&n>=0;
    if(!literal.definitionMatches(unit.cardId,card)||![attack,health,attack*repeat,health*repeat].every(valid)
      ||!Number.isSafeInteger(tags.CONTROLLER)||tags.CONTROLLER<=0||!['PLAY','HAND'].includes(tags.ZONE)||tags.CARDTYPE!=='MINION'
      ||!_reqDataCurrentScriptSlots().unused(unit,3)
      ||!literal.currentMatches(unit.cardId,tags.CARDTEXT,parameters)||!literal.currentMatches(unit.cardId,unit.cardText,parameters))return null;
    return {attack:attack*repeat,health:health*repeat,source:{family:'hooktail',entityId:unit.id??unit.entityId,
      cardId:unit.cardId,dbfId:card.dbfId,owner:tags.CONTROLLER,zone:tags.ZONE,ruleText:rule.sourceText,
      attackEach:attack*repeat,healthEach:health*repeat,parameters}};
  }
  // Historical records with no DBF have no current-source authority. Keep their
  // old arithmetic controls separate; a current identity never falls back here.
  if(card?.set!=='Battlegrounds'||card.type!=='Minion'||card.text!==literal.hooktailBranches(unit.cardId)[0]
    ||card.tags?.TAG_SCRIPT_DATA_NUM_1!==1||tags.TAG_SCRIPT_DATA_NUM_2!=null&&tags.TAG_SCRIPT_DATA_NUM_2!==0
    ||tags.TAG_SCRIPT_DATA_NUM_1!=null&&tags.TAG_SCRIPT_DATA_NUM_1!==1)return null;
  return {attack:golden?2:1,health:0};
}

function hooktailAttack(unit,cardFor){const growth=hooktailGrowth(unit,cardFor);return growth?.health===0?growth.attack:null;}
function verifyHooktailSource(source,before,after){
 const golden=source.cardId==='BG27_005_G',normal=source.cardId==='BG27_005',repeat=golden?2:1;
 if(!golden&&!normal||source.dbfId!==(golden?103677:103676)||source.zone!=='PLAY'||!before||!after
  ||[before,after].some(e=>e.id!==source.entityId||e.cardId!==source.cardId||e.controller!==source.owner
    ||e.zone!=='PLAY'||e.cardType!=='MINION'||e.silenced||e.dormant))return false;
 const a=source.parameters?.TAG_SCRIPT_DATA_NUM_1,h=source.parameters?.TAG_SCRIPT_DATA_NUM_2;
 if(![a,h,source.attackEach,source.healthEach].every(n=>Number.isSafeInteger(n)&&n>=0)
   ||source.attackEach!==a*repeat||source.healthEach!==h*repeat)return false;
 const literal=_reqDataCastGrowthSource(),rule=literal.rules[source.cardId];
 if(source.ruleText!==rule.sourceText||[before,after].some(e=>!literal.currentMatches(source.cardId,e.cardText,source.parameters)))return false;
 for(const row of [before,after])for(let n=1;n<=6;n++){
  const key='TAG_SCRIPT_DATA_NUM_'+n,value=n<=2?_reqDataCurrentScriptSlots().captured(row,n):row.scriptData?.[key];
  if(n<=2?value!==source.parameters[key]:value!=null&&(value!==0||_reqDataCurrentScriptSlots().captured(row,n)!==0))return false;
 }
 return true;
}
const tavernSelfHeldIds=new Set(['BG34_110','BG34_110_G']),
 tavernSelfIds=new Set(['BG35_921','BG35_921_G',...tavernSelfHeldIds]),selfText='<b>圣盾</b>。在本局对战中，你每施放一个酒馆法术，便拥有+{0}/+{1}。';
function selfTextMatches(text,attack,health){
 const plain=t=>String(t??'').replace(/<[^>]*>|\s/g,'');
 return text==null||[selfText,selfText.replace('{0}',String(attack)).replace('{1}',String(health))].some(t=>plain(t)===plain(text));
}
const historySelf=require('../data/history-self-scaling');
function tavernSelfDefinitionMatches(cardId,card){
 return tavernSelfIds.has(cardId)&&historySelf.definitionMatches(cardId,card);
}
function tavernSelfParameters(cardId,values,literal=null){
 return tavernSelfIds.has(cardId)?historySelf.parameters(cardId,values,literal):null;
}
function tavernSelfCurrentPair(unit,cardForOrCards){
 return tavernSelfIds.has(unit?.cardId)?historySelf.currentPair(unit,cardForOrCards):null;
}
function currentTavernSelfGrowth(unit,cardFor,owner,cards=null){
 const pair=tavernSelfCurrentPair(unit,cardFor);if(!pair)return null;
 const [attack,health]=pair,c=cardFor(unit.cardId),f=_modDataCardCatalog.records[unit.cardId],t=unit.tags||{},
  slots=_reqDataCurrentScriptSlots(),activity=require('../data/current-activity'),
  complete=cards?.cardsSource?.immutable===true&&!!cards.cardCatalogIdentity&&typeof cards.resolveCardFacts==='function';
 if(!complete&&(attack!==f.printed.scriptSlots[0]||health!==f.printed.scriptSlots[1]))return null;
 const heldWherever=tavernSelfHeldIds.has(unit.cardId);
 if(!Number.isSafeInteger(owner)||t.CONTROLLER!==owner||!(heldWherever?['PLAY','HAND'].includes(t.ZONE):t.ZONE==='PLAY')||t.CARDTYPE!=='MINION'
  ||activity.read(unit,'SILENCED').value!==false||activity.read(unit,'DORMANT').value!==false
  ||!slots.unused(unit,3))return null;
 const api=require('./sdk-end-turn').sdk(cards??cardFor(unit.cardId));
 if(!api.pinned)return null;
 const entity={entityId:unit.id??unit.entityId,cardId:unit.cardId,silenced:false,dormant:false,friendly:true,
  cardText:unit.cardText??t.CARDTEXT,
  ...Object.fromEntries(Array.from({length:6},(_,i)=>['scriptDataNum'+(i+1),slots.read(unit,i+1).value]))},
  hero={friendly:true},old=api.stats.modifyStats;
 let gain=null;
 if(heldWherever){
  // This original direct-stat spawn operation is also the owned source's
  // single-event arithmetic; the explicit increment never replays history.
  Object.assign(entity,{attack:0,maxAttack:0,health:1,maxHealth:1});hero.globalInfo={};
  try{api.mappings[unit.cardId].onSpawned(entity,{hero,board:[entity],applyAttackAuras:true,applyHealthAuras:true,
   recruitTavernSpellIncrement:true,gameState:{allCards:complete?cards:null,phase:'recruit'}});
   if(entity.attack!==attack||entity.health-1!==health)return null;
   gain={attack:entity.attack,health:entity.health-1};
  }catch{return null;}
 }else{
  // Existing board-only sources retain their original cast callback.
  api.stats.modifyStats=(target,source,a,h)=>{
   if(target!==entity||source!==entity||gain||a!==attack||h!==health)throw Error('tavern-self-primary-unbound');
   gain={attack:a,health:h};
  };
  try{api.mappings[unit.cardId].onTavernSpellCast(entity,{source:hero,hero,board:[entity],
   gameState:{allCards:complete?cards:null,phase:'recruit'}});}
  catch{return null;}finally{api.stats.modifyStats=old;}
 }
 return gain?{...gain,source:{family:'tavern-self-scaling',entityId:entity.entityId,cardId:unit.cardId,dbfId:c.dbfId,owner,
  zone:t.ZONE,attackEach:gain.attack,healthEach:gain.health,parameters:{TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health},
  scope:heldWherever?'current-owned-aura-increment-only':'current-board-aura-increment-only',engine:'1.1.773',reference:'3.0.218'}}:null;
}
function verifyTavernSelfSource(source,before,after,owner){
 const heldWherever=tavernSelfHeldIds.has(source?.cardId);
 if(!tavernSelfIds.has(source?.cardId)||source.owner!==owner||!(heldWherever?['PLAY','HAND'].includes(source.zone):source.zone==='PLAY')
  ||source.scope!==(heldWherever?'current-owned-aura-increment-only':'current-board-aura-increment-only')
  ||source.engine!=='1.1.773'||source.reference!=='3.0.218')return false;
 const f=_modDataCardCatalog.records[source.cardId],a=source.parameters?.TAG_SCRIPT_DATA_NUM_1,
  h=source.parameters?.TAG_SCRIPT_DATA_NUM_2,slots=_reqDataCurrentScriptSlots();
 if(!tavernSelfParameters(source.cardId,[a,h])||source.dbfId!==f.identity.dbfId||source.attackEach!==a||source.healthEach!==h)return false;
 return [before,after].every(e=>e?.id===source.entityId&&e.cardId===source.cardId&&e.controller===owner&&e.zone===source.zone
  &&e.cardType==='MINION'&&!e.silenced&&!e.dormant&&slots.captured(e,1)===a&&slots.captured(e,2)===h
  &&slots.unusedCaptured(e,3)&&(heldWherever?!!historySelf.parameters(source.cardId,[a,h],e.cardText):selfTextMatches(e.cardText,a,h)));
}

const jungleKingIds=new Set(['BG34_PreMadeChamp_004','BG34_PreMadeChamp_004_G']);
function jungleKingPair(unit,owner,cardFor){
 const card=jungleKingIds.has(unit?.cardId)&&cardFor(unit.cardId);
 if(!card||unit.tags?.CONTROLLER!==owner||unit.tags.ZONE!=='PLAY'||unit.tags.CARDTYPE!=='MINION')return null;
 const facts=_modDataCardCatalog.records[unit.cardId];
 if(card.dbfId!==facts.identity.dbfId||card.text!==facts.printed.templateText)return null;
 const slots=_reqDataCurrentScriptSlots(),attack=slots.read(unit,1).value,health=slots.read(unit,2).value;
 return attack===null||health===null?null:{attack,health};
}

function projectJungleKingCast(state,unit,cardFor,source){
 const pair=jungleKingPair(unit,state.playerId,cardFor);
 if(!pair||source==='unknown')return null;
 const actor={cardId:unit.cardId,scriptDataNum1:pair.attack,scriptDataNum2:pair.health};
 // The pinned card text says any spell. The SDK hook provides the amount
 // for both known spell kinds and does not read the spell itself.
 require('./sdk-end-turn').sdk(state).mappings[unit.cardId].afterTavernSpellCast(actor);
 const {scriptDataNum1,scriptDataNum2}=actor;
 return {...state,board:state.board.map(e=>e!==unit?e:{...e,scriptDataNum1,scriptDataNum2,
  tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:scriptDataNum1,TAG_SCRIPT_DATA_NUM_2:scriptDataNum2}})};
}

module.exports = { spellTriggerSource, isCurrentTavernOnly,hooktailAttack,hooktailGrowth,verifyHooktailSource,tavernSelfIds,tavernSelfHeldIds,tavernSelfDefinitionMatches,
 tavernSelfParameters,tavernSelfCurrentPair,currentTavernSelfGrowth,verifyTavernSelfSource,jungleKingIds,jungleKingPair,projectJungleKingCast };
