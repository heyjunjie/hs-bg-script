'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),Module=require('module'),installed=new WeakMap(),
 SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 HASH='e93dc63e825bc4b74db7f5c750727d543b5ce31b11c4c10216745c9259903995';
const { compilePatchedModule } = require('../adapter-kit');
const SEASON_ID = 'season-15-retention-provider-activity/v1';

function installSeason15DeathScope(simDir) {
  const file = path.join(simDir, 'dist/simulation/deathrattle-orchestration.js');
  const sdk = require(file);
  const { hasValidDeathrattle } = require(path.join(simDir, 'dist/simulation/deathrattle-utils.js'));
  const source = fs.readFileSync(file, 'utf8')
    .replace(/    if \(\(_a = deadEntityPlayerState\.player\.questRewards\).*?RitualDagger_BG24_Reward_113\)\) \{[\s\S]*?\n    \}/,
      '    (0, exports.applyRitualDagger)(deadEntity, deadEntityPlayerState.player, gameState);');
  const adapted = compilePatchedModule(file, source, module);
  adapted.applyRitualDagger = (dead, hero, gameState) => {
    if (gameState.phase === 'recruit' || dead.silenced || dead.dormant || !hasValidDeathrattle(dead, hero, gameState)) return;
    const matched = gameState.sharedState.deaths.findLast(entity => entity.entityId === dead.entityId && entity.friendly === dead.friendly);
    if (!matched) return;
    for (const reward of hero.questRewardEntities ?? []) {
      if (reward.cardId !== 'BG24_Reward_113') continue;
      matched.attack += 4;
      matched.health += 4;
      matched.maxAttack += 4;
      matched.maxHealth += 4;
      gameState.recordRitualDagger?.(hero, dead, reward, 4, 4);
    }
  };
  sdk.orchestrateMinionDeathEffects = adapted.orchestrateMinionDeathEffects;
}

function installSeason15Stats({ simDir, version, refVersion }) {
  const file = path.join(simDir, 'dist/simulation/stats.js');
  const stats = require(file);
  if (installed.has(stats)) return installed.get(stats);
  const source = fs.readFileSync(file, 'utf8')
    .replace('    if (!Number.isFinite(attackAmount)) {',
      '    if (!entity.silenced && (entity.cardId === card_ids_1.CardIds.Fishbait_BG36_205 || entity.cardId === card_ids_1.CardIds.Fishbait_BG36_205_G)) {\n'
      + '        attackAmount = Math.min(attackAmount, 0);\n'
      + '        healthAmount = Math.min(healthAmount, 0);\n'
      + '    }\n    if (!Number.isFinite(attackAmount)) {')
    .replace('friendlyBoard[i].cardId === card_ids_1.CardIds.TimewarpedPoet_BG34_Giant_314_G)',
      'friendlyBoard[i].cardId === card_ids_1.CardIds.TimewarpedPoet_BG34_Giant_314_G && !friendlyBoard[i].silenced && !friendlyBoard[i].dormant)')
    .replace('=== card_ids_1.CardIds.PersistentPoet_BG29_813_G) {', '=== card_ids_1.CardIds.PersistentPoet_BG29_813_G && !_a.silenced && !_a.dormant) {')
    .replace('=== card_ids_1.CardIds.PersistentPoet_BG29_813_G) {', '=== card_ids_1.CardIds.PersistentPoet_BG29_813_G && !_b.silenced && !_b.dormant) {')
    .replace('entity.cardId === card_ids_1.CardIds.Tarecgosa_BG21_015_G)',
      'entity.cardId === card_ids_1.CardIds.Tarecgosa_BG21_015_G && !entity.silenced && !entity.dormant)')
    .replace('const statsMultiplier = Math.max(poetMultipliers, tarecgosaMultiplier);',
      'const statsMultiplier = gameState.phase === "recruit" ? 1 : Math.max(poetMultipliers, tarecgosaMultiplier);')
    .replace('\n            other.health += buff;\n',
      '\n            other.health += buff;\n            if (gameState.phase === "recruit") {\n'
      + '                (gameState.recruitTemporaryStatEvents ??= []).push({targetId: other.entityId, sourceEntityId: other.entityId, sourceCardId: other.cardId, attack: buff, health: buff});\n'
      + '            }\n')
    .replace('if (totalAttack >= 35) {',
      'if (gameState.recruitStatQuestAttackTotal === true && hero === gameState.gameState.player.player || totalAttack >= 35) {')
    .replace('otherCardId === card_ids_1.CardIds.Stormbringer_BG26_966_G)) {',
      'otherCardId === card_ids_1.CardIds.Stormbringer_BG26_966_G) && !other.silenced && !other.dormant) {')
    .replace('otherCardId === card_ids_1.CardIds.TitanicGuardian_TB_BaconShop_HERO_39_Buddy_G)) {',
      'otherCardId === card_ids_1.CardIds.TitanicGuardian_TB_BaconShop_HERO_39_Buddy_G) && !other.silenced && !other.dormant) {')
    .replace('other.cardId === card_ids_1.CardIds.MasterOfRealities_BG21_036_G)) {',
      'other.cardId === card_ids_1.CardIds.MasterOfRealities_BG21_036_G) && !other.silenced && !other.dormant) {')
    .replace('other.cardId === card_ids_1.CardIds.TentacleOfCthun_TB_BaconShop_HERO_29_Buddy_G)) {',
      'other.cardId === card_ids_1.CardIds.TentacleOfCthun_TB_BaconShop_HERO_29_Buddy_G) && !other.silenced && !other.dormant) {')
    .replace('(0, exports.modifyStats)(other, other, baseBuff * mult, baseBuff * mult, friendlyBoard, friendlyBoardHero, gameState);',
      'if (gameState.phase === "recruit" && entity === other && source === other) {\n'
      + '                throw Object.assign(new Error("native-master-all-self-trigger-unmodeled"), {sdkBoundary: true, sourceEntityId: source.entityId, targetEntityId: entity.entityId, sourceCardId: source.cardId, targetCardId: entity.cardId});\n'
      + '            }\n'
      + '            const pair = gameState.phase === "recruit" ? other.recruitStatCallbackPair : null;\n'
      + '            (0, exports.modifyStats)(other, other, pair ? pair.attack : baseBuff * mult, pair ? pair.health : baseBuff * mult, friendlyBoard, friendlyBoardHero, gameState);');
  stats.modifyStats = compilePatchedModule(file, source, module).modifyStats;
  installSeason15DeathScope(simDir);
  const result = Object.freeze({ id: SEASON_ID, engine: version, reference: refVersion,
    installed: true, recruitPhaseAware: true, recruitStatQuestAttackTotal: true });
  installed.set(stats, result);
  return result;
}

function install({simDir,version,refVersion}){
 if(version==='2.1.5'&&refVersion==='3.0.223')return installSeason15Stats({simDir,version,refVersion});
 const metadata={id:'frozen-retention-provider-activity/v1',engine:version,reference:refVersion,sourceSha256:SOURCE,hookSha256:HASH};
 if(version!=='1.1.773'||refVersion!=='3.0.218')return {...metadata,installed:false,reason:'different-engine-version'};
 const file=path.join(simDir,'dist/simulation/stats.js'),bytes=fs.readFileSync(file);
 if(crypto.createHash('sha256').update(bytes).digest('hex')!==HASH)return {...metadata,installed:false,reason:'different-engine-hook'};
 const stats=require(file);if(installed.has(stats))return installed.get(stats);
 let source=bytes.toString('utf8');const changes=[];
 // Keep the selected SDK's complete stat/trigger ordering. Correcting the
 // result afterward would already have fired other stat-gain callbacks with
 // the wrong amount; replacing its whole formula would discard local/upstream
 // behavior. Compile the pinned module in memory with only these predicates.
 for(const name of['_a','_b']){
  const offset=name==='_a'?'- 1':'+ 1',before=`if (((${name} = friendlyBoard[entityIndex ${offset}]) === null || ${name} === void 0 ? void 0 : ${name}.cardId) === "BG29_813_G") {`,
   after=before.replace('=== "BG29_813_G")','=== "BG29_813_G" && '+name+'.silenced !== true && '+name+'.dormant !== true)');
  if(source.split(before).length!==2)return {...metadata,installed:false,reason:'different-poet-predicate'};
  source=source.replace(before,after);changes.push({before,after});
 }
 const before='const tarecgosaMultiplier = (isEnchantment && entity.cardId === "BG21_015_G") || hasTarecgosasBlessing ? 2 : 1;',
  after=before.replace('entity.cardId === "BG21_015_G")','entity.cardId === "BG21_015_G" && entity.silenced !== true && entity.dormant !== true)');
 if(source.split(before).length!==2)return {...metadata,installed:false,reason:'different-tarecgosa-predicate'};
 source=source.replace(before,after);changes.push({before,after});
 const tentacleBefore='other.attack += buff;\n            other.health += buff;',
  tentacleAfter=tentacleBefore+'\n            if (gameState.phase === "recruit") {\n                (gameState.recruitTemporaryStatEvents ??= []).push({targetId: other.entityId, sourceEntityId: other.entityId, sourceCardId: other.cardId, attack: buff, health: buff});\n            }';
 source=source.replace(tentacleBefore,tentacleAfter);changes.push({before:tentacleBefore,after:tentacleAfter});
 const phaseBefore='const statsMultiplier = Math.max(poetMultipliers, tarecgosaMultiplier);',
  phaseAfter='const statsMultiplier = gameState.phase === "recruit" ? 1 : Math.max(poetMultipliers, tarecgosaMultiplier);';
 if(source.split(phaseBefore).length!==2)return {...metadata,installed:false,reason:'different-retention-multiplier'};
 source=source.replace(phaseBefore,phaseAfter);changes.push({before:phaseBefore,after:phaseAfter});
 // These SDK branches predate the per-card callback interface. Preserve
 // their original effect/order while honoring the same observed activity
 // flags as the mapped stat callbacks. Silenced carriers still receive buffs.
 const activityChanges=[
  ['if (friendlyBoard[i].cardId === "BG34_Giant_314_G") {',
   'if (friendlyBoard[i].cardId === "BG34_Giant_314_G" && friendlyBoard[i].silenced !== true && friendlyBoard[i].dormant !== true) {'],
  ['if (entity.cardId === "BG29_889" || entity.cardId === "BG29_889_G") {',
   'if (entity.silenced !== true && entity.dormant !== true && (entity.cardId === "BG29_889" || entity.cardId === "BG29_889_G")) {'],
  ...['BG26_966_G','TB_BaconShop_HERO_39_Buddy_G'].map(id=>[
   `otherCardId === "${id}")) {`,`otherCardId === "${id}") && other.silenced !== true && other.dormant !== true) {`]),
  ...['BG21_036_G','TB_BaconShop_HERO_29_Buddy_G'].map(id=>[
   `other.cardId === "${id}")) {`,`other.cardId === "${id}") && other.silenced !== true && other.dormant !== true) {`]),
 ];
 for(const [before,after]of activityChanges){
  if(source.split(before).length!==2)return {...metadata,installed:false,reason:'different-stat-activity-predicate'};
  source=source.replace(before,after);changes.push({before,after});
 }
 const realityBefore='(0, exports.modifyStats)(other, other, baseBuff * mult, baseBuff * mult, friendlyBoard, friendlyBoardHero, gameState);',
  realityAfter='if (gameState.phase === \"recruit\" && isElemental && entity === other && source === other) {\n                throw Object.assign(new Error(\"native-master-all-self-trigger-unmodeled\"), {sdkBoundary: true, sourceEntityId: source.entityId, targetEntityId: entity.entityId, sourceCardId: source.cardId, targetCardId: entity.cardId});\n            }\n            const currentPair = gameState.phase === "recruit" ? other.recruitStatCallbackPair : null;\n            (0, exports.modifyStats)(other, other, currentPair ? currentPair.attack : baseBuff * mult, currentPair ? currentPair.health : baseBuff * mult, friendlyBoard, friendlyBoardHero, gameState);';
 if(source.split(realityBefore).length!==2)return {...metadata,installed:false,reason:'different-reality-stat-primary'};
 source=source.replace(realityBefore,realityAfter);changes.push({before:realityBefore,after:realityAfter});
 const statQuestBefore='if (totalAttack >= 35) {',
  statQuestAfter='if (gameState.recruitStatQuestAttackTotal === true && hero === gameState.gameState.player.player || totalAttack >= 35) {';
 source=source.replace(statQuestBefore,statQuestAfter);changes.push({before:statQuestBefore,after:statQuestAfter});
 const corrected=new Module(file,module);corrected.filename=file;corrected.paths=Module._nodeModulePaths(path.dirname(file));
 corrected._compile(source,file);const original=stats.modifyStats,repaired=corrected.exports.modifyStats;
 if(typeof original!=='function'||typeof repaired!=='function')return {...metadata,installed:false,reason:'missing-modify-stats'};
 stats.modifyStats=function(entity,actor,attack,health,board,hero,gameState){const selected=gameState?.allCards?.cardsSource;
  return (selected?.immutable===true&&selected.sha256===SOURCE?repaired:original).apply(this,arguments);
 };
 const result=Object.freeze({...metadata,installed:true,recruitPhaseAware:true,recruitStatQuestAttackTotal:true,changes,patchedSha256:crypto.createHash('sha256').update(source).digest('hex'),
  scope:'selected fixed stats module: observed activity, recruit retention/Reality corrections, exact temporary Tentacles callback deltas and opt-in current-attack quest dispatch. Other effect order and unselected delegation preserved; permanent aftermath separate'});
 installed.set(stats,result);return result;
}
const supportsRecruit=(engine,cards)=>cards?.cardsSource?.immutable===true&&engine?.adapters?.some(a=>
 a.installed&&a.recruitPhaseAware===true&&(a.id==='frozen-retention-provider-activity/v1'&&cards.cardsSource.sha256===SOURCE
  ||a.id===SEASON_ID&&cards.cardCatalogIdentity?.rulesetId==='hsdata-260747-37.2.2'));
const needsRecruitPhase=rows=>rows.some(e=>['BG21_015_G','BG29_813_G','BG34_Giant_314_G'].includes(e.cardId)
 ||e.enchantments?.some(a=>a.cardId==='BG36_MidGameEffect_000t50e'));
module.exports={install,supportsRecruit,needsRecruitPhase};
