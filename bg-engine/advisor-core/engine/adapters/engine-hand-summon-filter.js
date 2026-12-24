'use strict';

function timewarpedBassgillMinions(source) {
  return source.replace(
    '.filter((e) => !e.locked)',
    '.filter((e) => !e.locked && input.gameState.allCards.getCard(e.cardId).type?.toUpperCase() === "MINION")',
  );
}

module.exports = { timewarpedBassgillMinions };
