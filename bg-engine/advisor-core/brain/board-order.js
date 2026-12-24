'use strict';
const _reqDataCardSemantics = () => require('../data/card-semantics.json');
const _reqDataCurrentStaticRaces = () => require('../data/current-static-races');
const {keyword:observedKeyword}=require('../data/observed-values');
const routeTactics=require('./route-tactics');
const entityKey=e=>e?.entityId??e?.id;
function moveBoard(board,from,to){const next=board.slice();const [entity]=next.splice(from,1);next.splice(to,0,entity);return next;}
function withBoardPositions(board){
 return board.map((e,i)=>e.tags?.ZONE_POSITION===i+1?e:{...e,tags:{...e.tags,ZONE_POSITION:i+1}});
}
// Economic setup uses the same zero-gold move primitive as combat ordering.
// The caller supplies its modeled follow-up; movement itself earns no bonus.
function moveCandidate({action,position=0,reason,durationMs,validate=null}){
 return {action:{...action,position,reason},cost:0,utility:0,durationMs,terminal:false,
  validate:node=>{const from=node.board.findIndex(e=>entityKey(e)===action.entityId);
   return from>=0&&from!==position&&position>=0&&position<node.board.length&&(!validate||validate(node));},
  apply:draft=>{const from=draft.board.findIndex(e=>entityKey(e)===action.entityId);if(from<0)return false;
   draft.board=withBoardPositions(moveBoard(draft.board,from,position));return true;}};
}
function leftmostEndTurnSource(ctx,cards){
 const fleshling=require('./current-fleshling-source');
 return ctx.board.find(e=>fleshling.applicable(e,cards)
  &&fleshling.inspect(e,{cards,board:ctx.board,playerId:ctx.playerId}));
}
function leftmostEndTurnMoves({ctx,legal,cards,durationMs}){
 if(!leftmostEndTurnSource(ctx,cards))return [];
 const ids=ctx.board.map(entityKey),hasEndTurn=require('./end-turn-cycle').supportsEndTurnSource,
  sources=new Set(ctx.board.filter(hasEndTurn).map(entityKey)),
  adjacent=ctx.board.some(e=>sources.has(entityKey(e))&&/相邻/.test(cards.getCard(e.cardId,false)?.text||''));
 return legal.filter(a=>a.kind==='move').flatMap(action=>{
  const from=ids.indexOf(action.entityId);
  if(from<0)return [];
  return ids.flatMap((_,position)=>{
   if(position===from)return [];
   const between=position<from?ids.slice(position,from):ids.slice(from+1,position+1);
   if(!adjacent&&position!==0&&from!==0&&(!sources.has(action.entityId)||!between.some(id=>sources.has(id))))return [];
   return [{...moveCandidate({action,position,durationMs,reason:'调整站位，比较回合末受益目标和结算顺序',
    validate:node=>!!leftmostEndTurnSource(node,cards)}),endTurnOrdering:true}];
  });
 });
}
function crossesPinned(from,to,pinned){return [...pinned].some(i=>i>=Math.min(from,to)&&i<=Math.max(from,to));}
function evaluateOrderSteps({board,target,scorer,deadline=Date.now()+1500,now=Date.now,pinned=[]}){
 const steps=[],frozen=new Set(pinned);let current=board.slice(),value=scorer.score(current,deadline);
 if(!Number.isFinite(value)||new Set(board.map(entityKey)).size!==board.length||board.some(e=>entityKey(e)==null))return {steps,reason:'unknown-board-identity'};
 for(let to=0;to<target.length&&now()<deadline;to++){
  const from=current.findIndex(e=>entityKey(e)===entityKey(target[to]));
  if(from<0)return {steps,reason:'target-identity-mismatch'};
  if(from===to)continue;if(crossesPinned(from,to,frozen))break;
  const next=moveBoard(current,from,to),nextValue=scorer.score(next,deadline);
  if(!Number.isFinite(nextValue)||nextValue<value)break;
  steps.push({from,to,board:next,value:nextValue,gain:nextValue-value});current=next;value=nextValue;
 }
 return {steps,board:current,value};
}

// Board order decides who swings first and where a deathrattle summon lands,
// so the same warband can win or lose a fight purely by arrangement. Scoring a
// full permutation set is too slow inside a recruit turn (7! = 5040 battles),
// so this evaluates the current order plus adjacent swaps and returns at most
// one swap: a single drag is safe to execute and verify, a shuffle is not.
function candidateBoardsForOrder({ board, pinned = [], cards = null, auras = [], ctx = null, route = null } = {}) {
  if (!Array.isArray(board) || board.length < 2) return [];
  const routeObs = { ctx, cardFor: cards?.getCard ? cid => cards.getCard(cid, false) : null, route };
  const tactic = resolveTacticFromContext(routeObs);
  const frozen = new Set(Array.isArray(pinned) ? pinned : []);
  const seen = new Set([board.map(entityKey).join(',')]);
  const out = [board];
  const pushSwap = (i, j) => {
    if (crossesPinned(i, j, frozen) || i === j || i < 0 || j < 0 || i >= board.length || j >= board.length) return;
    const next = moveBoard(board, i, j);
    const k = next.map(entityKey).join(',');
    if (!seen.has(k)) {
      seen.add(k);
      out.push(next);
    }
  };
  for (let i = 0; i < board.length - 1; i += 1) pushSwap(i, i + 1);
  if (board.length >= 3) {
    pushSwap(0, board.length - 1);
    pushSwap(0, 1);
  }
  if (cards !== undefined || (Array.isArray(auras) && auras.length) || tactic) {
    const target = ruleOrder({ board, cards, auras, ctx, route });
    if (target) {
      for (let k = 0; k < board.length; k += 1) {
        if (entityKey(target[k]) === entityKey(board[k])) continue;
        const from = board.findIndex(e => entityKey(e) === entityKey(target[k]));
        if (from >= 0 && !crossesPinned(from, k, frozen)) {
          pushSwap(from, k);
          break;
        }
      }
    }
  }
  return out;
}

function optimizeBoardOrder({ scorer, board, budgetMs = 1500, minGain = 0.03,
  now = Date.now, deadline = now() + budgetMs, maxEvaluations = 12, pinned = [], cards = null, auras = [], ctx = null, cardFor = null, route = null } = {}) {
  if (!scorer || !Array.isArray(board) || board.length < 2 || now() >= deadline) return null;
  const base = scorer.score(board, deadline);
  if (!Number.isFinite(base)) return null;
  const routeObs = { ctx, cardFor: cardFor ?? (cards?.getCard ? cid => cards.getCard(cid, false) : null), route };
  const tactic = resolveTacticFromContext(routeObs);
  const crossScore = b => tactic ? routeCrossTurnScore(b, cards, tactic, routeObs) : 0;
  const baseCross = crossScore(board);

  // 被位置规则钉住的位置（最左翻倍 / 最右圣盾嘲讽）不允许模拟器再拖走。
  // 模拟器不建模这类效果，放哪打分都一样 → 每回合都会把刚摆好的随从换回去。
  const frozen = new Set(Array.isArray(pinned) ? pinned : []);
  let best = { value: base, swap: null, board, cross: baseCross };
  let evaluated = 1;
  const evalSwap = (i, j, isRule = false) => {
    if (crossesPinned(i, j, frozen)) return;
    if (evaluated >= maxEvaluations || now() >= deadline) return;
    if (i === j || i < 0 || j < 0 || i >= board.length || j >= board.length) return;
    const next = moveBoard(board, i, j);
    const value = scorer.score(next, deadline);
    evaluated++;
    if (!Number.isFinite(value)) return;
    const nextCross = crossScore(next);
    if (value > best.value || (tactic && nextCross >= best.cross + 2.0 && value >= best.value - 0.03)) {
      best = { value, swap: [i, j], board: next, cross: nextCross, rule: isRule };
    }
  };
  const trySwap = (i, j) => evalSwap(i, j, false);

  // Adjacent swaps cover the common cases (taunt forward, big body first).
  for (let i = 0; i < board.length - 1; i++) trySwap(i, i + 1);
  // A single far swap handles "move the taunt from the tail to the front".
  if (board.length >= 3) {
    trySwap(0, board.length - 1);
    trySwap(0, 1);
  }

  // Step 45：把"规则算出的目标排列"整体送进模拟器比较。
  // 一次拖拽只能换两个位置，所以这里只返回**逼近目标排列的第一步**，
  // 由后续 tick 逐步收敛（每回合站位最多查 2 次，一个 7 人盘面约需 3-4 次收敛）。
  if (cards !== undefined || (Array.isArray(auras) && auras.length) || tactic) {
    const target = ruleOrder({ board, cards, auras, ctx, route });
    if (target) {
      if (evaluated < maxEvaluations && now() < deadline) {
        for (let k = 0; k < board.length; k++) {
          if (entityKey(target[k]) === entityKey(board[k])) continue;
          const from = board.findIndex(e => entityKey(e) === entityKey(target[k]));
          if (from >= 0 && !crossesPinned(from, k, frozen)) {
            evalSwap(from, k, true);
            break;
          }
        }
      }
    }
  }

  const gain = best.value - base;
  const crossImprove = best.cross - baseCross;
  const crossAllowed = !!tactic && crossImprove >= 2.0 && gain >= -0.025;
  if (!best.swap || (!(gain >= minGain) && !crossAllowed)) {
    return { swap: null, gain, base, value: best.value, evaluated };
  }
  return { swap: best.swap, gain, base, value: best.value, evaluated, rule: !!best.rule };
}



// ── 无对手信息时的静态站位 ───────────────────────────────────────────
// **前提：站位从左到右是「我方起手（攻击）顺序」，不是「受击顺序」。**
// 嘲讽的规则是"敌人必须优先攻击嘲讽随从"，跟它站第几位无关 ——
// 所以嘲讽**不需要也不应该**抢最左边：放最左只是让它先出手、先送死，
// 对方接下来就能直接打穿后排。正确位置是最右边（最后出手、最后死，吸火最久）。
// 真正该靠左的是"越早出手越值钱"的牌：进击（攻击时触发）、高攻（先手换血）、圣盾（先出手用盾换血）。
// 该靠右的是"死后才有用"或"晚死更值钱"的牌：亡语（召唤物接在尸体后面）、嘲讽。
const TAUNT = e => e?.tags?.TAUNT === 1 || e?.tags?.TAUNT === true;
const SHIELD = e => observedKeyword(e,'divineShield','DIVINE_SHIELD');
const REBORN = e => e?.tags?.REBORN === 1 || e?.tags?.REBORN === true;
const atkOf = e => Number(e?.tags?.ATK ?? e?.attack) || 0;

function preparedAttackOrder(board,{ctx,cardFor}){
  const threat=ctx?.opponentThreat;
  if(!threat?.isNext||!(threat.ageRounds<=2)||!(threat.maxHealth>0)||!cardFor)return [];
  const observed=new Map(ctx.board.map(e=>[entityKey(e),e])),own=board.map(e=>observed.get(entityKey(e)));
  if(own.some(e=>!e))return [];
  return require('./combat-growth').attackPreparations(own,ctx,cardFor);
}

function resolveTacticFromContext(observations = {}) {
  if (!observations || typeof observations !== 'object') return null;
  const candidate = observations.route || observations.routeCommitment
    || observations.ctx?.route || observations.ctx?.routeCommitment || null;
  return candidate ? routeTactics.resolveRouteTactics(candidate) : null;
}

const hpOf = e => Number(e?.tags?.HEALTH ?? e?.maxHealth ?? e?.health) || 0;
const statsOf = e => Math.max(0, atkOf(e)) + Math.max(0, hpOf(e));

function matchesDeathFirstRule(entity, rule, observations = {}) {
  if (!entity || !rule) return false;
  if (Array.isArray(rule.cardIds) && rule.cardIds.length && !routeTactics.matchesCardId(entity, rule.cardIds)) {
    return false;
  }
  if (rule.race) {
    if (rule.race === 'ALL') {
      const normalize = _reqDataCurrentStaticRaces().normalize;
      const t = entity?.tags || {};
      const observed = [t.CARDRACE, t.CARDRACE2, t.race].filter(Boolean).map(normalize);
      const races = observed.length ? observed : racesFromSemantics(entity).map(normalize);
      if (!races.includes('ALL')) return false;
    } else if (!matchesRace(entity, rule.race, observations)) {
      return false;
    }
  }
  if (rule.keyword === 'REBORN' && !REBORN(entity)) return false;
  if (rule.keyword === 'DIVINE_SHIELD' && !SHIELD(entity)) return false;
  if (rule.keyword === 'TAUNT' && !TAUNT(entity)) return false;
  return true;
}

function findHighestRightmostTargetIndex(board, rules, observations = {}) {
  if (!Array.isArray(rules) || !rules.length) return -1;
  let bestIdx = -1;
  let bestStats = -Infinity;
  for (const r of rules) {
    if (r?.highestStat && r.race) {
      for (let i = 0; i < board.length; i++) {
        const e = board[i];
        if (!e || routeTactics.matchesCardId(e, r.exclude)) continue;
        if (matchesRace(e, r.race, observations) !== true) continue;
        const st = statsOf(e);
        if (st > bestStats) { bestStats = st; bestIdx = i; }
      }
    } else if (Array.isArray(r?.cardIds) && r.cardIds.length) {
      for (let i = 0; i < board.length; i++) {
        if (routeTactics.matchesCardId(board[i], r.cardIds)) return i;
      }
    }
  }
  return bestIdx;
}

function pairAdjacentScore(board, pair, maxStats, observations = {}) {
  if (!pair?.anchor) return 0;
  let score = 0;
  for (let i = 0; i < board.length; i++) {
    if (!routeTactics.matchesCardId(board[i], [pair.anchor])) continue;
    for (const j of [i - 1, i + 1]) {
      const neighbor = board[j];
      if (!neighbor) continue;
      let matched = false;
      if (Array.isArray(pair.partners) && pair.partners.length && routeTactics.matchesCardId(neighbor, pair.partners)) {
        score += 4.2;
        matched = true;
      } else if (pair.partnerRace) {
        const ok = pair.partnerRace === 'ANY' ? true : matchesRace(neighbor, pair.partnerRace, observations) === true;
        if (ok) {
          score += 2.5;
          matched = true;
        }
      }
      if (matched && pair.preferHighStats && maxStats > 0) {
        score += 2.2 * (statsOf(neighbor) / maxStats);
      }
    }
  }
  return score;
}

function routeCrossTurnScore(board, cards, tactic, observations = {}) {
  if (!tactic?.positioningConstraints || !Array.isArray(board) || board.length < 2) return 0;
  const pc = tactic.positioningConstraints;
  const maxStats = board.reduce((m, e) => Math.max(m, statsOf(e)), 1);
  let score = 0;
  for (const pair of pc.adjacentPairs || []) {
    if (pair.crossTurn) score += pairAdjacentScore(board, pair, maxStats, observations);
  }
  if (pc.crossTurnRightmost && Array.isArray(pc.rightmost) && pc.rightmost.length) {
    const targetIdx = findHighestRightmostTargetIndex(board, pc.rightmost, observations);
    if (targetIdx === board.length - 1) score += 5.0;
  }
  return score;
}

function routeOrderScore(board, cards, tactic, observations = {}) {
  if (!tactic?.positioningConstraints || !Array.isArray(board) || board.length < 2) return 0;
  const pc = tactic.positioningConstraints;
  const n = board.length;
  const maxStats = board.reduce((m, e) => Math.max(m, statsOf(e)), 1);
  let score = 0;

  let firstOtherDrIdx = -1;
  if (Array.isArray(pc.leftmostDeathrattle) && pc.leftmostDeathrattle.length) {
    for (let i = 0; i < n; i++) {
      if (isDeathrattle(board[i]) && !routeTactics.matchesCardId(board[i], pc.leftmostDeathrattle)) {
        firstOtherDrIdx = i;
        break;
      }
    }
  }
  const rightmostIdx = findHighestRightmostTargetIndex(board, pc.rightmost, observations);

  for (let i = 0; i < n; i++) {
    const e = board[i];
    const front = 1 - i / Math.max(1, n - 1);
    if (routeTactics.matchesCardId(e, pc.leftmost)) {
      score += i === 0 ? 6.0 : 3.0 * front;
    }
    if (routeTactics.matchesCardId(e, pc.front)) {
      score += 2.8 * front;
    }
    if (Array.isArray(pc.deathFirst) && pc.deathFirst.some(r => matchesDeathFirstRule(e, r, observations))) {
      score += 4.0 * front + (i <= 1 ? 1.5 : 0);
    }
    if (routeTactics.matchesCardId(e, pc.leftmostDeathrattle)) {
      if (firstOtherDrIdx < 0 || i < firstOtherDrIdx) score += 5.0;
      else score -= 4.5;
    }
    if (rightmostIdx >= 0 && i === rightmostIdx) {
      score += i === n - 1 ? 5.0 : 2.0 * (1 - front);
    }
    if (routeTactics.matchesCardId(e, pc.back) || routeTactics.matchesCardId(e, pc.backlineEngines)) {
      score += 3.5 * (1 - front) + (i === 0 ? -2.0 : 0);
    }
  }
  for (const pair of pc.adjacentPairs || []) {
    score += pairAdjacentScore(board, pair, maxStats, observations);
  }
  return score;
}

function staticOrderScore(board, cards = null, state = null, observations = {}) {
  if (!Array.isArray(board) || board.length < 2) return 0;
  const n = board.length;
  const maxAtk = board.reduce((m, e) => Math.max(m, atkOf(e)), 1);
  const adjacent=adjacencyScore(board,cards,observations);
  if(!Number.isFinite(adjacent))return null;
  const prepared=preparedAttackOrder(board,observations);
  let score = adjacent * 3;
  score+=0.8*prepared.reduce((n,p)=>n+p.usefulAfter-p.usefulBefore,0)/maxAtk;
  const tactic = resolveTacticFromContext(observations);
  if (tactic) score += routeOrderScore(board, cards, tactic, observations);
  const shieldedCount = board.filter(SHIELD).length;
  const recoveryTargets = mechRecoveryTargets(board, observations, cards);
  let earlierMechs = 0;
  for (let i = 0; i < n; i++) {
    const e = board[i];
    if(i>0&&typeof cards?.getCard==='function'){
      const raw=state?.entities?.get(entityKey(e));
      const unit=raw?{...raw,enchantments:state.enchantmentsOn?.(raw.id)}:e;
      const owner=state?.humanPlayer?.()?.playerId??unit.tags?.CONTROLLER;
      if(unit.enchantments?.some(x=>x.cardId==='BG36_MidGameEffect_000t9e2')
        &&require('./spell-siphon').currentCombatLeftAttack(unit,owner,id=>cards.getCard(id,false)))
        score+=2*Math.max(0,atkOf(board[i-1]))/maxAtk;
    }
    const front = 1 - i / Math.max(1, n - 1);      // 1 = 最前，0 = 最后
    // Step 49：以下权重是**相对权重**，量级来自地基实测的方向判断，
    // 不是校准值。绝对数值待 Step 56 用实盘样本校准 —— 在此之前不许再凭手感调。
    // 方向依据（tools/order-ground-truth.js，2000 次模拟）：
    //   大怪在左 胜 51.3% / 在右 胜 0%（全灭）→ 先手优势极大，所以"越早出手越值钱"的项为正。
    // 嘲讽后置：它本来就强制被攻击，站位只决定"什么时候出手/什么时候死"；
    //   最右 = 最后出手、最后死 = 吸火回合数最多。
    if (TAUNT(e)) score += 1.4 * (1 - front);
    // 圣盾前压：先出手，用盾白换一次伤害。
    if (SHIELD(e)) score += 1.2 * front;
    // 复生后置：死了还要回来，晚死接得更顺。
    if (REBORN(e)) score += 0.4 * (1 - front);
    // 亡语前置：早死早触发（召唤物早一回合入场、属性早一轮给到活人）。
    // 用语义库 triggers 判定，不再靠卡面文本 —— 文本在快照实体上取不到。
    // 例外：群体补盾亡语在多圣盾阵中应作破盾后的中继，不抢最左。
    const shieldedOthers = shieldedCount - (SHIELD(e) ? 1 : 0);
    const teamShieldDr = !TAUNT(e) && isDeathrattle(e) && /亡语.*友方.*圣盾/.test(positionText(e?.cardId, cards));
    if (teamShieldDr && shieldedOthers >= 2) {
      const idealIdx = Math.min(n - 1, Math.min(3, shieldedOthers));
      score += 1.8 * (1 - Math.abs(i - idealIdx) / Math.max(1, n - 1));
    } else if (MECH_DEATHRATTLE_RECOVERY.has(e.cardId)) {
      // The Deathrattle needs earlier Mech deaths before it has a target.
      if (recoveryTargets.size) score += 1.2 * earlierMechs / recoveryTargets.size;
    } else if (isDeathrattle(e)) score += 1.2 * front;
    if (recoveryTargets.has(e)) earlierMechs++;
    // 进击（Rally）在**攻击时**结算：站得越靠左越早攻击，越早吃到加成。
    // 狼宝宝这类"进击：使一个友方随从获得+2/+2"如果放在最右，
    // 等它攻击时全队已经打完，加成等于白给。
    if (isRally(e)) score += 1.6 * front;
    // 高攻前压：左→右是起手顺序，攻击力越高越该先出手（先打掉对方的关键随从）。
    // 原权重 0.3 太低，被"嘲讽前压"压得死死的，等于没有。
    score += 0.8 * (atkOf(e) / maxAtk) * front;
  }
  return score;
}

function optimizeStaticOrder({ board, cards = null, state = null, ctx = null, cardFor = null, route = null, pinned = [], minGain = 0.35 } = {}) {
  if (!Array.isArray(board) || board.length < 2) return null;
  const observations={ctx,cardFor:cardFor??(cards?.getCard?cid=>cards.getCard(cid,false):null),route},base = staticOrderScore(board, cards, state,observations);
  if(!Number.isFinite(base))return null;
  const frozen = new Set(Array.isArray(pinned) ? pinned : []);
  let best = { value: base, swap: null };
  const trySwap = (i, j) => {
    if (i === j || i < 0 || j < 0 || i >= board.length || j >= board.length || crossesPinned(i,j,frozen)) return;
    const next = moveBoard(board,i,j);
    const v = staticOrderScore(next, cards, state,observations);
    if (Number.isFinite(v)&&v > best.value) best = { value: v, swap: [i, j] };
  };
  for (let i = 0; i < board.length - 1; i++) trySwap(i, i + 1);
  trySwap(0, board.length - 1);
  const gain = best.value - base;
  if (!best.swap || gain < minGain) return { swap: null, gain, base };
  return { swap: best.swap, gain, base, value: best.value };
}

function improvingStaticMoves(board, moves, cards, state, ctx) {
  const base = staticOrderScore(board, cards, state, {ctx});
  const scored = [];
  for (const move of moves) {
    const from = board.findIndex(unit => unit.id === move.entityId), to = move.position;
    if (from < 0 || to < 0 || to >= board.length || from === to) continue;
    const gain = staticOrderScore(moveBoard(board, from, to), cards, state, {ctx}) - base;
    if (gain > 0.15) scored.push({move,gain});
  }
  return scored.sort((a,b)=>b.gain-a.gain).slice(0,2).map(row=>row.move);
}

module.exports = { optimizeBoardOrder, candidateBoardsForOrder, optimizeAdjacency, optimizeStaticOrder, staticOrderScore, improvingStaticMoves, routeOrderScore, routeCrossTurnScore, resolveTacticFromContext,
  positionRules, applyPositionPlan, ruleOrder,moveBoard,withBoardPositions,evaluateOrderSteps,moveCandidate,leftmostEndTurnSource,leftmostEndTurnMoves,
  bestAdjacentInsertion };

// ── 位置放大规则（最左/最右）─────────────────────────────────────
// 「战斗开始时：使你最左边的随从的攻击力翻倍」有两个来源：
//   · 场上的诺兹多姆的子嗣（BG34_889）
//   · 拥抱元素（BG22_HERO_001p）选中的火焰祈咒（BG22_HERO_001p_t2），
//     它留在 SETASIDE，靠 bg-state 的 auras 通道传进来
// 战斗模拟器完全不建模这类效果，所以模拟打分认为"摆哪都一样"，
// 站位永远按嘲讽前压排 —— 实测翻倍打在一个 1/1 上，攻击力最高的随从
// 反而在第四位。这类效果只有一个正确答案：把攻击力最高的放到被放大的位置。
const POS_LEFT = /最左边的随从|最左侧的随从|最左边和最右边的随从/;
const POS_RIGHT = /最右边的随从|最右侧的随从/;
// 负面位置规则（弃牌、消灭）不能鼓励把好随从放过去。
const NEGATIVE_POS = /消灭最左|消灭最右|摧毁最左|摧毁最右|击杀最左|击杀最右|弃掉你最左|弃掉你最右/;
const DOUBLE_ATK = /攻击力翻倍|攻击力变为三倍|攻击力变为\{0\}/;

const positionTextCache = new Map();
const cardTextCaches=new WeakMap();
function positionText(cardId, cards) {
  if (!cardId) return '';
  const key = String(cardId);
  let cache=positionTextCache;
  if(cards&&typeof cards==='object'){if(!cardTextCaches.has(cards))cardTextCaches.set(cards,new Map());cache=cardTextCaches.get(cards);}
  if (cache.has(key)) return cache.get(key);
  let text = '';
  try {
    const c = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    text = String((c && c.text) || '');
  } catch (_) { text = ''; }
  if (!text && !cards) {
    try {
      const sem = _reqDataCardSemantics().cards || {};
      const s = sem[cardId] || sem[String(cardId).replace(/_G$/, '')];
      text = String((s && s.textPlain) || '');
    } catch (_) { text = ''; }
  }
  text = text.replace(/<[^>]*>/g, '');
  cache.set(key, text);
  return text;
}

// 进击（Rally）：攻击时触发。语义库 triggers 里有 'rally' 就是。
// 裁判依据是卡面「进击：」，不是关键词表（关键词里没有 RALLY）。
function isRally(entity) {
  const id = entity && entity.cardId;
  if (!id) return false;
  if (SEM_CACHE === null) {
    try { SEM_CACHE = _reqDataCardSemantics().cards || {}; }
    catch (_) { SEM_CACHE = {}; }
  }
  const sem = SEM_CACHE[id] || SEM_CACHE[String(id).replace(/_G$/, '')];
  if (!sem) return false;
  if ((sem.triggers || []).includes('rally')) return true;
  // Step 52：referencedTags / mechanics 的第一个真实消费点。
  // 官方 dump 里的 BACON_RALLY 是结构化事实，比文本正则更可靠 ——
  // 有些进击牌的中文卡面写法不被 triggers 正则覆盖，只靠 triggers 会漏。
  const tags = sem.referencedTags || [];
  const mech = sem.mechanics || [];
  return mech.includes('BACON_RALLY') || entity.tags?.BACON_RALLY===1;
}

// 收益型亡语：死得越早，触发越早。
// 亡语随从靠左 → 先出手 → 更容易被反击打死 → 亡语早一回合生效：
//   · 召唤类：召唤物落在原位，靠左能立刻参与攻击
//   · 加属性类：早一轮把属性给到还活着的随从
//   · 伤害/消灭类：早一轮清场
// 旧规则把亡语一律往后放（假设"召唤物接在尸体后面"），是错的。
function isDeathrattle(entity) {
  const id = entity && entity.cardId;
  if (!id) return false;
  if (SEM_CACHE === null) {
    try { SEM_CACHE = _reqDataCardSemantics().cards || {}; }
    catch (_) { SEM_CACHE = {}; }
  }
  const sem = SEM_CACHE[id] || SEM_CACHE[String(id).replace(/_G$/, '')];
  return !!(sem && (sem.triggers || []).includes('deathrattle'));
}

const MECH_DEATHRATTLE_RECOVERY = new Set(['BGS_012', 'TB_BaconUps_087']);
function mechRecoveryTargets(board, observations, cards) {
  if (!board.some(e => MECH_DEATHRATTLE_RECOVERY.has(e.cardId))) return new Set();
  const cardFor = observations.cardFor ?? (cards?.getCard ? id => cards.getCard(id, false) : null);
  const context = { ...observations, cardFor };
  return new Set(board.filter(e => matchesRace(e, 'MECH', context) === true));
}

// Step 45：按规则算出**目标排列**（整体重排候选）。
//
// 旧实现只会"挪一步"（相邻 6 + 首尾 2，上限 12 次评估），7 个随从共 5040 种排列，
// 覆盖率 0.16%。结果就是：规则A 想让 X 去第 1 位、规则B 想让 Y 去第 2 位，
// 一次只能挪一个，挪完又被下一条破坏，永远收敛不了。
// 这里直接算出目标顺序，交给模拟器整体比较（见 optimizeBoardOrder）。
//
// 权重来源（有物理含义，不是拍的）：
//   进击   +4    每次攻击都触发，越早出手触发次数越多（地基实测：大怪在左胜 51.3% vs 在右 0%）
//   亡语   +2.5  早死早触发（召唤物落在原位，靠左能立刻参战）
//   高攻   0~2   先手换血，按场面最高攻归一化
//   圣盾   +0.8  先出手用盾白换一次伤害
//   嘲讽   -3    后置：嘲讽本来就强制被攻击，放最后 = 最后出手最后死，吸火最久
function ruleOrder({ board = [], cards = null, auras = [], heroPowers = [], ctx = null, route = null, cardFor = null } = {}) {
  if (!Array.isArray(board) || board.length < 2) return null;
  const n = board.length;
  const atk = board.map(atkOf);
  const maxAtk = Math.max(1, ...atk);
  const obs = { ctx, route, cardFor: cardFor ?? (cards?.getCard ? cid => cards.getCard(cid, false) : null) };
  const tactic = resolveTacticFromContext(obs);
  const pc = tactic?.positioningConstraints || null;
  const rightmostIdx = pc ? findHighestRightmostTargetIndex(board, pc.rightmost, obs) : -1;
  const recoveryTargets = mechRecoveryTargets(board, obs, cards);
  const scoreOf = i => {
    const e = board[i] || {};
    let s = 0;
    if (isRally(e)) s += 4;
    if (MECH_DEATHRATTLE_RECOVERY.has(e.cardId)) {
      if (recoveryTargets.size) s -= 2.5;
    } else if (isDeathrattle(e)) s += 2.5;
    s += (atk[i] / maxAtk) * 2;
    if (SHIELD(e)) s += 0.8;
    if (e.tags?.TAUNT === 1 || e.taunt === true) s -= 3;
    if (pc) {
      if (routeTactics.matchesCardId(e, pc.leftmost)) s += 60;
      if (routeTactics.matchesCardId(e, pc.leftmostDeathrattle)) s += 40;
      if (Array.isArray(pc.deathFirst) && pc.deathFirst.some(r => matchesDeathFirstRule(e, r, obs))) s += 30;
      if (routeTactics.matchesCardId(e, pc.front)) s += 12;
      if (routeTactics.matchesCardId(e, pc.back) || routeTactics.matchesCardId(e, pc.backlineEngines)) s -= 25;
      if (i === rightmostIdx) s -= 50;
    }
    return s;
  };
  const order = board.map((_, i) => i).sort((a, b) => scoreOf(b) - scoreOf(a) || atk[b] - atk[a]);
  const rules = positionRules({ board, cards, auras, heroPowers, ctx });
  const take = (pred) => {
    const i = order.findIndex(pred);
    return i < 0 ? null : order.splice(i, 1)[0];
  };
  // 位置规则优先级最高：先把"被放大"的那两位钉死
  const head = [], tail = [];
  if (rules.left) { const b = take(i => atk[i] === Math.max(...atk)); if (b != null) head.push(b); }
  if (rightmostIdx >= 0 && !head.includes(rightmostIdx)) {
    const r = take(i => i === rightmostIdx);
    if (r != null) tail.unshift(r);
  }
  if (rules.right && !tail.length) {
    const b = take(i => !head.includes(i) && atk[i] === Math.max(...order.map(x => atk[x])));
    if (b != null) tail.push(b);
  }
  let arranged = [...head, ...order, ...tail].map(i => board[i]);
  if (pc?.adjacentPairs?.length && arranged.length >= 3) {
    let bestScore = staticOrderScore(arranged, cards, null, obs);
    const startIdx = head.length;
    const endIdx = arranged.length - tail.length - 1;
    // 对流派邻接锚点与高价值载体执行有界局部搜索，确保核心随从夹在最高身材/指定伙伴之间
    for (let pass = 0; pass < 2; pass++) {
      let improved = false;
      for (let idx = startIdx; idx <= endIdx; idx++) {
        const unit = arranged[idx];
        const isAdjAnchorOrPartner = pc.adjacentPairs.some(p =>
          routeTactics.matchesCardId(unit, [p.anchor]) || routeTactics.matchesCardId(unit, p.partners));
        if (!isAdjAnchorOrPartner) continue;
        for (let dest = startIdx; dest <= endIdx; dest++) {
          if (dest === idx) continue;
          const next = moveBoard(arranged, idx, dest);
          const nextScore = staticOrderScore(next, cards, null, obs);
          if (Number.isFinite(nextScore) && nextScore > bestScore + 1e-6) {
            arranged = next;
            bestScore = nextScore;
            improved = true;
            break;
          }
        }
        if (improved) break;
      }
      if (!improved) break;
    }
  }
  return arranged;
}

// 返回 { left, right }。left 非空表示"最左这一位被放大"。
function positionRules({ board = [], cards = null, auras = [], heroPowers = [], ctx = null } = {}) {
  const rules = { left: null, right: null };
  const sources = [];
  for (const e of Array.isArray(board) ? board : []) sources.push(e && e.cardId);
  for (const a of Array.isArray(auras) ? auras : []) sources.push(a && a.cardId);
  const hpList = Array.isArray(heroPowers) && heroPowers.length ? heroPowers : (ctx?.heroPowers || []);
  if (hpList.length) {
    const cardFor = cards && typeof cards.getCard === 'function' ? id => cards.getCard(id, false) : null;
    sources.push(...require('./combat-start-effects').activePositionHeroPowerIds(hpList, cardFor, ctx?.playerId));
  }
  for (const id of sources) {
    const text = positionText(id, cards);
    if (!text || NEGATIVE_POS.test(text)) continue;
    const doubled = DOUBLE_ATK.test(text);
    if (!rules.left && POS_LEFT.test(text)) {
      rules.left = { source: id, doubled, why: doubled ? '最左随从攻击力翻倍' : '最左随从获得增益' };
    }
    if (!rules.right && POS_RIGHT.test(text)) {
      rules.right = { source: id, doubled, why: '最右随从获得增益' };
    }
  }
  return rules;
}

// 位置规则只做一件事：把攻击力最高的随从挪到被放大的位置。
// 每次最多返回一次拖动（拖两次容易失败），并返回 pinned 给模拟器作为约束。
function applyPositionPlan({ board = [], cards = null, auras = [], heroPowers = [], ctx = null, cardFor = null, route = null } = {}) {
  if (!Array.isArray(board) || board.length < 2) return null;
  const rules = positionRules({ board, cards, auras, heroPowers, ctx });
  const obs = { ctx, cardFor, route };
  const tactic = resolveTacticFromContext(obs);
  const pc = tactic?.positioningConstraints || null;
  const scoredLeft=preparedAttackOrder(board,{ctx,cardFor}).some(p=>p.sources.some(s=>
    s.cardId==='BG22_HERO_001p_t2'||s.cardId==='BG34_889'));
  // 进击/亡语前置也是位置规则，不能因为"没有最左/最右放大"就整段跳过。
  const hasRally = board.some(isRally);
  const hasRattle = board.some(isDeathrattle);
  const hasRoutePos = !!(pc && (
    board.some(e => routeTactics.matchesCardId(e, pc.leftmost))
    || findHighestRightmostTargetIndex(board, pc.rightmost, obs) >= 0
    || board.some(e => Array.isArray(pc.deathFirst) && pc.deathFirst.some(r => matchesDeathFirstRule(e, r, obs)))
  ));
  if (!rules.left && !rules.right && !hasRally && !hasRattle && !hasRoutePos) return null;
  const n = board.length;
  const atk = board.map(atkOf);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => atk[b] - atk[a]);
  const pinned = [];
  let swap = null;
  if (rules.left&&!(rules.left.doubled&&scoredLeft)) {
    pinned.push(0);
    if (order[0] !== 0) swap = [order[0], 0];
  }
  if (!rules.left && pc?.leftmost?.length) {
    const leftSlots = board.map((e, i) => (routeTactics.matchesCardId(e, pc.leftmost) ? i : -1)).filter(i => i >= 0);
    if (leftSlots.length) {
      pinned.push(0);
      if (!leftSlots.includes(0)) {
        const bestLeft = leftSlots.slice().sort((a, b) => atk[b] - atk[a])[0];
        if (bestLeft !== 0) swap = [bestLeft, 0];
      }
    }
  }
  if (pc?.rightmost?.length) {
    const rightIdx = findHighestRightmostTargetIndex(board, pc.rightmost, obs);
    if (rightIdx >= 0 && !pinned.includes(rightIdx)) {
      pinned.push(n - 1);
      if (!swap && rightIdx !== n - 1) swap = [rightIdx, n - 1];
    }
  }
  if (rules.right && !pinned.includes(n - 1)) {
    pinned.push(n - 1);
    if (!swap) {
      const taken = new Set(pinned);
      const bestRight = order.find(i => !taken.has(i));
      if (bestRight != null && bestRight !== n - 1) swap = [bestRight, n - 1];
    }
  }
  if (!swap && !pinned.includes(0) && pc?.deathFirst?.length) {
    const deathSlots = board.map((e, i) => (pc.deathFirst.some(r => matchesDeathFirstRule(e, r, obs)) ? i : -1)).filter(i => i >= 0);
    if (deathSlots.length) {
      pinned.push(0);
      if (!deathSlots.includes(0)) swap = [deathSlots[0], 0];
    }
  }
  // 亡语前置：只在没有进击牌抢位时生效（进击是"每次攻击都触发"，
  // 亡语是"死一次触发一次"，前者优先级更高）。
  if (!swap && !scoredLeft && !board.some(isRally) && !pinned.includes(0)) {
    const drSlots = board.map((e, i) => (isDeathrattle(e) ? i : -1)).filter(i => i >= 0);
    if (drSlots.length) {
      const target = rules.left ? (n > 2 ? 1 : 0) : 0;
      pinned.push(target);
      if (!drSlots.includes(target)) {
        const bestDr = drSlots.slice().sort((a, b) => atk[b] - atk[a])[0];
        if (bestDr !== target) swap = [bestDr, target];
      }
    }
  }
  // 进击（Rally）前置：攻击时触发，越早攻击越早吃到加成。
  // 已经有"最左翻倍"时让出第 1 位、占第 2 位（翻倍位优先级更高）。
  if (!swap&&!scoredLeft) {
    const rallySlots = board.map((e, i) => (isRally(e) ? i : -1)).filter(i => i >= 0);
    if (rallySlots.length) {
      const target = (rules.left || pinned.includes(0)) ? (n > 2 ? 1 : 0) : 0;
      if (!pinned.includes(target)) {
        // 进击位同样不能被模拟器拖走：模拟器不建模"攻击时触发"，
        // 摆哪打分都一样，下回合就会把刚挪到前排的进击牌换回去。
        pinned.push(target);
        // 目标位上已经是进击牌就不动；否则把攻击力最高的那张进击牌换过来。
        if (!rallySlots.includes(target)) {
          const bestRally = rallySlots.slice().sort((a, b) => atk[b] - atk[a])[0];
          if (bestRally !== target) swap = [bestRally, target];
        }
      }
    }
  }
  return { swap, pinned, rules };
}

// ── 相邻效果（静态）───────────────────────────────────────────────
// 战斗模拟器不建模"相邻的 X"这类效果，所以纯模拟打分会认为任何摆法都一样，
// 站位优化永远不动手。实测：执念诗心龙（相邻的龙保留战斗中获得的额外关键词和
// 属性值）旁边摆着非龙，整晚没被调整过。
// 这里给已知的相邻效果做一个纯静态收益：合格的邻居每多一个 +1。
const ADJACENCY_RULES = new Map([
  ['BG29_813', { race: 'DRAGON', why: '执念诗心龙：相邻的龙保留战斗中获得的关键词和属性' }],
  ['BG29_813_G', { race: 'DRAGON', why: '执念诗心龙(金)：相邻的龙保留战斗中获得的关键词和属性' }],
]);
function matchesRace(e, race, {ctx=null,cardFor=null}={}) {
  // 'ALL' 作为**规则**（不是卡的种族）时表示"任意随从都算"。
  // 「使相邻的随从获得+{0}/+{1}」这类卡不限定种族，以前规则解析不出 race
  // 就直接返回 null，于是它被当成"没有相邻需求"，站位永远不动。
  if (race === 'ALL') return true;
  if(ctx){
    const row=ctx.board?.find(r=>entityKey(r)===entityKey(e)&&r.cardId===e.cardId),
      effective=row&&typeof cardFor==='function'?require('../data/current-effective-races').read(row,ctx,cardFor):null;
    return effective?effective.races.some(r=>r===_reqDataCurrentStaticRaces().normalize(race)||r==='ALL'):null;
  }
  const normalize=_reqDataCurrentStaticRaces().normalize,t=e?.tags||{},
    observed=[t.CARDRACE,t.CARDRACE2,t.race].filter(r=>r!=null).map(normalize),
    races=observed.length?observed:racesFromSemantics(e).map(normalize),target=normalize(race);
  if (races.includes(target) || races.includes('ALL')) return true;
  if (target === 'DRAGON') return t.BACON_SUBSET_DRAGON === 1;
  return false;
}

// 回放快照和部分观察路径里没有 tags.CARDRACE，只有 cardId。
// 没有这一层，matchesRace 对它们恒为 false，站位优化等于没跑。
let SEM_CACHE = null;
function racesFromSemantics(e) {
  const id = e && e.cardId;
  if (!id) return [];
  if (SEM_CACHE === null) {
    try { SEM_CACHE = _reqDataCardSemantics().cards || {}; }
    catch (_) { SEM_CACHE = {}; }
  }
  const c = SEM_CACHE[id] || SEM_CACHE[String(id).replace(/_G$/, '')];
  const races = (c && c.races) || [];
  return races;
}
function t(e) { return e?.tags || {}; }

// 文本驱动的兜底规则：卡面里出现"相邻"并点名了某个种族，就按种族相邻计分。
// 这样新卡不用逐张登记（诗心龙只是第一张被发现的）。
const RACE_WORDS = [['龙', 'DRAGON'], ['野兽', 'BEAST'], ['鱼人', 'MURLOC'], ['机械', 'MECHANICAL'],
  ['野猪人', 'QUILBOAR'], ['恶魔', 'DEMON'], ['海盗', 'PIRATE'], ['元素', 'ELEMENTAL'],
  ['纳迦', 'NAGA'], ['亡灵', 'UNDEAD'], ['畸变体', 'ABERRATION']];
const textRuleCache = new Map();
function ruleFromText(cardId, cards) {
  if (!cardId || !cards || typeof cards.getCard !== 'function') return null;
  if (textRuleCache.has(cardId)) return textRuleCache.get(cardId);
  let rule = null;
  try {
    const c = cards.getCard(cardId, false);
    const text = String((c && c.text) || '').replace(/<[^>]*>/g, '');
    // 「消灭相邻的随从」是负面效果（缝合回收者），不该鼓励站中间。
    const negative = /消灭相邻|击杀相邻|摧毁相邻/.test(text);
    if (!negative && /相邻|两侧/.test(text)) {
      const hit = RACE_WORDS.find(([w]) => text.includes(w));
      rule = hit
        ? { race: hit[1], why: `卡面相邻规则：${hit[0]}` }
        // 不限定种族时（"使相邻的随从获得+{0}/+{1}"）规则依然成立：
        // 只要求这张牌站中间。旧实现找不到种族词就返回 null，
        // 池内 40 张"相邻"牌里 36 张因此被漏掉。
        : { race: 'ALL', why: '卡面相邻规则：任意随从' };
    }
  } catch (_) { rule = null; }
  textRuleCache.set(cardId, rule);
  return rule;
}
const neighborOffsets = { 'left-of-source':[-1], 'right-of-source':[1], 'adjacent-to-source':[-1,1], adjacent:[-1,1] };
const currentNeighborRules = new Map();
function currentNeighborRule(cardId) {
  if (!currentNeighborRules.has(cardId)) {
    const effects = require('../data/effect-semantics').compileEffect(cardId,{clientBuild:260747}).effects;
    let rule;
    for (const effect of effects) {
      const ref = [effect.targets,effect.source,effect.values?.attack,effect.values?.health]
        .find(row=>row?.owner==='self' && row.zone==='BOARD' && neighborOffsets[row.selector]);
      if (ref) {
        rule = { offsets:neighborOffsets[ref.selector], race:ref.race ?? 'ALL', limit:ref.count,
          ability:effect.ability ?? effect.effectFamily, excluded:ref.excludeCardIds,
          copy:effect.operation==='transform-into-copy', goldenCopy:effect.golden===true,
          donorStats:ref===effect.values?.attack || ref===effect.values?.health,
          handStats:effect.values?.attack==='sum-current-friendly-hand-minion-attack' };
        break;
      }
      if (['neighbors-of-attack-target','left-neighbor-of-target'].includes(effect.targets?.selector)) rule=null;
    }
    currentNeighborRules.set(cardId,rule);
  }
  return currentNeighborRules.get(cardId);
}
function currentSolo(ctx) {
  return (ctx?.clientBuild ?? ctx?.game?.clientBuild)===260747 && (ctx.mode ?? ctx.game?.mode)==='solo';
}
function ruleOf(entity, cards, ctx) {
  if (currentSolo(ctx) && entity?.cardId) {
    const rule=currentNeighborRule(entity.cardId);
    if (rule!==undefined) return rule;
  }
  return ADJACENCY_RULES.get(entity?.cardId) || ruleFromText(entity?.cardId, cards);
}

function adjacencyScore(board, cards = null, observations = {}) {
  if (!Array.isArray(board)) return 0;
  let score = 0;
  const bodyScale=Math.max(1,...board.map(statsOf));
  for (let i = 0; i < board.length; i++) {
    const source=board[i], rule = ruleOf(source, cards, observations.ctx);
    if (!rule) continue;
    if (rule.offsets && (source.tags?.SILENCED || source.tags?.DORMANT || source.silenced || source.dormant)) continue;
    if (rule.handStats && observations.ctx?.hand && !observations.ctx.hand.some(unit=>
      (unit.tags?.CARDTYPE==='MINION' || unit.cardType==='MINION') && statsOf(unit)>0)) continue;
    let eligible=0;
    for (const offset of rule.offsets ?? [-1,1]) {
      const n=board[i+offset];
      if (!n || rule.excluded?.includes(n.cardId)) continue;
      if (rule.ability) {
        const keyword=rule.ability.toUpperCase();
        if (n.silenced || n.tags?.SILENCED || !(n.tags?.[keyword] ||
            cards?.getCard(n.cardId,false)?.mechanics?.some(value=>String(value).toUpperCase()===keyword))) continue;
      }
      const matches=matchesRace(n,rule.race,observations);
      if (matches===null) return null;
      if (!matches) continue;
      if (rule.copy) {
        // The native gild keeps the donor's buffs and adds its printed base once.
        const gild=rule.goldenCopy && require('./copy-eligibility').copyEligibility(n,cards).golden===false;
        const printed=gild ? cards.getCard(n.cardId,false) : null;
        const copied=statsOf(n)+(printed ? Number(printed.attack)+Number(printed.health) : 0);
        score+=(copied-statsOf(source))/bodyScale;
      } else if (rule.donorStats) score+=statsOf(n)/bodyScale;
      else eligible++;
    }
    score+=Number.isInteger(rule.limit)?Math.min(eligible,rule.limit):eligible;
  }
  return score;
}

function bestAdjacentInsertion(held, board, fallback, ctx, cards) {
  if (!currentSolo(ctx) || !board.length || ![held,...board].some(unit=>ruleOf(unit,cards,ctx))) return fallback;
  const unit={...held,tags:{...held.tags,ZONE:'PLAY',CONTROLLER:ctx.playerId}};
  const hand=(ctx.hand??[]).filter(row=>entityKey(row)!==entityKey(held));
  const cardFor=id=>cards.getCard(id,false);
  const scoreAt=position=>{
    const ordered=[...board.slice(0,position),unit,...board.slice(position)];
    return adjacencyScore(ordered,cards,{ctx:{...ctx,board:ordered,hand},cardFor});
  };
  let best=fallback, bestScore=scoreAt(fallback);
  for(let i=0;i<=board.length;i++){
    if (i===fallback) continue;
    const score=scoreAt(i);
    if (Number.isFinite(score) && (!Number.isFinite(bestScore) || score>bestScore)) {best=i;bestScore=score;}
  }
  return best;
}

// 只做相邻交换与首尾交换（一次拖动，可验证），返回最佳一次。
function optimizeAdjacency({ board, minGain = 1, cards = null, ctx = null, cardFor = null, route = null, pinned = [] } = {}) {
  if (!Array.isArray(board) || board.length < 3) return null;
  const observations = { ctx, cardFor: cardFor ?? (cards?.getCard ? cid => cards.getCard(cid, false) : null), route };
  const tactic = resolveTacticFromContext(observations);
  const routeAdj = tactic?.positioningConstraints?.adjacentPairs || [];
  const hasRule = board.some(e => ruleOf(e, cards, ctx))
    || (routeAdj.length > 0 && board.some(e => routeAdj.some(p => routeTactics.matchesCardId(e, [p.anchor]))));
  if (!hasRule) return null;
  const maxStats = board.reduce((m, e) => Math.max(m, statsOf(e)), 1);
  const scoreAdj = b => {
    const baseAdj = adjacencyScore(b, cards, observations);
    if (!Number.isFinite(baseAdj)) return null;
    if (!routeAdj.length) return baseAdj;
    let bonus = 0;
    for (const pair of routeAdj) bonus += pairAdjacentScore(b, pair, maxStats, observations);
    return baseAdj + bonus;
  };
  const base = scoreAdj(board);
  if (!Number.isFinite(base)) return null;
  const frozen = new Set(Array.isArray(pinned) ? pinned : []);
  let best = { value: base, swap: null };
  const trySwap = (i, j) => {
    if (i === j || i < 0 || j < 0 || i >= board.length || j >= board.length || crossesPinned(i, j, frozen)) return;
    const next = moveBoard(board, i, j);
    const v = scoreAdj(next);
    if (Number.isFinite(v) && v > best.value) best = { value: v, swap: [i, j] };
  };
  for (let i = 0; i < board.length - 1; i++) trySwap(i, i + 1);
  trySwap(0, board.length - 1);
  const gain = best.value - base;
  if (!best.swap || gain < minGain) return { swap: null, gain, base };
  return { swap: best.swap, gain, base, value: best.value };
}
