'use strict';
const _reqDiagnosticsEvaluationEvidence = () => require('../shared/canonical');
const plain = card => String(card?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
function flightyScoutRule(card) {
  if (!['BG34_140','BG34_140_G'].includes(card?.id) || card.set !== 'Battlegrounds' || card.type !== 'Minion') return null;
  if(card.id==='BG34_140_G')return plain(card)==='进击：召唤你手牌中攻击力最高的2个鱼人，其登场仅限本场战斗。'
    ?{race:'MURLOC',count:2}:null;
  const match = plain(card).match(/^进击：召唤你手牌中攻击力最高的(鱼人|随从)，其登场仅限本场战斗。$/);
  return match ? { race: match[1] === '鱼人' ? 'MURLOC' : null } : null;
}
function murkeyeRule(card) {
  if (!['BG22_403','BG22_403_G'].includes(card?.id) || card.set !== 'Battlegrounds' || card.type !== 'Minion') return null;
  const text = plain(card);
  if (card.id==='BG22_403' && text === '在你的回合结束时，触发一个相邻随从的战吼。') return { maxAdjacent: 1 };
  if (text === '在你的回合结束时，触发相邻随从的战吼。') return { maxAdjacent: 2 };
  if (card.id==='BG22_403_G' && text === '在你的回合结束时，触发相邻随从的战吼，触发两次。') return { maxAdjacent: 2, replays: 2 };
  return null;
}
function timewarpedMurkeyeRule(card, build) {
  if (build !== 260747 || !['BG34_Giant_318', 'BG34_Giant_318_G'].includes(card?.id)) return null;
  const fixed = require('./season-card-data').seasonCardData(build).card(card.id);
  return card.dbfId === fixed.dbfId && card.text === fixed.text ? { replays: card.id.endsWith('_G') ? 2 : 1 } : null;
}
function slaughterRule(card) {
  const fixed=require('./card-catalog.json').records.BG28_604;
  if(card?.id!=='BG28_604'||card.dbfId!==fixed.identity.dbfId||card.set!=='Battlegrounds'
    ||card.type!=='Battleground_spell'||card.text!==fixed.printed.templateText)return null;
  return {attack:8,health:0,cost:card.cost};
}

class RulesetRegistry {
  constructor(active){this.active=_reqDiagnosticsEvaluationEvidence().deepFreeze(structuredClone(active));this.previous=[];this.games=new Map();}
  forGame(gameId){if(!gameId)return this.active;if(!this.games.has(gameId))this.games.set(gameId,this.active);return this.games.get(gameId);}
  activate(candidate,{regressionPassed,compatibilityPassed,reportHash}={}){
    if(!candidate?.id||regressionPassed!==true||compatibilityPassed!==true||!/^[a-f0-9]{64}$/.test(reportHash||''))throw Error('ruleset-regression-and-compatibility-evidence-required');
    this.previous.push(this.active);this.active=_reqDiagnosticsEvaluationEvidence().deepFreeze({...structuredClone(candidate),status:'validated',validationReportHash:reportHash});return this.active;
  }
  rollback(){if(!this.previous.length)throw Error('no-previous-ruleset');this.active=this.previous.pop();return this.active;}
  endGame(gameId){this.games.delete(gameId);}
}
let defaults;
function currentRuleset(){return defaults??=_reqDiagnosticsEvaluationEvidence().deepFreeze(require('./bg-ruleset.json'));}
module.exports = { flightyScoutRule, murkeyeRule, timewarpedMurkeyeRule, slaughterRule, RulesetRegistry, currentRuleset };
