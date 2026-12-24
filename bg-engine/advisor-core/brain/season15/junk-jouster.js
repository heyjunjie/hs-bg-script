'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { read: active } = require('../../data/current-activity');
const { read: slot } = require('../../data/current-script-slots');
const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const ids = new Set(['BG34_175','BG34_175_G']);
const keys = ['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];

function inspect({clientBuild,playerId,board},cardFor) {
  const sources = [];
  if (clientBuild !== SEASON_15_BUILD) return sources;
  const { records } = seasonCardData(clientBuild).catalog;
  for (const unit of board) {
    if (!ids.has(unit.cardId)) continue;
    const silenced = active(unit,'SILENCED').value, dormant = active(unit,'DORMANT').value;
    if (silenced || dormant) continue;
    const card = cardFor(unit.cardId), record = records[unit.cardId];
    const amounts = [slot(unit,1).value,slot(unit,2).value];
    if (unit.tags.CONTROLLER!==playerId||unit.tags.ZONE!=='PLAY'||unit.tags.CARDTYPE!=='MINION'
      ||silenced!==false||dormant!==false||card?.dbfId!==record.identity.dbfId||amounts.includes(null)) return null;
    const printed = record.printed.templateText??record.printed.text;
    const rendered = printed.replace('{0}',String(amounts[0])).replace('{1}',String(amounts[1]));
    if (card.text!==printed || (unit.tags.CARDTEXT!=null&&![printed,rendered].includes(unit.tags.CARDTEXT))) return null;
    sources.push({entityId:unit.id,cardId:unit.cardId,amounts});
  }
  return sources;
}

function verify(expected,before,after) {
  if (!expected.junkJouster) return true;
  const { sources, donors } = expected.junkJouster;
  const sameSource = capture => sources.every(expectedSource=>capture.magneticSources?.some(actual=>
    actual?.id===expectedSource.entityId&&actual.cardId===expectedSource.cardId&&actual.zone==='PLAY'
    &&actual.controller===expected.host.controller&&!actual.silenced&&!actual.dormant
    &&equal(expectedSource.amounts,keys.map(key=>actual.scriptData[key]))));
  if (!sameSource(before)||!sameSource(after)) return false;
  const total = [0,1].map(i=>sources.reduce((sum,source)=>sum+source.amounts[i],0)*donors);
  return before.boardMinions.every(entity => {
    const prior = before.boardStats[entity.id], settled = after.boardStats[entity.id];
    const host = entity.id===expected.host.id;
    const donor = host ? [expected.source.attack+(expected.interpreters?.attack??0),
      expected.source.health+(expected.interpreters?.health??0)] : [0,0];
    const copied = (expected.copies?.recipients||[]).find(row=>row.entityId===entity.id);
    return after.boardMinions.some(row=>row.id===entity.id&&row.cardId===entity.cardId)
      &&prior?.every((amount,i)=>settled?.[i]>=amount+total[i]+donor[i]*(expected.repeats??1)
        +(copied?(i===0?copied.attack:copied.health):0));
  });
}

module.exports = { inspect, verify };
