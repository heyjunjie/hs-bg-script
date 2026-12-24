'use strict';

// One supported button and its real intermediate choice source. Preview cards,
// client submission, and the owned result are deliberately separate evidence.
const _reqDarkDiscovery = () => require('./dark-discovery');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const { BUTTON, DISCOVERY_SOURCE: SOURCE } = _reqDarkDiscovery();
const NIGHTMARE_ENERGISATION = 'BG37_Giant_885';
const OMINOUS_STONE = 'BG36_MagicItem_206';
const DOUBLE_VISION = 'BG36_MidGameEffect_000t11';
const GILDED = 'BG36_MidGameEffect_000t14';
const VENOMOUS = 'BG36_MidGameEffect_000t69';
const VISION_TRIGGER = 'BG36_MidGameEffect_000t11e2';
const TRIPLE_CHECK = 'TB_BaconShop_CheckTriples';
const { records } = require('../data/card-catalog.json');
const giftId = suffix => 'BG36_MidGameEffect_000t'+suffix;
const fixedStatMarks = new Map([[giftId(72), 133364], [giftId(73), 133422]]);
const fixedStatGiftId = id => fixedStatMarks.has(id);
const seasonApplications = new Map([
  ['64',{}], ['75',{}], ['80',{marker:'rally'}], ['81',{marker:'startOfCombat'}],
  ['28',{sameScriptData2:true}], ['28t',{sameScriptData2:true}],
  ['29',{sameScriptData2:true,scriptData6:120225}], ['88',{sameScriptData2:true,scriptData6:120225}],
].map(([suffix,rule])=>[giftId(suffix),rule]));
const fixedStatOffers = new WeakMap();
const statKeys = ['ATK', 'HEALTH'];
const witnessedBonusAttachments = [
  [5, giftId('5e2'), { scriptData6: 120225 }],
  [7, giftId('7e2'), { marker: 'startOfCombat', scriptData6: 120225 }],
  [9, giftId('9e2')],
  [12, giftId('12e'), { marker: 'reborn' }],
  [13, 'EDR_100t13e', { scriptData6: 120225, keywords: ['divineShield','windfury'] }],
  [16, giftId('16e'), { marker: 'startOfCombat', scriptData6: 120225 }],
  [18, giftId('18e'), { scriptData6: 120225, countdown: true }],
  [22, giftId('22e'), { marker: 'allTypes', scriptData6: 120225 }],
  [50, giftId('50e'), { marker: 'aura', scriptData6: 120225 }],
  [51, giftId('51e'), { marker: 'endOfTurnTrigger', positiveStats: true }],
  [66, giftId('66e'), { marker: 'rally', scriptData6: 120225 }],
  [52, giftId('52e'), { scriptData6: 120225 }],
  [60, giftId('60e'), { marker: 'immuneWhileAttacking' }],
  [74, giftId('74e')],
  [79, giftId('79e'), { marker: 'stealth' }],
  [82, giftId('82e'), { countdown: true }],
  [89, giftId('89e'), { marker: 'startOfCombat', scriptData6: 120225 }],
].map(([suffix, enchantment, expected]) => {
  const id=giftId(suffix);
  return [id,{enchantment,creatorDbf:records[id].identity.dbfId,attachmentMarker:'nightmareBonus',...expected}];
});
// Each witnessed variant binds its own attachment, creator DBF and applied
// keyword. Other gifts remain unsupported, even when a choice was submitted.
const APPLICATIONS = new Map([
  [DOUBLE_VISION, { enchantment: VISION_TRIGGER, creatorDbf: 132485 }],
  [giftId(''), { enchantment: giftId('e2'), statAttachment: giftId('e3'), creatorDbf: 132192,
    marker: 'deathrattle', attachmentMarker: 'nightmareBonus', scriptData6: 120225 }],
  [giftId(2), { enchantment: giftId('2e2'), statAttachment: giftId('2e3'), creatorDbf: 132200,
    marker: 'deathrattle', attachmentMarker: 'nightmareBonus' }],
  [GILDED, { enchantment: 'BG36_MidGameEffect_000t14e', creatorDbf: 132441, gilded: true }],
  ['BG36_MidGameEffect_000t10', { enchantment: 'BG36_MidGameEffect_000t10e2', creatorDbf: 132208, marker: 'endOfTurnTrigger' }],
  ['BG36_MidGameEffect_000t3', { enchantment: 'BG36_MidGameEffect_000t3e2', creatorDbf: 132201, marker: 'rally' }],
  ['BG36_MidGameEffect_000t29', { enchantment: 'BG36_MidGameEffect_000t29e', creatorDbf: 132554 }],
  ['BG36_MidGameEffect_000t29t', { enchantment: 'BG36_MidGameEffect_000t29te', creatorDbf: 133478, marker: 'aura', sameScriptData2: true, attachmentMarker: 'nightmareBonus', scriptData6: 120225 }],
  ['BG36_MidGameEffect_000t61', { enchantment: 'BG36_MidGameEffect_000t61e', creatorDbf: 132835 }],
  ['BG36_MidGameEffect_000t30', { enchantment: 'BG36_MidGameEffect_000t30e', creatorDbf: 132555, marker: 'aura', sameScriptData2: true }],
  ['BG36_MidGameEffect_000t30t', { enchantment: 'BG36_MidGameEffect_000t30te', creatorDbf: 133480, marker: 'aura', sameScriptData2: true }],
  // V108 witnessed both the applied attachment and its live shield capacity.
  ['BG36_MidGameEffect_000t15', { enchantment: 'BG36_MidGameEffect_000t15e', creatorDbf: 132442, marker: 'divineShield', markerValue: 3, scriptData6: 120225 }],
  // Attachment application proves the effect is owned, not a later play or
  // any +4/+4 gain. The separate play-growth receipt verifies that outcome.
  ['BG36_MidGameEffect_000t64t', { enchantment: 'BG36_MidGameEffect_000t64te', creatorDbf: 133457, attachmentMarker: 'nightmareBonus' }],
  // Confirm the Activate repeat attachment, independently of any later activation.
  ['BG36_MidGameEffect_000t78', { enchantment: 'BG36_MidGameEffect_000t78e', creatorDbf: 133470, attachmentMarker: 'nightmareBonus' }],
  // Witnessed t71/t72 HAND application: keep the raw marker's exact final state;
  // preview/intermediate values 1/2 and arbitrary positive values do not suffice.
  ['BG36_MidGameEffect_000t71', { enchantment: 'BG36_MidGameEffect_000t71e', creatorDbf: 133359, marker: 'raw4741', markerValue: 3, scriptData6: 120225 }],
  ['BG36_MidGameEffect_000t72', { enchantment: 'BG36_MidGameEffect_000t72e', creatorDbf: 133363, marker: 'raw4741', markerValue: 3, scriptData6: 120225 }],
  ...witnessedBonusAttachments,
]);
const integer = x => Number.isSafeInteger(x) && x >= 0;
const sameContext = (a, b) => a && b && typeof a.gameId === 'string' && a.gameId.length > 0
  && ['turn', 'controlEpoch', 'strategyEpoch', 'playerId'].every(k => integer(a[k]) && a[k] === b[k])
  && a.gameId === b.gameId && a.phase === 'recruit' && b.phase === 'recruit'
  && a.turn % 2 === 1 && !a.restored && !b.restored && !a.logTruncated && !b.logTruncated;
const identity = (e, applicationTags = false) => e ? { id: e.id, cardId: e.cardId, controller: e.tags.CONTROLLER,
  zone: e.tags.ZONE, cardType: e.tags.CARDTYPE, creator: e.tags.CREATOR,
  creatorDbf: e.tags.CREATOR_DBID, displayedCreator: e.tags.DISPLAYED_CREATOR,
  cost: e.tags.COST, uses: e.tags.TAG_SCRIPT_DATA_NUM_2, exhausted: e.tags.EXHAUSTED,
  giftEntity: e.tags.DARK_GIFT_ENTITY, hasGift: e.tags.HAS_DARK_GIFT,
  attached: e.tags.ATTACHED, endOfTurnTrigger: e.tags.END_OF_TURN_TRIGGER, rally: e.tags.BACON_RALLY, aura: e.tags.AURA,
  ...(applicationTags === true ? { raw4741: e.tags['4741'], scriptData6: e.tags.TAG_SCRIPT_DATA_NUM_6 } : {}),
  ...(applicationTags === 'shield' ? { divineShield:e.tags.DIVINE_SHIELD, scriptData6:e.tags.TAG_SCRIPT_DATA_NUM_6 } : {}),
  ...(applicationTags === 'deathrattle' ? { deathrattle:e.tags.DEATHRATTLE, nightmareBonus:e.tags.IS_NIGHTMARE_BONUS, scriptData6:e.tags.TAG_SCRIPT_DATA_NUM_6 } : {}),
  ...(applicationTags === 'venomous' ? { venomous:_reqDataCurrentVisibleState().currentTag(e,'VENOMOUS')
    ? e.tags.VENOMOUS : undefined, nightmareBonus:e.tags.IS_NIGHTMARE_BONUS, scriptData6:e.tags.TAG_SCRIPT_DATA_NUM_6 } : {}),
  ...(applicationTags === 'nightmare-bonus' ? { nightmareBonus:e.tags.IS_NIGHTMARE_BONUS,reborn:e.tags.REBORN,
    divineShield:e.tags.DIVINE_SHIELD,windfury:e.tags.WINDFURY,startOfCombat:e.tags.START_OF_COMBAT,
    stealth:e.tags.STEALTH,allTypes:Number(e.tags.CARDRACE==='ALL'),immuneWhileAttacking:e.tags.IMMUNE_WHILE_ATTACKING,
    eotSlot1:e.tags.TAG_SCRIPT_DATA_NUM_1,scriptData6:e.tags.TAG_SCRIPT_DATA_NUM_6,
    countdown:require('../data/current-script-slots').read(e,1).value } : {}),
  linkedEntity: e.tags.LINKED_ENTITY,
  premium:e.tags.PREMIUM,attack:e.tags.ATK,health:e.tags.HEALTH,
  tripleBase2:e.tags.BACON_TRIPLED_BASE_MINION_ID2,
  tripleBase3:e.tags.BACON_TRIPLED_BASE_MINION_ID3 } : null;

function applicationTagsFor(gift, rule = APPLICATIONS.get(gift?.cardId)) {
  if (rule?.marker === 'raw4741') return true;
  if (rule?.marker === 'divineShield') return 'shield';
  if (rule?.marker === 'deathrattle') return 'deathrattle';
  if (rule?.marker === 'venomous') return 'venomous';
  return rule?.attachmentMarker === 'nightmareBonus' ? 'nightmare-bonus' : false;
}

function captureDarkGift(state, action, context = {}) {
  const me = state.humanPlayer(), player = me && state.entities.get(me.entityId);
  const offers = [...(state.choiceHistory?.values() || [])].filter(c =>
    c.gameId === state.gameId && c.turn === state.turn && c.source === SOURCE
    && state.entities.get(c.sourceEntityId)?.tags.CREATOR === action.entityId);
  const offer = offers.length === 1 ? offers[0] : null;
  const selected = offer?.authoritativeResult?.selectedEntities || [];
  const selectedReward = selected.length === 1 ? state.entities.get(selected[0]) : null;
  const selectedGift = state.entities.get(selectedReward?.tags.DARK_GIFT_ENTITY);
  const applicationTags = applicationTagsFor(selectedGift);
  const progress = state.parser.mutationProgress?.() ?? null;
  const readiness = state.parser.physicalReadiness?.() ?? null;
  const mergeSelection = readiness?.ready && selectedReward?.tags.ZONE === 'SETASIDE'
    && selectedGift?.cardId !== DOUBLE_VISION
    ? captureOrdinaryMerge(state, action.entityId, me.playerId, selectedReward, selectedGift) : null;
  const selectedAcquisition = typeof context.cardFor === 'function' && (!offer || mergeSelection)
    ? require('./triple-reward').captureSelectedAcquisition(state, context.cardFor) : null;
  return {
    context: { gameId: state.gameId, turn: state.turn, phase: state.phase,
      playerId: me?.playerId ?? null, controlEpoch: context.controlEpoch ?? null,
      strategyEpoch: context.strategyEpoch ?? null,
      restored: !!context.restored, logTruncated: !!context.logTruncated },
    button: identity(state.currentEntity?.(state.entities.get(action.entityId))??state.entities.get(action.entityId)),
    spent: player?.tags.RESOURCES_USED,
    temporaryGold: player?.tags.TEMP_RESOURCES,
    gold: state.snapshot()?.me?.gold ?? null,
    handMax: player?.tags.MAXHANDSIZE ?? null,
    hand: [...state.entities.values()].filter(e => e.tags.CONTROLLER === me?.playerId
      && e.tags.ZONE === 'HAND').map(identity),
    board:[...state.entities.values()].filter(e=>e.tags.CONTROLLER===me?.playerId
      &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').map(identity),
    knownEntityIds: [...state.entities.keys()],
    offer: offer ? structuredClone(offer) : null,
    source: identity(state.entities.get(offer?.sourceEntityId)),
    reward: identity(selectedReward, applicationTags),
    gift: identity(selectedGift),
    ...(selectedGift?.cardId === DOUBLE_VISION ? {
      doubleVision: captureDoubleVision(state, action.entityId, me.playerId, selectedReward),
    } : {}),
    ...(selectedAcquisition ? { selectedAcquisition } : {}),
    ...(mergeSelection ? { mergeSelection } : {}),
    attachments: selected.length === 1 ? [...state.entities.values()]
      .filter(e => e.tags.ATTACHED === selected[0]).map(e => identity(e, applicationTags)) : [],
    taskProof: { choiceTask: state.parser.completedTaskLists?.get(offer?.taskList) ?? null,
      activeTaskId: state.parser.activeTaskList?.id ?? null,
      gameEntityId: state.parser.gameEntityId,
      gsEpoch: progress.gsEpoch, ptlEpoch: progress.ptlEpoch,
      matchedMutations: progress.matchedMutations,
      readiness },
    ambiguous: offers.length > 1,
  };
}

function captureOrdinaryMerge(state, buttonId, owner, reward, gift) {
  const arrival = reward.zoneTransitions?.find(z => z.cardId === reward.cardId
    && z.channel === 'PowerTaskList' && z.from === 'SETASIDE' && z.to === 'HAND'
    && z.causes?.some(f => f.type === 'PLAY' && f.entityId === buttonId && f.cardId === BUTTON && f.owner === owner));
  const root = arrival?.causes.find(f => f.type === 'POWER' && f.entityId === reward.tags.CREATOR
    && f.cardId === SOURCE && f.owner === owner);
  const ledger = state.parser.lifeResourceLedger();
  if (!root || ledger.frames.some(f => f.frameId === root.frameId)) return null;
  const checkers = ledger.identityFrames.filter(f => f.cardId === TRIPLE_CHECK
    && f.parents.some(p => p.frameId === root.frameId));
  if (!checkers.length) return null;
  const rule = APPLICATIONS.get(gift?.cardId);
  const attachments = rule ? [...state.entities.values()].filter(e => e.cardId === rule.enchantment
    && e.tags.CARDTYPE === 'ENCHANTMENT' && e.tags.CONTROLLER === owner
    && e.tags.CREATOR === gift.id && e.tags.CREATOR_DBID === rule.creatorDbf).map(e => ({
      id: e.id, cardId: e.cardId, attached: e.tags.ATTACHED, zone: e.tags.ZONE,
      copiedFrom: e.tags.COPIED_FROM_ENTITY_ID, moves: structuredClone(e.zoneTransitions ?? []),
    })) : [];
  return { root, arrival: { entityId: reward.id, cardId: reward.cardId, arrivalLine: arrival.line }, checkers, attachments };
}

function ordinaryMergePayout(a, b) {
  const proof = b.mergeSelection;
  if (!proof || !a.selectedAcquisition || !b.selectedAcquisition) return false;
  const result = require('./triple-reward').verifySelectedMinionMerge(a.selectedAcquisition, b.selectedAcquisition, proof);
  if (!result.confirmed) return false;
  const goldenEntityId = result.goldenIds[0], golden = b.hand.find(e => e.id === goldenEntityId);
  const original = proof.attachments.find(e => e.attached === b.reward.id
    && e.moves.some(z => z.to === 'PLAY' && z.channel === 'PowerTaskList'
      && z.causes.some(f => f.frameId === proof.root.frameId)));
  const sameChecker = e => e.moves.some(z => z.to === 'PLAY' && z.channel === 'PowerTaskList'
    && z.causes.some(f => proof.checkers.some(c => c.frameId === f.frameId && c.completed)));
  const retained = original && golden?.hasGift === 1 && proof.attachments.find(e => e.zone === 'PLAY'
    && e.attached === goldenEntityId && sameChecker(e)
    && (e.copiedFrom === original.id || proof.attachments.some(copy =>
      copy.id === e.copiedFrom && copy.copiedFrom === original.id && sameChecker(copy))));
  return { merge: { goldenEntityId, consumedEntityIds: result.consumedIds,
    consumedBoardEntityIds: result.consumedBoardCopies.map(e => e.id),
    ...(result.consumeTransfers ? { consumeTransfers: result.consumeTransfers } : {}),
    ...(retained ? { retainedGift: { cardId: b.gift.cardId, entityId: b.gift.id,
      originalAttachmentId: original.id, goldenAttachmentId: retained.id } } : {}),
  } };
}

function captureDoubleVision(state, buttonId, owner, reward) {
  const goldenId = records[reward.cardId]?.identity.goldenId;
  const minions = [...state.entities.values()].filter(e => e.tags.CONTROLLER === owner
    && e.tags.CARDTYPE === 'MINION' && [reward.cardId, goldenId].includes(e.cardId));
  const trigger = [...state.entities.values()].filter(e => e.cardId === VISION_TRIGGER
    && e.tags.CONTROLLER === owner && e.tags.ATTACHED === reward.id);
  const rows = [...minions, ...trigger].map(e => ({ ...identity(e),
    copiedFrom: e.tags.COPIED_FROM_ENTITY_ID, triggerTarget: e.tags['1234'],
    transitions: structuredClone(e.zoneTransitions || []),
    creatorLine: e.tagSources?.CREATOR?.channel === 'PowerTaskList' ? e.tagSources.CREATOR.line : null,
    copyLine: e.tagSources?.COPIED_FROM_ENTITY_ID?.channel === 'PowerTaskList'
      ? e.tagSources.COPIED_FROM_ENTITY_ID.line : null,
  }));
  const payments = state.parser.lifeResourceLedger().events.filter(e => ['RESOURCES_USED', 'TEMP_RESOURCES'].includes(e.tag)
    && e.owner === owner && e.channel === 'PowerTaskList' && e.causes?.length === 1
    && e.causes[0].entityId === buttonId && e.causes[0].cardId === BUTTON && e.causes[0].type === 'PLAY'
    && e.sourceWindow?.completed && e.sourceWindow.frameId === e.causes[0].frameId);
  return { rows, payments: structuredClone(payments) };
}

function doubleVisionPayout(a, b) {
  const { reward, gift, source, doubleVision } = b;
  const rule = APPLICATIONS.get(DOUBLE_VISION), owner = a.context.playerId;
  if (!doubleVision || reward.premium === 1) return false;
  const rows = doubleVision.rows, selected = rows.find(e => e.id === reward.id);
  const sameFrame = (cause, frame) => cause.frameId === frame.frameId && cause.entityId === frame.entityId
    && cause.cardId === frame.cardId && cause.type === frame.type && cause.owner === owner
    && cause.channel === 'PowerTaskList';
  const delivered = selected?.transitions.find(z => z.from === 'SETASIDE' && z.to === 'HAND'
    && z.cardId === reward.cardId && z.channel === 'PowerTaskList');
  const choiceFrame = delivered?.causes.find(c => c.entityId === source.id && c.cardId === SOURCE
    && c.type === 'POWER' && c.owner === owner && c.channel === 'PowerTaskList');
  // Later recruit actions alter the total spent. Attribute payment to the same
  // closed button PLAY that delivered this newly created choice source.
  const payments = choiceFrame ? doubleVision.payments.filter(e => e.gameTurn === a.context.turn
    && e.line < delivered.line && delivered.line <= e.sourceWindow.endLine
    && delivered.causes.some(c => sameFrame(c, e.causes[0]))) : [];
  const payment = payments[0];
  // The client consumes temporary gold first and only increments used gold
  // for the remainder. Both charges belong to the same button PLAY.
  const used = payments.find(e => e.tag === 'RESOURCES_USED');
  const temporary = payments.find(e => e.tag === 'TEMP_RESOURCES');
  const regularCost = used ? used.value - used.prev : 0;
  const temporaryCost = temporary ? temporary.prev - temporary.value : 0;
  if (!payment || payments.length !== Number(!!used) + Number(!!temporary)
    || (used ? used.prev : temporary.resources.RESOURCES_USED) !== a.spent
    || !integer(regularCost) || !integer(temporaryCost)
    || regularCost + temporaryCost !== a.button.cost) return false;
  const root = payment.causes[0], end = payment.sourceWindow.endLine;
  const transition = (row, from, to, after, frames = []) => row?.transitions.find(z => z.from === from && z.to === to
    && z.cardId === row.cardId && z.channel === 'PowerTaskList' && z.line > after && z.line <= end
    && z.causes?.some(c => sameFrame(c, root)) && z.causes.some(c => sameFrame(c, choiceFrame))
    && frames.every(f => z.causes.some(c => sameFrame(c, f))));
  const trigger = rows.find(e => e.cardId === rule.enchantment && e.cardType === 'ENCHANTMENT'
    && e.creator === gift.id && e.creatorDbf === rule.creatorDbf && e.attached === selected.id
    && e.triggerTarget === selected.id && e.zone === 'GRAVEYARD' && !a.knownEntityIds.includes(e.id));
  const triggerDone = transition(trigger, 'PLAY', 'GRAVEYARD', delivered.line);
  const copyFrame = triggerDone?.causes.find(c => c.entityId === trigger.id && c.cardId === trigger.cardId
    && c.type === 'TRIGGER' && c.triggerKeyword === '1724' && c.owner === owner);
  if (!copyFrame) return false;
  const copies = rows.filter(e => e.cardId === reward.cardId && e.premium !== 1 && e.creator === trigger.id
    && e.creatorDbf === records[VISION_TRIGGER].identity.dbfId && !a.knownEntityIds.includes(e.id)
    && transition(e, null, 'HAND', copyFrame.line, [copyFrame])?.line < e.creatorLine
    && e.creatorLine < triggerDone.line);
  const stillOwned = e => ['HAND', 'PLAY'].includes(e.zone);
  if (copies.length === 0 && a.hand.length + 1 === a.handMax && stillOwned(selected))
    return { merge: null, copyApplied: false };
  if (copies.length !== 1) return false;
  const [copy] = copies;
  if (stillOwned(selected) && stillOwned(copy)) return { merge: null };

  // A generated regular is an original input only after it reached HAND.
  // The checker's individual copy links connect all inputs to the earned golden.
  const identity = records[reward.cardId]?.identity;
  const consumed = transition(selected, 'HAND', 'SETASIDE', triggerDone.line);
  const merge = consumed?.causes.find(c => c.cardId === TRIPLE_CHECK && c.type === 'POWER' && c.owner === owner);
  const oldCopies = [...a.hand, ...a.board].filter(e => e.cardId === reward.cardId && e.premium !== 1
    && e.cardType === 'MINION' && e.controller === owner);
  if (!merge || !identity?.goldenId || selected.zone !== 'SETASIDE') return false;
  // An existing pair merges with the selected card and leaves the gift copy.
  // With one old original the gift copy itself is the third input.
  const copyRemains = stillOwned(copy);
  const priorInputs = copyRemains ? oldCopies : [...oldCopies, { ...copy, zone: 'HAND' }];
  if (priorInputs.length !== 2 || priorInputs.some(input => {
    const former = rows.find(e => e.id === input.id);
    return former?.zone !== 'SETASIDE' || !transition(former, input.zone, 'SETASIDE', triggerDone.line, [merge]);
  })) return false;
  const checkerDbf = records[TRIPLE_CHECK].identity.dbfId;
  const madeByMerge = (e, zone) => e.creator === merge.entityId && e.creatorDbf === checkerDbf
    && !a.knownEntityIds.includes(e.id) && transition(e, null, zone, consumed.line, [merge])?.line < e.creatorLine
    && e.creatorLine < e.copyLine && e.copyLine <= end;
  const inputs = new Set([selected.id, ...priorInputs.map(e => e.id)]);
  const links = rows.filter(e => e.cardId === reward.cardId && e.zone === 'SETASIDE'
    && inputs.has(e.copiedFrom) && madeByMerge(e, 'SETASIDE'));
  if (links.length !== inputs.size || new Set(links.map(e => e.copiedFrom)).size !== inputs.size) return false;
  const golden = rows.find(e => e.cardId === identity.goldenId && e.premium === 1 && stillOwned(e)
    && e.tripleBase2 === identity.dbfId && e.tripleBase3 === identity.dbfId && madeByMerge(e, 'HAND')
    && links.some(link => link.id === e.copiedFrom));
  return golden ? { merge: { goldenEntityId: golden.id, consumedEntityIds: [...inputs],
    consumedBoardEntityIds: oldCopies.filter(e => e.zone === 'PLAY').map(e => e.id) } } : false;
}

// Delivery and application are different postconditions. An unsupported gift
// can have an authoritative owned result without a verified keyword effect.
function gildedSelection(state, offeredCardId, catalog = records) {
  const {reward, gift} = state;
  const rule = APPLICATIONS.get(gift?.cardId), actual = catalog[reward?.cardId]?.identity;
  // The source can advertise the base card before the preview transforms,
  // or the finished golden form if the server lists the menu afterward.
  if (!rule?.gilded || reward?.premium !== 1 || reward.giftEntity !== gift.id ||
      actual?.form !== 'golden' || (offeredCardId !== reward.cardId && offeredCardId !== actual.normalId)) return false;
  return state.attachments?.some(e => e.cardId === rule.enchantment && e.cardType === 'ENCHANTMENT'
    && e.zone === 'PLAY' && e.controller === reward.controller && e.attached === reward.id
    && e.creator === gift.id && e.creatorDbf === rule.creatorDbf) === true;
}

function ownedGiftAttachments(state, carrierId, applicationTags) {
  return state.enchantmentsOn(carrierId).map(mark =>
    identity({id:mark.entityId,cardId:mark.cardId,tags:mark.sourceTags},applicationTags));
}

function gildedOffer(state, entity, offeredCardId, scope) {
  if (!entity || _reqDarkDiscovery().offeredGiftCardId(state, entity, scope) !== GILDED
      || !_reqDataCurrentVisibleState().currentTag(entity, 'PREMIUM')) return false;
  const gift = state.entities.get(entity.tags.DARK_GIFT_ENTITY);
  return gildedSelection({reward:identity(entity),gift:identity(gift),
    attachments:ownedGiftAttachments(state,entity.id)},offeredCardId,
    _reqDarkDiscovery().currentGiftRecords(state) ?? records);
}

function darkGiftDeliveryFact(action, beforeState, afterState) {
  const a = beforeState?.darkGift, b = afterState?.darkGift;
  if (action?.kind !== 'darkGift' || action.cardId !== BUTTON || !a || !b
    || !sameContext(a.context, b.context)) return false;
  const old = a.button, button = b.button, owner = a.context.playerId;
  if (!old || !button || old.id !== action.entityId || button.id !== old.id
    || old.cardId !== BUTTON || button.cardId !== BUTTON
    || old.cardType !== 'GAME_MODE_BUTTON' || button.cardType !== 'GAME_MODE_BUTTON'
    || old.controller !== owner || button.controller !== owner
    || old.zone !== 'PLAY' || button.zone !== 'PLAY'
    || !integer(old.cost) || old.cost <= 0 || button.cost !== old.cost
    || !integer(old.uses) || old.uses <= 0 || button.uses !== old.uses - 1
    || old.exhausted === 1 || button.exhausted !== 1
    || !integer(a.spent) || !integer(a.gold) || a.gold < old.cost
    || !Array.isArray(a.hand) || a.hand.length >= (a.handMax ?? 10) || !Array.isArray(b.hand)
    || !Array.isArray(a.knownEntityIds) || b.ambiguous) return false;
  const c = b.offer, result = c?.authoritativeResult, client = c?.clientSent;
  if (!c || !c.choicesComplete || c.offerConflict || c.resultConflict || c.clientConflict
    || c.gameId !== a.context.gameId || c.turn !== a.context.turn
    || c.type !== 'GENERAL' || !integer(c.id) || c.playerId !== owner
    || c.sourcePlayerId !== owner || c.source !== SOURCE || !integer(c.sourceEntityId)
    || c.countMin !== 1 || c.countMax !== 1
    || !client || client.id !== c.id || client.type !== c.type
    || !result?.authoritative || result.id !== c.id || result.type !== c.type
    || result.player !== c.player || result.playerId !== owner
    || result.sourceEntityId !== c.sourceEntityId || result.source !== SOURCE
    || result.sourcePlayerId !== owner || result.selectedEntities?.length !== 1
    || client.selectedEntities?.length !== 1
    || result.selectedEntities[0] !== client.selectedEntities[0]
    || !c.entityIds?.includes(result.selectedEntities[0])) return false;
  const index = c.entityIds.indexOf(result.selectedEntities[0]), cardId = c.cardIds?.[index];
  const offered = c.entityRefs?.[index];
  if (new Set(c.entityIds).size !== c.entityIds.length || !cardId
    || !offered || offered.id !== result.selectedEntities[0] || offered.cardId !== cardId
    || offered.playerId !== owner || offered.zone !== 'SETASIDE') return false;
  const gilded = gildedSelection(b, cardId);
  for (const packet of [client, result]) {
    const refs = packet.selectedReferences;
    if (refs?.length !== 1 || refs[0].entityId !== result.selectedEntities[0]
      || (refs[0].cardId !== cardId && !(gilded && refs[0].cardId === b.reward.cardId))
      || refs[0].playerId !== owner || refs[0].zone !== 'SETASIDE') return false;
  }
  // A task label or timestamp cannot prove application. Require the exact
  // completed PTL task plus the existing GS/PTL mutation correspondence, with
  // the final task ended and no pending known mutations in the same log epoch.
  const proof = b.taskProof, priorProof = a.taskProof, task = proof?.choiceTask, ready = proof?.readiness;
  if (!integer(c.taskList) || c.taskList <= 0 || result.taskList !== c.taskList
    || !Number.isFinite(c.taskListReachedAt) || !task || task.id !== c.taskList
    || task.gameEntityId !== proof.gameEntityId || task.turn !== a.context.turn
    || task.appliedMutations <= 0 || proof.activeTaskId != null || !ready?.ready
    || !priorProof || proof.gsEpoch <= 0 || proof.gsEpoch !== proof.ptlEpoch
    || task.gsEpoch !== proof.gsEpoch || task.ptlEpoch !== proof.ptlEpoch
    || priorProof.gsEpoch !== proof.gsEpoch || priorProof.ptlEpoch !== proof.ptlEpoch
    || priorProof.gameEntityId !== proof.gameEntityId
    || proof.matchedMutations <= priorProof.matchedMutations
    || ready.matchedMutations !== ready.latestGsMutations) return false;
  const source = b.source, reward = b.reward, gift = b.gift;
  const doubleVision = gift?.cardId === DOUBLE_VISION;
  if (!doubleVision) {
    const temporaryCost = integer(a.temporaryGold) && integer(b.temporaryGold) ? a.temporaryGold - b.temporaryGold : 0;
    const regularCost = b.spent - a.spent;
    if (!integer(b.spent) || !integer(regularCost) || !integer(temporaryCost)
      || regularCost + temporaryCost !== old.cost
      || !integer(b.gold) || a.gold - b.gold !== old.cost) return false;
  }
  const linked = !!source && source.id === c.sourceEntityId && source.cardId === SOURCE
    && source.cardType === 'SPELL' && source.linkedEntity === result.selectedEntities[0]
    && source.controller === owner && source.creator === old.id
    && source.creatorDbf === 132531 && source.displayedCreator === old.id
    && ['PLAY', 'GRAVEYARD'].includes(source.zone)
    && !!reward && reward.id === result.selectedEntities[0]
    && (reward.cardId === cardId || gilded)
    && reward.controller === owner && reward.cardType === 'MINION'
    && reward.creator === source.id && reward.creatorDbf === 132252
    && reward.displayedCreator === old.id
    && !!gift && gift.id === reward.giftEntity
    && /^BG36_MidGameEffect_000t(?:\d+t?)?$/.test(gift.cardId)
    && gift.cardType === 'SPELL' && gift.zone === 'GRAVEYARD'
    && gift.controller === owner && gift.creator === source.id && gift.creatorDbf === 132252
    && !a.knownEntityIds.includes(gift.id)
    && !a.knownEntityIds.includes(source.id) && !a.knownEntityIds.includes(reward.id)
    && !a.hand.some(e => e.id === reward.id);
  if (!linked) return false;
  if (doubleVision) return doubleVisionPayout(a, b);
  if (reward.zone === 'SETASIDE') return ordinaryMergePayout(a, b);
  return reward.zone === 'HAND' && (reward.hasGift === 1 || gilded)
    && b.hand.some(e => e.id === reward.id && e.cardId === reward.cardId) ? { merge: null } : false;
}

function observeDarkGiftDelivery(action, beforeState, afterState) {
  return !!darkGiftDeliveryFact(action, beforeState, afterState);
}

function trinketChoiceReceipt(state, choice, outcome, cardFor) {
  if (choice?.source !== SOURCE) return null;
  const discovery = _reqDarkDiscovery();
  const current = discovery.currentGiftSource(state, choice);
  if (current) return season15ChoiceReceipt(state, choice, outcome, current);
  if (discovery.currentGiftRecords(state)) return null;
  const scope = require('../bg-choice').ownedRecruitChoiceScope(state, choice);
  if (!scope) return null;
  const { playerId: owner, sourceEntityId } = scope;
  const source = state.entities.get(sourceEntityId), creator = source?.tags.CREATOR;
  const trinket = state.entities.get(creator), definition = cardFor(OMINOUS_STONE);
  if (trinket?.cardId !== OMINOUS_STONE || definition?.dbfId !== 133393
    || trinket.tags.CONTROLLER !== owner || trinket.tags.ZONE !== 'PLAY' || trinket.tags.BACON_TRINKET !== 1
    || source.cardId !== SOURCE || source.tags.CONTROLLER !== owner || source.tags.CREATOR_DBID !== definition.dbfId
    || source.tags.DISPLAYED_CREATOR !== creator) return null;
  const causedByTrinket = frame => frame.owner === owner && frame.type === 'TRIGGER'
    && frame.entityId === creator && frame.cardId === OMINOUS_STONE;
  const opening = source.zoneTransitions?.find(move => move.cardId === SOURCE && move.to === 'PLAY'
    && move.channel === 'PowerTaskList' && move.causes.some(causedByTrinket));
  if (!opening) return null;
  const result = { schema: 'trinket-dark-gift-choice-result/v1', choiceId: choice.id, sourceEntityId,
    sourceCardId: SOURCE, trinketEntityId: creator, trinketCardId: OMINOUS_STONE, status: 'choice-opened',
    selectionConfirmed: false, actualGainConfirmed: false, actorConfidence: outcome?.actorConfidence ?? 'unknown' };
  const stages = require('./scout-choice-chain').selectionStages(choice, sourceEntityId, state.gameId, state.turn, owner);
  if (!stages.sent || !stages.authoritative || stages.sentIds.length !== 1 || stages.authIds.length !== 1) return result;
  const id = stages.authIds[0], cardId = choice.cardIds[stages.optionIds.indexOf(id)], reward = state.entities.get(id);
  Object.assign(result, { status: 'selection-observed', selectionConfirmed: true, selectedEntityId: id, selectedCardId: cardId });
  if (source.tags.ZONE !== 'GRAVEYARD' || source.tags.LINKED_ENTITY !== id || !reward
    || reward.tags.CONTROLLER !== owner || reward.tags.CARDTYPE !== 'MINION' || reward.tags.CREATOR !== sourceEntityId
    || reward.tags.DISPLAYED_CREATOR !== creator) return result;
  const gift = state.entities.get(reward.tags.DARK_GIFT_ENTITY);
  const linkedGift = gift?.tags.CONTROLLER === owner && gift.tags.CREATOR === sourceEntityId
    && gift.tags.IS_NIGHTMARE_BONUS === 1;
  const tags = applicationTagsFor(gift), proof = linkedGift ? {
    reward:identity(reward,tags),gift:identity(gift),attachments:ownedGiftAttachments(state,id,tags),
  } : null;
  const gilded = proof && gildedSelection(proof,cardId);
  if (reward.cardId !== cardId && !gilded) return result;
  const arrival = reward.zoneTransitions?.find(move => move.cardId === reward.cardId && move.from === 'SETASIDE' && move.to === 'HAND'
    && move.channel === 'PowerTaskList' && move.line > opening.line && move.causes.some(causedByTrinket)
    && move.causes.some(frame => frame.type === 'POWER' && frame.entityId === sourceEntityId && frame.cardId === SOURCE && frame.owner === owner));
  if (!arrival) return result;
  const giftCardId = linkedGift && (reward.tags.HAS_DARK_GIFT === 1 || gilded) ? gift.cardId : null;
  const giftApplication = giftCardId && giftApplicationObserved(proof,owner,cardId,[]) ? 'applied' : 'unobserved';
  return { ...result, status: 'payout-observed', actualGainConfirmed: true, arrivalEntityId: id,
    arrivalLine: arrival.line, arrivalZone: 'HAND', giftCardId, giftApplication,
    ...(gilded?{arrivalCardId:reward.cardId}:{}) };
}

function currentFixedStatApplication(cardId, facts) {
  const enchantment = cardId+'e', mark = facts[enchantment], parent = facts[cardId];
  const rule = require('../data/dark-gift-mechanisms.json').rules[cardId], effect = rule?.effects[0];
  if (!fixedStatGiftId(cardId) || parent?.identity.dbfId !== rule.dbfId || parent.printed.text !== rule.sourceText
    || parent.printed.type !== 'SPELL' || parent.printed.rawTags.IS_NIGHTMARE_BONUS !== 1
    || mark?.identity.dbfId !== fixedStatMarks.get(cardId) || mark.printed.type !== 'ENCHANTMENT'
    || mark.printed.rawTags.IS_NIGHTMARE_BONUS !== 1 || mark.printed.scriptSlots[5] !== 120225) return null;
  const fixedStats = [effect.attack, effect.health], application = APPLICATIONS.get(cardId);
  if (application) return { ...application, fixedStats };
  if (!fixedStats.every((amount, i) => mark.printed.scriptSlots[i] === amount)) return null;
  return { enchantment, creatorDbf: rule.dbfId, attachmentMarker: 'nightmareBonus', scriptData6: 120225,
    fixedStats, attachmentStats: fixedStats };
}

function observedStatPair(entity) {
  const current = _reqDataCurrentVisibleState();
  const values = statKeys.map(key => entity?.tags[key]);
  return values.every(integer) && statKeys.every(key => current.currentTag(entity,key)
    && entity.tagSources?.[key]?.channel === 'PowerTaskList') ? values : null;
}

function captureFixedStatGiftOffers(state, choice) {
  const discovery = _reqDarkDiscovery(), facts = discovery.currentGiftRecords(state);
  if (!facts || !choice || state.pendingChoice !== choice || choice.authoritativeResult) return;
  const scope = discovery.giftChoiceScope(state, choice);
  if (!scope) return;
  const previews = fixedStatOffers.get(choice) ?? new Map();
  for (const id of choice.entityIds) {
    if (previews.has(id)) continue;
    const entity = state.entities.get(id);
    if (!entity) continue;
    const cardId = discovery.offeredGiftCardId(state, entity, scope);
    if (!fixedStatGiftId(cardId)) continue;
    const application = currentFixedStatApplication(cardId, facts), printed = facts[entity.cardId]?.printed;
    if (!application || printed?.type !== 'MINION') continue;
    const body = observedStatPair(entity);
    if (!body) continue;
    previews.set(id, { cardId, carrierCardId:entity.cardId, giftEntityId:entity.tags.DARK_GIFT_ENTITY, body,
      fixedStats:application.fixedStats, line:state.parser.lineNumber,
      printedBody:body[0] === printed.attack && body[1] === printed.health });
  }
  if (previews.size) fixedStatOffers.set(choice, previews);
}

function fixedStatGiftPreview(state, raw) {
  const before = fixedStatOffers.get(state?.pendingChoice)?.get(raw.id);
  return before?.cardId === raw.darkGiftCardId && before?.carrierCardId === raw.cardId
    && before?.giftEntityId === raw.tags?.DARK_GIFT_ENTITY
    ? before : null;
}

function observedFixedStatGain(choice, reward, gift, application, attached) {
  const before = fixedStatOffers.get(choice)?.get(reward.id), after = observedStatPair(reward);
  if (!attached || !before || before.cardId !== gift.cardId || before.giftEntityId !== gift.id
    || before.carrierCardId !== reward.cardId || !after
    || !application.fixedStats.every((amount, i) => after[i] - before.body[i] === amount
      && (!amount || reward.tagSources[statKeys[i]].line > before.line))) return null;
  return { attack: application.fixedStats[0], health: application.fixedStats[1], before: before.body, after };
}

function season15VenomousApplication(facts) {
  const parent = facts[VENOMOUS], enchantment = VENOMOUS + 'e', mark = facts[enchantment];
  if (parent?.identity.dbfId !== 133353 || mark?.identity.dbfId !== 133356
    || parent.printed.rawTags.VENOMOUS !== 1 || mark.printed.rawTags.VENOMOUS !== 1
    || mark.printed.scriptSlots[5] !== 120225) return null;
  return {enchantment, creatorDbf:133353, marker:'venomous', attachmentMarker:'nightmareBonus', scriptData6:120225};
}

function season15ChoiceReceipt(state, choice, outcome, { profile, source, creator, facts }) {
  const scope = _reqDarkDiscovery().giftChoiceScope(state, choice);
  if (!scope) return null;
  const { playerId: owner, sourceEntityId } = scope;
  const nightmare = creator.cardId === NIGHTMARE_ENERGISATION;
  const ledger = nightmare ? state.parser.lifeResourceLedger() : null;
  const sameCreator = frame => frame.owner === owner && frame.entityId === creator.id
    && frame.cardId === creator.cardId && profile.roots.includes(frame.type);
  const sourceFrame = frame => frame.owner === owner && frame.entityId === sourceEntityId
    && frame.cardId === SOURCE && frame.type === 'POWER';
  const opening = source.zoneTransitions?.find(move => move.to === 'PLAY'
    && move.channel === 'PowerTaskList' && move.causes?.some(sameCreator));
  if (!opening) return null;
  const activation = profile.family === 'timewarp-activate' ? opening.causes.find(frame => frame.owner === owner
    && frame.entityId === creator.id && frame.cardId === creator.cardId && ['PLAY','POWER'].includes(frame.type)) : null;
  const result = { schema: 'season15-dark-gift-choice-result/v1', choiceId: choice.id, sourceEntityId,
    sourceCardId: SOURCE, creatorEntityId: creator.id, creatorCardId: creator.cardId, sourceFamily: profile.family,
    ...(activation ? { activation:{frameId:activation.frameId,line:activation.line} } : {}),
    ...(profile.family === 'trinket' ? { trinketEntityId: creator.id, trinketCardId: creator.cardId } : {}),
    status: 'choice-opened', selectionConfirmed: false, actualGainConfirmed: false,
    actorConfidence: outcome?.actorConfidence ?? 'unknown' };
  const stages = require('./scout-choice-chain').selectionStages(choice, sourceEntityId, state.gameId, state.turn, owner);
  if (!stages.sent || !stages.authoritative || stages.sentIds.length !== stages.authIds.length) {
    captureFixedStatGiftOffers(state, choice);
    return result;
  }
  const selected = { ...result, status: 'selection-observed', selectionConfirmed: true,
    selectedEntityIds: stages.authIds, ...(stages.authIds.length === 1 ? {
      selectedEntityId: stages.authIds[0], selectedCardId: choice.cardIds[stages.optionIds.indexOf(stages.authIds[0])],
    } : {}) };
  if (profile.family === 'timewarp-copy-existing-carrier') return selected;
  const arrivals = stages.authIds.flatMap(id => {
    const cardId = choice.cardIds[stages.optionIds.indexOf(id)], reward = state.entities.get(id);
    if ((!nightmare && source.tags.ZONE !== 'GRAVEYARD') || !reward
      || reward.tags.CONTROLLER !== owner || reward.tags.CARDTYPE !== 'MINION'
      || reward.tags.CREATOR !== sourceEntityId || reward.tags.CREATOR_DBID !== facts[SOURCE].identity.dbfId
      || reward.tags.DISPLAYED_CREATOR !== creator.id || nightmare && reward.tags.TECH_LEVEL !== 6) return [];
    const arrival = reward.zoneTransitions?.find(move => move.cardId === reward.cardId && move.from === 'SETASIDE'
      && move.to === 'HAND' && move.channel === 'PowerTaskList' && move.line > opening.line
      && move.causes?.some(sameCreator) && move.causes.some(sourceFrame)
      && state.parser.completedTaskLists?.has(move.taskListId)
      && (!nightmare || (state.parser.completedTaskLists.has(choice.taskList)
        && (move.lastAffectedBy ?? reward.tags.LAST_AFFECTED_BY) === sourceEntityId
        && ledger.taskBelongsTo(choice.taskList, move.taskListId))));
    if (!arrival || source.tags.LINKED_ENTITY !== id && !(stages.authIds.length > 1 && arrival.lastAffectedBy === sourceEntityId)) return [];
    const gift = state.entities.get(reward.tags.DARK_GIFT_ENTITY), giftDefinition = facts[gift?.cardId];
    const linkedGift = giftDefinition?.availability.channels.darkGift === true
      && !giftDefinition.availability.channels.duosExclusive && gift.tags.CONTROLLER === owner
      && gift.tags.CARDTYPE === 'SPELL' && gift.tags.CREATOR === sourceEntityId
      && gift.tags.CREATOR_DBID === facts[SOURCE].identity.dbfId && gift.tags.IS_NIGHTMARE_BONUS === 1;
    const currentRule = linkedGift && seasonApplications.get(gift.cardId);
    const currentApplication = currentRule ? { enchantment:gift.cardId+'e', creatorDbf:giftDefinition.identity.dbfId,
      ...currentRule, attachmentMarker:'nightmareBonus' }
      : gift?.cardId === VENOMOUS ? season15VenomousApplication(facts)
      : fixedStatGiftId(gift?.cardId) ? currentFixedStatApplication(gift.cardId, facts) : null;
    const tags = applicationTagsFor(gift, currentApplication ?? undefined);
    const attachments = linkedGift ? ownedGiftAttachments(state, id, tags) : [];
    const proof = linkedGift ? { reward: identity(reward, tags), gift: identity(gift), attachments } : null;
    const gilded = proof && gildedSelection(proof, cardId, facts);
    if (reward.cardId !== cardId && !gilded) return [];
    const giftCardId = linkedGift && (reward.tags.HAS_DARK_GIFT === 1 || gilded) ? gift.cardId : null;
    const giftApplication = giftCardId && giftApplicationObserved(proof, owner, cardId, [], facts, currentApplication)
      ? 'applied' : 'unobserved';
    const fixedStatGain = currentApplication?.fixedStats
      ? observedFixedStatGain(choice, reward, gift, currentApplication, giftApplication === 'applied') : null;
    const observedAttachments = giftCardId ? attachments.filter(mark => mark.controller === owner && mark.zone === 'PLAY'
      && mark.cardType === 'ENCHANTMENT' && facts[mark.cardId]?.printed.type === 'ENCHANTMENT'
      && mark.attached === id && mark.creator === gift.id && mark.creatorDbf === giftDefinition.identity.dbfId)
      .map(mark => ({ entityId: mark.id, cardId: mark.cardId })) : [];
    const lock = profile.family === 'hero-opening' ? require('../data/enchantment-state-rules').observedHandLock(
      state.currentEntity(reward), state.enchantmentsOn(id), owner) : null;
    const openingLock = profile.family === 'hero-opening' ? {
      handLock: lock?.sourceCardId === SOURCE && lock.sourceId === sourceEntityId ? lock : null,
      playability:'requires-current-legal-play',
    } : {};
    return [{ arrivalEntityId: id, arrivalLine: arrival.line, arrivalZone: 'HAND', giftCardId, giftApplication,
      observedAttachments, ...(currentApplication?.fixedStats ? { fixedStatGain } : {}), ...openingLock, ...(gilded ? { arrivalCardId: reward.cardId } : {}) }];
  });
  if (arrivals.length !== stages.authIds.length) return { ...selected, arrivals };
  return { ...selected, status: 'payout-observed', actualGainConfirmed: true, arrivals,
    ...(arrivals.length === 1 ? arrivals[0] : {}) };
}

function sourceGiftChoices(state, creator) {
  const discovery = _reqDarkDiscovery();
  return [...state.choiceHistory.values()].flatMap(choice => {
    if (choice.gameId !== state.gameId || choice.turn !== state.turn) return [];
    const current = discovery.currentGiftSource(state, choice);
    if (current?.creator.id !== creator.id) return [];
    const receipt = season15ChoiceReceipt(state, choice, null, current);
    return receipt ? [{ choice, receipt }] : [];
  });
}

function matchesGiftPool(choice, facts, {races, minTier, maxTier}) {
  return choice.cardIds.length > 0 && choice.cardIds.every(id => {
    const card = facts[id]?.printed;
    return card?.type === 'MINION' && (minTier == null || card.tier >= minTier)
      && (maxTier == null || card.tier <= maxTier)
      && (!races || card.races.some(race => race === 'ALL' || races.includes(race)));
  });
}

function heldGiftCast(state, creator, expected) {
  const owner = state.humanPlayer()?.playerId;
  const move = creator?.zoneTransitions?.find(row => row.cardId === creator.cardId && row.channel === 'PowerTaskList'
    && row.from === 'HAND' && row.to === 'PLAY' && state.parser.completedTaskLists.has(row.taskListId)
    && row.causes?.some(frame => frame.type === 'PLAY' && frame.entityId === creator.id
      && frame.cardId === creator.cardId && frame.owner === owner && !frame.targetId
      && frame.taskListId === row.taskListId));
  if (!move) return null;
  const rows = sourceGiftChoices(state, creator);
  const facts = _reqDarkDiscovery().currentGiftRecords(state);
  const matchesPool = rows.every(({choice}) => matchesGiftPool(choice, facts, expected));
  const choices = rows.map(row => row.receipt);
  const rewards = choices.filter(row => row.actualGainConfirmed);
  return { moveLine: move.line, frameId: move.causes.find(frame => frame.type === 'PLAY'
    && frame.entityId === creator.id).frameId, choices,
    completed: matchesPool && choices.length === expected.count && rewards.length === expected.count
      && new Set(rewards.map(row => row.sourceEntityId)).size === expected.count
      && new Set(rewards.map(row => row.arrivalEntityId)).size === expected.count };
}

function giftApplicationObserved(proof,owner,offeredCardId,knownEntityIds,catalog=records,currentApplication=null) {
  const {reward,gift,attachments}=proof, application=currentApplication??APPLICATIONS.get(gift.cardId);
  if (application?.gilded) return gildedSelection(proof,offeredCardId,catalog);
  if (!application) return false;
  const effects=attachments?.filter(e=>e.cardType==='ENCHANTMENT'&&e.zone==='PLAY'&&e.attached===reward.id
    &&e.controller===owner&&e.creator===gift.id&&e.creatorDbf===application.creatorDbf&&!knownEntityIds.includes(e.id))||[];
  // Sacrifice gifts install the Deathrattle and the initial stat change on separate attachments.
  const main=effects.filter(e=>e.cardId===application.enchantment),effect=main.length===1?main[0]:null;
  return (!application.marker || reward[application.marker] === (application.markerValue ?? 1))
    && (!application.keywords || application.keywords.every(k=>require('../data/observed-values').present(reward[k])))
    && !!effect && (!application.statAttachment || effects.some(e=>e.cardId===application.statAttachment))
    && (!application.sameScriptData2 || (integer(gift.uses) && effect.uses === gift.uses))
    && (!application.positiveStats || (integer(effect.eotSlot1) && effect.eotSlot1 > 0 && integer(effect.uses) && effect.uses > 0))
    && (!application.attachmentStats || effect.eotSlot1 === application.attachmentStats[0] && effect.uses === application.attachmentStats[1])
    && (application.scriptData6 == null || effect.scriptData6 === application.scriptData6)
    && (!application.countdown || [1,2].includes(effect.countdown))
    && (!application.attachmentMarker || effect[application.attachmentMarker] === 1);
}

function observeDarkGiftOutcome(action, beforeState, afterState) {
  const fact = darkGiftDeliveryFact(action, beforeState, afterState);
  if (!fact) return { status: 'unobserved', merge: null };
  const b = afterState.darkGift;
  const applied = b.gift.cardId === DOUBLE_VISION ? fact.copyApplied !== false : (fact.merge
    ? !!fact.merge.retainedGift
    : giftApplicationObserved(b,b.context.playerId,b.offer.cardIds[b.offer.entityIds.indexOf(b.reward.id)],beforeState.darkGift.knownEntityIds));
  return { status: applied ? 'applied' : 'delivered', merge: fact.merge };
}

function verifyDarkGift(action, beforeState, afterState) {
  return observeDarkGiftOutcome(action, beforeState, afterState).status === 'applied';
}

// Control may continue once the exact selected reward is physically owned.
// This proves delivery only; it does not model or confirm the random gift.
function observeDarkGiftRewardOwned(action, beforeState, afterState) {
  const a=beforeState?.darkGift,b=afterState?.darkGift,c=b?.offer;
  if (b?.gift?.cardId === DOUBLE_VISION) return observeDarkGiftDelivery(action, beforeState, afterState);
  if(action?.kind!=='darkGift'||action.cardId!==BUTTON||!a||!b||!c
    ||a.context.gameId!==b.context.gameId||a.context.turn!==b.context.turn
    ||a.context.playerId!==b.context.playerId||b.context.phase!=='recruit'
    ||a.context.logTruncated||b.context.logTruncated||b.ambiguous
    ||c.source!==SOURCE||c.gameId!==a.context.gameId||c.turn!==a.context.turn
    ||c.playerId!==a.context.playerId||c.sourcePlayerId!==a.context.playerId
    ||c.offerConflict||c.resultConflict||c.clientConflict||!c.choicesComplete)return false;
  const sent=c.clientSent,result=c.authoritativeResult,reward=b.reward,source=b.source;
  const selected=result?.selectedEntities;
  if(!result?.authoritative||result.id!==c.id||result.type!==c.type
    ||result.playerId!==c.playerId||result.sourceEntityId!==c.sourceEntityId
    ||result.source!==SOURCE||!Array.isArray(selected)||selected.length!==1
    ||sent?.id!==c.id||sent.type!==c.type||sent.selectedEntities?.length!==1
    ||sent.selectedEntities[0]!==selected[0]||!c.entityIds?.includes(selected[0]))return false;
  const index=c.entityIds.indexOf(selected[0]);
  if(reward?.zone==='SETASIDE')return observeDarkGiftDelivery(action,beforeState,afterState);
  return a.button?.id===action.entityId&&a.button.cardId===BUTTON
    &&a.button.controller===a.context.playerId&&b.button?.id===a.button.id
    &&b.button.cardId===BUTTON&&b.button.controller===a.button.controller
    &&!!source&&source.id===c.sourceEntityId&&source.cardId===SOURCE
    &&source.creator===a.button.id&&source.controller===a.context.playerId
    &&source.linkedEntity===selected[0]
    &&!!reward&&reward.id===selected[0]&&(reward.cardId===c.cardIds?.[index]||gildedSelection(b,c.cardIds?.[index]))
    &&reward.cardType==='MINION'&&reward.controller===a.context.playerId
    &&reward.creator===source.id&&['HAND','PLAY'].includes(reward.zone)
    &&Array.isArray(a.knownEntityIds)&&!a.knownEntityIds.includes(reward.id)
    &&b.taskProof?.readiness?.ready===true;
}

function startAwaiting(action, receipt) {
  const before = receipt?.actionStateBefore, a = before?.darkGift;
  if (action?.kind !== 'darkGift' || action.cardId !== BUTTON || !a
    || receipt.kind !== action.kind || receipt.entityId !== action.entityId
    || receipt.cardId !== action.cardId || receipt.result !== 'ok'
    || receipt.receiptLevel !== 'sendOption' || !receipt.actionAttemptId
    || !sameContext(a.context, a.context)) return null;
  return { kind: 'darkGift', action: { kind: action.kind, entityId: action.entityId, cardId: action.cardId },
    actionAttemptId: receipt.actionAttemptId, decisionId: receipt.decisionId ?? null,
    before: structuredClone(before), receipt: { result: receipt.result,
      receiptLevel: receipt.receiptLevel, effectStatus: receipt.effectStatus } };
}

module.exports = { captureDarkGift, verifyDarkGift, startAwaiting, observeDarkGiftDelivery, observeDarkGiftOutcome, observeDarkGiftRewardOwned, trinketChoiceReceipt, gildedOffer, heldGiftCast, sourceGiftChoices, matchesGiftPool,
  fixedStatGiftId, captureFixedStatGiftOffers, fixedStatGiftPreview,
  supportsApplication: cardId => APPLICATIONS.has(cardId) };
