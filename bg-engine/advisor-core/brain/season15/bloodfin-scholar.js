'use strict';

const { SEASON_15_BUILD } = require('../../data/season-card-data');
const { active, observedValue } = require('../../data/observed-values');

const ids = new Set(['BG37_023', 'BG37_023_G']);
const selfTargeted = new Set(['BG36_624', 'BG35_149']);
const untargeted = new Set(['BG28_168', 'BG28_169', 'BG33_813', 'BG34_990']);
const recruitCards = cards => cards?.cardsSource?.immutable === true
  && cards.cardCatalogIdentity?.rulesetId === 'hsdata-260747-37.2.2';
const supportsSpell = cardId => selfTargeted.has(cardId) || untargeted.has(cardId) || cardId === 'BG28_845';

function supports(source, cards) {
  return ids.has(source?.cardId) && (cards == null || recruitCards(cards));
}

function bind(draft, source, cards, mappings, currentRaces) {
  const boundary = reason => ({ status: 'observation-boundary', reason });
  const build = draft.clientBuild ?? draft.game?.clientBuild;
  if (!recruitCards(cards) || draft.mode !== 'solo' || build !== SEASON_15_BUILD
    || source.tags?.ZONE !== 'PLAY' || source.tags.CONTROLLER !== draft.playerId || !active(source)) {
    return boundary('bloodfin-scholar-current-source-unbound');
  }
  const position = row => observedValue(row, 'position', 'ZONE_POSITION');
  if (draft.hand.some(row => !Number.isSafeInteger(position(row)) || position(row) < 1)
      || new Set(draft.hand.map(position)).size !== draft.hand.length) {
    return boundary('bloodfin-scholar-leftmost-hand-order-unobserved');
  }
  const ordered = draft.hand.slice().sort((a, b) => position(a) - position(b));
  for (const row of ordered) {
    const card = cards.getCard(row.cardId, false);
    if (!card?.id || card.id !== row.cardId) {
      if (row.tags?.CARDTYPE === 'MINION' || row.resourceFamily === 'spellcraft') continue;
      return boundary('bloodfin-scholar-leftmost-hand-identity-unobserved');
    }
    // The native Scholar scans by spell school. Known non-Tavern cards
    // (including Blood Gems) cannot hide the next eligible spell.
    if (card.spellSchool !== 'TAVERN') continue;
    const nature = card.id === 'BG28_845';
    const races = nature ? currentRaces(source) : null;
    const self = selfTargeted.has(card.id) || races?.length === 1 && races[0] !== 'ALL';
    if ((!self && !untargeted.has(card.id)) || typeof mappings[card.id]?.castTavernSpell !== 'function') {
      return boundary('bloodfin-scholar-leftmost-spell-or-target-unmodeled:' + card.id);
    }
    if (nature) {
      const hand = draft.trinkets?.some(trinket => trinket.cardId === 'BG32_MagicItem_894') ? draft.hand : [];
      for (const target of [...draft.board, ...draft.shop ?? [], ...hand]) {
        const definition = cards.getCard(target.cardId, false);
        if (definition?.type !== 'Minion') continue;
        const printed = definition.races ?? [], current = currentRaces(target);
        if (!current || current.length !== printed.length || current.some(race => !printed.includes(race))) {
          return boundary('bloodfin-scholar-recipient-types-unobserved:' + card.id);
        }
      }
    }
    const entityId = row.id ?? row.entityId;
    if (!Number.isSafeInteger(entityId) || entityId < 1) return boundary('bloodfin-scholar-leftmost-hand-identity-unobserved');
    return { status: 'bound', spellCardId: card.id, entityId, self };
  }
  return { status: 'modeled', events: [] };
}

function implementation(original, binding, dispatcher, random) {
  return {
    endOfTurn(source, input) {
      const originalCast = dispatcher.castTavernSpell;
      const selected = input.hero.hand.find(card =>
        input.gameState.allCards.getCard(card.cardId, false)?.spellSchool === 'TAVERN');
      if (selected?.entityId !== binding.entityId || selected.cardId !== binding.spellCardId) {
        throw Object.assign(Error('bloodfin-scholar-sdk-hand-order-unbound'), { sdkBoundary: true });
      }
      dispatcher.castTavernSpell = (cardId, cast) => {
        if (cast.source !== source) return originalCast(cardId, cast);
        const projected = { ...cast, target: binding.self ? source : undefined };
        if (cardId !== 'BG28_845') return originalCast(cardId, projected);
        // The native effect asks for a random target even when the caller
        // supplied one. Its first pick is the bound own source for this cast.
        const pick = random.pickRandom;
        random.pickRandom = pool => {
          random.pickRandom = pick;
          if (pool.includes(source)) return source;
          throw Object.assign(Error('bloodfin-scholar-sdk-self-target-unbound'), { sdkBoundary: true });
        };
        try {
          return originalCast(cardId, projected);
        } finally {
          random.pickRandom = pick;
        }
      };
      try {
        return original.endOfTurn(source, input);
      } finally {
        dispatcher.castTavernSpell = originalCast;
      }
    },
  };
}

module.exports = { supports, supportsSpell, bind, implementation };
