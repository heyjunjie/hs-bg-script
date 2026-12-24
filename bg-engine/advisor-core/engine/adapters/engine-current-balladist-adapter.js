'use strict';
const { CURRENT_CARDS_SHA256: SOURCE, SUPPORTED_CURRENT_ENGINE, isImmutableBoundCards: selected, verifyEngineHookFile, compilePatchedModule } = require('../adapter-kit');
const { sha256Hex } = require('../../shared/hash');
const ID='frozen-current-balladist/v1',HASH='3ee2c35fdf58d33a30a896c91f98e014749490cd0c3ab3023de3d31ceca291a7',installed=new WeakMap();
const FUNCTION_HASH='bf61db9b1e73dbcf7317e520b495eddc3029aae019b7f504dec55bb933da049d';
const currentImplementations=new WeakMap();
const defs={BG26_814:{dbf:99011,repeat:1},BG26_814_G:{dbf:99012,repeat:2}};
const plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),integer=n=>Number.isSafeInteger(n)&&n>=0;
function fail(source,field){throw Error('unknown-current-combat-input:balladist:'+source.entityId+':'+field);}
function assertCurrentSource(source,cards){
 const d=defs[source.cardId];if(!d)return;
 if(source.silenced===true||source.dormant===true)return null;
 if(source.silenced!==false||source.dormant!==false)fail(source,'activity');
 const pair=[source.scriptDataNum1,source.scriptDataNum2],witness=source.balladistCurrentObservation;
 if(!Number.isFinite(source.health)||source.health<=0)fail(source,'health');
 if(pair.some(n=>!integer(n)))fail(source,'balladist-current-tuple');
 if(!witness||witness.entityId!==source.entityId||witness.cardId!==source.cardId||!Array.isArray(witness.pair)
  ||witness.pair.length!==2||witness.pair.some((n,i)=>n!==pair[i]))fail(source,'balladist-current-origin');
 const c=cards.getCard(source.cardId,false),ending='（在本回合中你每花费一枚铸币都会提升！）',twice=d.repeat===2?'，触发两次':'',
  health='战吼：使一个海盗获得+{1}生命值'+twice+'。'+ending,
  both='战吼：使一个海盗获得+{0}/+{1}'+twice+'。'+ending,template=health+'@'+both;
 if(c?.id!==source.cardId||c.dbfId!==d.dbf||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==template
  ||JSON.stringify(c.races)!=='["PIRATE"]'||JSON.stringify(c.mechanics)!=='["BATTLECRY"]'
  ||c.techLevel!==4||c.attack!==(d.repeat===1?3:6)||c.health!==(d.repeat===1?4:8)
  ||![0,2,null,null,null,null].every((v,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===v)
  ||[3,4,5,6].some(n=>source['scriptDataNum'+n]!=null))fail(source,'balladist-definition');
 const render=t=>t.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 // A health-only visible branch cannot contradict a nonzero attack tuple.
 const allowed=[template,both,render(both),...(pair[0]===0?[health,render(health)]:[])];
 if(source.cardText!=null&&!allowed.includes(plain(source.cardText)))fail(source,'balladist-current-text');
 return pair;
}
function install({simDir,version,refVersion}){
 const verified=verifyEngineHookFile({id:ID,simDir,relFile:'dist/cards/impl/minion/lovesick-balladist.js',version,refVersion,supportedEngines:SUPPORTED_CURRENT_ENGINE,expectedHookSha256:HASH});
 if(!verified.ok)return {...verified.metadata,installed:false,reason:verified.reason};
 const {metadata,file,bytes}=verified;
 const hook=require(file).LovesickBalladist;if(installed.has(hook))return installed.get(hook);
 if(sha256Hex(hook.battlecry.toString())!==FUNCTION_HASH)
  return {...metadata,installed:false,reason:'different-engine-function'};
 // Approved G77 exact-reference transform: imports, target selection, tribe,
 // random picker, source object, board ownership and stat machinery stay SDK.
 // Only the stale scalar and obsolete attack branch change. Nothing on disk,
 // no entity/identity swaps, no interception or replacement of modifyStats.
 const replacements=[
  ['        const balladistMultiplier = minion.cardId === "BG26_814" ? 1 : 2;\n        const balladistStats = balladistMultiplier * ((_a = minion.scriptDataNum1) !== null && _a !== void 0 ? _a : 0);',
   '        const balladistStats = minion.scriptDataNum2;'],
  ['(0, stats_1.modifyStats)(balladistTarget, minion, 0, balladistStats, targetBoard, targetHero, input.gameState);',
   '(0, stats_1.modifyStats)(balladistTarget, minion, minion.scriptDataNum1, balladistStats, targetBoard, targetHero, input.gameState);'],
  ['            if ((_b = input.hero.trinkets) === null || _b === void 0 ? void 0 : _b.some((t) => t.cardId === "BG30_MagicItem_987")) {\n                (0, stats_1.modifyStats)(balladistTarget, minion, balladistStats, 0, targetBoard, targetHero, input.gameState);\n            }',''],
 ];
 let text=bytes.toString('utf8');for(const [from,to]of replacements){if(text.split(from).length!==2)return {...metadata,installed:false,reason:'different-engine-transform'};text=text.replace(from,to);}
 const transformedExports=compilePatchedModule(file,text,module);
 const current=transformedExports.LovesickBalladist.battlecry,original=hook.battlecry;
 currentImplementations.set(hook,current);
 hook.battlecry=function(source,input){
  if(!selected(input.gameState?.allCards)||!defs[source.cardId])return original.apply(this,arguments);
  const pair=assertCurrentSource(source,input.gameState.allCards);if(!pair)return true;
  for(let n=0;n<defs[source.cardId].repeat;n++)current.call(this,source,input);
  return true;
 };
 const result=Object.freeze({...metadata,installed:true,hookSha256:HASH,originalFunctionSha256:FUNCTION_HASH,transformedSha256:sha256Hex(text),
  scope:'initial observed independent current tuple including zero; normal one and golden two fresh SDK selections/stat operations; known inactive no-op; generated/modified/future-growth/recruit/input/live/strength and whole-battle boundaries unverified'});
 installed.set(hook,result);return result;
}
function recruitBattlecry(hook,source,input){
 const current=currentImplementations.get(hook);
 if(!current)throw Error('balladist-current-recruit-hook-unbound');
 const pair=assertCurrentSource(source,input.gameState.allCards);if(!pair)return true;
 for(let n=0;n<defs[source.cardId].repeat;n++)current.call(hook,source,input);
 return true;
}
module.exports={install,assertCurrentSource,recruitBattlecry};
