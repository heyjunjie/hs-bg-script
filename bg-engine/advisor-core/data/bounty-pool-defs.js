'use strict';

const bountyDefs = {
  BG33_811: [122182, '使四个友方随从获得+{1}生命值。@使四个友方随从获得+{0}/+{1}。'],
  BG33_812: [122183, '使四个友方随从获得+{0}攻击力。@使四个友方随从获得+{0}/+{1}。'],
  BG33_813: [122184, '使你最左边的随从获得+{0}/+{1}。'],
  BG33_814: [122185, '随机获取一张你的多数随从的类型的随从牌。'],
  BG33_815: [122186, '获得2枚铸币。'],
};

function bountyBound(e, cardFor) {
  const d = bountyDefs[e?.cardId], c = d && cardFor(e.cardId);
  return !!d && c?.id === e.cardId && c.dbfId === d[0]
    && c.type === 'Battleground_spell' && c.set === 'Battlegrounds' && c.text === d[1]
    && c.tags?.BACON_BOUNTY === 1 && e.tags.BACON_BOUNTY === 1;
}

function familyBound(cardFor) {
  return Object.keys(bountyDefs).every(cardId => bountyBound({ cardId, tags: { BACON_BOUNTY: 1 } }, cardFor));
}

module.exports = { bountyDefs, bountyBound, familyBound };
