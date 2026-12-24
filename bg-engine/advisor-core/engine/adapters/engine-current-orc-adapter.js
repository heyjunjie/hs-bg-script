'use strict';
const { CURRENT_CARDS_SHA256: SOURCE, SUPPORTED_CURRENT_ENGINE, isImmutableBoundCards: selected, verifyEngineHookFile, compilePatchedModule } = require('../adapter-kit');
const { sha256Hex: sha } = require('../../shared/hash');
const HASH='47d746760c7d4dcdf9a65b6161c8087a7a252226072a19b2954fd3dcd9a7a503',FUNCTION_HASH='228cce6e83aab65d603d81bd76b4a5c4bbe718fb33aaba744f5057915bb998b7';
const defs={BGDUO_119:{dbf:105799,printed:2,stats:4},BGDUO_119_G:{dbf:105808,printed:4,stats:8}},installed=new WeakMap();
const integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
function fail(e,field){throw Error('unknown-current-combat-input:orc:'+e.entityId+':'+field);}
function assertCurrentSource(e,cards){
 const d=defs[e.cardId];if(!d)return;
 if(e.silenced===true||e.dormant===true)return null;
 if(e.silenced!==false||e.dormant!==false)fail(e,'activity');
 if(!Number.isFinite(e.health)||e.health<=0)fail(e,'health');
 const pair=[e.scriptDataNum1,e.scriptDataNum2],w=e.orcCurrentObservation;
 if(pair.some(n=>!integer(n)))fail(e,'current-tuple');
 if(!w||w.entityId!==e.entityId||w.cardId!==e.cardId||w.pair?.length!==2||w.pair.some((n,i)=>n!==pair[i]))fail(e,'current-origin');
 const c=cards.getCard(e.cardId,false),template='战吼：使一个随从获得+{0}/+{1}（在本局对战中，你的队伍每使用过一张兽人指挥都会提升）。';
 if(c?.id!==e.cardId||c.dbfId!==d.dbf||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==template
  ||(c.races||[]).length!==0||JSON.stringify(c.mechanics)!=='["BATTLECRY"]'||c.techLevel!==3||c.attack!==d.stats||c.health!==d.stats
  ||![d.printed,d.printed,null,null,null,null].every((v,i)=>(c.scriptNums?.[i]??null)===v
   &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===v))
  ||[3,4,5,6].some(n=>e['scriptDataNum'+n]!=null))fail(e,'definition');
 const rendered=template.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 if(e.cardText!=null&&![template,rendered].includes(plain(e.cardText)))fail(e,'current-text');
 return pair;
}
function install({simDir,version,refVersion}){
 const verified=verifyEngineHookFile({id:'frozen-current-orc/v1',simDir,relFile:'dist/simulation/battlecries.js',version,refVersion,supportedEngines:SUPPORTED_CURRENT_ENGINE,expectedHookSha256:HASH});
 if(!verified.ok)return {...verified.metadata,installed:false,reason:verified.reason};
 const {metadata,file,bytes}=verified;
 const hook=require(file);if(installed.has(hook))return installed.get(hook);
 if(sha(hook.triggerBattlecry.toString())!==FUNCTION_HASH)return {...metadata,installed:false,reason:'different-engine-function'};
 // G79 ruling: trusted original CommonJS bytes only; two case-local edits.
 // Both-board routing, random picker, outer multipliers and real stats remain SDK.
 const replacements=[
  ['const conductorTarget = (0, utils_1.pickRandom)(allMinions.filter((e) => (0, utils_2.hasCorrectTribe)(e, hero, reference_data_1.Race.ELEMENTAL, gameState.anomalies, gameState.allCards)));',
   'const conductorTarget = (0, utils_1.pickRandom)(allMinions.filter((e) => e.health > 0 && !e.definitelyDead));'],
  ['                        const multiplier = entity.cardId === "BGDUO_119" ? 1 : 2;\n                        const attackStats = 2 * (entity.scriptDataNum1 || 1) * multiplier;\n                        const healthStats = 2 * (entity.scriptDataNum1 || 1) * multiplier;',
   '                        const attackStats = entity.scriptDataNum1;\n                        const healthStats = entity.scriptDataNum2;'],
 ];
 let text=bytes.toString('utf8');for(const [from,to]of replacements){if(text.split(from).length!==2)return {...metadata,installed:false,reason:'different-engine-transform'};text=text.replace(from,to);}
 const transformedExports=compilePatchedModule(file,text,module);
 const current=transformedExports.triggerBattlecry,original=hook.triggerBattlecry;
 // Consult the original export dynamically: existing shared helper identities,
 // runtime observers and Brann/other outer modifiers must not fork on compile.
 Object.defineProperty(transformedExports,'computeBattlecryMultiplier',{get:()=>hook.computeBattlecryMultiplier});
 const guarded=function(board,hero,entity,otherBoard,otherHero,gameState){
  if(!defs[entity.cardId]||!selected(gameState?.allCards))return original.apply(this,arguments);
  if(!assertCurrentSource(entity,gameState.allCards))return;
  return current.apply(this,arguments);
 };
 hook.triggerBattlecry=guarded;transformedExports.triggerBattlecry=guarded;
 const result=Object.freeze({...metadata,installed:true,hookSha256:HASH,originalFunctionSha256:FUNCTION_HASH,transformedSha256:sha(text),
  scope:'initial observed independent current slot1/2 once per real trigger; living any-minion SDK selection on both boards with unchanged source/stat/event and outer multipliers; missing/generated/changed origins rejected; known inactive no-op; future team history, recruit, input, receipts, live and strength remain unverified'});
 installed.set(hook,result);return result;
}
module.exports={install,assertCurrentSource};
