'use strict';

const forms = new Map([
  ['BG37_Giant_825', { marker: 'BG37_Giant_825e', creatorDbf: 136016, count: 1 }],
  ['BG37_Giant_825_G', { marker: 'BG37_Giant_825_Ge', creatorDbf: 136017, count: 2 }],
]);
const marks = new Map([...forms.values()].map(rule => [rule.marker, rule]));
const isMark = cardId => marks.has(cardId);

module.exports = { forms, marks, isMark };
