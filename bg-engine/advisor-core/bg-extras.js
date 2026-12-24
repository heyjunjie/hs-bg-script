'use strict';
const { observedScriptCounters } = require('./data/observed-counters');
const { currentTag } = require('./data/current-visible-state');
const { counterAliases, currentCounter } = require('./data/current-counter');
const { GameTag } = require('@firestone-hs/reference-data');
const DEATHLY_PHYLACTERY = 'BG30_MagicItem_700';

// 从日志实体里读出影响战斗、但不在随从身上的信息：本局累积加成、饰品、任务、畸变、伤害上限。
// 读取规则照搬 HDT 给 Bob's Buddy 组装输入的代码（HearthSim/Hearthstone-Deck-Tracker
// BobsBuddy/BobsBuddyInvoker.cs 的 SetupInputPlayer / SnapshotBoardState），字段名换成 Firestone 模拟器的
// BgsPlayerGlobalInfo。日志优先；自方缺失计数可由既有同局绑定的内存帧补齐。

const num = v => (typeof v === 'number' ? v : 0);

// "玩家附魔"：挂在玩家实体上的隐藏附魔，数值在 TAG_SCRIPT_DATA_NUM_1/2
const PLAYER_ENCHANTS = {
  TAG_TRANSFER: 'Bacon_TagTransferPlayerE', // 战斗时挂在对手（老板）玩家实体上，携带对手的计数
  ETERNAL_KNIGHT: 'BG25_008pe',
  SANLAYN_SCRIBE: 'BGDUO31_208pe',
  UNDEAD_BONUS: 'BG25_011pe',
  TIMEWARPED_GOLDRINN: 'BG34_Giant_362pe',
  GOLDRINN: 'BGS_018pe',
  ASTRAL_AUTOMATON: 'BG_TTN_401pe',
  BEETLE: 'BG31_808pe',
  WHELP: 'BG34_402pe',
  BLOOD_GEM: 'BG26_159pe',
  HAUNTED_CARAPACE: 'BG33_112pe',
};

// 玩家实体上的计数标签；同时接受日志编号和当前枚举名。
const COUNTERS = {
  PiratesSummonedThisGame: '2358',
  MagnetizedThisGame: '3670',
  HeroDamageTakenThisGame: '1853',
  BeastsSummonedThisGame: '3962',
  FrostlingBonus: '2878',
  TastyLobstersBuff: '4803',
  GoldenMinionsPlayedThisGame: '4799',
  GoldSpentThisGame: 'NUM_RESOURCES_SPENT_THIS_GAME',
  FriendlyMinionsDeadLastCombat: '2717',
  MrrgltonsPlayedThisGame: '4652',
  BattlecriesTriggeredThisGame: '3873',
  TavernSpellsCastThisGame: '3088',
  TavernSpellAttackBuff: '3989',
  TavernSpellHealthBuff: '3990',
  SpellsCastThisGame: '1780',
  CardsDiscardedThisGame: '4768',
  GrowingOozesDiscardedThisGame: '4898',
  DeathrattlesTriggeredThisGame: '4639',
  VolumizerAttackBuff: '4468',
  VolumizerHealthBuff: '4469',
  ElementalAttackBuff: 'BACON_ELEMENTAL_BUFFATKVALUE',
  ElementalHealthBuff: 'BACON_ELEMENTAL_BUFFHEALTHVALUE',
};
const GEM_COUNTERS={BloodGemAttackBonus:'BACON_BLOODGEMBUFFATKVALUE',BloodGemHealthBonus:'BACON_BLOODGEMBUFFHEALTHVALUE'};
// Preserve independently observed player-aura fields through partial globals.
// These are the same HDT attachment/slot contracts already read below.
const AURA_COUNTERS={
 [PLAYER_ENCHANTS.ETERNAL_KNIGHT]:{EternalKnightsDeadThisGame:1},
 BG36_MagicItem_216pe:{EternalKnightAttackBuff:1,EternalKnightHealthBuff:1},
 [PLAYER_ENCHANTS.SANLAYN_SCRIBE]:{SanlaynScribesDeadThisGame:1},
 [PLAYER_ENCHANTS.UNDEAD_BONUS]:{UndeadAttackBonus:1,UndeadHealthBonus:2},
 [PLAYER_ENCHANTS.ASTRAL_AUTOMATON]:{AstralAutomatonsSummonedThisGame:1},
 [PLAYER_ENCHANTS.BEETLE]:{BeetleAttackBuff:1,BeetleHealthBuff:2},
 [PLAYER_ENCHANTS.WHELP]:{WhelpAttackBuff:1,WhelpHealthBuff:2},
 [PLAYER_ENCHANTS.HAUNTED_CARAPACE]:{HauntedCarapaceAttackBonus:1,HauntedCarapaceHealthBonus:2},
};
const AURA_SCALES={EternalKnightAttackBuff:4,EternalKnightHealthBuff:2};
const beastAuraSlots={GoldrinnBuffAtk:1,GoldrinnBuffHealth:2};
const auraFields=[...new Set([...Object.values(AURA_COUNTERS).flatMap(Object.keys),...Object.keys(beastAuraSlots)])];
function playerAuraCounters(attached,player,playerId){
 const owner=player?.tags?.CONTROLLER??player?.tags?.PLAYER_ID??playerId,result={};
 if(playerId!=null&&owner!==playerId)return result;
 if(!Number.isSafeInteger(owner)||owner<=0||!Number.isSafeInteger(player?.id)||player.id<=0)return result;
 const owned=e=>isType(e.tags,'ENCHANTMENT',6)&&e.tags.CONTROLLER===owner
  &&['CARDTYPE','ZONE','ATTACHED','CONTROLLER'].every(k=>currentTag(e,k));
 for(const [cardId,fields]of Object.entries(AURA_COUNTERS)){
  const rows=attached.filter(e=>e.cardId===cardId&&e.tags?.ZONE==='PLAY');
  if(rows.length!==1||!owned(rows[0]))continue;
  const e=rows[0];
  for(const [field,slot]of Object.entries(fields)){
   const value=currentCounter(e,'TAG_SCRIPT_DATA_NUM_'+slot);
   if(value===undefined)continue;
   result[field]=value*(AURA_SCALES[field]??1);
  }
 }
 const beastAuras=attached.filter(e=>e.tags.ZONE==='PLAY'
  &&[PLAYER_ENCHANTS.GOLDRINN,PLAYER_ENCHANTS.TIMEWARPED_GOLDRINN].includes(e.cardId));
 if(beastAuras.length&&beastAuras.every(owned))for(const [field,slot]of Object.entries(beastAuraSlots)){
  const values=beastAuras.map(e=>currentCounter(e,'TAG_SCRIPT_DATA_NUM_'+slot));
  if(values.every(value=>value!==undefined))result[field]=values.reduce((sum,value)=>sum+value,0);
 }
 return result;
}
function knownGlobalInfoFields(g){return [...Object.keys(COUNTERS),...Object.keys(GEM_COUNTERS),...auraFields,'LastTavernSpellDbfId'].filter(k=>Object.hasOwn(g,k));}

// Power.log may spell a new tag by number or by its current enum name. Both
// refer to the same observation; disagreement or stale evidence is unknown.
const playerCounterTagIds=()=>[...new Set([...Object.values(COUNTERS),...Object.values(GEM_COUNTERS),
 'BACON_OLD_GOD_ATTACK','BACON_OLD_GOD_HEALTH','3236'].map(tag=>/^\d+$/.test(tag)?Number(tag):GameTag[tag]).filter(Number.isSafeInteger))];
// Old recordings exposed only 3236. Keep that fallback for their legacy
// global estimate; when the named trigger counter exists it is authoritative.
function observedPlayerCounter(entity,tag,memoryTags){
 const id=/^\d+$/.test(tag)?Number(tag):GameTag[tag];
 const value=currentCounter(entity,tag),memory=memoryTags?.[id];
 if(value!==undefined)return {id,value,memory:false};
 if(Number.isSafeInteger(memory)&&memory>=0)return {id,value:memory,memory:true};
 if(tag==='3873'&&!counterAliases(tag).some(key=>Object.hasOwn(entity?.tags||{},key)))
  return observedPlayerCounter(entity,'3236',memoryTags);
 return null;
}
function readCombatInvocationArmed(entity){
 if(entity?.tags?.ZONE!=='PLAY'||!require('./data/invocation-ids').IDS.includes(entity.cardId))return null;
 const active=currentCounter(entity,'BACON_HERO_POWER_ACTIVATED');
 return active===1?true:active===0?false:null;
}
function heroPowerState(entity){
 const flag=tag=>{
  const n=currentCounter(entity,tag);if(n===0||n===1)return n===1;
  if(counterAliases(tag).some(key=>Object.hasOwn(entity?.tags||{},key)))return null;
  return require('./data/current-visible-state').visible(entity,{types:['HERO_POWER'],zones:['PLAY']})?false:null;
 };
 const combatInvocationArmed=readCombatInvocationArmed(entity);
 return {cost:currentCounter(entity,'COST')??null,used:flag('EXHAUSTED'),deactivated:require('./data/current-hero-power').disabled(entity),
  activationsThisTurn:currentCounter(entity,'HEROPOWER_ACTIVATIONS_THIS_TURN')??null,
  ...(combatInvocationArmed===null?{}:{combatInvocationArmed})};
}

const isType = (t, name, code) => t.CARDTYPE === name || t.CARDTYPE === code;

function attachedTo(entities, entityId, { inPlayOnly }) {
  const out = [];
  for (const e of entities.values()) {
    const t = e.tags;
    if (t.ATTACHED === entityId && isType(t, 'ENCHANTMENT', 6) && (!inPlayOnly || t.ZONE === 'PLAY')) out.push(e);
  }
  return out;
}

/**
 * @param entities 实体表
 * @param playerEntity 该方的 Player 实体（自己=人类玩家；对手=战斗时的旅店老板玩家实体）
 * @param friendly 是否自己
 */
function globalInfoFor(entities, playerEntity, friendly, playerId=null,{memoryTags=null,project=e=>e}={}) {
  if (!playerEntity) return {};
  const pt = playerEntity.tags;
  // 对手一侧只看场上的附魔：老板实体上会残留其他对手的旧附魔
  const attached = attachedTo(entities, playerEntity.id, { inPlayOnly: !friendly }).map(project);
  const find = cardId => attached.find(e => e.cardId === cardId);
  const d1 = e => (e ? num(e.tags.TAG_SCRIPT_DATA_NUM_1) : 0);
  const d2 = e => (e ? num(e.tags.TAG_SCRIPT_DATA_NUM_2) : 0);

  const transfer = friendly ? null : find(PLAYER_ENCHANTS.TAG_TRANSFER);
  const transfers=friendly?[]:attached.filter(e=>e.cardId===PLAYER_ENCHANTS.TAG_TRANSFER),
   validTransfer=e=>['ATTACHED','ZONE','CARDTYPE','CONTROLLER'].every(key=>currentTag(e,key))
    &&(pt.CONTROLLER==null||e.tags.CONTROLLER===pt.CONTROLLER),
   counterSource=friendly||!transfers.length?playerEntity:transfers.length===1&&validTransfer(transfers[0])?transfers[0]:null;

  const g = {};
  const set = (k, v) => { if (v) g[k] = v; };

  set('EternalKnightsDeadThisGame', d1(find(PLAYER_ENCHANTS.ETERNAL_KNIGHT)));
  set('SanlaynScribesDeadThisGame', d1(find(PLAYER_ENCHANTS.SANLAYN_SCRIBE)));
  const undead = find(PLAYER_ENCHANTS.UNDEAD_BONUS);
  set('UndeadAttackBonus', d1(undead));
  set('UndeadHealthBonus', d2(undead));

  set('AstralAutomatonsSummonedThisGame', d1(find(PLAYER_ENCHANTS.ASTRAL_AUTOMATON)));
  const beetle = find(PLAYER_ENCHANTS.BEETLE);
  set('BeetleAttackBuff', d1(beetle));
  set('BeetleHealthBuff', d2(beetle));
  const whelp = find(PLAYER_ENCHANTS.WHELP);
  set('WhelpAttackBuff', d1(whelp));
  set('WhelpHealthBuff', d2(whelp));
  const haunted = find(PLAYER_ENCHANTS.HAUNTED_CARAPACE);
  set('HauntedCarapaceAttackBonus', d1(haunted));
  set('HauntedCarapaceHealthBonus', d2(haunted));

  // 鲜血宝石：附魔和玩家标签两处都可能少算，取较大值
  const gem = find(PLAYER_ENCHANTS.BLOOD_GEM);
  for(const [key,tag]of Object.entries(GEM_COUNTERS)){
    const value=currentCounter(playerEntity,tag),memoryValue=friendly?memoryTags?.[GameTag[tag]]:undefined,
      bonus=value??(Number.isSafeInteger(memoryValue)&&memoryValue>=0?memoryValue:undefined),
      attached=key==='BloodGemAttackBonus'?d1(gem):d2(gem);
    if(bonus!==undefined)g[key]=Math.max(attached,bonus);else set(key,attached);
  }

  for (const [key, tag] of Object.entries(COUNTERS)) {
    const observation=observedPlayerCounter(counterSource,tag,friendly?memoryTags:null);
    if(observation)g[key]=observation.value;
  }
  if (friendly) {
    const copyDbfId = require('./data/tavern-spell-copy-dbf').observedCopyDbf(playerEntity);
    if (copyDbfId !== null) g.LastTavernSpellDbfId = copyDbfId;
  }
  for(const field of auraFields)delete g[field];
  Object.assign(g,playerAuraCounters(attached,playerEntity,playerId));
  return g;
}

// State and settlement consume the same player tags and attached aura slots.
// Optional field selection carries their existing bound-memory action proof.
function currentPlayerGlobals(state,{player=null,playerId=null,fields=null}={}){
 const me=state.humanPlayer?.();player??=state.entities.get(me?.entityId);playerId??=me?.playerId;
 const entityPool=typeof state.activeRows==='function'?state.activeRows():state.entities;
 const memory=require('./data/memory-board').playerCounters({entityId:player?.id,playerId,memoryContext:state.memoryContext?.()}),
  globalInfo=globalInfoFor(entityPool,player,true,playerId,{memoryTags:memory?.tags,project:e=>state.currentEntity?.(e)??e}),
  currentNumbers={},memoryNumberKeys=[];
 const snapshot=player?.tagSnapshot;
 // The local 260747 player snapshot omits these zero-valued aura totals.
 if((state.parser?.clientBuild===260747||state.parser?.clientBuild===258741)&&state.parser.gameType==='GT_BATTLEGROUNDS'&&player
  &&player.id===me?.entityId&&player.tags.PLAYER_ID===playerId&&player.tags.CONTROLLER===playerId
  &&snapshot?.kind==='player'&&snapshot.complete===true&&snapshot.channel==='PowerTaskList'&&!Object.hasOwn(snapshot,'hiddenAt')){
  for(const field of ['TavernSpellAttackBuff','TavernSpellHealthBuff']){
   if(globalInfo[field]===undefined&&counterAliases(COUNTERS[field]).every(tag=>!Object.hasOwn(player.tags,tag)))globalInfo[field]=0;
  }
 }
 for(const key of fields||[]){
  const tag=COUNTERS[key]??GEM_COUNTERS[key],value=globalInfo[key];
  if(tag==null||!Number.isSafeInteger(value)||value<0)continue;
  const obs=observedPlayerCounter(player,tag,memory?.tags),tagId=String(obs?.id??(/^\d+$/.test(tag)?Number(tag):GameTag[tag]));
  currentNumbers[tagId]=value;
  if(obs?.memory&&obs.value===value)memoryNumberKeys.push(tagId);
 }
 const piratePurchases=require('./data/turn-anchor').readPirateTurnPurchases(state,playerId);
 if(piratePurchases!==null)globalInfo.PiratesBoughtThisTurn=piratePurchases;
 return {globalInfo,...(memoryNumberKeys.length?{counterSource:{id:player.id,cardId:player.cardId,currentNumbers,memoryNumberKeys,
  statsBasisDetail:{},statsBinding:memory.binding,statsCapturedAt:memory.capturedAt,capturedWallAt:Date.now(),
  statsMemoryReadWindow:{startedAt:memory.binding.readStartedAt,completedAt:memory.binding.readCompletedAt}}}:{})};
}

function deathlyPhylacteryReady(entity) {
  const value = entity?.cardId === DEATHLY_PHYLACTERY ? currentCounter(entity, 'TRIGGER_VISUAL') : undefined;
  return value === 0 || value === 1 ? value : undefined;
}

function trinketsOf(entities, controller,project=e=>e) {
  const out = [];
  for (let e of entities.values()) {
    const t = e.tags;
    if (t.CONTROLLER === controller && t.ZONE === 'PLAY' && t.BACON_TRINKET && e.cardId) {
      e=project(e);
      const additionalIndex=currentCounter(e,'ADDITIONAL_HERO_POWER_INDEX');
      const phylacteryReady=deathlyPhylacteryReady(e),tags={};
      if(additionalIndex!==undefined)tags[GameTag.ADDITIONAL_HERO_POWER_INDEX]=additionalIndex;
      if(phylacteryReady!==undefined)tags[GameTag.TRIGGER_VISUAL]=phylacteryReady;
      out.push({
        cardId: e.cardId,
        entityId: e.id,
        ...observedScriptCounters(e),
        ...(e.memoryScriptSlots?{memoryScriptSlots:e.memoryScriptSlots}:{}),
        // SDK773 orders skill-slot trinkets using slot6 and numeric tag3919.
        // Keep the actual observation; dropping a real value of1 changes the
        // engine's existing start-of-combat pass, so do not rebuild the sort.
        ...(Object.keys(tags).length?{tags}:{}),
        avengeDefault: num(t.AVENGE) || undefined,
      });
    }
  }
  return out.sort((a, b) => a.entityId - b.entityId);
}

function questProgress(entity) {
  return {
    RewardDbfId: currentCounter(entity,'QUEST_REWARD_DATABASE_ID')??null,
    ProgressCurrent: currentCounter(entity,'QUEST_PROGRESS')??null,
    ProgressTotal: currentCounter(entity,'QUEST_PROGRESS_TOTAL')??null,
  };
}

function questsOf(entities, controller,project=e=>e) {
  const rewards = [];
  const quests = [];
  for (let e of entities.values()) {
    const t = e.tags;
    if (t.CONTROLLER !== controller || !e.cardId) continue;
    if (t.ZONE === 'PLAY' && isType(t, 'BATTLEGROUND_QUEST_REWARD', 40)) {
      e=project(e);
      rewards.push({
        cardId: e.cardId,
        entityId: e.id,
        ...observedScriptCounters(e),
        ...(e.memoryScriptSlots?{memoryScriptSlots:e.memoryScriptSlots}:{}),
        avengeDefault: num(t.AVENGE) || undefined,
      });
    } else if (t.ZONE === 'SECRET') {
      e=project(e);
      if (!['QUEST','SIDE_QUEST','SIDEQUEST','QUESTLINE'].some(tag=>currentCounter(e,tag)===1)) continue;
      quests.push({
        CardId: e.cardId, cardId:e.cardId, entityId:e.id,
        ...observedScriptCounters(e),
        ...(e.memoryScriptSlots?{memoryScriptSlots:e.memoryScriptSlots}:{}),
        ...questProgress(e),
      });
    }
  }
  return { questRewards: rewards.map(r => r.cardId), questRewardEntities: rewards, questEntities: quests };
}

// 游戏实体上的全局信息：畸变（dbfId，由模拟线程换成 cardId）和伤害上限
function gameInfo(gameEntity) {
  const t = gameEntity ? gameEntity.tags : {};
  return {
    anomalyDbfId: num(t.BACON_GLOBAL_ANOMALY_DBID) || null,
    damageCap: num(t.BACON_COMBAT_DAMAGE_CAP_ENABLED) > 0 ? num(t.BACON_COMBAT_DAMAGE_CAP) : null,
  };
}

module.exports = { globalInfoFor, currentPlayerGlobals, trinketsOf, questsOf, questProgress, gameInfo, PLAYER_ENCHANTS, COUNTERS, GEM_COUNTERS, AURA_COUNTERS,currentCounter,heroPowerState,readCombatInvocationArmed,knownGlobalInfoFields,playerCounterTagIds,DEATHLY_PHYLACTERY,deathlyPhylacteryReady };
