'use strict';
const _reqBrainTrinketSpecialists = () => require('./brain/trinket-specialists');

// 解析 Power.log，维护实体表。
// 实体变化有两路：GameState（服务器下发即写入，整场战斗瞬间写完）和 PowerTaskList（跟随动画播放，
// 与玩家看到的画面同步）。只要出现 PowerTaskList 就只用它，否则退回 GameState。
// 对局类型、玩家名、英雄选项只在 GameState 里有，始终读取。

const { EventEmitter } = require('events');
let _lre;
const lreMod = () => _lre ?? (_lre = require('./life-resource-events'));
// 标签编号 -> 名称（来自 HearthSim/python-hearthstone）。日志里新标签有时只打印编号，统一成名称；
// 没有名称的新标签保留编号字符串，如 '2358'。
const TAG_NAMES = require('./game-tags.json');
const tagName = t => (/^\d+$/.test(t) && TAG_NAMES[t]) || t;
const bubbleKeywords=require('./data/current-bonus-keywords');
const SOURCE_USE_TAGS=['EXHAUSTED','HERO_POWER_DISABLED','HERO_POWER_DEACTIVATED','HEROPOWER_ACTIVATIONS_THIS_TURN'];

const RE_LINE = /^D \S+ (GameState|PowerTaskList)\.(DebugPrintPower|DebugPrintGame|DebugPrintEntityChoices|DebugPrintEntitiesChosen|DebugPrintOptions|SendOption|SendChoices)\(\) - (.*)$/;
const RE_BRACKET = /^\[(.*)\]$/;
const RE_BRACKET_ID = /\bid=(\d+)/;
const RE_BRACKET_CARD = /\bcardId=(\S*)/;
const RE_TAG = /^tag=(\S+) value=(\S*)/;
const RE_TAG_CHANGE = /^TAG_CHANGE Entity=(.*) tag=(\S+) value=(\S*)/;
const RE_FULL_CREATE = /^FULL_ENTITY - Creating ID=(\d+) CardID=(\S*)/;
const RE_FULL_UPDATE = /^FULL_ENTITY - Updating (\[.*\]) CardID=(\S*)/;
const RE_SHOW = /^SHOW_ENTITY - Updating Entity=(.*) CardID=(\S*)/;
const RE_CHANGE = /^CHANGE_ENTITY - Updating Entity=(.*) CardID=(\S*)/;
const RE_HIDE = /^HIDE_ENTITY - Entity=(.*) tag=(\S+) value=(\S*)/;
const RE_GAME_ENTITY = /^GameEntity EntityID=(\d+)/;
const RE_PLAYER = /^Player EntityID=(\d+) PlayerID=(\d+) GameAccountId=\[hi=(\d+) lo=(\d+)\]/;
const RE_BLOCK_START = /^BLOCK_START BlockType=(\S+) Entity=(.*?) EffectCardId=/;
const RE_GAME_PLAYER_NAME = /^PlayerID=(\d+), PlayerName=(.*)$/;
const RE_GAME_TYPE = /^GameType=(\S+)/;
const RE_FORMAT_TYPE = /^FormatType=(\S+)/;
const RE_CLIENT_BUILD = /^BuildNumber=(\d+)\s*$/;
const RE_CHOICES_HEAD = /^id=(\d+) Player=(.*) TaskList=(\S*) ChoiceType=(\S+)/;
const RE_SEND_CHOICES_HEAD = /^id=(\d+) ChoiceType=(\S+)/;
const RE_SEND_CHOICES_ENTITY = /^m_chosenEntities\[(\d+)\]=(\[.*\])/;
const RE_TASK_LIST = /^D \S+ PowerTaskList\.DebugDump\(\) - ID\b(.*)$/;
const RE_TASK_END = /^D \S+ PowerProcessor\.EndCurrentTaskList\(\) - m_currentTaskList\b(.*)$/;
const RE_CHOICES_ENTITY = /^\s*Entities\[\d+\]=(\[.*\])/;
// 合法操作列表：每次局面变化后客户端打印一份，操作编号在 SendOption 里引用
const RE_OPTIONS_HEAD = /^id=(\d+)$/;
const RE_OPTION = /^option (\d+) type=(\S+) mainEntity=(\[.*\]|\S*) error=(\S+)/;
const RE_OPTION_TARGET = /^target (\d+) entity=(\[.*\]|\S*) error=(\S+)/;
const RE_OPTION_SUB = /^subOption (\d+) entity=(\[.*\]|\S*) error=(\S+)/;
const RE_SEND_OPTION = /^selectedOption=(\d+) selectedSubOption=(-?\d+) selectedTarget=(\d+) selectedPosition=(\d+)/;

class PowerParser extends EventEmitter {
  constructor() {
    super();
    this.usePowerTaskList = false;
    this.gameType = null;
    this.pendingNames = new Map(); // PlayerID -> 名字，来自 GameState，可能早于 PowerTaskList 建玩家
    this.options = null; // 最新一份合法操作 { id, list: [{ index, type, entityId, cardId, error, targets, subOptions }] }
    this.optionsSeq = 0;
    // 原始通道行数保留作诊断和旧日志的保守回退；结构行并不一一对应。
    this.gsPowerLines = 0;
    this.ptlPowerLines = 0;
    this.currentTaskListId = 0;
    this.taskListAt = 0;
    this.reset();
  }

  reset(preservePowerProgress = false) {
    this.lifeResourceLedger().reset();
    if(!preservePowerProgress||this.formatGameEpoch!==this.powerProgress?.gsEpoch){this.formatType=null;this.formatGameEpoch=null;}
    if (!preservePowerProgress) this.observedClientBuild = null;
    this.entities = new Map();
    this.hotIds = new Set();
    this.coldRemovedIds = new Set();
    this.uncompactedRemovedIds = new Set();
    this._indexedEntityCount = 0;
    this.gameEntityId = null;
    this.players = new Map(); // PlayerID -> { entityId, playerId, name, isHuman }
    this.nameToEntity = new Map();
    this.current = null; // 正在接收 tag=... 行的实体
    this.shopTribeWitnesses = new Map();
    this.roastingShotSource = null;
    this.duelSnapshotCurrent=null;
    this.duelSnapshotGeneration=0;
    this.blockDepth = 0;
    this.options = null;
    this.optionsSeq = 0;
    this.choices = null;
    this.choiceAnnouncements = new Map();
    this.completedTaskLists = new Map();
    this.activeTaskList = null;
    this.resolvingChoices = null;
    this.sendingChoices = null;
    this.inGame = false;
    if (!preservePowerProgress) this.powerProgress = new AppliedPowerProgress(this);
  }

  getOrCreate(id) {
    let e = this.entities.get(id);
    if (!e) {
      e = { id, cardId: '', tags: {} };
      this.entities.set(id, e);
      if (this.hotIds instanceof Set) {
        this.coldRemovedIds?.delete?.(id);
        this.uncompactedRemovedIds?.delete?.(id);
        this.hotIds.add(id);
        this._indexedEntityCount = (this._indexedEntityCount || 0) + 1;
      }
    }
    return e;
  }

  syncActiveIndex() {
    this.hotIds = new Set();
    this.coldRemovedIds = new Set();
    this.uncompactedRemovedIds = new Set();
    for (const [id, e] of this.entities.entries()) {
      const z = e?.tags?.ZONE;
      if (z === 'REMOVEDFROMGAME') {
        this.coldRemovedIds.add(id);
        if (!e._coldCompacted) this.uncompactedRemovedIds.add(id);
      } else if (!e._coldInactive || z === 'PLAY' || z === 'HAND' || z === 'SECRET') {
        delete e._coldInactive;
        this.hotIds.add(id);
      }
    }
    this._indexedEntityCount = this.entities.size;
  }

  activeEntities() {
    if (!(this.hotIds instanceof Set) || !(this.coldRemovedIds instanceof Set)
      || !(this.uncompactedRemovedIds instanceof Set) || this._indexedEntityCount !== this.entities.size) {
      this.syncActiveIndex();
    }
    let out = [];
    for (const id of this.hotIds) {
      const e = this.entities.get(id);
      if (!e) {
        this.syncActiveIndex();
        out = [];
        for (const hid of this.hotIds) {
          const he = this.entities.get(hid);
          if (he && he.tags?.ZONE !== 'REMOVEDFROMGAME') out.push(he);
        }
        return out;
      }
      if (e.tags?.ZONE === 'REMOVEDFROMGAME') {
        this.hotIds.delete(id);
        this.coldRemovedIds.add(id);
        if (!e._coldCompacted) this.uncompactedRemovedIds.add(id);
        continue;
      }
      out.push(e);
    }
    return out;
  }

  maintainEntityLifecycle(newTurn) {
    if (!(this.hotIds instanceof Set)) this.syncActiveIndex();
    for (const id of this.hotIds) {
      const ent = this.entities.get(id);
      if (!ent) { this.hotIds.delete(id); continue; }
      const z = ent.tags?.ZONE, ct = ent.tags?.CARDTYPE;
      if (z === 'REMOVEDFROMGAME') {
        this.hotIds.delete(id);
        this.coldRemovedIds.add(id);
        if (!ent._coldCompacted) this.uncompactedRemovedIds.add(id);
      } else if (z === 'GRAVEYARD' && ent._inactiveSinceTurn != null
        && ent._inactiveSinceTurn < newTurn - 1 && ent.cardId !== 'EBG_Spell_014') {
        this.hotIds.delete(id);
        ent._coldInactive = true;
      } else if (z === 'SETASIDE' && ent._inactiveSinceTurn != null && ent._inactiveSinceTurn < newTurn - 1
        && !['HERO', 'HERO_POWER', 'BATTLEGROUND_TRINKET', 'BATTLEGROUND_QUEST_REWARD', 'GAME', 'PLAYER'].includes(ct)
        && ent.cardId !== 'EBG_Spell_014') {
        this.hotIds.delete(id);
        ent._coldInactive = true;
      }
    }
    if (!this.usePowerTaskList || this.appliedSource?.channel === 'PowerTaskList') {
      const protectedIds = new Set();
      for (const id of this.hotIds) {
        const t = this.entities.get(id)?.tags;
        if (!t) continue;
        if (Number.isSafeInteger(t.DARK_GIFT_ENTITY)) protectedIds.add(t.DARK_GIFT_ENTITY);
        if (Number.isSafeInteger(t.COPIED_FROM_ENTITY_ID)) protectedIds.add(t.COPIED_FROM_ENTITY_ID);
        if (Number.isSafeInteger(t.CREATOR)) protectedIds.add(t.CREATOR);
      }
      for (const id of this.uncompactedRemovedIds) {
        const ent = this.entities.get(id);
        if (!ent) { this.uncompactedRemovedIds.delete(id); continue; }
        if (ent._removedAtTurn == null || ent._removedAtTurn > newTurn - 4) continue;
        if (ent.cardId === 'EBG_Spell_014' || /^BG36_MidGameEffect_/.test(ent.cardId || '') || protectedIds.has(id)) continue;
        delete ent.publicBirthObservation;
        delete ent.zoneTransitions;
        delete ent.duelTagSnapshot;
        delete ent.latestRecruitSpellQuote;
        delete ent.couponAmountChanges;
        if (ent.tagSources) {
          for (const src of Object.values(ent.tagSources)) {
            if (src && Object.hasOwn(src, 'causes')) delete src.causes;
          }
        }
        ent._coldCompacted = true;
        this.uncompactedRemovedIds.delete(id);
      }
    }
  }

  // Entity=... 可能是 GameEntity、数字 ID、[entityName=... id=...] 或玩家名
  resolve(ref) {
    ref = ref.trim();
    if (ref === 'GameEntity') return this.gameEntityId;
    if (/^\d+$/.test(ref)) return Number(ref);
    const b = RE_BRACKET.exec(ref);
    if (b) {
      const m = RE_BRACKET_ID.exec(b[1]);
      return m ? Number(m[1]) : null;
    }
    if (this.nameToEntity.has(ref)) return this.nameToEntity.get(ref);
    // 酒馆战棋里只有两个 Player：自己和旅店老板。老板在 TAG_CHANGE 里用的是皮肤名，
    // 与 DebugPrintGame 里的名字不同，所以未知名字一律归给非人类玩家。
    const human = [...this.players.values()].find(p => p.isHuman);
    const other = [...this.players.values()].find(p => !p.isHuman);
    if (human && ref === human.name) return human.entityId;
    if (other) {
      this.nameToEntity.set(ref, other.entityId);
      return other.entityId;
    }
    return null;
  }

  feed(line) {
    this.lineNumber=(this.lineNumber||0)+1;
    if(this.options&&!this.options.complete&&line.trim()
      &&!line.includes('GameState.DebugPrintOptions() -')){
      this.finishOptions();
    }
    // EntityChoices is a multi-line block. Its options are complete once the
    // next non-EntityChoices log line arrives; CountMax is picks allowed, not
    // the number of offered entities.
    if (this.choices && !this.choices.complete && !line.includes('GameState.DebugPrintEntityChoices() -')) {
      this.finishChoices();
    }
    if (this.sendingChoices && !line.includes('GameState.SendChoices() -')) this.flushSentChoices();
    const taskHeader = RE_TASK_LIST.exec(line);
    if (taskHeader) {
      const fields=/^=(\d+)(?: ParentID=(\d+) PreviousID=(\d+))?(?: TaskCount=(\d+))?\s*$/.exec(taskHeader[1]),
        values=fields?.slice(1).map(v=>v==null?null:Number(v));
      if(!values||!values.every(n=>n===null||Number.isSafeInteger(n)&&n>=0)||values[0]<=0){
        this.lifeResourceLedger().task({id:null,line:this.lineNumber});this.activeTaskList=null;return;
      }
      const [id,parentId,previousId]=values;
      this.lifeResourceLedger().task({id,parentId,previousId,line:this.lineNumber});
      this.currentTaskListId = Math.max(this.currentTaskListId, id);
      const progress = this.mutationProgress();
      this.activeTaskList = { id, gameEntityId: this.gameEntityId,
        turn: this.entities.get(this.gameEntityId)?.tags.TURN,
        gsEpoch: progress.gsEpoch, ptlEpoch: progress.ptlEpoch,
        mutationStart: progress.matchedMutations };
      this.taskListAt = Date.now();
      this.emit('taskList', this.currentTaskListId);
      return;
    }
    const taskEnd = RE_TASK_END.exec(line);
    if (taskEnd) {
      this.lifeResourceLedger().taskEnd();
      const fields=/^=(\d+)\s*$/.exec(taskEnd[1]),id=fields?Number(fields[1]):null;
      const task = this.activeTaskList, progress = this.mutationProgress();
      if (Number.isSafeInteger(id)&&id>0&&task && task.id === id && !progress.mismatch
        && task.gsEpoch === progress.gsEpoch && task.ptlEpoch === progress.ptlEpoch) {
        this.completedTaskLists.set(task.id, { ...task,
          appliedMutations: progress.matchedMutations - task.mutationStart });
      }
      this.activeTaskList = null;
      this.emit('taskListEnd', id);
      return;
    }
    const m = RE_LINE.exec(line);
    if (!m) {
      if (line.includes('Truncating log')) {
        this.lifeResourceLedger().lost='life-resource-log-truncated';
        this.duelSnapshotGeneration++;this.duelSnapshotCurrent=null;
        this.emit('truncated');
      }
      return;
    }
    const [, channel, kind, body] = m;
    if (channel === 'GameState') {
      if (kind === 'DebugPrintGame') return this.onGameLine(body);
      if (kind === 'DebugPrintEntityChoices') return this.onChoicesLine(body);
      if (kind === 'DebugPrintEntitiesChosen') return this.onEntitiesChosenLine(body);
      if (kind === 'DebugPrintOptions') return this.onOptionsLine(body);
      if (kind === 'SendOption') return this.onSendOption(body);
      if (kind === 'SendChoices') return this.onSendChoicesLine(body);
      if (kind === 'DebugPrintPower') {
        this.gsPowerLines++;
        this.mutationProgress().observeGameState(body, this);
      }
      if (this.usePowerTaskList) return;
    } else if (kind !== 'DebugPrintPower') {
      return;
    } else {
      this.ptlPowerLines++;
      if (!this.usePowerTaskList) {
        this.usePowerTaskList = true;
        this.emit('channel', 'PowerTaskList');
      }
    }
    this.appliedSource={channel,line:this.lineNumber,gsPowerLines:this.gsPowerLines,ptlPowerLines:this.ptlPowerLines};
    this.onPowerLine(body);
    // A PTL record is evidence only after onPowerLine actually applied it.
    if (channel === 'PowerTaskList') this.mutationProgress().observeApplied(body, this);
  }

  onGameLine(body) {
    let m = RE_CLIENT_BUILD.exec(body);
    if (m) {
      const epoch = this.mutationProgress().gsEpoch;
      const build = Number(m[1]);
      if (epoch && this.clientBuild !== build) {
        this.observedClientBuild = { build, epoch };
        this.emit('clientBuild', build);
      }
      return;
    }
    m = RE_GAME_TYPE.exec(body);
    if (m) {
      this.gameType = m[1];
      this.formatType=null;
      this.pendingNames = new Map();
      this.currentTaskListId = 0;
      this.taskListAt = 0;
      this.emit('gameType', this.gameType);
      return;
    }
    m=RE_FORMAT_TYPE.exec(body);
    if(m){this.formatType=m[1];this.formatGameEpoch=this.mutationProgress().gsEpoch;
      this.emit('formatType',this.formatType);return;}
    m = RE_GAME_PLAYER_NAME.exec(body);
    if (m) {
      this.pendingNames.set(Number(m[1]), m[2]);
      this.applyName(Number(m[1]));
      const progress = this.mutationProgress();
      progress.gs.pendingNames = this.pendingNames;
      progress.gs.applyName(Number(m[1]));
    }
  }

  get clientBuild() {
    const observation = this.observedClientBuild;
    return observation?.epoch === this.mutationProgress().gsEpoch ? observation.build : null;
  }

  applyName(playerId) {
    const p = this.players.get(playerId);
    const name = this.pendingNames.get(playerId);
    if (p && name) {
      p.name = name;
      this.nameToEntity.set(name, p.entityId);
    }
  }

  refInfo(ref) {
    const id = ref ? this.resolve(ref) : null;
    const card = RE_BRACKET_CARD.exec(ref || '');
    return { entityId: id, cardId: card ? card[1] : (id != null && this.entities.get(id) ? this.entities.get(id).cardId : '') };
  }

  /**
   * 画面（动画那一路）是否已经播到最新这份合法操作列表产生的时刻。
   * 回合开始时服务器那一路先把整场战斗和新回合写完，动画要十几秒后才播到，这期间游戏不接受操作。
   * 已建立对应关系时，要求当前 options 之前的状态变更全部由 PTL 实际应用。
   * 缺少对应证据的旧日志保留原始行数逻辑；foundation 仍要求精确水位。
   */
  optionsCaughtUp(slack = 120) {
    return !!this.options && this.caughtUpTo(this.options.gsMark, slack);
  }

  caughtUpTo(gsMark, slack = 120) {
    if (!this.usePowerTaskList || gsMark == null) return true;
    const proof = this.physicalReadiness(gsMark);
    if (proof) return proof.ready;
    return this.ptlPowerLines + slack >= gsMark;
  }

  physicalReadiness(gsMark = this.options?.gsMark) {
    return this.mutationProgress().readiness(this, gsMark);
  }

  finishOptions() {
    if (!this.options || this.options.complete) return;
    this.options.complete = true;
    this.emit('optionsUpdated', this.options);
  }

  mutationProgress() {
    // Decision capture serializes own data with V8 and restores with
    // Object.assign. Prototypes disappear; hydrate before every public entry.
    if (!this.powerProgress || this.powerProgress.version !== 1) this.powerProgress = new AppliedPowerProgress(this);
    const progress = this.powerProgress;
    if (!(progress instanceof AppliedPowerProgress)) Object.setPrototypeOf(progress, AppliedPowerProgress.prototype);
    if (!(progress.gs instanceof PowerMutationCursor)) Object.setPrototypeOf(progress.gs, PowerMutationCursor.prototype);
    return progress;
  }

  onOptionsLine(raw) {
    const body = raw.trim();
    let m = RE_OPTIONS_HEAD.exec(body);
    if (m) {
      this.options = { id: Number(m[1]), seq: ++this.optionsSeq, list: [], gsMark: this.gsPowerLines, at: Date.now(), sent: false };
      this.options.complete=false;
      this.mutationProgress().captureOptions(this.options);
      this.optionSubIndent = null;
      this.emit('options', this.options);
      return;
    }
    if (!this.options) return;
    m = RE_OPTION.exec(body);
    if (m) {
      this.options.list.push({ index: Number(m[1]), type: m[2], ...this.refInfo(m[3]), error: m[4], targets: [], rootTargets: [], subOptions: [] });
      this.optionSubIndent = null;
      return;
    }
    const last = this.options.list[this.options.list.length - 1];
    if (!last) return;
    m = RE_OPTION_TARGET.exec(body);
    if (m) {
      const target = { index: Number(m[1]), ...this.refInfo(m[2]), error: m[3] };
      // Keep the historical union for callers that have not selected a branch.
      // Raw indentation supplies provenance; an old flattened capture cannot.
      last.targets.push(target);
      const indent = raw.length - raw.trimStart().length;
      const branch = this.optionSubIndent != null && indent > this.optionSubIndent
        ? last.subOptions.at(-1) : null;
      (branch ? branch.targets : last.rootTargets).push(target);
      return;
    }
    m = RE_OPTION_SUB.exec(body);
    if (m) {
      last.subOptions.push({ index: Number(m[1]), ...this.refInfo(m[2]), error: m[3], targets: [] });
      this.optionSubIndent = raw.length - raw.trimStart().length;
    }
  }

  onSendOption(body) {
    const m = RE_SEND_OPTION.exec(body.trim());
    if (!m) return;
    if (this.options) this.options.sent = true;
    const opt = this.options && this.options.list.find(o => o.index === Number(m[1]));
    this.emit('sendOption', {
      option: opt || null,
      subOption: Number(m[2]),
      target: Number(m[3]),
      position: Number(m[4]),
    });
  }

  onChoicesLine(body) {
    const head = RE_CHOICES_HEAD.exec(body);
    if (head) {
      if (this.choices && !this.choices.complete) this.finishChoices();
      const countMin = /\bCountMin=(\d+)/.exec(body);
      const countMax = /\bCountMax=(\d+)/.exec(body);
      this.choices = {
        id: Number(head[1]), player: head[2], taskList: Number(head[3]) || null,
        type: head[4], countMin: countMin ? Number(countMin[1]) : 1,
        countMax: countMax ? Number(countMax[1]) : 1, countsObserved: !!(countMin&&countMax), entities: [], complete: false,
        duelOptionsSeq:this.options?.seq??null,duelGsEpoch:this.mutationProgress().gsEpoch,
      };
      this.choiceAnnouncements ??= new Map();
      this.emit('choices', this.choices);
      return;
    }
    // 选项的来源（饰品商店、发现类随从……），执行器靠它区分要不要再点"确认"
    if (this.choices && /^\s*Source=/.test(body)) {
      const card = RE_BRACKET_CARD.exec(body);
      this.choices.source = card ? card[1] : '';
      this.choices.sourceEntityId = this.resolve(body.trim().slice('Source='.length));
      this.choices.sourcePlayerId = Number(/\bplayer=(\d+)/.exec(body)?.[1]) || null;
      this.choices.playerId = [...this.players.values()].find(p => p.name === this.choices.player)?.playerId ?? null;
      this.emit('choicesUpdated', this.choices);
      return;
    }
    const ent = RE_CHOICES_ENTITY.exec(body);
    if (ent && this.choices) {
      const id = this.resolve(ent[1]);
      const card = RE_BRACKET_CARD.exec(ent[1]);
      if (id != null) this.choices.entities.push({ id, cardId: card ? card[1] : '',
        ...this.choiceRef(ent[1]) });
      this.emit('choicesUpdated', this.choices);
    }
  }

  finishChoices() {
    const c = this.choices;
    c.complete = true;
    // A reannouncement cannot replace the source used to bind EntitiesChosen.
    if (!this.choiceAnnouncements.has(c.id)) this.choiceAnnouncements.set(c.id, c);
    this.emit('choicesUpdated', c);
  }

  choiceRef(ref) {
    return { ...this.refInfo(ref), playerId: Number(/\bplayer=(\d+)/.exec(ref)?.[1]) || null,
      zone: /\bzone=(\S+)/.exec(ref)?.[1] ?? null };
  }

  onSendChoicesLine(body) {
    const head = RE_SEND_CHOICES_HEAD.exec(body);
    if (head) {
      if (this.sendingChoices) this.flushSentChoices();
      const id = Number(head[1]);
      this.sendingChoices = {
        id, type: head[2], entities: [],
        expectedCount: this.choices && this.choices.id === id ? this.choices.countMax : 1,
      };
      return;
    }
    if (!this.sendingChoices) return;
    const selected = RE_SEND_CHOICES_ENTITY.exec(body.trim());
    if (!selected) return;
    const index = Number(selected[1]);
    this.sendingChoices.entities[index] = this.choiceRef(selected[2]);
    if (this.sendingChoices.entities.filter(Boolean).length >= this.sendingChoices.expectedCount) this.flushSentChoices();
  }

  flushSentChoices() {
    if (!this.sendingChoices) return;
    const sent = this.sendingChoices;
    this.sendingChoices = null;
    this.emit('choicesSent', sent);
  }

  // Client SendChoices is input evidence. This separate packet is the server's
  // final selection, which may arrive after the client has hidden the UI.
  onEntitiesChosenLine(body) {
    const head = /^id=(\d+) Player=(.*?) EntitiesCount=(\d+)/.exec(body);
    if (head) {
      const id = Number(head[1]), offer = this.choiceAnnouncements?.get(id);
      this.resolvingChoices = { id, type: offer?.type ?? null, player: head[2],
        playerId: [...this.players.values()].find(p => p.name === head[2])?.playerId ?? null,
        sourceEntityId: offer?.sourceEntityId ?? null, source: offer?.source ?? null,
        sourcePlayerId: offer?.sourcePlayerId ?? null, taskList: offer?.taskList ?? null,
        count: Number(head[3]), selectedEntities: [], selectedReferences: [], authoritative: true };
    } else {
      const selected = RE_CHOICES_ENTITY.exec(body);
      if (!selected || !this.resolvingChoices) return;
      const id = this.resolve(selected[1]);
      if (id != null) {
        this.resolvingChoices.selectedEntities.push(id);
        this.resolvingChoices.selectedReferences.push(this.choiceRef(selected[1]));
      }
    }
    const result = this.resolvingChoices;
    if (result && result.selectedEntities.length === result.count) {
      this.resolvingChoices = null;
      this.emit('choicesResolved', result);
    }
  }

  onPowerLine(raw) {
    const body = raw.trim();

    const tag = RE_TAG.exec(body);
    if (tag) {
      if (this.current != null) this.setTag(this.current, tag[1], tag[2], true);
      return;
    }
    if(this.current!=null){
      const e=this.entities.get(this.current);
      if(e?.tagSnapshot){
        e.tagSnapshot.complete=true;
        e.tagSnapshot.visibility=e.cardId&&e.tags.ZONE==='PLAY'?'public':e.cardId&&e.tags.ZONE==='HAND'?'local-known':'private-or-unknown';
        this.capturePublicMinionBirth(e);
        if((this.clientBuild===260747||this.clientBuild===258741)&&e.tags.CARDTYPE==='MINION'&&e.tags.ZONE==='PLAY')
          require('./data/season15-shop-lobby').observeStock(this,e);
        if(e.tagSnapshot.kind==='game')this.emit('gameSnapshot',e);
      }
    }
    if(this.duelSnapshotCurrent){
      const snapshot=this.duelSnapshotCurrent,entity=this.entities.get(snapshot.id);
      if(entity)entity.duelTagSnapshot={...snapshot,closed:true,publicAtClosure:snapshot.kind==='player'||!!entity.cardId&&entity.tags.ZONE==='PLAY'};
      this.duelSnapshotCurrent=null;
    }
    this.current = null;

    if(this.appliedSource?.channel==='PowerTaskList'&&body.startsWith('SUB_SPELL_')){
      const spawn=/^SUB_SPELL_START - SpellPrefabGUID=BaconFX_Generic_SpawnToHand_NoFX_Super_Fast:\w+ Source=(\d+) TargetCount=0$/.exec(body);
      const magneticCoins=/^SUB_SPELL_START - SpellPrefabGUID=ReuseFX_Generic_Impact_GoldCoins_Minion_Super:6e0426caeafc94c439a10bf445f8a6a8 Source=(\d+) TargetCount=1$/.exec(body);
      const pyro=/^SUB_SPELL_START - SpellPrefabGUID=ReuseFX_Fire_Missile_Fireball_Small_Smoky_Super_Simultaneous:fc03ba400118aa34fa06415567be779d Source=(\d+) TargetCount=1$/.exec(body);
      this.roastingShotSource=pyro?Number(pyro[1]):null;
      if(magneticCoins)this.lifeResourceLedger().magneticCoinAnimation(Number(magneticCoins[1]),this.entities,this.appliedSource,this.entities.get(this.gameEntityId));
      if(spawn||body==='SUB_SPELL_END'||body.startsWith('SUB_SPELL_START'))
        this.emit('handSpawn',{kind:spawn?'start':body==='SUB_SPELL_END'?'end':'other',
          sourceEntityId:spawn?Number(spawn[1]):null,line:this.appliedSource.line});
    }
    if(this.roastingShotSource!=null&&this.appliedSource?.channel==='PowerTaskList'&&body.startsWith('Targets[0] = ')){
      const sourceEntityId=this.roastingShotSource,targetEntityId=this.resolve(body.slice('Targets[0] = '.length));
      this.roastingShotSource=null;
      if(targetEntityId!=null)this.emit('roastingShot',{sourceEntityId,targetEntityId,line:this.appliedSource.line});
    }

    if (body === 'CREATE_GAME') {
      // GS may already have announced the mutations that PTL is about to play.
      // External reset() discards that ledger; the matching CREATE_GAME must not.
      const snapshotTaskId=this.appliedSource?.channel==='PowerTaskList'?this.activeTaskList?.id:null;
      this.reset(true);
      this.currentTaskListId=snapshotTaskId??0;
      if(snapshotTaskId==null)this.taskListAt=0;
      this.inGame = true;
      this.emit('createGame');
      return;
    }

    let m = RE_TAG_CHANGE.exec(body);
    if (m) {
      const id = this.resolve(m[1]);
      if (id != null) this.setTag(id, m[2], m[3], false);
      return;
    }

    m = RE_FULL_CREATE.exec(body);
    if (m) {
      const id=Number(m[1]);if(this.entities.delete(id)&&typeof this._indexedEntityCount==='number')this._indexedEntityCount--;
      this.coldRemovedIds?.delete?.(id);this.uncompactedRemovedIds?.delete?.(id);this.hotIds?.delete?.(id);
      const e = this.getOrCreate(id);
      e.cardId = m[2];
      e.tagSnapshot={kind:'full',complete:false,cardId:e.cardId,...this.appliedSource};
      e.duelTagSnapshot=null;
      delete e.invalidEntityPlaceholder;
      this.current = e.id;
      this.duelSnapshotCurrent={id:e.id,kind:'full',generation:this.duelSnapshotGeneration};
      this.emit('fullEntity', e);
      return;
    }
    m = RE_FULL_UPDATE.exec(body);
    if (m) {
      const id = this.resolve(m[1]);
      if (id != null) {
        const e = this.getOrCreate(id);
        if (m[2]) e.cardId = m[2];
        if (this.hotIds instanceof Set && e.tags.ZONE !== 'REMOVEDFROMGAME') {
          delete e._coldInactive;this.coldRemovedIds?.delete?.(id);this.uncompactedRemovedIds?.delete?.(id);this.hotIds.add(id);
        }
        e.tagSnapshot={kind:'full-update',complete:false,cardId:e.cardId,...this.appliedSource};
        // An applied FULL_ENTITY can explicitly describe an INVALID blank
        // placeholder. Preserve that provenance separately from CARDTYPE;
        // a missing type alone never establishes an empty/non-card entity.
        e.invalidEntityPlaceholder = !e.cardId && !m[2] && /\[cardType=INVALID\]/.test(m[1]);
        e.duelTagSnapshot=null;
        this.current = id;
        this.duelSnapshotCurrent={id,kind:'full',generation:this.duelSnapshotGeneration};
      }
      return;
    }
    const changedIdentity=RE_CHANGE.exec(body);
    m = RE_SHOW.exec(body) || changedIdentity;
    if (m) {
      const id = this.resolve(m[1]);
      if (id != null) {
        const e = this.getOrCreate(id);
        if (this.hotIds instanceof Set && e.tags.ZONE !== 'REMOVEDFROMGAME') {
          delete e._coldInactive;this.coldRemovedIds?.delete?.(id);this.uncompactedRemovedIds?.delete?.(id);this.hotIds.add(id);
        }
        const cube=changedIdentity&&e.cardId!==m[2]&&this.appliedSource?.channel==='PowerTaskList'&&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'
          ?_reqBrainTrinketSpecialists().mysteryCube.bindReplacement(this,e,m[2]):null;
        const heroTrinket=changedIdentity&&e.tags.CARDTYPE==='HERO_POWER'&&e.tags.ZONE==='PLAY'
          && require('./data/season15-hero-trinkets').heroTrinketSource(this.clientBuild,this.gameType,e.cardId);
        const trigger=changedIdentity&&e.tags.ZONE==='HAND'&&e.tags.SHIFTING_SPELL===1&&this.lifeResourceLedger().frames.at(-1);
        const scroll=trigger?.type==='TRIGGER'&&trigger.cardId==='BG34_Treasure_610e'
          &&trigger.owner===e.tags.CONTROLLER&&this.entities.get(trigger.entityId)?.tags.ATTACHED===id;
        const continued=changedIdentity?require('./data/current-visible-state').identityContinuations(e,m[2],
          this.appliedSource,heroTrinket?'season15-hero-trinket':scroll?'timewarp-scroll':cube,this.clientBuild):{};
        if(changedIdentity&&e.cardId!==m[2]&&this.appliedSource?.channel==='PowerTaskList'){
          const eggs=require('./brain/hand-transform-lifecycle');
          if(eggs.isEgg(e.cardId))eggs.recordEggChange(e,m[2],this.appliedSource,this.entities.get(this.gameEntityId)?.tags.TURN);
          if(e.cardId==='BG36_520t')require('./brain/spend-chest').recordInPlaceOpening(
            e,m[2],this.appliedSource,this.lifeResourceLedger().frames);
          const activeForms=this.lifeResourceLedger().frames;
          const formFrame=activeForms.at(-1);
          if(formFrame?.cardId==='BG30_804'&&formFrame.targetId===id&&['PLAY','POWER'].includes(formFrame.type)){
            const play=activeForms.findLast(f=>f.type==='PLAY'&&f.cardId===formFrame.cardId&&f.entityId===formFrame.entityId);
            require('./brain/stable-evolution').recordChange(e,m[2],formFrame,play,this.appliedSource.line);
          }
          const source=activeForms.findLast(f=>['PLAY','POWER'].includes(f.type)
            &&(f.cardId==='BG28_830'||['EBG_Spell_017','BG34_Treasure_955'].includes(f.cardId)&&f.targetId===id));
          if(source){
            const play=activeForms.findLast(f=>f.type==='PLAY'&&f.cardId===source.cardId&&f.entityId===source.entityId&&f.owner===source.owner);
            e[source.cardId==='BG28_830'?'shopGoldenChange':'targetedGoldenChange']={sourceEntityId:source.entityId,owner:source.owner,frameId:source.frameId,
              frameLine:source.line,line:this.appliedSource.line,from:e.cardId,to:m[2],
              changedInZone:e.tags.ZONE,changedController:e.tags.CONTROLLER,...(play?{playFrameId:play.frameId}:{})};
          }
          const replacement=this.lifeResourceLedger().frames.findLast(f=>f.cardId==='TB_BaconShop_HP_052'&&['PLAY','POWER'].includes(f.type));
          const unlock=this.lifeResourceLedger().frames.findLast(f=>['BG31_HERO_811p','BG31_HERO_811p2'].includes(f.cardId)&&['PLAY','POWER'].includes(f.type));
          if(unlock&&e.id===unlock.entityId)e.zergUnlockChanges=[...(e.zergUnlockChanges||[]),{
            sourceEntityId:unlock.entityId,sourceCardId:unlock.cardId,owner:unlock.owner,
            frameId:unlock.frameId,frameLine:unlock.line,line:this.appliedSource.line,channel:this.appliedSource.channel,from:e.cardId,to:m[2]}];
          if(replacement)e.arcaneReplacementChanges=[...(e.arcaneReplacementChanges||[]),{
            sourceEntityId:replacement.entityId,sourceCardId:replacement.cardId,owner:replacement.owner,
            frameId:replacement.frameId,frameLine:replacement.line,line:this.appliedSource.line,from:e.cardId,to:m[2]}];
          const current=require('./data/current-visible-state'),frames=this.lifeResourceLedger().frames,
            trinketReplacement=frames.findLast(f=>current.TRINKET_REPLACEMENT_IDS.has(f.cardId)&&f.entityId===e.id);
          if(trinketReplacement)e.trinketReplacementChanges=[...(e.trinketReplacementChanges||[]),{
            sourceEntityId:trinketReplacement.entityId,sourceCardId:trinketReplacement.cardId,owner:trinketReplacement.owner,
            frameId:trinketReplacement.frameId,frameLine:trinketReplacement.line,line:this.appliedSource.line,
            channel:this.appliedSource.channel,from:e.cardId,to:m[2],
            ...(trinketReplacement.cardId===current.QUARTERMASTER_HOOK?{paymentFrames:frames
              .filter(f=>f.owner===trinketReplacement.owner&&['PLAY','POWER'].includes(f.type))
              .map(f=>f.frameId)}:{}),
            ...(trinketReplacement.cardId===current.TRANSMUTATION_RUNE?{runeSpellFrames:
              _reqBrainTrinketSpecialists().runeOfTransmutation.castFrames(frames,trinketReplacement.owner)}:{})}];
        }
        const previousHandCard=changedIdentity&&e.tags.ZONE==='HAND'&&e.cardId!==m[2]?e.cardId:null;
        if (m[2]) e.cardId = m[2];
        e.tagSnapshot={kind:'reveal-or-change',complete:false,cardId:e.cardId,...this.appliedSource};
        const changeRef=changedIdentity&&this.appliedSource?.channel==='PowerTaskList'
          &&/\bid=\d+ zone=(\w+) zonePos=(\d+) cardId=(\S*) player=(\d+)\]$/.exec(m[1]);
        if(changeRef)e.tagSnapshot.changeRef={
          zone:changeRef[1],position:Number(changeRef[2]),cardId:changeRef[3],controller:Number(changeRef[4]),
        };
        if(previousHandCard)e.tagSnapshot.previousCardId=previousHandCard;
        if(!changedIdentity&&m[2])e.tagSnapshot.revealedCardId=m[2];
        if(Object.keys(continued).length)e.tagSources={...e.tagSources,...continued};
        delete e.invalidEntityPlaceholder;
        e.duelTagSnapshot=null;
        this.current = id;
      }
      return;
    }
    m = RE_HIDE.exec(body);
    if (m) {
      const id = this.resolve(m[1]);
      if(id!=null&&this.entities.has(id)){
        const entity=this.entities.get(id);entity.duelTagSnapshot=null;
        entity.tagSnapshot??={kind:'hidden-boundary',complete:false,cardId:entity.cardId,...this.appliedSource};
        entity.tagSnapshot.visibility='private-or-unknown';entity.tagSnapshot.hiddenAt=this.appliedSource?.line??this.lineNumber;
      }
      if (id != null) this.setTag(id, m[2], m[3], false);
      return;
    }

    m = RE_BLOCK_START.exec(body);
    if (m) {
      this.blockDepth++;
      const sourceId=this.resolve(m[2]),target=/\bTarget=(\[.*?\]|\d+)(?:\s|$)/.exec(body);
      const groupedSources=m[1]==='TRIGGER'&&m[2].includes('],[entityName=')
        ? [...m[2].matchAll(/\[entityName=.*?\bid=(\d+)\b/g)].map(match=>Number(match[1])) : null;
      const triggerKeyword=/\bTriggerKeyword=(\S+)/.exec(body)?.[1]??null,effectCardId=/\bEffectCardId=(\S*)/.exec(body)?.[1]||null;
      const parsedIndex=/\bEffectIndex=(-?\d+)\b/.exec(body),effectIndex=parsedIndex?Number(parsedIndex[1]):null;
      const branch=/\bSubOption=(-?\d+)\b/.exec(body),subOption=branch?Number(branch[1]):null;
      const ledger=this.lifeResourceLedger(),frame=ledger.start({type:m[1],entity:this.entities.get(sourceId),targetId:target?this.resolve(target[1]):null,triggerKeyword,effectCardId,effectIndex,subOption,source:this.appliedSource,
        entities:this.entities,game:this.entities.get(this.gameEntityId),clientBuild:this.clientBuild,gameType:this.gameType});
      // Sale triggers and their applied stat updates can use separate tasks.
      if(frame.channel==='PowerTaskList'&&frame.type==='TRIGGER'&&frame.triggerKeyword==='4955'
        &&require('./brain/baller-sale-effect').isBallerId(frame.cardId))
        this.ballerSaleTrigger={streamId:ledger.streamId,epoch:ledger.epoch,taskListId:frame.taskListId,
          line:frame.line,entityId:frame.entityId,cardId:frame.cardId,owner:frame.owner};
      this.emit('blockStart', { type: m[1], entityId: this.resolve(m[2]) });
      this.emit('blockStartDetail', {type:m[1],entityId:sourceId,targetId:target?this.resolve(target[1]):null,
        triggerKeyword,effectCardId,effectIndex,
        ...(groupedSources?{sourceEntityIds:groupedSources}:{}),
        frameId:frame?.frameId??null,streamId:ledger.streamId,epoch:ledger.epoch,observation:{...this.appliedSource}});
      return;
    }
    if (body === 'BLOCK_END') {
      this.blockDepth = Math.max(0, this.blockDepth - 1);
      const ledger=this.lifeResourceLedger(),frame=ledger.end({source:this.appliedSource});
      if (frame?.missionHandReward && frame.completed)
        require('./brain/season15/travel-winner-receipt').close(frame,this.entities,this.players);
      if(frame?.chestHatch&&frame.completed){
        const reward=this.entities.get(frame.entityId);
        if(reward.cardId===frame.chestHatch.to)
          reward.chestHatch={...frame.chestHatch,frameId:frame.frameId,frameLine:frame.line,closedLine:frame.completedAtSource.line};
      }
      if(frame?.type==='POWER'&&frame.channel==='PowerTaskList'){
        const actor=this.entities.get(frame.entityId);
        if((this.clientBuild===260747||this.clientBuild===258741)&&this.gameType==='GT_BATTLEGROUNDS'&&frame.completed&&frame.cardId==='BG26_146')
          require('./brain/inherited-magnetic-end-turn').recordHypnoMerge(frame,this.entities);
        for(const tag of SOURCE_USE_TAGS)for(const cause of actor?.tagSources?.[tag]?.causes||[])
          if(cause.frameId===frame.frameId)Object.assign(cause,{completed:frame.completed,
            completedAtSource:{...frame.completedAtSource}});
      }
      if(frame?.channel==='PowerTaskList'&&(['BGS_078','TB_BaconUps_135','BG36_243','BG36_243_G'].includes(frame.cardId)
        ||ledger.frames.some(f=>['BGS_078','TB_BaconUps_135'].includes(f.cardId)&&f.triggerKeyword==='RALLY'))){
        const bobOwners=new Set(this.activeEntities().filter(e=>/^TB_BaconShopBob/.test(e.cardId||'')
          &&e.tags.CARDTYPE==='HERO'&&e.tags.ZONE==='PLAY').map(e=>e.tags.CONTROLLER));
        for(const e of this.activeEntities())if(e.tags.CARDTYPE==='MINION'&&e.tags.ZONE==='PLAY'&&bobOwners.has(e.tags.CONTROLLER))
          for(const tag of ['ATK','HEALTH'])for(const cause of e.tagSources?.[tag]?.causes||[])
            if(cause.frameId===frame.frameId)Object.assign(cause,{completed:frame.completed,completedAtSource:{...frame.completedAtSource}});
      }
      this.emit('blockEnd');
      if(frame)this.emit('blockEndDetail',{...frame,streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost});
      return;
    }

    m = RE_GAME_ENTITY.exec(body);
    if (m) {
      this.gameEntityId = Number(m[1]);
      const game = this.getOrCreate(this.gameEntityId);
      game.cardId = 'GAME';
      game.tagSnapshot = {kind:'game',complete:false,cardId:'GAME',...this.appliedSource};
      this.current = this.gameEntityId;
      return;
    }
    m = RE_PLAYER.exec(body);
    if (m) {
      const entityId = Number(m[1]);
      const playerId = Number(m[2]);
      this.getOrCreate(entityId);
      this.entities.get(entityId).tagSnapshot={kind:'player',complete:false,cardId:'',...this.appliedSource};
      this.players.set(playerId, { entityId, playerId, name: null, isHuman: m[3] !== '0',duelIsAI:m[4]==='0' });
      this.applyName(playerId);
      this.current = entityId;
      this.duelSnapshotCurrent={id:entityId,kind:'player',generation:this.duelSnapshotGeneration};
    }
  }

  capturePublicMinionBirth(e){
    const snapshot=e.tagSnapshot,t=e.tags;
    if(e.publicBirthObservation||!e.cardId||t.CARDTYPE!=='MINION'||t.ZONE!=='PLAY'
      ||snapshot?.kind!=='full'||snapshot.complete!==true||snapshot.visibility!=='public'
      ||snapshot.cardId!==e.cardId||snapshot.channel!=='PowerTaskList'||this.appliedSource?.channel!=='PowerTaskList')return;
    const keys=['CARDTYPE','CONTROLLER','ZONE','CARDRACE','CARDRACE2','DORMANT','HAS_DARK_GIFT','DARK_GIFT_ENTITY'];
    e.publicBirthObservation={schema:'public-minion-birth/v1',entityId:e.id,cardId:e.cardId,
      snapshot:structuredClone(snapshot),tags:Object.fromEntries(keys.filter(k=>Object.hasOwn(t,k)).map(k=>[k,t[k]])),
      tagSources:structuredClone(Object.fromEntries(keys.filter(k=>Object.hasOwn(e.tagSources||{},k)).map(k=>[k,e.tagSources[k]]))),
      causes:this.lifeResourceLedger().frames.map(f=>({frameId:f.frameId,type:f.type,entityId:f.entityId,
        cardId:f.cardId,owner:f.owner,channel:f.channel,line:f.line})),
      completedAt:{channel:this.appliedSource.channel,line:this.appliedSource.line}};
  }

  setTag(id, name, value, initial) {
    name = tagName(name);
    const e = this.getOrCreate(id);
    if(name==='ZONE'&&value!=='PLAY')e.duelTagSnapshot=null;
    const hadPrevious=Object.hasOwn(e.tags,name),prev = e.tags[name],previousSource=e.tagSources?.[name];
    e.tags[name] = /^-?\d+$/.test(value) ? Number(value) : value;
    e.tagSources??={};e.tagSources[name]={...this.appliedSource,cardId:e.cardId||null,initial:initial===true};
    const pioneerCharge=name==='TAG_SCRIPT_DATA_NUM_1'&&['BG31_327','BG31_327_G'].includes(e.cardId)&&!initial;
    const statAttachmentTag=(name==='ZONE'||name==='TAG_SCRIPT_DATA_NUM_1'||name==='TAG_SCRIPT_DATA_NUM_2')
      &&require('./brain/stat-attachment-receipt').recordsProvenance(e.cardId,name);
    const economyMarkSlot=(e.cardId==='BG35_152pe'&&/^TAG_SCRIPT_DATA_NUM_[12]$/.test(name))
      ||(e.cardId==='BG35_150pe'&&/^TAG_SCRIPT_DATA_NUM_[123]$/.test(name));
    if(this.appliedSource?.channel==='PowerTaskList'&&(pioneerCharge||statAttachmentTag||economyMarkSlot)){
      e.tagSources[name].causes=this.lifeResourceLedger().frames.map(f=>({frameId:f.frameId,type:f.type,
        entityId:f.entityId,cardId:f.cardId,owner:f.owner,line:f.line,targetId:f.targetId,
        subOption:f.subOption,triggerKeyword:f.triggerKeyword}));
      if(statAttachmentTag&&this.activeTaskList)e.tagSources[name].taskListId=this.activeTaskList.id;
    }
    if(this.appliedSource?.channel==='PowerTaskList'&&this.ballerSaleTrigger
      &&['ZONE','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].includes(name)
      &&require('./brain/baller-sale-effect').isSaleMark(e.cardId)){
      const ledger=this.lifeResourceLedger(),trigger=this.ballerSaleTrigger;
      if(trigger.streamId===ledger.streamId&&trigger.epoch===ledger.epoch&&ledger.taskBelongsTo(trigger.taskListId)){
        e.tagSources[name].ballerSaleTrigger=trigger;
        if(name!=='ZONE')e.tagSources[name].ballerSalePrevious=hadPrevious?prev:0;
      }
    }
    const keywordUpdate=(this.clientBuild===260747||this.clientBuild===258741)&&!initial&&e.tags[name]===1&&e.tags.ZONE==='PLAY'
      &&bubbleKeywords.keysForBuild(this.clientBuild).includes(name);
    const keywordGrant=keywordUpdate&&(bubbleKeywords.BUBBLE_GUNNER_IDS.has(e.cardId)
      ||this.lifeResourceLedger().frames.at(-1)?.cardId==='BG37_Giant_889');
    if((keywordGrant||SOURCE_USE_TAGS.includes(name))&&this.appliedSource?.channel==='PowerTaskList')
      e.tagSources[name].causes=this.lifeResourceLedger().frames.map(f=>({frameId:f.frameId,type:f.type,
        entityId:f.entityId,cardId:f.cardId,owner:f.owner,channel:f.channel,line:f.line,completed:false}));
    if(['ATK','HEALTH'].includes(name)&&e.tags.CARDTYPE==='MINION'&&this.appliedSource?.channel==='PowerTaskList'){
      const frames=this.lifeResourceLedger().frames,
        play=!initial&&frames.find(f=>f.type==='PLAY'&&f.cardId==='BG28_521'&&f.owner===e.tags.CONTROLLER);
      if(play)e.tagSources[name].acquisitionCast={frameId:play.frameId,entityId:play.entityId,
        zone:e.tags.ZONE,leafFrameId:frames.at(-1).frameId};
      const heldBattlecryReplay=frames.some(f=>f.type==='PLAY'&&f.cardId==='BG28_883'&&f.owner===e.tags.CONTROLLER);
      if(e.tags.ZONE==='PLAY'&&(heldBattlecryReplay||frames.some(f=>['BGS_078','TB_BaconUps_135'].includes(f.cardId)&&f.triggerKeyword==='RALLY')
        &&this.activeEntities().some(hero=>/^TB_BaconShopBob/.test(hero.cardId||'')
          &&hero.tags.CARDTYPE==='HERO'&&hero.tags.ZONE==='PLAY'&&hero.tags.CONTROLLER===e.tags.CONTROLLER)))
        e.tagSources[name].causes=frames.map(f=>({frameId:f.frameId,type:f.type,
          entityId:f.entityId,cardId:f.cardId,owner:f.owner,targetId:f.targetId,channel:f.channel,line:f.line,
          triggerKeyword:f.triggerKeyword,effectCardId:f.effectCardId,completed:false}));
    }
    // Reveals can close in SETASIDE before the actual HAND/PLAY transition.
    // The later applied zone event makes that known identity visible now;
    // it does not reopen a HIDE_ENTITY boundary or an incomplete packet.
    if(name==='ZONE'&&['PLAY','HAND'].includes(e.tags.ZONE)&&e.cardId&&e.tagSnapshot?.complete===true
      &&e.tagSnapshot.cardId===e.cardId&&e.tagSnapshot.channel==='PowerTaskList'
      &&this.appliedSource?.channel==='PowerTaskList'&&!Object.hasOwn(e.tagSnapshot,'hiddenAt')){
      e.tagSnapshot.visibility=e.tags.ZONE==='PLAY'?'public':'local-known';
      e.tagSnapshot.visibilityLine=this.appliedSource.line;
    }
    if(name==='ZONE'&&e.tags.ZONE==='PLAY')this.capturePublicMinionBirth(e);
    // Cumulative spell marks can retain an old CREATOR. Bind a changed
    // amount to its applied cast frame, rather than to a plausible delta.
    // When an accumulated mark's amount is memory-only, the same applied
    // cast provenance on its recipient's actual stat update anchors its use.
    if(this.appliedSource?.channel==='PowerTaskList'&&(['BG28_845e','BG32_337e'].includes(e.cardId)&&/^TAG_SCRIPT_DATA_NUM_[12]$/.test(name)
      ||e.tags.CARDTYPE==='MINION'&&['ATK','HEALTH'].includes(name)
        &&this.lifeResourceLedger().frames.some(f=>f.cardId==='BG28_845')))
      e.tagSources[name].causes=this.lifeResourceLedger().frames.map(f=>({frameId:f.frameId,type:f.type,entityId:f.entityId,cardId:f.cardId,
        owner:f.owner,channel:f.channel,line:f.line}));
    const shopSpell=(name==='COST'||name==='HAS_DRAG_TO_BUY')&&e.tags.ZONE==='PLAY'&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE);
    if(name==='HAS_DRAG_TO_BUY'&&!initial&&shopSpell&&e.tags[name]===1&&this.appliedSource?.channel==='PowerTaskList')
      e.tagSources[name].frameId=this.lifeResourceLedger().frames.at(-1)?.frameId;
    const couponAmountUpdate=['BG31_330e','BG31_HERO_006pe'].includes(e.cardId)&&name==='TAG_SCRIPT_DATA_NUM_1';
    if(name==='COST'&&!initial&&this.appliedSource?.channel==='PowerTaskList'&&shopSpell&&previousSource?.cardId===e.cardId
      &&previousSource.channel==='PowerTaskList'&&Number.isSafeInteger(prev)&&prev>e.tags.COST&&e.tags.COST>=0){
      const ledger=this.lifeResourceLedger(),purchase=e.tagSources.HAS_DRAG_TO_BUY,
        frame=ledger.frames.at(-1),snapshot=e.tagSnapshot,prior=e.latestRecruitSpellQuote;
      const openingQuote=previousSource.initial&&snapshot?.complete&&snapshot.cardId===e.cardId
        &&snapshot.channel==='PowerTaskList'&&previousSource.line>=snapshot.line
        &&e.tags.TAG_LAST_KNOWN_COST_IN_HAND===prev
        &&frame&&purchase?.frameId===frame.frameId&&e.tags.HAS_DRAG_TO_BUY===1
        &&purchase.line>previousSource.line&&e.zoneTransitions?.some(z=>z.initial&&(z.from==null||z.from==='SETASIDE')
          &&z.to==='PLAY'&&z.cardId===e.cardId&&z.channel==='PowerTaskList'&&z.line>=snapshot.line&&z.line<purchase.line);
      e.latestRecruitSpellQuote={cardId:e.cardId,controller:e.tags.CONTROLLER,from:prev,to:e.tags.COST,
        ...(openingQuote?{openingQuote:{bornAt:snapshot.line,priceLine:previousSource.line,activationFrameId:frame.frameId}}:{}),
        ...(prior?.line===previousSource.line&&prior.cardId===e.cardId&&prior.controller===e.tags.CONTROLLER
          &&prior.streamId===ledger.streamId&&prior.epoch===ledger.epoch?{prior}:{}),
        line:this.appliedSource.line,streamId:ledger.streamId,epoch:ledger.epoch,
        causes:ledger.frames.map(f=>({frameId:f.frameId,owner:f.owner}))};
    }
    if(e.cardId==='BG36_MagicItem_305'&&name==='TAG_SCRIPT_DATA_NUM_1'&&!initial&&e.tags.ZONE==='PLAY'
      &&this.appliedSource?.channel==='PowerTaskList')_reqBrainTrinketSpecialists().runeOfTransmutation
      .observeCounter(e,prev,e.tags[name],this.lifeResourceLedger().frames,this.appliedSource.line);
    if((name==='ZONE'||couponAmountUpdate)&&this.appliedSource?.channel==='PowerTaskList'){
      const causes=this.lifeResourceLedger().frames.map(f=>({frameId:f.frameId,type:f.type,entityId:f.entityId,cardId:f.cardId,triggerKeyword:f.triggerKeyword,targetId:f.targetId,effectIndex:f.effectIndex,
        owner:f.owner,channel:f.channel,line:f.line,taskListId:f.taskListId}));
      if(couponAmountUpdate){
        e.tagSources[name].causes=causes;
        e.couponAmountChanges=[...(e.couponAmountChanges||[]),{
          cardId:e.cardId,from:hadPrevious?prev:null,to:e.tags[name],line:this.appliedSource.line,
          controller:e.tags.CONTROLLER,creator:e.tags.CREATOR,attached:e.tags.ATTACHED,causes
        }].slice(-16);
      }
      else{
        // Preserve HAND -> consumed order across generated triples.
        const affected = e.tagSources?.LAST_AFFECTED_BY;
        const fromSetAside = hadPrevious && prev === 'SETASIDE' && e.tags.ZONE === 'HAND';
        e.zoneTransitions=[...(e.zoneTransitions||[]),{cardId:e.cardId,from:hadPrevious?prev:null,to:e.tags[name],
          initial:initial===true,channel:this.appliedSource.channel,line:this.appliedSource.line,causes,
          ...(fromSetAside && affected?.channel === 'PowerTaskList' ? { lastAffectedBy: e.tags.LAST_AFFECTED_BY } : {}),
          ...(this.activeTaskList?{taskListId:this.activeTaskList.id}:{})}].slice(-16);
      }
    }
    if(name==='ZONE'){
      const turnNow=this.entities.get(this.gameEntityId)?.tags?.TURN??0;
      if(e.tags.ZONE==='REMOVEDFROMGAME'){
        this.hotIds?.delete?.(id);this.coldRemovedIds?.add?.(id);
        if(!e._coldCompacted)this.uncompactedRemovedIds?.add?.(id);
        e._removedAtTurn=turnNow;delete e._inactiveSinceTurn;
      }else{
        this.coldRemovedIds?.delete?.(id);this.uncompactedRemovedIds?.delete?.(id);
        if(this.hotIds instanceof Set)this.hotIds.add(id);
        delete e._removedAtTurn;delete e._coldInactive;
        if(e.tags.ZONE==='GRAVEYARD'||e.tags.ZONE==='SETASIDE')e._inactiveSinceTurn=turnNow;
        else delete e._inactiveSinceTurn;
      }
    }
    this.lifeResourceLedger().tag(e,name,prev,e.tags[name],{initial,source:this.appliedSource,hadPrevious,
      game:this.entities.get(this.gameEntityId),clientBuild:this.clientBuild});
    if (!initial) this.emit('tagChange', { entity: e, tag: name, prev, value: e.tags[name] });
    if(!initial&&id===this.gameEntityId&&name==='TURN'&&Number.isSafeInteger(e.tags.TURN))
      this.maintainEntityLifecycle(e.tags.TURN);
  }
  lifeResourceLedger(){return this.lifeResources=lreMod().LifeResourceEvents.restore(this.lifeResources);}
  lifeResourceWatermark(){return this.lifeResourceLedger().watermark();}
  lifeResourceEvidenceSince(mark){return this.lifeResourceLedger().since(mark);}
}

// Only mutation descriptions are retained from GS. These cursors never feed the
// entity table or emit gameplay events. Full-entity create/update syntax and
// numeric/named references normalize to the same applied state operation.
function mutationRecord(raw, cursor, applied = false, physical = null) {
  const body = raw.trim();
  const value = v => /^-?\d+$/.test(v) ? Number(v) : v;
  const tag = (id, name, v, initial) => {
    name = tagName(name); v = value(v);
    if (id == null || (applied && cursor.entities.get(id)?.tags[name] !== v)) return false;
    if(!applied&&['ZONE','CARDTYPE'].includes(name)){
      cursor.cosmeticScopes ||= new Map();
      cursor.cosmeticScopes.set(id,{...cursor.cosmeticScopes.get(id),[name]:v});
    }
    // The client may reorder repeated PET animation events independently of
    // gameplay. Preserve their parsed values, but exclude only this confirmed
    // cosmetic event from the input-readiness correspondence. Initial values,
    // identities and every gameplay field still require their original proof.
    const scope=applied?cursor.entities.get(id)?.tags
      :cursor.cosmeticScopes?.get(id)||physical?.entities.get(id)?.tags;
    const cardId=applied?cursor.entities.get(id)?.cardId:cursor.cards.get(id);
    if(!initial&&name==='PET_EVENT_ID'&&scope?.ZONE==='COSMETIC'&&scope.CARDTYPE==='PET'
      &&/^PET_/.test(cardId||''))return null;
    if (!applied && id === cursor.gameEntityId && ['TURN', 'STEP'].includes(name)) cursor[name] = v;
    return [initial ? 'initial' : 'tag', id, name, v];
  };
  let m = RE_TAG.exec(body);
  if (m) return tag(cursor.current, m[1], m[2], true);
  cursor.current = null;
  m = RE_TAG_CHANGE.exec(body) || RE_HIDE.exec(body);
  if (m) return tag(cursor.resolve(m[1]), m[2], m[3], false);
  m = RE_FULL_CREATE.exec(body);
  const create = !!m;
  if (!m) m = RE_FULL_UPDATE.exec(body) || RE_SHOW.exec(body) || RE_CHANGE.exec(body);
  if (m) {
    const id = create ? Number(m[1]) : cursor.resolve(m[1]);
    if (id == null) return false;
    cursor.current = id;
    if (applied) {
      const e = cursor.entities.get(id);
      if (!e || (m[2] && e.cardId !== m[2])) return false;
      return ['entity', id, e.cardId];
    }
    if (create || m[2]) cursor.cards.set(id, m[2]);
    return ['entity', id, cursor.cards.get(id) || ''];
  }
  m = RE_GAME_ENTITY.exec(body);
  if (m) {
    const id = Number(m[1]);
    if (applied && (cursor.gameEntityId !== id || cursor.entities.get(id)?.cardId !== 'GAME')) return false;
    cursor.current = cursor.gameEntityId = id;
    if (!applied) cursor.cards.set(id, 'GAME');
    return ['game', id];
  }
  m = RE_PLAYER.exec(body);
  if (m) {
    const entityId = Number(m[1]), playerId = Number(m[2]), isHuman = m[3] !== '0';
    cursor.current = entityId;
    if (applied) {
      const player = cursor.players.get(playerId);
      if (player?.entityId !== entityId || player.isHuman !== isHuman) return false;
    } else {
      cursor.players.set(playerId, { entityId, playerId, name: null, isHuman,duelIsAI:m[4]==='0' });
      cursor.applyName(playerId);
    }
    return ['player', entityId, playerId, isHuman];
  }
  return null; // Blocks, metadata and other rows do not mutate the entity table.
}

class PowerMutationCursor {
  constructor(parser) {
    this.current = null;
    this.gameEntityId = null;
    this.players = new Map();
    this.nameToEntity = new Map();
    this.pendingNames = parser.pendingNames;
    this.cards = new Map();
    this.TURN = null;
    this.STEP = null;
  }

  resolve(ref) { return PowerParser.prototype.resolve.call(this, ref); }
  applyName(id) { return PowerParser.prototype.applyName.call(this, id); }
}

function reorderAppliedTag(queue, record, parser) {
  if (!queue || queue.offset >= queue.pending.length || record[0] !== 'tag') return false;
  const key = JSON.stringify(record), entity = parser.entities.get(record[1]);
  const head = JSON.parse(queue.pending[queue.offset]);
  // PTL can apply an enchantment tag to its blank placeholder before the
  // FULL/SHOW records. Those identity records remain pending and mandatory.
  const earlyReveal = entity && !entity.cardId
    && (entity.tags.CARDTYPE == null || entity.tags.CARDTYPE === 'INVALID')
    && head[0] === 'entity' && head[2] === ''
    && queue.pending.slice(queue.offset + 1).some(raw => {
      const item = JSON.parse(raw);
      return item[0] === 'entity' && item[2] !== '';
    });
  for (let i = queue.offset; i < queue.pending.length; i++) {
    const item = JSON.parse(queue.pending[i]);
    if (earlyReveal && item[0] === 'entity') continue;
    if (item[0] !== 'tag' && !(earlyReveal && item[0] === 'initial')) return false;
    if (item[2] !== record[2]) continue;
    // Different fields commute; updates (including initial values) to the
    // SAME field never do. Never skip its first still-required value.
    if (queue.pending[i] !== key) return false;
    queue.pending.splice(queue.offset, 0, queue.pending.splice(i, 1)[0]);
    return true;
  }
  return false;
}

function matchCombatMonkeyDisplayUpdate(queue, record, parser, body) {
  const [kind, id, tag] = record;
  if (kind !== 'tag' || tag !== '479' || (parser.clientBuild !== 260747 && parser.clientBuild !== 258741)
    || parser.gameType !== 'GT_BATTLEGROUNDS' || !body.includes('UNKNOWN ENTITY [cardType=INVALID]')) return false;
  const turn = parser.entities.get(parser.gameEntityId)?.tags.TURN;
  const monkey = parser.entities.get(id);
  if (!Number.isInteger(turn) || turn % 2 !== 0 || monkey?.cardId !== 'BG37_330t'
    || monkey.tags.ZONE !== 'PLAY' || !Number.isInteger(monkey.tags.ATK)) return false;
  const first = queue.pending.findIndex((item, index) => index >= queue.offset && JSON.parse(item)[2] === tag);
  const intermediate = JSON.stringify(['tag', id, tag, monkey.tags.ATK]);
  if (first < 0 || queue.pending[first] !== intermediate || queue.pending[first + 1] !== JSON.stringify(record)) return false;
  // The early display update can show the next attack value while the real
  // ATK still has the intermediate value. The next display update and both
  // real ATK mutations retain their ordinary matching requirements.
  queue.pending.splice(queue.offset, 0, queue.pending.splice(first, 1)[0]);
  return true;
}

class AppliedPowerProgress {
  constructor(parser) {
    this.version = 1;
    this.gsEpoch = 0;
    this.ptlEpoch = 0;
    this.startGameState(parser);
  }

  startGameState(parser) {
    this.gs = new PowerMutationCursor(parser);
    delete this.botanistChoice;
    this.botanistQualityFrames = [];
    this.queues = new Map();
    this.gsMutations = 0;
    this.appliedMutations = 0;
    this.matchedMutations = 0;
    this.mismatch = null;
    this.target = null;
  }

  observeGameState(body, parser) {
    if (body.trim() === 'CREATE_GAME') {
      this.gsEpoch++;
      this.startGameState(parser);
      return;
    }
    if (!this.gsEpoch) return; // Partial logs cannot establish correspondence.
    this.gs.pendingNames = parser.pendingNames;
    const record = mutationRecord(body, this.gs, false, parser);
    if (parser.observedClientBuild?.epoch===this.gsEpoch&&(parser.observedClientBuild.build===260747||parser.observedClientBuild.build===258741)
      && parser.gameType==='GT_BATTLEGROUNDS') this.observeBotanist(body.trim(), parser, record);
    if (record === false) { this.mismatch = 'UNRESOLVED_GS_MUTATION'; return; }
    if (!record) return;
    this.gsMutations++;
    const id = record[1];
    if (!this.queues.has(id)) this.queues.set(id, { pending: [], offset: 0 });
    this.queues.get(id).pending.push(JSON.stringify(record));
  }

  observeBotanist(body, parser, record) {
    const head = RE_BLOCK_START.exec(body), current = this.botanistChoice;
    if (head) {
      const entity = head[1] === 'PLAY' || current && head[1] === 'POWER'
        ? parser.entities.get(this.gs.resolve(head[2])) : null;
      const match = /\bSubOption=(-?\d+)\b/.exec(body);
      const subOption = match ? Number(match[1]) : null;
      if (current) {
        current.depth++;
        if (current.depth === 2 && head[1] === 'POWER' && entity?.id === current.entityId && subOption === current.subOption)
          current.inPower = true;
      } else if (head[1] === 'PLAY' && /^BG32_237(?:_G)?$/.test(entity?.cardId || '')
        && entity.tags.ZONE === 'HAND' && subOption !== null) {
        const owner = entity.tags.CONTROLLER, player = parser.players.get(owner);
        if (!player?.isHuman) return;
        const tags = parser.entities.get(player.entityId)?.tags;
        this.botanistChoice = { depth: 1, entityId: entity.id, cardId: entity.cardId, owner, playerEntityId: player.entityId,
          subOption, line: parser.lineNumber, changes: [], previous: {
            TAVERN_SPELL_ATTACK_INCREASE: tags?.TAVERN_SPELL_ATTACK_INCREASE,
            TAVERN_SPELL_HEALTH_INCREASE: tags?.TAVERN_SPELL_HEALTH_INCREASE,
          } };
      }
      return;
    }
    if (!current) return;
    if (body === 'BLOCK_END') {
      if (current.depth === 2 && current.inPower) {
        // The owned POWER can close and publish its counter while the client
        // leaves the outer PLAY open through the next options publication.
        if (current.changes.length) {
          const { entityId, cardId, owner, subOption, line, changes } = current;
          const frame = { entityId, cardId, owner, subOption, line, changes: changes.slice(), endLine: parser.lineNumber };
          if (this.botanistQualityFrames.at(-1)?.line === line) this.botanistQualityFrames[this.botanistQualityFrames.length - 1] = frame;
          else this.botanistQualityFrames.push(frame);
          if (this.botanistQualityFrames.length > 16) this.botanistQualityFrames.shift();
        }
        current.inPower = false;
      }
      if (--current.depth === 0) delete this.botanistChoice;
      return;
    }
    if (current.depth !== 2 || !current.inPower || record?.[0] !== 'tag' || record[1] !== current.playerEntityId) return;
    const [, , tag, value] = record;
    const key = tag === 'TAVERN_SPELL_ATTACK_INCREASE' ? 'TavernSpellAttackBuff'
      : tag === 'TAVERN_SPELL_HEALTH_INCREASE' ? 'TavernSpellHealthBuff' : null;
    if (!key) return;
    current.changes.push({ key, prev: current.previous[tag], value, line: parser.lineNumber, channel: 'GameState' });
    current.previous[tag] = value;
  }

  observeApplied(body, parser) {
    if (body.trim() === 'CREATE_GAME') { this.ptlEpoch++; return; }
    if (!this.gsEpoch || this.ptlEpoch !== this.gsEpoch) return;
    const record = mutationRecord(body, parser, true);
    if (record === false) { this.mismatch = 'UNAPPLIED_PTL_MUTATION'; return; }
    if (!record) return;
    this.appliedMutations++;
    const queue = this.queues.get(record[1]);
    if (!queue || (queue.pending[queue.offset] !== JSON.stringify(record)
      && !reorderAppliedTag(queue, record, parser) && !matchCombatMonkeyDisplayUpdate(queue, record, parser, body))) {
      this.mismatch = 'PTL_MUTATION_MISMATCH';
      return;
    }
    this.matchedMutations++;
    if (++queue.offset === queue.pending.length) { queue.pending = []; queue.offset = 0; }
  }

  captureOptions(options) {
    if (this.botanistChoice?.depth === 1) delete this.botanistChoice;
    this.target = this.gsEpoch ? {
      options, seq: options.seq, gsMark: options.gsMark, epoch: this.gsEpoch,
      mutations: this.gsMutations, gameEntityId: this.gs.gameEntityId,
      turn: this.gs.TURN, step: this.gs.STEP,
    } : null;
  }

  readiness(parser, gsMark) {
    const t = this.target;
    if (!t || t.gsMark !== gsMark) return null;
    let reason = this.mismatch;
    if (!reason && (parser.options !== t.options || parser.options.seq !== t.seq
      || this.gsEpoch !== t.epoch || this.ptlEpoch !== t.epoch)) reason = 'OPTIONS_CONTEXT_CHANGED';
    const game = parser.entities.get(parser.gameEntityId);
    if (!reason && (!Number.isInteger(t.turn) || t.turn % 2 !== 1 || t.step !== 'MAIN_ACTION'
      || parser.gameEntityId !== t.gameEntityId || this.gs.TURN !== t.turn || this.gs.STEP !== t.step
      || game?.tags.TURN !== t.turn || game?.tags.STEP !== t.step)) reason = 'POWER_CONTEXT_PENDING';
    // Same-turn updates may follow an options head without replacing it. Wait
    // for ALL currently known mutations, then reuse the unsent options only
    // while both physical and GS TURN/STEP still match its captured context.
    if (!reason && this.matchedMutations !== this.gsMutations) reason = 'PTL_MUTATIONS_PENDING';
    if (!reason && parser.activeTaskList != null) reason = 'PTL_TASK_ACTIVE';
    if (!reason && !parser.lifeResourceLedger().hasTaskMetadata
      && parser.lifeResourceLedger().frames.some(f => f.channel === 'PowerTaskList')) reason = 'PTL_BLOCK_ACTIVE';
    return {
      ready: !reason, reason: reason || 'APPLIED_MUTATIONS_MATCH',
      gsMutationMark: t.mutations, latestGsMutations: this.gsMutations, appliedMutations: this.appliedMutations,
      matchedMutations: this.matchedMutations, gsEpoch: this.gsEpoch, ptlEpoch: this.ptlEpoch,
      turn: t.turn, step: t.step, gsPowerLines: parser.gsPowerLines, ptlPowerLines: parser.ptlPowerLines,
      optionsGsMark: t.gsMark,
    };
  }
}

module.exports = { PowerParser };
