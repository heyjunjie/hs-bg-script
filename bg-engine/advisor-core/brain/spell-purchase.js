'use strict';
const _reqBoardValue = () => require('./board-value');

const { effectProfile, withObservedBuffAmounts } = require('../data/effects');
const { chooseTarget, noMinionTarget } = require('./targets');

// 增益类法术的**真实数值**。两个来源，按可信度排：
//   1. 游戏内实体的 TAG_SCRIPT_DATA_NUM_* —— 带酒馆法术加成，最准；
//   2. 语义库的 scriptNums —— 静态基础值，来自官方 dump 的同名字段。
// 第 2 条是 2026-10-20 补的。之前只有第 1 条，于是**商店预览阶段**（实体还没
// 生成 tag）只能硬编码：联盟旗帜写死 0.48，别的 buff 牌直接用 profile 里的
// attack/health（卡面是 {0}/{1}，所以是 0）→ 所有 buff 法术估值都趋近 0。
// 这是"中期啥都不做"的一个来源：一商店强化牌，系统认为全都不值钱。
function runtimeBuff(entity, brain) {
  if(brain?.cards?.resolveCardFacts){
    const facts=brain.cards.resolveCardFacts(entity?.cardId),live=require('../data/live-card-state').projectCardState(entity,{catalog:brain.cards});
    const ir=require('../data/effect-semantics').compileEffect(entity.cardId,{facts,live});
    const branches=ir.effects.filter(e=>e.operation==='add-stats'
      &&(!e.timing||e.timing==='immediate')&&(!e.condition||e.condition==='cast-from-hand')
      &&(e.repeat==null||Number.isSafeInteger(e.repeat)&&e.repeat>0)
      &&Number.isFinite(e.attack.value)&&Number.isFinite(e.health.value))
      .map(e=>({attack:e.attack.value*(e.repeat??1),health:e.health.value*(e.repeat??1)}))
      .sort((a,b)=>b.attack+b.health-a.attack-a.health);
    // IR 没有覆盖的文本形态（例如"+{0}攻击力和圣盾"）继续走下面的显式文本槽位读法，
    // 不要在这里直接判死；两条路径都只读实时槽位。
    if(branches.length)return {...branches[0],total:branches[0].attack+branches[0].health,nums:live.current.scriptSlots,branches,basis:'effect-ir-current-parameters',effectId:ir.effectId};
  }
  const card=brain?.card?.(entity?.cardId);
  let pairs=require('../data/effect-semantics').statPairsFromText(card?.text||'');
  if(!pairs.length){
    // 单属性文本（"+{0}攻击力" / "+{0}生命值"）没有被 statPairsFromText 覆盖，
    // 但派生 profile 里的同一条正则已经在用。这里沿用同一读法，数值仍只来自
    // 实时槽位；读不到就返回 null，不拿印刷值顶替。
    const single=/\+(\d+|\{\d\})(攻击力|生命值)/.exec(String(card?.text||'').replace(/<[^>]*>/g,''));
    if(!single)return null;
    pairs=[single[2]==='攻击力'?{attack:single[1],health:'0'}:{attack:'0',health:single[1]}];
  }
  // 槽位必须走 current-script-slots.read：直接读 tags 会绕过"这条 tag 是否仍是
  // 当前观测"的校验（过期/隐藏槽会被当成实时参数）。IR 路径的 projectCardState
  // 本来就走同一个 read，这里把文本兜底路径对齐。
  const nums=Array.from({length:6},(_,i)=>{
    if(entity?.live)return typeof entity.live.current?.scriptSlots?.[i]==='number'?entity.live.current.scriptSlots[i]:null;
    const n=require('../data/current-script-slots').read(entity,i+1).value;
    return typeof n==='number'&&Number.isFinite(n)?n:null;});
  const read=token=>{const m=/^\{(\d+)\}$/.exec(token);return m?nums[Number(m[1])]:Number(token);};
  const valid=pairs.map(p=>({attack:read(p.attack),health:read(p.health)})).filter(p=>Number.isFinite(p.attack)&&Number.isFinite(p.health)&&p.attack>=0&&p.health>=0);
  if(!valid.length)return null;valid.sort((a,b)=>b.attack+b.health-a.attack-a.health);const pair=valid[0];return {nums,total:pair.attack+pair.health,...pair,basis:'explicit-text-slot-schema',branches:valid};
}

// This sandbox estimates a possible purchase followed by a cast. It returns
// values only; actual input binds the later real HAND entity and legal options.
function previewOwnedCast(entity,ctx,brain,profile,targetId=null){
 const held=entity.tags?.CONTROLLER===ctx.playerId&&entity.tags.ZONE==='HAND'&&ctx.hand.some(e=>e.id===entity.id&&e.cardId===entity.cardId),
  shop=entity.tags?.CONTROLLER===ctx.botPlayerId&&entity.tags.ZONE==='PLAY'&&ctx.shop.some(e=>e.id===entity.id&&e.cardId===entity.cardId);
 if(!held&&!shop||ctx.hand.length+(held?0:1)>(ctx.handMax??10))return null;
 const source=shop?require('./tavern-spell-purchase').projectOwnedShopCard(entity,ctx.playerId):entity,node={...ctx,
  hand:held?ctx.hand.map(e=>e.id===entity.id?source:e):[...ctx.hand,source],
  shop:shop?ctx.shop.filter(e=>e.id!==entity.id):ctx.shop},
  observed=require('./tavern-spell-primary').withCurrentTier(withObservedBuffAmounts(profile,source),node);if(observed?.executionReady===false)return null;
 return require('./effect-transition').forecastSpellWithBoardTriggers(node,observed.effect,targetId,id=>brain.card(id),source,{cards:brain.cards});
}

// Purchase-time feasibility only: these hypothetical targets must NEVER be
// sent to the executor. Playing the purchased spell re-reads real legal targets.
function assessSpellPurchase(entity, ctx, brain, cost, { keepValue = null } = {}) {
  const card = brain.card(entity.cardId);
  const profile = effectProfile(entity.cardId, brain.cards);
  const purchaseScope=['BG35_912','BG34_444'].includes(entity.cardId)?'conditional-future-shop-resource':['BG28_845','BG28_888','BG34_272'].includes(entity.cardId)?'current-owned-board-only':null;
  const blocked = reason => ({ worth: false, value: 0, reason,...(purchaseScope?{purchaseScope}:{}) });
  if (!Number.isFinite(cost)) return blocked('法术价格未知');
  if (entity.cardId === 'BG33_817' && (ctx.game?.clientBuild ?? ctx.clientBuild) === 260747 && ctx.mode === 'solo') {
    const purchaseScope = 'current-owned-board-only';
    const held = ctx.hand.some(row => row.id === entity.id && row.cardId === entity.cardId);
    const node = held ? ctx : { ...ctx, hand: [...ctx.hand,
      require('./tavern-spell-purchase').projectOwnedShopCard(entity, ctx.playerId)] };
    const cast = require('./spell-runtime-context').season15HeldSpells().binding(
      { kind: 'play', entityId: entity.id, cardId: entity.cardId }, node, id => brain.card(id));
    if (!cast) return { worth: false, value: 0, purchaseScope, reason: '己方场上没有可确认的圣洁庇护受益随从' };
    const goldPaymentValue = cost * 0.12;
    const value = cast.recipients.length * (cast.pair[0] + cast.pair[1]) * 0.12 - goldPaymentValue;
    return { worth: value > 0.05, value, goldPaymentValue, purchaseScope,
      reason: '只比较当前圣盾随从能获得的强化' };
  }
  if(entity.cardId==='BG31_880'){
    const stats=require('./alliance-banner').currentChoiceStats(entity,ctx,id=>brain.card(id));
    if(!stats)return blocked('联盟旗帜当前分支数值或己方受益随从未知');
    const goldPaymentValue=cost*.12,value=stats*.12-goldPaymentValue;
    return {worth:value>.05,value,goldPaymentValue,purchaseScope:'current-owned-board-only',
      reason:'按联盟旗帜当前分支属性估值；到手后重新读取合法分支和目标'};
  }
  // 四张"手中已知效果"法术：定义没绑上就没有可执行估值（不拿印刷值兜底）。
  if (require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[entity.cardId]
    && profile.executionReady === false) return blocked('卡牌定义未绑定，不能估值或出手');
  // This source has no permanent recruit-stat payoff. Its existing buy/play
  // candidates install a projected secret for the shared combat scorer; a
  // standalone purchase heuristic cannot substitute a guessed combat value.
  if(['sell-transfer-left-elemental','sell-transfer-random-friendly'].includes(profile?.effect?.kind))return {worth:false,value:0,cost,comparisonOnly:true,
    purchaseScope:'sale-refund-transfer-and-refill-comparison',reason:'比较出售返金、属性转移与补场后的完整结果'};
  if(profile?.effect?.kind==='discover-hero-power')return {worth:false,value:0,cost,comparisonOnly:true,
    purchaseScope:'actual-hero-power-discovery-comparison',reason:'技能菜单实际出现后比较选项；不预选未知技能或虚构替换收益'};
  if(['combat-spell','combat-outcome-income'].includes(profile?.effect?.kind))return {worth:false,value:0,cost,comparisonOnly:true,
    purchaseScope:'purchase-install-next-combat-comparison',
    reason:'比较购买与安装后的实际战斗结果；不计作永久成长'};
  const selections=new Map(),select=targets=>{
    // Both passes can reuse a board-only target when the selector never
    // reaches its fallback to the shop.
    const boardTargets=ctx.board.filter(e=>e.tags.CARDTYPE==='MINION'&&targets.includes(e.id??e.entityId));
    const highest=profile?.targetPolicy==='current-stat-assignment'&&profile.effect?.mode==='highest';
    const tauntTargets=profile?.targetPolicy==='friendly-buff-taunt-toggle'
      ?boardTargets.filter(e=>!e.tags.TAUNT):[];
    const effective=highest?boardTargets.map(e=>e.id??e.entityId):tauntTargets.length?tauntTargets.map(e=>e.id):targets;
    const key=JSON.stringify(effective);
    if(!selections.has(key))selections.set(key,chooseTarget({cardId:entity.cardId,sourceEntity:entity,
      sourcePurchaseCost:cost,targets,ctx,brain,keepValue}));
    return selections.get(key);
  };
  let benefit = 0, futureAcquisitionCost = 0, ownedCallbacksPriced = false, randomShopBuffOption = null, ownedCastPreview = null;
  if (profile) {
    const targets = noMinionTarget(profile) ? []
      : [...ctx.board, ...ctx.hand, ...ctx.shop].filter(e => e.tags.CARDTYPE === 'MINION').map(e => e.id);
    const selection = select(targets);
    if (!selection.supported) return blocked(selection.reason);
    const effect = selection.profile?.effect || profile.effect || {};
    if(effect.kind==='current-shop-stats'){
      const owned={...entity,tags:{...entity.tags,ZONE:'HAND',CONTROLLER:ctx.playerId}},node={...ctx,
       gold:ctx.gold-cost,hand:[...ctx.hand.filter(e=>e.id!==entity.id),owned],shop:ctx.shop.filter(e=>e.id!==entity.id)};
      benefit=require('./visible-shop-fruit').option(node)-require('./visible-shop-fruit').option({...node,hand:node.hand.filter(e=>e.id!==entity.id)});
    }else if(effect.kind==='persistent-random-shop-buff'){
      const slots=require('../data/current-script-slots'),attack=slots.read(entity,1).value,health=slots.read(entity,2).value;
      if(![attack,health].every(Number.isSafeInteger)||attack<0||health<0||attack+health<=0)
        return blocked('随机酒馆强化的当前数值未知');
      const option=require('./hero-resource-plan').randomShopBuffIncrement(ctx,attack,health);
      let copiedSpell=0;
      if((ctx.board||[]).some(e=>/^BG35_123(?:_G)?$/.test(e.cardId||'')&&!e.tags?.SILENCED&&!e.tags?.DORMANT)){
        const evaluate=_reqBoardValue().evaluateBoardValue,
          before=evaluate(ctx.board,ctx),
          after=evaluate(ctx.board,{...ctx,lastTavernSpell:{cardId:entity.cardId,basis:'projected-known-cast'}}),
          detail=after.endTurnCycleDetail;
        if(detail?.status==='modeled'&&detail.events?.some(e=>e.trigger==='end-turn-copy'&&e.cardId===entity.cardId)){
          const copies=d=>d?.status==='modeled'?(d.events||[]).filter(e=>e.trigger==='end-turn-copy')
            .reduce((n,e)=>n+(e.generatedCards||0),0):0;
          // The cycle may also model other generators. Attribute at most the
          // newly enabled copy, and only the gain that the shared evaluator
          // actually retained; those other sources are not this spell's value.
          copiedSpell=Math.min(Math.max(0,copies(detail)-copies(before.endTurnCycleDetail))*.25,
            Math.max(0,after.endTurnResources-before.endTurnResources));
        }
      }
      benefit=option+copiedSpell;
      randomShopBuffOption={attack,health,conditionalValue:option,copiedSpellValue:copiedSpell,actualGainConfirmed:false};
    }else if(effect.kind==='schedule-gold'){
      const preview=previewOwnedCast(entity,ctx,brain,selection.profile||profile);
      if(preview?.status!=='deterministic')return blocked('未来金币来源或触发尚未核实');
      const value=s=>brain.boardPlanDetail(s.board,{...ctx,...s}).total;
      benefit=value(preview.nextState)-value(ctx);ownedCallbacksPriced=true;
    }else if(effect.kind==='stats-deity'){
      const preview=previewOwnedCast(entity,ctx,brain,selection.profile||profile);
      if(preview?.status!=='deterministic'||!preview.nextState)return blocked('当前神明主效果或施法回调尚未核实');
      const value=state=>_reqBoardValue().evaluateBoardValue(state.board,{...ctx,...state,projectEndTurn:false}).total;
      benefit=value(preview.nextState)-value(ctx);ownedCallbacksPriced=true;
    }else if(effect.kind==='stat-assignment'){
      benefit=selection.audit.value;ownedCallbacksPriced=true;
      if(!Number.isFinite(benefit))return blocked('属性赋值的完整当前收益未知');
    }else if(effect.kind==='persistent-all-shop-stats'){
      const preview=ownedCastPreview=previewOwnedCast(entity,ctx,brain,selection.profile||profile);
      if(!preview?.nextState||!preview.nextState.shopRaceBuffs?.entries?.some(e=>e.sourceEntityId===entity.id&&e.effectKind==='permanent-all-shop-stats'&&e.status==='planned-cast'))
        return blocked('当前永久酒馆全体强化的受益集合或数值尚未核实');
      const resource=require('./shop-race-buff-ledger');benefit=resource.potential(preview.nextState.shopRaceBuffs,ctx).total-resource.potential(ctx.shopRaceBuffs,ctx).total;
    }else if(effect.kind==='persistent-shop-race-stats'){
      const preview=previewOwnedCast(entity,ctx,brain,selection.profile||profile,selection.target);if(!preview?.eonarSelection)return blocked('当前永久酒馆类型或收款集合尚未核实');
      const resource=require('./shop-race-buff-ledger');benefit=resource.potential(preview.nextState.shopRaceBuffs,ctx).total-resource.potential(ctx.shopRaceBuffs,ctx).total;
    }else if(effect.kind==='tribal-current-stats'||profile.targetPolicy==='all-friendly-native-repeat'){
      const preview=ownedCastPreview=previewOwnedCast(entity,ctx,brain,selection.profile||profile);
      if(!preview?.nextState||profile.targetPolicy==='all-friendly-native-repeat'&&!preview.primarySpellSource?.nativeRecipients)
        return blocked('当前法术的受益集合或重复效果尚未核实');
      ownedCallbacksPriced=true;
      if(preview.tribalRecipients?.selectionMode==='unobserved-subset')benefit+=preview.tribalRecipients.recipientSets[0].length*(preview.tribalRecipients.attack+preview.tribalRecipients.health)*.12;
      for(const zone of ['board','hand'])for(const unit of ctx[zone]){if(unit.tags?.CARDTYPE!=='MINION')continue;
        const next=preview.nextState[zone].find(e=>e.id===unit.id);
        if(next&&[unit.tags.ATK,unit.tags.HEALTH,next.tags.ATK,next.tags.HEALTH].every(Number.isFinite))benefit+=(next.tags.ATK-unit.tags.ATK+next.tags.HEALTH-unit.tags.HEALTH)*.12;
      }
    }else if(effect.kind==='generate-known-hand-spells'){
      const held=entity.tags?.CONTROLLER===ctx.playerId&&entity.tags.ZONE==='HAND'&&ctx.hand.some(e=>e.id===entity.id&&e.cardId===entity.cardId),
        shop=entity.tags?.CONTROLLER===ctx.botPlayerId&&entity.tags.ZONE==='PLAY'&&ctx.shop.some(e=>e.id===entity.id&&e.cardId===entity.cardId);
      if(!held&&!shop||ctx.hand.length+(held?0:1)>(ctx.handMax??10))return blocked('已知产牌法术的手牌空间或来源未知');
      const source={...entity,tags:{...entity.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},node={...ctx,
        hand:held?ctx.hand.map(e=>e.id===entity.id?source:e):[...ctx.hand,source],
        shop:shop?ctx.shop.filter(e=>e.id!==entity.id):ctx.shop},
        payout=require('./activation-spell-payout'),r=payout.inspectHand(node,entity.id,id=>brain.card(id),brain.cards);
      if(!r)return blocked('已知产牌法术的定义、容量或施法回调尚未核实');
      ownedCastPreview=r.result;
      const draft={...node,hand:[...node.hand],board:structuredClone(node.board)};
      if(!require('./spell-forecast-state').applySpellForecast(draft,r.result,{sourceEntityId:entity.id,prefix:'known-hand-spell-supply'}))
        return blocked('已知产牌法术的施法推进尚未核实');
      draft.flags={...draft.flags,activated:{...(draft.flags?.activated||{}),[entity.id]:true},knownSpellPayoutObservationRequired:{expected:r.expected}};
      const boardValue=_reqBoardValue(),tempo=boardValue.evaluateBoardTempo(draft.board,draft);
      benefit=payout.potential({...draft,cards:brain.cards},{tempo}).total;
    }else if(effect.kind==='discover-majority-minion'){
      const selection=previewOwnedCast(entity,ctx,brain,profile)?.acquisition;
      if(!selection||!selection.majorityRaces?.length&&!selection.race)return blocked('多数类型或发现流程尚未核实');
      benefit=.65;
    }else if (effect.kind === 'gain-original-minion-copy') {
      benefit = selection.audit.value;
      if (!Number.isFinite(benefit)) return blocked('复映透镜原始复制收益未知');
    } else if (effect.kind === 'double-friendly-health-and-taunt') {
      benefit = selection.audit.value;
      if (!Number.isFinite(benefit)) return blocked('护馆保镖的生命值翻倍收益未知');
    } else if (effect.kind === 'make-temporary-friendly-golden') {
      benefit = selection.audit.value;
      if (!Number.isFinite(benefit)) return blocked('金锤临时收益未知');
    } else if (['stats', 'stats-and-keyword', 'stats-and-toggle-keyword', 'stats-all-friendly','stats-four-friendly'].includes(effect.kind)) {
      // A shop-only buff must not spend our remaining money on a minion we
      // cannot buy. Prefer a friendly board recipient for immediate benefit.
      if (selection.target != null && !ctx.board.some(e => e.id === selection.target)) {
        if(profile.cardId!=='BG28_698'||selection.audit?.selectedScope!=='shop'
          ||!selection.audit.futureAcquisition)return blocked('强化目标不在己方场上');
        // Shop stats are still unowned. Reserve the observed minion price, and
        // end the cast forecast at observation rather than inventing ownership.
        futureAcquisitionCost=ctx.buyCost;
      }
      if(effect.kind==='stats-four-friendly'&&require('./four-friendly-spell').inspect(ctx).status!=='bound')
        return blocked('四目标悬赏的当前受益集合或数量未知');
      const count = effect.kind === 'stats-four-friendly'?Math.min(4,ctx.board.length):effect.kind === 'stats-all-friendly' ? ctx.board.length : 1;
      // 优先用实体的真实数值；静态 profile 的 attack/health 常常是 0（卡面是占位符）。
      const rb = runtimeBuff(entity, brain);
      const atk = rb ? rb.attack : Number.isFinite(effect.attack)?effect.attack:null;
      const hp = rb ? rb.health : Number.isFinite(effect.health)?effect.health:null;
      if(atk==null||hp==null)return blocked('法术强化槽位或数值未知');
      benefit = (atk + hp) * count * 0.12;
      if (effect.keyword) benefit += 0.15;
    } else if (effect.kind === 'gain-gold') {
      // 手里的铸币：一枚铸币按本模块既有的 0.12/金 计价（BG28_810 的单枚铸币同价），
      // 数量必须来自已绑定档位或实时槽位；未知就不估，也不给固定加分。
      const amount = Number.isInteger(effect.amount) ? effect.amount : null;
      if (amount == null || amount <= 0 || amount > 10) return blocked('铸币数量未知');
      benefit = amount * 0.12;
    } else if (effect.kind === 'set-armor') {
      if (!Number.isFinite(ctx.rawHealth) || !Number.isFinite(ctx.armor))
        return blocked('当前护甲或生命值未知');
      const gained = Math.max(0, effect.armor - ctx.armor);
      const effectiveHealth = ctx.rawHealth + ctx.armor;
      benefit = gained * (effectiveHealth <= 10 ? 0.4 : effectiveHealth <= 20 ? 0.17 : 0.06);
    } else if(effect.kind==='tribe-current-minions-stats'){
      const recipients=selection.audit.ownedCurrentRecipients;
      if(!Array.isArray(recipients)||!recipients.length)return blocked('自然祝福当前已拥有受益集合未知');
      // These are current owned gains. Shop recipients remain unowned and
      // this spell does not establish a future-refresh aura.
      benefit=recipients.reduce((n,r)=>n+(r.attack+r.health)*.12,0);
    } else if (effect.kind === 'tribe-tavern-stats') {
      const selected = selection.audit.candidates.find(c => c.race === selection.audit.selectedRace);
      // Permanent shop growth is useful with an existing matching tribe;
      // merely seeing a tribe in Bob's shop is not a commitment to buy it.
      if (!selected || selected.boardCount < 2) return blocked('酒馆种族强化尚无稳定受益阵容');
      benefit = selected.boardCount * 0.25;
    } else if (effect.kind === 'generate-minion-by-tribe') {
      if (ctx.hand.length >= (ctx.handMax ?? 10)) return blocked('手牌已满，无法购买生成随从法术');
      benefit = 0.65;
    } else if (effect.kind === 'generate-fixed-tier-minion') {
      if (ctx.hand.length >= (ctx.handMax ?? 10)) return blocked('手牌已满，无法购买生成随从法术');
      const hasOpenSlot = ctx.board.length < (ctx.boardMax ?? 7);
      benefit = hasOpenSlot && (ctx.round || 1) <= 6 ? 0.58 : 0.30;
    } else if (effect.kind === 'generate-majority-minion') {
      if (ctx.hand.length >= (ctx.handMax ?? 10)) return blocked('手牌已满，无法购买生成随从法术');
      if (!previewOwnedCast(entity, ctx, brain, profile)?.acquisition) return blocked('多数类型尚未核实');
      benefit = 0.58;
    } else if (effect.kind === 'generate-baller-pair') {
      if (ctx.hand.length >= (ctx.handMax ?? 10)) return blocked('手牌已满，无法购买元素球法术');
      if (!previewOwnedCast(entity, ctx, brain, profile)?.acquisition) return blocked('元素球生成来源或手牌空间尚未核实');
      benefit = 0.78;
    } else if (effect.kind === 'tavern-half-stats') {
      if (!ctx.board.some(e => e.id === selection.target)) return blocked('奥术吸收目标不在己方场上');
      const gain = selection.audit?.gain;
      if (!gain || !Number.isFinite(gain.attack) || !Number.isFinite(gain.health))
        return blocked('奥术吸收的实时属性收益未知');
      benefit = (gain.attack + gain.health) * 0.12;
    } else if (effect.kind === 'consume-tavern-minions') {
      const tavern = ctx.shop.filter(e => e.tags && e.tags.CARDTYPE === 'MINION'
        && Number.isFinite(e.tags.ATK) && Number.isFinite(e.tags.HEALTH));
      if (!tavern.length) return blocked('酒馆里没有可吞食的随从');
      const foodFloor=tavern.map(e=>e.tags.ATK+e.tags.HEALTH).sort((a,b)=>a-b)
        .slice(0,Math.min(effect.count||1,tavern.length)).reduce((sum,n)=>sum+n,0);
      // The hand candidate resolves every current meal combination through
      // the shared SDK. Purchase only prices guaranteed food; no fixed bonus for unknown keywords.
      benefit=foodFloor*0.12;
    } else if (effect.kind === 'destroy-and-tribe-stat-buff') {
      const target = ctx.board.find(e => e.id === selection.target);
      const recipients = ctx.board.filter(e => e.id !== selection.target && brain.races(e.cardId).includes(effect.race));
      const lostBody = target ? (target.tags.ATK || 0) + (target.tags.HEALTH || 0) : Infinity;
      benefit = ((effect.attack || 0) * recipients.length - lostBody) * 0.12;
    } else if (effect.kind === 'evolve-preserve-stats') {
      // The new identity is unobserved. Price a free use without treating
      // the random form as guaranteed purchase value.
      if (cost > 0) return blocked('随机变形尚不足以证明购买价值');
      benefit = 0.22;
    } else {
      return blocked('法术尚未登记可评估的购买收益');
    }
  } else if (entity.cardId === 'BG28_810' && brain.experiment?.resourceSpellValue !== false) {
    if (card?.set !== 'Battlegrounds' || card?.type !== 'Battleground_spell'
      || card.isBaconPool !== true || card.isCoin !== true
      || String(card.text || '').replace(/\s/g, '') !== '获得1枚铸币。')
      return blocked('酒馆币当前牌文和入池状态未核实');
    // Price a held/discounted coin as one resource, not as minion stats.
    // Casting remains an observation boundary: no unseen spell triggers or
    // post-cast gold balance are projected into another spending commitment.
    benefit = 0.12;
  } else if (entity.cardId === 'BG28_521t') {
    if (!require('./hand-known-spells').definitionBound(entity,brain))
      return blocked('补贴铸币尚未在手牌核实');
    benefit = 0.12;
  } else if (entity.cardId === 'BG28_521') {
    // Planar Telescope only promises a discover from the most represented
    // friendly minion type. A tied majority and the offered card stay unknown;
    // neither is projected into the current combat before the choice resolves.
    if (card?.isBaconPool !== true
      || card.text !== '<b>发现</b>一个你的多数随从的类型的随从。')
      return blocked('位面望远镜当前牌文或入池状态未核实');
    if (!ctx.board.some(unit => brain.races(unit.cardId).some(race => race !== 'ALL')))
      return blocked('场上没有可确认的随从类型');
    if (ctx.hand.length >= (ctx.handMax??10)) return blocked('手牌已满，无法先购买望远镜');
    benefit = 0.65; // one unknown minion in hand, not guaranteed board stats
  } else if (entity.cardId === 'BG31_881') {
    // Time Management: current card data gives the immediate choice +2/+2.
    if (!ctx.board.length) return blocked('全体强化没有受益随从');
    const tags = card && card.tags;
    if (!tags || !Number.isFinite(tags.TAG_SCRIPT_DATA_NUM_1) || !Number.isFinite(tags.TAG_SCRIPT_DATA_NUM_2)) return blocked('时间管理的当前强化数值未知');
    benefit = ctx.board.length * (tags.TAG_SCRIPT_DATA_NUM_1 + tags.TAG_SCRIPT_DATA_NUM_2) * 0.12;
  } else {
    const tags = card && card.otherTags || [];
    if (!card || tags.some(t => /TARGET/.test(t)) || (card.mechanics || []).includes('CHOOSE_ONE')) return blocked('未登记法术的目标或抉择收益');
    const impact = brain.stats ? brain.stats.cardImpact(entity.cardId, ctx.round) : null;
    if (!Number.isFinite(impact) || impact <= 0) return blocked('法术缺少可用的效果收益或统计');
    benefit = Math.min(1.2, impact * 2);
  }
  // Price only deterministic, observed self-growth. Deity stats are recorded
  // as a separate resource; awakening and combat conversion remain unknown.
  let observedTriggerStatGain = 0;
  if (brain.experiment?.deityGrowth !== false && profile?.effect) {
    const targets = noMinionTarget(profile)
      ? [] : ctx.board.map(e => e.id);
    const pick = select(targets);
    if (pick.supported) {
      const sourceZone=(ctx.hand||[]).some(e=>e.id===entity.id&&e.cardId===entity.cardId)?'hand':
        (ctx.shop||[]).some(e=>e.id===entity.id&&e.cardId===entity.cardId)?'shop':null;
      const forecast=ownedCastPreview??(sourceZone&&require('./growth-macros').describeSpellGrowth({...ctx,cards:brain.cards,spell:entity,
        effect:pick.profile.effect,targetId:pick.target,sourceZone,cardFor:id=>brain.card(id),
        terrorGrowth:brain.experiment?.terrorGrowth!==false,azeriteShopGrowth:brain.experiment?.azeriteShopGrowth!==false,
        deityGrowth:brain.experiment?.deityGrowth!==false}));
      if (forecast?.status === 'deterministic') observedTriggerStatGain = forecast.events
        .filter(e => ['mindflayer-tavern-cast', 'terror-tavern-cast'].includes(e.trigger))
        .reduce((n, e) => n + e.attack + e.health, 0);
      if(!ownedCallbacksPriced)benefit += observedTriggerStatGain * 0.12;
    }
  }
  const scheduled=profile?.effect?.kind==='schedule-gold',threshold=scheduled?0:0.05,
    value = benefit - (cost+futureAcquisitionCost) * (scheduled?0.1:0.12);
  return { worth: value > threshold, value,goldPaymentValue:cost*(scheduled?0.1:0.12),...(purchaseScope?{purchaseScope}:{}),
    ...(randomShopBuffOption?{randomShopBuffOption}:{}),
    ...(futureAcquisitionCost?{futureAcquisitionCost}:{}),
    ...(observedTriggerStatGain ? { observedTriggerStatGain } : {}),
    reason: value > threshold ? entity.cardId === 'BG34_444'
      ? '未来刷新随机强化与回合末复制均须实际到账后重算'
      : entity.cardId === 'BG24_Reward_719t'
      ? '临时变为金色；确认目标形态后重算本回合操作'
      : entity.cardId === 'BG28_521'
      ? '发现当前多数随从类型的一张未知随从'
      : entity.cardId === 'BG28_810'
        ? '酒馆币可兑换1枚铸币，当前购入费用低于兑换值'
      : entity.cardId === 'BG30_804'
        ? '变形当前合法随从并保留其当前属性值，实际形态到账后重算'
        : '法术能提供当前阵容收益'
      : '法术收益不足以抵消费用',
    ...(entity.cardId === 'BG28_521' ? { unknown: ['发现结果与多数类型并列情形'] } : {}),
    ...(entity.cardId === 'BG30_804' ? { unknown: ['随机变形后的能力和种族'] } : {}), cost };
}

module.exports = { assessSpellPurchase, runtimeBuff, previewOwnedCast };
