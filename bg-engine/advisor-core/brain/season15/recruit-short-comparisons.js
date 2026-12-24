'use strict';

const { matchesLegalAction, samePlannedAction } = require('../../actions');
const { buildRecruitCandidates } = require('../recruit-candidates');
const { evaluateBoardTempo, observedBodyValue } = require('../board-value');
const { goldUtility } = require('../value-ledger');
const { planCandidateSequence, matchesKnownStep } = require('../resource-closure');
const { projectOwnedShopCard } = require('../tavern-spell-purchase');

function visibleTripleOpening(state, root, purchases) {
  const cards = state.brain.cards;
  const { copyAcquisition } = require('../copy-eligibility');
  const offers = new Map();
  for (const purchase of purchases) {
    if (!purchase.addHand || purchase.action.healthPurchaseExpected || purchase.action.healthCost > 0) continue;
    const group = offers.get(purchase.action.cardId) ?? new Map();
    group.set(purchase.action.entityId, purchase);
    offers.set(purchase.action.cardId, group);
  }
  for (const group of offers.values()) {
    if (group.size < 2) continue;
    const rows = [...group.values()];
    const copy = copyAcquisition(rows[0].addHand, root, cards);
    const needed = copy.requiredCopies - copy.ownedIds.length;
    if (!copy.eligible || needed < 2 || needed > rows.length
      || copy.ownedIds.some(id => root.board.some(entity => entity.id === id))) continue;
    const sequence = rows.slice(0, needed);
    if (sequence.reduce((cost, row) => cost + row.cost, 0) > root.gold) continue;
    const last = sequence.pop();
    const legal = state.legal.filter(option => matchesLegalAction(last.action, option));
    const cache = new WeakMap();
    const resolve = (node, details) => {
      const source = node.shop.find(entity => entity.id === last.shopEntity);
      if (!source || !copyAcquisition(source, node, cards).completes) return null;
      if (!cache.has(node)) {
        // The final buy is rebuilt by the existing rules against the successor.
        // Only a fresh observed hand can make that buy executable in the game.
        const bound = buildRecruitCandidates({ brain: state.brain, ctx: { ...state.ctx, ...node },
          state: state.bgState, legal, previousCombat: state.previousCombat, forecastBudget: details?.forecastBudget })
          .find(row => row.action.entityId === last.shopEntity && row.action.tripleExpected?.stage === 'acquisition');
        cache.set(node, bound);
      }
      return cache.get(node);
    };
    sequence.push({ ...last, addHand: undefined, forecastOnly: true, terminal: true,
      candidateForState: resolve, costForState: node => resolve(node)?.cost ?? null,
      actionForState: (node, details) => {
        const bound = resolve(node, details);
        return bound?.actionForState ? bound.actionForState(node, details) : bound?.action ?? null;
      },
      validate: node => {
        const bound = resolve(node);
        return Boolean(bound && (!bound.validate || bound.validate(node)));
      },
    });
    const first = sequence[0];
    sequence[0] = { ...first, actionForState: (node, details) => {
      const action = first.actionForState ? first.actionForState(node, details) : first.action;
      return action && { ...action, reason: '购买当前酒馆可凑三连的随从，到账后按新选项重算' };
    } };
    return sequence;
  }
  return [];
}

function shortValuation(total, components = {}) {
  return { total, components, foundationValuation: {
    total, components: Object.entries(components).map(([component, value]) => ({
      component, value, actualOrPotential: 'potential', source: 'short-recruit-comparison',
    })),
  } };
}

function searchClosedSequence(runSearch, root, sequence, budgetMs, evaluate, scope, oneLinePerInput = false) {
  return runSearch({ candidates: sequence, budgetMs, maxDepth: sequence.length,
    width: 2, maxLines: 2, orderedOpening: sequence, evaluationKey: scope, oneLinePerInput, evaluate,
  }).lines.filter(line => line.steps.length === sequence.length && line.completion?.closed === true
    && line.score > 0 && line.resourceOutcome?.boardSize >= root.board.length)
    .map(line => ({ ...line, scope }));
}

function weakestObservedSale(state, actions, candidates, legal, mayReplace, bodyValue) {
  return actions.sells.flatMap(({ entity, entityId }) => {
    if (!mayReplace(entity) || state.synergyGraph?.isEmergentCore(entity)) return [];
    const body = bodyValue(entity.raw);
    const row = Number.isFinite(body) && candidates.find(c => c.action.kind === 'sell' && c.removeBoard === entityId
      && !c.terminal && !c.modelBoundary && legal.some(option => matchesLegalAction(c.action, option)));
    return row ? [{ row, body }] : [];
  }).sort((a, b) => a.body - b.body)[0];
}

function compareRecruitTriple({state, root, actions, candidates, legal, remainingMs, budgetMs, curve, runSearch, mayReplace}) {
  if (budgetMs <= 0 || !Number.isFinite(remainingMs) || root.board.length !== state.boardMax) return [];
  const purchases = candidates.filter(row => row.action.kind === 'buy' && legal.some(g => matchesLegalAction(row.action, g)));
  const triple = purchases.find(row => row.action.tripleExpected?.stage === 'acquisition');
  const sequence = triple ? [triple] : visibleTripleOpening(state, root, purchases);
  if (!sequence.length) return [];
  const cards = state.brain.cards;
  const bodyContext = { cards, playerId: root.playerId, boardSize: root.board.length, opponentThreat: state.ctx?.opponentThreat };
  const sale = weakestObservedSale(state, actions, candidates, legal, mayReplace,
    entity => observedBodyValue(entity, bodyContext))?.row;
  const time = sequence.reduce((sum, row) => sum + row.durationMs, 0);
  if (!sale || time + sale.durationMs + state.brain.actionDuration('play') + 600 >= remainingMs) return [];
  const model = require('../triple-reward');
  const value = (node, details) => model.evaluateTripleState(node, preview => {
    const tempo = evaluateBoardTempo(preview.board, { ...state.ctx, ...preview, cards,
      forecastRecipients: model.deploymentBinding(preview), forecastBudget: details?.forecastBudget });
    const economy = shortEconomy(preview,root,curve);
    return shortValuation(tempo + economy, { tempo, economy });
  }, { cards, replacementEntityId: sale.removeBoard, forecastBudget: details?.forecastBudget });
  return searchClosedSequence(runSearch,root,sequence,Math.min(budgetMs,triple?150:240),value,
    'current-triple-replacement-option',!triple);
}

function shortEconomy(node, root, curve) {
  return goldUtility(node.gold) + (node.flags?.recruitOptionValue || 0)
    + (node.tier - root.tier) * (curve.eligible ? curve.scores.upgrade - curve.scores.stay : 0);
}

function compareHeldHandRelease({root,cards,candidates,budgetMs,runSearch}) {
  if (!candidates.length || budgetMs <= 0) return [];
  const bodyContext = { cards, playerId: root.playerId, boardSize: root.board.length };
  const release = runSearch({ candidates, budgetMs, maxDepth: 1, width: 2,
    evaluationKey: 'current-hand-release', oneLinePerInput: true,
    evaluate: node => shortValuation(node.board.reduce((sum,entity)=>sum+(observedBodyValue(entity,bodyContext)??0),0)
      + goldUtility(node.gold) + (node.flags?.recruitOptionValue || 0)) });
  return release.lines.filter(line => line.score > 0 && line.completion?.closed === true
      && line.resourceOutcome?.handSize < root.hand.length && line.resourceOutcome?.boardSize >= root.board.length)
    .map(line => ({...line,scope:'current-hand-release'}));
}

function compareShopDeployment({ state, root, candidates, legal, curve, searchInput, budgetMs = 90,
  retained = null, mayReplace, counterValues = null }) {
  const full = root.board.length >= state.boardMax;
  if (budgetMs <= 0 || full && !retained && !counterValues) return [];
  const requiredBoard = full ? root.board.length : root.board.length + 1;
  const cards = state.brain.cards;
  const bodyContext = { cards, playerId: root.playerId, boardSize: root.board.length, opponentThreat: state.ctx?.opponentThreat };
  const value = entity => observedBodyValue(entity, bodyContext);
  const knownBodies = state.round >= 7 ? root.board.map(value).filter(Number.isFinite) : [];
  const minimumBody = knownBodies.length ? Math.min(...knownBodies) : 0;
  const openings = candidates.flatMap(buy => {
    if (buy.action.kind !== 'buy' || buy.addHand?.tags?.CARDTYPE !== 'MINION'
      || !legal.some(option => matchesLegalAction(buy.action, option))) return [];
    if (retained && (buy.shopEntity !== retained.entityId || buy.action.cardId !== retained.cardId
      || buy.action.healthPurchaseExpected || buy.action.healthCost > 0 || buy.cost > root.gold)) return [];
    const play = candidates.find(row => row.action.kind === 'play' && row.handEntity === buy.addHand.id
      && row.addBoard && !row.action.magneticExpected && !row.action.magneticOnly);
    const body = play && value(play.addBoard), counter = counterValues?.get(buy.shopEntity) ?? 0;
    if (counterValues && (!counter || buy.action.healthPurchaseExpected || buy.action.healthCost > 0)) return [];
    return body > 0 && body + counter >= minimumBody ? [{ buy, play, body: body + counter }] : [];
  }).sort((a, b) => b.body - a.body).slice(0, 2);
  const scope = counterValues ? 'current-counter-deployment'
    : retained ? 'current-retained-shop-deployment' : 'current-shop-deployment';
  const boardValue = node => node.board.reduce((total, entity) => total + (value(entity) ?? 0), 0);
  const input = searchInput({ budgetMs, maxDepth: full ? 3 : 2, evaluationKey: scope,
    evaluate: (node, details) => {
      const tempo = counterValues
        ? evaluateBoardTempo(node.board, { ...state.ctx, ...node, cards, forecastBudget: details?.forecastBudget })
        : boardValue(node);
      const counterTech = counterValues ? node.board.reduce((sum, entity) => sum + (counterValues.get(entity.id) ?? 0) * .5, 0) : 0;
      return shortValuation(tempo + counterTech + shortEconomy(node, root, curve), { tempo, ...(counterValues ? { counterTech } : {}) });
    } });
  for (const { buy, play, body } of openings) {
    const sale = full ? state.board.filter(unit => mayReplace(unit) && !state.synergyGraph?.isEmergentCore(unit))
      .flatMap(unit => {
        const current = value(unit.raw);
        const row = current != null && current < body && candidates.find(c => c.action.kind === 'sell'
          && c.removeBoard === unit.id && !c.terminal && !c.modelBoundary
          && legal.some(option => matchesLegalAction(c.action, option)));
        return row ? [{ row, current }] : [];
      }).sort((a, b) => a.current - b.current)[0]?.row : null;
    if (full && !sale) continue;
    const sequence = !full ? [buy, play] : buy.action.purchaseTrinketExpected?.requested > 0
      ? [sale, buy, play] : [buy, sale, play];
    const line = planCandidateSequence(input, sequence);
    if (line?.score > 0 && line.resourceOutcome.boardSize >= requiredBoard) {
      return [{ ...line, scope }];
    }
  }
  return [];
}

function compareOwnedReplacement({ state, actions, root, candidates, legal, curve, searchInput, budgetMs,
  mayReplace, preserveHeld, evaluate = null }) {
  if (budgetMs <= 0 || root.board.length !== state.boardMax || !state.hand.some(unit => unit.isMinion)) return [];
  const cards = state.brain.cards;
  const bodyContext = { cards, playerId: root.playerId, boardSize: root.board.length, opponentThreat: state.ctx?.opponentThreat };
  const value = entity => observedBodyValue(entity, bodyContext);
  const sale = weakestObservedSale(state, actions, candidates, legal, mayReplace, value);
  if (!sale) return [];
  const held = new Set(state.hand.filter(unit => unit.isMinion && !preserveHeld(unit)).map(unit => unit.id));
  const opening = candidates.flatMap(row => {
    if (row.action.kind !== 'play' || !held.has(row.handEntity ?? row.action.entityId)
      || !row.addBoard || row.removeBoard != null || row.action.sacrificesFriendly
      || row.action.magneticExpected || row.action.magneticOnly) return [];
    const body = value(row.addBoard);
    return body > sale.body ? [{ row, body }] : [];
  }).sort((a, b) => b.body - a.body)[0];
  if (!opening) return [];
  const input = searchInput({ budgetMs, maxDepth: 2,
    ...(evaluate ? { evaluate } : { evaluationKey: 'current-owned-replacement',
      evaluate: (node, details) => {
        const tempo = evaluateBoardTempo(node.board, { ...state.ctx, ...node, cards, forecastBudget: details?.forecastBudget });
        const economy = shortEconomy(node, root, curve);
        return shortValuation(tempo + economy, { tempo, economy });
      } }) });
  const line = planCandidateSequence(input, [sale.row, opening.row]);
  return line?.score > 0 && line.resourceOutcome.boardSize === root.board.length
    ? [{ ...line, scope: 'current-owned-replacement' }] : [];
}

function compareConfirmedRefill({ state, root, candidates, legal, curve, searchInput, budgetMs }) {
  if (budgetMs <= 0 || state.requiredBoardSize !== root.board.length + 1) return [];
  const expected = state.snap?.executionObligation?.steps?.[0];
  if (expected?.kind !== 'play') return [];
  const candidate = candidates.find(row => row.addBoard && !row.removeBoard && !row.action.sacrificesFriendly
    && !row.action.magneticOnly && !row.action.magneticExpected && matchesKnownStep(row.action, expected)
    && root.hand.some(unit => unit.id === row.handEntity && unit.cardId === row.action.cardId)
    && legal.some(option => matchesLegalAction(row.action, option)));
  if (!candidate) return [];
  const context = { cards: state.brain.cards, playerId: root.playerId, boardSize: state.requiredBoardSize };
  const input = searchInput({ budgetMs, maxDepth: 1, evaluationKey: 'confirmed-sale-owned-refill',
    evaluate: node => shortValuation(node.board.reduce((sum, unit) => sum + (observedBodyValue(unit, context) ?? 0), 0)
      + shortEconomy(node, root, curve)) });
  const line = planCandidateSequence(input, [candidate]);
  return line?.score > 0 && line.resourceOutcome.boardSize >= state.requiredBoardSize
    ? [{ ...line, scope: 'confirmed-sale-owned-refill' }] : [];
}

function compareShopCombatSpells({ state, root, candidates, legal, searchInput, runSearch, available }) {
  if (state.requiredBoardSize > root.board.length) return [];
  const lines = [], seen = new Set();
  const bodyContext = { cards: state.brain.cards, playerId: root.playerId, boardSize: root.board.length };
  const evaluate = node => {
    const tempo = node.board.reduce((total, entity) => total + (observedBodyValue(entity, bodyContext) ?? 0), 0);
    const gold = goldUtility(node.gold);
    return shortValuation(tempo + gold, { tempo, gold });
  };
  for (const play of candidates) {
    if (!play.forecastOnly || seen.has(play.handEntity)) continue;
    const spell = play.action.combatSpellExpected;
    const combatSpell = state.bgState.opponentBoards?.size && !play.terminal && spell?.castCount === 1 && spell.secret;
    const acquisition = play.action.minionAcquisitionExpected;
    const acquisitionCast = state.prioritizeCurrentCombat && acquisition?.count > 0 && acquisition.mode !== 'discover';
    if (!combatSpell && !acquisitionCast) continue;
    const buy = candidates.find(row => row.action.kind === 'buy' && row.shopEntity === play.handEntity
      && (!acquisitionCast || !row.action.healthPurchaseExpected) && row.cost <= root.gold
      && legal.some(option => matchesLegalAction(row.action, option)));
    const budgetMs = Math.min(70, available());
    if (!buy || budgetMs <= 0) continue;
    seen.add(play.handEntity);
    if (acquisitionCast) {
      // The comparison values only the applied board and the observed price.
      // The generated minion remains an observation boundary.
      lines.push(...searchClosedSequence(runSearch, root, [buy, play], budgetMs, evaluate, 'current-shop-acquisition-growth', true));
      continue;
    }
    const line = planCandidateSequence(searchInput({ budgetMs, maxDepth: 2, evaluate,
      evaluationKey: 'current-shop-combat-spell' }), [buy, play]);
    if (line?.combatProjection?.status === 'modeled') lines.push({ ...line, scope: 'current-shop-combat-spell' });
  }
  return lines;
}

function compareRecruitOpenings({ state, root, candidates, legal, curve, actions, searchInput, runSearch, reserve,
  remainingMs, timed, knownContinuation, mayReplace, preserveHeld, heldRelease, heldReleaseBudget, now, counterValues }) {
  const handRelease = compareHeldHandRelease({ root, cards: state.brain.cards, candidates: heldRelease,
    budgetMs: heldReleaseBudget, runSearch });
  const started = now(), available = () => Math.max(0, reserve - (now() - started));
  const confirmedRefill = timed ? compareConfirmedRefill({ state, root, candidates, legal, curve, searchInput,
    budgetMs: Math.min(110, available()) }) : [];
  if (knownContinuation) return { handRelease, confirmedRefill, combatSpells: [], triple: [], deployment: [], earlyDeployment: [], ownedReplacement: [], retainedDeployment: [] };
  const compareTriple = () => compareRecruitTriple({ state, root, actions, candidates, legal, curve, runSearch, mayReplace,
    remainingMs: timed ? remainingMs - (now() - started) : null, budgetMs: available() });
  // A closed triple comparison protects the visible offers from an uninformed
  // refresh. At lethal health let immediate combat development compare first.
  const earlyTriple = state.acuteLethal ? [] : compareTriple();
  const deployment = [];
  const cycleSale = timed && actions.techUp && !curve.scores.freeUpgradeKnown
    ? candidates.find(row => row.saleAfterDefeat) : null;
  if (cycleSale && available() > 0) {
    const bodyContext = { cards: state.brain.cards, playerId: root.playerId, boardSize: root.board.length };
    const bodyValue = entity => observedBodyValue(entity, bodyContext);
    const entityId = cycleSale.removeBoard;
    const play = candidates.find(row => row.handEntity === entityId && row.addBoard && !row.terminal);
    const buy = candidates.find(row => row.shopEntity === entityId && row.addHand
      && !row.action.healthPurchaseExpected && legal.some(option => matchesLegalAction(row.action, option)));
    const held = root.hand.some(card => card.id === entityId);
    const full = root.board.length === state.boardMax;
    const deploy = play && (held || buy && buy.cost < cycleSale.gainGold);
    if (deploy) {
      const prefix = held ? [] : [buy];
      let refill = [];
      if (full) {
        const release = weakestObservedSale(state, actions, candidates, legal, mayReplace, bodyValue)?.row;
        refill = actions.buys.filter(({ entity, entityId: id, healthCost }) => entity?.isMinion
          && id !== entityId && !healthCost && !entity.completesTriple)
          .sort((a, b) => bodyValue(b.entity.raw) - bodyValue(a.entity.raw))
          .map(({ entityId: id }) => [
            candidates.find(row => row.shopEntity === id && row.addHand && !row.terminal),
            candidates.find(row => row.handEntity === id && row.addBoard && !row.terminal),
          ]).find(rows => rows.every(Boolean)) ?? [];
        if (release) prefix.push(release);
      }
      if (!full || prefix.some(row => row.action.kind === 'sell') && refill.length) {
        const sequence = [...prefix, play, cycleSale, ...refill];
        const scope = 'current-sale-funded-recruit';
        const line = planCandidateSequence(searchInput({ budgetMs: Math.min(135, available()),
          maxDepth: sequence.length, evaluationKey: scope }), sequence);
        if (line?.score > 0 && line.resourceOutcome?.boardSize >= root.board.length) deployment.push({ ...line, scope });
      }
    }
  }

  const counterDeployment = timed && counterValues?.size
    ? compareShopDeployment({ state, root, candidates, legal, curve, searchInput, counterValues,
      mayReplace, budgetMs: Math.min(155, available()) }) : [];
  const retainedDeployment = timed && state.retainedPurchase
    ? compareShopDeployment({ state, root, candidates, legal, curve, searchInput, retained: state.retainedPurchase,
      mayReplace, budgetMs: Math.min(160, available()) }) : [];
  // Keep a closed buy and deployment when early search runs out of time.
  // Curve upgrades and stronger full-turn plans still have their own comparisons.
  const needsEarlyBody = timed && state.round <= 4 && root.board.length < state.round - 1
    && !curve.upgradeFirst && !curve.scores.prioritizeShopDeployment;
  const earlyDeployment = needsEarlyBody
    ? compareShopDeployment({ state, root, candidates, legal, curve, searchInput, budgetMs: Math.min(90, available()) }) : [];
  const combatSpells = timed ? compareShopCombatSpells({ state, root, candidates, legal, searchInput, runSearch, available }) : [];
  const ownedReplacement = timed ? compareOwnedReplacement({ state, actions, root, candidates, legal, curve, searchInput,
    budgetMs: Math.min(110, available()), mayReplace, preserveHeld }) : [];
  const triple = state.acuteLethal ? compareTriple() : earlyTriple;
  deployment.push(...counterDeployment, ...(curve.scores.prioritizeShopDeployment
    ? compareShopDeployment({ state, root, candidates, legal, curve, searchInput, budgetMs: Math.min(110, available()) }) : []));
  return { handRelease, confirmedRefill, combatSpells, triple, deployment, earlyDeployment, ownedReplacement, retainedDeployment };
}

function compareCurrentRecruitLines({ state, actions, route, knownContinuation, result, root, candidates, legal, curve, timed,
  now, deadline, runSearch, searchInput, evaluate, fillsThinBoard, hasPositiveLine, matchesInput,
  mayReplace, preserveHeld, isStaleSlot, fitsShopReplacement, scoreShopBody }) {
  if (now() >= deadline) return;
  const noPositiveTimedPlan = !knownContinuation && timed && result.timedOut && !hasPositiveLine();
  const fullBoardTimeout = noPositiveTimedPlan && root.board.length === state.boardMax;
  const bodyContext = { cards: state.brain.cards, playerId: root.playerId, boardSize: root.board.length };
  const bodyValue = entity => observedBodyValue(entity, bodyContext);
  const evaluateShortEconomy = node => shortEconomy(node,root,curve);
  const bodyOnly = node => node.board.reduce((sum, entity) => sum + (bodyValue(entity) ?? 0), 0);
  const evaluateShortPlan = node => bodyOnly(node) + evaluateShortEconomy(node);
  const shortEvaluators = new Map([evaluateShortEconomy, evaluateShortPlan, bodyOnly]
    .map(value => [value, node => shortValuation(value(node))]));
  const runShortPlan = (sequence,budget,value,scope) =>
    searchClosedSequence(runSearch,root,sequence,budget,shortEvaluators.get(value) ?? value,scope);

  if (result.timedOut) {
    // Compare the armor gain on its own so it does not subsidize an unrelated replacement.
    const cast = candidates.find(row => row.action.armorSetExpected?.afterArmor > root.armor);
    if (cast) {
      const purchase = candidates.find(row => row.action.kind === 'buy' && row.addHand?.id === cast.handEntity);
      const sequence = purchase ? [purchase, cast] : [cast];
      if (legal.some(option => matchesLegalAction(sequence[0].action, option))) {
        result.lines.push(...runShortPlan(sequence, 220, evaluate, 'shared-recruit-outcome'));
      }
    }
  }

  const pendingShopDeployment = curve.scores.prioritizeShopDeployment
    && !result.lines.some(line => line.completion?.closed && fillsThinBoard(line));
  const emptySlotFallback = root.board.length < state.boardMax && !hasPositiveLine();
  if (!knownContinuation && result.timedOut && (pendingShopDeployment || emptySlotFallback)) {
    const deployment = compareShopDeployment({ state, root, candidates, legal, curve, searchInput });
    result.lines.push(...(pendingShopDeployment ? deployment.filter(fillsThinBoard) : deployment));
  }

  // Candidate preparation can already have used the broad valuation budget.
  // Reuse the curve-approved, quoted upgrade through the ordinary transition
  // with a short valuation of just the known tier and resource changes.
  let shortUpgrade = false;
  if (fullBoardTimeout && curve.eligible && actions.techUp) {
    const upgrade = candidates.find(c => c.action.kind === 'techUp'
      && legal.some(g => matchesLegalAction(c.action, g)));
    if (upgrade) {
      const lines = runShortPlan([upgrade], 80, evaluateShortEconomy, 'current-curve-upgrade');
      result.lines.push(...lines);
      shortUpgrade = lines.length > 0;
    }
  }
  if (noPositiveTimedPlan && !shortUpgrade && root.board.length > 0 && !hasPositiveLine()) {
    // Compare current buffs against the observed board. The regular purchase
    // and cast transitions still bind payment and the subsequent receipt.
    const spellPurchases = new Map(candidates.filter(row => row.action.kind === 'buy'
      && ['SPELL', 'BATTLEGROUND_SPELL'].includes(row.addHand?.tags?.CARDTYPE)
      && row.cost <= root.gold && root.hand.length < root.handMax
      && legal.some(g => matchesLegalAction(row.action, g))).map(row => [row.addHand.id, row]));
    const retained = state.ctx.retainedShopOffer;
    const shopPotential = node => require('../shop-race-buff-ledger')
      .potential(node.shopRaceBuffs, { ...state.ctx, ...node }).allShop ?? 0;
    const buffGain = (target, attack, health, taunt = false) => {
      const before = bodyValue(target);
      if (before == null) return null;
      const after = bodyValue({ ...target, tags: { ...target.tags,
        ATK: target.tags.ATK + attack, HEALTH: target.tags.HEALTH + health,
        ...(taunt ? { TAUNT: 1 } : {}),
      } });
      return after == null ? null : after - before;
    };
    const buffs = candidates.flatMap(row => {
      if (row.cost !== 0 || row.action.kind !== 'play') return [];
      const held = legal.some(g => matchesLegalAction(row.action, g));
      const purchase = held ? null : spellPurchases.get(row.handEntity);
      if (!held && !purchase) return [];
      const shopGain = retained && row.action.staffOfEnrichmentExpected?.rows.find(recipient =>
        recipient.entityId === retained.entityId && recipient.cardId === retained.cardId);
      if (shopGain && shopGain.attack + shopGain.health > 0) {
        return [{ row, purchase, retainedShop: true, gain: (shopGain.attack + shopGain.health) * .06 }];
      }
      const hint = row.currentPrimaryOrderHint;
      if (hint?.area === 'four-friendly') {
        const bind = (node, options) => {
          const cast = row.candidateForState?.(node, options);
          const expected = cast?.action.guideSpellExpected, primary = expected?.fourRecipients;
          return expected?.scope === 'known-prefix-only' && expected.castCount === 1 && primary?.primaryKnown === false
            && !primary.rows.some(r => r.secondary.attack || r.secondary.health)
            ? { ...cast, fourSubsetBound: true } : null;
        };
        const preview = purchase ? { ...root, hand: [...root.hand, projectOwnedShopCard(purchase.addHand, root.playerId)],
          shop: root.shop.filter(e => e.id !== purchase.shopEntity) } : root;
        const cast = bind(preview);
        if (!cast) return [];
        const primary = cast.action.guideSpellExpected.fourRecipients;
        const gains = primary.rows.map(recipient => buffGain(
          root.board.find(e => e.id === recipient.entityId && e.cardId === recipient.cardId), primary.attack, primary.health));
        if (gains.some(gain => gain == null)) return [];
        // Score the least favorable recipient set and leave the board as
        // observed. The actual recipients are read after the cast.
        const leastGain = gains.sort((a, b) => a - b).slice(0, primary.count).reduce((a, b) => a + b, 0);
        const spell = purchase ? { ...row, candidateForState: bind } : cast;
        return leastGain > 0 ? [{ row: spell, purchase, gain: leastGain - goldUtility(purchase?.cost ?? 0), leastGain }] : [];
      }
      if (!held) return [];
      const primary = row.action.seasonHeldSpellExpected;
      const seasonStats = ['shielded-minion-stats', 'targeted-and-murloc-stats'].includes(primary?.effect);
      const recipients = seasonStats ? primary.recipients.filter(e => e.owner === root.playerId)
        : row.currentPrimaryCandidate && hint?.targetEntityId && !hint.toggleTaunt
          ? [{ id: hint.targetEntityId, cardId: hint.targetCardId }] : [];
      const gain = recipients.reduce((sum, recipient) => {
        const target = root.board.find(e => e.id === recipient.id && e.cardId === recipient.cardId);
        const [attack, health] = seasonStats ? primary.pair : [hint.attack, hint.health];
        return sum + (buffGain(target, attack, health, row.action.targetBuffExpected?.keyword === 'TAUNT') ?? 0);
      }, 0);
      return gain > 0 ? [{ row, gain }] : [];
    }).sort((a, b) => b.gain - a.gain).slice(0, 2);
    for (const { row, purchase, leastGain, retainedShop } of buffs) {
      const currentCast = row.currentPrimaryCandidate
        ? row.currentPrimaryCandidate(root, ['spell-callbacks-after-search-timeout']) : row;
      if (!currentCast) continue;
      const value = retainedShop ? node => shortValuation(evaluateShortPlan(node) + shopPotential(node))
        : leastGain ? node => shortValuation(evaluateShortPlan(node)
        + ([...node.hand, ...node.shop].some(entity => entity.id === row.action.entityId) ? 0 : leastGain))
        : evaluateShortPlan;
      const sequence = purchase ? [purchase, currentCast] : [currentCast];
      const lines = runShortPlan(sequence, 230, value, purchase ? 'current-shop-buff' : 'current-held-buff');
      if (!lines.length) continue;
      result.lines.push(...lines);
      break;
    }
  }
  if (noPositiveTimedPlan && !shortUpgrade && !hasPositiveLine()) {
    const reward = candidates.filter(row => row.cost === 0 && ['fixed-rule', 'current-tavern-tier'].includes(row.observedDiscovery?.tierSource)
      && legal.some(option => matchesLegalAction(row.action, option)))
      .sort((a, b) => b.utility - a.utility)[0];
    if (reward) result.lines.push(...runShortPlan([reward], 70, evaluateShortPlan, 'current-held-discovery'));
  }
  const urgentOpenSlot = state.prioritizeCurrentCombat && !result.lines.some(line => line.completion?.closed
    && line.steps[0]?.kind === 'play' && line.resourceOutcome?.boardSize > root.board.length);
  if (result.timedOut && root.board.length < state.boardMax
    && (urgentOpenSlot || !hasPositiveLine())) {
    // Give an affordable, owned body an independent comparison when the
    // growth valuation exhausts the budget before returning a playable line.
    const legalDeployments = candidates.filter(c => c.action.kind === 'play' && c.addBoard && c.cost === 0
      && c.action.target == null && c.action.subOptionIndex == null && !c.action.magneticOnly
      && !c.action.magneticExpected && !c.action.sacrificesFriendly && c.removeBoard == null
      && state.hand.some(h => h.id === c.handEntity && h.cardId === c.action.cardId
        && !preserveHeld(h))
      && legal.some(g => matchesLegalAction(c.action, g)));
    const deployment = legalDeployments.sort((a, b) => (bodyValue(b.addBoard) ?? 0) - (bodyValue(a.addBoard) ?? 0))[0];
    if (deployment && bodyValue(deployment.addBoard) > 0) {
      const lines = urgentOpenSlot
        ? runShortPlan([deployment], 220, evaluate, 'shared-recruit-outcome')
        : runShortPlan([deployment], 70, bodyOnly, 'current-board-body-only');
      result.lines.push(...lines
        .filter(line => line.resourceOutcome.boardSize > root.board.length));
    }
  }
  const candidateForStep = step => candidates.find(c => samePlannedAction(c.action, step));
  const firstStep = result.steps?.[0];
  if (!knownContinuation && timed && result.timedOut && result.completion?.closed
    && firstStep?.kind === 'buy' && state.board.length === state.boardMax) {
    const heldDeployment = result.steps.map(candidateForStep).find(row => row?.action.kind === 'play' && row.addBoard
      && !row.action.magneticOnly && root.hand.some(entity => entity.id === row.handEntity));
    if (heldDeployment) {
      const sales = result.steps.filter(step => step.kind === 'sell').map(candidateForStep)
        .filter(row => row && !row.terminal && legal.some(option => matchesLegalAction(row.action, option)));
      const comparisonDeadline = now() + 160;
      for (const sale of sales) {
        const line = planCandidateSequence(searchInput({ maxDepth: 2, deadline: comparisonDeadline }), [sale, heldDeployment]);
        if (line?.score > 0) result.lines.push(line);
      }
    }
  }
  if (['buy', 'sell'].includes(firstStep?.kind) && result.steps.length >= 5 && result.completion?.closed) {
    const sale = result.steps.find(step => step.kind === 'sell' && step.cardId === firstStep.cardId);
    const purchase = sale && result.steps.find(step => step.kind === 'buy' && step.cardId === sale.cardId
      && !step.completesTriple && !step.expectedTriple);
    const deployment = purchase && result.steps.find(step => step.kind === 'play' && step.entityId === purchase.entityId);
    if (deployment) {
      // Keep the original copy when the rest of the line can stand on its own.
      const remaining = result.steps.filter(step => ![sale, purchase, deployment].includes(step)).map(candidateForStep);
      if (remaining.every(Boolean)) {
        const first = remaining.findIndex(row => legal.some(option => matchesLegalAction(row.action, option)));
        if (first >= 0) {
          const sequence = [remaining[first], ...remaining.slice(0, first), ...remaining.slice(first + 1)];
          result.lines.push(...runShortPlan(sequence, 220, evaluate, 'shared-recruit-outcome'));
        }
      }
    }
  }
  // When the curve requires upgrading first, compare moving the legal upgrade
  // ahead of the independent steps in the highest-ranked line.
  if (!knownContinuation && curve.eligible && curve.upgradeFirst) {
    const topLine = result.lines.filter(l => l.steps.length && l.completion?.closed !== false)
      .sort((a, b) => b.score - a.score || a.durationMs - b.durationMs)[0];
    const techIdx = topLine?.steps?.findIndex((s, i) => i > 0 && s.kind === 'techUp') ?? -1;
    const techCand = techIdx > 0 && candidateForStep(topLine.steps[techIdx]);
    if (techCand && legal.some(g => matchesLegalAction(techCand.action, g))
        && !result.lines.some(l => l.steps[0]?.kind === 'techUp' && l.steps.length >= topLine.steps.length)) {
      const reordered = [techCand, ...topLine.steps.slice(0, techIdx).map(candidateForStep),
        ...topLine.steps.slice(techIdx + 1).map(candidateForStep)];
      if (reordered.every(Boolean)) {
        const subResult = runSearch({ candidates: reordered, budgetMs: 200, maxDepth: reordered.length,
          width: 2, maxLines: 4, orderedOpening: reordered });
        const bestUpgrade = subResult.lines.filter(l => l.steps[0]?.kind === 'techUp' && l.completion?.closed !== false)
          .sort((a, b) => b.score - a.score)[0];
        if (bestUpgrade && bestUpgrade.score + 1e-6 >= topLine.score) {
          result.lines.push(bestUpgrade);
        }
      }
    }
  }
  if (!knownContinuation && !shortUpgrade && state.board.length >= state.boardMax && actions.sells.length > 0 && state.hand.some(h => h.isMinion)) {
    const hasClosedSwap = result.lines.some(l => l.steps?.[0]?.kind === 'sell'
      && l.steps.some(s => s.kind === 'play') && l.completion?.closed !== false);
    if (!hasClosedSwap) {
      result.lines.push(...compareOwnedReplacement({ state, actions, root, candidates, legal, curve, searchInput,
        budgetMs: fullBoardTimeout ? 70 : 45, mayReplace, preserveHeld, evaluate: fullBoardTimeout ? null : evaluate }));
    }
  }
  const upgradePriorityLine = curve.eligible && curve.upgradeFirst
    && result.lines.some(l => l.steps?.[0]?.kind === 'techUp' && l.completion?.closed !== false && l.score >= 1.5);
  const compareCurrentReplacement = state.cautionHealth && state.survivalRisk?.recentDamagePressure
    && state.tier >= route?.targetTier;
  if (!knownContinuation && (compareCurrentReplacement || !shortUpgrade && !upgradePriorityLine)
    && state.board.length >= state.boardMax && state.round >= 6 && actions.sells.length && actions.buys.length) {
    const hasShopSwap = result.lines.some(l => l.steps?.length >= 2 && l.completion?.closed !== false && l.score > 0.2
      && (l.steps.some(s => s.kind === 'sell') && l.steps.some(s => s.kind === 'buy')));
    if (compareCurrentReplacement || !hasShopSwap) {
      const sellOrder = compareCurrentReplacement ? actions.sells
        .filter(s => bodyValue(s.entity.raw) != null && !state.synergyGraph?.isEmergentCore(s.entity))
        .sort((a, b) => bodyValue(a.entity.raw) - bodyValue(b.entity.raw)) : actions.sells;
      const sellItem = sellOrder.find(s => (compareCurrentReplacement || isStaleSlot(s.entity))
        && mayReplace(s.entity)
        && (!fullBoardTimeout || bodyValue(s.entity.raw) != null));
      const sellCand = sellItem && candidates.find(c => c.action.kind === 'sell' && c.removeBoard === sellItem.entityId
        && legal.some(g => matchesLegalAction(c.action, g)));
      if (sellCand) {
        const rankedBuys = actions.buys.filter(({ entity, healthCost }) => {
          if (!entity?.isMinion) return false;
          if (compareCurrentReplacement) return !healthCost && bodyValue(entity.raw) > bodyValue(sellItem.entity.raw);
          return fitsShopReplacement(entity);
        })
          .map(b => ({ b, val: compareCurrentReplacement ? bodyValue(b.entity.raw)
            : scoreShopBody(b.entity) }))
          .sort((a, b) => b.val - a.val).slice(0, 2);
        for (const { b } of rankedBuys) {
          const buyCand = candidates.find(c => c.action.kind === 'buy' && c.shopEntity === b.entityId && c.addHand);
          const playCand = buyCand && candidates.find(c => c.action.kind === 'play' && c.handEntity === buyCand.addHand.id
            && c.addBoard && !c.action.magneticExpected && !c.action.magneticOnly);
          if (!buyCand || !playCand) continue;
          const seq = state.hand.length < state.handMax && state.gold >= buyCand.cost && legal.some(g => matchesLegalAction(buyCand.action, g))
            ? [buyCand, sellCand, playCand]
            : (state.gold + (sellCand.gainGold || 1) >= buyCand.cost ? [sellCand, buyCand, playCand] : null);
          if (!seq) continue;
          if (compareCurrentReplacement || fullBoardTimeout) {
            const scope = compareCurrentReplacement ? 'current-pressure-replacement' : 'current-shop-replacement';
            result.lines.push(...runShortPlan(seq, 85, evaluateShortPlan, scope));
          } else {
            const subResult = runSearch({ candidates: seq, budgetMs: 55, maxDepth: 3,
              width: 2, maxLines: 2, orderedOpening: seq });
            for (const l of subResult.lines) if (l.steps.length >= 2 && l.completion?.closed !== false && l.score > 0) result.lines.push(l);
          }
        }
      }
    }
  }
  if (!knownContinuation && result.timedOut && state.gold >= 2 && !hasPositiveLine()) {
    const fb = [];
    if (curve.eligible && actions.techUp) fb.push(actions.techUp);
    if (actions.darkGifts?.[0]) fb.push(actions.darkGifts[0]);
    const fbCands = fb.map(a => candidates.find(c => matchesInput(a, c.action) && legal.some(g => matchesLegalAction(c.action, g)))).filter(Boolean).slice(0, 2);
    for (const c of fbCands) {
      const subResult = runSearch({ candidates: [c], budgetMs: 35, maxDepth: 1,
        width: 2, maxLines: 2, orderedOpening: [c] });
      for (const l of subResult.lines) if (l.steps.length && l.completion?.closed !== false && l.score > -0.3) result.lines.push(l);
    }
  }
}

module.exports = { compareCurrentRecruitLines, compareRecruitOpenings };
