'use strict';

const { tagCounter, paidCounters, FORMS: temporaryKeywordForms } = require('./temporary-spend-keywords');
const activity = require('../../data/current-activity');
const slots = require('../../data/current-script-slots');
const { isSeason15Build } = require('../../data/season-card-data');
const scriptCounter = 'TAG_SCRIPT_DATA_NUM_1';
const currentRecords = () => require('../../data/card-catalog-37.2.2-260747.json').records;

const powder = 'BG26_810', wraith = 'BG34_858', spell = 'BG34_444', powderMark = 'BG26_810e';
const captain = 'BG37_Giant_810', imp = 'BG34_PreMadeChamp_013';
const FORMS = new Map([[powder, 1], [powder + '_G', 2], [wraith, 1], [wraith + '_G', 2],
  [captain, 1], [captain + '_G', 2], [imp, 1], [imp + '_G', 1]]);
const isCaptain = id => id === captain || id === captain + '_G';
const isImp = id => id === imp || id === imp + '_G';
const isGeneratedCastSource = id => id === wraith || id === wraith + '_G';
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;

function observeTag(entity, tag, prev, value, context) {
  const change = tagCounter(entity, tag, prev, value, context, []);
  if (!change) return null;
  const printed = currentRecords()[entity.cardId].printed.scriptSlots;
  if (isImp(entity.cardId)) {
    const threshold = slots.read(entity, 5).value;
    const [attack, health] = [3, 4].map(slot => slots.read(entity, slot).value);
    return threshold === printed[4] && [attack, health].every(nonnegative)
      ? { ...change, threshold, attack, health } : null;
  }
  if (isCaptain(entity.cardId)) {
    const threshold = slots.read(entity, 3).value;
    return nonnegative(threshold) && threshold > 0 ? { ...change, threshold } : null;
  }
  const [attack, health] = [entity.tags.TAG_SCRIPT_DATA_NUM_3, entity.tags.TAG_SCRIPT_DATA_NUM_4];
  if (isGeneratedCastSource(entity.cardId)) {
    return attack === printed[2] ? { ...change, threshold:attack } : null;
  }
  return [attack, health].every(nonnegative) ? { ...change, threshold:printed[0], attack, health } : null;
}

function powderPayments(state, counter, action, proof, applications, current) {
  const recipients = new Map(), records = currentRecords();
  for (const mark of state.entities.values()) {
    if (mark.cardId !== powderMark || mark.tags.CONTROLLER !== counter.owner || mark.tags.CREATOR !== counter.entityId
        || mark.tags.CREATOR_DBID !== records[counter.cardId].identity.dbfId
        || !current.visible(mark, {types:['ENCHANTMENT'],zones:['PLAY']})
        || !['ATTACHED','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2']
          .every(key => current.currentTag(mark,key) && mark.tagSources?.[key]?.channel === 'PowerTaskList'
            && mark.tagSources[key].line <= action.completedAtSource.line)) continue;
    const birth = mark.zoneTransitions?.find(row => row.cardId === powderMark && row.to === 'PLAY' && row.from !== 'PLAY'
      && row.channel === 'PowerTaskList' && row.line > action.line && row.line <= action.completedAtSource.line
      && row.causes?.some(frame => frame.frameId === action.frameId)
      && row.causes.some(frame => frame.type === 'TRIGGER' && frame.entityId === counter.entityId
        && frame.cardId === counter.cardId && frame.owner === counter.owner));
    if (!birth) continue;
    const target = state.entities.get(mark.tags.ATTACHED), races = records[target?.cardId]?.printed.races;
    if (!races?.some(race => race === 'PIRATE' || race === 'ALL') || target.tags.CONTROLLER !== counter.owner
      || !current.visible(target,{types:['MINION'],zones:['PLAY']})
      || ['CONTROLLER','ZONE'].some(key => target.tagSources?.[key]?.line > action.completedAtSource.line)) continue;
    const attack = mark.tags.TAG_SCRIPT_DATA_NUM_1, health = mark.tags.TAG_SCRIPT_DATA_NUM_2;
    if (![attack, health].every(nonnegative)) continue;
    const entry = recipients.get(target.id) ?? { entityId:target.id, cardId:target.cardId, attack:0, health:0, marks:[] };
    entry.attack += attack;
    entry.health += health;
    entry.marks.push({entityId:mark.id,line:birth.line});
    recipients.set(target.id,entry);
  }
  return [...recipients.values()].map(entry => ({ ...entry,
    status:entry.attack === applications*proof.attack && entry.health === applications*proof.health
      ? 'source-attributed-application' : 'application-amount-unobserved',
  }));
}

function wraithPayments(activations, counter, action, installations) {
  const records = currentRecords();
  if (records[counter.cardId].printed.rawTags.BACON_EVOLUTION_CARD_ID !== records[spell].identity.dbfId) return [];
  const casts = activations.filter(frame => frame.completed && !frame.automaticSpellsTruncated
    && frame.type === 'TRIGGER' && frame.cardId === counter.cardId && frame.entityId === counter.entityId && frame.owner === counter.owner
    && frame.channel === action.channel && frame.line > action.line && frame.completionLine <= action.completedAtSource.line)
    .flatMap(frame => frame.automaticSpells.filter(child => child.closed && child.cardId === spell && child.owner === counter.owner
      && child.channel === action.channel && child.parentFrameId === frame.frameId && child.endLine <= frame.completionLine));
  return casts.map(child => ({ entityId:child.entityId, cardId:child.cardId, startLine:child.line, endLine:child.endLine,
    installed:[...installations.entries.filter(mark => mark.sourceEntityId === child.entityId && mark.cardId === spell
      && mark.sourceFrameLine === child.line && mark.installationLine <= child.endLine)
      .map(mark => ({ entityId:mark.enchantmentEntityId, attack:mark.attack, health:mark.health, line:mark.installationLine })),
      ...installations.stackedSpells.filter(mark => mark.owner === child.owner && mark.sourceEntityId === child.entityId
        && mark.startLine === child.line && mark.endLine === child.endLine
        && mark.attack === child.statPair?.[0] && mark.health === child.statPair?.[1])
        .map(({entityId,attack,health,before,after,line,reused})=>({entityId,attack,health,before,after,line,reused}))],
  }));
}

function recordShopMark(frames, entity, tag, prev, value, source, initial) {
  if (source?.channel !== 'PowerTaskList'
    || !['TAG_SCRIPT_DATA_NUM_1', 'TAG_SCRIPT_DATA_NUM_2'].includes(tag) || !nonnegative(value)) return;
  const trigger = frames.findLast(frame => frame.type === 'TRIGGER' && isImp(frame.cardId));
  const before = nonnegative(prev) ? prev : initial ? 0 : null;
  if (!trigger || before === null || value <= before) return;
  (trigger.statMarkChanges ??= []).push({ id:entity.id, tag, prev:before, value, line:source.line, initial:!nonnegative(prev) });
}

function impPayment(state, counter, proof, action, applications, current, frames) {
  const playerEntityId = state.humanPlayer()?.entityId, changes = [];
  for (const frame of frames) {
    if (!frame.completed || frame.type !== 'TRIGGER' || frame.cardId !== counter.cardId
      || frame.entityId !== counter.entityId || frame.owner !== counter.owner || frame.line <= action.line
      || frame.completedAtSource?.line > action.completedAtSource.line
      || !frame.parents.some(parent => parent.frameId === action.frameId)) continue;
    for (const mark of frame.statMarkChanges ?? []) {
      const entity = state.entities.get(mark.id);
      if (entity?.cardId !== 'BG_ShopBuff' || entity.tags.CONTROLLER !== counter.owner
        || entity.tags.ATTACHED !== playerEntityId || !current.currentTag(entity, 'ATTACHED')
        || !current.visible(entity, { types:['ENCHANTMENT'], zones:['PLAY'] })) continue;
      if (mark.initial && !entity.zoneTransitions?.some(row => row.cardId === 'BG_ShopBuff' && row.to === 'PLAY'
        && row.from !== 'PLAY' && row.channel === 'PowerTaskList' && row.causes?.some(cause => cause.frameId === frame.frameId))) continue;
      changes.push(mark);
    }
  }
  const effect = { attack:0, health:0 };
  for (const mark of changes) effect[mark.tag.endsWith('1') ? 'attack' : 'health'] += mark.value - mark.prev;
  const ids = [...new Set(changes.map(mark => mark.id))];
  return ids.length === 1 && effect.attack === proof.attack * applications && effect.health === proof.health * applications
    ? { ...effect, enchantmentEntityId:ids[0], lines:changes.map(mark => mark.line) } : null;
}

function observe(state, owner, {current, readInstallations}) {
  const out = [];
  let installations, identityFrames;
  for (const {counter, proof, action, firings, evidence} of paidCounters(state,owner,'ordinarySpendObservation')) {
    const applications = firings*FORMS.get(counter.cardId);
    const row = { ...evidence, applications, counterStatus:'confirmed' };
    if (isGeneratedCastSource(counter.cardId)) {
      if (!applications) {
        out.push({ ...row, casts:[], castStatus:'not-triggered', installationStatus:'not-triggered' });
        continue;
      }
      const casts = wraithPayments(state.parser.lifeResourceLedger().automaticActivations,counter,action,
        installations ??= readInstallations(state,{appliedStacks:true}));
      out.push({ ...row, casts, castStatus:casts.length === applications ? 'confirmed' : 'cast-unobserved',
        installationStatus:casts.length === applications && casts.every(c => c.installed.length === 1)
          ? 'confirmed' : 'installation-unobserved' });
    } else if (isImp(counter.cardId)) {
      const payout = applications ? impPayment(state, counter, proof, action, applications, current,
        identityFrames ??= state.parser.lifeResourceLedger().identityFrames) : null;
      out.push({ ...row, payoutStatus:payout ? 'confirmed' : applications ? 'application-unobserved' : 'not-triggered',
        payoutKind:'persistent-all-shop-stats', ...(payout ? { payout } : {}) });
    } else if (isCaptain(counter.cardId)) {
      out.push({ ...row, payoutStatus:applications ? 'application-unobserved' : 'not-triggered',
        payoutKind:'owner-quilboar-gems' });
    } else {
      const recipients = applications ? powderPayments(state,counter,action,proof,applications,current) : [];
      out.push({ ...row, recipients, recipientScope:'observed-attributed-marks' });
    }
  }
  return out;
}

function projectNewPayout(node, draft, source, applications, { cards, cardFor, readRaces, projectStats, cloneSharingLive, plannedAllShop, actionKind }) {
  const working = cloneSharingLive(draft);
  const basis = { cards, projectedOrder:true };
  const events = [];
  let outcome;
  if (isCaptain(source.cardId)) {
    const recipients = node.board.filter(target => activity.read(target, 'DORMANT').value !== true)
      .map(target => ({ id:target.id, races:readRaces(target,node,cardFor)?.races }));
    if (recipients.some(target => !target.races)) return null;
    const targets = recipients.filter(target => target.races.includes('QUILBOAR') || target.races.includes('ALL'));
    for (const target of targets) {
      const actor = working.board.find(unit => unit.id === source.id);
      const result = projectStats(working, actor, { ...basis,
        primaryGeneratedGems:{ targetId:target.id, count:applications, gemStats:working.bloodGemStats } });
      if (result.status !== 'modeled' || result.unpriced?.length) return null;
      events.push(...result.events);
    }
    outcome = { payoutKind:'owner-quilboar-gems', recipientIds:targets.map(target => target.id), gemsPerRecipient:applications };
  } else {
    const actor = node.board.find(unit => unit.id === source.id);
    const [attack, health] = [3,4].map(slot => slots.read(actor,slot).value);
    if (![attack,health].every(nonnegative)) return null;
    const pair = { attack:attack * applications, health:health * applications };
    const rerolls = actionKind === 'refresh';
    const targets = rerolls ? [] : working.shop.filter(offer => offer.tags.CARDTYPE === 'MINION');
    if (targets.length) {
      const result = projectStats(working, source, { ...basis, primaryEndOnly:true,
        primaryStatSequence:targets.map(target => ({ targetId:target.id,targetZone:'SHOP',...pair })) });
      if (result.status !== 'modeled' || result.unpriced?.length) return null;
      events.push(...result.events);
    }
    working.shopRaceBuffs = plannedAllShop(working.shopRaceBuffs, node, source.id, pair, source.cardId);
    outcome = { payoutKind:'persistent-all-shop-stats', shopIncrement:pair, recipientIds:targets.map(target => target.id),
      ...(rerolls ? { requiresNewStock: true } : {}) };
  }
  working.transitionEvents.push(...events.map(event => ({ ...event, phase:'recruit', lifetime:'permanent' })));
  Object.assign(draft, working);
  return outcome;
}

function spendCounter(unit, owner, cardFor, records) {
  const temporaryKeywords = temporaryKeywordForms.get(unit.cardId);
  if ((!FORMS.has(unit.cardId) && !temporaryKeywords) || unit.tags.CONTROLLER !== owner) return null;
  const silenced = activity.read(unit, 'SILENCED').value, dormant = activity.read(unit, 'DORMANT').value;
  if (silenced === true || dormant === true) return null;
  const record = records[unit.cardId], definition = cardFor(unit.cardId);
  const wraithSource = isGeneratedCastSource(unit.cardId);
  const threshold = isImp(unit.cardId) ? slots.read(unit, 5).value
    : wraithSource || isCaptain(unit.cardId) || temporaryKeywords ? slots.read(unit, 3).value : record.printed.scriptSlots[0];
  const before = slots.read(unit, 1).value;
  if (silenced !== false || dormant !== false || definition?.dbfId !== record.identity.dbfId
    || definition.text !== record.printed.templateText || !nonnegative(threshold) || before < 1 || before > threshold
    || isImp(unit.cardId) && threshold !== record.printed.scriptSlots[4]) {
    return { reason: 'paid-gold-minion-countdown-unobserved' };
  }
  return { before, threshold, wraithSource, temporaryKeywords };
}

function hasPaidTrigger(node, paidGold, cardFor) {
  if (node.mode !== 'solo' || !isSeason15Build(node.clientBuild) || paidGold <= 0) return false;
  const records = currentRecords();
  return node.board.some(unit => {
    const counter = spendCounter(unit, node.playerId, cardFor, records);
    return counter?.before <= paidGold;
  });
}

function projectGoldSpend(node, draft, candidate, { cards, paidGold, readRaces, projectStats, cloneSharingLive, plannedAllShop }) {
  if (node.mode !== 'solo' || !isSeason15Build(node.clientBuild) || paidGold <= 0) return null;
  const actionKind = candidate.action.kind;
  const records = currentRecords(), cardFor = id => cards.getCard(id, false), projections = [], reasons = [];
  for (const unit of node.board) {
    const counter = spendCounter(unit, node.playerId, cardFor, records);
    if (!counter) continue;
    if (counter.reason) {
      reasons.push(counter.reason);
      continue;
    }
    const { before, threshold, wraithSource, temporaryKeywords } = counter;
    const projectedSource = draft.board.find(row => row.id === unit.id);
    if (!projectedSource) {
      reasons.push('paid-gold-source-departure-requires-observation');
      continue;
    }
    const consumed = threshold - before + paidGold, remainder = threshold - consumed % threshold;
    const applications = Math.floor(consumed / threshold) * (temporaryKeywords ?? FORMS.get(unit.cardId));
    const source = { id:unit.id, cardId:unit.cardId };
    let planned = null;
    if (applications && temporaryKeywords) {
      planned = { payoutKind:'temporary-owner-keywords' };
      reasons.push('paid-gold-temporary-keyword-identity-unobserved');
    } else if (applications && (isCaptain(unit.cardId) || isImp(unit.cardId))) {
      planned = projectNewPayout(node, draft, source, applications, { cards, cardFor, readRaces, projectStats, cloneSharingLive, plannedAllShop, actionKind });
      if (!planned) reasons.push('paid-gold-minion-payout-requires-observation');
    } else if (applications && wraithSource) {
      reasons.push('paid-gold-updraft-strength-awaits-spell-creation');
    } else if (applications) {
      const [attack,health] = [slots.read(unit,3).value,slots.read(unit,4).value];
      const typed = node.board.filter(target => activity.read(target,'DORMANT').value !== true)
        .map(target => ({ target, races:readRaces(target,node,cardFor)?.races }));
      if (![attack,health].every(nonnegative) || typed.some(row => !row.races)) {
        reasons.push('paid-gold-pirate-stats-or-roster-unobserved');
        continue;
      }
      const recipients = typed.filter(row => row.races.some(type => type === 'PIRATE' || type === 'ALL'));
      const primaryStatSequence = Array.from({length:applications}, () => recipients.map(({target}) => ({
        mode:'add',targetZone:'BOARD',targetId:target.id,attack,health,
      }))).flat();
      if (primaryStatSequence.length) {
        const stats = projectStats(draft,source,{cards,primaryStatSequence,primaryEndOnly:true,projectedOrder:true});
        if (stats.status !== 'modeled' || stats.unpriced?.length) {
          reasons.push('paid-gold-pirate-native-stats-unbound');
          continue;
        }
        draft.transitionEvents.push(...stats.events.map(event => ({ ...event, phase:'recruit',
          lifetime:'permanent', effectId:'paid-gold-pirate-growth' })));
      }
    }
    const after = draft.board.find(row => row.id === unit.id);
    after.tags[scriptCounter] = remainder;
    after.scriptDataNum1 = remainder;
    projections.push({ ...source, paidGold, before, after:remainder, applications, actionKind, ...planned,
      ...(wraithSource&&applications?{scheduledSpellCardId:spell}:{}), });
  }
  if (!projections.length && !reasons.length) return null;
  return {status:reasons.length ? 'observation_boundary' : 'modeled',projections,reasons};
}

module.exports = { projectGoldSpend, hasPaidTrigger, FORMS, isGeneratedCastSource, observeTag, recordShopMark, observe };
