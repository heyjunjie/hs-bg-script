'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqDataBranchTemplate = () => require('../data/branch-template');
const contract=require('../data/client-card-text-contracts.json').records.find(r=>r.cardId==='EBG_Spell_014');
function invocationRule(dbfId,amount,tier,keyword,name){
 return {dbfId,tier,keyword,printedSlots:[amount,amount,null,null,null,null],
  sourceText:`使一个随从获得+{0}/+{1}。如果该随从是元素，还会使其获得直到下回合的<b>${name}</b>。`};
}
const INVOCATIONS={
 BG37_890:invocationRule(135222,6,5,'DIVINE_SHIELD','圣盾'),
 BG37_891:invocationRule(135223,3,2,'TAUNT','嘲讽'),
 BG37_892:invocationRule(135224,4,3,'REBORN','复生'),
 BG37_893:invocationRule(135225,5,4,'WINDFURY','风怒'),
};
function invocationCard(state,cardId){
 if(!INVOCATIONS[cardId])return null;
 return require('../data/season-card-data').seasonCardData(state.game?.clientBuild??state.clientBuild)?.card(cardId)??null;
}
const RULES={...require('../data/tavern-spell-mechanisms.json').rules,
 ...INVOCATIONS,
 BG35_910:{dbfId:130310,sourceText:'使一个随从获得+{0}/+{1}。<i>（在本回合中，你每使用过一张元素牌都会提升！）</i>',printedSlots:[4,4,null,null,null,null]},
 BG35_911:{dbfId:130311,sourceText:'使一个友方元素获得酒馆中生命值最高的随从的一半\n属性值。',printedSlots:[null,null,null,null,null,null]},
 BG28_885:{dbfId:105269,sourceText:'使一个随从获得等同于你当前等级的属性值。',printedSlots:[null,null,null,null,null,null]},
 EBG_Spell_014:{dbfId:100596,sourceText:contract.template,printedSlots:[4,0,null,null,null,null]}};
const IDS=new Set(['BG32_337','BG32_815','BG28_966','BG28_886','BG35_910','BG35_911','BG36_246','BG28_169','BG34_990','BG35_922','BG36_883','BG28_885','BG28_168','BG28_897','BG36_624','BG36_301t','BG36_371','BG33_811','BG33_812','BG35_951','BG33_813','BG28_845','BG28_888','BG34_272','BG35_912','BG28_520','BG28_825','BG28_503','EBG_Spell_014',...Object.keys(INVOCATIONS)]);
const nativeStats={BG36_246:'dragon-shield',BG28_169:'board-twice',BG34_990:'golden-extra',BG35_922:'naga-extra',BG32_815:'naga-repeat'};
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function tavernHalfSelection(state){
 const current=_reqDataCurrentVisibleState(),rows=(state.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION'),
  reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(!rows.length||!integer(state.botPlayerId)||state.botPlayerId<=0
  ||rows.some(e=>!integer(e.id??e.entityId)||(e.id??e.entityId)<=0||!e.cardId
   ||e.tags.CONTROLLER!==state.botPlayerId||e.tags.ZONE!=='PLAY'
   ||![e.tags.ATK,e.tags.HEALTH].every(integer)
   ||!['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH'].every(key=>current.currentTag(e,key))))
  return reject('tavern-stats-incomplete');
 const roster=rows.map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,
   attack:e.tags.ATK,health:e.tags.HEALTH})).sort((a,b)=>a.entityId-b.entityId),
  highest=Math.max(...roster.map(e=>e.health)),selected=roster.filter(e=>e.health===highest),
  attack=Math.floor(selected[0].attack/2);
 if(selected.some(e=>Math.floor(e.attack/2)!==attack))return reject('highest-health-tie');
 return {schema:'tavern-half-selection/v1',status:'bound',owner:state.botPlayerId,roster,
  selected:selected.length===1?selected[0]:null,...(selected.length>1?{eligible:selected}:{}),
  attack,health:Math.floor(highest/2)};
}
function nativeRecipientRoster(ctx,cardFor,cardId='BG36_246',targetId=null){
 if(cardId==='BG32_815'){
  const zone=(ctx.board||[]).some(e=>(e.id??e.entityId)===targetId)?'board':'shop',
   e=(ctx[zone]||[]).find(e=>(e.id??e.entityId)===targetId);
  if(!e)return null;
  const c=cardFor(e.cardId),t=e.tags||{},current=_reqDataCurrentVisibleState(),activity=require('../data/current-activity'),
   dormant=activity.read(e,'DORMANT').value,silenced=activity.read(e,'SILENCED').value,
   effective=require('../data/current-effective-races').read(e,ctx,cardFor);
  if(c?.id!==e.cardId||c.dbfId!==require('../data/card-catalog.json').records[e.cardId]?.identity.dbfId
   ||!require('./copy-eligibility').battlegroundMinionDefinition(c)||!effective
   ||t.CONTROLLER!==(zone==='shop'?ctx.botPlayerId:ctx.playerId)||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
   ||![t.ATK,t.HEALTH].every(integer)||t.HEALTH<=0||dormant!==false||silenced===null
   ||['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH'].some(k=>!current.currentTag(e,k)))return null;
  return [{entityId:targetId,cardId:e.cardId,controller:t.CONTROLLER,zone,races:effective.races,modifier:effective.modifier,dormant,silenced}];
 }
 if(['BG28_169','BG34_990'].includes(cardId)){
  // These primaries do not select by tribe or shield. Golden Rush uses the
  // SDK's card identity, so an observed golden form must agree with that ID.
  const current=_reqDataCurrentVisibleState(),activity=require('../data/current-activity'),
   eligibility=require('./copy-eligibility'),catalog=require('../data/card-catalog.json').records,rows=[];
  for(const e of ctx.board||[]){const c=cardFor(e.cardId),t=e.tags||{},entityId=e.id??e.entityId,
    dormant=activity.read(e,'DORMANT').value,silenced=activity.read(e,'SILENCED').value;
   if(c?.id!==e.cardId||c.dbfId!==catalog[e.cardId]?.identity.dbfId||!eligibility.battlegroundMinionDefinition(c)
    ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'||![t.ATK,t.HEALTH].every(integer)||t.HEALTH<=0
    ||['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH'].some(k=>!current.currentTag(e,k))||dormant!==false||silenced===null)return null;
   const golden=cardId==='BG34_990'?!!_reqSdkEndTurn().sdk().utils.isGolden(e.cardId,{getCard:cardFor}):null;
   if(cardId==='BG34_990'&&eligibility.copyEligibility(e,cardFor).golden!==golden)return null;
   rows.push({entityId,cardId:e.cardId,controller:t.CONTROLLER,dormant,silenced,...(golden===null?{}:{golden})});
  }
  return rows;
 }
 const rows=require('./tribal-primary-spells').recipients(ctx,cardFor);if(!rows)return null;
 if(cardId==='BG35_922')return rows;
 return rows.map(row=>{const e=ctx.board.find(e=>e.id===row.entityId),t=e.tags,current=_reqDataCurrentVisibleState(),value=t.DIVINE_SHIELD;
  if(Object.hasOwn(t,'DIVINE_SHIELD')&&(!integer(value)&&typeof value!=='boolean'||!current.currentTag(e,'DIVINE_SHIELD')))return null;
  return {entityId:row.entityId,cardId:row.cardId,controller:row.controller,races:row.races,modifier:row.modifier,
   dormant:row.dormant,silenced:row.silenced,divineShield:require('../data/observed-values').present(value)};
 }).reduce((out,row)=>out&&row?[...out,row]:null,[]);
}
function projectNative(ctx,effect,targetId,spell,cardFor,cards){
 const source=effect.nativeTavernPrimarySource;
 if(!nativeStats[source?.cardId]||(source.cardId==='BG32_815'?targetId!==source.nativeTarget?.entityId:targetId!=null))return {status:'observation-boundary',reasons:['native-tavern-primary-source-unbound']};
 const draft=require('./state-semantics').makeSearchState(ctx,{shareLiveObservations:true}),r=_reqSdkEndTurn().project(draft,spell,
  {cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,
   primaryTavernSpell:{pair:[effect.attack,effect.health],...(['BG35_922','BG36_246'].includes(source.cardId)?{currentBoardTribes:source.nativeRecipients}:{}),
    ...(source.nativeTarget?{targetId,targetZone:source.nativeTarget.zone==='shop'?'SHOP':'BOARD',currentTribes:source.nativeTarget.races}:{})}});
 return r.status==='modeled'?{status:'deterministic',nextState:draft,implementation:r.implementation,
  events:r.events.map(e=>require('./stat-attachment-receipt').primaryEvent(
   {...e,kind:e.zone==='hand'?'permanent-hand-stats':'permanent-stats',trigger:'native-tavern-primary'},spell))}
  :{status:'observation-boundary',reasons:[r.reason??'native-tavern-primary-unobserved']};
}
function currentSource(ctx,spell){
 const quality=ctx.flags?.tavernSpellQualityProjections?.[spell?.id??spell?.entityId];
 if(quality?.branchRequiresObservation)return null;
 const p=ctx.flags?.spellParameterProjections?.[spell?.id??spell?.entityId];
 if(spell?.cardId!=='BG35_910'||!p)return spell;
 const slots=_reqDataCurrentScriptSlots(),base=[slots.read(spell,1).value,slots.read(spell,2).value];
 if(p.unknown||p.cardId!==spell.cardId||p.owner!==ctx.playerId||base.some((n,i)=>!integer(n)||n!==p.base[i])
  ||!currentTextMatches(RULES.BG35_910,spell.cardId,spell.tags.CARDTEXT,...base)
  ||!currentTextMatches(RULES.BG35_910,spell.cardId,spell.cardText,...base))return null;
 return {...spell,...(spell.cardText!=null?{cardText:RULES.BG35_910.sourceText}:{}),tags:{...spell.tags,
  TAG_SCRIPT_DATA_NUM_1:base[0]+p.delta,TAG_SCRIPT_DATA_NUM_2:base[1]+p.delta,
  ...(spell.tags.CARDTEXT!=null?{CARDTEXT:RULES.BG35_910.sourceText}:{})}};
}
function projectFamilyPlay(node,draft,candidate,cards){
 if(candidate.action?.kind!=='play')return;
 const played=node.hand.find(e=>(e.id??e.entityId)===candidate.action.entityId&&e.tags?.CARDTYPE==='MINION');
 if(!played)return;
 const spells=draft.hand.filter(e=>e.cardId==='BG35_910');if(!spells.length)return;
 const types=require('../data/current-effective-races').read(played,node,id=>cards?.getCard?.(id,false));
 if(types&&!types.races.some(r=>r==='ELEMENTAL'||r==='ALL'))return;
 const next={...draft.flags?.spellParameterProjections},slots=_reqDataCurrentScriptSlots();
 for(const e of spells){const id=e.id??e.entityId,old=next[id];
  next[id]={cardId:e.cardId,owner:node.playerId,base:old?.base??[slots.read(e,1).value,slots.read(e,2).value],
   delta:(old?.delta??0)+1,...(!types||old?.unknown?{unknown:true}:{})};
 }
 draft.flags={...draft.flags,spellParameterProjections:next};
}
// Current hand slots already include the old player quality. Apply only the
// newly modeled delta, including a preceding Flame family projection, and
// keep the observed input node unchanged. Fresh input still uses real slots.
function spellQualityRule(ctx, spell, cardFor){
 const id=spell.cardId;
 if(['BG31_881','BG31_886'].includes(id)&&require('./quilboar-cycle').rule(spell,cardFor,ctx))
  return {sourceText:cardFor(id).text};
 if(IDS.has(id)&&primaryDefinitionMatches(id,INVOCATIONS[id]?invocationCard(ctx,id):cardFor(id)))return RULES[id];
 return ctx.mode==='solo'&&require('../data/season-card-data').seasonCardData(ctx.clientBuild??ctx.game?.clientBuild)
  ?require('./spell-runtime-context').season15HeldSpells().qualityRule(ctx,spell,cardFor):null;
}
function projectQualityChange(draft,delta,cardFor,discardedSpell=null){
 const attack=delta.TavernSpellAttackBuff??0,health=delta.TavernSpellHealthBuff??0;
 if(!(attack||health))return;
 const known=require('./global-info-state').select(draft),relative={...draft.flags?.tavernSpellQualityRelative};
 for(const [key,value]of Object.entries({TavernSpellAttackBuff:attack,TavernSpellHealthBuff:health}))
  if(value&&!integer(known?.[key]))relative[key]=(relative[key]??0)+value;
 const pending={...draft.flags?.spellParameterProjections},history={...draft.flags?.tavernSpellQualityProjections};
 const advance=e=>{
  const rule=spellQualityRule(draft,e,cardFor);
  if(!rule)return e;
  if(e.cardId==='BG28_885'){
   history[e.id??e.entityId]={cardId:e.cardId,owner:draft.playerId,currentTier:true,basis:'current modeled additive player quality'};
   return e;
  }
  const source=currentSource(draft,e),slots=_reqDataCurrentScriptSlots(),a=source&&slots.read(source,1).value,h=source&&slots.read(source,2).value;
  if(!integer(a)||!integer(h))return e;
  const id=e.id??e.entityId;
  const future=['BG36_883','BG31_886'].includes(e.cardId)?[slots.read(source,3).value,slots.read(source,4).value]:null,
   futureTags=future&&future.every(integer)?{TAG_SCRIPT_DATA_NUM_3:future[0]+attack,TAG_SCRIPT_DATA_NUM_4:future[1]+health}:{};
  const branch=e.cardId==='EBG_Spell_014'?_reqDataBranchTemplate().resolveEntity(cardFor(e.cardId),source,source.tags.CONTROLLER):null;
  delete pending[id];history[id]={cardId:e.cardId,owner:draft.playerId,before:[a,h],after:[a+attack,h+health],basis:'current modeled additive player quality',
   ...(e.cardId==='EBG_Spell_014'&&health&&(!branch||!branch.hasHealthAxis)?{branchRequiresObservation:true}:{})};
  return {...e,...(e.cardText!=null?{cardText:rule.sourceText}:{}),tags:{...e.tags,
   TAG_SCRIPT_DATA_NUM_1:a+attack,TAG_SCRIPT_DATA_NUM_2:h+health,...futureTags,...(e.tags.CARDTEXT!=null?{CARDTEXT:rule.sourceText}:{})}};
 };
 draft.hand=draft.hand.map(advance);
 // Quality changes the visible offer before purchase. The buy transition
 // moves this same shop entity into HAND with its updated parameters.
 if(draft.shop?.length)draft.shop=draft.shop.map(e=>e.tags?.ZONE==='PLAY'&&e.tags.CONTROLLER===draft.botPlayerId
  &&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)?advance(e):e);
 const projectedDiscard=discardedSpell&&advance(discardedSpell);
 draft.flags={...draft.flags,spellParameterProjections:pending,tavernSpellQualityProjections:history,tavernSpellQualityRelative:relative};
 return projectedDiscard;
}
function currentTierPrimary(state){
 const tier=state?.tier;
 if(!Number.isSafeInteger(tier)||tier<1||tier>7)return null;
 const globals=require('./global-info-state').select(state),attack=integer(globals?.TavernSpellAttackBuff)?globals.TavernSpellAttackBuff:null,
  health=integer(globals?.TavernSpellHealthBuff)?globals.TavernSpellHealthBuff:null,
  relative=state.flags?.tavernSpellQualityRelative??{},
  modeledDelta={attack:attack===null?(relative.TavernSpellAttackBuff??0):0,health:health===null?(relative.TavernSpellHealthBuff??0):0},
  quality={attack,health,known:attack!==null&&health!==null,...(modeledDelta.attack||modeledDelta.health?{modeledDelta}:{})},
  primary=_reqSdkEndTurn().sdk().utils.withTavernSpellStatBuff({globalInfo:{
   TavernSpellAttackBuff:attack??modeledDelta.attack,TavernSpellHealthBuff:health??modeledDelta.health}},tier,tier);
 return {...primary,currentTier:tier,quality,scope:quality.known?'current-tier-and-known-player-quality':'known-current-tier-prefix; missing quality remains unknown'};
}
function captureCurrentTierPrimary(state){const me=state.snapshot?.()?.me;return me?currentTierPrimary({...me,tier:me.hero?.tier}):null;}
function withCurrentTier(profile,state){
 if(profile?.effect?.spellcraftTierMultiplier)return require('../data/current-spellcraft').withCurrentTier(profile,state);
 if(!profile?.effect?.currentTierStats)return profile;
 const primary=currentTierPrimary(state);if(!primary)return {...profile,executionReady:false};
 return {...profile,effect:{...profile.effect,attack:primary.attack,health:primary.health,currentTierQuality:primary.quality}};
}
function currentTextMatches(rule,cardId,text,a,h,parameters={}){
 if(cardId==='BG36_883'){
  if(text==null||text===rule.sourceText)return true;
  const values={TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h,...parameters},escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),
   pattern=rule.sourceText.split(/(\{[0-3]\})/).map(part=>{const m=part.match(/^\{([0-3])\}$/);if(!m)return escape(part);
    const index=Number(m[1])+1,value=values['TAG_SCRIPT_DATA_NUM_'+index];return integer(value)?String(value):index>=3?'[0-9]+':escape(part);}).join('');
  return new RegExp('^'+pattern+'$').test(text);
 }
 const template=rule.sourceText,rendered=template.replaceAll('{0}',String(a)).replaceAll('{1}',String(h)),allowed=[template,rendered];
 if(['BG33_811','BG33_812'].includes(cardId)){
  const branches=rendered.split('@');allowed.push(branches[1]);
  if(cardId==='BG33_811'?a===0:h===0)allowed.push(branches[0]);
 }
 if(cardId==='EBG_Spell_014')allowed.push(...rendered.split('@'));
 if(cardId==='BG28_503'){
  allowed.push(template.split('@')[1],rendered.split('@')[1]);
  if(a===0)allowed.push(template.split('@')[0],rendered.split('@')[0]);
  return text==null||allowed.some(value=>value.replace(/\s/g,'')===text.replace(/\s/g,''));
 }
 return text==null||allowed.includes(text);
}
function primaryDefinitionMatches(cardId,c){
 const rule=RULES[cardId];
 if(!IDS.has(cardId)||c?.id!==cardId||c.dbfId!==rule.dbfId||c.type!=='Battleground_spell'||c.set!=='Battlegrounds'
  ||c.text!==rule.sourceText||c.tags?.CARDTEXT!=null&&c.tags.CARDTEXT!==rule.sourceText
  ||!rule.printedSlots.every((n,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===n
   &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===n)))return false;
 if(cardId==='BG35_912')return require('./eonar-native').definitionMatches(c);
 if(['BG28_888','BG34_272'].includes(cardId))return require('./tribal-primary-spells').definitionMatches(cardId,c);
 if(cardId==='BG28_845')return require('./nature-blessing').definitionMatches(c);
 if(INVOCATIONS[cardId])return c.cost===1&&c.techLevel===rule.tier&&c.otherTags?.includes('TARGETS_MINION')===true;
 return true;
}
function inspectPrimarySpell(state,effect,spell,cardFor,{legacyArithmeticOnly=false,targetId=null}={}){
 if(!IDS.has(spell?.cardId))return {status:'not-applicable'};
 spell=currentSource(state,spell);
 if(!spell)return {status:'observation-boundary',reasons:['current-turn-spell-parameters-require-observation']};
 const invocation=INVOCATIONS[spell.cardId],
  c=invocation?invocationCard(state,spell.cardId):cardFor(spell.cardId),rule=RULES[spell.cardId];
 if(invocation&&!c)return {status:'observation-boundary',reasons:['elemental-invocation-client-build-unobserved']};
 // Explicit historical test/caller records without a dbf have no current
 // source attestation. Keep that arithmetic compatibility path separate.
 if(c?.dbfId==null)return legacyArithmeticOnly?{status:'legacy-unbound'}:
  {status:'observation-boundary',reasons:['primary-tavern-spell-current-identity-unobserved']};
 const reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(!primaryDefinitionMatches(spell.cardId,c))
  return reject('primary-tavern-spell-rule-unbound');
 if(spell.cardId==='BG35_911'){
  const tags=spell.tags||{},selection=tavernHalfSelection(state),current=_reqDataCurrentVisibleState();
  if(!integer(state.playerId)||state.playerId<=0||tags.CONTROLLER!==state.playerId||tags.ZONE!=='HAND'
   ||!['SPELL','BATTLEGROUND_SPELL'].includes(tags.CARDTYPE)||!_reqDataCurrentScriptSlots().unused(spell)
   ||!['CONTROLLER','ZONE','CARDTYPE','CARDTEXT'].every(key=>!Object.hasOwn(tags,key)||current.currentTag(spell,key)))
   return reject('primary-tavern-spell-current-source-unobserved');
  if(effect?.kind!=='tavern-half-stats'||effect.duration!=='permanent')return reject('primary-tavern-spell-effect-parameters-changed');
  if(!currentTextMatches(rule,spell.cardId,tags.CARDTEXT)||!currentTextMatches(rule,spell.cardId,spell.cardText))
   return reject('primary-tavern-spell-current-text-changed');
  if(selection.status!=='bound')return selection;
  return {status:'bound',source:{family:'tavern-spell-primary',entityId:spell.id??spell.entityId,cardId:spell.cardId,
   dbfId:c.dbfId,owner:state.playerId,ruleText:rule.sourceText,parameters:{},effectKind:'tavern-half-stats',
   attack:selection.attack,health:selection.health,tavernHalfSelection:selection}};
 }
 const tierBased=spell.cardId==='BG28_885',tierPrimary=tierBased?currentTierPrimary(state):null,bread=spell.cardId==='BG36_883',tags=spell.tags||{},a=tierBased?tierPrimary?.attack:_reqDataCurrentScriptSlots().read(spell,1).value,h=tierBased?tierPrimary?.health:_reqDataCurrentScriptSlots().read(spell,2).value,
  kind=['BG28_825','BG28_503'].includes(spell.cardId)?'stats-and-keyword':spell.cardId==='BG28_520'?'stats-and-toggle-keyword':spell.cardId==='BG36_371'?'stats-deity':spell.cardId==='BG28_966'?'current-shop-stats':spell.cardId==='BG28_886'?'persistent-all-shop-stats':spell.cardId==='BG35_912'?'persistent-shop-race-stats':['BG28_888','BG34_272'].includes(spell.cardId)?'tribal-current-stats':spell.cardId==='BG28_845'?'tribe-current-minions-stats':['BG33_811','BG33_812','BG35_951'].includes(spell.cardId)?'stats-four-friendly':
   spell.cardId==='BG33_813'?'stats-leftmost-friendly':['BG36_246','BG28_169','BG34_990','BG35_922','BG28_168','BG36_301t'].includes(spell.cardId)?'stats-all-friendly':'stats';
 if(!integer(state.playerId)||state.playerId<=0||tags.CONTROLLER!==state.playerId||tags.ZONE!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(tags.CARDTYPE)||![a,h].every(integer)
  ||tierBased&&(state.tier<1||state.tier>7)
  ||!_reqDataCurrentScriptSlots().unused(spell,tierBased?1:bread?5:spell.cardId==='BG32_337'?4:3))
  return reject('primary-tavern-spell-current-source-unobserved');
 if(spell.cardId==='BG33_813'&&(tags.BACON_BOUNTY!==1||c.tags?.BACON_BOUNTY!==1))return reject('primary-current-bounty-mark-unobserved');
 const branch=spell.cardId==='EBG_Spell_014'?_reqDataBranchTemplate().resolveEntity(c,spell,state.playerId):null,
  stewCounter=spell.cardId==='BG32_337'?_reqDataCurrentScriptSlots().read(spell,3).value:null,
  health=spell.cardId==='EBG_Spell_014'&&branch&&!branch.hasHealthAxis?0:h,
  conditionalParameters=bread?Object.fromEntries([3,4].flatMap(n=>{const value=_reqDataCurrentScriptSlots().read(spell,n).value;
   return integer(value)?[['TAG_SCRIPT_DATA_NUM_'+n,value]]:[];})):{};
 if(spell.cardId==='EBG_Spell_014'&&!branch)return reject('primary-tavern-spell-branch-unbound');
 const nativeRecipients=nativeStats[spell.cardId]?nativeRecipientRoster(state,cardFor,spell.cardId,targetId):null;
 if(nativeStats[spell.cardId]&&(!nativeRecipients||effect?.nativeTavernStats!==nativeStats[spell.cardId]))return reject('native-tavern-primary-current-recipients-unobserved');
 if(effect?.kind!==kind||effect.duration!=='permanent'||effect.attack!==a||effect.health!==health
  ||['BG28_520','BG28_825','BG28_503'].includes(spell.cardId)&&effect.keyword!=='TAUNT'
  ||INVOCATIONS[spell.cardId]&&(effect.conditionalKeyword?.keyword!==rule.keyword
   ||effect.conditionalKeyword.race!=='ELEMENTAL'||effect.conditionalKeyword.duration!=='until-next-turn'))
  return reject('primary-tavern-spell-effect-parameters-changed');
 if(!['CONTROLLER','ZONE','CARDTYPE','CARDTEXT'].every(k=>!Object.hasOwn(tags,k)||_reqDataCurrentVisibleState().currentTag(spell,k))
  ||!currentTextMatches(rule,spell.cardId,tags.CARDTEXT,a,h,conditionalParameters)||!currentTextMatches(rule,spell.cardId,spell.cardText,a,h,conditionalParameters))
  return reject('primary-tavern-spell-current-text-changed');
 return {status:'bound',source:{family:'tavern-spell-primary',entityId:spell.id??spell.entityId,cardId:spell.cardId,
  dbfId:c.dbfId,owner:state.playerId,ruleText:rule.sourceText,parameters:tierBased?{}:{TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h,...(stewCounter!=null?{TAG_SCRIPT_DATA_NUM_3:stewCounter}:{}),...conditionalParameters},
  ...(bread?{conditionalNextTurn:{condition:'win-next-combat',attack:conditionalParameters.TAG_SCRIPT_DATA_NUM_3??null,
   health:conditionalParameters.TAG_SCRIPT_DATA_NUM_4??null,realized:false,scope:'current conditional amounts only; no predicted win or immediate credit'}}:{}),
  ...(tierBased?{currentTier:state.tier,currentTierQuality:tierPrimary.quality}:{}),
  ...(nativeRecipients?{nativeRecipients}:{}),
  ...(spell.cardId==='BG32_815'?{nativeTarget:structuredClone(nativeRecipients[0])}:{}),
  effectKind:kind,attack:a,health,...(['BG28_520','BG28_825','BG28_503'].includes(spell.cardId)?{keyword:'TAUNT'}:{}),...(branch?{branchBinding:{index:branch.index,builderType:40,hasHealthAxis:branch.hasHealthAxis}}:{})}};
}
function verifyPrimarySpellSource(source,before,after,beforeQuality=null){
 const rule=RULES[source.cardId];
 if(!IDS.has(source.cardId)||source.dbfId!==rule?.dbfId||source.ruleText!==rule.sourceText
  ||!before||!after||before.id!==source.entityId||after.id!==before.id||before.cardId!==source.cardId||after.cardId!==source.cardId
  ||before.controller!==source.owner||after.controller!==source.owner||before.zone!=='HAND'
  ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(after.zone)
  ||[before,after].some(e=>!['SPELL','BATTLEGROUND_SPELL'].includes(e.cardType)))return false;
 if(source.cardId==='BG28_885')return Number.isSafeInteger(source.currentTier)&&source.currentTier>=1&&source.currentTier<=7
  &&source.effectKind==='stats'&&before.currentTierPrimary?.currentTier===source.currentTier
  &&source.attack===before.currentTierPrimary.attack&&source.health===before.currentTierPrimary.health
  &&require('node:util').isDeepStrictEqual(source.currentTierQuality,before.currentTierPrimary.quality)
  &&[before,after].every(e=>currentTextMatches(rule,source.cardId,e.cardText)
    &&_reqDataCurrentScriptSlots().unusedCaptured(e));
 if(source.cardId==='BG35_911')return source.effectKind==='tavern-half-stats'
  &&source.tavernHalfSelection?.status==='bound'
  &&require('node:util').isDeepStrictEqual(source.tavernHalfSelection,before.tavernHalfSelection)
  &&source.attack===source.tavernHalfSelection.attack&&source.health===source.tavernHalfSelection.health
  &&[before,after].every(e=>currentTextMatches(rule,source.cardId,e.cardText)
   &&_reqDataCurrentScriptSlots().unusedCaptured(e));
 for(let i=1;i<=6;i++){const k='TAG_SCRIPT_DATA_NUM_'+i,n=i<=2||source.cardId==='BG36_883'&&i<=4?_reqDataCurrentScriptSlots().captured(before,i):before.scriptData?.[k];
  if(source.cardId==='BG32_337'&&i===3){if(_reqDataCurrentScriptSlots().captured(before,i)!==(source.parameters?.[k]??null))return false;continue;}
  if(source.cardId==='BG36_883'&&[3,4].includes(i)){if(n!==(source.parameters?.[k]??null))return false;continue;}
  if(i<=2?!integer(n)||n!==(beforeQuality?.[i-1]??source.parameters?.[k])
   :n!=null&&(n!==0||_reqDataCurrentScriptSlots().captured(before,i)!==0))return false;
 }
 if(!currentTextMatches(rule,source.cardId,before.cardText,beforeQuality?.[0]??source.attack,beforeQuality?.[1]??source.health,source.parameters)
  ||!currentTextMatches(rule,source.cardId,after.cardText,source.attack,source.health,source.parameters))return false;
 if(source.cardId==='EBG_Spell_014'){
  const r=[before,after].map(e=>_reqDataBranchTemplate().captured(e,source.owner));
  if(r.some(e=>!e||e.builderType!==40||e.index!==source.branchBinding?.index||e.hasHealthAxis!==source.branchBinding?.hasHealthAxis))return false;
 }
 if(source.cardId==='BG28_520'&&(source.effectKind!=='stats-and-toggle-keyword'||source.keyword!=='TAUNT'))return false;
 if(['BG28_825','BG28_503'].includes(source.cardId)&&(source.effectKind!=='stats-and-keyword'||source.keyword!=='TAUNT'))return false;
 return source.attack===source.parameters.TAG_SCRIPT_DATA_NUM_1
  &&source.health===(source.cardId==='EBG_Spell_014'&&!source.branchBinding?.hasHealthAxis?0:source.parameters.TAG_SCRIPT_DATA_NUM_2);
}
function projectSludgeGrowth(result,spell,effect,cardFor){
 if(!result.nextState||!primaryDefinitionMatches(spell.cardId,cardFor(spell.cardId)))return result;
 const marker='BG36_301te',definition=cardFor(marker);
 if(definition?.id!==marker||definition.dbfId!==134777||definition.type!=='Enchantment'
  ||definition.text!=='+{0}/+{1}。')return result;
 const recipients=new Set(result.events.filter(e=>e.kind==='permanent-stats').map(e=>e.targetId));
 const board=result.nextState.board.map(target=>{
  const id=target.id??target.entityId,marks=target.enchantments;
  if(!recipients.has(id)||!Array.isArray(marks))return target;
  const existing=marks.filter(e=>e.cardId===marker);
  // A triple can preserve two copies of this attachment from the same spell.
  // The client advances the last attached copy and retains the older balance.
  if(existing.length>1&&!existing.every(e=>integer(e.sourceTags?.COPIED_FROM_ENTITY_ID)
   &&e.originEntityId===existing[0].originEntityId))return target;
  const old=existing.reduce((latest,e)=>!latest||e.timing>latest.timing?e:latest,null),
   before=old?[old.tagScriptDataNum1,old.tagScriptDataNum2]:[0,0];
  if(!before.every(integer))return target;
  // The client increases a single attachment. Its totals are already in ATK/HEALTH.
  const [attack,health]=[before[0]+effect.attack,before[1]+effect.health],
   layer={...(old??{entityId:'sludge:'+id,originEntityId:spell.id??spell.entityId,attachedEntityId:id,cardId:marker}),
    tagScriptDataNum1:attack,tagScriptDataNum2:health,projectionOnly:true,
    sourceTags:{...(old?.sourceTags??{CONTROLLER:target.tags.CONTROLLER,ZONE:'PLAY',CARDTYPE:'ENCHANTMENT',ATTACHED:id}),
     TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health}};
  return {...target,enchantments:old?marks.map(e=>e===old?layer:e):[...marks,layer]};
 });
 return {...result,nextState:{...result.nextState,board}};
}
module.exports={IDS,INVOCATIONS,invocationCard,primaryDefinitionMatches,inspectPrimarySpell,verifyPrimarySpellSource,withCurrentTier,currentTierPrimary,captureCurrentTierPrimary,currentSource,projectFamilyPlay,spellQualityRule,projectQualityChange,nativeRecipientRoster,projectNative,tavernHalfSelection,projectSludgeGrowth};
