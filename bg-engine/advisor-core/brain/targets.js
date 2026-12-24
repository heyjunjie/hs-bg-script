'use strict';

// Exact-card profiles only. Unknown targeted effects must not inherit a
// generic "strongest friendly minion" rule: their effect may be destructive.
const { EFFECT_PROFILES, effectProfile, withObservedBuffAmounts } = require('../data/effects');
const routeTactics = require('./route-tactics');
const TARGET_PROFILES = EFFECT_PROFILES;
const automaticBoardTargets=profile=>['friendly-board-buff','all-friendly-native-repeat'].includes(profile?.targetPolicy);
const noMinionTarget=profile=>profile?.targetType==='none'||automaticBoardTargets(profile);

function chooseTarget({ cardId, sourceEntity = null, sourcePurchaseCost = null, targets, ctx, brain, keepValue = null }) {
  // Sorting and audit inspect the same immutable carriers. Reuse only within
  // this call: a new observed or projected state always evaluates afresh.
  const keepValues=new Map();let sharedKeep=null;
  const keep=entity=>{
    if(!keepValues.has(entity)){
      if(keepValue)keepValues.set(entity,keepValue(entity));
      else{
        if(!sharedKeep&&typeof brain?.evaluationContext==='function'&&Array.isArray(ctx?.board)){
          const evalCtx=brain.evaluationContext(ctx);
          sharedKeep={context:evalCtx,current:require('./board-value').evaluateBoardValue(ctx.board,evalCtx)};
        }
        keepValues.set(entity,sharedKeep?brain.boardKeepValue(entity,ctx,sharedKeep):brain.boardKeepValue(entity,ctx));
      }
    }
    return keepValues.get(entity);
  };
  if (['EBG_Spell_014', 'BG35_911', 'BG32_337'].includes(cardId)
    && (!brain.cards || typeof brain.cards.getCard !== 'function')) {
    return { target: null, supported: false, reason: `${cardId} 缺少当前规则库，暂不执行` };
  }
  let profile = withObservedBuffAmounts(effectProfile(cardId, brain.cards), sourceEntity);
  profile=require('./tavern-spell-primary').withCurrentTier(profile,ctx);
  if(profile?.targetPolicy==='current-stat-assignment')return require('./stat-assignment-primary').chooseTarget({sourceEntity,targets:targets||[],ctx,brain,profile});
  if(profile?.targetPolicy==='self-deity-stats')return {target:null,profile,
    supported:!(targets||[]).length&&profile.executionReady!==false&&require('./deity-state').deityReady(ctx.deity)&&ctx.deity.playerId===ctx.playerId,
    reason:'比较当前已观察的神明资源及在场化身；不创建未唤醒的场面实体'};
  if(cardId==='BG32_337'&&profile?.effect)profile={...profile,effect:require('./keyword-stew').effect(profile.effect,ctx.board)};
  if(profile?.requiresSnapshotModel && brain.experiment?.snapshotSimpleSpells===false)
    return {target:null,supported:false,reason:'当前对照版本关闭了快照简单法术模型'};
  // An unsupported activated ability does not make an ordinary, targetless
  // minion play unsafe when that minion was generated or discovered for free.
  if (profile?.activationOnly && (!targets || targets.length === 0)) return {
    target: null,
    supported: true,
    profile,
    audit: { cardId, policy: 'activation-only-minion-play', targetRequired: false, candidates: [] },
  };
  if (profile && profile.executionReady === false) return {
    target: null,
    supported: false,
    reason: `暂缓执行目标流程未验证的卡牌：${cardId}`,
    audit: { cardId, policy: profile.targetPolicy, executionReady: false, candidates: [] },
  };
  if(profile?.targetPolicy==='self-copy-last-tavern-spell'){
    if((targets||[]).length)return {target:null,supported:false,profile,reason:'星系投影没有定向分支'};
    const r=require('./nobundo-spell-copy').inspect(ctx,sourceEntity,id=>brain.card(id));
    return r.status==='known'?{target:null,supported:true,profile,audit:{cardId,policy:profile.targetPolicy,
      targetRequired:false,lastSpellCardId:r.expected.generatedCardId,scope:'confirmed-identity-only; fresh-receipt-required'}}
      :{target:null,supported:false,profile,reason:r.reason};
  }
  if(profile?.targetPolicy==='friendly-modeled-battlecry-replay'){
    const supported=require('./shudderwock-replay').supportedTargets(ctx,sourceEntity,targets,id=>brain.card(id));
    return supported.length?{target:supported[0],supported:true,profile,audit:{cardId,policy:profile.targetPolicy,
      candidates:supported.map(entityId=>({entityId})),scope:'existing complete primary contracts; actual hero-power Option still required'}}
      :{target:null,supported:false,profile,reason:'没有当前已完整建模的友方战吼目标'};
  }
  if(profile?.targetPolicy==='self-discover-majority-type'){
    const held=sourceEntity?.tags?.ZONE==='HAND'&&sourceEntity.tags.CONTROLLER===ctx.playerId&&ctx.hand.some(e=>e.id===sourceEntity.id&&e.cardId===cardId),
      shop=sourcePurchaseCost!=null&&sourceEntity?.tags?.ZONE==='PLAY'&&sourceEntity.tags.CONTROLLER===ctx.botPlayerId&&ctx.shop.some(e=>e.id===sourceEntity.id&&e.cardId===cardId);
    if((targets||[]).length||!held&&!shop)return {target:null,supported:false,reason:'望远镜当前来源或无目标选项未核实'};
    // Purchase-time feasibility is a forecast, never a bound input action.
    const source={...sourceEntity,tags:{...sourceEntity.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},preview={...ctx,hand:[...ctx.hand.filter(e=>e.id!==source.id),source]},
      selected=require('./minion-acquisition-native').inspect(preview,profile.effect,null,source,id=>brain.card(id));
    return selected.status==='bound'?{target:null,supported:true,profile,audit:{cardId,policy:profile.targetPolicy,selectedRace:selected.race,scope:selected.scope}}
      :{target:null,supported:false,reason:selected.reasons[0]};
  }
  if(profile?.targetPolicy==='self-growing-end-turn-buff'){
    const model=require('./cthun-growth'),runtime=model.runtime(sourceEntity,brain.cards);
    if(!Array.isArray(targets)||targets.length||!runtime||runtime.controller!==ctx.playerId
      ||!model.hasCurrentBoard(ctx.board,runtime.controller))return {
      target:null,supported:false,reason:'古神恩典缺少无目标选项、实时计数或当前友方场面'};
    return {target:null,supported:true,profile,audit:{cardId,policy:profile.targetPolicy,
      targetRequired:false,cost:runtime.cost,repeatCount:runtime.repeats,applications:runtime.applications,
      timing:'end-of-turn',recipient:'server-selected',candidates:[]}};
  }
  if (profile?.targetPolicy === 'secret-choice' && (!targets || targets.length === 0)) return {
    target: null, supported: true, profile,
    audit: { cardId, policy: 'secret-choice', targetRequired: false, candidates: [] },
  };
  if(profile?.targetPolicy==='tavern-steal-health-cost'){
    const rows=ctx.shop.filter(e=>(targets||[]).includes(e.id)).map(entity=>({entity,
      triple:require('./copy-eligibility').copyAcquisition(entity,ctx,brain.cards).completes,
      value:brain.cardValue(entity,ctx)})).sort((a,b)=>Number(b.triple)-Number(a.triple)||b.value-a.value||a.entity.id-b.entity.id);
    return rows.length?{target:rows[0].entity.id,supported:true,profile,
      audit:{policy:profile.targetPolicy,candidates:rows.map(r=>({entityId:r.entity.id,triple:r.triple,value:r.value}))}}
      :{target:null,supported:false,reason:'夜鬼淘金没有当前合法酒馆目标'};
  }
  if (['self-set-armor', 'self-discover-tier-minion', 'self-discover-buddy', 'self-gain-gold',
    'self-schedule-gold', 'self-discount-next-tavern-spell', 'self-generate-hand', 'self-discover-hand',
    'self-random-gold', 'self-shop-buff', 'self-shop-refresh', 'self-random-shop-steal',
    'self-random-board-buff', 'self-steal-whole-shop', 'self-shop-to-spells',
    'self-next-combat-copy', 'self-opponent-shop-refresh',
    'self-next-combat-tier-minion', 'self-increase-gold-cap', 'self-persistent-random-shop-buff',
    'self-generate-coupled-hand', 'self-pending-combat-spell','self-combat-outcome-income','self-discover-hero-power',
    'self-buried-treasure', 'self-find-triple', 'self-unlock-zerg-tier',
    'self-flight-route-choice','self-invocation-choice','current-shop-minions'].includes(profile?.targetPolicy)
    && (!targets || targets.length === 0)) return {
    target: null, supported: true, profile,
    audit: { cardId, policy: profile.targetPolicy, targetRequired: false, candidates: [] },
  };
  if (!targets || targets.length === 0) {
    if (automaticBoardTargets(profile)) {
      const boardCount = ctx.board.length;
      if (!boardCount) return {
        target: null,
        supported: false,
        reason: '场上没有随从，无法获得全体强化收益',
        audit: { cardId, policy: profile.targetPolicy, targetRequired: false, affectedMinions: 0, candidates: [] },
      };
      return {
        target: null,
        supported: true,
        profile,
        audit: { cardId, policy: profile.targetPolicy, targetRequired: false, affectedMinions: boardCount, candidates: [] },
      };
    }
    if (profile) return {
      target: null,
      supported: false,
      reason: `当前没有合法目标：${cardId}`,
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    return {
      target: null,
      supported: true,
      audit: { cardId, policy: 'not-required', targetRequired: false, candidates: [] },
    };
  }
  if (!profile) return { target: null, supported: false, reason: `未登记定向效果：${cardId || '未知卡牌'}` };
  // 四张"手中已知效果"法术必须在定义绑定成功后才能被选中：缺卡库或
  // cardId/dbfId/type/set/正文不匹配时 registeredEffectProfile 会把
  // executionReady 置 false，这里直接拒绝，避免 legacy/估值路径拿着未校验的
  // profile 出手。只作用于这四个入口，不改任何历史 profile。
  if (require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[cardId] && profile.executionReady === false)
    return { target: null, supported: false,
      reason: `卡牌定义未绑定，不能作为可执行效果：${cardId}`,
      audit: { cardId, policy: profile.targetPolicy, blockedReason: profile.blockedReason ?? null,
        missingFields: profile.missingFields ?? [] } };
  if (profile.targetPolicy === 'live-minion-original-copy') return {
    ...require('./mirroring-lens').chooseLensTarget({ targets, ctx, brain }), profile };
  if (profile.targetPolicy === 'arcane-observed-card-replacement') return {
    ...require('./arcane-alteration').chooseArcaneTarget({ targets, ctx, brain }), profile };
  if (['friendly-temporary-golden','friendly-permanent-golden'].includes(profile.targetPolicy)) return {
    ...require('./golden-hammer').chooseGoldenHammerTarget({ targets, ctx, brain,sourceCardId:cardId }), profile };
  if (profile.targetPolicy === 'friendly-health-multiplier') return {
    ...require('./bouncer-prize').chooseBouncerTarget({ targets, ctx, brain }), profile };
  if(profile.targetPolicy==='friendly-copy-current'){
    if(brain.experiment?.knownMinionCopies===false)return {target:null,supported:false,
      reason:'已关闭已建模随从复制策略'};
    const {forecastFriendlyCopy}=require('./minion-copy');
    // A temporary played identity is enough to validate each friendly source;
    // it never becomes a game option or an executable projected action.
    const source={id:-1,cardId,tags:{CARDTYPE:'MINION',CONTROLLER:ctx.board[0]?.tags?.CONTROLLER}};
    // Admission owns current legality/modelability. The planner compares the
    // copied text, body, slot and any preceding sale in the same terminal unit.
    const candidates=ctx.board.filter(e=>targets.includes(e.id)&&forecastFriendlyCopy(source,e))
      .map(e=>({entity:e,value:keep(e)}))
      .sort((a,b)=>(Number.isFinite(b.value)?b.value:0)-(Number.isFinite(a.value)?a.value:0)||a.entity.id-b.entity.id);
    if(!candidates.length)return {target:null,supported:false,reason:'没有属性已知的合法友方复制目标'};
    return {target:candidates[0].entity.id,supported:true,profile,
      audit:{cardId,policy:profile.targetPolicy,selectedTarget:candidates[0].entity.id,
        candidates:candidates.map(({entity,value})=>({entityId:entity.id,cardId:entity.cardId,
          attack:entity.tags.ATK,health:entity.tags.HEALTH,copyValue:value})),
        boundary:'copied-form-then-fresh-options'}};
  }
  if (profile.targetPolicy === 'friendly-undead-sacrifice'
    || profile.targetPolicy === 'friendly-remove-for-discover') {
    if (ctx.hand.length >= (ctx.handMax??10) || profile.targetPolicy==='friendly-undead-sacrifice'&&ctx.board.length < 2) return {
      target: null, supported: false, reason: '手牌已满或战队过薄，暂不移除友方随从',
    };
    const undead = profile.targetPolicy === 'friendly-undead-sacrifice';
    const candidates = ctx.board.filter(entity => {
      if (!targets.includes(entity.id) || entity.tags?.CARDTYPE !== 'MINION') return false;
      if (undead) {
        const effective=require('../data/current-effective-races').read(entity,ctx,id=>brain.card(id));
        if(!effective?.races.some(r=>['UNDEAD','ALL'].includes(r)))return false;
      }
      const tier = Number(entity.tags?.TECH_LEVEL || brain.card(entity.cardId)?.techLevel);
      return undead || Number.isFinite(tier) && tier >= 1;
    }).map(entity => ({ entity, loss: keep(entity) }))
      .filter(row => Number.isFinite(row.loss) && (!undead || row.loss <= 3))
      .sort((a, b) => a.loss - b.loss || a.entity.id - b.entity.id);
    if (!candidates.length) return {
      target: null, supported: false, reason: '没有可牺牲的低保留价值合法随从',
    };
    return { target: candidates[0].entity.id, supported: true, profile,
      audit: { cardId, policy: profile.targetPolicy,
        selectedTarget: candidates[0].entity.id, lossValue: candidates[0].loss,
        candidates: candidates.map(row => ({ entityId: row.entity.id,
          cardId: row.entity.cardId, lossValue: row.loss })) } };
  }
  if (profile.targetPolicy === 'tavern-minion-to-hand-two-stats') {
    if (ctx.hand.length >= (ctx.handMax??10)) return { target: null, supported: false,
      reason: '手牌已满，无法从酒馆获取随从' };
    const candidates = ctx.shop.filter(entity => targets.includes(entity.id)
      && entity.tags?.CARDTYPE === 'MINION').map(entity => ({ entity,
        value: brain.cardValue({...entity,tags:{...entity.tags,ATK:2,HEALTH:2,DAMAGE:0}}, ctx),
        // Converting a giant Tavern minion to 2/2 erases the stats that made
        // it valuable. Prefer its printed engine, tribe or triple value.
        lostStats: Math.max(0, Number(entity.tags?.ATK || 2)-2)
          + Math.max(0, Number(entity.tags?.HEALTH || 2)-2),
      })).sort((a,b) => b.value-a.value
        || a.entity.id-b.entity.id);
    if (!candidates.length) return { target: null, supported: false,
      reason: '没有合法的酒馆随从可置入手牌' };
    return { target: candidates[0].entity.id, supported: true, profile,
      audit: { cardId, policy: profile.targetPolicy,
        selectedTarget: candidates[0].entity.id,
        candidates: candidates.map(x => ({ entityId:x.entity.id, cardId:x.entity.cardId,
          cardValue:Number(x.value.toFixed(2)), lostStats:x.lostStats })) } };
  }
  if (profile.targetPolicy === 'tavern-projectile') {
    const candidates = ctx.shop.filter(entity => targets.includes(entity.id)
      && entity.tags?.CARDTYPE === 'MINION')
      .map(entity => {
        const value = brain.cardValue(entity, ctx);
        return { entity, attack: Number(entity.tags.ATK),
          lostShopValue: Number.isFinite(value) ? Math.max(0, value) : 0 };
      })
      .sort((a, b) => (b.attack - 2 * b.lostShopValue) - (a.attack - 2 * a.lostShopValue)
        || a.entity.id - b.entity.id);
    if (!candidates.length) return {
      target: null, supported: false, reason: '子弹上膛没有合法酒馆随从目标',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    return { target: candidates[0].entity.id, supported: true, profile,
      audit: { cardId, policy: profile.targetPolicy, selectedTarget: candidates[0].entity.id,
        candidates: candidates.map(candidate => ({ entityId: candidate.entity.id,
          cardId: candidate.entity.cardId, attack: candidate.attack,
          lostShopValue: Number(candidate.lostShopValue.toFixed(2)) })) } };
  }
  if (profile.targetPolicy === 'friendly-low-tier-golden') {
    const { goldenPair } = require('./golden-hammer');
    const candidates = ctx.board.flatMap(entity => {
      if (!targets.includes(entity.id) || entity.tags?.CONTROLLER !== ctx.playerId) return [];
      const pair = goldenPair(entity, brain.cards);
      const tier = entity.tags.TECH_LEVEL ?? pair?.normal.techLevel;
      if (!pair || !Number.isInteger(tier) || tier < 1 || tier > profile.effect.maxTier) return [];
      return [{ entity, tier, goldenCardId: pair.golden.id, keepValue: keep(entity), cardValue: brain.cardValue(entity, ctx) }];
    }).sort((a, b) => b.cardValue - a.cardValue || b.keepValue - a.keepValue
      || b.tier - a.tier || a.entity.id - b.entity.id);
    if (!candidates.length) return {
      target: null,
      supported: false,
      reason: '大地母亲之眼没有合法的4级以下普通友方随从目标',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    return {
      target: candidates[0].entity.id,
      supported: true,
      profile,
      goldenExpected: { targetEntityId: candidates[0].entity.id, targetCardId: candidates[0].entity.cardId,
        goldenCardId: candidates[0].goldenCardId, duration: 'permanent' },
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: candidates[0].entity.id,
        candidates: candidates.map(candidate => ({
          entityId: candidate.entity.id,
          cardId: candidate.entity.cardId,
          goldenCardId: candidate.goldenCardId,
          tier: candidate.tier,
          keepValue: Number(candidate.keepValue.toFixed(2)),
          cardValue: Number(candidate.cardValue.toFixed(2)),
        })),
      },
    };
  }
  if (profile.targetPolicy === 'stable-evolution-current-target')
    return require('./stable-evolution').chooseTarget({ targets, ctx, brain, profile, keep });
  if (profile.targetPolicy === 'friendly-blood-gem-consolidate') {
    const spellPurchasePrice=sourceEntity?.tags?.ZONE==='PLAY'&&sourceEntity?.tags?.CONTROLLER===ctx.botPlayerId
      ?sourcePurchaseCost:0;
    const heldSource=sourceEntity?.tags?.ZONE==='HAND'&&sourceEntity.tags.CONTROLLER===ctx.playerId
      &&ctx.hand?.some(e=>e.id===sourceEntity.id&&e.cardId===sourceEntity.cardId);
    const handAfterCast=(ctx.hand?.length??10)-(heldSource?1:0);
    const handMax=Number.isInteger(ctx.handMax)&&ctx.handMax>0?ctx.handMax:10;
    const shopEligible=profile.targetType==='live-board-or-tavern-minion' && brain.experiment?.gemShopTargets!==false
      && Number.isFinite(ctx.gold) && Number.isFinite(ctx.buyCost) && Number.isFinite(spellPurchasePrice)
      && ctx.buyCost>=0 && spellPurchasePrice>=0 && ctx.gold>=ctx.buyCost+spellPurchasePrice
      && handAfterCast<handMax && Number.isInteger(ctx.botPlayerId);
    const shop=shopEligible?(ctx.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION'
      &&e.tags?.CONTROLLER===ctx.botPlayerId&&e.tags?.ZONE==='PLAY'):[];
    const legal = [...ctx.board,...shop].filter(entity => targets.includes(entity.id));
    if (!legal.length) return {
      target: null,
      supported: false,
      reason: '查抄宝石没有合法的己方目标或可购买的商店目标',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    const board = ctx.board.slice().sort((a, b) =>
      Number(a.tags?.ZONE_POSITION || 0) - Number(b.tags?.ZONE_POSITION || 0));
    const gems = entity => {
      const enchants = ctx.bloodGemEnchantments?.get(entity.id) ?? entity.enchantments;
      if (!Array.isArray(enchants)) return null;
      // BG20_GEMe is the cast marker; e2 is the live cumulative stat ledger.
      const ledger = enchants.filter(e => e.cardId === 'BG20_GEMe2');
      if (ledger.some(e => !Number.isFinite(e.tagScriptDataNum1)
        || !Number.isFinite(e.tagScriptDataNum2))) return null;
      return ledger.reduce((v, e) => ({ attack:v.attack + e.tagScriptDataNum1,
        health:v.health + e.tagScriptDataNum2 }), { attack:0, health:0 });
    };
    const candidates = legal.map(entity => {
      const scope=ctx.board.some(e=>e.id===entity.id)?'board':'shop';
      const row=scope==='board'?board:(ctx.shop||[]).slice().sort((a,b)=>Number(a.tags?.ZONE_POSITION||0)-Number(b.tags?.ZONE_POSITION||0));
      const index = row.findIndex(e => e.id === entity.id);
      const donors = [row[index - 1], row[index + 1]].filter(e=>e?.tags?.CARDTYPE==='MINION');
      const donorGems = donors.map(gems);
      const known = donorGems.every(Boolean);
      const transferAttack = known ? donorGems.reduce((s,g) => s + g.attack,0) : null;
      const transferHealth = known ? donorGems.reduce((s,g) => s + g.health,0) : null;
      const ownGems = gems(entity);
      // Existing gems must not bias the recipient towards the richest donor.
      const intrinsic = ownGems ? { ...entity, tags:{ ...entity.tags,
        ATK:Math.max(0,Number(entity.tags?.ATK || 0)-ownGems.attack),
        HEALTH:Math.max(1,Number(entity.tags?.HEALTH || 1)-ownGems.health) } } : entity;
      const keepValue = keep(intrinsic);
      const keywordPremium = unit => (unit.tags?.DIVINE_SHIELD ? 0.5 : 0)
        + (unit.tags?.WINDFURY ? 0.25 : 0);
      const donorPremiumLoss = known ? scope==='shop'?0:donors.reduce((sum, donor, i) => sum
        + (donorGems[i].attack + donorGems[i].health)*keywordPremium(donor),0) : null;
      return { entity, scope, keepValue:keepValue-(scope==='shop'?ctx.buyCost:0), transferAttack, transferHealth,
        donorIds:donors.map(e=>e.id), donorPremiumLoss,
        // Redistribution creates no stats. Price keyword opportunity cost;
        // a small consolidation preference is only a heuristic tie breaker.
        transferValue:known ? (transferAttack+transferHealth)
          *(0.1+keywordPremium(entity))-donorPremiumLoss : null };
    }).sort((a,b) => (b.transferValue ?? 0)-(a.transferValue ?? 0)
      || b.keepValue-a.keepValue || a.entity.id-b.entity.id);
    const gemNode={...ctx,board:ctx.board.map(e=>({...e,enchantments:ctx.bloodGemEnchantments?.get(e.id)??e.enchantments})),
      shop:(ctx.shop||[]).map(e=>({...e,enchantments:ctx.bloodGemEnchantments?.get(e.id)??e.enchantments}))};
    const transfer=brain.experiment?.gemTransferModel===false?null:
      require('./gem-transfer-model').forecastGemTransfer(gemNode,sourceEntity,candidates[0].entity.id,id=>brain.card?.(id));
    return {
      target: candidates[0].entity.id,
      supported: true,
      profile,
      ...(transfer?.status==='deterministic'?{gemTransferExpected:transfer.expected}:{}),
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: candidates[0].entity.id,
        selectedScope:candidates[0].scope,futureAcquisition:candidates[0].scope==='shop',
        transferModel:transfer?{status:transfer.status,reasons:transfer.reasons||[]}:null,
        unknown: candidates.some(c=>c.transferValue === null)
          ? ['adjacent-blood-gem-totals'] : [],
        candidates: candidates.map(candidate => ({
          entityId: candidate.entity.id,
          cardId: candidate.entity.cardId, scope:candidate.scope,
          keepValue: Number(candidate.keepValue.toFixed(2)),
          donorIds: candidate.donorIds,
          transferAttack: candidate.transferAttack,
          transferHealth: candidate.transferHealth,
          transferValue: candidate.transferValue,
          donorPremiumLoss: candidate.donorPremiumLoss,
        })),
      },
    };
  }
  const tactic = routeTactics.forBrain(brain, ctx);
  const rebornBonus = entity => (tactic?.targetPolicy?.rebornTargets?.length && routeTactics.matchesCardId(entity, tactic.targetPolicy.rebornTargets)) ? 12 : 0;
  if (profile.targetPolicy === 'friendly-reborn') {
    const candidates = ctx.board
      .filter(entity => targets.includes(entity.id) && !(entity.tags && entity.tags.REBORN))
      .sort((a, b) => (keep(b) + rebornBonus(b)) - (keep(a) + rebornBonus(a))
        || Number(b.tags && b.tags.ATK || 0) - Number(a.tags && a.tags.ATK || 0));
    if (!candidates.length) return {
      target: null,
      supported: false,
      reason: '己方没有可获得复生的场上随从',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    return {
      target: candidates[0].id,
      supported: true,
      profile,
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: candidates[0].id,
        candidates: candidates.map(entity => ({
          entityId: entity.id,
          cardId: entity.cardId,
          keepValue: Number(keep(entity).toFixed(2)),
          attack: Number(entity.tags && entity.tags.ATK || 0),
        })),
      },
    };
  }
  if (profile.targetPolicy === 'friendly-divine-shield') {
    const candidates = ctx.board.filter(entity => targets.includes(entity.id)
      && !entity.tags?.DIVINE_SHIELD)
      .sort((a,b) => keep(b)-keep(a)
        || Number(b.tags?.ATK||0)-Number(a.tags?.ATK||0));
    if (!candidates.length) return { target: null, supported: false,
      reason: '没有尚未拥有圣盾的合法友方随从' };
    return { target: candidates[0].id, supported: true, profile,
      audit: { cardId, policy: profile.targetPolicy, selectedTarget: candidates[0].id,
        candidates: candidates.map(entity => ({ entityId: entity.id, cardId: entity.cardId })) } };
  }
  if (profile.targetPolicy === 'friendly-copy-once' || profile.targetPolicy === 'friendly-golden-once') {
    if (profile.targetPolicy === 'friendly-copy-once' && ctx.board.length >= 7)
      return { target: null, supported: false, reason: '战队已满，不能召唤技能复制' };
    const candidates = ctx.board.filter(entity => targets.includes(entity.id)
      && entity.tags?.CARDTYPE === 'MINION'
      && (profile.targetPolicy !== 'friendly-golden-once'
        || !/_G$/.test(entity.cardId) && Number(entity.tags.PREMIUM)!==1))
      .sort((a,b) => keep(b)-keep(a)
        || Number(b.tags?.ATK||0)-Number(a.tags?.ATK||0));
    if (!candidates.length) return { target: null, supported: false,
      reason: '没有合法且值得复制或变金色的友方随从' };
    return { target: candidates[0].id, supported: true, profile,
      audit: { cardId, policy: profile.targetPolicy, selectedTarget: candidates[0].id,
        candidates: candidates.map(entity => ({ entityId: entity.id, cardId: entity.cardId })) } };
  }
  if (profile.targetPolicy === 'friendly-beast-reborn-buff') {
    const candidates = ctx.board.filter(entity => targets.includes(entity.id)
      && entity.tags?.CARDTYPE === 'MINION'
      && brain.races(entity.cardId).includes('BEAST')
      && !entity.tags.REBORN)
      .sort((a, b) => (keep(b) + rebornBonus(b)) - (keep(a) + rebornBonus(a))
        || Number(b.tags.ATK || 0) - Number(a.tags.ATK || 0));
    if (!candidates.length) return {
      target: null,
      supported: false,
      reason: '蛇首之杖没有尚未复生的合法己方野兽目标',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    return {
      target: candidates[0].id,
      supported: true,
      profile,
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: candidates[0].id,
        candidates: candidates.map(entity => ({ entityId: entity.id, cardId: entity.cardId,
          keepValue: Number(keep(entity).toFixed(2)) })),
      },
    };
  }
  if (profile.targetPolicy === 'tavern-lock') {
    if (ctx.hand.length >= (ctx.handMax??10)) return {
      target: null,
      supported: false,
      reason: '手牌已满，不能锁定商店卡牌',
      audit: { cardId, policy: profile.targetPolicy, handSize: ctx.hand.length, candidates: [] },
    };
    const candidates = ctx.shop
      .filter(entity => targets.includes(entity.id))
      .map(entity => ({
        entity,
        value: brain.cardValue(entity, ctx),
        cardType: entity.tags && entity.tags.CARDTYPE,
      }))
      .sort((a, b) => b.value - a.value || a.entity.id - b.entity.id);
    const best = candidates[0];
    const auditCandidates = candidates.map(candidate => ({
      entityId: candidate.entity.id,
      cardId: candidate.entity.cardId,
      cardType: candidate.cardType,
      value: Number(candidate.value.toFixed(2)),
      worthwhile: candidate.value >= profile.minTargetValue,
    }));
    if (!best || !Number.isFinite(best.value)) return {
      target: null,
      supported: false,
      reason: '当前没有可估值的合法锁定目标',
      audit: { cardId, policy: profile.targetPolicy, handSize: ctx.hand.length, minTargetValue: profile.minTargetValue, candidates: auditCandidates },
    };
    return {
      target: best.entity.id,
      supported: true,
      profile,
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: best.entity.id,
        handSize: ctx.hand.length,
        minTargetValue: profile.minTargetValue,
        candidates: auditCandidates,
      },
    };
  }
  if (profile.targetPolicy === 'friendly-demon-swallower'
    || profile.targetPolicy === 'friendly-board-demon-swallower') {
    const source = profile.targetPolicy === 'friendly-board-demon-swallower'
      ? ctx.board : [...ctx.board, ...ctx.hand];
    if (profile.targetPolicy === 'friendly-board-demon-swallower'
      && !ctx.shop.some(entity => entity.tags && entity.tags.CARDTYPE === 'MINION')) return {
      target: null, supported: false, reason: '酒馆里没有可吞食的随从',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    const candidates = source
      .filter(entity => targets.includes(entity.id)
        && entity.tags && entity.tags.CARDTYPE === 'MINION'
        && brain.races(entity.cardId).includes('DEMON'))
      .map(entity => ({
        entity,
        value: ctx.board.includes(entity)
          ? keep(entity)
          : brain.cardValue(entity, ctx),
      }))
      .sort((a, b) => b.value - a.value || a.entity.id - b.entity.id);
    const best = candidates[0];
    if (!best) return {
      target: null,
      supported: false,
      reason: '没有合法的友方恶魔可供吞食法术选择',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    return {
      target: best.entity.id,
      supported: true,
      profile,
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: best.entity.id,
        candidates: candidates.map(candidate => ({
          entityId: candidate.entity.id,
          cardId: candidate.entity.cardId,
          value: Number(candidate.value.toFixed(2)),
        })),
      },
    };
  }
  if (profile.targetPolicy === 'friendly-undead-copy' || profile.targetPolicy === 'friendly-undead-global-buff') {
    const legal = ctx.board.filter(entity => targets.includes(entity.id)
      && brain.races(entity.cardId).includes('UNDEAD'));
    if (!legal.length) return {
      target: null,
      supported: false,
      reason: profile.targetPolicy === 'friendly-undead-copy'
        ? '没有合法的友方亡灵可供变装盗墓贼复制'
        : '没有合法的友方亡灵可供宰割强化',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    const tp = tactic?.targetPolicy;
    const isGlobalUndeadBuff = profile.targetPolicy === 'friendly-undead-global-buff';
    const sortedBoard = isGlobalUndeadBuff && tp?.preferRebornSacrifice
      ? ctx.board.slice().sort((a, b) => Number(a.tags?.ZONE_POSITION || 0) - Number(b.tags?.ZONE_POSITION || 0))
      : null;
    const rightmostEntityId = sortedBoard && sortedBoard.length ? sortedBoard[sortedBoard.length - 1].id : null;
    const sacrificeAdjust = entity => {
      if (!isGlobalUndeadBuff || !tp?.preferRebornSacrifice) return 0;
      if (routeTactics.matchesCardId(entity, tp.neverSacrifice) || entity.id === rightmostEntityId) return 30;
      let adj = 0;
      if (routeTactics.matchesCardId(entity, tp.sacrificeFodder)) adj -= 25;
      if (entity.tags?.REBORN === 1 || entity.tags?.REBORN === true) adj -= 15;
      return adj;
    };
    const candidates = legal.map(entity => ({
      entity,
      keepValue: keep(entity),
      copyValue: profile.targetPolicy === 'friendly-undead-copy' ? brain.cardValue(entity, ctx) : 0,
      adjust: sacrificeAdjust(entity),
    })).sort((a, b) => {
      const aCost = a.keepValue - a.copyValue * 0.35 + a.adjust;
      const bCost = b.keepValue - b.copyValue * 0.35 + b.adjust;
      return aCost - bCost || a.entity.id - b.entity.id;
    });
    const best = candidates[0];
    return {
      target: best.entity.id,
      supported: true,
      profile,
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: best.entity.id,
        candidates: candidates.map(candidate => ({
          entityId: candidate.entity.id,
          cardId: candidate.entity.cardId,
          keepValue: Number(candidate.keepValue.toFixed(2)),
          copyValue: Number(candidate.copyValue.toFixed(2)),
          sacrificeScore: Number((candidate.keepValue - candidate.copyValue * 0.35).toFixed(2)),
        })),
      },
    };
  }
  if(profile.targetPolicy==='tribe-current-minions-buff')return require('./nature-blessing').choose({
    source:sourceEntity,sourcePurchaseCost,targets,ctx,brain,profile});
  if(profile.targetPolicy==='tribe-tavern-buff'&&profile.currentPrimaryDefinitionBound)return require('./eonar-native').choose({
    source:sourceEntity,sourcePurchaseCost,targets,ctx,brain,profile});
  if (profile.targetPolicy === 'tribe-tavern-buff') {
    const boardIds = new Set(ctx.board.map(entity => entity.id));
    const shopIds = new Set(ctx.shop.map(entity => entity.id));
    // A hand minion may be a legal type selector even when the effect only
    // buffs the Tavern. The game-provided target list remains the authority.
    const legalMinions = [...ctx.board, ...ctx.shop, ...ctx.hand]
      .filter(entity => targets.includes(entity.id) && entity.tags && entity.tags.CARDTYPE === 'MINION');
    const byRace = new Map();
    for (const entity of legalMinions) {
      const races = brain.races(entity.cardId).filter(race => race !== 'ALL');
      // A multi-tribe or all-tribe target can map to more than one effect. Skip
      // it so the chosen outcome is deterministic and reviewable.
      if (races.length !== 1) continue;
      const race = races[0];
      const score = byRace.get(race) || { race, target: entity.id, boardCount: 0, shopCount: 0, handCount: 0, shopValue: 0 };
      if (boardIds.has(entity.id)) score.boardCount++;
      if (shopIds.has(entity.id)) {
        score.shopCount++;
        score.shopValue += Math.max(0, brain.cardValue(entity, ctx));
        if (score.target == null || !shopIds.has(score.target)) score.target = entity.id;
      }
      byRace.set(race, score);
    }
    for (const entity of ctx.hand) {
      const races = brain.races(entity.cardId).filter(race => race !== 'ALL');
      if (races.length !== 1 || !byRace.has(races[0])) continue;
      byRace.get(races[0]).handCount++;
    }
    const candidates = [...byRace.values()].map(score => ({
      ...score,
      value: Number((score.shopCount * 2 + score.boardCount * 1.25 + score.handCount * 0.5 + score.shopValue * 0.15).toFixed(2)),
      worthwhile: score.shopCount > 0 || score.boardCount >= 2,
    })).sort((a, b) => b.value - a.value || b.shopCount - a.shopCount || b.boardCount - a.boardCount);
    const best = candidates.find(candidate => candidate.worthwhile);
    if (!best) return {
      target: null,
      supported: false,
      reason: '没有能强化当前商店或已有阵容的单一种族目标',
      audit: { cardId, policy: profile.targetPolicy, candidates },
    };
    return {
      target: best.target,
      supported: true,
      profile,
      audit: { cardId, policy: profile.targetPolicy, selectedRace: best.race, selectedTarget: best.target, candidates },
    };
  }
  if (profile.targetPolicy === 'tribe-generate') {
    const held=sourceEntity?.tags?.ZONE==='HAND'&&sourceEntity.tags.CONTROLLER===ctx.playerId
      &&ctx.hand.some(e=>e.id===(sourceEntity.id??sourceEntity.entityId)&&e.cardId===cardId),handMax=ctx.handMax??10;
    if (ctx.hand.length+(held?0:1)>handMax) return {
      target: null,
      supported: false,
      reason: '接收生成随从前的手牌容量不足',
      audit: { cardId, policy: profile.targetPolicy, handSize: ctx.hand.length, candidates: [] },
    };
    const legalSelectors = [...ctx.board,...ctx.shop].filter(entity => targets.includes(entity.id)
      &&entity.tags?.CARDTYPE==='MINION'&&entity.tags.ZONE==='PLAY'
      &&require('../data/static-race-scope').permits(entity,ctx)
      &&[ctx.playerId,ctx.botPlayerId].includes(entity.tags.CONTROLLER)
      &&brain.races(entity.cardId).length===1&&!brain.races(entity.cardId).includes('ALL'));
    const boardCounts = new Map();
    const handCounts = new Map();
    for (const entity of ctx.board) {
      for (const race of brain.races(entity.cardId).filter(value => value !== 'ALL')) {
        boardCounts.set(race, (boardCounts.get(race) || 0) + 1);
      }
    }
    for (const entity of ctx.hand) {
      if (!entity.tags || entity.tags.CARDTYPE !== 'MINION') continue;
      for (const race of brain.races(entity.cardId).filter(value => value !== 'ALL')) {
        handCounts.set(race, (handCounts.get(race) || 0) + 1);
      }
    }
    const candidates = legalSelectors.flatMap(entity => brain.races(entity.cardId)
      .filter(race => race !== 'ALL')
      .map(race => ({
        entity,
        race,
        boardCount: boardCounts.get(race) || 0,
        handCount: handCounts.get(race) || 0,
        value: brain.cardValue(entity, ctx),
      })))
      .map(candidate => ({
        ...candidate,
        score: candidate.boardCount * 2 + candidate.handCount * 0.75 + Math.max(0, candidate.value) * 0.25,
      }))
      .sort((a, b) => b.score - a.score || b.value - a.value || a.entity.id - b.entity.id || a.race.localeCompare(b.race));
    const best = candidates[0];
    if (!best) return {
      target: null,
      supported: false,
      reason: '当前合法目标中没有可核实的单一种族随从',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    return {
      target: best.entity.id,
      supported: true,
      profile,
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: best.entity.id,
        selectedRace: best.race,
        candidates: candidates.map(candidate => ({
          entityId: candidate.entity.id,
          cardId: candidate.entity.cardId,
          race: candidate.race,
          boardCount: candidate.boardCount,
          handCount: candidate.handCount,
          cardValue: Number(candidate.value.toFixed(2)),
          score: Number(candidate.score.toFixed(2)),
        })),
      },
    };
  }
  if (profile.targetPolicy === 'friendly-health-taunt') {
    const legal = ctx.board.filter(entity => targets.includes(entity.id));
    if (!legal.length) return {
      target: null,
      supported: false,
      reason: '强固没有合法的己方随从目标',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    const withoutTaunt = legal.filter(entity => !(entity.tags && entity.tags.TAUNT));
    const candidates = (withoutTaunt.length ? withoutTaunt : legal)
      .sort((a, b) => keep(b) - keep(a));
    return {
      target: candidates[0].id,
      supported: true,
      profile,
      audit: {
        cardId,
        policy: profile.targetPolicy,
        selectedTarget: candidates[0].id,
        candidates: candidates.map(entity => ({
          entityId: entity.id,
          cardId: entity.cardId,
          keepValue: Number(keep(entity).toFixed(2)),
          health: Number(entity.tags && entity.tags.HEALTH || 0),
          taunt: !!(entity.tags && entity.tags.TAUNT),
        })),
      },
    };
  }
  if (profile.targetPolicy === 'friendly-buff-taunt-toggle') {
    const legalBoard = ctx.board.filter(entity => targets.includes(entity.id) && entity.tags && entity.tags.CARDTYPE === 'MINION');
    const nonTauntBoard = legalBoard.filter(entity => !(entity.tags && entity.tags.TAUNT));
    if (nonTauntBoard.length) {
      nonTauntBoard.sort((a, b) => keep(b) - keep(a));
      return {
        target: nonTauntBoard[0].id,
        supported: true,
        profile,
        audit: {
          cardId,
          policy: profile.targetPolicy,
          selectedTarget: nonTauntBoard[0].id,
          selectedZone: 'board',
          candidates: nonTauntBoard.map(entity => ({
            entityId: entity.id,
            cardId: entity.cardId,
            keepValue: Number(keep(entity).toFixed(2)),
            attack: Number(entity.tags && entity.tags.ATK || 0),
            health: Number(entity.tags && entity.tags.HEALTH || 0),
            taunt: false,
          })),
        },
      };
    }

    // If every board target already has Taunt, avoid stripping it. A safe
    // Tavern target still lets the spell improve a minion we may buy later.
    const nonTauntShop = ctx.shop.filter(entity => targets.includes(entity.id)
      && entity.tags && entity.tags.CARDTYPE === 'MINION'
      && !(entity.tags && entity.tags.TAUNT));
    nonTauntShop.sort((a, b) => brain.cardValue(b, ctx) - brain.cardValue(a, ctx));
    if (nonTauntShop.length) {
      return {
        target: nonTauntShop[0].id,
        supported: true,
        profile,
        audit: {
          cardId,
          policy: profile.targetPolicy,
          selectedTarget: nonTauntShop[0].id,
          selectedZone: 'shop',
          candidates: nonTauntShop.map(entity => ({
            entityId: entity.id,
            cardId: entity.cardId,
            cardValue: Number(brain.cardValue(entity, ctx).toFixed(2)),
            attack: Number(entity.tags && entity.tags.ATK || 0),
            health: Number(entity.tags && entity.tags.HEALTH || 0),
            taunt: false,
          })),
        },
      };
    }

    return {
      target: null,
      supported: false,
      reason: '搞怪裤的合法目标都已有嘲讽，使用会移除嘲讽',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
  }
  if (profile.targetPolicy === 'friendly-attack-buff') {
    const legal = ctx.board.filter(entity => targets.includes(entity.id));
    if (!legal.length) return { target: null, supported: false, reason: '攻击强化没有合法的己方场上随从目标' };
    // Attack helps a durable, low-attack attacker most. Never spend this
    // generated spell on Bob's minions even when the game lists them as legal.
    const score = entity => {
      const tags = entity.tags || {};
      const attack = Number(tags.ATK) || 0;
      const health = Number(tags.HEALTH) || 0;
      return Math.min(30, health) * 0.22 - Math.min(30, attack) * 0.08
        + (tags.WINDFURY ? 1.2 : 0) + (tags.DIVINE_SHIELD ? 1 : 0)
        + (tags.TAUNT ? 0.5 : 0);
    };
    legal.sort((a, b) => score(b) - score(a) || a.id - b.id);
    return { target: legal[0].id, supported: true, profile,
      audit: { cardId, policy: profile.targetPolicy, selectedTarget: legal[0].id,
        candidates: legal.map(entity => ({ entityId: entity.id, cardId: entity.cardId,
          score: Number(score(entity).toFixed(2)) })) } };
  }
  if (profile.targetPolicy === 'friendly-elemental-tavern-half-stats') {
    const shopMinions = ctx.shop.filter(entity => entity.tags?.CARDTYPE === 'MINION');
    if (!shopMinions.length || shopMinions.some(entity => !Number.isFinite(entity.tags.ATK)
      || !Number.isFinite(entity.tags.HEALTH) || entity.tags.HEALTH <= 0)) return {
      target: null, supported: false, reason: '奥术吸收缺少完整的酒馆随从属性',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    const highestHealth = Math.max(...shopMinions.map(entity => entity.tags.HEALTH));
    const sources = shopMinions.filter(entity => entity.tags.HEALTH === highestHealth);
    if (sources.some(entity => Math.floor(entity.tags.ATK/2) !== Math.floor(sources[0].tags.ATK/2))) return {
      target: null, supported: false, reason: '酒馆最高生命值并列且一半攻击收益不同，无法确定奥术吸收收益',
      audit: { cardId, policy: profile.targetPolicy, candidates: [] },
    };
    const gain = { attack: Math.floor(Math.max(0, sources[0].tags.ATK) / 2),
      health: Math.floor(highestHealth / 2) };
    if (gain.attack + gain.health <= 0) return {
      target: null, supported: false, reason: '奥术吸收当前没有可见属性收益',
      audit: { cardId, policy: profile.targetPolicy, gain, candidates: [] },
    };
    const legal = ctx.board.filter(entity => targets.includes(entity.id)
      &&elementalTarget(entity,ctx,id=>brain.card(id)));
    if (!legal.length) return {
      target: null, supported: false, reason: '奥术吸收没有合法的友方场上元素目标',
      audit: { cardId, policy: profile.targetPolicy, gain, candidates: [] },
    };
    const score = entity => keep(entity)
      + (entity.tags?.WINDFURY ? 0.5 : 0) + (entity.tags?.DIVINE_SHIELD ? 0.4 : 0);
    legal.sort((a, b) => score(b) - score(a) || a.id - b.id);
    return { target: legal[0].id, supported: true, profile,
      audit: { cardId, policy: profile.targetPolicy, selectedTarget: legal[0].id,
        sourceHealth: highestHealth, sourceAttack: sources.every(entity=>entity.tags.ATK===sources[0].tags.ATK)?sources[0].tags.ATK:null, gain,
        candidates: legal.map(entity => ({ entityId: entity.id, cardId: entity.cardId,
          score: Number(score(entity).toFixed(2)) })) } };
  }
  if(profile.targetPolicy==='friendly-defender-buff'){
    const candidates=ctx.board.filter(e=>targets.includes(e.id)).filter(e=>e.tags?.TAUNT
      ||!/每当|回合结束|你的其他|在.{0,12}后/.test(brain.card(e.cardId)?.text||''));
    const score=e=>(e.tags?.TAUNT?100:0)+(e.tags?.DIVINE_SHIELD?4:0)
      +(e.tags?.DEATHRATTLE?2:0)+(Number(e.tags?.HEALTH)||0)*0.1;
    candidates.sort((a,b)=>score(b)-score(a)||a.id-b.id);
    return candidates.length?{target:candidates[0].id,supported:true,profile,
      audit:{policy:profile.targetPolicy,candidates:candidates.map(e=>({entityId:e.id,score:score(e)}))}}
      :{target:null,supported:false,reason:'没有合适的承伤目标，避免把持续成长核心变为嘲讽'};
  }
  if (profile.targetPolicy !== 'friendly-buff') return { target: null, supported: false, reason: `不支持的目标策略：${cardId}` };

  const legal = [...ctx.board,...(profile.targetType==='live-board-or-tavern-minion'?ctx.shop||[]:[])]
    .filter(entity => targets.includes(entity.id));
  if (!legal.length) return { target: null, supported: false, reason: '强化牌没有合法的己方随从目标' };

  // Permanent stats are most valuable on a minion already contributing the
  // most to the current board. Use the same investment-aware value as sales.
  //
  // ...but a flat buff is worth more on the minion that will keep scaling than
  // on the one that is merely biggest right now. Putting +3/+3 on a retainer
  // (Teredoss, Poet) compounds through every later combat; putting it on a
  // plain body just makes one bigger plain body. nudge the ranking toward the
  // route's growth terminal when we know which one that is.
  const routeName = (typeof brain.commitmentFor === 'function')
    ? (brain.commitmentFor(ctx) || {}).name : null;
  // Scaled, not fixed: a flat +2 cannot move the choice between a 60-value body
  // and a 35-value retainer, but compounding is proportional to what is already
  // there. 20% (min 2) is enough to break ties toward the terminal without
  // overriding a genuinely dominant body.
  const srcCard = sourceEntity?.cardId
    ? (typeof brain.card === 'function' ? brain.card(sourceEntity.cardId) : brain.cards?.getCard?.(sourceEntity.cardId, false))
    : (typeof brain.card === 'function' ? brain.card(cardId) : brain.cards?.getCard?.(cardId, false));
  const isSpellSource = sourceEntity?.tags?.CARDTYPE === 'BATTLEGROUND_SPELL'
    || sourceEntity?.tags?.CARDTYPE === 'SPELL'
    || srcCard?.type === 'BATTLEGROUND_SPELL'
    || srcCard?.type === 'SPELL'
    || srcCard?.spellSchool === 'SPELLCRAFT'
    || cardId === 'BG20_GEM'
    || profile.kind === 'spell';
  const tp = tactic?.targetPolicy || null;
  const adjPairs = tactic?.positioningConstraints?.adjacentPairs || [];
  const adjBonusIds = new Set();
  if (adjPairs.length && Array.isArray(ctx?.board)) {
    const orderedBoard = ctx.board.slice().sort((a, b) => Number(a.tags?.ZONE_POSITION || 0) - Number(b.tags?.ZONE_POSITION || 0));
    for (let i = 0; i < orderedBoard.length; i++) {
      if (adjPairs.some(p => routeTactics.matchesCardId(orderedBoard[i], [p.anchor]))) {
        if (orderedBoard[i - 1]) adjBonusIds.add(orderedBoard[i - 1].id);
        if (orderedBoard[i + 1]) adjBonusIds.add(orderedBoard[i + 1].id);
      }
    }
  }
  const maxLegalBase = legal.reduce((m, e) => Math.max(m, Number(keep(e)) || 0), 0);
  const buffScore = entity => {
    const base = keep(entity);
    const sem = brain.semanticsOf ? brain.semanticsOf(entity.cardId) : null;
    const role = brain.chainRoleOf ? brain.chainRoleOf(entity.cardId, routeName) : null;
    const eff = (sem && sem.effects) || [];
    let weighted = base;
    if (role === 'scaler' || eff.includes('retain')) weighted += Math.max(2, base * 0.2);
    else if (role === 'compounder' || role === 'multiplier') weighted += Math.max(1, base * 0.05);
    if (tp) {
      if (isSpellSource && routeTactics.matchesCardId(entity, tp.spellTriggerTargets)) {
        weighted += Math.max(40, maxLegalBase * 1.5);
      }
      if (isSpellSource && Array.isArray(tp.spellTargetTribes) && tp.spellTargetTribes.length && typeof brain.races === 'function') {
        const races = brain.races(entity.cardId) || [];
        if (races.some(r => r === 'ALL' || tp.spellTargetTribes.includes(r))) {
          weighted += Math.max(16, maxLegalBase * 0.6);
        }
      }
      if (routeTactics.matchesCardId(entity, tp.preferredCarriers)) {
        weighted += Math.max(6, base * 0.25);
      }
    }
    if (adjBonusIds.has(entity.id)) weighted += 3;
    return { base, weighted, role };
  };
  legal.sort((a, b) => buffScore(b).weighted - buffScore(a).weighted);
  const target=legal[0],effect=profile.effect,conditional=effect?.conditionalKeyword?
    require('../data/current-spellcraft').conditionalPrimary(ctx,effect,sourceEntity,target,id=>brain.cards.getCard(id,false)):null;
  const simpleSnapshot=(profile.currentPrimaryDefinitionBound===true||['card-snapshot-derived-simple-targeted-buff','snapshot-complete-text-stats-and-price'].includes(profile.coverage))
    && (effect?.kind==='stats'||effect?.nativeKeywordPrimary) && ['permanent','until-next-turn'].includes(effect.duration)
    && [effect.attack,effect.health].every(n=>Number.isSafeInteger(n)&&n>=0)
    && typeof target.cardId==='string' && Number.isInteger(target.tags?.CONTROLLER)
    && target.tags?.CARDTYPE==='MINION' && target.tags?.ZONE==='PLAY';
  return { target: target.id, supported: true, profile,
    ...(simpleSnapshot?{targetBuffExpected:{targetEntityId:target.id,targetCardId:target.cardId,
      controller:target.tags.CONTROLLER,attack:effect.attack,health:effect.health,duration:effect.duration,
      ...(effect.spellcraftTier?{spellcraftTier:effect.spellcraftTier}:{}),
      ...(effect.nativeKeywordPrimary?{keyword:effect.keyword,keywords:effect.keywords??[effect.keyword]}:{}),
      ...(target.tags.CONTROLLER===ctx.botPlayerId?{targetZone:'shop'}:{}),
      ...((effect.duration==='until-next-turn'||conditional?.keywordLifetime||effect.nativeKeywordPrimary)&&brain.cards?.getCard?.(cardId,false)?.spellSchool==='SPELLCRAFT'
        ?{spellcraftLifetime:conditional?.keywordLifetime??{...require('../data/current-spellcraft').statLifetime(ctx,sourceEntity,target,id=>brain.cards.getCard(id,false)),
         ...(effect.duration==='permanent'?{duration:'permanent'}:{})}}:{}),
      ...(conditional?{conditionalKeywordExpected:conditional}:{}),
      ...(profile.sourceScriptExpected?{sourceScriptExpected:{...profile.sourceScriptExpected}}:{}),
      basis:'complete-card-snapshot-minimum-gain'}}:{}) };
}

function elementalTarget(entity,ctx,cardFor){
 const effective=require('../data/current-effective-races').read(entity,ctx,cardFor);
 return effective?.races.some(r=>r==='ELEMENTAL'||r==='ALL')?effective:null;
}
function elementalTargetBinding(ctx,action,cardFor){
 if(action.cardId!=='BG35_911')return null;
 const context=require('./spell-runtime-context').stamp(ctx),target=ctx.board.find(e=>e.id===action.target),
  effective=target&&elementalTarget(target,ctx,cardFor);
 if(!context||!target||target.tags.CONTROLLER!==ctx.playerId||target.tags.ZONE!=='PLAY'||target.tags.CARDTYPE!=='MINION'
  ||!effective?.races.some(r=>r==='ELEMENTAL'||r==='ALL'))return null;
 return {schema:'current-elemental-target/v1',context,sourceEntityId:action.entityId,sourceCardId:action.cardId,
  targetEntityId:target.id,targetCardId:target.cardId,races:effective.races,modifier:effective.modifier};
}
function bindElementalTargetCandidate(candidate,ctx,brain){
 if(candidate.action.kind!=='play'||candidate.action.cardId!=='BG35_911')return candidate;
 const previous=candidate.actionForState,valid=candidate.validate,
  bind=node=>{const action=previous?previous(node):candidate.action;if(!action)return null;
   const expected=elementalTargetBinding({...ctx,...node},action,id=>brain.card(id));
   return expected?{...action,targetRaceExpected:expected}:null;
  },initial=bind(ctx);if(!initial)return null;
 return {...candidate,action:initial,actionForState:bind,validate:node=>(!valid||valid(node))&&!!bind(node)};
}
function captureTargetRace(state,action,cardFor){
 const ctx=require('./spell-runtime-context').fromState(state,cardFor);
 return ctx?elementalTargetBinding(ctx,action,cardFor):null;
}
function validateTargetRace(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw);
 return source?.cardId===action.cardId&&source.tags.ZONE==='HAND'&&source.tags.CONTROLLER===action.targetRaceExpected?.context.playerId
  &&require('node:util').isDeepStrictEqual(captureTargetRace(state,action,cardFor),action.targetRaceExpected);
}
function verifyTargetRace(action,before,after){
 const equal=require('node:util').isDeepStrictEqual;
 return equal(before.targetRaceProof,action.targetRaceExpected)&&equal(after.targetRaceProof,action.targetRaceExpected);
}
module.exports = { TARGET_PROFILES, chooseTarget,noMinionTarget,elementalTargetBinding,bindElementalTargetCandidate,captureTargetRace,validateTargetRace,verifyTargetRace };
