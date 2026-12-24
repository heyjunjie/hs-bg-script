'use strict';

const legacy = require('./card-catalog.json');
const heroIndexes = new WeakMap();
function index(catalog) {
  let heroes = heroIndexes.get(catalog);
  if (!heroes) {
    heroes = new Map(Object.values(catalog.records).filter(({printed}) => printed.type === 'HERO')
      .map(record => [record.identity.dbfId, record]));
    heroIndexes.set(catalog,heroes);
  }
  return heroes;
}

function linkedPower(hero,records) {
  const link = hero.identity.relations?.find(entry => entry.kind === 'heroPowerDbfId' && entry.status === 'linked');
  const power = records[link?.cardId];
  return power?.printed.type === 'HERO_POWER' && power.identity.dbfId === link.dbfId ? power.identity : null;
}

function heroIdentityRule(facts,catalog=legacy) {
  const records=catalog.records;
  const { identity, printed } = facts;
  const id = identity?.cardId, fixed = records[id];
  if (printed?.type !== 'HERO' || printed.set !== 'BATTLEGROUNDS' || !fixed || fixed.identity.dbfId !== identity?.dbfId ||
      (printed.templateText ?? printed.text) !== (fixed.printed.templateText ?? fixed.printed.text)) return null;
  const tags = fixed.printed.rawTags, event = 'hero-definition-bound';
  const result = {
    triggers: [{ event }],
    effects: [],
    duration: 'definition',
    executionStatus: 'definition-binding-only',
    receiptStatus: 'actual-identity-from-current-entity',
    observationRequired: [],
  };
  if (tags.BACON_BOB_SKIN === 1 || id === 'TB_BaconShopBob' || id === 'TB_BaconShopBob_TWT') {
    result.effects.push({ trigger: event, operation: 'bind-tavern-appearance' });
    return result;
  }
  const cosmetic = tags.BACON_SKIN === 1;
  const parent = cosmetic ? index(catalog).get(Number(tags.BACON_SKIN_PARENT_ID)) : fixed;
  const power = linkedPower(fixed,records) ?? (cosmetic && parent && !tags.HERO_POWER ? linkedPower(parent,records) : null);
  if (!power || !parent || parent.printed.rawTags.BACON_SKIN === 1) return null;
  // This is a dependency on the separate skill definition, not a use of it.
  result.effects.push({ trigger: event, operation: 'bind-hero-and-default-power',
    baseHeroCardId: parent.identity.cardId, powerCardId: power.cardId, powerDbfId: power.dbfId,
    appearanceOnly: cosmetic, printedArmor: fixed.printed.armor, printedHealth: fixed.printed.health });
  result.observationRequired.push('current-offer-or-owned-hero', 'current-effective-powers-and-armor');
  return result;
}

module.exports = { heroIdentityRule };
