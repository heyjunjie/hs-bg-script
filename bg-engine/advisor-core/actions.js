'use strict';

// 把日志里的合法操作列表翻译成酒馆战棋的语义动作：买、卖、出牌、站位、刷新、冻结、升本、英雄技能。
// 决策引擎只在这些合法动作里挑，执行器再把动作翻译成鼠标操作。

const OK = 'NONE';
const {Step}=require('@firestone-hs/reference-data');
const { isActivationOption, isActivationTarget, activationProfile, noTargetActivationTwins } = require('./data/activated-effects');
const { isHandPlayLocked } = require('./data/current-visible-state');

function recruitControlKind(cardId) {
  if (cardId === 'BG36_Button_DarkGift') return 'darkGift';
  if (/Reroll_Button/.test(cardId)) return 'refresh';
  if (/LockAll_Button/.test(cardId)) return 'freeze';
  if (/TechUp\d*_Button/.test(cardId)) return 'techUp';
  if (cardId === 'TB_BaconShop_DragBuy' || cardId === 'TB_BaconShop_DragBuy_Spell') return 'buy';
  if (cardId === 'TB_BaconShop_DragSell') return 'sell';
  return null;
}

function classifyOption(opt, state, options = state.parser?.options) {
  const me = state.humanPlayer();
  const bot = state.botPlayer();
  const e = opt.entityId != null ? state.entities.get(opt.entityId) : null;
  const t = e ? e.tags : {};
  const cardId = opt.cardId || (e && e.cardId) || '';
  if (opt.type === 'END_TURN') return 'endTurn';
  const control = recruitControlKind(cardId);
  if (control) return control;
  if (!e || !me) return 'other';
  // 商店随从自身那一项在没钱时也显示可用，不是真正的购买；购买只认"拖动购买"（没钱时报 REQ_ENOUGH_MANA）
  if (bot && t.CONTROLLER === bot.playerId && t.ZONE === 'PLAY' && t.CARDTYPE === 'MINION') return 'shopMinion';
  if (bot && t.CONTROLLER === bot.playerId && t.ZONE === 'PLAY' && t.CARDTYPE === 'BATTLEGROUND_SPELL') return 'shopSpell';
  if (t.CONTROLLER !== me.playerId) return 'other';
  if (t.ZONE === 'HAND') return 'play';
  if (t.ZONE === 'PLAY' && t.CARDTYPE === 'MINION') {
    if (isActivationOption(opt, state, options)) return 'activate';
    // Unknown targeted abilities must never fall through to a reposition drag.
    if ((opt.targets || []).some(target => target.error === OK)) return 'other';
    return 'move';
  }
  if (t.ZONE === 'PLAY' && t.CARDTYPE === 'HERO_POWER') return 'heroPower';
  return 'other';
}

const okTargets = opt => opt.targets.filter(x => x.error === OK);

/**
 * 商店格自身不提供另一种购买方式；保留每个可用拖购入口及其指向的商店实体。
 * @returns [{ kind, entityId, cardId, optionIndex, targets: [entityId] }]
 */
function legalActions(state, options, raceContext = {}) {
  if (!options || require('./data/season15-timewarp').marketActive(state)) return [];
  const step=state.entities.get(state.parser?.gameEntityId)?.tags?.STEP;
  if(['MAIN_END','MAIN_READY','MAIN_START_TRIGGERS',Step.MAIN_END,Step.MAIN_READY,Step.MAIN_START_TRIGGERS].includes(step))return [];
  const out = [];
  for (const opt of options.list) {
    const source = state.entities.get(opt.entityId);
    // A hand transform can arrive before the menu for its new form.
    if (source?.tags.ZONE === 'HAND' && opt.cardId && opt.cardId !== source.cardId) continue;
    if (isHandPlayLocked(source)) continue;
    if (opt.error !== OK) {
      // REQ_MINION_CAP describes deployment. Only a live Magnetic source
      // and owned Mech may expose this address, and it remains attach-only.
      if (opt.error === 'REQ_MINION_CAP') {
        const cardFor=raceContext.cardFor??state.cardFor,ctx=raceContext.ctx
          ??(typeof cardFor==='function'?require('./brain/spell-runtime-context').fromState(state,cardFor):null);
        const attach = require('./brain/magnetic-merge').capacityAction(state, opt, options,{ctx,cardFor});
        if (attach) out.push(attach);
      }
      continue;
    }
    const kind = classifyOption(opt, state, options);
    if (kind === 'other' || kind === 'endTurn' || kind === 'shopMinion' || kind === 'shopSpell') continue;
    if (kind === 'buy') {
      // "拖动购买"的目标才是商店随从
      for (const id of new Set(okTargets(opt).map(x => x.entityId))) {
        const ent = state.entities.get(id);
        const action = { kind: 'buy', entityId: id, cardId: ent ? ent.cardId : '', optionIndex: opt.index, buyerId: opt.entityId, targets: [] };
        const expected = source?.cardId === 'TB_BaconShop_DragBuy_Spell'
          && require('./brain/tavern-spell-purchase').quote(state, action);
        if (expected) action.tavernSpellPurchaseExpected = expected;
        out.push(action);
      }
      continue;
    }
    if (kind === 'sell') {
      for (const x of okTargets(opt)) {
        const ent = state.entities.get(x.entityId);
        out.push({ kind: 'sell', entityId: x.entityId, cardId: ent ? ent.cardId : '',
          optionIndex: opt.index, targetIndex: x.index, targets: [] });
      }
      continue;
    }
    const sourceCardId=opt.cardId||source?.cardId;
    const profile=activationProfile(sourceCardId);
    const activationTargetZone=profile ? profile.targetZone : 'HAND';
    const targets = okTargets(opt).map(x => x.entityId).filter(id => {
      if (kind !== 'activate') return true;
      const e = state.entities.get(id);
      // The client lists the source itself as a legal target (live 2026-09-24
      // 17:10, BG36_345), but clicking the source twice only cancels the arrow.
      return isActivationTarget(e,opt.entityId,activationTargetZone,state);
    });
    out.push({
      kind,
      entityId: opt.entityId,
      cardId: sourceCardId,
      optionIndex: opt.index,
      targets,
      ...(kind === 'activate' ? { targetZone: activationTargetZone,
        basedOnRevision: options.seq } : {}),
      ...(kind==='heroPower'?{basedOnRevision:options.seq}:{}),
      ...(opt.subOptions.length ? { rootTargets: Array.isArray(opt.rootTargets)
        ? okTargets({ targets: opt.rootTargets }).map(x => x.entityId) : null } : {}),
      subOptions: opt.subOptions.filter(x => x.error === OK).map(x => ({ index: x.index, entityId: x.entityId,
        cardId: x.cardId || state.entities.get(x.entityId)?.cardId || '',
        targets: Array.isArray(x.targets) ? okTargets(x).map(t => t.entityId) : null })),
    });
  }
  return out;
}

// 把一次 SendOption 还原成语义动作（用于回放校验和记录人类玩家的操作）
function describeSend(state, send) {
  if (!send.option) return { kind: 'unknown' };
  let kind = classifyOption(send.option, state);
  if (kind === 'shopMinion' || kind === 'shopSpell') kind = 'buy'; // 直接拖商店牌也是购买
  // 无目标发动和移动是同一随从的两条无目标选项，顺序不固定；只能看投放位置
  if ((kind === 'move' || kind === 'activate') && noTargetActivationTwins(send.option, state)) {
    kind = send.position > 0 ? 'move' : 'activate';
  }
  const entityId = (kind === 'buy' || kind === 'sell') && send.target ? send.target : send.option.entityId;
  const ent = entityId != null ? state.entities.get(entityId) : null;
  const subOption = send.subOption >= 0 ? send.subOption : null;
  const selectedSubOption = subOption == null ? null : send.option.subOptions.find(x => x.index === subOption);
  return {
    kind, entityId, cardId: ent ? ent.cardId : send.option.cardId, target: send.target || null,
    position: send.position, subOption,
    subOptionEntityId: selectedSubOption ? selectedSubOption.entityId : null,
    subOptionCardId: selectedSubOption ? selectedSubOption.cardId || state.entities.get(selectedSubOption.entityId)?.cardId || null : null,
  };
}

// The source option is a group, not one already selected branch. Rebinding a
// planned subOptionIndex must check membership and that branch's own targets.
function matchesLegalAction(action, current) {
  // A capacity-hidden Choose One branch is planning evidence only. A fresh
  // server option must supply its real index before this card can be sent.
  if(action?.deferredSubOptionCardId)return false;
  if (!action || !current || action.kind !== current.kind || action.entityId !== current.entityId
    || action.cardId && current.cardId && action.cardId !== current.cardId
    || action.optionIndex != null && action.optionIndex !== current.optionIndex
    || action.kind === 'buy' && action.buyerId != null && current.buyerId != null && action.buyerId !== current.buyerId
    || action.kind === 'sell' && action.targetIndex != null && action.targetIndex !== current.targetIndex) return false;
  if (current.magneticOnly) return require('./brain/magnetic-merge').matchesCapacityAction(action, current);
  if (action.magneticOnly || action.magneticExpected?.capacityOption) return false;
  const choices = current.subOptions || [];
  const pos = choices.findIndex(b => b.index === action.subOptionIndex);
  const branch = action.subOptionIndex == null ? null : choices[pos];
  if (action.subOptionIndex != null && (!branch
    || action.subOptionCardId && action.subOptionCardId !== branch.cardId
    || action.subOptionPosition != null && action.subOptionPosition !== pos
    || action.subOptionCount != null && action.subOptionCount !== choices.length)) return false;
  let targets = current.targets || [];
  if (branch) {
    const known = Array.isArray(branch.targets) && Array.isArray(current.rootTargets);
    if (!known) return action.target == null && !targets.length;
    targets = [...current.rootTargets, ...branch.targets];
  } else if (choices.length && action.target != null) {
    // A targeted choice is not executable until its branch is explicit.
    return false;
  }
  return action.target != null ? targets.includes(action.target) || current.target === action.target
    : !['play','heroPower','activate'].includes(action.kind) || !targets.length;
}

function samePlannedAction(a, b) {
  return !!a && !!b && a.kind === b.kind && a.entityId === b.entityId
    && (a.kind !== 'buy' || a.buyerId == null || b.buyerId == null || a.buyerId === b.buyerId)
    && (a.kind !== 'move' || a.position === b.position)
    && (a.target ?? null) === (b.target ?? null)
    && (a.additionalTarget ?? null) === (b.additionalTarget ?? null)
    && (a.subOptionIndex ?? null) === (b.subOptionIndex ?? null)
    && (!a.subOptionCardId || !b.subOptionCardId || a.subOptionCardId === b.subOptionCardId)
    && (!(a.magneticExpected || b.magneticExpected)
      || a.position === b.position && a.magneticExpected?.host?.id === b.magneticExpected?.host?.id);
}
function receiptTargetOf(action) {
  return action?.kind === 'buy' || action?.kind === 'sell' ? action.entityId : action?.target ?? null;
}

// One shop drag or a no-target Activate can resolve through equivalent server buttons.
// Preserve the options visible before input; the receipt still stores the actual index.
function captureReceiptOptionIdentity(action, state) {
  const options = state.parser?.options;
  const option = options?.list?.find(o => o.index === action.optionIndex);
  if (action.kind === 'buy' && option && options.seq === action.basedOnRevision && action.equivalentBuyers?.length > 1) {
    const chosen = action.equivalentBuyers.find(row => row.optionIndex === option.index && row.buyerId === option.entityId);
    if (!Number.isFinite(chosen?.goldCost)) return null;
    const indices = action.equivalentBuyers.flatMap(row => {
      const live = options.list.find(o => o.index === row.optionIndex && o.entityId === row.buyerId);
      return row.goldCost === chosen.goldCost && live && live.cardId === option.cardId && live.error === OK
        && live.targets.some(t => t.error === OK && t.entityId === action.entityId) ? [live.index] : [];
    });
    if (indices.length > 1 && indices.includes(option.index)) return {
      kind: 'same-price-shop-drag', revision: options.seq, entityId: action.entityId,
      cardId: action.cardId, goldCost: chosen.goldCost, indices,
    };
  }
  if (action.kind !== 'activate' || action.target != null || !option
    || option.entityId !== action.entityId || !noTargetActivationTwins(option, state, options)) return null;
  return { kind: 'no-target-activation-twins', revision: options.seq,
    entityId: action.entityId, cardId: state.entities.get(action.entityId)?.cardId,
    indices: options.list.filter(o => o.entityId === action.entityId && o.type === 'POWER'
      && o.error === OK && !(o.targets || []).some(t => t.error === OK)).map(o => o.index).sort((a,b)=>a-b) };
}

function matchesReceiptOption(action, actualIndex, identity, revision) {
  if (actualIndex === action.optionIndex) return true;
  const indices = identity?.indices;
  if (action.kind === 'buy' && identity?.kind === 'same-price-shop-drag') {
    return identity.revision === revision && action.entityId === identity.entityId && action.cardId === identity.cardId
      && Number.isFinite(identity.goldCost) && Array.isArray(indices) && indices.includes(action.optionIndex) && indices.includes(actualIndex);
  }
  return action.kind === 'activate' && action.target == null
    && activationProfile(action.cardId)?.targetZone === null
    && identity?.kind === 'no-target-activation-twins' && identity.revision === revision
    && identity.entityId === action.entityId && identity.cardId === action.cardId
    && Array.isArray(indices) && indices.length === 2 && indices[0] < indices[1]
    && indices.every(i => Number.isInteger(i) && i >= 0)
    && action.optionIndex === indices[0] && indices.includes(actualIndex);
}

function isExcludedVariant(action,group){
  return !!group?.excludedVariants?.some(row=>
    (row.subOptionIndex??null)===(action.subOptionIndex??null)
    &&(row.target==null||row.target===action.target)
    &&(row.additionalTarget==null||row.additionalTarget===action.additionalTarget)
    &&(row.ignorePosition||row.position===(action.position??null)));
}

module.exports = { legalActions, classifyOption, recruitControlKind, describeSend, matchesLegalAction, samePlannedAction,isExcludedVariant,
  receiptTargetOf, captureReceiptOptionIdentity, matchesReceiptOption };
