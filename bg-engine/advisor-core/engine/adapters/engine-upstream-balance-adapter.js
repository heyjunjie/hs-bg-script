'use strict';
// Selected 37.0.2 card hooks retain the bundled core and its local adapters.
const path=require('node:path'),fs=require('node:fs'),Module=require('node:module'),loader=require('../../data/upstream-rule-loader'),installed=new WeakMap(),
 definitions=new Map(require('../../data/sources/balance-37.0.2-256589.json').cards.map(row=>[row.definition.cardId,row.definition]));
const questAuraIds=new Set(['BG24_Reward_125','BG24_Reward_364']),catalog=require('../../data/card-catalog.json').records;
const ATTACK_DEATH_QUEST_REWARD='BG24_Reward_364',ATTACK_DEATH_QUEST_AURA='BG24_Reward_364e';
const rules=[
 ['minion/dark-paradox','DarkParadoxBattlecry',['onSpawned','stripAurasFromSelf','onGlobalInfoUpdated']],
 ['minion/eredar-escapist','EredarEscapist',['afterHeroDamaged']],
 ['minion/living-azerite','LivingAzerite',['onTavernSpellCast']],
 ['minion/murcules','Murcules',['onMinionKilled']],
 ['minion/shamanic-tidecaller','ShamanicTidecaller',['onTavernSpellCast']],
 ['minion/ship-master-eudora','ShipMasterEudora',['deathrattleSpawn']],
 ['minion/ultraviolet-ascendant','UltravioletAscendant',['startOfCombat']],
 ['minion/twilight-tidehunter','TwilightTidehunter',['onTavernSpellCast']],
 ['bg-spell/misplaced-tea-set','MisplacedTeaSet',['castTavernSpell']],
 ['bg-spell/wave-of-gold','WaveOfGold',['castTavernSpell']],
 ['trinket/miniature-ship','MiniatureShip',['afterTavernSpellCast']],
 ['trinket/trusty-crowbar','TrustyCrowbar',['onCardAddedToHand']],
];
function currentDefinition(cards,cardId){
 const d=definitions.get(cardId),c=cards?.getCard?.(cardId,false),t=d?.tags;
 return cards?.cardsSource?.immutable===true&&!!d&&c?.id===cardId&&c.dbfId===d.dbfId
  &&c.set==='Battlegrounds'&&c.type===(t.CARDTYPE===4?'Minion':t.CARDTYPE===44?'Battleground_trinket':'Battleground_spell')&&c.text===t.CARDTEXT
  &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===(t['TAG_SCRIPT_DATA_NUM_'+n]??null));
}
function currentQuestAuraDefinition(cards,cardId){
 const f=catalog[cardId],c=cards?.getCard?.(cardId,false);
 return cards?.cardsSource?.immutable===true&&c?.id===cardId&&c.dbfId===f.identity.dbfId
  &&c.set==='Battlegrounds'&&c.type==='Battleground_quest_reward'&&c.text===f.printed.templateText
  &&f.printed.scriptSlots.every((value,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===value);
}
function applyQuestAttackDeathAura(entity,gameState){
 entity.attack+=7;
 entity.maxAttack+=7;
 entity.health+=7;
 entity.maxHealth+=7;
 entity.enchantments.push({cardId:ATTACK_DEATH_QUEST_AURA,originEntityId:undefined,
  timing:gameState.sharedState.currentEntityId++});
}
function installQuestAuraGrant(simDir){
 const quests=require(path.join(simDir,'dist/simulation/quest.js')),original=quests.onQuestProgressUpdated;
 quests.onQuestProgressUpdated=function(hero,quest,board,gameState){
  if(quest.RewardDbfId!==catalog[ATTACK_DEATH_QUEST_REWARD].identity.dbfId
   ||!currentQuestAuraDefinition(gameState.allCards,ATTACK_DEATH_QUEST_REWARD))
   return original.call(this,hero,quest,board,gameState);
  const before=hero.questRewardEntities.length,result=original.call(this,hero,quest,board,gameState);
  // An aura begins on reward creation, before a later entry or attack.
  // Apply the layer directly, following the SDK's existing 125 grant rule.
  if(hero.questRewardEntities.length>before)
   for(const entity of board)applyQuestAttackDeathAura(entity,gameState);
  return result;
 };
 return {module:'simulation/quest',cardIds:[ATTACK_DEATH_QUEST_REWARD],hooks:['onQuestProgressUpdated']};
}
function installQuestAuraRemoval(simDir){
 const file=path.join(simDir,'dist/simulation/add-minion-to-board.js'),births=require(file),
  original=births.removeAurasFromSelf,text=fs.readFileSync(file,'utf8'),start=text.indexOf('const removeAurasFromSelf ='),
  body=text.slice(start)
   .replace(/(case "BG24_Reward_125":\s+if \(applyAttackAuras\) \{\s+entity\.attack = Math\.max\(0, entity\.attack - )7(\);\s+entity\.maxAttack = Math\.max\(0, entity\.maxAttack - )7(\);)/,
    (_,attack,maxAttack,end)=>attack+'4'+maxAttack+'4'+end)
   .replace('entity.maxHealth = Math.max(1, entity.health - 7);','entity.maxHealth = Math.max(1, entity.maxHealth - 7);'),
  compiled=new Module(file,module);
 compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
 compiled._compile(text.slice(0,start)+body,file);
 births.removeAurasFromSelf=function(entity,board,hero,gameState,...rest){
  const selected=(hero.questRewards||[]).filter(id=>questAuraIds.has(id));
  return (selected.length&&selected.every(id=>currentQuestAuraDefinition(gameState.allCards,id))
   ?compiled.exports.removeAurasFromSelf:original).call(this,entity,board,hero,gameState,...rest);
 };
 return {module:'simulation/add-minion-to-board',cardIds:[...questAuraIds],hooks:['removeAurasFromSelf']};
}
function install({simDir,version,refVersion}){
 const metadata={id:'selected-upstream-balance-37.0.2/v1',engine:version,reference:refVersion,
  upstreamVersion:'1.1.779',upstreamReference:'3.0.221',sourceBuild:'37.0.2.256589'};
 if(version!=='1.1.773'||refVersion!=='3.0.218')return {...metadata,installed:false,reason:'different-engine-version'};
 const mappings=require(path.join(simDir,'dist/cards/impl/_card-mappings.js')).cardMappings;
 if(installed.has(mappings))return installed.get(mappings);
 const utils=require(path.join(simDir,'dist/utils.js'));
 const selected=[];
 for(const [name,exportName,methods]of rules){
  const file='dist/cards/impl/'+name+'.js',hook=require(path.join(simDir,file))[exportName],
   upstream=loader.load(simDir,file)[exportName];
  for(const method of methods){
   const original=hook[method];
   hook[method]=function(source,input,...rest){
    const cardId=typeof source==='string'?source:source.cardId;
    if(!currentDefinition(input.gameState?.allCards,cardId))return original.call(this,source,input,...rest);
    if(name==='minion/ship-master-eudora'&&cardId==='BG33_828_G'){
     // The two separate grants can each trigger a recipient's stat callbacks.
     const {boardWithDeadEntity:board,boardWithDeadEntityHero:hero,gameState}=input;
     utils.addStatsToBoard(source,board,hero,8,8,gameState);
     utils.addStatsToBoard(source,board,hero,8,8,gameState);
     return [];
    }
    return upstream[method].call(this,source,input,...rest);
   };
  }
  selected.push({module:name,cardIds:[...hook.cardIds],hooks:methods});
 }
 selected.push(installQuestAuraRemoval(simDir),installQuestAuraGrant(simDir));
 const result=Object.freeze({...metadata,installed:true,selected,
  scope:'fixed current definitions only; historical hooks and all subsequent local adapters retained'});
 installed.set(mappings,result);return result;
}
module.exports={install,applyQuestAttackDeathAura,ATTACK_DEATH_QUEST_REWARD,ATTACK_DEATH_QUEST_AURA};
