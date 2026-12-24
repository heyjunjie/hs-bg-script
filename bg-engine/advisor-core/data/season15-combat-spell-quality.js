'use strict';

const tavernSpellQuality = [
  { cardId: 'BG37_Giant_823', event: 'onAfterDeath', owner: 'hero', trigger: 'friendly-deathrattle-death' },
  { cardId: 'BG37_Giant_806', event: 'rally', owner: 'attackingHero', trigger: 'rally', health: true },
  { cardId: 'BG37_178', event: 'onDivineShieldUpdated', owner: 'hero', trigger: 'friendly-divine-shield-loss' },
  { cardId: 'BG37_323', event: 'avenge', owner: 'hero', trigger: 'avenge', health: true },
];

module.exports = { tavernSpellQuality };
