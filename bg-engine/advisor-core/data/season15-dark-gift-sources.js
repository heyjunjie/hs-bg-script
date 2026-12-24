'use strict';

// Source definitions identify a possible choice opener. The server still
// supplies the actual source, gift pairing, option count and selected entity.
const sources = {
  BG36_Button_DarkGift: { family: 'tavern-button', from: ['PLAY'], roots: ['PLAY', 'POWER'] },
  BG36_HERO_101p: { family: 'hero-opening', from: ['PLAY'], roots: ['TRIGGER', 'POWER'] },
  BG36_HERO_105p: { family: 'hero-periodic', from: ['PLAY'], roots: ['TRIGGER', 'POWER'] },
  BG37_Giant_882: { family: 'timewarp-spell', from: ['PLAY', 'GRAVEYARD', 'SETASIDE'], roots: ['PLAY', 'POWER'] },
  BG37_Giant_885: { family: 'timewarp-spell', from: ['PLAY', 'GRAVEYARD', 'SETASIDE'], roots: ['PLAY', 'POWER'], maxSelections: 1 },
  BG37_Giant_886: { family: 'timewarp-copy-existing-carrier', from: ['PLAY', 'GRAVEYARD', 'SETASIDE'], roots: ['PLAY', 'POWER'] },
  BG37_Giant_892: { family: 'timewarp-activate', from: ['PLAY'], roots: ['POWER', 'TRIGGER'] },
  BG37_Giant_892_G: { family: 'timewarp-activate', from: ['PLAY'], roots: ['POWER', 'TRIGGER'], maxSelections: 2 },
  BG37_Giant_895: { family: 'timewarp-sale', from: ['SETASIDE', 'GRAVEYARD'], roots: ['TRIGGER'] },
  BG37_Giant_895_G: { family: 'timewarp-sale', from: ['SETASIDE', 'GRAVEYARD'], roots: ['TRIGGER'], maxSelections: 2 },
  BG36_MagicItem_206: { family: 'trinket', from: ['PLAY'], roots: ['TRIGGER'] },
  BG36_MagicItem_309: { family: 'trinket', from: ['PLAY'], roots: ['TRIGGER'] },
  BG36_MagicItem_370: { family: 'trinket', from: ['PLAY'], roots: ['TRIGGER'] },
  BG36_MagicItem_610: { family: 'trinket', from: ['PLAY'], roots: ['TRIGGER'] },
};

function season15GiftSource(id) {
  const source = sources[id];
  return source && { ...source, maxSelections: source.maxSelections ?? 1 };
}

module.exports = { season15GiftSource };
