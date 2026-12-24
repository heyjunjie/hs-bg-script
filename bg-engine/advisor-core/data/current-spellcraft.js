'use strict';
const _reqBrainSeason15ElementalKeywordRecruit = () => require('../brain/season15/elemental-keyword-recruit');
const _modUtil = require('node:util');
const { linkedSpellcraftToken } = require('./minion-rule-alias');
const _reqBrainHeroCurrentStats = () => require('../brain/hero-current-stats');
const _reqCurrentScriptSlots = () => require('./current-script-slots');
const _reqCurrentActivity = () => require('./current-activity');
const _reqBrainSpellRuntimeContext = () => require('../brain/spell-runtime-context');
// Current Spellcraft stats and conditional keywords share source/lifetime bindings.
// Current HAND slots bind stat deltas; retainers own permanence and charges.
const DYNAMIC_IDS=new Set(['BG31_924t','BG31_924_Gt']),catalog=require('./card-catalog.json').records,
 current=require('./current-visible-state'),clean=s=>String(s??'').replace(/<[^>]*>|\s/g,''),integer=n=>Number.isSafeInteger(n)&&n>=0;
const fixedStats=new Map(),conditionalStats=new Map(),tierStats=new Map([['BG26_501t',1],['BG26_501_Gt',2]]),producers=new Map(),byDbf=new Map(Object.values(catalog).map(f=>[f.identity.dbfId,f.identity.cardId]));
for(const [cardId,f]of Object.entries(catalog)){
 if(f.printed.type==='MINION'&&f.printed.rawTags?.BACON_SPELLCRAFT_ID){
  const spell=byDbf.get(f.printed.rawTags.BACON_SPELLCRAFT_ID);if(spell){if(!producers.has(spell))producers.set(spell,new Set());producers.get(spell).add(cardId);}
 }
 const stats=printedSpellcraftStats(f.printed);
 if(stats)(stats.conditionalKeyword?conditionalStats:fixedStats).set(cardId,stats);
}
function printedSpellcraftStats(printed){
 if(printed.type!=='SPELL'||printed.set!=='BATTLEGROUNDS'||printed.rawTags?.SPELL_SCHOOL!==10)return null;
 const text=clean(printed.text),axes=text.match(/^直到下个回合，使一个随从获得\+(\d+)\/\+(\d+)。$/),
  single=text.match(/^直到下个回合，使一个随从获得\+(\d+)(攻击力|生命值)。$/);
 const conditional=text.match(/^使一个随从获得\+(\d+)\/\+(\d+)。如果该随从是纳迦，还会使其获得直到下回合的(复生|风怒)。$/),
  temporary=text.match(/^直到下个回合，使一个随从获得(?:\+(\d+)\/\+(\d+)和)?(嘲讽|圣盾|复生|烈毒|风怒|潜行)。$/);
 if(conditional)return {attack:Number(conditional[1]),health:Number(conditional[2]),
  conditionalKeyword:{keyword:conditional[3]==='复生'?'REBORN':'WINDFURY',race:'NAGA',duration:'until-next-turn'}};
 if(temporary)return {attack:Number(temporary[1]??0),health:Number(temporary[2]??0),duration:'until-next-turn',
  conditionalKeyword:{keyword:{嘲讽:'TAUNT',圣盾:'DIVINE_SHIELD',复生:'REBORN',烈毒:'VENOMOUS',风怒:'WINDFURY',潜行:'STEALTH'}[temporary[3]],race:null,duration:'until-next-turn'}};
 if(axes)return {attack:Number(axes[1]),health:Number(axes[2])};
 if(single)return {attack:single[2]==='攻击力'?Number(single[1]):0,health:single[2]==='生命值'?Number(single[1]):0};
 return null;
}
const DEEP_BLUES_IDS=new Set(['BG26_502t','BG26_502_Gt']);
const IDS=new Set([...DYNAMIC_IDS,...fixedStats.keys(),...conditionalStats.keys(),...tierStats.keys(),...DEEP_BLUES_IDS]);
const growingNagaTokens=new Map([['BG31_920t',1],['BG31_920_Gt',2]]);
function tokenSemanticRule(facts){
 const {identity,printed}=facts,id=identity?.cardId,fixed=catalog[id];
 if(!fixed||printed.type!=='SPELL'||printed.set!=='BATTLEGROUNDS'||identity.dbfId!==fixed.identity.dbfId
  ||(printed.templateText??printed.text)!==(fixed.printed.templateText??fixed.printed.text)
  ||['BG25_044t','BG30_MagicItem_416t'].includes(id))return null;
 const event='spell-played',slot=(index,min=0)=>({basis:'current-script-slot',slot:index,value:null,printedDefault:printed.scriptSlots?.[index-1],...(min?{min}:{})});
 const {statAndKeywordOperations}=require('./attachment-stat-rules');
 const target={zone:'BOARD_OR_SHOP',cardType:'MINION',count:1,requiresCurrentLegalOptions:true};
 const player={owner:'self',zone:'PLAYER'};
 const build=(effects,{cost=null,targets=target,duration='permanent',random=false}={})=>({
  triggers:[{event,from:'HAND',owner:'self'}],
  effects:effects.map((e,sequence)=>({...e,trigger:event,sequence})),
  targets,duration,random,cost:cost??{type:'none',value:0,basis:'held-spellcraft'},
  executionStatus:'requires-current-legal-option',
  observationRequired:['same-held-spell-instance','current-script-slot','current-legal-options'],
 });
 if(growingNagaTokens.has(id))return build([{operation:'generate-cards',count:growingNagaTokens.get(id),
  pool:{cardType:'MINION',race:'NAGA',tier:slot(1)},destination:'HAND',capacity:'current-hand-limit',random:true}],
  {duration:'immediate',random:true});
 if(DYNAMIC_IDS.has(id))return build([{operation:'add-stats',targets:target,attack:slot(2),health:slot(2),duration:'until-next-turn'}],
  {duration:'until-next-turn'});
 const text=clean(printed.templateText??printed.text),stats=printedSpellcraftStats(printed);
 if(stats&&!stats.conditionalKeyword){
  const s=stats;
  return build([{operation:'add-stats',targets:target,attack:{value:s.attack,basis:'printed-literal'},
   health:{value:s.health,basis:'printed-literal'},duration:'until-next-turn'}],{duration:'until-next-turn'});
 }
 if(stats?.conditionalKeyword){
  const c=stats,kw=c.conditionalKeyword,effects=[];
  if(c.attack||c.health)effects.push({operation:'add-stats',targets:target,
   attack:{value:c.attack,basis:'printed-literal'},health:{value:c.health,basis:'printed-literal'},
   duration:kw.race?'permanent':'until-next-turn'});
  if(kw.keyword)effects.push({operation:'grant-keyword',targets:target,keyword:kw.keyword,
   ...(kw.race?{condition:{targetRace:kw.race}}:{}),duration:kw.duration});
  return build(effects,{duration:kw.race?'per-operation':'until-next-turn'});
 }
 if(tierStats.has(id)){
  const mult=tierStats.get(id);
  return build([{operation:'add-stats',targets:target,attack:{from:'current-owner-tavern-tier',multiplier:mult},
   health:{from:'current-owner-tavern-tier',multiplier:mult},duration:'until-next-turn'}],{duration:'until-next-turn'});
 }
 if(DEEP_BLUES_IDS.has(id))return build([
  {operation:'add-stats',targets:target,attack:slot(1),health:slot(2),duration:'until-next-turn'},
  {operation:'improve-deep-blues',step:{attack:1,health:1},duration:'match',targets:player},
 ],{duration:'until-next-turn'});
 const slotStat=/^使一个随从获得\+(\{\d+\})攻击力[。.]?$/.exec(text);
 if(slotStat)return build([{operation:'add-stat',targets:target,stat:'attack',amount:slot(Number(slotStat[1][1])+1),duration:'permanent'}]);
 const soloKw=/^使(一个(?:随从)?|一只野兽)获得(?:\+(\d+)\/\+(\d+)和)?(圣盾|复生)[。.]?$/.exec(text);
 if(soloKw){
  const t=soloKw[1]==='一只野兽'?{...target,race:'BEAST'}:target,effects=[];
  if(soloKw[2])effects.push({operation:'add-stats',targets:t,attack:{value:Number(soloKw[2]),basis:'printed-literal'},
   health:{value:Number(soloKw[3]),basis:'printed-literal'},duration:'permanent'});
  effects.push({operation:'grant-keyword',targets:t,keyword:soloKw[4]==='圣盾'?'DIVINE_SHIELD':'REBORN',duration:'permanent'});
  return build(effects,{targets:t});
 }
 const disc=/^发现(?:(2)张|一张)(纳迦|酒馆法术)牌[。.]?$/.exec(text);
 if(disc)return build([{operation:'discover-card',count:Number(disc[1]??1),
  pool:disc[2]==='纳迦'?{cardType:'MINION',race:'NAGA'}:{cardType:'BATTLEGROUND_SPELL'},
  destination:'HAND',capacity:'current-hand-limit',random:true}],{targets:player,duration:'immediate',random:true});
 const perBoard=/^每有一个友方纳迦，使一个随从获得\+\{0\}\/\+\{1\}[。.]?$/.test(text)
  ?{factor:'friendly-naga-count'}
  :/^你的战队中每有一个不同的额外关键词，使你的随从获得\+\{0\}\/\+\{1\}[。.]?$/.test(text)
   ?{factor:'distinct-friendly-bonus-keywords',boardTarget:{owner:'self',zone:'BOARD',cardType:'MINION',count:'all'}}:null;
 if(perBoard)return build([{operation:'add-stats',targets:perBoard.boardTarget??target,
  attack:slot(1),health:slot(2),perUnitFactor:perBoard.factor,duration:'permanent'}],{targets:perBoard.boardTarget??target});
 if(/^在本局对战中，你的酒馆法术使随从额外获得\+\{0\}\/\+\{1\}[。.]?$/.test(text)){
  return build([{operation:'increase-tavern-spell-stat-gain',attack:slot(1),health:slot(2),targets:player,duration:'match'}],
   {targets:player,duration:'match'});
 }
 const choiceText=/^抉择：使你的随从获得\+(\d+)攻击力；或者\+(\d+)生命值[。.]?$/.exec(text);
 if(choiceText){
  const board={owner:'self',zone:'BOARD',cardType:'MINION',count:'all'};
  const rule=build([
   {operation:'add-stat',stat:'attack',amount:{value:Number(choiceText[1]),basis:'printed-literal'},targets:board,guard:{choiceBranch:0}},
   {operation:'add-stat',stat:'health',amount:{value:Number(choiceText[2]),basis:'printed-literal'},targets:board,guard:{choiceBranch:1}},
  ],{targets:board,duration:'permanent'});
  rule.choice={kind:'choose-one',required:1,branches:[{position:0,effectSequence:0},{position:1,effectSequence:1}]};
  return rule;
 }
 if(/^使一个鱼人随机获得一个额外关键词[。.]?$/.test(text)){
  return build([{operation:'grant-random-bonus-keyword',targets:{...target,race:'MURLOC'},
   pool:['TAUNT','DIVINE_SHIELD','REBORN','VENOMOUS','WINDFURY','STEALTH'],duration:'permanent',random:true}],
   {targets:{...target,race:'MURLOC'},random:true});
 }
 const scGold=/^获得(\d+)枚铸币[。.]?$/.exec(text);
 if(scGold)return build([{operation:'gain-gold',amount:{value:Number(scGold[1]),basis:'printed-literal'},targets:player,duration:'immediate'}],
  {targets:player,duration:'immediate'});
 const crab=/^直到下个回合，使一个随从获得“亡语：召唤一只(3\/2|6\/4)的螃蟹”[。.]?$/.exec(text);
 if(crab){
  const golden=crab[1]==='6/4';
  return build([{operation:'grant-deathrattle',targets:target,duration:'until-next-turn',
   attachmentCardId:golden?'BG27_004_Ge':'BG27_004e',
   deathrattle:{operation:'summon',cardId:golden?'BG27_004_Gt2':'BG27_004t2',count:1,capacity:'combat-board-space'}}],
   {duration:'until-next-turn'});
 }
 const scBattlecry=/^触发一个友方随从的战吼(两次)?[。.]?$/.exec(text);
 if(scBattlecry){
  const friendly={owner:'self',zone:'BOARD',cardType:'MINION',count:1,requiresCurrentLegalOptions:true};
  return build([{operation:'trigger-effect',effectFamily:'battlecry',repetitions:scBattlecry[1]?2:1,targets:friendly,duration:'immediate'}],
   {targets:friendly,duration:'immediate'});
 }
 const statSpells=/^随机获取(一张|2张)能使随从获得属性值的酒馆法术牌[。.]?$/.exec(text);
 if(statSpells)return build([{operation:'generate-cards',count:statSpells[1]==='2张'?2:1,
  pool:{cardType:'BATTLEGROUND_SPELL',category:'stat-granting-tavern-spell',excludeGoldAndDeity:true},
  destination:'HAND',capacity:'current-hand-limit',random:true,targets:player,duration:'immediate'}],
  {targets:player,duration:'immediate',random:true});
 return null;
}
function minionSpellcraftRule(facts,live=null,records=catalog){
 const {identity,printed}=facts,id=identity?.cardId,fixed=catalog[id];
 if(!fixed||printed?.type!=='MINION'||printed.set!=='BATTLEGROUNDS'||identity.dbfId!==fixed.identity.dbfId
  ||(printed.templateText??printed.text)!==(fixed.printed.templateText??fixed.printed.text)
  ||fixed.printed.scriptSlots.some((n,i)=>(printed.scriptSlots?.[i]??null)!==n))return null;
 const spellFacts=linkedSpellcraftToken(facts,records);
 const spellRule=spellFacts?(tokenSemanticRule(spellFacts)??require('./choice-branch-rules').deterministicSpellRule(spellFacts,live)??require('./spell-clause-rules').spellClauseRule(spellFacts,live)):null;
 if(!spellRule||spellRule.semanticUnresolved?.length)return null;
 const source={zone:'BOARD',owner:'self',selector:'source',count:1};
 const handTarget={owner:'self',zone:'HAND',count:1,requiresCurrentLegalOptions:false};
 const triggers=[{event:'minion-played',from:'HAND',owner:'self'},{event:'owner-turn-start',owner:'self',whileIn:'BOARD'}];
 const effects=[{operation:'generate-spellcraft',cardId:spellFacts.identity.cardId,dbfId:spellFacts.identity.dbfId,count:1,destination:'HAND',
  capacity:'current-hand-limit',expiresAt:'owner-turn-end',trigger:'owner-turn-start',targets:handTarget,sequence:0}];
 if(id==='BG31_920'||id==='BG31_920_G'){
  triggers.push({event:'owner-turn-end',owner:'self',whileIn:'BOARD'});
  effects.push({operation:'improve-spellcraft-tier-slot',slot:1,step:1,trigger:'owner-turn-end',
   targets:source,duration:'while-source-active',sequence:1});
 }
 const scaling=(id==='BG31_924'||id==='BG31_924_G')
  ?{spellsPerImprovement:3,statSlot:2,progressSlot:3}:undefined;
 return {
  triggers,effects,targets:handTarget,duration:'while-source-active',random:!!spellRule.random,
  ...(scaling?{scaling}:{}),
  executionStatus:'passive-trigger',
  observationRequired:['owned-active-spellcraft-minion','post-trigger-hand-capacity','observed-spellcraft-hand-arrival'],
 };
}
function profile(cardId,cards){
 if(!IDS.has(cardId))return null;
 const c=cards?.getCard?.(cardId,false),producerId=cardId==='BG31_924t'?'BG31_924':'BG31_924_G',p=cards?.getCard?.(producerId,false),
  f=catalog[cardId],pf=catalog[producerId],same=(c,f,type)=>c?.id===f.identity.cardId&&c.dbfId===f.identity.dbfId&&c.set==='Battlegrounds'&&c.type===type
   &&c.cost===0&&clean(c.text)===clean(f.printed.templateText)&&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n
    &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)=== (f.printed.rawTags['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null));
 if(fixedStats.has(cardId)||conditionalStats.has(cardId)||tierStats.has(cardId)||DEEP_BLUES_IDS.has(cardId)){
  if(!same(c,f,'Spell')||c.spellSchool!=='SPELLCRAFT'||c.tags?.SPELL_SCHOOL!==10
   ||!c.otherTags?.some(t=>['TARGETS_MINION','TARGETS_FRIENDLY_MINION'].includes(t)))return null;
  return {cardId,requiresSnapshotModel:true,currentSpellcraft:true,fixedCurrentStats:true,currentPrimaryDefinitionBound:true,executionReady:false,
   targetType:c.otherTags.includes('TARGETS_MINION')?'live-board-or-tavern-minion':'friendly-minion',targetPolicy:'friendly-buff',resources:{gold:0,shopSlots:0,boardSlots:0},
   effect:{kind:'stats',allowTavernTarget:c.otherTags.includes('TARGETS_MINION'),duration:conditionalStats.has(cardId)?'permanent':'until-next-turn',...(tierStats.has(cardId)?{attack:null,health:null,spellcraftTierMultiplier:tierStats.get(cardId)}:DEEP_BLUES_IDS.has(cardId)?{attack:null,health:null,deepBlues:true}:fixedStats.get(cardId)||conditionalStats.get(cardId))},random:false,
   steps:['play-from-hand','select-friendly-minion'],coverage:conditionalStats.has(cardId)?'frozen-stats-and-keyword-spellcraft':'frozen-complete-literal-stat-spellcraft'};
 }
 if(!same(c,f,'Spell')||!same(p,pf,'Minion')||c.spellSchool!=='SPELLCRAFT'||c.tags?.SPELL_SCHOOL!==10
  ||!c.otherTags?.includes('TARGETS_MINION')||p.tags?.BACON_SPELLCRAFT_ID!==f.identity.dbfId
  ||p.battlegroundsRelatedCard!==f.identity.dbfId)return null;
 return {cardId,requiresSnapshotModel:true,currentSpellcraft:true,currentPrimaryDefinitionBound:true,executionReady:false,
  targetType:'live-board-or-tavern-minion',targetPolicy:'friendly-buff',resources:{gold:0,shopSlots:0,boardSlots:0},
  effect:{kind:'stats',allowTavernTarget:true,attack:null,health:null,duration:'until-next-turn',parameterSlots:{attack:2,health:2}},
  random:false,steps:['play-from-hand','select-friendly-minion'],coverage:'frozen-linked-spellcraft-observed-current-primary'};
}
function bind(profile,e){
 if(!profile?.currentSpellcraft)return profile;
 if(profile.executionDeniedByFacts===true)return {...profile,executionReady:false};
 if(profile.fixedCurrentStats){
  const t=e?.tags||{},f=catalog[profile.cardId],template=clean(f.printed.templateText??f.printed.text),
   axes=template.match(/\+\{(\d+)\}\/\+\{(\d+)\}/),parameters={},effect={...profile.effect};
  if(axes)for(const [axis,index]of [['attack',1],['health',2]]){
   const slot=Number(axes[index])+1,key='TAG_SCRIPT_DATA_NUM_'+slot,value=_reqCurrentScriptSlots().read(e,slot).value;
   parameters[key]=value;effect[axis]=value;
  }
  const text=template.replace(/\{(\d+)\}/g,(match,n)=>parameters['TAG_SCRIPT_DATA_NUM_'+(Number(n)+1)]??match),ok=e?.cardId===profile.cardId
   &&current.visible(e,{types:['SPELL'],zones:['HAND']})&&(t.COST==null||t.COST===0&&current.currentTag(e,'COST'))
   &&Object.values(parameters).every(integer)
   &&[t.CARDTEXT,e.cardText].every(value=>value==null||[template,text].includes(clean(value)))
   &&(t.CARDTEXT==null||current.currentTag(e,'CARDTEXT'));
  return {...profile,effect,executionReady:ok,...(Object.keys(parameters).length?{sourceScriptExpected:parameters}:{})};
 }
 const t=e?.tags||{},amount=t.TAG_SCRIPT_DATA_NUM_2,
  textOk=text=>require('../brain/played-resource-growth').qualityTextMatches(profile.cardId,text,{TAG_SCRIPT_DATA_NUM_2:amount});
 if(e?.cardId!==profile.cardId||!current.visible(e,{types:['SPELL'],zones:['HAND']})||!integer(amount)
  ||t.COST!=null&&(t.COST!==0||!current.currentTag(e,'COST'))
  ||!current.currentTag(e,'TAG_SCRIPT_DATA_NUM_2')
  ||t.CARDTEXT!=null&&(!current.currentTag(e,'CARDTEXT')||!textOk(t.CARDTEXT))||e.cardText!=null&&!textOk(e.cardText))return {...profile,executionReady:false};
 return {...profile,executionReady:true,effect:{...profile.effect,attack:amount,health:amount},sourceScriptExpected:{TAG_SCRIPT_DATA_NUM_2:amount}};
}
function withCurrentTier(profile,ctx){
 if(!profile?.effect?.spellcraftTierMultiplier)return profile;
 const tier=ctx?.tier;if(!Number.isSafeInteger(tier)||tier<1||tier>7)return {...profile,executionReady:false};
 const amount=tier*profile.effect.spellcraftTierMultiplier;
 return {...profile,effect:{...profile.effect,attack:amount,health:amount,spellcraftTier:tier}};
}
const LURKERS=new Set(['BG23_009','BG23_009_G']),id=e=>e?.id??e?.entityId;
const GIFT='BG36_MidGameEffect_000t62',GIFT_MARK=GIFT+'e';
function definitionBound(cardId,cardFor){
 const f=catalog[cardId],c=cardFor?.(cardId);
 return !!f&&c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.set==='Battlegrounds'
  &&clean(c.text)===clean(f.printed.templateText??f.printed.text);
}
function nativeHandRule(sourceCardId,cardFor){
 const source=catalog[sourceCardId],type=source?.printed.type,
  dbfId=source?.printed.rawTags?.BACON_SPELLCRAFT_ID,cardId=byDbf.get(dbfId);
 if(!['MINION','BATTLEGROUND_TRINKET'].includes(type)||!cardId
  ||!definitionBound(sourceCardId,cardFor)||!definitionBound(cardId,cardFor))return null;
 const parent=cardFor(sourceCardId),spell=cardFor(cardId);
 return parent.tags?.BACON_SPELLCRAFT_ID===dbfId&&spell.type==='Spell'&&spell.spellSchool==='SPELLCRAFT'
  &&spell.tags?.SPELL_SCHOOL===10
  ?{dbfId:parent.dbfId,count:1,sourceType:type,spellcraft:{cardId,dbfId}}:null;
}
function giftAttachmentBound(carrier,mark,cardFor,owner){
 const t=mark?.sourceTags||{},raw={id:mark?.entityId,cardId:mark?.cardId,tags:t,tagSnapshot:mark?.tagSnapshot,tagSources:mark?.tagSources,memoryScriptSlots:mark?.memoryScriptSlots,live:mark?.live};
 return mark?.cardId===GIFT_MARK&&carrier.tags?.CONTROLLER===owner&&definitionBound(GIFT,cardFor)&&definitionBound(GIFT_MARK,cardFor)
  &&current.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})&&t.ATTACHED===id(carrier)&&t.CONTROLLER===owner
  &&t.IS_NIGHTMARE_BONUS===1&&t.CREATOR_DBID===catalog[GIFT].identity.dbfId
  &&['ATTACHED','CONTROLLER','CREATOR','CREATOR_DBID','IS_NIGHTMARE_BONUS'].every(k=>current.currentTag(raw,k))
  &&[t.CARDTEXT,mark.cardText].every(text=>text==null||clean(text)===clean(catalog[GIFT].printed.text))
  &&!!require('../brain/dark-discovery').giftLink(carrier,mark);
}
// The printed spell duration stays immutable. Current retainers determine
// the lifetime of this particular primary; they do not make all cast gains
// permanent or turn an unknown remaining charge into its printed maximum.
function statLifetime(ctx,spell,target,cardFor){
 const base={duration:'until-next-turn',retainers:[]},card=spell&&cardFor?.(spell.cardId);
 const reflected=spell?.projectionOnly===true&&spell.castOrigin?.castSource==='trinket';
 if(card?.spellSchool!=='SPELLCRAFT'||spell.tags?.ZONE!=='HAND'&&!reflected)return base;
 const result={...base,spellEntityId:id(spell),spellCardId:spell.cardId,targetId:id(target)},
  unbound=reason=>({...result,duration:result.duration==='permanent'?'permanent':'unverified-retention',reason});
 let pendingReason=null;const finish=()=>pendingReason?unbound(pendingReason):result;
 const portraitId=DYNAMIC_IDS.has(spell.cardId)?'BG32_MagicItem_920':conditionalStats.get(spell.cardId)?.conditionalKeyword.keyword==='REBORN'?'BG32_MagicItem_933':null;
 if(portraitId)for(const source of ctx.trinkets||[]){
  if(source.cardId!==portraitId)continue;
  if(!definitionBound(source.cardId,cardFor)||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||source.tags?.CARDTYPE!=='BATTLEGROUND_TRINKET'||source.tags.CONTROLLER!==ctx.playerId)
   {pendingReason='spellcraft-portrait-current-source-unbound';continue;}
  if(source.tags.SILENCED===1||source.tags.DORMANT===1)continue;
  result.retainers.push({kind:'portrait',entityId:id(source),cardId:source.cardId});result.duration='permanent';
 }
 if(!reflected){
  const parents=producers.get(spell.cardId),creator=spell.tags.CREATOR,
   carriers=(ctx.board||[]).filter(e=>(parents?.has(e.cardId)||id(e)===creator)&&(e.enchantments||[]).some(m=>m.cardId===GIFT_MARK));
  if(parents?.size&&integer(creator)&&creator>0&&current.currentTag(spell,'CREATOR')
   &&!(ctx.board||[]).some(e=>id(e)===creator)&&!(ctx.trinkets||[]).some(e=>id(e)===creator))
   pendingReason='spellcraft-producer-origin-not-observed';
  for(const source of carriers){
   if(integer(creator)&&creator>0&&current.currentTag(spell,'CREATOR')&&creator!==id(source))continue;
   if(creator!==id(source)||!parents?.has(source.cardId)||cardFor(source.cardId)?.tags?.BACON_SPELLCRAFT_ID!==catalog[spell.cardId]?.identity.dbfId
    ||!current.currentTag(spell,'CREATOR')||!definitionBound(source.cardId,cardFor)
    ||!current.visible(source,{types:['MINION'],zones:['PLAY']})||source.tags.CONTROLLER!==ctx.playerId
    ||['SILENCED','DORMANT'].some(k=>_reqCurrentActivity().read(source,k).value!==false))
    {pendingReason='spellcraft-gift-producer-origin-unbound';continue;}
   const mark=source.enchantments.find(m=>m.cardId===GIFT_MARK);
   if(!giftAttachmentBound(source,mark,cardFor,ctx.playerId)){pendingReason='spellcraft-gift-current-attachment-unbound';continue;}
   result.retainers.push({kind:'gift',entityId:id(source),cardId:source.cardId,
    attachment:{entityId:mark.entityId,cardId:mark.cardId}});result.duration='permanent';
  }
 }
 if(!reflected&&LURKERS.has(target?.cardId)){
  const activity=_reqCurrentActivity(),silenced=activity.read(target,'SILENCED').value,dormant=activity.read(target,'DORMANT').value;
  if(silenced===true||dormant===true)return finish();
  if(!definitionBound(target.cardId,cardFor)||!current.visible(target,{types:['MINION'],zones:['PLAY']})
   ||target.tags.CONTROLLER!==ctx.playerId||silenced!==false||dormant!==false)
   return unbound('spellcraft-lurker-current-source-unbound');
  const maximum=target.cardId.endsWith('_G')?2:1,projected=ctx.flags?.spellcraftRetentionRemaining?.[id(target)],
   remaining=projected?.cardId===target.cardId?projected.remaining:_reqCurrentScriptSlots().read(target,1).value;
  if(!integer(remaining)||remaining>maximum)return unbound('spellcraft-lurker-current-count-unobserved');
  // Mandatory repeats of the same held input are not additional cards from
  // hand. Their retention needs its own client observation, not a guessed
  // second charge consumption or assumed copy permanence.
  if(ctx.flags?.spellcraftRetentionInputs?.[id(spell)]===id(target))
   return {...unbound('spellcraft-repeat-retention-unobserved'),uncertainRemaining:{entityId:id(target),cardId:target.cardId}};
  result.remaining={entityId:id(target),cardId:target.cardId,before:remaining,after:Math.max(0,remaining-1)};
  result.retainers.push({kind:'lurker',entityId:id(target),cardId:target.cardId});
  if(remaining>0)result.duration='permanent';
 }
 return finish();
}
function applyLifetime(next,life,{targetId,spell,markStats=true}={}){
 if(life.remaining){const r=life.remaining;next.flags={...next.flags,
  spellcraftRetentionRemaining:{...next.flags?.spellcraftRetentionRemaining,[r.entityId]:{cardId:r.cardId,remaining:r.after}},
  spellcraftRetentionInputs:{...next.flags?.spellcraftRetentionInputs,[id(spell)]:targetId}};}
 if(life.uncertainRemaining){const r=life.uncertainRemaining;next.flags={...next.flags,
  spellcraftRetentionRemaining:{...next.flags?.spellcraftRetentionRemaining,[r.entityId]:{cardId:r.cardId,remaining:null}}};}
 if(markStats&&life.duration==='unverified-retention')next.flags={...next.flags,temporaryStats:[
  ...require('../brain/hero-current-stats').temporaryStatMarks(next),{
   key:`unbound-spellcraft:${id(spell)}:${targetId}`,id:targetId,cardId:[...next.board||[],...next.shop||[]].find(e=>id(e)===targetId)?.cardId,
   zone:next.board?.some(e=>id(e)===targetId)?'board':'shop',sourceCardId:spell?.cardId,attack:null,health:null,duration:'until-next-turn',reason:life.reason}]};
}
function keywordValue(target,keyword,zones=['PLAY']){
 if(!target||!current.visible(target,{types:['MINION'],zones})||!current.currentTag(target,keyword))return null;
 return require('./observed-values').present(target.tags[keyword]);
}
function conditionalPrimary(ctx,effect,spell,target,cardFor){
 const rule=effect?.conditionalKeyword;if(!rule||!target||typeof cardFor!=='function')return null;
 const types=rule.race?require('./current-effective-races').read(target,ctx,cardFor):null,
  eligible=rule.race?(types?types.races.some(r=>r===rule.race||r==='ALL'):null):true;
 const proof={schema:'spellcraft-conditional-keyword/v1',sourceEntityId:id(spell),sourceCardId:spell?.cardId,
  targetEntityId:id(target),targetCardId:target?.cardId,controller:target.tags.CONTROLLER,keyword:rule.keyword,race:rule.race,
  eligible,typeState:types?{races:[...types.races],modifier:types.modifier}:null,keywordBefore:keywordValue(target,rule.keyword),
  ...(effect.elementalInvocation?{elementalInvocation:true}:{}),
  keywordLifetime:eligible===false?null:statLifetime(ctx,spell,target,cardFor)};
 if(effect.elementalInvocation){
  const callbackListeners=_reqBrainSeason15ElementalKeywordRecruit().expected(ctx,proof,spell,cardFor);
  if(callbackListeners.length)proof.callbackListeners=callbackListeners;
 }
 return proof;
}
function projectConditional(ctx,effect,targetId,spell,cardFor,{cards=null}={}){
 const zone=ctx.board?.some(e=>id(e)===targetId)?'board':'shop',
  target=ctx[zone]?.find(e=>id(e)===targetId),proof=target&&conditionalPrimary(ctx,effect,spell,target,cardFor);
 if(!proof)return {status:'observation-boundary',reasons:['spellcraft-conditional-target-unobserved']};
 const life=proof.keywordLifetime||statLifetime(ctx,spell,target,cardFor),applyKeyword=proof.eligible===true&&proof.keywordBefore!==null,
  result=require('../brain/hand-keyword-primary').projectNative(ctx,{...effect,keyword:proof.keyword,
   duration:effect.duration==='until-next-turn'?life.duration:effect.duration},targetId,spell,cardFor,
   {cards,applyKeyword,stats:effect.attack!==0||effect.health!==0});
 if(result.status!=='deterministic'){
  if(!effect.elementalInvocation||!result.reasons?.some(reason=>reason.startsWith('sdk-card-definition-unbound:'))
   ||!current.visible(target,{types:['MINION'],zones:['PLAY']})
   ||target.tags.CONTROLLER!==(zone==='board'?ctx.playerId:ctx.botPlayerId))return result;
  // Retain the known permanent primary when the legacy SDK cannot bind new
  // identities. The actual keyword, callbacks and expiry need fresh evidence.
  const prefix=require('../brain/effect-transition').forecastTargetedSpell(ctx,
   {...effect,conditionalKeyword:undefined,nativeCurrentStats:false},targetId,cardFor,spell,{cards});
  if(prefix.status!=='deterministic')return result;
  return {...prefix,status:'observation-boundary',knownPrefix:true,conditionalKeywordSource:proof,
   reasons:result.reasons,events:prefix.events.map(e=>({...e,zone,lifetime:'permanent',primarySpellEffect:true,
    sourceEntityId:id(spell),sourceCardId:spell.cardId}))};
 }
 const next=result.nextState;
 applyLifetime(next,life,{targetId,spell,markStats:effect.duration==='until-next-turn'});
 if(applyKeyword){
  const hero=_reqBrainHeroCurrentStats(),own=m=>m.id===targetId&&m.cardId===target.cardId&&m.keyword===proof.keyword;
  let marks=hero.temporaryKeywordMarks(ctx).map(m=>({...m}));
  if(life.duration==='permanent')marks=marks.filter(m=>!own(m));
  else if(proof.keywordBefore===false)marks.push({id:targetId,cardId:target.cardId,zone,keyword:proof.keyword,beforeKeyword:false,
   sourceCardId:spell.cardId,duration:life.duration,...(life.reason?{reason:life.reason}:{})});
  else if(life.duration==='unverified-retention')marks=marks.map(m=>own(m)?{...m,duration:life.duration,reason:life.reason}:m);
  next.flags={...next.flags,temporaryHeroKeywords:marks};
 }
 const events=result.events.map(e=>e.keyword===proof.keyword&&e.targetId===targetId?
  {...e,kind:life.duration==='permanent'?'permanent-keyword':'temporary-keyword',lifetime:life.duration}:e);
 const unknown=proof.eligible===null||proof.eligible===true&&proof.keywordBefore===null;
 return {...result,events,conditionalKeywordSource:proof,...(unknown?{status:'observation-boundary',knownPrefix:true,
  reasons:['spellcraft-keyword-current-type-or-state-unobserved']}:{}),nextState:next};
}
function nextTurn(ctx){
 // Only cards held during the ending recruit turn expire here. Unknown
 // rewards generated during combat have a separate arrival window.
 const hand=ctx.hand?.filter(e=>catalog[e.cardId]?.printed.rawTags?.SPELL_SCHOOL!==10),
  next=hand?.length!==ctx.hand?.length?{...ctx,hand}:ctx;
 const remaining={};for(const e of ctx.board||[])if(LURKERS.has(e.cardId)&&e.tags?.SILENCED!==1&&e.tags?.DORMANT!==1)
  remaining[id(e)]={cardId:e.cardId,remaining:e.cardId.endsWith('_G')?2:1};
 if(!Object.keys(remaining).length&&!ctx.flags?.spellcraftRetentionInputs&&!ctx.flags?.spellcraftRetentionRemaining)return next;
 return {...next,flags:{...ctx.flags,spellcraftRetentionRemaining:remaining,spellcraftRetentionInputs:{}}};
}
function validateAction(state,action,cardFor){
 if(action.kind!=='play'||!IDS.has(action.cardId)&&!action.targetBuffExpected?.spellcraftLifetime)return null;
 const raw=state.entities.get(action.entityId),e=raw&&(state.currentEntity?.(raw)||raw),ctx=observedContext(state,cardFor),p=withCurrentTier(bind(profile(action.cardId,{getCard:cardFor}),e),ctx),x=action.targetBuffExpected,
  rawTarget=state.entities.get(action.target),target=rawTarget&&(state.currentEntity?.(rawTarget)||rawTarget),owner=state.humanPlayer?.()?.playerId;
 const conditional=p?.effect?.conditionalKeyword?conditionalPrimary(ctx,p.effect,e,
  ctx.board?.find(row=>id(row)===action.target)??target,cardFor):null,
  native=!IDS.has(action.cardId)&&require('./effects').effectProfile(action.cardId,{getCard:cardFor})?.effect,
  actual={...statLifetime(ctx,e,target,cardFor),...(native?.nativeKeywordPrimary&&native.duration==='permanent'?{duration:'permanent'}:{})},
  lifetimeOk=conditional?.eligible===false||_modUtil.isDeepStrictEqual(x?.spellcraftLifetime??
  (actual.retainers.length===0&&!actual.reason?actual:null),actual);
 if(!IDS.has(action.cardId))return lifetimeOk?{ok:true}:{ok:false,reason:'spellcraft-retention-source-changed'};
 const ok=lifetimeOk&&p?.executionReady===true&&e.tags.CONTROLLER===owner&&x?.targetEntityId===action.target&&x.targetCardId===target?.cardId
  &&x.controller===target?.tags?.CONTROLLER&&target?.tags?.CARDTYPE==='MINION'&&target.tags.ZONE==='PLAY'
  &&(target.tags.CONTROLLER===owner||p.effect.allowTavernTarget&&target.tags.CONTROLLER===ctx.botPlayerId)
  &&x.duration===p.effect.duration&&x.attack===p.effect.attack&&x.health===p.effect.health&&x.spellcraftTier===p.effect.spellcraftTier
  &&(!conditional||_modUtil.isDeepStrictEqual(x.conditionalKeywordExpected,conditional))
  &&_modUtil.isDeepStrictEqual(x.sourceScriptExpected||{},p.sourceScriptExpected||{});
 return ok?{ok:true}:{ok:false,reason:'spellcraft-current-primary-changed-or-unobserved'};
}
function observedContext(state,cardFor){
 const full=_reqBrainSpellRuntimeContext().fromState(state,cardFor);if(full)return full;
 const playerId=state.humanPlayer?.()?.playerId,all=[...state.entities.values()];
 return {playerId,board:all.filter(e=>e.tags?.CONTROLLER===playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'),
  trinkets:all.filter(e=>e.tags?.CONTROLLER===playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET')};
}
function captureRetention(state,life,cardFor){
 return (life?.retainers||[]).map(source=>{const raw=state.entities.get(source.entityId),e=raw&&(state.currentEntity?.(raw)||raw);
  return {entityId:source.entityId,cardId:e?.cardId??null,owner:e?.tags?.CONTROLLER??null,
   bound:e?.cardId===source.cardId&&definitionBound(source.cardId,cardFor)&&current.visible(e,
    {types:[source.kind==='portrait'?'BATTLEGROUND_TRINKET':'MINION'],zones:['PLAY']})&&e.tags.SILENCED!==1&&e.tags.DORMANT!==1
    &&(source.kind==='portrait'||['SILENCED','DORMANT'].every(k=>_reqCurrentActivity().read(e,k).value===false)),
   ...(source.kind==='lurker'?{remaining:_reqCurrentScriptSlots().read(e,1).value}:{}),
   ...(source.kind==='gift'?{giftBound:giftAttachmentBound({...e,enchantments:state.enchantmentsOn?.(source.entityId)},
    state.enchantmentsOn?.(source.entityId)?.find(m=>m.entityId===source.attachment.entityId&&m.cardId===source.attachment.cardId),cardFor,e?.tags.CONTROLLER)}:{})};});
}
function verifyRetention(life,before,after,{unboundRetention=false}={}){
 if(!life?.retainers?.length)return true;
 return life.retainers.every(s=>{const a=before?.spellcraftRetentionProof?.find(e=>e.entityId===s.entityId),
  b=after?.spellcraftRetentionProof?.find(e=>e.entityId===s.entityId);
  // Portraits and gifts set a cast's duration. Their later disappearance
  // does not retract an already applied permanent effect. Lurker's target
  // still needs its own fresh post-cast charge reading.
  return a?.bound&&a.cardId===s.cardId&&a.owner===before.entity?.controller
   &&(s.kind!=='lurker'||b?.cardId===s.cardId&&b.owner===a.owner&&a.remaining===life.remaining?.before&&(unboundRetention?
    integer(b.remaining)&&b.remaining<=a.remaining&&(!a.remaining||b.remaining<a.remaining):b.remaining===life.remaining?.after))
   &&(s.kind!=='gift'||a.giftBound);});
}
function captureConditional(state,expected,cardFor){
 if(typeof cardFor!=='function')return null;
 const ctx=observedContext(state,cardFor),raw=state.entities.get(expected.targetEntityId),
  target=[...ctx.board||[],...ctx.shop||[]].find(e=>id(e)===expected.targetEntityId)??(raw&&(state.currentEntity?.(raw)||raw)),
  types=expected.race&&target&&require('./current-effective-races').read({...target,enchantments:state.enchantmentsOn?.(id(target))},ctx,cardFor);
 return {targetId:id(target),cardId:target?.cardId,owner:target?.tags?.CONTROLLER,zone:target?.tags?.ZONE,
  keyword:keywordValue(target,expected.keyword),typeState:types?{races:[...types.races],modifier:types.modifier}:null,
  ...(expected.callbackListeners?.length?{keywordCallbacks:_reqBrainSeason15ElementalKeywordRecruit().capture(state,expected)}:{})};
}
function verifyConditional(expected,before,after){
 const a=before?.spellcraftConditionalProof,b=after?.spellcraftConditionalProof;
 return a&&b&&a.targetId===expected.targetEntityId&&b.targetId===a.targetId&&a.cardId===expected.targetCardId&&b.cardId===a.cardId
  &&a.owner===expected.controller&&b.owner===a.owner&&a.zone==='PLAY'&&b.zone==='PLAY'
  &&a.keyword===expected.keywordBefore&&_modUtil.isDeepStrictEqual(a.typeState,expected.typeState)
  &&(!expected.elementalInvocation||expected.eligible!==false||b.keyword===a.keyword)
  &&(expected.eligible!==true||expected.keywordBefore===null||b.keyword===true)
  &&_reqBrainSeason15ElementalKeywordRecruit().verify(expected,a,b);
}
// These rows are semantic inferences after a separately confirmed input.
// They are never written into client tags or used to confirm their own effect.
function keywordTransferExpected(ctx,action,{deployment=false}={}){
 const zone=action.kind==='buy'?'shop':action.kind==='play'&&deployment?'hand':null,
  source=zone&&ctx[zone]?.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  context=_reqBrainSpellRuntimeContext().stamp(ctx),layers=source?.ruleDerivedKeywordLifetimes?.filter(r=>r.gameId===ctx.gameId
   &&r.observedTurn===ctx.turn&&r.targetId===id(source)&&r.targetCardId===source.cardId&&r.owner===ctx.playerId
   &&r.basis==='confirmed-input-rule-inference'&&r.lifecycleObserved===false);
 const stats=source?.ruleDerivedStatLifetimes?.filter(r=>r.gameId===ctx.gameId&&r.observedTurn===ctx.turn&&r.owner===ctx.playerId
  &&r.targetId===id(source)&&r.targetCardId===source.cardId&&r.basis==='confirmed-input-rule-inference'&&r.lifecycleObserved===false);
 if(!context||!layers?.length&&!stats?.length||action.tripleExpected?.stage==='acquisition'||action.magneticExpected
  ||source.tags.CARDTYPE!=='MINION'||source.tags.CONTROLLER!==(zone==='shop'?ctx.botPlayerId:ctx.playerId))return null;
 return {schema:'keyword-zone-transfer/v1',context,kind:action.kind,entityId:id(source),cardId:source.cardId,
  from:{zone:zone==='shop'?'PLAY':'HAND',owner:source.tags.CONTROLLER},
  to:{zone:zone==='shop'?'HAND':'PLAY',owner:ctx.playerId},keywords:[...new Set((layers||[]).map(r=>r.keyword))].sort(),
  ...(stats?.length?{statLifetimes:stats.map(r=>({actionAttemptId:r.actionAttemptId,enchantmentEntityId:r.enchantmentEntityId??null,duration:r.duration,attack:r.attack,health:r.health}))}:{})};
}
function decorateKeywordTransfer(candidate,ctx){
 const a=candidate.action;if(!['buy','play'].includes(a.kind))return candidate;
 const deployment=candidate.addBoard?.id===a.entityId,prior=candidate.actionForState,
  bind=(node,options)=>{const action=prior?prior(node,options):a;if(!action)return null;
   const {keywordTransferExpected:old,...base}=action,expected=keywordTransferExpected(node,base,{deployment});
   return expected?{...base,keywordTransferExpected:expected}:base;};
 // Prospective buy->cast candidates intentionally bind only after purchase.
 // Preserve their existing descriptor instead of evaluating that binder now.
 const initial=keywordTransferExpected(ctx,a,{deployment});
 return {...candidate,action:initial?{...a,keywordTransferExpected:initial}:a,actionForState:bind};
}
function captureKeywordTransfer(state,action){
 const e=state.entities.get(action.entityId);return {context:_reqBrainSpellRuntimeContext().observedStamp(state),
  line:state.parser?.ptlPowerLines,entity:e&&{id:id(e),cardId:e.cardId,zone:e.tags.ZONE,owner:e.tags.CONTROLLER,
   visible:current.visible(e,{types:['MINION'],zones:['PLAY','HAND']})}};
}
function verifyKeywordTransfer(action,before,after){
 const e=action.keywordTransferExpected,p=before?.keywordTransferProof,q=after?.keywordTransferProof,equal=_modUtil.isDeepStrictEqual;
 return e?.schema==='keyword-zone-transfer/v1'&&e.kind===action.kind&&e.entityId===action.entityId&&e.cardId===action.cardId
  &&equal(e.context,p?.context)&&equal(e.context,q?.context)&&integer(p?.line)&&q?.line>p.line
  &&[p?.entity,q?.entity].every(r=>r?.visible&&r.id===e.entityId&&r.cardId===e.cardId)
  &&p.entity.zone===e.from.zone&&p.entity.owner===e.from.owner&&q.entity.zone===e.to.zone&&q.entity.owner===e.to.owner;
}
function prepareGoldenKeywordInference(snapshot,action,cardFor,cards,state,statLayers=null){
 const target=snapshot.board?.find(e=>id(e)===action.target),layers=statLayers??target?.ruleDerivedKeywordLifetimes;
 if(!layers?.length||snapshot.phase!=='recruit'||!snapshot.gameId||!integer(snapshot.turn)||target.tags.CONTROLLER!==snapshot.playerId)return null;
 const gold=require('../brain/golden-hammer'),pair=gold.goldenPair(target,cards??{getCard:cardFor});if(!pair)return null;
 if(action.kind==='heroPower'){
  const e=action.heroStatsExpected;
  if(!e?.goldenForm||!_modUtil.isDeepStrictEqual(e,
   _reqBrainHeroCurrentStats().inspect(snapshot,action.entityId,action.target,cardFor,cards)))return null;
 }else if(action.kind!=='play'||!action.goldenExpected?.primary||!state||!gold.validateAction(state,action,cardFor))return null;
 return {identityChange:'confirmed-golden-form',gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,
  targetId:action.target,normalCardId:pair.normal.id,goldenCardId:pair.golden.id,sourceKind:action.kind,
  sourceEntityId:action.entityId,sourceCardId:action.cardId,
  formDuration:action.heroStatsExpected?.duration??action.goldenExpected?.duration,layers:structuredClone(layers)};
}
function prepareKeywordInference(snapshot,action,cardFor,cards=null,state=null){
 if(action.guideSpellExpected?.endurerKeyword)
  return require('../brain/season15/timewarp-endurer').prepareLifetime(snapshot,action,cardFor,keywordValue);
 if(action.kind==='play'&&action.magneticExpected){
  const source=snapshot.hand?.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
   target=snapshot.board?.find(e=>id(e)===action.magneticExpected.host.id),
   marks=_reqBrainHeroCurrentStats().temporaryKeywordMarks(snapshot);
  if(!source||!target||source.tags.CONTROLLER!==snapshot.playerId||target.tags.CONTROLLER!==snapshot.playerId
   ||!require('../brain/magnetic-effects').magneticDefinition(cardFor(source.cardId)))return null;
  const grants=Object.values(require('./current-bonus-keywords').fields).filter(keyword=>source.tags[keyword]===1).map(keyword=>{
   const own=marks.filter(m=>m.id===id(target)&&m.keyword===keyword);
   return {gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,targetId:id(target),targetCardId:target.cardId,
    targetOwner:target.tags.CONTROLLER,targetZone:'board',sourceKind:'magnetic',sourceEntityId:action.entityId,sourceCardId:action.cardId,
    keyword,duration:'permanent',keywordBefore:keywordValue(target,keyword),priorTemporary:own.some(m=>m.duration!=='unverified-retention'),
    priorUnbound:own.some(m=>m.duration==='unverified-retention')};
  });
  return !grants.length?null:grants.length===1?grants[0]:{...grants[0],keywordGrants:grants};
 }
 if(action.keywordTransferExpected){
  const expected=keywordTransferExpected(snapshot,action,{deployment:true});
  if(!expected||!_modUtil.isDeepStrictEqual(expected,action.keywordTransferExpected))return null;
  const source=snapshot[action.kind==='buy'?'shop':'hand'].find(e=>id(e)===action.entityId);
  if(!source.ruleDerivedKeywordLifetimes?.length)return null;
  return {identityChange:'confirmed-zone-transfer',gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,
   targetId:action.entityId,targetCardId:source.cardId,sourceKind:action.kind,sourceEntityId:action.entityId,sourceCardId:action.cardId,
   transfer:expected,layers:structuredClone(source.ruleDerivedKeywordLifetimes)};
 }
 if(action.heroStatsExpected?.goldenForm||action.goldenExpected?.primary)
  return prepareGoldenKeywordInference(snapshot,action,cardFor,cards,state);
 if(action.kind==='heroPower'){
  const expected=action.heroStatsExpected,api=_reqBrainHeroCurrentStats(),
   actual=expected?.keyword&&api.inspect(snapshot,action.entityId,action.target,cardFor,cards),
   zone=expected?.targetZone==='BOARD'?'board':expected?.targetZone==='SHOP'?'shop':null,
   target=zone&&snapshot[zone]?.find(e=>id(e)===action.target),
   keywordBefore=target&&keywordValue(target,expected.keyword);
  if(!actual||!_modUtil.isDeepStrictEqual(expected,actual)||!target||keywordBefore!==false
   ||!snapshot.gameId||!integer(snapshot.turn)||snapshot.phase!=='recruit'
   ||!['permanent','until-next-turn'].includes(expected.duration))return null;
  return {gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,targetId:action.target,targetCardId:target.cardId,
   targetOwner:target.tags.CONTROLLER,targetZone:zone,keyword:expected.keyword,duration:expected.duration,
   sourceKind:'heroPower',sourceEntityId:action.entityId,sourceCardId:action.cardId,keywordBefore,
   priorTemporary:false,priorUnbound:false};
 }
 if(action.kind==='play'&&action.targetBuffExpected?.keyword){
  const expected=action.targetBuffExpected,source=snapshot.hand?.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
   zone=snapshot.board?.some(e=>id(e)===action.target)?'board':'shop',target=snapshot[zone]?.find(e=>id(e)===action.target),
   effects=require('./effects'),p=source&&effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,cards??{getCard:cardFor}),source);
  if(!source||!target||!p?.effect.nativeKeywordPrimary||p.executionReady===false||p.effect.duration!=='permanent'
   ||p.effect.keyword!==expected.keyword||p.effect.attack!==expected.attack||p.effect.health!==expected.health
   ||source.tags.CONTROLLER!==snapshot.playerId||snapshot.phase!=='recruit'||!snapshot.gameId||!integer(snapshot.turn))return null;
  const marks=_reqBrainHeroCurrentStats().temporaryKeywordMarks(snapshot),
   grants=(p.effect.keywords??[p.effect.keyword]).map(keyword=>{
    const own=marks.filter(m=>m.id===action.target&&m.keyword===keyword);
    return {gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,targetId:action.target,targetCardId:target.cardId,
     targetOwner:target.tags.CONTROLLER,targetZone:zone,keyword,duration:'permanent',
     sourceEntityId:action.entityId,sourceCardId:action.cardId,keywordBefore:keywordValue(target,keyword),
     priorTemporary:own.some(m=>m.duration!=='unverified-retention'),priorUnbound:own.some(m=>m.duration==='unverified-retention')};});
  return grants.length===1?grants[0]:{...grants[0],keywordGrants:grants};
 }
 const expected=action.targetBuffExpected?.conditionalKeywordExpected;
 if(action.kind!=='play'||!expected||expected.eligible!==true||expected.keywordBefore===null||!snapshot.gameId
  ||!integer(snapshot.turn)||snapshot.phase!=='recruit')return null;
 const source=snapshot.hand?.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  zone=snapshot.board?.some(e=>id(e)===action.target)?'board':'shop',target=snapshot[zone]?.find(e=>id(e)===action.target),
  p=source&&bind(profile(source.cardId,{getCard:cardFor}),source),
  actual=p?.executionReady&&conditionalPrimary(snapshot,p.effect,source,target,cardFor);
 if(!actual||!_modUtil.isDeepStrictEqual(expected,actual)||source.tags.CONTROLLER!==snapshot.playerId)return null;
 const marks=_reqBrainHeroCurrentStats().temporaryKeywordMarks(snapshot).filter(m=>m.id===action.target&&m.keyword===expected.keyword),
  life=expected.keywordLifetime,duration=life?.duration!=='permanent'&&action.guideSpellExpected?.keywordRetentionUnknownTargets?.includes(action.target)
   ?'unverified-retention':life?.duration;
 if(!['permanent','until-next-turn','unverified-retention'].includes(duration))return null;
 return {gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,targetId:action.target,targetCardId:target.cardId,
  targetOwner:target.tags.CONTROLLER,targetZone:zone,
  keyword:expected.keyword,duration,sourceEntityId:action.entityId,sourceCardId:action.cardId,keywordBefore:expected.keywordBefore,
  priorTemporary:marks.some(m=>m.duration!=='unverified-retention'),priorUnbound:marks.some(m=>m.duration==='unverified-retention')};
}
function restoreKnownNormalKeywordIdentity(state,entity,row){
 const form=row.identityHistory?.findLast(e=>e.kind==='confirmed-golden-form'&&e.goldenCardId===row.targetCardId);
 if(row.identityContinuityLost||!form||form.duration!=='until-next-turn'||!['BG24_Reward_719t','BG25_044t'].includes(form.sourceCardId)
  ||!integer(form.turn)||state.turn<=form.turn||form.normalCardId!==entity.cardId
  ||catalog[entity.cardId]?.identity.goldenId!==form.goldenCardId||row.controlEpoch!==(state.keywordInferenceControlEpoch??0))return row;
 return {...row,targetCardId:entity.cardId,targetSnapshotLine:entity.tagSnapshot?.line??null,
  identityHistory:[...row.identityHistory,{kind:'observed-normal-form-return',normalCardId:entity.cardId,
   goldenCardId:form.goldenCardId,sourceActionAttemptId:form.actionAttemptId,turn:state.turn,ptlLine:state.parser?.ptlPowerLines??null,
   basis:'observed-current-normal-identity-after-confirmed-temporary-gold; original-keyword-lifetime-remains-rule-inferred'}]};
}
function keywordInferencesFor(state,entity){
 if(state.phase!=='recruit'||!state.ruleDerivedKeywordLifetimes?.length)return [];
 // A missing/expired Reborn layer must not erase an independent shield.
 state.ruleDerivedKeywordLifetimes=state.ruleDerivedKeywordLifetimes.filter(r=>r.targetId!==id(entity)
  ||['PLAY','HAND'].includes(entity?.tags?.ZONE)&&keywordValue(entity,r.keyword,['PLAY','HAND'])!==false);
 return (state.ruleDerivedKeywordLifetimes||[]).flatMap((prior,index)=>{
  let row=prior;
  if(row.gameId!==state.gameId||row.targetId!==id(entity)||(row.targetOwner??row.owner)!==entity.tags.CONTROLLER
   ||entity.tags.ZONE!==(row.targetZone==='hand'?'HAND':'PLAY')||keywordValue(entity,row.keyword,['PLAY','HAND'])!==true
   ||row.turn>state.turn||row.basis!=='confirmed-input-rule-inference'||row.lifecycleObserved!==false)return [];
  // Source revisions and the PTL message counter use different line domains.
  // Compare a field with its own captured revision, never with that counter.
  if(entity.tags.SILENCED===1&&!_modUtil.isDeepStrictEqual(entity.tagSources?.SILENCED??null,row.silenceRevision))return [];
  if(['source-linked-reborn','confirmed-minion-copy','source-linked-minion-copy','confirmed-triple-merge'].includes(row.identityChange)&&row.duration==='unverified-retention'){
   const reconciled=_reqBrainHeroCurrentStats().reconcileRetainedLayer(state,entity,row,{keyword:true});
   if(reconciled){state.ruleDerivedKeywordLifetimes[index]=reconciled;row=reconciled;}
  }
  if(row.targetCardId!==entity.cardId){
   row=restoreKnownNormalKeywordIdentity(state,entity,row);
   if(row!==prior)state.ruleDerivedKeywordLifetimes[index]=row;
  }
  const changedForm=row.targetCardId!==entity.cardId||entity.tagSnapshot?.kind==='reveal-or-change'&&entity.tagSnapshot.line!==row.targetSnapshotLine;
  if(changedForm||row.identityContinuityLost){
   const pair=catalog[row.targetCardId]?.identity.goldenId===entity.cardId||catalog[entity.cardId]?.identity.goldenId===row.targetCardId;
   if(changedForm&&!pair)row.identityContinuityLost=true;
   return [{...structuredClone(row),targetCardId:entity.cardId,observedTurn:state.turn,duration:'unverified-retention',
    reason:'keyword-lifetime-after-unbound-form-change'}];
  }
  const changedTurn=row.turn!==state.turn&&row.duration!=='permanent',changedControl=row.controlEpoch!==(state.keywordInferenceControlEpoch??0);
  return [{...structuredClone(row),observedTurn:state.turn,...(changedTurn||changedControl?
   {duration:'unverified-retention',reason:changedTurn?'keyword-lifetime-not-reconciled-after-turn-change':'keyword-lifetime-not-reconciled-after-control-change'}:{})}];
 });
}
function confirmedInferenceInput(state,pending,action,proof,{result,effectStatus,receiptLevel,actionAttemptId,growthSnapshot}={}){
 if(!state||!proof||result!=='ok'||effectStatus!=='confirmed'||receiptLevel!=='sendOption'||actionAttemptId!==pending.actionAttemptId
  ||state.gameId!==proof.gameId||state.turn!==proof.turn||state.phase!=='recruit'||growthSnapshot?.gameId!==proof.gameId
  ||growthSnapshot.turn!==proof.turn||growthSnapshot.playerId!==proof.owner||proof.sourceEntityId!==action.entityId
  ||proof.sourceCardId!==action.cardId||proof.targetId!==(['confirmed-zone-transfer','confirmed-triple-merge'].includes(proof.identityChange)?action.entityId
   :proof.sourceKind==='magnetic'?action.magneticExpected?.host.id:action.target))return false;
 return true;
}
function recordKeywordInference(state,pending,action,receipt={}){
 const proof=pending?.keywordProjection,{result,effectStatus,receiptLevel,actionAttemptId,growthSnapshot}=receipt;
 if(!confirmedInferenceInput(state,pending,action,proof,receipt))return null;
 if(proof.identityChange==='confirmed-zone-transfer')return recordKeywordTransfer(state,proof,actionAttemptId,growthSnapshot);
 if(proof.sourceKind==='heroPower'){
  const source=growthSnapshot.heroPowers?.find(e=>id(e)===proof.sourceEntityId&&e.cardId===proof.sourceCardId);
  if(action.kind!=='heroPower'||!source||source.tags.CONTROLLER!==proof.owner
   ||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']}))return null;
 }else if(action.kind!=='play'||growthSnapshot.hand?.some(e=>id(e)===action.entityId))return null;
 if(proof.identityChange==='confirmed-golden-form')return recordGoldenKeywordInference(state,proof,actionAttemptId,growthSnapshot);
 if(proof.keywordGrants){
  const records=proof.keywordGrants.map(grant=>recordKeywordInference(state,{...pending,keywordProjection:grant},action,
   {result,effectStatus,receiptLevel,actionAttemptId,growthSnapshot})).filter(Boolean);
  return records.length?{...proof,records}:null;
 }
 const target=state.entities.get(proof.targetId),observed=growthSnapshot[proof.targetZone??'board']?.find(e=>id(e)===proof.targetId&&e.cardId===proof.targetCardId),
  line=state.parser?.ptlPowerLines;
 if(!target||target.cardId!==proof.targetCardId||target.tags.CONTROLLER!==(proof.targetOwner??proof.owner)||target.tags.ZONE!=='PLAY'
  ||keywordValue(target,proof.keyword)!==true||keywordValue(observed,proof.keyword)!==true||!integer(line)||!line)return null;
 const prior=keywordInferencesFor(state,target).find(r=>r.keyword===proof.keyword);
 if(prior?.duration==='permanent')return null;
 if(proof.duration==='until-next-turn'&&proof.keywordBefore===true&&!proof.priorTemporary)return null;
 if(proof.duration==='unverified-retention'&&proof.keywordBefore===true&&!proof.priorTemporary&&!proof.priorUnbound)return null;
 const inference={...proof,basis:'confirmed-input-rule-inference',lifecycleObserved:false,actionAttemptId,ptlLine:line,
  controlEpoch:state.keywordInferenceControlEpoch??0,
  silenceRevision:structuredClone(target.tagSources?.SILENCED??null),targetSnapshotLine:target.tagSnapshot?.line??null,
  scope:'confirmed-input; controlled-same-entity-rule-inference; lifecycle-not-client-verified'};
 state.ruleDerivedKeywordLifetimes=[...(state.ruleDerivedKeywordLifetimes||[]).filter(r=>{const e=state.entities.get(r.targetId);
  return r.gameId===state.gameId&&['PLAY','HAND'].includes(e?.tags?.ZONE)&&e.tags.CONTROLLER===(r.targetOwner??r.owner)&&e.cardId===r.targetCardId
   &&!(r.targetId===proof.targetId&&r.keyword===proof.keyword);}),inference].slice(-64);
 return inference;
}
function recordKeywordTransfer(state,proof,actionAttemptId,snapshot){
 const target=state.entities.get(proof.targetId),zone=proof.transfer.to.zone==='HAND'?'hand':'board',
  observed=snapshot[zone]?.find(e=>id(e)===proof.targetId&&e.cardId===proof.targetCardId),line=state.parser?.ptlPowerLines,records=[];
 if(!target||!observed||target.cardId!==proof.targetCardId||target.tags.CONTROLLER!==proof.owner
  ||target.tags.ZONE!==proof.transfer.to.zone||!integer(line)||!line)return null;
 for(const layer of proof.layers){
  const prior=state.ruleDerivedKeywordLifetimes?.find(r=>r.targetId===proof.targetId&&r.keyword===layer.keyword
   &&r.targetCardId===proof.targetCardId&&r.actionAttemptId===layer.actionAttemptId),equal=_modUtil.isDeepStrictEqual;
  if(!prior||layer.controlEpoch!==(state.keywordInferenceControlEpoch??0)||keywordValue(target,layer.keyword,['PLAY','HAND'])!==true
   ||keywordValue(observed,layer.keyword,['PLAY','HAND'])!==true||target.tags.SILENCED===1&&!equal(target.tagSources?.SILENCED??null,layer.silenceRevision))continue;
  const migrated={...prior,targetOwner:proof.owner,targetZone:zone,targetSnapshotLine:target.tagSnapshot?.line??null,
   identityHistory:[...(prior.identityHistory||[]),{kind:proof.identityChange,from:proof.transfer.from,to:proof.transfer.to,actionAttemptId,ptlLine:line}]};
  state.ruleDerivedKeywordLifetimes[state.ruleDerivedKeywordLifetimes.indexOf(prior)]=migrated;records.push(migrated);
 }
 return records.length?{kind:proof.identityChange,actionAttemptId,records}:null;
}
function recordGoldenKeywordInference(state,proof,actionAttemptId,snapshot){
 const target=state.entities.get(proof.targetId),observed=snapshot.board?.find(e=>id(e)===proof.targetId&&e.cardId===proof.goldenCardId),
  line=state.parser?.ptlPowerLines,records=[];
 if(!target||!observed||target.cardId!==proof.goldenCardId||target.tags.CONTROLLER!==proof.owner
  ||target.tags.ZONE!=='PLAY'||!integer(line)||!line)return null;
 for(const layer of proof.layers){
  const prior=state.ruleDerivedKeywordLifetimes?.find(r=>r.targetId===proof.targetId&&r.keyword===layer.keyword
   &&r.targetCardId===proof.normalCardId&&r.actionAttemptId===layer.actionAttemptId),equal=_modUtil.isDeepStrictEqual;
  if(!prior||layer.basis!=='confirmed-input-rule-inference'||layer.lifecycleObserved!==false
   ||layer.controlEpoch!==(state.keywordInferenceControlEpoch??0)||keywordValue(target,layer.keyword)!==true
   ||keywordValue(observed,layer.keyword)!==true||target.tags.SILENCED===1&&!equal(target.tagSources?.SILENCED??null,layer.silenceRevision))continue;
  // Retain the original effect receipt and lifetime. This input changes only
  // the observed identity of that same entity; it grants no new keyword.
  const migrated={...prior,targetCardId:proof.goldenCardId,targetSnapshotLine:target.tagSnapshot?.line??null,
   identityHistory:[...(prior.identityHistory||[]),{kind:proof.identityChange,normalCardId:proof.normalCardId,
    goldenCardId:proof.goldenCardId,sourceCardId:proof.sourceCardId,duration:proof.formDuration,turn:proof.turn,actionAttemptId,ptlLine:line}]};
  state.ruleDerivedKeywordLifetimes[state.ruleDerivedKeywordLifetimes.indexOf(prior)]=migrated;records.push(migrated);
 }
 return records.length?{kind:proof.identityChange,actionAttemptId,records}:null;
}
module.exports={IDS,profile,bind,withCurrentTier,tokenSemanticRule,linkedSpellcraftToken,minionSpellcraftRule,validateAction,statLifetime,applyLifetime,nextTurn,nativeHandRule,captureRetention,verifyRetention,confirmedInferenceInput,
 conditionalPrimary,projectConditional,captureConditional,verifyConditional,prepareKeywordInference,keywordInferencesFor,recordKeywordInference,
 keywordTransferExpected,decorateKeywordTransfer,captureKeywordTransfer,verifyKeywordTransfer,prepareGoldenKeywordInference,restoreKnownNormalKeywordIdentity};
