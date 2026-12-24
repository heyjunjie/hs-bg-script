'use strict';
// 成长组合（growth combo）：不需要凑齐整套流派，只要"引擎 + 载体"对得上，
// 一两条线就能形成复利。
//
// 用户 2026-10-20 01:46 的原话：
//   "一个流派全齐是很容易拿下第一，但是你也要分析流派里面的成长思维、
//    能满足一个成长都是可以拿的一套组合对不对？就算只有其中一两张，
//    但是可以成长，虽然不如完全体，也能有一定的复利式成长。还有花样组合。"
//
// 为什么需要这一层：33 篇攻略的名单平均只有 6.5 张卡、占卡池 0.32%，
// 一个商店位命中 0.28%，一整套凑齐的概率接近 0（实测一下午 0 次成型）。
// 而"产出 X 的东西"和"消费 X 的东西"同时在场上就已经是一条线 —— 它们的
// 卡号可以毫无关系，这正是"花样组合"。
//
// 线的三种形态（价值从高到低）：
//   闭环线  produces(X) × consumes(X)      —— 自己产、自己吃，最稳
//   放大线  amplifies(触发/法术/属性) × 对应载体 —— 乘数 × 任何源
//   保留线  retain(属性) × 任何 buff 源
//
// 纯函数，不依赖运行时；供 boardPlanValue / 采购评估 / 审计共用。

// ---------- 触发频率 ----------
// 同样是 scaling，一回合触发一次和一回合触发五次，折现速度差好几倍。
// 旧模型只判"有没有 scaling"，把「在你的回合结束时 +1/+1」和
// 「每当你购买一个随从 +1/+1」当成同一档，这是折现系数偏差的主要来源。
const FREQ_RULES = [
  ['once', /每场战斗限|每局对战限|仅一次|一次性/],
  ['perEvent', /每当|每次|在你使用|在你购买|在你出售|在你施放|在你弃掉|每有/],
  ['perTurn', /在你的回合结束时|在你的回合开始时|回合结束时|回合开始时|每回合/],
  ['onCombat', /战斗开始时|进击|攻击时|复仇/],
];
const FREQ_WEIGHT = { perEvent: 1.35, perTurn: 1.0, onCombat: 0.4, once: 0.25, static: 0.15 };
function freqOf(sem) {
  const txt = String((sem && sem.textPlain) || '');
  for (const [name, re] of FREQ_RULES) if (re.test(txt)) return name;
  // 乘数类（repeat / double / extraCast）没有"每当/每次"字样，但它每次触发都生效：
  // 提图斯「你的亡语额外触发一次」就是每死一个亡语随从都多触发一次。
  // 判成 static 会让它的折现速度被低估一大截。
  if (((sem && sem.effects) || []).some(e => ['repeat', 'double', 'extraCast'].includes(e))) {
    return 'perEvent';
  }
  return 'static';
}

// ---------- 资源类型 ----------
const RES = ['bloodGem', 'spell', 'minion', 'gold', 'deathrattle', 'battlecry'];
const MINION_RULES = require('../data/minion-mechanisms.json').rules;
const printedResourceType = { MINION: 'MINION', SPELL: 'SPELL', BATTLEGROUND_SPELL: 'TAVERN_SPELL' };
const resourceOf = type => type === 'MINION' ? 'minion' : type === 'BLOOD_GEM' ? 'bloodGem'
  : ['SPELL', 'TAVERN_SPELL', 'SPELLCRAFT'].includes(type) ? 'spell' : null;
let namedTypes;
function poolType(pool = {}) {
  pool = pool || {};
  if (pool.named === '鲜血宝石') return 'BLOOD_GEM';
  if (['MINION', 'TAVERN_SPELL', 'SPELL', 'SPELLCRAFT'].includes(pool.type)) return pool.type;
  if (!pool.named) return null;
  // 命名池复用固定卡牌目录的类型；同名附魔不算可生成的牌，歧义保留未知。
  if (!namedTypes) {
    namedTypes = new Map();
    for (const c of Object.values(require('../data/card-catalog.json').records)) {
      const type = printedResourceType[c.printed.type];
      if (!type || !c.printed.name) continue;
      const types = namedTypes.get(c.printed.name) || new Set();
      types.add(type); namedTypes.set(c.printed.name, types);
    }
  }
  const types = namedTypes.get(pool.named);
  return types?.size === 1 ? [...types][0] : null;
}
function generatedType(effect) {
  if (!effect.cardId) return poolType(effect.pool);
  const card = require('../data/card-catalog.json').records[effect.cardId];
  if (!card) return null;
  if (require('../data/blood-gem-family').isGem(effect.cardId)) return 'BLOOD_GEM';
  if (card.printed.type === 'SPELL' && card.printed.rawTags.SPELL_SCHOOL === 10) return 'SPELLCRAFT';
  return printedResourceType[card.printed.type] ?? null;
}

// 画像中的资源名用于说明；闭环还必须对齐库存区域与事件。
// 直接使用已有机制 IR 的端口，不从 generate/discover 动词猜随从。
function resourcePorts(sem, cardId, {spentEntry=false}={}) {
  const outputs = [], inputs = [], unknown = [];
  const entry=event=>['battlecry','choose-one'].includes(event),remainingEffects=[];
  const txt = String(sem?.textPlain || ''), rule = MINION_RULES[cardId];
  const fallbackTriggers = /出售本随从|本随从被出售/.test(txt) ? ['self-sold']
    : (sem?.triggers || []).map(t => ({endOfTurn:'turn-end', startOfTurn:'turn-start',
      startOfCombat:'combat-start', whenever:'per-event'}[t] || t));
  const events = (rule ? rule.triggers.map(t => t.event) : fallbackTriggers).filter(event=>!spentEntry||!entry(event));
  const remainingEvents=spentEntry?new Set(events):null;
  const output = (type, zone, triggers = events, event = null) => {
    if(spentEntry&&!triggers.length)return;
    if (!type || !zone) { unknown.push('generated-resource-type-or-destination-unknown'); return; }
    for (const trigger of triggers.length ? triggers : [null]) outputs.push({resource:resourceOf(type),
      type, zone, event, trigger, retained:trigger == null ? null : !['self-sold','first-self-sold'].includes(trigger)});
  };
  const input = (type, zone, event = null, trigger = null) => inputs.push({resource:resourceOf(type), type, zone, event, trigger});
  const triggerInput = trigger => {
    const event = trigger.event;
    if (['owner-tavern-spell-cast','tavern-spell-cast'].includes(event)
      || event === 'spell-cast' && /tavern/.test(trigger.condition || '')) input('TAVERN_SPELL','EVENT','cast',event);
    else if (event === 'spell-cast' || /^owner-spell-targets-|^spell-targets-/.test(event)) input('SPELL','EVENT','cast',event);
    else if (/^spellcraft.*targets-self$/.test(event)) input('SPELLCRAFT','EVENT','cast',event);
    else if (['blood-gem-targets-self','blood-gem-played-from-hand'].includes(event)) input('BLOOD_GEM','EVENT','gem-play',event);
    else if (event === 'minion-bought') input('MINION','SHOP','buy',event);
    else if (event === 'tavern-spell-bought') input('TAVERN_SPELL','SHOP','buy',event);
  };
  if (rule) {
    const allEffects = [...rule.effects, ...(rule.additionalEffects || [])];
    const claimed = new Set(allEffects.map(e => e.trigger).filter(Boolean));
    const defaultEvents = events.some(ev => !claimed.has(ev)) ? events.filter(ev => !claimed.has(ev)) : events;
    for (const trigger of rule.triggers) if(!spentEntry||!entry(trigger.event))triggerInput(trigger);
    for (const event of rule.additionalTriggers || []) if(!spentEntry||!entry(event)){
      triggerInput({event});remainingEvents?.add(event);
    }
    const visit = (effect, inherited = defaultEvents) => {
      const triggers = (effect.trigger ? [effect.trigger] : inherited).filter(event=>!spentEntry||!entry(event));
      if(spentEntry&&!triggers.length)return;
      if(spentEntry){remainingEffects.push(effect.operation);for(const event of triggers)remainingEvents.add(event);}
      if (['generate-card','discover-card'].includes(effect.operation)) {
        if (!effect.recipients || effect.recipients.includes('self')) output(generatedType(effect), effect.destination, triggers);
      }
      else if (effect.operation === 'generate-spellcraft') {
        output('SPELLCRAFT','HAND',triggers);
        for (const nested of [effect.effect].flat().filter(Boolean)) visit(nested, triggers);
      } else if (effect.operation === 'consume-shop-minions') input('MINION','SHOP',null,triggers[0]);
      else if (effect.operation === 'add-stats-from-entities' && effect.source?.type === 'MINION') {
        input('MINION', effect.source.zone, null, triggers[0]);
      // 自动使用宝石不是补充手牌；其精确目标/事件传播交给已有执行模型。
      } else if (effect.operation === 'summon') output('MINION',effect.destination || 'BOARD',triggers,'summon');
    };
    for (const effect of [...rule.effects, ...(rule.additionalEffects || [])]) visit(effect);
  } else if(!spentEntry) {
    // 未注册卡只接受卡面明确写出的资源类型；未知生成仍保留在画像中。
    const generates = sem?.effects?.some(e => ['generate','discover','fillHand','bloodGem'].includes(e));
    if (generates && /(?:获取|获得)[^。]{0,14}鲜血宝石/.test(txt)) output('BLOOD_GEM','HAND');
    if (generates && /(?:获取|获得|发现)[^。]{0,20}酒馆法术/.test(txt)) output('TAVERN_SPELL','HAND');
    if (generates && /(?:获取|获得|发现)[^。]{0,20}随从(?:牌)?/.test(txt)) output('MINION','HAND');
    if (/塑造法术[：:]/.test(txt)) output('SPELLCRAFT','HAND');
    if (sem?.effects?.includes('deathrattleSummon')) output('MINION','BOARD',events,'summon');
    if (sem?.effects?.some(e => ['generate','discover','fillHand'].includes(e)) && !outputs.length)
      unknown.push('generated-resource-type-unknown');
    if (/你手牌中[^。]{0,10}随从牌/.test(txt)) input('MINION','HAND');
    if (sem?.effects?.includes('devour') && /酒馆/.test(txt)) input('MINION','SHOP');
    if (/(?:每当|在你)[^。]{0,16}购买[^。]{0,8}随从/.test(txt)) input('MINION','SHOP','buy');
    if (/(?:每当|在你)[^。]{0,16}购买[^。]{0,8}酒馆法术/.test(txt)) input('TAVERN_SPELL','SHOP','buy');
    if (/(?:每当|在你)[^。]{0,18}施放[^。]{0,8}酒馆法术/.test(txt)) input('TAVERN_SPELL','EVENT','cast');
    else if (/(?:每当|在你)[^。]{0,18}施放[^。]{0,8}法术/.test(txt)) input('SPELL','EVENT','cast');
    if (/(?:鲜血宝石[^。]{0,8}被用于|被用于[^。]{0,8}鲜血宝石|从你手牌中使用的鲜血宝石)/.test(txt))
      input('BLOOD_GEM','EVENT','gem-play');
  } else unknown.push('copied-remaining-trigger-rule-unobserved');
  return {outputs, inputs, unknown:[...new Set(unknown)],
    ...(spentEntry?{remainingEvents:rule?[...remainingEvents]:[],remainingEffects}:{} )};
}

function portMatches(output, input) {
  if (output.retained !== true) return false;
  const sameType = output.type === input.type || input.type === 'SPELL'
    && ['SPELL','TAVERN_SPELL','SPELLCRAFT','BLOOD_GEM'].includes(output.type);
  if (!sameType) return false;
  if (!input.event) return !output.event && output.zone === input.zone;
  if (output.event) return output.event === input.event && output.zone === input.zone;
  // 从手牌施放和从酒馆购买是两条不同的真实动作，生成到手牌不等于购买。
  return input.event === 'buy' ? output.zone === 'SHOP'
    : ['cast','gem-play'].includes(input.event) && output.zone === 'HAND';
}

function loopResource(a, b) {
  for (const out of a.resourcePorts.outputs) for (const into of b.resourcePorts.inputs) {
    if (portMatches(out, into) && !b.resourcePorts.outputs.some(own => portMatches(own, into)))
      return into.resource;
  }
  // 触发族保留原有组合；它们不是可在 HAND/SHOP 间流转的卡牌库存。
  for (const shared of ['deathrattle','battlecry','gold']) {
    if (a.produces.has(shared) && b.consumes.has(shared) && !b.produces.has(shared)) return shared;
  }
  return null;
}

// 一张牌"产出什么"「消费什么」「放大什么」，只从 effects / triggers 推。
// 这里刻意不做卡号判断 —— 卡号判断属于流派名单那一层。
function profileOf(sem, cardId = sem?.cardId || sem?.id, {spentEntry=false}={}) {
  // A passive aura mentioning Battlecry has no spent entry event to remove.
  if(spentEntry&&Array.isArray(sem?.mechanics)
    &&!sem.mechanics.some(k=>['BATTLECRY','CHOOSE_ONE'].includes(k))
    &&!MINION_RULES[cardId]?.triggers.some(t=>['battlecry','choose-one'].includes(t.event)))spentEntry=false;
  const ports = resourcePorts(sem, cardId, {spentEntry}),
    statSource=ports.remainingEffects?.some(op=>['add-stats','multiply-stats','player-blood-gem-stat-bonus','persistent-shop-stats'].includes(op)),
    beastSummonListener=(MINION_RULES[cardId]??MINION_RULES[cardId?.replace(/_G$/,'')])
      ?.triggers.some(t=>t.event==='friendly-beast-summoned'),
    eff = ((sem && sem.effects) || []).filter(e=>!spentEntry||statSource&&['gainStats','buffOthers','globalBuff','auraBuff','scaling'].includes(e)),
    trig = spentEntry?(ports.remainingEvents||[]).map(event=>({'combat-start':'startOfCombat','turn-end':'endOfTurn','turn-start':'startOfTurn'}[event]||event)):(sem && sem.triggers) || [];
  const has = k => eff.includes(k);
  const produces = new Set();
  const consumes = new Set();
  const amplifies = new Set();
  const keeps = new Set();

  // 方向必须靠文本区分：`bloodGem` / `tavernSpell` 这两个 effect 同时被
  // "产出方"和"消费方"打上，光看 effect 会把每张宝石牌都算成闭环（自己产自己吃），
  // 于是真正的跨卡组合反而判不出来。这里用卡面动词判方向。
  const txt = String((sem && sem.textPlain) || '');

  // —— 产出 ——
  if (!spentEntry&&/获取[^。]{0,10}鲜血宝石|获得[^。]{0,10}鲜血宝石|鲜血宝石[^。]{0,6}各使用/.test(txt)) {
    produces.add('bloodGem');
  }
  if (has('bloodGem') && !/使用[^。]{0,10}鲜血宝石/.test(txt)) produces.add('bloodGem');
  if (!spentEntry&&/获取[^。]{0,10}酒馆法术|获得[^。]{0,10}酒馆法术/.test(txt)) produces.add('spell');
  for (const port of ports.outputs) if (port.resource) produces.add(port.resource);
  if (has('economy')) produces.add('gold');
  if (has('deathrattleSummon')&&!beastSummonListener) produces.add('deathrattle');
  // 「获得你手牌中所有随从牌的属性值」（合唱鱼人）这类：收益随手牌里的随从牌数量放大，
  // 是"手牌资源"的受体，不是即时身材。
  if (!spentEntry&&/你手牌中[^。]{0,10}随从牌/.test(txt)) consumes.add('minion');

  // —— 消费 ——
  if (!spentEntry&&/使用[^。]{0,10}鲜血宝石|对其使用|对各使用/.test(txt)) consumes.add('bloodGem');
  if (!spentEntry&&/施放[^。]{0,8}酒馆法术|使用[^。]{0,8}酒馆法术|每当[^。]{0,6}法术/.test(txt)) consumes.add('spell');
  if (has('shopEffect')) consumes.add('spell');       // 强化酒馆 → 服务于买牌
  // 「施放 X」：卡面产生一次法术效果 —— 对组合来说是"法术这条线的载体"。
  // 符文奥术师、护戒纳迦、赤红守备巨龙、赶潮纳迦都属于这类（2026-10-20 新增语义）。
  if (has('spellCast')) consumes.add('spell');
  // 购买时施放是该牌自身的获取方式，不是一个吃任意随从牌的受体。
  if (has('devour')) consumes.add('minion');
  // 注意：自己"是"亡语/战吼牌 ≠ 自己"消费"亡语/战吼。
  // 只有真的去触发别人的（repeat 类，或卡面写"触发…战吼/亡语"）才算消费方。
  // 不加这个限制，棘背鼓手（战吼：获取一张鲜血宝石弹幕）会被判成"自转"，
  // 而它其实只是个产宝石的资源源。
  const triggersOthers = has('repeat')
    || !spentEntry&&/触发[^。]{0,12}(?:战吼|亡语|进击|回合结束|效果)/.test(txt);
  if (triggersOthers && (trig.includes('deathrattle') || /亡语/.test(txt))) consumes.add('deathrattle');
  if (triggersOthers && (trig.includes('battlecry') || /战吼/.test(txt))) consumes.add('battlecry');

  // —— 放大 ——
  if(has('repeat')||has('extraCast')||has('double')){
    for(const [word,trigger] of [['亡语','deathrattle'],['战吼','battlecry'],['进击','rally'],['法术','spell']])if(txt.includes(word))amplifies.add(trigger);
    if(!beastSummonListener&&/属性|攻击力|生命值/.test(txt))amplifies.add('stats');
  }
  // scaling 不算"放大别人"，它是"自己随时间/次数变大"的自增引擎。
  // 放进 amplifies 会让它跟任意一张牌都组出一条"放大线"（判定条件几乎恒真），
  // 组合价值虚高。自增引擎的价值由 brain.growthFactor 的复利折现负责。
  const selfScales = has('scaling');
  if (has('globalBuff') || has('auraBuff')) amplifies.add('stats');

  // —— 保留 ——
  if (has('retain')) keeps.add('stats');

  // 保留说明层的资源角色；准确触发/区域由端口承担。
  for (const port of ports.inputs) if (port.resource) consumes.add(port.resource);

  return { produces, consumes, amplifies, keeps, selfScales, freq: freqOf(sem),
    casts: eff.includes('spellCast'), effects: eff, triggers: trig, resourcePorts:ports };
}

const CACHE = new WeakMap();
function profile(semOrId, semOf) {
  const id = typeof semOrId === 'string' ? semOrId : (semOrId && (semOrId.cardId || semOrId.id));
  const sem = typeof semOrId === 'string' ? (semOf ? semOf(semOrId) : null) : semOrId;
  if(sem&&typeof sem==='object'&&CACHE.has(sem))return CACHE.get(sem);
  const p = profileOf(sem, id);
  if(sem&&typeof sem==='object')CACHE.set(sem,p);
  return p;
}

// 一条线值多少。闭环最高：它自己就能转起来，不依赖商店。
const LINE_VALUE = { loop: 1.0, amplify: 0.75, keep: 0.55 };

// 场上（或 场上+手牌）能形成的成长线。
// 返回 { lines:[{kind,shared,a,b}], value, byKind }
// 注意：同一个引擎不重复计同一条线；价值对线数做饱和，避免堆 7 张引擎虚高。
function analyze(list, semOf, {spentEntryEntity=null}={}) {
  const items = (list || []).filter(e => e && (e.cardId || e.id));
  if (items.length < 2) return { lines: [], value: 0, byKind: {} };
  const profs = items.map(e => ({ e, p: e===spentEntryEntity
    ?profileOf(semOf?.(e.cardId||e.id),e.cardId||e.id,{spentEntry:true})
    :profile(e.cardId || e.id, semOf) }));
  const lines = [];
  const seen = new Set();
  for (let i = 0; i < profs.length; i++) {
    for (let j = 0; j < profs.length; j++) {
      if (i === j) continue;
      const A = profs[i], B = profs[j];
      const key = `${A.e.cardId || A.e.id}>${B.e.cardId || B.e.id}`;
      if (seen.has(key)) continue;
      // 闭环按已有机制的资源类型、区域、事件与生产者是否留场匹配，
      // 同名资源不能让 HAND 生成变成 SHOP 库存或购买事件。
      const shared = loopResource(A.p, B.p);
      if (shared) {
        seen.add(key);
        lines.push({ kind: 'loop', shared, a: A.e.cardId || A.e.id, b: B.e.cardId || B.e.id });
        continue;
      }
      // 放大：A 放大触发/属性/时间，B 有对应的源。
      if (A.p.amplifies.size) {
        const amp = [...A.p.amplifies];
        const usable = amp.some(k => k === 'time'
          ? (B.p.produces.size > 0 || B.p.consumes.size > 0)
          : k === 'trigger'
            ? (B.p.triggers.length > 0 || B.p.effects.includes('activate') || B.p.consumes.size > 0)
            : ['deathrattle','battlecry','rally'].includes(k)?B.p.triggers.includes(k)
            : k==='spell'?B.p.consumes.has('spell')||B.p.produces.has('spell')
            : k==='stats'&&(B.p.effects.includes('gainStats') || B.p.effects.includes('buffOthers')));
        if (usable) {
          seen.add(key);
          lines.push({ kind: 'amplify', shared: amp.join('/'), a: A.e.cardId || A.e.id, b: B.e.cardId || B.e.id });
          continue;
        }
      }
      // 保留：A 保留属性，B 提供属性来源。
      if (A.p.keeps.size && (B.p.effects.includes('gainStats') || B.p.effects.includes('buffOthers'))) {
        seen.add(key);
        lines.push({ kind: 'keep', shared: 'stats', a: A.e.cardId || A.e.id, b: B.e.cardId || B.e.id });
      }
    }
  }
  const byKind = { loop: 0, amplify: 0, keep: 0 };
  let raw = 0;
  for (const l of lines) { byKind[l.kind]++; raw += LINE_VALUE[l.kind]; }
  // 饱和：3 条线已经接近成型，边际价值递减（避免"多买引擎"变成刷分）。
  const value = 2.4*Math.log1p(raw/2.4);
  return { lines, value, byKind };
}

// 加一张牌能新增几条线（用于采购评估）。
// 只统计"这张牌参与的线"，并扣掉它加入前已有的同形线。
function marginal(list, candidate, semOf, options) {
  const before = analyze(list, semOf, options);
  const after = analyze([...(list || []), candidate], semOf, options);
  const keyOf = l => `${l.kind}|${l.a}|${l.b}`;
  const had = new Set(before.lines.map(keyOf));
  const added = after.lines.filter(l => !had.has(keyOf(l)));
  let gain = 0;
  for (const l of added) gain += LINE_VALUE[l.kind];
  return { gain: Math.max(0,after.value-before.value), added, before, after };
}

// 给人看的一句话。
function describe(res) {
  if (!res || !res.lines.length) return '无线';
  const names = { loop: '闭环', amplify: '放大', keep: '保留' };
  return res.lines.slice(0, 4).map(l => `${names[l.kind]}(${l.shared})`).join(' + ')
    + (res.lines.length > 4 ? ` 等 ${res.lines.length} 条` : '');
}

// 一张卡的完整画像：它是什么、怎么赚钱、在组合里站哪个位。
// 用户 2026-10-20：「每张卡具体怎么用、有什么用」—— 这个函数就是那个答案，
// 供 tools/card-usage.js 输出成可核查的清单。
// 用途判定的优先级：先看"能自己转"，再看"是不是乘数"，最后才看单边。
// 提图斯（你的亡语额外触发一次）既是"触发亡语"的受体，也是乘数 ——
// 说成"受体"会让人以为它要等别人，其实它放上去就把整副亡语翻倍。
function usageOf(p, eff) {
  if (p.selfScales && !p.produces.size && !p.consumes.size) {
    return '自增引擎：自己随时间/次数变大，不需要搭子（复利折现）';
  }
  if (p.produces.size && p.consumes.size) {
    // 产和消是同一资源 → 单卡自转；不是同一资源 → 两栖件
    for (const x of p.produces) if (p.consumes.has(x)) return '自转（产+用同一资源，单卡闭环）';
    return '两栖：既产出也消耗资源';
  }
  if (p.amplifies.size) return '乘数：需要场上有可被放大的源（放上去就放大全队）';
  if (p.selfScales) return '自增引擎 + 单边资源：自己会变大，同时供/耗一种资源';
  if (p.produces.size) return '资源源：需要场上有消费它的牌才值钱';
  if (p.consumes.size) return '受体：需要场上有产出它的牌才值钱';
  if (p.keeps.size) return '保留：需要场上有持续加属性的源';
  if (eff.includes('transform')) return '变形：把场上最弱的一个换成高两级的牌（弱者越大越值钱）';
  if (p.casts) return '法术载体：产生一次法术效果，被"触发两次/额外施放"放大';
  if (eff.includes('destroy')) return '硬解：直接消灭，不受圣盾/护甲影响';
  if (eff.includes('gainStats')) return '即时身材（线性，不放大）';
  return '纯身材/关键词，无成长作用';
}

function explain(cardId, sem) {
  const c = sem || {};
  const p = profileOf(c, cardId);
  const eff = c.effects || [];
  const comp = ['scaling', 'multiplier', 'repeat', 'double', 'retain', 'globalBuff'];
  const isCompounding = eff.some(e => comp.includes(e));
  const tags = [];
  if (p.produces.has('bloodGem')) tags.push('产鲜血宝石');
  if (p.produces.has('spell')) tags.push('产酒馆法术');
  if (p.produces.has('minion')) tags.push('产牌/召唤');
  if (p.produces.has('gold')) tags.push('产铸币');
  if (p.produces.has('deathrattle')) tags.push('产亡语');
  if (p.consumes.has('bloodGem')) tags.push('消耗鲜血宝石');
  if (p.consumes.has('spell')) tags.push('消耗法术');
  if (p.consumes.has('minion')) tags.push('消耗购买/召唤');
  if (p.consumes.has('deathrattle')) tags.push('触发亡语');
  if (p.consumes.has('battlecry')) tags.push('触发战吼');
  if (p.amplifies.has('trigger')) tags.push('放大触发次数');
  if (p.amplifies.has('stats')) tags.push('放大属性');
  if (p.selfScales) tags.push('随回合/次数自增');
  if (p.keeps.has('stats')) tags.push('保留属性');
  const usage = usageOf(p, eff);
  return {
    cardId: c.cardId || cardId, name: c.name, tier: c.tier, races: c.races,
    text: c.textPlain, effects: eff, triggers: c.triggers || [], keywords: c.keywords || [],
    produces: [...p.produces], consumes: [...p.consumes], amplifies: [...p.amplifies],
    keeps: [...p.keeps], isCompounding, tags, usage, freq: p.freq,
    resourcePorts: p.resourcePorts,
    freqWeight: FREQ_WEIGHT[p.freq] ?? 0.15,
  };
}

module.exports = { profileOf, profile, analyze, marginal, describe, explain, freqOf,
  FREQ_WEIGHT, LINE_VALUE, RES, _clearCache: () => CACHE.clear() };
