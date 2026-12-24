'use strict';

const crypto = require('crypto');
const ID_FIELDS = ['gameId', 'turn', 'round', 'opponentId', 'combatId', 'snapshotHash'];
const OUTCOMES = ['won', 'tied', 'lost'];

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
}

function snapshotHash({ player, opponent, game, turn }) {
  return crypto.createHash('sha256').update(JSON.stringify(stable({ player, opponent, game, turn }))).digest('hex');
}

function combatAssociation(job) {
  const gameId = job.gameId || null;
  const turn = Number.isInteger(job.turn) && job.turn > 0 ? job.turn : null;
  const opponentId = job.opponentId ?? job.opponentPlayerId ?? job.opponentInfo?.playerId ?? job.opponent?.hero?.playerId ?? null;
  return {
    gameId, turn, round: turn == null ? null : Math.ceil(turn / 2), opponentId,
    combatId: job.combatId || (gameId && turn && opponentId != null ? `${gameId}:${turn}:${opponentId}` : null),
    snapshotHash: snapshotHash(job),
  };
}

function validAssociation(a) {
  return !!a && ID_FIELDS.every(k => a[k] !== null && a[k] !== undefined && a[k] !== '')
    && Number.isInteger(a.turn) && a.turn > 0 && a.round === Math.ceil(a.turn / 2);
}

function sameCombat(a, b) {
  return validAssociation(a) && validAssociation(b) && ID_FIELDS.every(k => a[k] === b[k]);
}

function completedIterations(raw) {
  const counts = OUTCOMES.map(k => raw?.[k]);
  return counts.every(n => Number.isSafeInteger(n) && n >= 0)
    && Number.isSafeInteger(counts.reduce((a, b) => a + b, 0)) ? counts.reduce((a, b) => a + b, 0) : 0;
}

function validOdds(odds) {
  return !!odds && OUTCOMES.every(k => Number.isFinite(odds[k]) && odds[k] >= 0 && odds[k] <= 100)
    && Math.abs(OUTCOMES.reduce((s, k) => s + odds[k], 0) - 100) < 0.21;
}

function assessCombatQuality(job, raw, { minIterations = 200 } = {}) {
  const missing = new Set();
  const limitations = new Set(['finite-sampling', 'no-common-random-seed']);
  const association = combatAssociation(job);
  for (const k of ID_FIELDS) if (association[k] == null) missing.add(`association.${k}`);
  for (const name of ['player', 'opponent']) {
    const side = job[name] || {};
    if (!side.hero?.cardId) missing.add(`${name}.hero.cardId`);
    for (const k of ['health', 'armor', 'tier']) if (!Number.isFinite(side.hero?.[k])) missing.add(`${name}.hero.${k}`);
    for (const k of ['board', 'hand', 'heroPowers', 'trinkets', 'questEntities', 'questRewards', 'questRewardEntities']) {
      if (!Array.isArray(side[k])) missing.add(`${name}.${k}`);
    }
    if (side.handKnown === false) missing.add(`${name}.hand`);
    if (!side.globalInfo || side.globalInfoKnown === false) missing.add(`${name}.globalInfo`);
    for (const field of side.missingFields || []) missing.add(`${name}.${field}`);
    for (const [i, m] of (side.board || []).entries()) {
      if (!m.cardId) missing.add(`${name}.board[${i}].cardId`);
      for (const k of ['attack', 'health', 'maxHealth']) if (!Number.isFinite(m[k])) missing.add(`${name}.board[${i}].${k}`);
      for (const field of m.missingFields || []) missing.add(`${name}.board[${i}].${field}`);
    }
    for (const field of ['hand', 'heroPowers', 'trinkets', 'questRewardEntities']) {
      for (const [i, entity] of (side[field] || []).entries()) {
        if (!entity.cardId) missing.add(`${name}.${field}[${i}].cardId`);
      }
    }
  }
  const game = job.game || {};
  if (!Number.isInteger(game.numberOfPlayersAlive) || game.numberOfPlayersAlive < 1 || game.numberOfPlayersAlive > 8) missing.add('game.numberOfPlayersAlive');
  if (!Object.hasOwn(game, 'damageCap')) missing.add('game.damageCap');
  if (game.damageCap > 0 && raw?.observedDamageCap !== game.damageCap) limitations.add('damage-cap-engine-derived');
  if (!Object.hasOwn(game, 'anomalyDbfId')) missing.add('game.anomalyDbfId');
  for (const field of game.missingFields || []) missing.add(`game.${field}`);
  // Presence in a card database is not proof of implementation for this patch.
  const coverage = job.coverage;
  const supported = coverage?.supported === false ? false : coverage?.supported === true && coverage.source ? true : null;
  if (supported !== true) limitations.add(supported === false ? 'unsupported-mechanisms' : 'mechanism-coverage-unverified');
  for (const reason of coverage?.limitations || []) limitations.add(reason);
  const seenTurn = job.opponentInfo?.seenTurn;
  const opponentAge = Number.isInteger(seenTurn) && seenTurn > 0 && seenTurn <= job.turn
    ? Math.ceil(job.turn / 2) - Math.ceil(seenTurn / 2) : seenTurn == null && job.kind === 'combat' ? 0 : null;
  if (opponentAge === null) missing.add('opponent.seenTurn');
  else if (opponentAge > 0) limitations.add('old-opponent-snapshot');
  const iterations = completedIterations(raw);
  const requestedIterations = raw?.requestedSimulations ?? raw?.options?.numberOfSimulations ?? null;
  const sampleComplete = raw?.complete !== false && !raw?.deadlineExceeded && !raw?.aborted && !raw?.stoppedEarly
    && (requestedIterations == null || iterations >= requestedIterations);
  if (iterations < minIterations) limitations.add('insufficient-iterations');
  if (!sampleComplete) limitations.add('incomplete-simulation');
  const oddsValid = validOdds({ won: raw?.wonPercent, tied: raw?.tiedPercent, lost: raw?.lostPercent });
  if (!oddsValid) limitations.add('invalid-probabilities');
  if (raw?.deadlineExceeded) limitations.add('evaluation-deadline');
  if (raw?.aborted) limitations.add('stale-state');
  for (const [count, field] of [['won', 'averageDamageWon'], ['lost', 'averageDamageLost']]) {
    if (raw?.[count] > 0 && (!Number.isFinite(raw[field]) || raw[field] < 0)) missing.add(`result.${field}`);
  }
  const complete = missing.size === 0;
  // Rankable: both boards are fully described, so two candidate orders or
  // boards of OURS can be compared against the same opponent snapshot. It
  // does not claim the odds are accurate (old snapshot, unverified coverage,
  // unknown global counters affect both candidates alike).
  const boardFields = [...missing].filter(k => /^(player|opponent)\.board/.test(k) || /hero\.cardId$/.test(k));
  const rankable = boardFields.length === 0 && (job.opponent?.board || []).length > 0
    && iterations >= Math.min(minIterations, 100) && oddsValid && sampleComplete;
  const usable = complete && supported === true && !(coverage?.limitations?.length) && opponentAge === 0
      && iterations >= minIterations && oddsValid && sampleComplete && validAssociation(association);
  const evidenceTier = usable ? 'absolute'
    : rankable && supported === true && !coverage?.limitations?.length
      ? 'differential' : 'coarse';
  return {
    rankable,
    evidenceTier,
    scenarioAgreement: null,
    complete, supported, opponentAge, missingFields: [...missing].sort(), iterations, requestedIterations, sampleComplete,
    limitations: [...limitations], supportSource: coverage?.source || null,
    usable,
  };
}

module.exports = { combatAssociation, snapshotHash, sameCombat, validAssociation, completedIterations, validOdds, assessCombatQuality };

function describeCombatRisk(result={}) {
 const q=result.quality||{};
 const absolute=q.usable===true && q.calibrated===true && q.opponentAge===0 && result.scenarioAgreement!==false;
 return {tier:absolute?'absolute':q.rankable?'differential':'unsupported',winProbability:absolute && validOdds(result.odds)?result.odds.won/100:null,fragile:result.scenarioAgreement===false,missingFields:q.missingFields||[],limitations:q.limitations||[]};
}
module.exports.describeCombatRisk=describeCombatRisk;

function currentAbsoluteOdds(odds,context={}) {
 if(!odds||!context.gameId||!Number.isInteger(context.turn)||odds.association?.gameId!==context.gameId||odds.association?.turn!==context.turn)return null;
 return describeCombatRisk({quality:odds.quality,odds,scenarioAgreement:odds.quality?.scenarioAgreement}).winProbability===null?null:odds;
}
module.exports.currentAbsoluteOdds=currentAbsoluteOdds;
