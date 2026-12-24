'use strict';
const _reqMagneticEffects = () => require('./magnetic-effects');
const _modUtil = require('node:util');
const _reqMagneticCountGrowth = () => require('./magnetic-count-growth');
const _reqSentinelQuality = () => require('./season15/sentinel-quality');
const _reqInheritedMagnetic = () => require('./inherited-magnetic-end-turn');
const _reqMagneticMission = () => require('./season15/magnetic-mission');

// Magnetic is a placement intent, not a targeted POWER option. The live
// option is an untargeted hand play; placing it left of an owned Mech merges
// it without using another board slot. Opaque text effects end this forecast.
const KEYS = ['TAUNT', 'DIVINE_SHIELD', 'REBORN', 'WINDFURY', 'VENOMOUS', 'POISONOUS', 'STEALTH', 'DEATHRATTLE'];
function projectSentinelQuality(draft,binding,cardFor) {
  const api=require('./sdk-end-turn').sdk(draft),hero={globalInfo:{}};
  _reqSentinelQuality().currentAura(hero,[binding.attack,binding.health],()=>{
    const host=draft.board.find(row=>row.id===binding.hostId);
    const source={cardId:binding.cardId,entityId:binding.sourceId,scriptDataNum2:binding.attack,scriptDataNum3:binding.health};
    return api.mappings[binding.cardId].onBeforeMagnetizeSelf(source,{hero,magnetizeTarget:host});
  });
  require('./activation-model').projectKnownSpellQuality(draft,hero.globalInfo,cardFor);
}

const BOUNDARY = 'magnetic-merge-requires-fresh-state';
const SCOPE = 'current-stats-and-observed-keywords';
const keywords = e => Object.fromEntries(KEYS.map(k => [k, !!e.tags[k]]));
function observedOccupant(e, playerId, zone) {
  const t = e?.tags;
  return Number.isInteger(playerId) && playerId > 0 && !!e?.cardId
    && t?.CONTROLLER === playerId && t.CARDTYPE === 'MINION' && t.ZONE === zone
    && Number.isFinite(t.ATK) && t.ATK >= 0 && Number.isFinite(t.HEALTH) && t.HEALTH > 0
    && !t.DORMANT;
}
function observedMinion(e, playerId, zone) {
  return observedOccupant(e, playerId, zone) && Number(e.tags.DAMAGE || 0) === 0;
}
function hostDamage(e){
  const tags=e?.tags||{};
  if(Object.hasOwn(tags,'DAMAGE'))return Number.isFinite(tags.DAMAGE)&&tags.DAMAGE>=0?tags.DAMAGE:null;
  const live=e?.live,proof=live?.provenance?.['current.damage'];
  return live?.entityId===(e?.id??e?.entityId)&&live?.cardId===e?.cardId&&live?.zone===tags.ZONE
    &&live?.controller===tags.CONTROLLER&&proof?.basis==='complete-visible-entity-zero-default'
    &&live.current?.damage===0?live.current.damage:null;
}
function observedHost(e,playerId){
  const damage=hostDamage(e);
  return observedOccupant(e,playerId,'PLAY')&&damage!==null&&e.tags.HEALTH>damage;
}
function mech(e) {
  return !!e?.tags && (e.tags.BACON_SUBSET_MECH === 1
    || ['CARDRACE','CARDRACE2'].some(k=>['MECH','ALL'].includes(require('../data/current-static-races').normalize(e.tags[k]))));
}
function hostEligibility(entity,{ctx=null,cardFor=null,sourceCardId=null}={}){
 if(ctx&&cardFor){const observed=(ctx.board||[]).find(e=>e.id===entity.id&&e.cardId===entity.cardId)??entity,
   binding=require('../data/current-effective-races').read(observed,ctx,cardFor),
   extraRace=sourceCardId?_reqMagneticEffects().extraMagneticHostRace(cardFor(sourceCardId)):null;
  return binding?.races.some(r=>r==='MECH'||r==='ALL'||r===extraRace)?binding:null;}
 return mech(entity)?{races:['MECH'],modifier:null}:null;
}
function observedMagneticHosts(board,playerId,observations={}) {
  return (board||[]).filter(e=>observedHost(e,playerId)&&hostEligibility(e,observations));
}
// Card exports call the mechanic MODULAR; current Power.log uses MAGNETIC.
// Require affirmative live capability, and reject contradictory alias values.
function magnetic(e) {
  const values = [e?.tags?.MAGNETIC, e?.tags?.MODULAR].filter(v => v != null);
  return !e?.tags?.SILENCED && values.length > 0 && values.every(v => v === 1);
}
function reliableRow(board) {
  return Array.isArray(board) && board.length > 0 && board.length <= 7
    && new Set(board.map(e => e.id)).size === board.length
    && board.every((e, i) => e.tags?.ZONE_POSITION === i + 1);
}
function signature(e, position = false) {
  return { id: e.id, cardId: e.cardId, controller: e.tags.CONTROLLER,
    attack: e.tags.ATK, health: e.tags.HEALTH, keywords: keywords(e),
    ...(position ? { position: e.tags.ZONE_POSITION, damage:hostDamage(e) } : {}) };
}
const emptyList = value => value == null || Array.isArray(value) && !value.length;
const noTargetsOrChoices = a => a.target == null && emptyList(a.targets)
  && emptyList(a.rootTargets) && emptyList(a.subOptions)
  && ['subOptionIndex', 'subOptionCardId', 'subOptionPosition', 'subOptionCount'].every(k => a[k] == null);
const untargetedOption = opt => opt?.type === 'POWER'
  && Array.isArray(opt.targets) && !opt.targets.length
  && (opt.rootTargets == null || Array.isArray(opt.rootTargets) && !opt.rootTargets.length)
  && Array.isArray(opt.subOptions) && !opt.subOptions.length;
const sameSignature = (a, b, position = false) => !!a && !!b
  && ['id', 'cardId', 'controller', 'attack', 'health', ...(position ? ['position','damage'] : [])].every(k => a[k] === b[k])
  && KEYS.every(k => !!a.keywords?.[k] === !!b.keywords?.[k]);

// A constrained address, never a normal slot-consuming play. Keep the raw
// capacity error intact and bind the observed source/hosts to this revision.
function capacityAction(state, opt, options = state.parser?.options,observations={}) {
  const pid = state.humanPlayer?.()?.playerId;
  if (state.phase !== 'recruit' || state.pendingChoice || !Number.isInteger(pid) || pid <= 0
    || !options || options !== state.parser?.options || options.sent || !Number.isInteger(options.seq)
    || state.parser.optionsCaughtUp?.() !== true || !options.list.includes(opt)
    || !Number.isInteger(opt.index) || options.list.filter(o => o.index === opt.index).length !== 1
    || opt.error !== 'REQ_MINION_CAP' || !untargetedOption(opt)) return null;
  const raw=state.entities.get(opt.entityId),source=raw&&(state.currentEntity?.(raw)??raw);
  if (!observedMinion(source, pid, 'HAND') || !magnetic(source) || source.tags.CHOOSE_ONE
    || opt.cardId !== source.cardId
    || typeof state.minionsOf !== 'function') return null;
  const board = state.minionsOf(pid, 'PLAY').map(e=>state.currentEntity?.(e)??e).sort((a, b) => a.tags.ZONE_POSITION - b.tags.ZONE_POSITION);
  if (board.length !== 7 || !reliableRow(board) || !board.every(e => observedOccupant(e, pid, 'PLAY'))) return null;
  const hosts = board.filter(e=>observedHost(e,pid)&&hostEligibility(e,{...observations,sourceCardId:source.cardId}));
  if (!hosts.length) return null;
  return { kind: 'play', entityId: source.id, cardId: source.cardId, optionIndex: opt.index,
    targets: [], subOptions: [], magneticOnly: true, basedOnRevision: options.seq,
    magneticCapacity: { source: signature(source), hosts: hosts.map(e => signature(e, true)) } };
}
function matchesCapacityAction(action, current) {
  const e = action?.magneticExpected;
  return !!current?.magneticOnly && action?.kind === 'play' && action.entityId === current.entityId
    && action.cardId === current.cardId && action.optionIndex === current.optionIndex
    && (action.basedOnRevision == null || action.basedOnRevision === current.basedOnRevision)
    && e?.capacityOption?.seq === current.basedOnRevision && e.capacityOption.index === current.optionIndex
    && e.capacityOption.error === 'REQ_MINION_CAP' && noTargetsOrChoices(action)
    && Number.isInteger(action.position) && e?.schemaVersion === 1 && e.scope === SCOPE && e.boundary === BOUNDARY
    && sameSignature(e.source, current.magneticCapacity?.source)
    && !!current.magneticCapacity?.hosts.some(h => h.position === action.position + 1 && sameSignature(e.host, h, true));
}
function livePlayValid(state, action,observations={}) {
  const options = state.parser?.options;
  // Pure forecast fixtures have no parser. Capacity exceptions always need
  // the actual current raw option, including at the held-drag preflight.
  if (!options) return !action.magneticOnly && !action.magneticExpected?.capacityOption;
  if (options.sent || state.parser.optionsCaughtUp?.() === false
    || action.basedOnRevision != null && action.basedOnRevision !== options.seq) return false;
  const opts = options.list.filter(o => o.index === action.optionIndex);
  if (opts.length !== 1) return false;
  const opt = opts[0];
  if (opt.entityId !== action.entityId || opt.cardId !== action.cardId || !untargetedOption(opt)) return false;
  if (opt.error === 'NONE') return !action.magneticOnly && !action.magneticExpected?.capacityOption;
  const current = capacityAction(state, opt, options,observations);
  if (!current) return false;
  return action.magneticExpected ? matchesCapacityAction(action, current)
    : action.magneticOnly === true && action.basedOnRevision === current.basedOnRevision;
}
function matches(e, expected, zone) {
  return (zone==='PLAY'?observedHost(e,expected?.controller):observedMinion(e, expected?.controller, zone)) && e.id === expected.id
    && e.cardId === expected.cardId && e.tags.ATK === expected.attack && e.tags.HEALTH === expected.health
    && (zone!=='PLAY'||hostDamage(e)===expected.damage)
    && (expected.position == null || e.tags.ZONE_POSITION === expected.position)
    && (!expected.keywords || KEYS.every(k => !!e.tags[k] === !!expected.keywords[k]));
}
function hostValid(board, action,observations={}) {
  const expected = action.magneticExpected;
  if (expected?.schemaVersion !== 1 || expected.scope !== SCOPE || expected.boundary !== BOUNDARY
    || action.target != null || !Number.isInteger(action.position) || !reliableRow(board)) return false;
  const host = board[action.position];
  const eligibility=host&&hostEligibility(host,{...observations,sourceCardId:action.cardId});
  return !!host&&!!eligibility&&matches(host,expected.host,'PLAY')
   &&(!expected.hostEligibility||(observations.ctx&&observations.cardFor
    ?_modUtil.isDeepStrictEqual(eligibility,expected.hostEligibility):!expected.hostEligibility.modifier));
}
function actionStillValid(state, action,observations={}) {
  const expected = action.magneticExpected, pid = state.humanPlayer()?.playerId;
  const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw);
  const board = state.minionsOf(pid, 'PLAY').map(e=>state.currentEntity?.(e)??e).sort((a, b) => a.tags.ZONE_POSITION - b.tags.ZONE_POSITION);
  return state.phase === 'recruit' && !state.pendingChoice && action.kind === 'play'
    && expected?.source?.controller === pid && expected?.host?.controller === pid
    && action.entityId === expected?.source?.id && action.cardId === expected?.source?.cardId
    && livePlayValid(state, action,observations) && magnetic(source) && matches(source, expected.source, 'HAND') && hostValid(board, action,observations)
    && currentRepeats(expected,board,{...board[action.position],enchantments:typeof state.enchantmentsOn==='function'?state.enchantmentsOn(expected.host.id):[]},pid)===(expected.repeats??1)
    && _reqMagneticEffects().interpreter.sameRoster(expected.interpreters??{schemaVersion:1,attack:0,health:0,sources:[]},board,pid)
    && (state.parser?.clientBuild!==260747||_modUtil.isDeepStrictEqual(expected.junkJouster?.sources??[],
      _reqMagneticEffects().jouster().inspect(observations.ctx??{clientBuild:260747,playerId:pid,board},observations.cardFor)))
    && (!expected.sentinelQuality||_modUtil.isDeepStrictEqual(expected.sentinelQuality,
      _reqSentinelQuality().inspect(observations.ctx??require('./spell-runtime-context').fromState(state,observations.cardFor),
        source,observations.cardFor,board[action.position])))
    && (!expected.countGrowth||_modUtil.isDeepStrictEqual(expected.countGrowth,
      _reqMagneticCountGrowth().capture(state).binding))
    && (!expected.copies||_modUtil.isDeepStrictEqual(expected.copies.sources,_reqMagneticEffects().copy.capture(state).sources))
    && (!expected.counter||_reqMagneticCountGrowth().capture(state).counter===expected.counter.before)
    && (!expected.mission||require('../data/season15-mission-rewards').missionProgress(board[action.position],pid)?.remaining===expected.mission.remainingBefore)
    && noTargetsOrChoices(action);
}
function currentRepeats(expected,board,host,playerId){
 const local=liveRepeats(host);if(local==null)return null;
 if(local!==(expected.repeatConsumption?.repeats??1))return null;
 const global=expected.globalRepeat??{schemaVersion:1,repeats:1,sources:[]};
 return require('./magnetic-multiplier').sameRoster(global,board,playerId)?Math.max(local,global.repeats):null;
}
function liveRepeats(host){
  if(host?.tags?.['4945']===1)return ['BG36_506','BG36_506_G'].includes(host.cardId)
    &&!host.tags.SILENCED&&!host.tags.DORMANT?(host.cardId.endsWith('_G')?3:2):null;
  const buffs=(host?.enchantments||[]).filter(e=>e.cardId==='BG36_506e');
  if(!buffs.length)return 1;
  return ['BG36_506','BG36_506_G'].includes(host?.cardId)&&!host.tags?.SILENCED&&!host.tags?.DORMANT
    &&buffs.length===1&&buffs[0].originEntityId===host.id?(host.cardId.endsWith('_G')?3:2):null;
}
function observedBaseGrowth(action,snapshot,{cardFor=null}={}) {
  const {board:currentBoard=[],hand=[],playerId}=snapshot;let board=currentBoard;
  board=board.slice().sort((a,b)=>a.tags?.ZONE_POSITION-b.tags?.ZONE_POSITION);
  const e=action?.magneticExpected,source=hand.find(unit=>unit.id===action.entityId);
  if(action?.kind!=='play'||action.cardId!==e?.source?.cardId||action.entityId!==e.source.id
    ||e.source.controller!==playerId||e.host?.controller!==playerId||!hostValid(board,action,{ctx:snapshot,cardFor})
    ||!magnetic(source)||!matches(source,e.source,'HAND')||currentRepeats(e,board,board[action.position],playerId)!==(e.repeats??1)
    ||!_reqMagneticEffects().interpreter.sameRoster(e.interpreters??{schemaVersion:1,attack:0,health:0,sources:[]},board,playerId))return null;
  const repeats=e.repeats??1,extra=(e.countGrowth?.recipients.find(r=>r.entityId===e.host.id)?.amount??0)*repeats
   +(e.countGrowthWeight??0)*repeats**2;
  return [{entityId:e.host.id,cardId:e.host.cardId,attack:(e.source.attack+(e.interpreters?.attack??0))*repeats+extra,
    health:(e.source.health+(e.interpreters?.health??0))*repeats+extra},
   ...(e.countGrowth?.recipients||[]).filter(r=>r.entityId!==e.host.id&&r.entityId!==e.source.id)
    .map(r=>({entityId:r.entityId,cardId:r.cardId,attack:r.amount*repeats,health:r.amount*repeats}))];
}
// 磁力吸附的两条策略规则（此前完全没有：所有吸附候选 utility=0，靠几乎打平的
// 盘面分决定，而普通出牌候选带着 assessment.value，所以场面没满时吸附必输）。
//
// 1) 吸附 vs 单独站场：单独打出多一个攻击单位但吃掉一个格子。格子越紧张，
//    吸附越值钱；场面还很空时反之。
// 2) 吸附给谁：同样的总属性，压在留场更久、还能继续被放大的身体上更值钱。
//    实测 2026-10-19 局 6b5081aa：蓝色扩音机吸给了亡语件转运构筑机，而不是
//    旁边 17/15 的成长引擎机械侏儒解译者。
function attachPriority({ brain, ctx, board, host, rank = 0, source = null }) {
  let utility = 0;
  const size = Array.isArray(board) ? board.length : 0;
  if (size >= 6) utility += 0.55;
  else if (size === 5) utility += 0.25;
  else if (size <= 4) utility -= 0.45;
  if (rank === 0) utility += 0.18;
  else if (rank === 1) utility += 0.08;
  else utility -= 0.15;
  // 能继续被放大的宿主（成长/全局/重复触发）和能保住关键词的宿主，
  // 吸收能力更强；纯白板宿主不额外加分。
  const sem = brain.semanticsOf ? brain.semanticsOf(host?.cardId) : null;
  const scalable = !!(sem && (sem.effects || []).some(e =>
    ['scaling', 'globalBuff', 'repeat', 'retain', 'multiplier'].includes(e)));
  const tag = host?.tags || {};
  const on = require('../data/observed-values').present;
  const carries = on(tag.DIVINE_SHIELD) || on(tag.TAUNT);
  if (scalable) utility += 0.15;
  if (carries) utility += 0.10;
  // 关键词转移：磁力吸附加的是"宿主没有的关键词"时才有额外收益。
  // 宿主已经有圣盾，再贴一个圣盾等于白贴。
  const src = source?.tags || {};
  let keywordGain = 0;
  for (const k of ['DIVINE_SHIELD', 'TAUNT', 'REBORN', 'WINDFURY', 'VENOMOUS']) {
    if (on(src[k]) && !on(tag[k])) keywordGain += 0.10;
  }
  utility += Math.min(0.3, keywordGain);
  // 流派编译目标策略：优先贴流派磁力宿主；法术机优先铺开给未磁化机械，放大多面辅助无人机收益。
  const routeTactics = require('./route-tactics');
  const tactic = routeTactics.forBrain(brain, ctx);
  const tp = tactic?.targetPolicy;
  if (tp) {
    if (routeTactics.matchesCardId(host, tp.magneticHosts)) utility += 0.28;
    if (tp.magneticSpread) {
      const magDef = _reqMagneticEffects().magneticDefinition;
      const hasAttachment = (Array.isArray(host?.magneticAttachments) && host.magneticAttachments.length > 0)
        || on(tag.MAGNETIZED)
        || (Array.isArray(host?.enchantments) && host.enchantments.some(e => {
          const cid = String(e?.cardId || '');
          if (!cid) return false;
          if (/^BG34_170/.test(cid)) return true;
          if (typeof brain?.card === 'function') {
            return magDef(brain.card(cid)) || magDef(brain.card(cid.replace(/e\d*$/, '')));
          }
          return false;
        }));
      if (!hasAttachment) utility += 0.24;
    }
  }
  return utility;
}

function buildMagneticCandidates({ brain, ctx, state, legal, durationMs, purchasedOffer=null, ownedSource=null }) {
  if (brain.experiment?.magneticMerge === false || state.phase !== 'recruit' || state.pendingChoice) return [];
  if(purchasedOffer){
    if(!observedMinion(purchasedOffer,ctx.botPlayerId,'PLAY')||!magnetic(purchasedOffer))return [];
    const held={...purchasedOffer,tags:{...purchasedOffer.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}};
    ctx={...ctx,hand:[...ctx.hand,held],shop:ctx.shop.filter(e=>e.id!==held.id)};
  }
  const board = ctx.board.slice().sort((a, b) => a.tags.ZONE_POSITION - b.tags.ZONE_POSITION);
  const cardFor=cid=>brain.card(cid),observations={ctx,cardFor};
  if (!reliableRow(board)) return [];
  const effects=_reqMagneticEffects(),hostRanks=new Map();
  // Newly acquired cards do not have a current play button. Only their
  // modeled continuation is built here; live input still binds fresh Options.
  const choices=ownedSource?[legal.find(a=>a.kind==='play'&&a.entityId===ownedSource.id)
      ??{kind:'play',entityId:ownedSource.id,cardId:ownedSource.cardId}]
    :purchasedOffer?[{kind:'play',entityId:purchasedOffer.id,cardId:purchasedOffer.cardId,forecastOnly:true}]
    :legal.filter(a=>a.kind==='play'&&noTargetsOrChoices(a)&&livePlayValid(state,a,observations)&&(!a.magneticOnly||board.length===7));
  return choices.flatMap(live => {
    const source = ctx.hand.find(e=>e.id===live.entityId), card = brain.card(source?.cardId);
    if (!observedMinion(source, ctx.playerId, 'HAND') || !magnetic(source)
      || !card?.mechanics?.some(k=>['MODULAR','MAGNETIC'].includes(k)) || card.mechanics.includes('CHOOSE_ONE')) return [];
    const sourceObservation={...observations,sourceCardId:source.cardId},raceRule=effects.extraMagneticHostRace(card);
    if(!hostRanks.has(raceRule)){
      const rows=board.flatMap((host,index)=>{
        if(!observedHost(host,ctx.playerId)||!hostEligibility(host,sourceObservation))return [];
        const keep=Number(brain.boardKeepValue?.(host,ctx));
        return [{index,keep:Number.isFinite(keep)?keep:-Infinity}];
      });
      hostRanks.set(raceRule,new Map(rows.sort((a,b)=>b.keep-a.keep).map(({index},rank)=>[index,rank])));
    }
    const rankOf=hostRanks.get(raceRule);
    return board.flatMap((host, index) => {
      if(!rankOf.has(index))return [];
      const binding=effects.bindingFor(ctx,host,cid=>brain.card(cid)),repeats=binding?.repeats;
      if(repeats==null)return [];
      const interpreter=effects.interpreter,initialInterpreters=interpreter.inspect(ctx,cid=>brain.card(cid));
      if(!initialInterpreters)return [];
      const countGrowth=_reqMagneticCountGrowth();
      const sourceWeight=countGrowth.weight(source,cid=>brain.card(cid));
      const completeFor=(node,held,b,copies,timedAttachment)=>
       (effects.simpleMagnetic(card)||countGrowth.definition(card)||_reqMagneticMission().donorMultiplier(node,held.cardId,cardFor)
        ||timedAttachment&&!held.magneticAttachments?.length&&!held.enchantments?.some(mark=>mark.sourceTags?.MAGNETIC===1))&&b.exact
       &&!effects.unmodeledCallbacks(node,cid=>brain.card(cid),{copiesExact:copies?.exact===true}).length
       &&countGrowth.weight(held,cid=>brain.card(cid))===(countGrowth.weight({cardId:source.cardId,tags:{}},cid=>brain.card(cid))||0);
      const bind=node=>{
        const current=node.board.find(e=>e.id===host.id&&e.cardId===host.cardId),held=node.hand.find(e=>e.id===source.id&&e.cardId===source.cardId);
        const b=current&&effects.bindingFor(node,current,cid=>brain.card(cid)),count=b?.repeats;
        const interpretation=interpreter.inspect(node,cid=>brain.card(cid));
        const growth=countGrowth.inspect(node,cid=>brain.card(cid)),heldWeight=held&&countGrowth.weight(held,cid=>brain.card(cid));
        const eligibility=current&&hostEligibility(current,{ctx:{...ctx,...node},cardFor,sourceCardId:held?.cardId});
        const jousters=effects.jouster().inspect(node,cardFor);
        if(!current||!held||!count||!interpretation||!eligibility||!jousters)return null;
        const mission=_reqMagneticMission().inspect(node,current,held.cardId,cardFor,held);
        const donorMultiplier=_reqMagneticMission().donorMultiplier(node,held.cardId,cardFor);
        const copies=effects.copy.expectation(node,{sourceCardId:held.cardId,attack:held.tags.ATK,
         health:held.tags.HEALTH,keywords:keywords(held)},host.id,count,interpretation,cid=>brain.card(cid));
        const timedAttachment=b.exact?_reqInheritedMagnetic().magneticGrant(held,current,count,cardFor):null;
        const sentinelQuality=count===1&&!copies?.recipients?.length&&_reqSentinelQuality().inspect(node,held,cardFor,current);
        const counterBefore=require('./global-info-state').select(node)?.MagnetizedThisGame,
         copySources=effects.copy.inspect(node,cid=>brain.card(cid)),
         counterKnown=b.exact&&Number.isSafeInteger(counterBefore)&&counterBefore>=0&&copySources
          &&(!copySources.length||copies)&&(effects.simpleMagnetic(card)||countGrowth.definition(card)||donorMultiplier)
          &&!node.board.some(e=>['BG36_851','BG36_851_G'].includes(e.cardId)&&!e.tags.SILENCED&&!e.tags.DORMANT);
        return {schemaVersion:1,source:signature(held),host:signature(current,true),hostEligibility:eligibility,scope:SCOPE,boundary:BOUNDARY,
          ...(live.magneticOnly ? {capacityOption:{seq:live.basedOnRevision,index:live.optionIndex,error:'REQ_MINION_CAP'}} : {}),
          ...(count>1?{repeats:count}:{}),
          ...(b.global.repeats>1?{globalRepeat:b.global}:{}),
          ...(interpretation.sources.length?{interpreters:interpretation}:{}),
          ...(growth?.recipients.length||growth?.parameters?.length||heldWeight?{countGrowth:growth,countGrowthWeight:heldWeight}:{}),
          ...(copies?{copies}:{}),
          ...(jousters.length?{junkJouster:{sources:jousters,donors:count+(copies?.recipients||[]).reduce((sum,r)=>sum+r.count,0)}}:{}),
          ...(timedAttachment?{timedAttachment}:{}),
          ...(sentinelQuality?{sentinelQuality}:{}),
          ...(mission?{mission}:{}),
          ...(donorMultiplier?{donorMultiplier}:{}),
          ...(counterKnown?{counter:{owner:node.playerId,before:counterBefore,after:counterBefore+count
           +(copies?.recipients||[]).reduce((sum,r)=>sum+r.count,0)}}:{}),
          combatModeled:mission!==undefined&&completeFor(node,held,b,copies,timedAttachment)&&!(node.trinkets||[]).some(e=>/磁力/.test(brain.card(e.cardId)?.text||'')),
          ...(!b.exact?{repeatScope:'known-lower-bound-global-local-order-unobserved'}:{}),
          ...(b.localRepeats>1?{repeatConsumption:effects.repeatReceipt.expectation(node,current,b.localRepeats)}:{})};
      };
      const expected = bind(ctx);
      if(!expected)return [];
      const complete=expected.combatModeled;
      const action = { ...live, cardId: source.cardId, target: null, position: index,
        magneticExpected: expected,growthRouteIds:['observed-magnetic-base-growth'],
        reason: `将${card.name || source.cardId}放在${brain.card(host.cardId)?.name || host.cardId}左侧，磁力吸附当前${expected.source.attack}/${expected.source.health}属性；观察效果后重算` };
      if (live.magneticOnly && !matchesCapacityAction(action, live)) return [];
      return [{ action, cost: 0, utility: attachPriority({ brain, ctx, board, host, source, rank: rankOf.get(index) }),
        growthRouteIds:action.growthRouteIds,
        durationMs, handEntity: source.id, terminal: !complete,...(purchasedOffer?{forecastOnly:true}:{}),
        terminalForState:node=>!bind(node)?.combatModeled,
        ...(!complete?{modelBoundary: BOUNDARY}:{}),
        actionForState:node=>{const e=bind(node);return e?{...action,position:e.host.position-1,magneticExpected:e}:null;},
        validate: node => {const e=bind(node);return !!e&&hostValid(node.board,{...action,position:e.host.position-1,magneticExpected:e},{ctx:{...ctx,...node},cardFor})
          && node.hand.some(unit=>magnetic(unit)&&matches(unit,e.source,'HAND'));},
        apply: (draft,node) => {
          const e=bind(node??ctx);if(!e||!hostValid(draft.board,{...action,position:e.host.position-1,magneticExpected:e},{ctx:{...ctx,...draft},cardFor}))return false;
          const merged=effects.attach(draft,{hostId:host.id,attack:e.source.attack,health:e.source.health,
            keywords:e.source.keywords,sourceCardId:source.cardId,sourceEntityId:source.id,countGrowthWeight:e.countGrowthWeight},cid=>brain.card(cid),
            {cards:brain.cards,random:node?.magneticNativeRandom,nativeStats:!node?.magneticNativeSkip,jousterListeners:e.junkJouster?.sources,
             missionBinding:e.mission??null});
          if(!merged)return false;
          if(merged.status&&merged.status!=='modeled')return merged;
          if(e.sentinelQuality)projectSentinelQuality(draft,e.sentinelQuality,cardFor);
          const before=node??ctx,used=before.hand.find(row=>row.id===source.id);
          const firstUse=require('./volumizer-first-use').project(draft,before,used,cardFor);
          draft.transitionEvents=[...(draft.transitionEvents||[]),...(merged.events?merged.events.map(r=>({
            sourceId:String(r.sourceEntityId??source.id),targetId:String(r.targetId),effectId:'magnetic-native-stats',phase:'recruit',
            lifetime:r.lifetime??'permanent',attack:r.attack,health:r.health,benefit:r.attack+r.health,
            ...(r.temporaryStatKey?{temporaryStatKey:r.temporaryStatKey}:{}),uncertainty:'deterministic'})):[{sourceId:String(source.id),targetId:String(host.id),
            effectId:'magnetic-base-prefix',phase:'recruit',lifetime:'permanent',cost:0,
            attack:merged.attack,health:merged.health,benefit:merged.attack+merged.health,uncertainty:'deterministic'}]),...firstUse];
          if(!e.combatModeled)draft.flags = { ...draft.flags, magneticMergePending: structuredClone(e) };
        } }];
    });
  });
}
// A held Mech is not a root host. Resolve its actual projected deployment,
// then use the same magnetic builder and native attachment operation.
function deploymentHostCandidates({brain,ctx,state,hostEntity,durationMs,stateKey}){
 const raw=state.parser?.options?.list||[];
 return ctx.hand.filter(source=>source.id!==hostEntity.id&&magnetic(source)
  &&raw.some(o=>o.entityId===source.id&&o.cardId===source.cardId
   &&['NONE','REQ_MINION_CAP'].includes(o.error)&&untargetedOption(o))).map(source=>{
  const cache=new Map(),resolve=node=>{
   const host=node.board.find(e=>e.id===hostEntity.id&&e.cardId===hostEntity.cardId&&e.tags.ZONE==='PLAY'),
    held=node.hand.find(e=>e.id===source.id&&e.cardId===source.cardId);
   if(!host||!held||node.hand.some(e=>e.id===hostEntity.id)
    ||!node.steps?.some(a=>a.kind==='play'&&a.entityId===hostEntity.id&&a.cardId===hostEntity.cardId))return null;
   const key=stateKey(node);if(cache.has(key))return cache.get(key);
   let candidate=buildMagneticCandidates({brain,ctx:{...ctx,...node},state,legal:[],durationMs,ownedSource:held})
    .find(c=>c.action.magneticExpected.host.id===hostEntity.id)??null;
   if(candidate){const original=candidate.actionForState,forecast=a=>({...a,forecastOnly:true,
    magneticExpected:{...a.magneticExpected,deploymentForecast:true}});
    candidate={...candidate,action:forecast(candidate.action),actionForState:state=>{const a=original(state);return a?forecast(a):null;}};}
   cache.set(key,candidate);return candidate;
  };
  return {action:{kind:'play',entityId:source.id,cardId:source.cardId,target:null},cost:0,utility:0,
   handEntity:source.id,durationMs,terminal:false,candidateForState:resolve,
   actionForState:node=>resolve(node)?.actionForState?.(node)??null,validate:node=>!!resolve(node),
   terminalForState:node=>{const c=resolve(node);return c?.terminalForState?.(node)??true;},apply:()=>false};
 });
}
function resolveDeploymentForecast(action,state,live){
 const ctx=state.recruitContextForActivation?.(),expected=action.magneticExpected;
 if(!ctx||!expected?.deploymentForecast||ctx.gameId!==state.gameId||ctx.turn!==state.turn||ctx.playerId!==state.playerId)return null;
 const source=ctx.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(!source)return null;
 const brain={card:state.cardFor,cards:{getCard:state.cardFor}},candidate=buildMagneticCandidates({brain,ctx,
  state:{phase:state.phase,pendingChoice:state.choicePending},legal:[live],ownedSource:source})
  .find(c=>c.action.magneticExpected.host.id===expected.host.id),fresh=candidate?.action;
 if(!fresh)return null;
 const comparable=e=>{const {capacityOption,deploymentForecast,...rest}=e;return {...rest,
  host:{...rest.host,position:null},...(rest.repeatConsumption?{repeatConsumption:{...rest.repeatConsumption,basis:null,enchantmentId:null}}:{})};};
 if(!_modUtil.isDeepStrictEqual(comparable(expected),comparable(fresh.magneticExpected)))return null;
 // The fresh builder owns placement, capacity Options and actual armed basis.
 // Preserve the planned callback contracts before applying that fresh binding.
 return {...action,...require('./plan-commitment').growthActionMetadata(action),...fresh,forecastOnly:false,
  optionIndex:live.optionIndex,basedOnRevision:state.optionsSeq,reason:'部署与发动已确认；按新选项绑定同一磁力牌和宿主'};
}
const capturedKeyword = key => ({ DIVINE_SHIELD: 'divineShield', DEATHRATTLE: 'deathrattle' }[key]
  || key.toLowerCase());
function captureHostEligibility(state,action,cardFor){
 const ctx=require('./spell-runtime-context').fromState(state,cardFor),host=ctx?.board.find(e=>e.id===action.magneticExpected?.host.id);
 return host?hostEligibility(host,{ctx,cardFor,sourceCardId:action.cardId}):null;
}
function verifyMagneticMerge(action, before, after) {
  delete action.magneticOriginalAttachmentReceipt;
  const e = action.magneticExpected, s0 = before?.entity, s1 = after?.entity;
  const h0 = before?.magneticHost, h1 = after?.magneticHost;
  if (e?.schemaVersion !== 1 || e.scope !== SCOPE || e.boundary !== BOUNDARY || action.kind !== 'play'
    || action.target != null || action.entityId !== e.source?.id || action.cardId !== e.source.cardId
    || s0?.id !== e.source.id || s0.cardId !== e.source.cardId
    || s0.controller !== e.source.controller || s0.cardType !== 'MINION' || s0.zone !== 'HAND'
    || s0.attack !== e.source.attack || s0.health !== e.source.health
    || h0?.id !== e.host?.id || h0.cardId !== e.host.cardId || h0.zone !== 'PLAY'
    || h0.cardType !== 'MINION' || h0.controller !== s0.controller
    || h0.attack !== e.host.attack || h0.health !== e.host.health || h0.position !== e.host.position
    || !Number.isFinite(e.host.damage) || e.host.damage<0 || h0.damage!==e.host.damage
    || h1?.id !== h0.id || h1.zone !== 'PLAY' || h1.cardType !== 'MINION' || h1.controller !== h0.controller
    || h1.damage!==h0.damage
    || (after.handCards || []).some(c => c.id === s0.id) || ['HAND', 'PLAY'].includes(s1?.zone)
    || (after.boardMinions || []).some(c => c.id === s0.id)
    || !Array.isArray(before.boardMinions) || !Array.isArray(after.boardMinions)
    || before.boardMinions.length !== after.boardMinions.length
    || !before.boardMinions.every(c => after.boardMinions.some(n => n.id === c.id))
    || !Number.isFinite(h1.attack) || !Number.isFinite(h1.health)
    || ![1,2,3].includes(e.repeats??1)
    || h1.attack < h0.attack + (s0.attack+(e.interpreters?.attack??0))*(e.repeats??1)
    || h1.health < h0.health + (s0.health+(e.interpreters?.health??0))*(e.repeats??1)
    || !KEYS.every(k => !(e.source.keywords?.[k] || h0[capturedKeyword(k)])
      || h1[capturedKeyword(k)] === true)) return 'unobserved';
  if(e.hostEligibility&&(!_modUtil.isDeepStrictEqual(before.magneticHostEligibility,e.hostEligibility)
   ||!_modUtil.isDeepStrictEqual(after.magneticHostEligibility,e.hostEligibility)))return 'unobserved';
  if((e.repeats??1)>1&&!e.repeatConsumption&&!e.globalRepeat)return 'unobserved';
  if(e.repeatConsumption&&(e.repeatConsumption.hostId!==e.host.id||e.repeatConsumption.hostCardId!==e.host.cardId
    ||!_reqMagneticEffects().repeatReceipt.verify([e.repeatConsumption],before.magneticRepeatProof,after.magneticRepeatProof,h0.controller)))return 'unobserved';
  if(e.globalRepeat&&!require('./magnetic-multiplier').verify(e.globalRepeat,before.magneticGlobalRepeat,after.magneticGlobalRepeat,h0.controller))return 'unobserved';
  if(e.interpreters&&!_reqMagneticEffects().interpreter.verify(e.interpreters,before.magneticInterpreters,after.magneticInterpreters,h0.controller))return 'unobserved';
  if(e.copies&&!_reqMagneticEffects().copy.verify(e.copies,before.magneticCopies,after.magneticCopies,h0.controller))return 'unobserved';
  if(!_reqMagneticEffects().jouster().verify(e,before,after))return 'unobserved';
  if(e.timedAttachment&&!_reqInheritedMagnetic().verifyMagneticGrant(e.timedAttachment,before.magneticTimedGrant,after.magneticTimedGrant,s0))return 'unobserved';
  if(e.counter&&!_reqMagneticCountGrowth().verifyCounter(e.counter,before.magneticCountGrowth,after.magneticCountGrowth))return 'unobserved';
  if((e.mission||e.donorMultiplier)&&!_reqMagneticMission().verify(e,h0,h1,e.repeats??1,
    s0.attack+(e.interpreters?.attack??0),s0.health+(e.interpreters?.health??0)))return 'unobserved';
  if(e.countGrowth&&(!_reqMagneticCountGrowth().verify(e.countGrowth,before.magneticCountGrowth,after.magneticCountGrowth,
   {owner:h0.controller,hostId:h0.id,sourceId:s0.id,sourceWeight:e.countGrowthWeight,repeats:e.repeats??1,
    copyCount:(e.copies?.recipients||[]).reduce((sum,row)=>sum+row.count,0)})
   ||h1.attack<h0.attack+(s0.attack+(e.interpreters?.attack??0))*(e.repeats??1)
     +(e.countGrowth.recipients.find(r=>r.entityId===h0.id)?.amount??0)*(e.repeats??1)+(e.countGrowthWeight??0)*(e.repeats??1)**2
   ||h1.health<h0.health+(s0.health+(e.interpreters?.health??0))*(e.repeats??1)
     +(e.countGrowth.recipients.find(r=>r.entityId===h0.id)?.amount??0)*(e.repeats??1)+(e.countGrowthWeight??0)*(e.repeats??1)**2))return 'unobserved';
  // A first-use/global trigger or golden transformation can add more. This
  // confirms only the named host's base merge, never those unmodeled effects.
  if(e.copies?.recipients.length&&before.magneticOriginalMarks&&after.magneticOriginalMarks){
    const oldIds=new Set(before.magneticOriginalMarks.map(mark=>mark.id));
    const attachmentIds=after.magneticOriginalMarks.filter(mark=>Number.isSafeInteger(mark.id)
      &&!oldIds.has(mark.id)&&mark.creator===s0.id&&mark.cardId===e.copies.recipients[0].enchantment).map(mark=>mark.id);
    action.magneticOriginalAttachmentReceipt={hostId:h0.id,donorId:s0.id,attachmentIds,
      confirmed:new Set(attachmentIds).size===(e.repeats??1)};
  }
  return 'confirmed';
}
module.exports = { BOUNDARY, SCOPE, KEYS, capacityAction, matchesCapacityAction, hostValid, actionStillValid,
  observedBaseGrowth, buildMagneticCandidates, deploymentHostCandidates, resolveDeploymentForecast, verifyMagneticMerge, attachPriority, observedMagneticHosts,hostEligibility,captureHostEligibility,hostDamage };
