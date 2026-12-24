'use strict';
const _reqDataCurrentSpellcraft = () => require('../data/current-spellcraft');
const _reqPeriodicTurnStartResources = () => require('./periodic-turn-start-resources');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqTrinketSpecialists = () => require('./trinket-specialists');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqValueLedger = () => require('./value-ledger');
const _reqOfferedPowerState = () => require('./offered-power-state');
const _reqDataGuideRuleText = () => require('../data/guide-rule-text');
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');
const _reqBoardValue = () => require('./board-value');
const _reqEconomyInvestment = () => require('./economy-investment');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqCopyEligibility = () => require('./copy-eligibility');
const _reqDataBloodGemFamily = () => require('../data/blood-gem-family');
const _reqDeityState = () => require('./deity-state');
// A bounded selection utility model, never an executor. No history/name lookup
// can substitute for a matching card ID, edition and installed rule shape.
// Trinket deltas consume full component scores, not per-identity removal values.
const {cardFor,finite,clamp,evaluateBoardValue}=_reqBoardValue();
const upgrade=require('./upgrade-refund');
const {CORRUPTED_COIN_PORTRAIT,corruptedCoinPortraitRule}=_reqEconomyInvestment();
const clean=text=>String(text||'').replace(/<\/?(?:b|i)>/g,'').replace(/\s+/g,'');
const positive=n=>finite(n)&&n>=0?n:0;
const CANDLE_TRINKET='BG36_MagicItem_208',CANDLE_SPELL='BG36_MagicItem_208t',OMINOUS_STONE='BG36_MagicItem_206';
const EGG_PORTRAIT='BG35_MagicItem_842';
const SKY_GOLEM_PORTRAIT='BG35_MagicItem_740';
const MIRROR_PENDANT='BG30_MagicItem_706';
const {DEATHLY_PHYLACTERY}=require('../bg-extras');
const wisdomSupply=_reqTrinketSpecialists().wisdomSupply;
const oldCandlestick=_reqTrinketSpecialists().oldCandlestick;
const openingDiscover=require('./opening-trinket-discovery');
const COMPASS_COUNTS={BG30_MagicItem_426:1,BG30_MagicItem_426t:2};
const SPELLCRAFT_TRINKETS=Object.freeze({
 BG30_MagicItem_416:{target:'any-minion',unknown:['spellcraft-transform-choice-unobserved']},
 BG35_MagicItem_755:{target:'none',unknown:['spellcraft-battlecry-refresh-not-projected']},
 BG35_MagicItem_733:{target:'friendly-undead',unknown:['spellcraft-undead-sacrifice-and-rewards-unobserved']},
 BG35_MagicItem_306:{target:'friendly-undead',unknown:['spellcraft-undead-sacrifice-and-reward-unobserved']},
 BG35_MagicItem_872:{target:'beast',unknown:['spellcraft-beast-buff-not-projected']},
 BG36_MagicItem_417:{target:'friendly-minion-deity',unknown:['spellcraft-deity-share-trigger-not-projected']},
 BG30_MagicItem_429:{target:'friendly-minion',unknown:['spellcraft-devour-shop-minion-unobserved']},
 BG32_MagicItem_892:{target:'murloc',unknown:['spellcraft-murloc-random-keyword-unobserved']},
 BG35_MagicItem_838:{target:'friendly-minion',unknown:['spellcraft-lock-double-stats-unobserved']},
});
// isBaconPool describes minion/spell shop supply. The frozen SDK adapter
// correctly sets it false for trinkets; a real offered trinket uses its own
// definition/edition and observed choice, not that unrelated shop channel.
const isTrinketDefinition=card=>card?.type==='Battleground_trinket'&&card.set==='Battlegrounds';
const INITIAL_MINION_GRANTS=Object.freeze({
 [SKY_GOLEM_PORTRAIT]:{dbfId:131138,edition:'GREATER_TRINKET',rewardCardId:'BG35_342',rewardDbfId:130798,
  combatRuleSource:'fixed-SDK:sky-golem-portrait'},
 BG36_MagicItem_216:{dbfId:133404,edition:'GREATER_TRINKET',rewardCardId:'BG25_008_G',rewardDbfId:95262},
 BG30_MagicItem_301:{dbfId:111388,edition:'LESSER_TRINKET',rewardCardId:'BG25_008',rewardDbfId:95261},
 BG30_MagicItem_310:{dbfId:112102,edition:'GREATER_TRINKET',rewardCardId:'BG25_354',rewardDbfId:97408},
 BG30_MagicItem_402:{dbfId:111476,edition:'GREATER_TRINKET',rewardCardId:'BG28_585',rewardDbfId:104770},
 BG30_MagicItem_418:{dbfId:111607,edition:'GREATER_TRINKET',rewardCardId:'BG_LOE_077',rewardDbfId:96786,battlecryBonus:true},
 BG36_MagicItem_600:{dbfId:134453,edition:'GREATER_TRINKET',rewardCardId:'BG36_318',rewardDbfId:132331},
 [EGG_PORTRAIT]:{dbfId:130887,edition:'LESSER_TRINKET',rewardCardId:'BG34_639',rewardDbfId:126848,eggPortrait:{cadence:2}},
 BG35_MagicItem_848t:{dbfId:130978,edition:'GREATER_TRINKET',rewardCardId:'BG34_639_G',rewardDbfId:129953,eggPortrait:{hatchTurns:1}},
 BG30_MagicItem_876:{dbfId:111207,edition:'GREATER_TRINKET',rewardCardId:'BG_EX1_564',rewardDbfId:103396},
 BG32_MagicItem_364:{dbfId:120875,edition:'GREATER_TRINKET',rewardCardId:'BG34_Giant_314',rewardDbfId:127441},
 BG35_MagicItem_741:{dbfId:131139,edition:'GREATER_TRINKET',rewardCardId:'BG26_149',rewardDbfId:98713,equipmentOnly:true},
 BG32_MagicItem_926:{dbfId:121111,edition:'GREATER_TRINKET',rewardCardId:'BG27_513',rewardDbfId:103047,equipmentOnly:true},
 BG32_MagicItem_998:{dbfId:121114,edition:'GREATER_TRINKET',rewardCardId:'BG31_360',rewardDbfId:119613,equipmentOnly:true},
 BG36_MagicItem_201:{dbfId:133388,edition:'LESSER_TRINKET',rewardCardId:'BG36_201',rewardDbfId:132794,extraUnknown:['combat-beast-attack-buff-not-projected']},
 BG30_MagicItem_821:{dbfId:110966,edition:'LESSER_TRINKET',rewardCardId:'TB_BaconShop_HP_105t',rewardDbfId:67213},
 BG30_MagicItem_431:{dbfId:112400,edition:'GREATER_TRINKET',rewardCardId:'BG28_707',rewardDbfId:107939,extraUnknown:['azerite-elemental-aura-not-projected']},
 BG30_MagicItem_432:{dbfId:112402,edition:'LESSER_TRINKET',rewardCardId:'BG26_888',rewardDbfId:101316,extraUnknown:['venomous-loss-buff-not-projected']},
 BG30_MagicItem_432t:{dbfId:115240,edition:'GREATER_TRINKET',rewardCardId:'BG26_888',rewardDbfId:101316,extraUnknown:['venomous-loss-buff-not-projected']},
 BG30_MagicItem_555:{dbfId:117905,edition:'GREATER_TRINKET',rewardCardId:'BG26_175',rewardDbfId:101280,extraUnknown:['future-surprise-elementals-unobserved']},
 BG30_MagicItem_702:{dbfId:117796,edition:'GREATER_TRINKET',rewardCardId:'BGS_020',rewardDbfId:60028,extraUnknown:['discover-tavern-spell-bonus-not-projected']},
 BG30_MagicItem_803:{dbfId:110956,edition:'LESSER_TRINKET',rewardCardId:'BG_BOT_606',rewardDbfId:96766,extraUnknown:['boombot-bonus-damage-not-projected']},
 BG30_MagicItem_828:{dbfId:114212,edition:'GREATER_TRINKET',rewardCardId:'BG26_505',rewardDbfId:99054,extraUnknown:['shaker-extra-spell-copy-not-projected']},
 BG30_MagicItem_869:{dbfId:111404,edition:'LESSER_TRINKET',rewardCardId:'BG29_873',rewardDbfId:109418,extraUnknown:['felblood-dual-stat-aura-not-projected']},
 BG30_MagicItem_918:{dbfId:117798,edition:'GREATER_TRINKET',rewardCardId:'BG21_014',rewardDbfId:72073,extraUnknown:['first-combat-start-repeat-not-projected']},
 BG30_MagicItem_921:{dbfId:117799,edition:'GREATER_TRINKET',rewardCardId:'BG30_119',rewardDbfId:113148,extraUnknown:['sky-pirate-attack-aura-not-projected']},
 BG30_MagicItem_991:{dbfId:112054,edition:'GREATER_TRINKET',rewardCardId:'BG21_005',rewardDbfId:72067,extraUnknown:['seven-card-tavern-aura-not-projected']},
 BG30_MagicItem_777:{dbfId:117895,edition:'LESSER_TRINKET',rewardCardId:'BG29_801',rewardDbfId:107865,renderedText:true,extraUnknown:['silver-goose-egg-counter-not-projected']},
 BG32_MagicItem_204:{dbfId:121507,edition:'GREATER_TRINKET',rewardCardId:'BG28_308',rewardDbfId:105518,extraUnknown:['out-of-combat-destroy-buff-not-projected']},
 BG32_MagicItem_205:{dbfId:121558,edition:'GREATER_TRINKET',rewardCardId:'BG32_340',rewardDbfId:121508,renderedText:true,extraUnknown:['out-of-combat-destroy-gold-not-projected']},
 BG32_MagicItem_274:{dbfId:121044,edition:'GREATER_TRINKET',rewardCardId:'BG26_157',rewardDbfId:100997,extraUnknown:['composer-board-gems-not-projected']},
 BG32_MagicItem_301:{dbfId:120942,edition:'GREATER_TRINKET',rewardCardId:'BG26_350',rewardDbfId:98926,extraUnknown:['combat-murloc-summon-shield-not-projected']},
 BG32_MagicItem_804:{dbfId:120151,edition:'LESSER_TRINKET',rewardCardId:'BG_OG_221',rewardDbfId:96769,extraUnknown:['selfless-battlecry-trigger-not-projected']},
 BG32_MagicItem_806:{dbfId:120799,edition:'LESSER_TRINKET',rewardCardId:'BG31_HERO_801pt',rewardDbfId:118684,extraUnknown:['battlecruiser-12-12-override-and-upgrades-not-projected']},
 BG32_MagicItem_820:{dbfId:120696,edition:'LESSER_TRINKET',rewardCardId:'BG21_006',rewardDbfId:72059,extraUnknown:['trickster-6-6-override-and-adjacent-dr-not-projected']},
 BG32_MagicItem_830:{dbfId:121062,edition:'LESSER_TRINKET',rewardCardId:'BG25_041',rewardDbfId:97553,renderedText:true,extraUnknown:['felemental-extra-buff-not-projected']},
 BG32_MagicItem_925:{dbfId:121109,edition:'GREATER_TRINKET',rewardCardId:'BG31_148',rewardDbfId:115848,extraUnknown:['hackerfin-end-turn-battlecry-not-projected']},
 BG35_MagicItem_151:{dbfId:131278,edition:'LESSER_TRINKET',rewardCardId:'BG35_151',rewardDbfId:130076,renderedText:true,extraUnknown:['demon-feed-shop-aura-not-projected']},
 BG35_MagicItem_151t:{dbfId:131277,edition:'GREATER_TRINKET',rewardCardId:'BG35_151',rewardDbfId:130076,renderedText:true,extraUnknown:['demon-feed-shop-aura-not-projected']},
 BG35_MagicItem_156:{dbfId:131284,edition:'GREATER_TRINKET',rewardCardId:'BG34_500',rewardDbfId:126924,extraUnknown:['enforcer-adjacent-buff-not-projected']},
 BG35_MagicItem_303:{dbfId:130881,edition:'LESSER_TRINKET',rewardCardId:'BG34_Giant_072',rewardDbfId:127129},
 BG35_MagicItem_310:{dbfId:131252,edition:'GREATER_TRINKET',rewardCardId:'BG34_Giant_330',rewardDbfId:127447,extraUnknown:['radio-star-reborn-grant-not-projected']},
 BG35_MagicItem_430:{dbfId:130900,edition:'LESSER_TRINKET',rewardCardId:'BG24_707',rewardDbfId:97115,extraUnknown:['taunt-death-gem-not-projected']},
 BG35_MagicItem_433:{dbfId:130905,edition:'GREATER_TRINKET',rewardCardId:'BG35_437',rewardDbfId:130157,extraUnknown:['vineweaver-gem-health-aura-not-projected']},
 BG35_MagicItem_834:{dbfId:131312,edition:'LESSER_TRINKET',rewardCardId:'BG26_801',rewardDbfId:98829,extraUnknown:['rylaks-combat-start-dr-not-projected']},
 BG35_MagicItem_870:{dbfId:130876,edition:'LESSER_TRINKET',rewardCardId:'BG34_Giant_031',rewardDbfId:126513},
 BG35_MagicItem_924:{dbfId:130907,edition:'GREATER_TRINKET',rewardCardId:'BG31_035',rewardDbfId:114816,extraUnknown:['groundbreaker-left-buff-not-projected']},
 BG36_MagicItem_362:{dbfId:133721,edition:'GREATER_TRINKET',rewardCardId:'BG31_925',rewardDbfId:115565,extraUnknown:['rider-permanent-dr-not-projected']},
 BG36_MagicItem_363:{dbfId:133714,edition:'GREATER_TRINKET',rewardCardId:'BG36_523_G',rewardDbfId:132763,renderedText:true,extraUnknown:['chest-acceleration-not-projected']},
});
function initialMinionGrant(id,get){
 const rule=INITIAL_MINION_GRANTS[id];if(!rule)return null;
 const c=get(id),f=_modDataCardCatalog.records[id],reward=get(rule.rewardCardId);
 return isTrinketDefinition(c)&&c.id===id&&c.dbfId===rule.dbfId&&c.spellSchool===rule.edition&&clean(c.text)===clean(f.printed.templateText)
  &&c.tags?.BACON_EVOLUTION_CARD_ID===rule.rewardDbfId&&reward?.id===rule.rewardCardId&&reward.dbfId===rule.rewardDbfId
  &&(!rule.eggPortrait?.cadence||c.tags.BACON_TRIGGER_UPBEAT===1&&c.tags.TAG_SCRIPT_DATA_NUM_2===rule.eggPortrait.cadence)
  &&reward.type==='Minion'&&reward.set==='Battlegrounds'&&f.identity.relatedIds.includes(rule.rewardCardId)?rule:null;
}

// Exact current editions from 174ac1e1...; prices are deliberately absent:
// the real offered prices differ, and the greater Factory has no known price.
const CURRENT_RULES={
 ...Object.fromEntries(Object.entries(oldCandlestick.EDITIONS).map(([id,{spellSchool}])=>{
  const card=_modDataCardCatalog.records[id];
  return [id,[card.identity.dbfId,spellSchool,clean(card.printed.templateText)]];
 })),
 [CANDLE_TRINKET]:[133395,'LESSER_TRINKET','塑造法术：触发一个友方随从的亡语。'],
 [OMINOUS_STONE]:[133393,'LESSER_TRINKET','发现一张具有黑暗之赐的你多数随从的类型的等级4的随从牌。'],
 BG36_MagicItem_390:[134199,'LESSER_TRINKET','获取一张火焰投球手或冰雪投球手。在每个回合开始时，重复此效果。'],
 BG30_MagicItem_420:[111609,'LESSER_TRINKET','发现一张酒馆法术牌。在每个回合开始时，再发现一张。'],
 BG30_MagicItem_420t:[115230,'GREATER_TRINKET','发现2张酒馆法术牌。在每个回合开始时，再发现2张。'],
 [DEATHLY_PHYLACTERY]:[117794,'LESSER_TRINKET','发现一个亡语随从。每场战斗中你的第一个亡语额外触发一次。'],
 [wisdomSupply.SOURCE]:[120155,'GREATER_TRINKET','获取一张冒牌的智慧之球。在每个回合开始时，重复此效果。'],
 BG30_MagicItem_426:[112002,'LESSER_TRINKET','随机获取一张{0}牌。在每个回合开始时，再获取一张。'],
 BG30_MagicItem_426t:[115250,'GREATER_TRINKET','随机获取2张{0}牌。在每个回合开始时，再获取2张。'],
 BG36_MagicItem_303:[133346,'LESSER_TRINKET','随机获取一张抉择牌。在每个回合开始时，再获取一张。'],
 BG36_MagicItem_303t:[133348,'GREATER_TRINKET','随机获取2张抉择牌。在每个回合开始时，再获取2张。'],
 ...Object.fromEntries(['BG32_MagicItem_831','BG32_MagicItem_858'].map(id=>{
  const card=_modDataCardCatalog.records[id];
  return [id,[card.identity.dbfId,'LESSER_TRINKET',clean(card.printed.templateText)]];
 })),
 BG30_MagicItem_879:[111384,'LESSER_TRINKET','酒馆中的随从拥有+{1}/+{1}。你每刷新4次后提升。（还剩{0}次！）'],
 BG30_MagicItem_879t:[115236,'GREATER_TRINKET','酒馆中的随从拥有+{1}/+{1}。你每刷新4次后提升。（还剩{0}次！）'],
 BG30_MagicItem_430:[112079,'LESSER_TRINKET','随机获取一张战吼随从牌。在每个回合开始时，再获取一张。'],
 [MIRROR_PENDANT]:[117857,'LESSER_TRINKET','获取一个随机友方随从的一张原始版复制。在每个回合开始时，重复此效果。'],
 BG35_MagicItem_840:[130886,'LESSER_TRINKET','随机获取一张多彩幼龙。在每个回合开始时，重复此效果。'],
 BG35_MagicItem_750:[131303,'GREATER_TRINKET','在你购买一个酒馆法术后，获取一张1/1的鱼人并教会它该法术。（每回合{1}次。）'],
 BG32_MagicItem_363:[120870,'GREATER_TRINKET','每当一条友方的龙攻击时，使其获得圣盾。（每场战斗限{1}次。）'],
 BG30_MagicItem_995:[112411,'GREATER_TRINKET','战斗开始时：使你的每个随从获得等同于其攻击力的一半的生命值。'],
 BG32_MagicItem_361:[111399,'LESSER_TRINKET','发现一张等级4的具有类型的随从牌。在每个回合开始时，再获取一张它的复制。'],
 BG32_MagicItem_361t:[120925,'GREATER_TRINKET',clean(_modDataCardCatalog.records.BG32_MagicItem_361t.printed.templateText)],
 BG30_MagicItem_993:[113103,'GREATER_TRINKET','随机获取一张等级7的随从牌。在每个回合开始时，再获取一张。'],
 BG32_MagicItem_362t:[121684,'GREATER_TRINKET','发现两张等级6的随从牌。将其属性值变为{0}/{0}。'],
 BG36_MagicItem_610:[134748,'GREATER_TRINKET','发现一张具有黑暗之赐的你多数随从的类型的金色随从，该随从不会获取三连奖励。'],
 BG36_MagicItem_309:[133381,'GREATER_TRINKET','发现一张具有黑暗之赐的等级7的随从牌。'],
 BG35_MagicItem_815:[130833,'LESSER_TRINKET','获取等级1，2和3的随从牌各两张。'],
 BG30_MagicItem_996:[112988,'GREATER_TRINKET','获得4枚铸币。你的铸币上限提高4枚。'],
 BG35_MagicItem_818:[130836,'LESSER_TRINKET','获得{0}枚铸币。你的下一件饰品为小型饰品。'],
 BG35_MagicItem_820:[130838,'GREATER_TRINKET','施放寒冰屏障。获得{0}枚铸币。'],
 BG36_MagicItem_411:[134325,'LESSER_TRINKET','发现一项第二英雄技能。获得{0}枚铸币。'],
 BG30_MagicItem_988:[112013,'LESSER_TRINKET','获取3张鲜血宝石。你的鲜血宝石使随从额外获得+{0}/+{1}。'],
 BG30_MagicItem_988t:[115225,'GREATER_TRINKET','获取5张鲜血宝石。你的鲜血宝石使随从额外获得+{0}/+{1}。'],
 BG30_MagicItem_416:[111556,'LESSER_TRINKET','塑造法术：选择一个随从，将其变形成为你另选的高一级的随从。'],
 BG35_MagicItem_755:[131308,'GREATER_TRINKET','塑造法术：刷新酒馆，使其中变为战吼随从牌。这些牌的消耗为（1）。'],
 BG35_MagicItem_733:[131133,'GREATER_TRINKET','塑造法术：消灭一个友方亡灵以随机获取2张亡灵牌。'],
 BG35_MagicItem_306:[131135,'LESSER_TRINKET','塑造法术：消灭一个友方亡灵以随机获取一张亡灵牌。'],
 BG35_MagicItem_872:[130908,'LESSER_TRINKET','塑造法术：使一只野兽获得+2/+2和复生。'],
 BG36_MagicItem_417:[134758,'GREATER_TRINKET','塑造法术：选择一个随从。在本回合中，在该随从在战斗之外获得属性值后，你的神明也会获得等量属性值。'],
 BG35_MagicItem_812:[130830,'GREATER_TRINKET','获取一张三连奖品。每当你即将获取三连奖励时，改为获取三连奖品。'],
 BG35_MagicItem_840t:[130977,'GREATER_TRINKET','随机获取2张多彩幼龙。在你使用{1}张战吼随从牌后，重复此效果。（还剩{0}张！）'],
 BG32_MagicItem_807:[120145,'GREATER_TRINKET','获取一张金色混合体和一张{0}/{0}并具有烈毒的融合怪。'],
 BG35_MagicItem_816t:[131328,'GREATER_TRINKET','随机获取一项大型饰品和{0}枚铸币。'],
 BG35_MagicItem_930:[131002,'GREATER_TRINKET','获得一次免费的刷新，其中会包含你的战队随从的原始版复制。'],
 BG30_MagicItem_411:[111514,'LESSER_TRINKET','战斗开始时：使你的野猪人获得“亡语：获取2张鲜血宝石。”'],
 BG36_MagicItem_800:[133060,'LESSER_TRINKET','每当你施放一个酒馆法术，在本局对战中使酒馆中的随从获得+{0}/+{1}。'],
 BG30_MagicItem_994:[113104,'LESSER_TRINKET','转动尤格-萨隆的命运之轮。在每个回合开始时，再次转动。'],
 BG36_MagicItem_212:[133400,'GREATER_TRINKET','在你的回合结束时，触发你最左边的两个亡语。'],
 BG36_MagicItem_214:[133402,'GREATER_TRINKET','在你的回合结束时，触发所有友方进击效果。'],
 BG32_MagicItem_306:[120926,'GREATER_TRINKET','战斗开始时：触发所有友方亡语。'],
 BG32_MagicItem_350:[111387,'LESSER_TRINKET','当你拥有{1}枚铸币时，随机获取一张等级5的金色随从牌。（每局对战限一次）'],
 BG36_MagicItem_308:[133380,'GREATER_TRINKET','你的抉择牌同时拥有两种效果。'],
 BG36_MagicItem_371:[133722,'GREATER_TRINKET','你的酒馆法术使随从额外获得+{0}/+{1}。在你对随从施放法术后，在本回合中提升此效果。'],
 BG36_MagicItem_203:[133390,'LESSER_TRINKET','每当你触发一个战吼，使你最左边和最右边的随从获得+{0}/+{1}。'],
 BG30_MagicItem_429:[112078,'LESSER_TRINKET','塑造法术：选择一个友方随从，使其吞食酒馆中的一个随机随从，获得其属性值。'],
 BG32_MagicItem_892:[121138,'LESSER_TRINKET','塑造法术：使一个鱼人随机获得一个额外关键词。'],
 BG35_MagicItem_838:[131314,'GREATER_TRINKET','塑造法术：选择一个友方随从，使其属性值翻倍，并将其锁入你的手牌1个回合。'],
 BG30_MagicItem_880:[111211,'LESSER_TRINKET','你的随从拥有+2/+1。'],
 BG30_MagicItem_880t:[111250,'GREATER_TRINKET','你的随从拥有+8/+5。'],
 BG30_MagicItem_843t:[115251,'GREATER_TRINKET','你的等级3或更低的随从拥有+7/+5。'],
 BG30_MagicItem_419:[111608,'GREATER_TRINKET','在每个回合结束时，获取你控制的每个不同类型的随机随从牌各一张。'],
 BG30_MagicItem_868:[110975,'LESSER_TRINKET','获取一张灵魂回溯者和一张愤怒编织者。你的灵魂回溯者还会获得攻击力。'],
 BG32_MagicItem_953:[120867,'LESSER_TRINKET','获取一张掘金者和一张夺金健将。'],
 BG30_MagicItem_541:[112382,'GREATER_TRINKET','酒馆中的随从拥有+{1}/+{1}。你的英雄在战斗之外每受到3次伤害后提升。（还剩{0}次！）'],
 BG30_MagicItem_544:[112392,'LESSER_TRINKET','在你使用一张元素牌后，使酒馆中的元素在本局对战中获得+{0}/+{1}。'],
 BG30_MagicItem_544t:[115235,'GREATER_TRINKET','在你使用一张元素牌后，使酒馆中的元素在本局对战中获得+{0}/+{1}。'],
 BG30_MagicItem_801:[110928,'GREATER_TRINKET','每回合中，在你前{1}次发现卡牌时，额外获取一张复制。（还剩{0}次！）'],
 BG30_MagicItem_998:[113101,'LESSER_TRINKET','获得3枚铸币。酒馆中不会再提供等级1和等级2的牌。'],
 BG32_MagicItem_271:[121120,'LESSER_TRINKET','获得2枚铸币。在下个回合购买你的大型饰品，而非第9回合。'],
 BG32_MagicItem_282:[121129,'GREATER_TRINKET','获取{0}张不同的任意等级的磁力机械牌。'],
 BG32_MagicItem_304:[111420,'LESSER_TRINKET','获取六张不同的等级1的随从牌。'],
 BG32_MagicItem_802:[120140,'LESSER_TRINKET','你的能使随从获得属性值的元素额外使随从获得+2/+1。'],
 BG32_MagicItem_802t:[120161,'GREATER_TRINKET','你的能使随从获得属性值的元素额外使随从获得+4/+2。'],
 BG32_MagicItem_934:[120618,'GREATER_TRINKET','你的随从拥有+{1}攻击力。（在本局对战中，你每施放4个法术都会提升！）@你的随从拥有+{1}攻击力。（施放{2}/4个法术即可提升！）'],
 BG35_MagicItem_752:[131305,'GREATER_TRINKET','在你的回合结束时，触发你最左边和最右边的随从的战吼。'],
 BG35_MagicItem_821:[130839,'LESSER_TRINKET','发现一张等级7的随从牌。将其锁入你的手牌{0}回合。'],
 BG35_MagicItem_821t:[131309,'GREATER_TRINKET','发现一张等级7的金色随从牌。将其锁入你的手牌{0}回合。'],
 BG35_MagicItem_861:[130873,'GREATER_TRINKET','获取一张寒热骤变。在你使用{1}张元素牌后，重复此效果。（还剩{0}张！）'],
 BG35_MagicItem_921:[130980,'LESSER_TRINKET','使随从获得属性值的酒馆法术消耗的铸币减少（2）枚。'],
 BG32_MagicItem_935:[120616,'LESSER_TRINKET','每当酒馆刷新，酒馆额外提供一张酒馆法术牌。每回合你购买的第一张酒馆法术消耗的铸币减少（1）枚。'],
 BG36_MagicItem_373:[133715,'GREATER_TRINKET','你的酒馆法术使随从额外获得+{0}/+{1}。（每有一个不同的友方随从类型都会提升！）'],
 BG36_MagicItem_418:[134759,'GREATER_TRINKET','在你弃掉{1}张牌后，在本局对战中，你的酒馆法术使随从额外获得+{2}/+{2}。（还剩{0}张！）'],
 BG35_MagicItem_803:[130097,'LESSER_TRINKET','获取一张你的英雄技能对应的伙伴。'],
 BG35_MagicItem_803t:[130098,'GREATER_TRINKET','获取一张你的英雄技能对应的金色伙伴。'],
 BG30_MagicItem_407:[111505,'LESSER_TRINKET','战斗开始时：召唤并获取一个随机海盗，并使其立即发起攻击。'],
 BG30_MagicItem_920:[111400,'GREATER_TRINKET','获取一张恶鳞套餐。每个回合中，你的前两个塑造法术的法术额外施放一次。（还剩{0}个！）'],
 BG35_MagicItem_922:[130899,'LESSER_TRINKET','获取一张赶潮纳迦。在战斗中，在你施放一个法术后，获取一张该法术的复制。（每场战斗{1}次。）@获取一张赶潮纳迦。在战斗中，在你施放一个法术后，获取一张该法术的复制。（还剩{0}次！）'],
 BG30_MagicItem_924:[110993,'LESSER_TRINKET','每当你花费铸币，使两个友方海盗获得+{0}/+{1}。'],
 BG30_MagicItem_924t:[115245,'GREATER_TRINKET','每当你花费铸币，使两个友方海盗获得+{0}/+{1}。'],
 BG30_MagicItem_992:[112055,'GREATER_TRINKET','在本回合中，你每出售一个随从，酒馆中的随从拥有+1/+1。'],
 BG30_MagicItem_992t:[115218,'GREATER_TRINKET','在本回合中，你每出售一个随从，酒馆中的随从拥有+2/+2。'],
 BG35_MagicItem_743:[131141,'GREATER_TRINKET','磁力机械牌消耗的铸币为（2）枚。每当酒馆刷新时，总会额外提供一个磁力机械。'],
 BG32_MagicItem_887:[111252,'LESSER_TRINKET','获得5点护甲值。在你使用一张恶魔牌后，对你的英雄造成1点伤害。'],
 BG35_MagicItem_801:[130028,'LESSER_TRINKET','每个回合你可以额外使用一次英雄技能。在你使用英雄技能后，获得（1）枚铸币。'],
 BG36_MagicItem_416:[134757,'GREATER_TRINKET','在你的神明被唤醒后，使其获得复生。'],
 BG36_MagicItem_602:[134322,'GREATER_TRINKET','在本局对战中，使你的神明变为金色。'],
 BG30_MagicItem_917:[111557,'LESSER_TRINKET','战斗开始时：使你的纳迦获得“亡语：随机获取一张塑造法术的法术牌。”'],
 BG35_MagicItem_714:[131001,'GREATER_TRINKET','战斗开始时：使{0}个友方海盗获得“亡语：召唤一个1/1的空中海盗，使其获得本随从的攻击力并使其立即发起攻击。”'],
 BG35_MagicItem_732:[131132,'GREATER_TRINKET','战斗开始时：消灭你最左边的3个随从。在你的最后一个随从死亡后，再次召唤消灭的随从。'],
 BG30_MagicItem_410:[111512,'LESSER_TRINKET','复仇（{0}）：在本局对战中，你的鲜血宝石使随从额外获得+1生命值。'],
 BG30_MagicItem_410t2:[115253,'GREATER_TRINKET','复仇（{0}）：在本局对战中，你的鲜血宝石使随从额外获得+1/+1。'],
 BG30_MagicItem_437:[112080,'LESSER_TRINKET','复仇（5）：随机使一个友方亡灵获得复生。'],
 BG30_MagicItem_545:[112397,'GREATER_TRINKET','复仇（{0}）：随机获取一张磁力随从牌。'],
 BG30_MagicItem_864:[110972,'GREATER_TRINKET','复仇（{0}）：使你的随从永久获得+{1}/+{2}并对其造成1点伤害。'],
 BG32_MagicItem_270:[121039,'LESSER_TRINKET','复仇（3）：你的酒馆法术在本局对战中使随从额外获得+1攻击力。'],
 BG32_MagicItem_270t:[121041,'GREATER_TRINKET','复仇（{0}）：你的酒馆法术在本局对战中使随从额外获得+{1}/+{2}。'],
 BG32_MagicItem_415:[120874,'GREATER_TRINKET','发现一张战吼随从牌。复仇（2）：触发一个友方战吼。'],
 BG32_MagicItem_860:[120760,'LESSER_TRINKET','复仇（5）：召唤一只{0}/{1}的甲虫，使其获得嘲讽。'],
 BG32_MagicItem_860t:[121182,'GREATER_TRINKET','复仇（8）：召唤两只{0}/{1}的甲虫，使其获得嘲讽。'],
 BG32_MagicItem_864:[121500,'LESSER_TRINKET','复仇（2）：使你的随从获得+1/+1。'],
 BG32_MagicItem_864t:[121501,'GREATER_TRINKET','复仇（2）：使你的随从获得+4/+4。'],
 BG35_MagicItem_849:[130999,'GREATER_TRINKET','复仇（{0}）：使另一条友方的龙获得你最右边的随从的攻击力。'],
 BG30_MagicItem_713:[117906,'LESSER_TRINKET','在{1}个友方随从死亡后，随机获取一张亡灵牌。（还剩{0}个！）'],
 BG30_MagicItem_931:[111408,'LESSER_TRINKET','在{1}个友方随从死亡后，随机获取一张野兽牌。（还剩{0}个！）'],
 BG35_MagicItem_302:[130880,'LESSER_TRINKET','在{1}个友方随从死亡后，随机获取一张机械牌。（还剩{0}个！）'],
 BG35_MagicItem_700:[130895,'GREATER_TRINKET','在你召唤{1}只野兽后，随机获取一张野兽牌。（还剩{0}只！）'],
 BG30_MagicItem_427:[112073,'LESSER_TRINKET','每当一个友方随从受到伤害，使另一个友方随从永久获得+{0}/+{1}。'],
 BG30_MagicItem_427t:[115231,'GREATER_TRINKET','每当一个友方随从受到伤害，使另一个友方随从永久获得+{0}/+{1}。'],
 BG30_MagicItem_438t:[113302,'GREATER_TRINKET','每当你即将召唤随从且你的战队放不下时，使你的随从获得+5攻击力。'],
 BG30_MagicItem_440:[113095,'GREATER_TRINKET','当你有空位时，召唤每场战斗中你死亡的第一个机械的完全相同的复制。'],
 BG30_MagicItem_442:[113096,'GREATER_TRINKET','每当一个友方野猪人死亡，召唤一个属性值等同于其鲜血宝石加成的魔像。'],
 BG30_MagicItem_540:[112381,'GREATER_TRINKET','在战斗中，在你召唤一只野兽后，使其攻击力翻倍。'],
 BG30_MagicItem_546:[112398,'GREATER_TRINKET','每场战斗中，在一个友方野猪人攻击后，本饰品对你的所有野猪人各使用一张鲜血宝石。'],
 BG30_MagicItem_822:[114208,'GREATER_TRINKET','当你有空位时，召唤每场战斗中你召唤的第一个随从的一个复制。'],
 BG30_MagicItem_822t2:[115247,'GREATER_TRINKET','当你有空位时，召唤每场战斗中你召唤的第一个随从的2个复制。'],
 BG30_MagicItem_886:[110967,'GREATER_TRINKET','每当你召唤一个随从时，使其获得圣盾。（每场战斗限{1}次。）@每当你召唤一个随从时，使其获得圣盾。（还剩{0}次！）'],
 BG30_MagicItem_910:[111529,'GREATER_TRINKET','在一个友方机械失去圣盾后，使其获得圣盾。（每场战斗限3次。）@在一个友方机械失去圣盾后，使其获得圣盾。（还剩{0}次！）'],
 BG30_MagicItem_923:[111406,'GREATER_TRINKET','每场战斗中，在2个友方海盗攻击后，下回合获得1枚铸币。（还剩{0}个！）'],
 BG30_MagicItem_925:[115464,'LESSER_TRINKET','每当一个友方随从攻击时，使其获得+4攻击力。'],
 BG30_MagicItem_978:[111976,'LESSER_TRINKET','在战斗中，在你召唤一个机械后，使一个友方机械获得圣盾。'],
 BG32_MagicItem_171:[120865,'GREATER_TRINKET','在一个友方随从失去圣盾后，随机获取一张酒馆法术牌。（每场战斗限{1}次。）@在一个友方随从失去圣盾后，随机获取一张酒馆法术牌。（还剩{0}次！）'],
 BG32_MagicItem_200:[120932,'GREATER_TRINKET','每当一只友方野兽攻击时，使其获得+{0}攻击力并永久提升此效果。'],
 BG32_MagicItem_862:[120930,'LESSER_TRINKET','在你触发一个亡语后，使你最右边的随从永久获得+2/+2。'],
 BG32_MagicItem_862t:[120936,'GREATER_TRINKET','每当你触发一个亡语时，使你最右边的随从永久获得+{0}/+{1}。'],
 BG35_MagicItem_431t:[130902,'GREATER_TRINKET','在你触发一个亡语后，直到下一场战斗，你的鲜血宝石使随从额外获得+{2}/+{4}。'],
 BG35_MagicItem_432:[130906,'GREATER_TRINKET','在你触发一个亡语后，本饰品随机对{0}个友方随从各使用一张永久的鲜血宝石。'],
 BG35_MagicItem_435:[131275,'GREATER_TRINKET','在你从手牌中使用一张鲜血宝石后，本饰品对你具有圣盾的随从各使用一张鲜血宝石。'],
 BG32_MagicItem_279:[121126,'LESSER_TRINKET','从你手牌中使用的鲜血宝石还会使随从获得直到下回合的圣盾。'],
 BG32_MagicItem_284:[121132,'GREATER_TRINKET','在你的回合结束时，本饰品对每个类型的各一个友方随从使用{0}张鲜血宝石。'],
 BG32_MagicItem_417:[121061,'LESSER_TRINKET','你的最左边和最右边的龙可永久保留战斗阶段获得的额外关键词和属性值。'],
 BG32_MagicItem_907:[121113,'GREATER_TRINKET','每场战斗中，在你最后一个随从死亡后，召唤你死亡的第一个恶魔，且其具有其最大属性值。'],
 BG36_MagicItem_200:[133387,'LESSER_TRINKET','每当一个友方进击随从攻击时，获得一次免费刷新。'],
 BG36_MagicItem_205:[133392,'LESSER_TRINKET','在一个友方随从复生后，使你的随从获得+{0}/+{1}。'],
 BG32_MagicItem_230:[120937,'GREATER_TRINKET','当你花掉20枚铸币时，你的随从的攻击力翻倍。（每局对战限两次）@当你花掉20枚铸币时，你的随从的攻击力翻倍。（还剩{0}枚！）'],
 BG35_MagicItem_742:[131140,'GREATER_TRINKET','在每个回合结束时，对你最左边和最右边的机械各磁力吸附一个手风琴机器人。'],
 BG36_MagicItem_812:[133695,'LESSER_TRINKET','在你的回合结束时，对你最左边的机械施放维修作业。'],
 BG30_MagicItem_710:[117896,'LESSER_TRINKET','在你出售5个随从后，随机获取一张鱼人牌。（还剩{0}个！）'],
 BG30_MagicItem_804:[110957,'LESSER_TRINKET','你的英雄技能会触发两次。'],
 BG30_MagicItem_888:[112895,'LESSER_TRINKET','当你购买大型饰品时，本饰品变形成为它的复制。'],
 BG30_MagicItem_919:[117797,'GREATER_TRINKET','在你使用2张纳迦牌后，随机获取一张塑造法术的法术牌。（还剩{0}张）'],
 BG30_MagicItem_973:[111962,'LESSER_TRINKET','每当酒馆刷新时，总会额外提供2个{0}。'],
 BG32_MagicItem_170:[120864,'LESSER_TRINKET','在你使用一张磁力随从牌后，随机对一个友方机械施放维修作业。'],
 BG32_MagicItem_286:[121134,'GREATER_TRINKET','每有一个不同的友方随从类型，随机施放一个酒馆法术。在每个回合开始时，重复此效果。'],
 BG32_MagicItem_400:[111427,'LESSER_TRINKET','随机将你的所有随从变形成为等级4的随从。'],
 BG32_MagicItem_700:[120863,'GREATER_TRINKET','你的酒馆法术使随从额外获得+{0}/+{1}。在每个回合开始时，提升此效果。'],
 BG32_MagicItem_809:[120147,'LESSER_TRINKET','每回合中，你出售的第一个随从会对酒馆中等级最高的3个随从使用其鲜血宝石。'],
 BG32_MagicItem_844:[111109,'LESSER_TRINKET','移除你的所有随从。每移除一个随从，获得3枚铸币。'],
 BG32_MagicItem_891:[121137,'LESSER_TRINKET','在酒馆刷新后，使其中的鱼人获得+5/+5和一个随机额外关键词。'],
 BG32_MagicItem_906:[120157,'GREATER_TRINKET','获取{0}的一张复制。'],
 BG32_MagicItem_951:[120809,'LESSER_TRINKET','随机使一个等级{0}或以下的友方随从变为金色。在每个回合开始时，重复此效果。'],
 BG35_MagicItem_152:[131280,'LESSER_TRINKET','在你刷新{1}次后，酒馆中等级最高的随从改为消耗生命值，而非铸币。（还剩{0}次！）'],
 BG35_MagicItem_154:[131282,'GREATER_TRINKET','在你使用一张恶魔牌后，使另一个友方恶魔吞食酒馆中的一个随从并获得其属性值。'],
 BG35_MagicItem_155:[131283,'GREATER_TRINKET','在你的英雄受到伤害后，在本回合中，你的酒馆法术使随从额外获得+{0}/+{1}。'],
 BG35_MagicItem_850:[130888,'LESSER_TRINKET','施放乘借东风。在每个回合开始时，再施放一次。'],
 BG35_MagicItem_850t:[131329,'GREATER_TRINKET','施放乘借东风，触发四次。在每个回合开始时，再施放两次。'],
 BG35_MagicItem_851:[130889,'LESSER_TRINKET','在你使用一张元素牌后，随机获取一张酒馆法术牌。（每回合两次。）@在你使用一张元素牌后，随机获取一张酒馆法术牌。（还剩{0}次！）'],
 BG36_MagicItem_380:[133719,'GREATER_TRINKET','你的元素使随从额外获得+{1}/+{2}。在你使用5张元素牌后，提升此效果。（还剩{0}张！）'],
 BG36_MagicItem_412:[134358,'LESSER_TRINKET','选择一个消耗（4）枚铸币或以下的小型饰品并购买。将本饰品和你的英雄技能变形成为该饰品的复制。'],
 BG36_MagicItem_412t2:[134463,'GREATER_TRINKET','选择一个消耗（4）枚铸币或以下的大型饰品并购买。将本饰品和你的英雄技能变形成为该饰品的复制。'],
 BG36_MagicItem_606:[134321,'GREATER_TRINKET','每回合中，在你第一次弃掉随从牌后，获取一张该牌的具有双倍属性值的复制。（还剩{0}张！）'],
 BG36_MagicItem_810:[133062,'LESSER_TRINKET','在你的回合结束时，获取一张{0}/{1}的磁力卫星。（在本回合中你每施放一个酒馆法术都会提升！）'],
 BG36_MagicItem_810t:[133694,'GREATER_TRINKET','在你的回合结束时，获取一张{0}/{1}的磁力卫星。（在本回合中你每施放一个酒馆法术都会提升！）'],
 BG36_MagicItem_831:[133067,'GREATER_TRINKET','在你对酒馆中的随从施放法术后，随机使一个友方随从吞食该随从并获得其属性值。'],
 BG36_MagicItem_850:[133070,'GREATER_TRINKET','在你使用5张鱼人牌后，随机获取两张酒馆法术牌。（还剩{0}张！）'],
};
const stat=n=>Number.isSafeInteger(n)&&n>=0;
function hasOriginalCopyTarget(context){
 return (context.board||[]).some(e=>e.tags?.CONTROLLER===context.playerId&&e.tags.ZONE==='PLAY'
  &&_reqDataCurrentVisibleState().visible(e,{types:['MINION'],zones:['PLAY']})
  &&cardFor(e.cardId,context)?.type==='Minion');
}
function observedCounter(entity,n) {
 const key='TAG_SCRIPT_DATA_NUM_'+n,field='scriptDataNum'+n;
 const tagged=Object.hasOwn(entity?.tags||{},key),flat=Object.hasOwn(entity||{},field);
 return {present:tagged||flat,value:tagged?entity.tags[key]:entity?.[field],
  conflict:tagged&&flat&&entity.tags[key]!==entity[field]};
}
function endTurnStatRuleValue(id,card,context,choice){
 const api=require('./end-turn-trinket'),rule=api.STAT_RULES[id];
 if(!rule)return undefined;
 if(!api.statDefinition(id,card))return null;
 const owned=(context.trinkets||[]).filter(e=>e.cardId===id);
 if(owned.length>1)return null;
 // Equipped growth already belongs to board-value's next-end component.
 if(owned.length)return {requiredCapabilities:[],immediate:{},source:'current-end-turn-rule:'+id,
  unknown:['equipped-next-end-gain-already-owned-by-board-valuation']};
 const entity={...choice,cardId:id},pair=rule.pair||rule.slots.map(n=>{
  const c=observedCounter(entity,n);
  // The printed starting amount describes a NEW acquisition only. An owned
  // item above never resets to it. Explicit zero and conflicts remain exact.
  return c.conflict?null:c.present?c.value:card.tags?.['TAG_SCRIPT_DATA_NUM_'+n];
 });
 if(!pair.every(stat))return null;
 const render=String(card.text).replace(/\{(\d+)\}/g,(_,n)=>{
  const c=observedCounter(entity,Number(n)+1);return String(c.present?c.value:card.tags?.['TAG_SCRIPT_DATA_NUM_'+(Number(n)+1)]);
 });
 if(choice.tags?.CARDTEXT!=null&&![clean(card.text),clean(render)].includes(clean(choice.tags.CARDTEXT)))return null;
 const board=context.board||[],get=id=>cardFor(id,context),repeats=api.endTurnRepeats(context,get);
 if(repeats.unknown.length||board.some(e=>!stat(e.tags?.ATK)||!stat(e.tags?.HEALTH)))return null;
 const events=api.statEvents({cardId:id,...rule,attack:pair[0],health:pair[1]},board,repeats.count,get),
  projected=board.map(e=>{const all=events.filter(r=>r.targetEntityId===(e.id??e.entityId));
   return {...e,tags:{...e.tags,ATK:e.tags.ATK+all.reduce((n,r)=>n+r.attack,0),HEALTH:e.tags.HEALTH+all.reduce((n,r)=>n+r.health,0)}};}),
  ctx={...context,projectEndTurn:false},primaryGain=Math.max(0,evaluateBoardValue(projected,ctx).tempo-evaluateBoardValue(board,ctx).tempo),
  callbacks=api.forecastStatAcquisition(context,choice,{cardId:id,...rule,attack:pair[0],health:pair[1]},
   {cards:context.cards||context.brain?.cards||{getCard:get},cardFor:get});
 const rich=callbacks.status==='modeled-conditional-acquisition',
  beforeContext=rich?{...ctx,board:callbacks.beforeBoard,hand:callbacks.beforeHand,flags:callbacks.beforeFlags,
   questEntities:callbacks.beforeQuestEntities,questRewardEntities:callbacks.beforeQuestRewardEntities,
   globalInfo:callbacks.beforeGlobalInfo,globalInfoKnownFields:callbacks.beforeGlobalInfoKnownFields,
   undeadPlayerBonus:callbacks.beforeUndeadPlayerBonus}:ctx,
  afterContext=rich?{...ctx,board:callbacks.board,hand:callbacks.hand,flags:callbacks.flags,
   questEntities:callbacks.questEntities,questRewardEntities:callbacks.questRewardEntities,
   globalInfo:callbacks.globalInfo,globalInfoKnownFields:callbacks.globalInfoKnownFields,undeadPlayerBonus:callbacks.undeadPlayerBonus}:ctx,
  gain=rich?Math.max(0,
  evaluateBoardValue(callbacks.board,afterContext).tempo-evaluateBoardValue(callbacks.beforeBoard,beforeContext).tempo):primaryGain,
  ownedHandIds=new Set((callbacks.beforeHand||[]).map(e=>e.id??e.entityId)),
  handMinions=rows=>(rows||[]).filter(e=>ownedHandIds.has(e.id??e.entityId)&&get(e.cardId)?.type==='Minion'),
  handGain=rich?Math.max(0,evaluateBoardValue(handMinions(callbacks.hand),afterContext).tempo-evaluateBoardValue(handMinions(callbacks.beforeHand),beforeContext).tempo):0;
 return {requiredCapabilities:[],immediate:{tempo:gain,...(handGain?{economy:handGain}:{})},source:'current-end-turn-rule:'+id,
  reason:'按实际承接随从、站位和当前触发倍数计算下次回合末增益',
  nextEndTurn:{events:rich?callbacks.events:events,recipientIds:rich?callbacks.board.filter(e=>{
   const prior=callbacks.beforeBoard.find(p=>(p.id??p.entityId)===(e.id??e.entityId));
   return prior&&(prior.tags.ATK!==e.tags.ATK||prior.tags.HEALTH!==e.tags.HEALTH);
  }).map(e=>e.id??e.entityId):events.map(e=>e.targetEntityId),actualGainConfirmed:false,
   ...(rich?{callbackImplementation:callbacks.callbackImplementation,handStatGain:handGain}:{})},
  unknown:['conditional-next-end-primary-not-received-stats','future-casts-plays-and-history-increments-not-assumed',...(callbacks.unknown||[])],
  ...(rule.slots?{amountBasis:'current-offer-counter-or-new-acquisition-starting-amount'}:{amountBasis:'printed-fixed-literal'})};
}
// Recruit choices use the existing acquisition/health valuation. These are
// choice assets, never current gold, generated entities or input permissions.
function randomEndTurnRuleValue(id,context,choice){
 const api=require('./end-turn-cycle').randomTrinket;if(!api.candidate({cardId:id}))return undefined;
 if((context.trinkets||[]).some(e=>e.cardId===id))return {requiredCapabilities:[],immediate:{},
  source:'current-random-end-turn-rule:'+id,unknown:['equipped-next-end-gain-already-owned-by-board-valuation']};
 const cards=context.cards||context.brain?.cards||{getCard:cid=>cardFor(cid,context)},
  model=api.forecastOffer(context,choice,{cards,forecastBudget:context.forecastBudget});
 if(!['admissible','enumerated'].includes(model.status)||!model.outcomes?.length)return null;
 const ctx={...context,projectEndTurn:false},tempo=board=>evaluateBoardValue(board,ctx).tempo,
  held=rows=>(rows||[]).filter(e=>cardFor(e.cardId,context)?.type==='Minion'),
  before=tempo(context.board),beforeHand=tempo(held(context.hand)),
  deltas=model.outcomes.map(o=>({tempo:Math.max(0,tempo(o.cycle.nextState.board)-before),
   economy:Math.max(0,tempo(held(o.cycle.nextState.hand))-beforeHand)})),
  selected=deltas.reduce((a,b)=>a.tempo+a.economy<=b.tempo+b.economy?a:b);
 return {requiredCapabilities:[],immediate:selected,source:'current-random-end-turn-rule:'+id,
  reason:'共用完整原生回合末分支，比较属性、烈毒及已有手牌的实际承接；不预选随机目标',
  nextEndTurn:{outcomeCount:model.outcomes.length,selection:'minimum-complete-admissible-outcome',
   probabilitiesKnown:model.status==='enumerated',actualGainConfirmed:false},
  unknown:['conditional-next-end-primary-not-received-stats',...(model.unknown||[])]};
}
function recruitRuleValue(id,card,context,choice){
 const rules={
  BG35_MagicItem_814:[130832,'LESSER_TRINKET'],BG36_MagicItem_202:[133389,'LESSER_TRINKET'],
  BG32_MagicItem_821:[120698,'LESSER_TRINKET'],BG32_MagicItem_822:[121033,'LESSER_TRINKET'],
  BG35_MagicItem_931:[131003,'LESSER_TRINKET'],BG35_MagicItem_931t:[131325,'GREATER_TRINKET'],
  [upgrade.OIL]:[117854,'LESSER_TRINKET'],
  [CORRUPTED_COIN_PORTRAIT]:[134315,'LESSER_TRINKET'],
  ...Object.fromEntries(Object.entries(INITIAL_MINION_GRANTS).map(([key,r])=>[key,[r.dbfId,r.edition]])),
 };
 const rule=rules[id];if(!rule)return undefined;
 const owned=(context.trinkets||[]).filter(t=>t.cardId===id);
 if(owned.length>1)return null;
 const frozen=_modDataCardCatalog.records[id],template=frozen?.printed?.templateText??frozen?.printed?.text;
 const isTypewriter=['BG35_MagicItem_931','BG35_MagicItem_931t'].includes(id);
 const offerTexts=isTypewriter
  ?[template,...require('../data/branch-template').split(template).branches]
    .flatMap(t=>_reqDataGuideRuleText().exactVariants(t,{...card.tags,...(owned[0]?.tags||{}),...choice.tags}))
  :[EGG_PORTRAIT,'BG36_MagicItem_201','BG32_MagicItem_821'].includes(id)||INITIAL_MINION_GRANTS[id]?.renderedText
   ?_reqDataGuideRuleText().exactVariants(template,{...card.tags,...choice.tags}):[template];
 if(card.id!==id||card.dbfId!==rule[0]||card.spellSchool!==rule[1]||clean(card.text)!==clean(template)
  ||choice.tags?.CARDTEXT!=null&&!offerTexts.some(t=>clean(choice.tags.CARDTEXT)===clean(t)))return null;
 const capacity=Number.isSafeInteger(context.handMax)?context.handMax:10,
  slots=Math.max(0,capacity-(context.hand||[]).length),
  quote=_reqOfferedPowerState().trinketCost(choice,context,card),
  offerCost=choice.tags?.COST??choice.cost??context.costs?.[id]??quote?.value,
  gold=finite(context.gold)&&finite(offerCost)?Math.max(0,context.gold-offerCost):null;
 const profile=(immediate={},unknown=[],extra={})=>({requiredCapabilities:[],immediate,
  source:'installed-card-rule:'+id,reason:'按当前资源、可见商店和实际奖励比较饰品收益',
  unknown:['heuristic-utility-not-execution-proof',...unknown],...extra});
 if(id===upgrade.OIL){
  const quote=upgrade.oilQuote(context);
  return profile({economy:owned.length?0:(quote.saved??0)*.25},
   [...(quote.saved==null?['current-upgrade-quote-unobserved']:[]),
    ...(quote.repeatReduction?['future-upgrade-cost-and-use-unobserved']:[])],
   {upgradeDiscount:{...quote,actualGainConfirmed:false}});
 }
 if(id===CORRUPTED_COIN_PORTRAIT){
  const rule=corruptedCoinPortraitRule(cid=>cardFor(cid,context));if(!rule)return null;
  const count=owned.length||!stat(context.handMax)||!Array.isArray(context.hand)?0:Math.min(rule.count,
   Math.max(0,slots-protectedSpawnCapacity(context).pendingCount));
  return profile({economy:count*.55},['held-coin-cast-or-discard-effect-unsettled'],
   {fixedTavernSpell:rule.fixedTavernSpell,acquisition:{...rule.fixedTavernSpell,count,actualGainConfirmed:false}});
 }
 if(INITIAL_MINION_GRANTS[id]){
  const rule=initialMinionGrant(id,cid=>cardFor(cid,context));if(!rule)return null;
  const capacityKnown=Number.isSafeInteger(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   protectedSlots=rule.equipmentOnly?protectedSpawnCapacity(context).pendingCount:0,
   free=capacityKnown?Math.max(0,context.handMax-context.hand.length-protectedSlots):null,
   count=owned.length?0:free>=(rule.battlecryBonus?2:1)?1:0,
   preview=count?portraitAcquisitionPreview(context,choice,id,rule.rewardCardId):null;
  return profile(rule.battlecryBonus&&count?{economy:.55}:{},[...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(!count&&!owned.length&&capacityKnown?[free===0?'initial-minion-full-hand-arrival-or-burn-unobserved'
    :'initial-mixed-gift-last-slot-order-unobserved']:[]),
   ...(rule.battlecryBonus&&!owned.length?['random-battlecry-identity-unobserved']:[]),
   ...(preview?.unknown||[]),...(rule.combatRuleSource?['combat-deathrattle-outcome-not-projected']:[]),...(rule.extraUnknown||[])],{
   ...(rule.combatRuleSource?{combatRuleSource:rule.combatRuleSource}:{}),
   knownAcquisition:{cardId:rule.rewardCardId,count,requestedCount:owned.length?0:1,
    acquisitionOnly:true,baseResourceValue:.55,requiresPreview:true,previewEntity:preview?.entity??null,
    ...(preview?.state?{previewState:preview.state,mergeProjections:preview.mergeProjections,
      resultCardId:preview.entity?.cardId??null}:{}),
    previewUnknown:preview?.unknown??[],scope:'initial-known-minion-reward; no future portrait triggers',
    ...(rule.eggPortrait?{eggPortrait:rule.eggPortrait}:{}),
    ...(!count?{overflowStatus:'unobserved',actualGainConfirmed:false}:{})},
   ...(rule.battlecryBonus&&!owned.length?{additionalAcquisition:{resourceType:'battlecry-minion',requestedCount:1,
    conditionalOnHandCapacity:true,actualGainConfirmed:false}}:{})});
 }
 const counter=(n,expected)=>{
  const current=observedCounter(owned[0]||choice,n),printed=card.tags?.['TAG_SCRIPT_DATA_NUM_'+n];
  return current.conflict||printed!==expected?null:current.present?current.value:owned.length?null:printed;
 };
 if(id==='BG35_MagicItem_814'){
  const amount=frozen.printed.scriptSlots[1];
  if(counter(1,6)!==6||!stat(amount)||counter(2,amount)!==amount)return null;
  const tier=context.tier,cost=context.upgradeEntity?.tags?.COST,
   current=Number.isInteger(tier)&&tier===5&&finite(cost)&&cost>=0&&gold!==null&&gold>=cost;
  return profile({economy:current?amount*.25:0},['tier6-income-is-conditional-not-current-gold',
   ...(!current?['future-upgrade-path-cost-and-survival-unobserved']:[])],{
   delayedIncome:{targetTier:6,amount,requiredUpgrades:Number.isInteger(tier)?Math.max(0,6-tier):null,
    currentUpgradeAffordable:current,paid:false}});
 }
 const copyLimit=id==='BG35_MagicItem_931'?2:id==='BG35_MagicItem_931t'?4:null;
 const expectedLimit=id==='BG36_MagicItem_202'?2:['BG32_MagicItem_821','BG32_MagicItem_822'].includes(id)?1:copyLimit??4;
 const remaining=counter(1,expectedLimit);
 if(!Number.isSafeInteger(remaining)||remaining<0||remaining>expectedLimit)return null;
 const shop=(context.shop||[]).filter(e=>e.tags?.ZONE==='PLAY'&&e.tags.CONTROLLER!==context.playerId);
 if(id==='BG32_MagicItem_821'){
  const get=cid=>cardFor(cid,context),payments=_reqHealthPurchase();
  let best=0,selected=null;
  for(const e of shop){
   const c=get(e.cardId);
   if(e.tags?.CARDTYPE!=='MINION'||c?.type!=='Minion')continue;
   const races=typeof context.racesFor==='function'?context.racesFor(e.cardId)
    :context.brain?.races?context.brain.races(e.cardId):c?.races||(c?.race?[c.race]:[]);
   if(!(races||[]).some(r=>r==='DEMON'||r==='ALL'))continue;
   if(e.tags?.BACON_COSTS_HEALTH_TO_BUY===1||payments.currency(e)!=='gold'||!slots||!remaining)continue;
   const q=payments.selectionQuote(e,context,{cardFor:get,goldBudget:gold??0});
   const price=q.known&&q.currency==='gold'&&finite(q.goldCost)&&q.goldCost>0?q.goldCost:null;
   if(!price)continue;
   const health=require('./health-cost').assessHealthPayment(context,price);
   if(!health?.allowed)continue;
   const value=price*.25-health.cost;
   if(value>best){best=value;selected=e.id??e.entityId;}
  }
  return profile({economy:best},['optional-health-purchase-not-yet-executed','future-shop-demons-unobserved'],
   {purchaseOpportunity:{sourceEntityId:selected,remaining,uses:best>0?1:0,race:'DEMON'}});
 }
 if(id==='BG32_MagicItem_822'){
  let best=0,selected=null;
  for(const e of shop){
   const c=cardFor(e.cardId,context),price=e.tags?.COST;
   if(c?.type!=='Battleground_spell'||e.tags.BACON_COSTS_HEALTH_TO_BUY===1||!finite(price)||price<=0||!slots||!remaining)continue;
   const health=require('./health-cost').assessHealthPayment(context,price);
   if(!health?.allowed)continue;
   const value=price*.25-health.cost;
   if(value>best){best=value;selected=e.id??e.entityId;}
  }
  return profile({economy:best},['optional-health-purchase-not-yet-executed','future-shop-spells-unobserved'],
   {purchaseOpportunity:{sourceEntityId:selected,remaining,uses:best>0?1:0}});
 }
 const price=context.buyCost,minions=shop.filter(e=>e.tags?.CARDTYPE==='MINION'&&cardFor(e.cardId,context)?.type==='Minion');
 if(id==='BG36_MagicItem_202'){
  const battlecries=minions.flatMap(e=>{
   const observed=e.tags.BATTLECRY,printed=(cardFor(e.cardId,context)?.mechanics||[]).includes('BATTLECRY'),
    quote=_reqHealthPurchase().selectionQuote(e,context,{cardFor:id=>cardFor(id,context),goldBudget:gold??0}),
    cost=quote.known&&quote.currency==='gold'?quote.goldCost:null;
   if(!(observed===1||observed==null&&printed)
     ||!finite(cost)||cost<=0)return [];
   let assessment=null;
   try{const a=context.brain?.purchaseAssessment?.(e,{...context,gold},0);
    if(finite(a?.value))assessment=a.value;
   }catch{}
   return [{entity:e,cost,assessment}];
  }).sort((a,b)=>(b.assessment??0)+(b.cost*.25)-((a.assessment??0)+(a.cost*.25)))
   .slice(0,Math.min(remaining,slots));
  const saving=battlecries.reduce((sum,row)=>sum+row.cost,0);
  return profile({economy:saving*.25},['free-battlecry-purchases-conditional-on-buying','future-shop-battlecries-unobserved',
   'alternate-payment-and-future-price-interaction-unobserved'],
   {purchaseOpportunity:{entityIds:battlecries.map(row=>row.entity.id??row.entity.entityId),remaining,uses:battlecries.length,goldSaving:saving,
    purchaseAssessmentUsed:battlecries.some(row=>row.assessment!==null)}});
 }
 if(card.tags?.TAG_SCRIPT_DATA_NUM_2!==copyLimit)return null;
 const payments=_reqHealthPurchase(),get=id=>cardFor(id,context),
  choices=gold===null?[]:minions.flatMap(e=>{
   const q=payments.selectionQuote(e,context,{cardFor:get,goldBudget:gold});
   if(!q.known||!q.allowed)return [];
   const cost=q.goldCost;
   return finite(cost)&&cost<=gold?[{entity:e,cost,currency:q.currency}]:[];
  });
 const freeBoard=Number.isSafeInteger(context.boardMax)&&Array.isArray(context.board)
    ?Math.max(0,context.boardMax-context.board.length):0,
  deployable=(context.hand||[]).filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='HAND'
    &&e.tags.CONTROLLER===context.playerId&&(e.id??e.entityId)!=null).length;
 // Compare feasible subsets with the existing purchase assessment. The
 // assessment ranks which purchase to make; only the copy asset is added to
 // the trinket score, so the purchased body's value is not counted twice.
 for(const row of choices){
  try{const a=context.brain?.purchaseAssessment?.(row.entity,{...context,gold},row.cost);
   row.assessment=finite(a?.value)?a.value:null;
  }catch{row.assessment=null;}
  const merge=_reqCopyEligibility().copyAcquisition(row.entity,context,get);
  // Only a copy that is itself the missing normal form gets the conditional
  // merge opportunity. A purchase that already merges is priced elsewhere.
  row.copyCompletes=merge.eligible&&!merge.completes
   &&merge.ownedIds.length===merge.requiredCopies-2;
  row.copyValue=row.copyCompletes?(merge.requiredCopies===2?.65:.9):.55;
 }
 const useAssessment=choices.some(row=>row.assessment!==null);
 const copyAssets=rows=>{
  const seen=new Set(),tripleIds=[];let value=0;
  for(const row of rows){
   const key=row.entity.cardId,first=row.copyCompletes&&!seen.has(key);
   if(first){seen.add(key);tripleIds.push(row.entity.id??row.entity.entityId);}
   value+=first?row.copyValue:.55;
  }
  return {value,tripleIds};
 };
 let best={picked:[],score:0,lifePayments:0,deployments:0};
 function compare(index,picked,budget,lifePayments,handSpace,boardSpace,available,deployments,quality){
  const copyValue=copyAssets(picked).value,
   score=useAssessment?quality+copyValue-_reqValueLedger().goldUtility((gold??0)-budget):copyValue;
  if(score>best.score)best={picked:[...picked],score,lifePayments,deployments};
  if(index>=choices.length||picked.length>=remaining)return;
  compare(index+1,picked,budget,lifePayments,handSpace,boardSpace,available,deployments,quality);
  const row=choices[index],needed=Math.max(0,2-handSpace);
  if(row.cost>budget||row.currency==='health'&&lifePayments||needed>boardSpace||needed>available)return;
  compare(index+1,[...picked,row],budget-row.cost,lifePayments+(row.currency==='health'?1:0),
   handSpace+needed-2,boardSpace-needed,available-needed+1,deployments+needed,quality+(row.assessment??0));
 }
 compare(0,[],gold??0,0,slots,freeBoard,deployable,0,0);
 const {picked,lifePayments,deployments}=best;
 const count=picked.length;
 return profile({economy:copyAssets(picked).value},['copies-require-current-purchases','future-shop-minions-unobserved','copy-merge-and-deployment-require-observation',
   ...(deployments?['conditional-deployment-and-arrival-between-purchases']:[])],
  {purchaseOpportunity:{entityIds:picked.map(row=>row.entity.id??row.entity.entityId),remaining,uses:count,
    healthPayments:lifePayments,requiredDeployments:deployments,
    conditionalTripleEntityIds:copyAssets(picked).tripleIds,
    actualGainConfirmed:false}});
}
function portraitAcquisitionPreview(context,choice,sourceCardId,rewardCardId){
 const sourceId=choice.id??choice.entityId,cards=context.cards||context.brain?.cards,
  unavailable=reason=>({entity:null,unknown:[reason]});
 if(!Number.isSafeInteger(sourceId)||sourceId<=0||!cards?.getCard)return unavailable('initial-minion-native-source-unbound');
 const draft=require('./state-semantics').makeSearchState(context),source={...choice,id:sourceId,cardId:sourceCardId,
  projectionOnly:true,castOrigin:{castSource:'trinket',entityId:sourceId,cardId:sourceCardId},
  tags:{...choice.tags,CARDTYPE:'BATTLEGROUND_TRINKET',ZONE:'PLAY',CONTROLLER:context.playerId,BACON_TRINKET:1}};
 draft.trinkets=[...(draft.trinkets||[]),source];
 const before=new Set(draft.hand.map(e=>e.id??e.entityId)),beforeMerges=draft.flags?.nativeGeneratedTripleProjections?.length??0,
  result=require('./sdk-end-turn').project(draft,source,
   {cards,projectedOrder:true,primaryHandCards:[rewardCardId],primaryHandCardsGenerationScope:'native-trinket-acquisition'});
 if(result.status!=='modeled')return unavailable(result.reason??'initial-minion-native-arrival-unobserved');
 const arrivals=draft.hand.filter(e=>!before.has(e.id??e.entityId)),entity=arrivals.length===1?arrivals[0]:null,
  mergeProjections=(draft.flags?.nativeGeneratedTripleProjections||[]).slice(beforeMerges);
 return {entity,state:entity?draft:null,mergeProjections,unknown:[...(result.unpriced||[]),
  ...(mergeProjections.length?['native-merge-reward-choice-unobserved']:[]),
  ...(!entity?['initial-minion-native-arrival-unobserved']:[])]};
}

function currentRuleValue(id,card,context,choice) {
 const rule=CURRENT_RULES[id];if(!rule)return undefined;
 const compassCount=COMPASS_COUNTS[id];
 const revisedCombatTiming=card.clientBuild===260747 && ['BG30_MagicItem_440','BG30_MagicItem_822','BG30_MagicItem_822t2'].includes(id);
 const printed=revisedCombatTiming && require('../data/season-card-data').seasonCardData(260747).catalog.records[id].printed;
 const texts=printed ? [clean(printed.templateText),clean(printed.text)] : [rule[2]];
 if(id==='BG35_MagicItem_750')texts.push(rule[2]+'@在你购买一个酒馆法术后，获取一张1/1的鱼人并教会它该法术。（还剩{0}次！）');
 if(['BG35_MagicItem_818','BG35_MagicItem_820','BG36_MagicItem_411','BG30_MagicItem_988','BG30_MagicItem_988t','BG35_MagicItem_840t','BG32_MagicItem_807','BG35_MagicItem_816t','BG36_MagicItem_800','BG32_MagicItem_350','BG36_MagicItem_371','BG36_MagicItem_203','BG30_MagicItem_541','BG30_MagicItem_544','BG30_MagicItem_544t','BG30_MagicItem_801','BG32_MagicItem_282','BG35_MagicItem_821','BG35_MagicItem_821t','BG35_MagicItem_861','BG36_MagicItem_373','BG36_MagicItem_418','BG30_MagicItem_920','BG30_MagicItem_924','BG30_MagicItem_924t','BG36_MagicItem_602','BG35_MagicItem_714','BG30_MagicItem_410','BG30_MagicItem_410t2','BG30_MagicItem_545','BG30_MagicItem_864','BG32_MagicItem_270t','BG32_MagicItem_860','BG32_MagicItem_860t','BG35_MagicItem_849','BG30_MagicItem_713','BG30_MagicItem_931','BG35_MagicItem_302','BG35_MagicItem_700','BG30_MagicItem_427','BG30_MagicItem_427t','BG30_MagicItem_923','BG32_MagicItem_200','BG32_MagicItem_862t','BG35_MagicItem_431t','BG35_MagicItem_432','BG32_MagicItem_284','BG36_MagicItem_205','BG30_MagicItem_710','BG30_MagicItem_919','BG30_MagicItem_973','BG32_MagicItem_700','BG32_MagicItem_906','BG32_MagicItem_951','BG35_MagicItem_152','BG35_MagicItem_155','BG36_MagicItem_380','BG36_MagicItem_606','BG36_MagicItem_810','BG36_MagicItem_810t','BG36_MagicItem_850'].includes(id)){
  for(const t of _reqDataGuideRuleText().exactVariants(card.text,{...card.tags,...choice.tags}))texts.push(clean(t));
 }
 if(['BG32_MagicItem_934','BG35_MagicItem_922','BG30_MagicItem_886','BG30_MagicItem_910','BG32_MagicItem_171','BG32_MagicItem_230','BG35_MagicItem_851'].includes(id)){
  const variants=_reqDataGuideRuleText(),params={...card.tags,...choice.tags};
  for(const b of require('../data/branch-template').split(card.text).branches){
   for(const t of variants.exactVariants(b,params))texts.push(clean(t));
  }
 }
 const dynTextOk=(id==='BG30_MagicItem_973'&&/^每当酒馆刷新时，总会额外提供2个.+。$/.test(clean(choice.tags?.CARDTEXT)))
  ||(id==='BG32_MagicItem_906'&&/^获取.+的一张复制。$/.test(clean(choice.tags?.CARDTEXT)));
 if(card.id!==id||card.dbfId!==rule[0]||card.spellSchool!==rule[1]||!texts.includes(clean(card.text))
  ||!compassCount&&choice.tags?.CARDTEXT!=null&&!texts.includes(clean(choice.tags.CARDTEXT))&&!dynTextOk)return null;
 const ownedRows=(context.trinkets||[]).filter(t=>t.cardId===id);
 if(ownedRows.length>1)return null;
 const owned=ownedRows[0],board=context.board||[],hand=context.hand||[];
 const counter=n=>{
  const a=observedCounter(owned,n),b=observedCounter(choice,n);
  if(a.conflict||b.conflict||owned&&a.present&&b.present&&a.value!==b.value)return {conflict:true};
  // An equipped item's unknown live counter must never reset to the library's
  // printed initial value. Choice data can only describe a new acquisition.
  return {value:owned?a.value:b.present?b.value:card.tags?.['TAG_SCRIPT_DATA_NUM_'+n]};
 };
 const capacity=stat(context.handMax)?context.handMax:10,slots=Math.max(0,capacity-hand.length);
 const profile=(immediate,caps=[],unknown=[])=>({requiredCapabilities:caps,immediate,
  source:'installed-card-rule:'+id,reason:'仅计当次资源或当前战斗的有界收益',
  unknown:['heuristic-utility-not-execution-proof',...unknown]});
 const one=(caps,count=1)=>profile({economy:owned?0:Math.min(count,slots)*0.55},caps,
  ['reward-identity','future-turn-rewards-not-projected',...(owned?['initial-reward-already-owned']:[])]);
 const availableDiscoveries=requested=>{
  const {freeSlots,pendingCount}=protectedSpawnCapacity({...context,hand},{handMax:capacity});
  return owned?0:Math.min(requested,freeSlots-pendingCount);
 };
 if(Object.hasOwn(oldCandlestick.EDITIONS,id)){
  const rule=oldCandlestick.definition(card),capacity=protectedSpawnCapacity(context),
   offer=owned?null:_reqOfferedPowerState().trinketCost(choice,context,card),
   count=!owned&&stat(offer?.value)&&capacity.freeSlots>capacity.pendingCount?1:0;
  if(!rule)return null;
  const value=one(['discover'],count);
  return {...value,acquisition:{...rule,count,identity:'unknown',actualGainConfirmed:false}};
 }
 if(compassCount){
  const race=compassRace(owned??choice,cid=>cardFor(cid,context));
  const offer=owned?null:_reqOfferedPowerState().trinketCost(choice,context,card);
  const handKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const able=!owned&&race&&stat(offer?.value)&&handKnown;
  const future=able?turnStartCapacityPotential(context):null;
  const count=able?Math.min(compassCount,Math.max(0,slots-future.protectedSpawnCount)):0;
  const nextSlots=Math.max(0,(future?.availableSlots??0)-count);
  const reservedNext=Math.min(nextSlots,future?.conditionalArrivalCount??0);
  const nextCount=Math.min(compassCount,nextSlots-reservedNext);
  const anonymous=_reqMinionAcquisitionNative().unnamedAssetValue;
  const nextValue=(anonymous(reservedNext+nextCount)-anonymous(reservedNext))*(future?.discount??0);
  return {...profile({economy:count*0.55+nextValue},[],[
    'random-minion-identity-unobserved',
    ...(!race?['current-compass-race-unobserved']:[]),
    ...(!owned&&!stat(offer?.value)?['current-compass-offer-unbound']:[]),
    ...(!handKnown?['current-hand-capacity-unobserved']:[]),
  ]),acquisition:{count,race,identity:'unknown',selection:'random',actualGainConfirmed:false},
  nextTurnArrival:{count:nextCount,value:nextValue,race,actualGainConfirmed:false}};
 }
 if(id===MIRROR_PENDANT){
  const handKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   offer=owned?null:_reqOfferedPowerState().trinketCost(choice,context,card),target=hasOriginalCopyTarget(context),
   count=!owned&&handKnown&&stat(offer?.value)&&target&&slots>protectedSpawnCapacity(context).pendingCount?1:0;
  const value=one([],count);
  return {...value,acquisition:{count,selection:'random',form:'original-friendly-minion',identity:'unknown',actualGainConfirmed:false},
   unknown:[...value.unknown,...(!target?['current-friendly-copy-target-unobserved']:[]),
    ...(!handKnown?['current-hand-capacity-unobserved']:[]),...(!owned&&!stat(offer?.value)?['current-trinket-offer-unbound']:[])]};
 }
 if(id===OMINOUS_STONE){
  const offer=_reqOfferedPowerState().trinketCost(choice,context,card),
   majority=_reqMinionAcquisitionNative().currentMajority(context,cid=>cardFor(cid,context)),
   capacityKnown=stat(context.handMax)&&Array.isArray(context.hand),
   count=!owned&&stat(offer?.value)&&capacityKnown&&slots>0&&majority.status==='bound'?1:0,
   value=one(['discover','dark-gift'],count);
  return {...value,unknown:[...value.unknown,'dark-gift-identity',
   ...(!owned&&!stat(offer?.value)?['current-trinket-offer-unbound']:[]),
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(majority.status!=='bound'?['current-majority-type-unobserved']:[])],
   acquisition:{count,tier:4,selection:'discover',identity:'unknown',darkGift:true,
    races:majority.races??[],actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_610'){
  const offer=_reqOfferedPowerState().trinketCost(choice,context,card),
   majority=_reqMinionAcquisitionNative().currentMajority(context,cid=>cardFor(cid,context)),
   capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   count=!owned&&stat(offer?.value)&&capacityKnown&&slots>protectedSpawnCapacity(context).pendingCount&&majority.status==='bound'?1:0,
   value=one(['discover','dark-gift'],count);
  return {...value,unknown:[...value.unknown,'dark-gift-identity','golden-body-value-unobserved',
   ...(!owned&&!stat(offer?.value)?['current-trinket-offer-unbound']:[]),
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(majority.status!=='bound'?['current-majority-type-unobserved']:[])],
   acquisition:{count,golden:true,noTripleReward:true,selection:'discover',identity:'unknown',darkGift:true,
    races:majority.races??[],actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_309'){
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   count=!owned&&capacityKnown&&slots>protectedSpawnCapacity(context).pendingCount?1:0,
   value=one(['discover','dark-gift'],count);
  return {...value,unknown:[...value.unknown,'dark-gift-identity',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])],
   acquisition:{count,tier:7,selection:'discover',identity:'unknown',darkGift:true,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_815'){
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   count=!owned&&capacityKnown?Math.min(6,Math.max(0,slots-protectedSpawnCapacity(context).pendingCount)):0,
   value=one([],count);
  return {...value,unknown:[...value.unknown,
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(!owned&&capacityKnown&&count<6?['hand-overflow-loss-unobserved']:[])],
   acquisition:{count,requestedCount:owned?0:6,tiers:[1,1,2,2,3,3],selection:'random',identity:'unknown',actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_996'){
  const goldValue=owned?0:_reqValueLedger().goldUtility(4),
   capInv=owned?null:_reqEconomyInvestment().capacityInvestment(context,{amount:4}),
   economy=goldValue+(capInv?.utility??0);
  return {...profile({economy},[],[
   'future-cap-income-conditional-on-survival',
   ...(owned?['initial-reward-already-owned']:[]),
   ...(!owned&&!capInv?['capacity-investment-window-unobserved']:[]),
  ]),immediateGold:{amount:owned?0:4,currentGoldGain:0,actualGainConfirmed:false},
   ...(capInv?{capacityInvestment:capInv}:{})};
 }
 if(['BG35_MagicItem_818','BG35_MagicItem_820','BG36_MagicItem_411'].includes(id)){
  const coins=counter(1);
  if(coins.conflict)return null;
  if(id==='BG35_MagicItem_820'&&card.tags?.BACON_EVOLUTION_CARD_ID!==58512)return null;
  if(owned){
   if(coins.value!=null&&!stat(coins.value))return null;
   return {...profile({economy:0},[],['initial-reward-already-owned']),
    immediateGold:{amount:0,currentGoldGain:0,actualGainConfirmed:false}};
  }
  if(!stat(coins.value))return null;
  const goldValue=_reqValueLedger().goldUtility(coins.value);
  if(id==='BG35_MagicItem_818'){
   return {...profile({economy:goldValue},[],['next-trinket-downgrade-not-projected']),
    immediateGold:{amount:coins.value,currentGoldGain:0,actualGainConfirmed:false}};
  }
  if(id==='BG35_MagicItem_820'){
   const hasIceBlock=(context.combatSecrets||[]).some(s=>s.cardId==='TB_Bacon_Secrets_12'),
    life=finite(context.health)?(context.health<=10?1.0:context.health<=20?0.55:0):0,
    iceBlock=!hasIceBlock?0.58+life:0;
   return {...profile({economy:goldValue,tempo:iceBlock},[],['ice-block-secret-activation-requires-combat']),
    immediateGold:{amount:coins.value,currentGoldGain:0,actualGainConfirmed:false},
    ...(iceBlock>0?{combatSecret:{cardId:'TB_Bacon_Secrets_12',actualGainConfirmed:false}}:{})};
  }
  return {...profile({economy:goldValue},['discover'],['second-hero-power-discovery-identity-unobserved']),
   immediateGold:{amount:coins.value,currentGoldGain:0,actualGainConfirmed:false}};
 }
 if(['BG30_MagicItem_988','BG30_MagicItem_988t'].includes(id)){
  const extraA=counter(1),extraH=counter(2);
  if(extraA.conflict||extraH.conflict)return null;
  if(owned){
   if(extraA.value!=null&&!stat(extraA.value)||extraH.value!=null&&!stat(extraH.value))return null;
   return {...profile({economy:0},[],['blood-gem-casts-and-targets-not-executed','initial-reward-already-owned']),
    acquisition:{cardId:'BG20_GEM',count:0,requestedCount:0,extraAttack:extraA.value??null,extraHealth:extraH.value??null,actualGainConfirmed:false}};
  }
  if(!stat(extraA.value)||!stat(extraH.value))return null;
  const gemsPrinted=id==='BG30_MagicItem_988t'?5:3,
   capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   arrivals=capacityKnown?Math.min(gemsPrinted,Math.max(0,slots-protectedSpawnCapacity(context).pendingCount)):0,
   heldGems=hand.filter(e=>_reqDataBloodGemFamily().isGem(e.cardId)).length,
   baseGem=context.bloodGemStats&&stat(context.bloodGemStats.attack)&&stat(context.bloodGemStats.health)?context.bloodGemStats:null,
   effA=(baseGem?.attack??1)+extraA.value,effH=(baseGem?.health??1)+extraH.value,
   atkOf=e=>e.tags?.ATK??e.attack,hpOf=e=>e.tags?.HEALTH??e.health;
  let gemGain=0;
  if(board.length>0&&board.every(e=>stat(atkOf(e))&&stat(hpOf(e)))){
   const addA=arrivals*effA+heldGems*extraA.value,addH=arrivals*effH+heldGems*extraH.value;
   if(addA>0||addH>0){
    const scoring={...context,projectEndTurn:false},baseTempo=evaluateBoardValue(board,scoring).tempo;
    for(let i=0;i<board.length;i++){
     const next=board.map((u,idx)=>idx!==i?u:u.tags
      ?{...u,tags:{...u.tags,ATK:atkOf(u)+addA,HEALTH:hpOf(u)+addH}}
      :{...u,attack:atkOf(u)+addA,health:hpOf(u)+addH});
     gemGain=Math.max(gemGain,evaluateBoardValue(next,scoring).tempo-baseTempo);
    }
   }
  }else{
   gemGain=_reqValueLedger().goldUtility(arrivals);
  }
  return {...profile({economy:gemGain},[],['blood-gem-casts-and-targets-not-executed','future-generated-gems-unobserved',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(!baseGem?['blood-gem-base-strength-unobserved']:[]),
   ...(board.length===0?['blood-gem-current-recipient-unobserved']:[])]),
   acquisition:{cardId:'BG20_GEM',count:arrivals,requestedCount:gemsPrinted,extraAttack:extraA.value,extraHealth:extraH.value,actualGainConfirmed:false}};
 }
 if(id===CANDLE_TRINKET){
  const get=cid=>cardFor(cid,context),spellcraft=startHandRule(id,get)?.spellcraft;
  if(!spellcraft)return null;
  const isTarget=require('./recruit-deathrattle-replay').isTarget;
  const targets=board.filter(e=>isTarget(e,context.playerId,get)).map(e=>e.id??e.entityId);
  const canHold=Array.isArray(context.hand)&&stat(context.handMax)&&context.handMax>hand.length;
  return {...profile({economy:!owned&&canHold&&targets.length>0?0.55:0},[],
   ['spellcraft-arrival-target-and-actual-deathrattle-result-required']),
   spellcraft:{...spellcraft,eligibleTargetIds:targets,eligibleNow:targets.length>0,actualGainConfirmed:false}};
 }
 const spellcraftSpec=SPELLCRAFT_TRINKETS[id];
 if(spellcraftSpec){
  const get=cid=>cardFor(cid,context),spellcraft=startHandRule(id,get)?.spellcraft;
  if(!spellcraft)return null;
  const shopMinions=(context.shop||[]).filter(e=>get(e?.cardId)?.type==='Minion');
  const isRace=(e,race)=>(get(e?.cardId)?.races||[]).some(r=>r===race||r==='ALL');
  let targetEntities=[],deityMissing=false;
  if(spellcraftSpec.target==='any-minion')targetEntities=[...board.filter(e=>!e?.cardId||get(e.cardId)?.type==='Minion'),...shopMinions];
  else if(spellcraftSpec.target==='friendly-minion')targetEntities=board.filter(e=>!e?.cardId||get(e.cardId)?.type==='Minion');
  else if(spellcraftSpec.target==='friendly-undead')targetEntities=board.filter(e=>isRace(e,'UNDEAD'));
  else if(spellcraftSpec.target==='beast')targetEntities=[...board,...shopMinions].filter(e=>isRace(e,'BEAST'));
  else if(spellcraftSpec.target==='murloc')targetEntities=[...board,...shopMinions].filter(e=>isRace(e,'MURLOC'));
  else if(spellcraftSpec.target==='friendly-minion-deity'){
   targetEntities=board.filter(e=>!e?.cardId||get(e.cardId)?.type==='Minion');
   const deity=context.deity;
   deityMissing=!(_reqDeityState().deityReady(deity)&&(!Number.isInteger(context.playerId)||deity.playerId===context.playerId));
  }
  const eligibleNow=(spellcraftSpec.target==='none'||targetEntities.length>0)&&!deityMissing;
  const targetIds=targetEntities.map(e=>e?.id??e?.entityId).filter(x=>x!=null);
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,context.handMax-hand.length-protectedSpawnCapacity(context).pendingCount):0;
  const canHold=capacityKnown&&freeSlots>0;
  return {...profile({economy:!owned&&canHold&&eligibleNow?0.55:0},[],
   [...spellcraftSpec.unknown,
    ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
    ...(owned?['initial-reward-already-owned']:[]),
    ...(spellcraftSpec.target!=='none'&&targetEntities.length===0?['spellcraft-target-unobserved']:[]),
    ...(deityMissing?['deity-state-unobserved']:[])]),
   spellcraft:{...spellcraft,eligibleTargetIds:targetIds,eligibleNow,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_812'){
  const reward=cardFor('BG35_MagicItem_812t',context);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==130856||reward?.id!=='BG35_MagicItem_812t'||reward.dbfId!==130856||reward.type!=='Spell'||reward.set!=='Battlegrounds')return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   count=!owned&&capacityKnown&&slots>protectedSpawnCapacity(context).pendingCount?1:0,
   value=one([],count);
  return {...value,unknown:[...value.unknown,'triple-prize-replacement-not-projected',
   ...(!owned&&!capacityKnown?['current-hand-capacity-unobserved']:[])],
   acquisition:{cardId:'BG35_MagicItem_812t',dbfId:130856,count,requestedCount:owned?0:1,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_840t'){
  const remaining=counter(1),threshold=counter(2);
  if(remaining.conflict||threshold.conflict||card.tags?.TAG_SCRIPT_DATA_NUM_1!==7||card.tags?.TAG_SCRIPT_DATA_NUM_2!==7)return null;
  if(owned){
   if(remaining.value!=null&&!stat(remaining.value)||threshold.value!=null&&threshold.value!==7)return null;
   return {...profile({economy:0},[],['reward-identity','repeat-requires-battlecry-plays','initial-reward-already-owned']),
    acquisition:{count:0,requestedCount:0,selection:'random',actualGainConfirmed:false}};
  }
  if(!stat(remaining.value)||threshold.value!==7||remaining.value>7)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0,
   count=capacityKnown?Math.min(2,freeSlots):0;
  return {...profile({economy:count*0.55},[],['reward-identity','repeat-requires-battlecry-plays',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(capacityKnown&&count<2?['hand-overflow-loss-unobserved']:[])]),
   acquisition:{count,requestedCount:2,selection:'random',actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_807'){
  const mishmash=cardFor('TB_BaconShop_HERO_33_Buddy_G',context),stats=counter(1);
  if(stats.conflict||card.tags?.BACON_EVOLUTION_CARD_ID!==77838||mishmash?.id!=='TB_BaconShop_HERO_33_Buddy_G'||mishmash.dbfId!==77838||mishmash.type!=='Minion'||mishmash.set!=='Battlegrounds')return null;
  if(owned){
   if(stats.value!=null&&!stat(stats.value))return null;
   return {...profile({economy:0},[],['golden-body-value-unobserved','amalgam-venomous-body-not-projected','initial-reward-already-owned']),
    acquisition:{cardIds:['TB_BaconShop_HERO_33_Buddy_G'],count:0,requestedCount:0,amalgamStats:stats.value??null,actualGainConfirmed:false}};
  }
  if(!stat(stats.value)||stats.value<=0)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0,
   count=capacityKnown?Math.min(2,freeSlots):0;
  return {...profile({economy:count*0.55},[],['golden-body-value-unobserved','amalgam-venomous-body-not-projected',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(capacityKnown&&count<2?['hand-overflow-loss-unobserved']:[])]),
   acquisition:{cardIds:['TB_BaconShop_HERO_33_Buddy_G'],count,requestedCount:2,amalgamStats:stats.value,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_816t'){
  const coins=counter(1);if(coins.conflict)return null;
  if(owned){
   if(coins.value!=null&&!stat(coins.value))return null;
   return {...profile({economy:0},[],['random-greater-trinket-not-projected','initial-reward-already-owned']),
    immediateGold:{amount:0,currentGoldGain:0,actualGainConfirmed:false}};
  }
  if(!stat(coins.value))return null;
  return {...profile({economy:_reqValueLedger().goldUtility(coins.value)},[],['random-greater-trinket-not-projected']),
   immediateGold:{amount:coins.value,currentGoldGain:0,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_930'){
  const targetReady=hasOriginalCopyTarget(context);
  return {...profile({economy:owned?0:_reqValueLedger().goldUtility(1)},[],['warband-refresh-contents-unobserved',
   ...(!targetReady?['current-warband-copy-target-unobserved']:[]),
   ...(owned?['initial-reward-already-owned']:[])]),
   freeRefresh:{count:owned?0:1,includesWarbandCopies:true,targetReady,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_411'){
  if(owned){
   return {...profile({economy:0},[],['combat-deathrattle-gems-not-projected','initial-reward-already-owned']),
    combatDeathrattleGems:{quilboarCount:0,maxGems:0,actualGainConfirmed:false}};
  }
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const quilboars=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant&&(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='QUILBOAR'||r==='ALL'));
  const maxGems=capacityKnown?Math.min(quilboars.length*2,context.handMax):0;
  const economy=maxGems>0?Number((_reqValueLedger().goldUtility(maxGems)*0.5).toFixed(8)):0;
  return {...profile({economy},[],['combat-deathrattle-gems-not-projected',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(quilboars.length===0?['combat-quilboar-carrier-unobserved']:[])]),
   combatDeathrattleGems:{quilboarCount:quilboars.length,maxGems,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_800'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-tavern-spell-aura-active','future-tavern-spell-casts-and-shop-purchases-unobserved']),
    shopAuraPerSpell:{attack:atk.value??null,health:hp.value??null,heldTavernSpells:0,actualGainConfirmed:false}};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const heldSpells=hand.filter(e=>cardFor(e?.cardId,context)?.type==='Battleground_spell').length;
  return {...profile({economy:Number((heldSpells*(atk.value+hp.value)*0.02).toFixed(8))},[],['future-tavern-spell-casts-and-shop-purchases-unobserved',
   ...(heldSpells===0?['current-hand-tavern-spells-unobserved']:[])]),
   shopAuraPerSpell:{attack:atk.value,health:hp.value,heldTavernSpells:heldSpells,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_994'){
  return {...profile({economy:owned?0:0.45},[],['yogg-wheel-outcome-random-unobserved','future-turn-wheels-not-projected',
   ...(owned?['initial-reward-already-owned']:[])]),
   wheelSpin:{immediateSpins:owned?0:1,recurringEveryTurn:true,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_212'||id==='BG32_MagicItem_306'){
  const drMinions=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant&&(e?.tags?.DEATHRATTLE===1||(cardFor(e?.cardId,context)?.mechanics||[]).includes('DEATHRATTLE')));
  if(id==='BG36_MagicItem_212'){
   const picked=drMinions.slice(0,2),triggerCount=picked.length;
   return {...profile({economy:owned?0:Number((triggerCount*0.25).toFixed(8))},[],['end-turn-deathrattle-outcome-not-projected',
    ...(owned?['initial-reward-already-owned']:[]),...(triggerCount===0?['end-turn-deathrattle-carrier-unobserved']:[])]),
    endTurnDeathrattles:{maxTargets:2,eligibleTargetIds:picked.map(e=>e?.id??e?.entityId).filter(x=>x!=null),actualGainConfirmed:false}};
  }
  return {...profile({tempo:owned?0:Number((drMinions.length*0.3).toFixed(8))},[],['combat-start-deathrattle-outcome-not-projected',
   ...(owned?['initial-reward-already-owned']:[]),...(drMinions.length===0?['combat-deathrattle-carrier-unobserved']:[])]),
   combatStartDeathrattles:{count:drMinions.length,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_214'){
  const rallyMinions=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant&&(e?.tags?.BACON_RALLY===1
   ||(cardFor(e?.cardId,context)?.mechanics||[]).includes('BACON_RALLY')
   ||/进击：/.test(clean(cardFor(e?.cardId,context)?.text))));
  return {...profile({economy:owned?0:Number((rallyMinions.length*0.3).toFixed(8))},[],['end-turn-rally-outcome-not-projected',
   ...(owned?['initial-reward-already-owned']:[]),...(rallyMinions.length===0?['end-turn-rally-carrier-unobserved']:[])]),
   endTurnRallies:{count:rallyMinions.length,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_350'){
  const threshold=counter(2);
  if(threshold.conflict)return null;
  if(owned){
   if(threshold.value!=null&&(!stat(threshold.value)||threshold.value<=0))return null;
   return {...profile({economy:0},[],['initial-reward-already-owned']),
    goldThresholdReward:{threshold:threshold.value??null,metNow:false,tier:5,golden:true,actualGainConfirmed:false}};
  }
  if(!stat(threshold.value)||threshold.value<=0)return null;
  const offerCost=choice.tags?.COST??choice.cost??0,spentCost=Number.isFinite(offerCost)&&offerCost>=0?offerCost:0;
  const metNow=stat(context.gold)&&(context.gold-spentCost)>=threshold.value;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const economy=metNow?(capacityKnown?(freeSlots>0?0.55:0):0):0.15;
  return {...profile({economy},[],['reward-identity',
   ...(metNow&&!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(metNow&&capacityKnown&&freeSlots===0?['hand-overflow-loss-unobserved']:[]),
   ...(!metNow?['conditional-gold-threshold-not-yet-met']:[])]),
   goldThresholdReward:{threshold:threshold.value,metNow,tier:5,golden:true,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_308'){
  const heldChooseOne=hand.filter(e=>{
   const c=cardFor(e?.cardId,context);
   return (c?.mechanics||[]).includes('CHOOSE_ONE')||/抉择：/.test(clean(c?.text));
  }).length;
  return {...profile({economy:owned?0:Number((heldChooseOne*0.25).toFixed(8))},[],['future-choose-one-plays-not-projected',
   ...(owned?['initial-reward-already-owned']:[]),...(heldChooseOne===0?['current-hand-choose-one-unobserved']:[])]),
   chooseOneBoth:{heldChooseOneCount:heldChooseOne,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_371'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-tavern-spell-aura-active','future-tavern-spell-casts-not-projected']),
    tavernSpellBonus:{attack:atk.value??null,health:hp.value??null,heldTavernSpells:0,escalatesThisTurn:true,actualGainConfirmed:false}};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const heldSpells=hand.filter(e=>cardFor(e?.cardId,context)?.type==='Battleground_spell').length;
  const economy=heldSpells>0&&board.length>0?Number((heldSpells*(atk.value+hp.value)*0.04).toFixed(8)):0;
  return {...profile({economy},[],['future-tavern-spell-casts-not-projected',
   ...(heldSpells===0?['current-hand-tavern-spells-unobserved']:[]),...(board.length===0?['current-board-spell-target-unobserved']:[])]),
   tavernSpellBonus:{attack:atk.value,health:hp.value,heldTavernSpells:heldSpells,escalatesThisTurn:true,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_203'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-battlecry-flank-aura-active','future-battlecry-triggers-not-projected']),
    battlecryFlankBuff:{attack:atk.value??null,health:hp.value??null,heldBattlecries:0,flankCount:0,actualGainConfirmed:false}};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const heldBattlecries=hand.filter(e=>(cardFor(e?.cardId,context)?.mechanics||[]).includes('BATTLECRY')).length;
  const atkOf=e=>e?.tags?.ATK??e?.attack,hpOf=e=>e?.tags?.HEALTH??e?.health;
  const boardKnown=board.length>0&&board.every(e=>stat(atkOf(e))&&stat(hpOf(e)));
  let economy=0;
  if(heldBattlecries>0&&boardKnown){
   const flanks=new Set([0,board.length-1]),addA=heldBattlecries*atk.value,addH=heldBattlecries*hp.value;
   const projected=board.map((e,i)=>!flanks.has(i)?e:e.tags
    ?{...e,tags:{...e.tags,ATK:atkOf(e)+addA,HEALTH:hpOf(e)+addH}}
    :{...e,attack:atkOf(e)+addA,health:hpOf(e)+addH});
   const scoring={...context,projectEndTurn:false};
   economy=Math.max(0,evaluateBoardValue(projected,scoring).tempo-evaluateBoardValue(board,scoring).tempo);
  }
  return {...profile({economy},[],['future-battlecry-triggers-not-projected',
   ...(heldBattlecries===0?['current-hand-battlecry-unobserved']:[]),...(!boardKnown?['current-board-flank-targets-unobserved']:[])]),
   battlecryFlankBuff:{attack:atk.value,health:hp.value,heldBattlecries,flankCount:board.length>0?Math.min(2,board.length):0,actualGainConfirmed:false}};
 }
 const auraSpecs={BG30_MagicItem_880:[2,1,null],BG30_MagicItem_880t:[8,5,null],BG30_MagicItem_843t:[7,5,3]};
 if(auraSpecs[id]){
  const [addA,addH,maxTier]=auraSpecs[id];
  if(owned){
   return {...profile({tempo:0},[],['equipped-aura-already-in-board-value']),
    boardAura:{attack:addA,health:addH,recipientCount:0,actualGainConfirmed:false}};
  }
  const atkOf=e=>e?.tags?.ATK??e?.attack,hpOf=e=>e?.tags?.HEALTH??e?.health;
  if(board.some(e=>!stat(atkOf(e))||!stat(hpOf(e))))return profile({tempo:0},[],['combat-board-stats-unknown']);
  let recipientCount=0;
  const projected=board.map(e=>{
   if(e?.tags?.DORMANT||e?.dormant)return e;
   const c=cardFor(e?.cardId,context),tier=c?.techLevel??e?.tags?.TECH_LEVEL;
   if(maxTier!=null&&(!stat(tier)||tier>maxTier))return e;
   recipientCount++;
   return e.tags?{...e,tags:{...e.tags,ATK:atkOf(e)+addA,HEALTH:hpOf(e)+addH}}:{...e,attack:atkOf(e)+addA,health:hpOf(e)+addH};
  });
  const scoring={...context,projectEndTurn:false};
  const tempo=recipientCount>0?Math.max(0,evaluateBoardValue(projected,scoring).tempo-evaluateBoardValue(board,scoring).tempo):0;
  return {...profile({tempo},[],['future-board-upgrades-not-projected',...(recipientCount===0?['current-aura-recipient-unobserved']:[])]),
   boardAura:{attack:addA,health:addH,recipientCount,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_419'){
  const activeBoard=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant);
  const standardRaces=new Set();let allCount=0;
  for(const e of activeBoard){
   const races=cardFor(e?.cardId,context)?.races||[];
   if(races.includes('ALL'))allCount++;
   else for(const r of races)standardRaces.add(r);
  }
  const distinctTypes=Math.min(activeBoard.length,standardRaces.size+allCount);
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=!owned&&capacityKnown?Math.min(distinctTypes,freeSlots):0;
  return {...profile({economy:Number((count*0.55).toFixed(8))},[],['reward-identity','future-turn-rewards-not-projected',
   ...(owned?['initial-reward-already-owned']:[]),
   ...(!owned&&!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(!owned&&capacityKnown&&count<distinctTypes?['hand-overflow-loss-unobserved']:[])]),
   endTurnTribeRewards:{distinctTypes,count,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_868'||id==='BG32_MagicItem_953'){
  const expectedId=id==='BG30_MagicItem_868'?'BG26_174':'BGS_066',expectedDbf=id==='BG30_MagicItem_868'?100949:61066;
  const rel=cardFor(expectedId,context);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==expectedDbf||rel?.id!==expectedId||rel.dbfId!==expectedDbf||rel.type!=='Minion'||rel.set!=='Battlegrounds')return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=!owned&&capacityKnown?Math.min(2,freeSlots):0;
  return {...profile({economy:Number((count*0.55).toFixed(8))},[],['future-trigger-scaling-not-projected',
   ...(owned?['initial-reward-already-owned']:[]),
   ...(!owned&&!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(!owned&&capacityKnown&&count<2?['hand-overflow-loss-unobserved']:[])]),
   acquisition:{cardId:expectedId,dbfId:expectedDbf,count,requestedCount:owned?0:2,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_541'){
  const remaining=counter(1),strength=counter(2);
  if(remaining.conflict||strength.conflict)return null;
  if(owned){
   if(remaining.value!=null&&!stat(remaining.value)||strength.value!=null&&!stat(strength.value))return null;
   return profile({economy:0},[],['next-offer-and-purchase-unobserved','initial-reward-already-owned']);
  }
  if(!stat(remaining.value)||!stat(strength.value))return null;
  return profile({economy:Number((strength.value*0.04).toFixed(8))},[],['next-offer-and-purchase-unobserved']);
 }
 if(id==='BG30_MagicItem_544'||id==='BG30_MagicItem_544t'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-elemental-shop-aura-active','future-elemental-plays-not-projected']),
    elementalShopAura:{attack:atk.value??null,health:hp.value??null,heldElementals:0,actualGainConfirmed:false}};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const heldElementals=hand.filter(e=>(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='ELEMENTAL'||r==='ALL')).length;
  return {...profile({economy:Number((heldElementals*(atk.value+hp.value)*0.02).toFixed(8))},[],['future-elemental-plays-not-projected',
   ...(heldElementals===0?['current-hand-elementals-unobserved']:[])]),
   elementalShopAura:{attack:atk.value,health:hp.value,heldElementals,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_801'){
  const remaining=counter(1),limit=counter(2);
  if(remaining.conflict||limit.conflict)return null;
  if(owned){
   if(remaining.value!=null&&(!stat(remaining.value)||remaining.value>2)||limit.value!=null&&limit.value!==2)return null;
   return {...profile({economy:0},[],['future-discover-copies-not-projected','initial-reward-already-owned']),
    discoverCopies:{remaining:remaining.value??null,limit:limit.value??2,heldDiscover:0,triggers:0,actualGainConfirmed:false}};
  }
  if(limit.value!==2||!stat(remaining.value)||remaining.value>2)return null;
  const heldDiscover=hand.filter(e=>{
   const c=cardFor(e?.cardId,context);
   return (c?.mechanics||[]).includes('DISCOVER')||/发现/.test(clean(c?.text));
  }).length;
  const triggers=Math.min(remaining.value,heldDiscover);
  return {...profile({economy:Number((triggers*0.35).toFixed(8))},[],['future-discover-copies-not-projected',
   ...(heldDiscover===0?['current-hand-discover-cards-unobserved']:[])]),
   discoverCopies:{remaining:remaining.value,limit:limit.value,heldDiscover,triggers,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_998'||id==='BG32_MagicItem_271'){
  const amount=id==='BG30_MagicItem_998'?3:2;
  const note=id==='BG30_MagicItem_998'?'tier-1-and-2-excluded-from-shop':'early-greater-trinket-timing-not-projected';
  return {...profile({economy:owned?0:_reqValueLedger().goldUtility(amount)},[],[note,
   ...(owned?['initial-reward-already-owned']:[])]),
   immediateGold:{amount:owned?0:amount,currentGoldGain:0,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_282'||id==='BG32_MagicItem_304'){
  const reqSlot=id==='BG32_MagicItem_282'?counter(1):{value:6,conflict:false};
  if(reqSlot.conflict)return null;
  const requested=id==='BG32_MagicItem_282'?(reqSlot.value??5):6;
  if(!stat(requested)||requested<=0)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=!owned&&capacityKnown?Math.min(requested,freeSlots):0;
  return {...profile({economy:Number((count*0.55).toFixed(8))},[],['reward-identity',
   ...(owned?['initial-reward-already-owned']:[]),
   ...(!owned&&!capacityKnown?['current-hand-capacity-unobserved']:[]),
   ...(!owned&&capacityKnown&&count<requested?['hand-overflow-loss-unobserved']:[])]),
   acquisition:{count,requestedCount:owned?0:requested,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_802'||id==='BG32_MagicItem_802t'){
  const addA=id==='BG32_MagicItem_802t'?4:2,addH=id==='BG32_MagicItem_802t'?2:1;
  if(owned){
   return {...profile({economy:0},[],['equipped-elemental-buff-aura-active','future-elemental-buffs-not-projected']),
    elementalBuffAura:{attack:addA,health:addH,buffElementalCount:0,actualGainConfirmed:false}};
  }
  const isBuffElem=e=>{
   const c=cardFor(e?.cardId,context);
   if(!(c?.races||[]).some(r=>r==='ELEMENTAL'||r==='ALL'))return false;
   const t=clean(c?.text);
   return /获得/.test(t)&&/属性值|攻击力|生命值|\+/.test(t);
  };
  const buffElementalCount=[...board,...hand].filter(isBuffElem).length;
  return {...profile({economy:Number((buffElementalCount*(addA+addH)*0.04).toFixed(8))},[],['future-elemental-buffs-not-projected',
   ...(buffElementalCount===0?['current-buff-elemental-unobserved']:[])]),
   elementalBuffAura:{attack:addA,health:addH,buffElementalCount,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_934'){
  const atk=counter(2);
  if(atk.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value))return null;
   return {...profile({tempo:0},[],['equipped-aura-already-in-board-value']),
    boardAura:{attack:atk.value??null,health:0,recipientCount:0,actualGainConfirmed:false}};
  }
  if(!stat(atk.value))return null;
  const atkOf=e=>e?.tags?.ATK??e?.attack,hpOf=e=>e?.tags?.HEALTH??e?.health;
  if(board.some(e=>!stat(atkOf(e))||!stat(hpOf(e))))return profile({tempo:0},[],['combat-board-stats-unknown']);
  let recipientCount=0;
  const projected=board.map(e=>{
   if(e?.tags?.DORMANT||e?.dormant)return e;
   recipientCount++;
   return e.tags?{...e,tags:{...e.tags,ATK:atkOf(e)+atk.value}}:{...e,attack:atkOf(e)+atk.value};
  });
  const scoring={...context,projectEndTurn:false};
  const tempo=recipientCount>0?Math.max(0,evaluateBoardValue(projected,scoring).tempo-evaluateBoardValue(board,scoring).tempo):0;
  return {...profile({tempo},[],['future-spell-scaling-not-projected',...(recipientCount===0?['current-aura-recipient-unobserved']:[])]),
   boardAura:{attack:atk.value,health:0,recipientCount,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_752'){
  const active=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant);
  const flanks=active.length<=1?active:[active[0],active[active.length-1]];
  const flankBattlecries=flanks.filter(e=>(cardFor(e?.cardId,context)?.mechanics||[]).includes('BATTLECRY'));
  return {...profile({economy:owned?0:Number((flankBattlecries.length*0.3).toFixed(8))},[],['end-turn-flank-battlecry-outcome-not-projected',
   ...(owned?['initial-reward-already-owned']:[]),...(flankBattlecries.length===0?['end-turn-battlecry-carrier-unobserved']:[])]),
   endTurnFlankBattlecries:{count:flankBattlecries.length,targetIds:flankBattlecries.map(e=>e?.id??e?.entityId).filter(x=>x!=null),actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_821'||id==='BG35_MagicItem_821t'){
  const lockTurns=counter(1);
  if(lockTurns.conflict)return null;
  if(owned){
   if(lockTurns.value!=null&&!stat(lockTurns.value))return null;
   return {...profile({economy:0},['discover'],['locked-tier7-reward-not-projected','initial-reward-already-owned']),
    acquisition:{count:0,tier:7,golden:id==='BG35_MagicItem_821t',lockTurns:lockTurns.value??null,actualGainConfirmed:false}};
  }
  if(!stat(lockTurns.value)||lockTurns.value<=0)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=capacityKnown&&freeSlots>0?1:0;
  const economy=count?(id==='BG35_MagicItem_821t'?0.5:0.4):0;
  return {...profile({economy},['discover'],['reward-identity','locked-tier7-reward-not-projected',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   acquisition:{count,tier:7,golden:id==='BG35_MagicItem_821t',lockTurns:lockTurns.value,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_861'){
  const reward=cardFor('BG31_819',context),remaining=counter(1),threshold=counter(2);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==117670||reward?.id!=='BG31_819'||reward.dbfId!==117670||reward.type!=='Battleground_spell'||reward.set!=='Battlegrounds')return null;
  if(remaining.conflict||threshold.conflict||card.tags?.TAG_SCRIPT_DATA_NUM_1!==11||card.tags?.TAG_SCRIPT_DATA_NUM_2!==11)return null;
  if(owned){
   if(remaining.value!=null&&!stat(remaining.value)||threshold.value!=null&&threshold.value!==11)return null;
   return {...profile({economy:0},[],['repeat-requires-elemental-plays','initial-reward-already-owned']),
    acquisition:{cardId:'BG31_819',dbfId:117670,count:0,requestedCount:0,actualGainConfirmed:false}};
  }
  if(!stat(remaining.value)||threshold.value!==11||remaining.value>11)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=capacityKnown&&freeSlots>0?1:0;
  return {...profile({economy:Number((count*0.55).toFixed(8))},[],['repeat-requires-elemental-plays',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   acquisition:{cardId:'BG31_819',dbfId:117670,count,requestedCount:1,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_921'){
  if(owned){
   return {...profile({economy:0},[],['equipped-spell-discount-active','future-shop-spells-unobserved']),
    spellDiscount:{savedGold:0,discountPerSpell:2,actualGainConfirmed:false}};
  }
  const isBuffSpell=e=>{
   const c=cardFor(e?.cardId,context);
   if(c?.type!=='Battleground_spell')return false;
   const t=clean(c?.text);
   return /获得/.test(t)&&/属性值|攻击力|生命值|\+/.test(t);
  };
  let saved=0;
  for(const e of context.shop||[]){
   if(!isBuffSpell(e))continue;
   const price=e?.tags?.COST??e?.cost??cardFor(e?.cardId,context)?.cost;
   if(stat(price)&&price>0)saved+=Math.min(2,price);
  }
  return {...profile({economy:_reqValueLedger().goldUtility(saved)},[],['future-shop-spells-unobserved',
   ...(saved===0?['current-shop-buff-spell-unobserved']:[])]),
   spellDiscount:{savedGold:saved,discountPerSpell:2,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_935'){
  if(owned){
   return {...profile({economy:0},[],['equipped-spell-discount-active','future-shop-spells-unobserved']),
    spellDiscount:{savedGold:0,discountPerSpell:1,extraSpellSlot:true,actualGainConfirmed:false}};
  }
  const hasPaidSpell=(context.shop||[]).some(e=>{
   const c=cardFor(e?.cardId,context);
   const price=e?.tags?.COST??e?.cost??c?.cost;
   return c?.type==='Battleground_spell'&&stat(price)&&price>0;
  });
  const saved=hasPaidSpell?1:0;
  return {...profile({economy:_reqValueLedger().goldUtility(saved)},[],['future-shop-spells-unobserved',
   ...(saved===0?['current-shop-spell-unobserved']:[])]),
   spellDiscount:{savedGold:saved,discountPerSpell:1,extraSpellSlot:true,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_373'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-tavern-spell-aura-active','future-tavern-spell-casts-not-projected']),
    tavernSpellBonus:{attack:atk.value??null,health:hp.value??null,heldTavernSpells:0,actualGainConfirmed:false}};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const heldSpells=hand.filter(e=>cardFor(e?.cardId,context)?.type==='Battleground_spell').length;
  const economy=heldSpells>0&&board.length>0?Number((heldSpells*(atk.value+hp.value)*0.04).toFixed(8)):0;
  return {...profile({economy},[],['future-tavern-spell-casts-not-projected',
   ...(heldSpells===0?['current-hand-tavern-spells-unobserved']:[]),...(board.length===0?['current-board-spell-target-unobserved']:[])]),
   tavernSpellBonus:{attack:atk.value,health:hp.value,heldTavernSpells:heldSpells,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_418'){
  const remaining=counter(1),threshold=counter(2),bonus=counter(3);
  if(remaining.conflict||threshold.conflict||bonus.conflict)return null;
  if(owned){
   if(remaining.value!=null&&!stat(remaining.value)||threshold.value!=null&&!stat(threshold.value)||bonus.value!=null&&!stat(bonus.value))return null;
   return {...profile({economy:0},[],['equipped-tavern-spell-aura-active','future-discards-not-projected']),
    tavernSpellBonus:{remaining:remaining.value??null,threshold:threshold.value??null,bonus:bonus.value??null,heldTavernSpells:0,actualGainConfirmed:false}};
  }
  if(!stat(remaining.value)||!stat(threshold.value)||!stat(bonus.value))return null;
  const heldSpells=hand.filter(e=>cardFor(e?.cardId,context)?.type==='Battleground_spell').length;
  const economy=heldSpells>0&&board.length>0?Number((heldSpells*bonus.value*(remaining.value===0?0.08:0.03)).toFixed(8)):0;
  return {...profile({economy},[],['future-discards-not-projected',
   ...(heldSpells===0?['current-hand-tavern-spells-unobserved']:[]),...(board.length===0?['current-board-spell-target-unobserved']:[])]),
   tavernSpellBonus:{remaining:remaining.value,threshold:threshold.value,bonus:bonus.value,heldTavernSpells:heldSpells,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_803'||id==='BG35_MagicItem_803t'){
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=!owned&&capacityKnown&&freeSlots>0?1:0;
  const economy=Number((count*(id==='BG35_MagicItem_803t'?0.8:0.55)).toFixed(8));
  return {...profile({economy},[],['reward-identity',
   ...(owned?['initial-reward-already-owned']:[]),
   ...(!owned&&!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   acquisition:{count,golden:id==='BG35_MagicItem_803t',requestedCount:owned?0:1,heroPowerBuddy:true,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_407'){
  if(owned){
   return {...profile({tempo:0,economy:0},[],['equipped-combat-start-pirate-active','initial-reward-already-owned']),
    acquisition:{count:0,requestedCount:0,selection:'random',actualGainConfirmed:false}};
  }
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=capacityKnown&&freeSlots>0?1:0;
  const tempo=board.length<7?0.35:0;
  const economy=Number((count*0.55).toFixed(8));
  return {...profile({tempo,economy},[],['reward-identity','combat-start-immediate-attack-outcome-unobserved',
   ...(board.length>=7?['combat-board-full-unobserved']:[]),
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   acquisition:{count,requestedCount:1,selection:'random',actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_920'){
  const reward=cardFor('BG28_606',context),remaining=counter(1);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==110406||reward?.id!=='BG28_606'||reward.dbfId!==110406||reward.type!=='Battleground_spell'||reward.set!=='Battlegrounds')return null;
  if(remaining.conflict)return null;
  if(owned){
   if(remaining.value!=null&&!stat(remaining.value))return null;
   return {...profile({economy:0},[],['spellcraft-double-cast-not-projected','initial-reward-already-owned']),
    acquisition:{cardId:'BG28_606',dbfId:110406,count:0,requestedCount:0,actualGainConfirmed:false}};
  }
  if(!stat(remaining.value))return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=capacityKnown&&freeSlots>0?1:0;
  return {...profile({economy:Number((count*0.55).toFixed(8))},[],['spellcraft-double-cast-not-projected',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   acquisition:{cardId:'BG28_606',dbfId:110406,count,requestedCount:1,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_922'){
  const reward=cardFor('BG34_920',context),remaining=counter(1),limit=counter(2);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==126629||reward?.id!=='BG34_920'||reward.dbfId!==126629||reward.type!=='Minion'||reward.set!=='Battlegrounds')return null;
  if(remaining.conflict||limit.conflict)return null;
  if(owned){
   if(remaining.value!=null&&!stat(remaining.value)||limit.value!=null&&limit.value!==3)return null;
   return {...profile({economy:0},[],['combat-spell-copy-not-projected','initial-reward-already-owned']),
    acquisition:{cardId:'BG34_920',dbfId:126629,count:0,requestedCount:0,actualGainConfirmed:false}};
  }
  if(!stat(remaining.value)||limit.value!==3)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const count=capacityKnown&&freeSlots>0?1:0;
  return {...profile({economy:Number((count*0.55).toFixed(8))},[],['combat-spell-copy-not-projected',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   acquisition:{cardId:'BG34_920',dbfId:126629,count,requestedCount:1,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_924'||id==='BG30_MagicItem_924t'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-spend-pirate-aura-active','future-gold-spends-not-projected']),
    pirateSpendBuff:{attack:atk.value??null,health:hp.value??null,pirates:0,actualGainConfirmed:false}};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const pirates=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant&&(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='PIRATE'||r==='ALL')).length;
  const hasGold=stat(context.gold)&&context.gold>0;
  const targets=Math.min(2,pirates);
  const economy=targets>0&&hasGold?Number((targets*(atk.value+hp.value)*0.04).toFixed(8)):0;
  return {...profile({economy},[],['future-gold-spends-not-projected',
   ...(targets===0?['current-board-pirate-unobserved']:[]),...(!hasGold?['current-gold-unobserved']:[])]),
   pirateSpendBuff:{attack:atk.value,health:hp.value,pirates,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_992'||id==='BG30_MagicItem_992t'){
  const scale=id==='BG30_MagicItem_992t'?2:1;
  if(owned){
   return {...profile({economy:0},[],['equipped-sell-shop-aura-active','future-sells-not-projected']),
    sellShopScaling:{attack:scale,health:scale,actualGainConfirmed:false}};
  }
  const economy=board.length>0?Number((scale*0.16).toFixed(8)):0;
  return {...profile({economy},[],['future-sells-and-shop-purchases-not-projected',
   ...(board.length===0?['current-board-sell-source-unobserved']:[])]),
   sellShopScaling:{attack:scale,health:scale,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_743'){
  if(owned){
   return {...profile({economy:0},[],['equipped-magnetic-discount-active','future-refreshes-not-projected']),
    magneticDiscount:{savedGold:0,fixedCost:2,actualGainConfirmed:false}};
  }
  let saved=0;
  for(const e of context.shop||[]){
   const c=cardFor(e?.cardId,context);
   if(c?.type!=='Minion'||!(c.mechanics||[]).includes('MAGNETIC')||!(c.races||[]).some(r=>r==='MECH'||r==='MECHANICAL'||r==='ALL'))continue;
   const price=stat(e?.tags?.COST)?e.tags.COST:stat(e?.cost)?e.cost:3;
   if(price>2)saved+=price-2;
  }
  return {...profile({economy:_reqValueLedger().goldUtility(saved)},[],['future-refreshes-not-projected',
   ...(saved===0?['current-shop-discounted-magnetic-mech-unobserved']:[])]),
   magneticDiscount:{savedGold:saved,fixedCost:2,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_887'){
  if(owned){
   return {...profile({tempo:0},[],['initial-armor-already-owned','demon-self-damage-not-projected']),
    armorGrant:{amount:0,actualGainConfirmed:false}};
  }
  const tempo=finite(context.health)&&context.health<=15?0.45:0.25;
  return {...profile({tempo},[],['demon-self-damage-not-projected']),
   armorGrant:{amount:5,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_801'){
  if(owned){
   return {...profile({economy:0},[],['equipped-extra-hero-power-active','hero-power-second-cast-outcome-not-projected'])};
  }
  return {...profile({economy:_reqValueLedger().goldUtility(1)},[],['hero-power-second-cast-outcome-not-projected']),
   extraHeroPower:{extraUsesPerTurn:1,goldRefundPerUse:1,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_416'){
  if(owned){
   return {...profile({tempo:0},[],['equipped-deity-reborn-active'])};
  }
  const ready=_reqDeityState().deityReady(context.deity);
  return {...profile({tempo:ready?0.45:0},[],[...(ready?['deity-awakening-timing-unobserved']:['deity-state-unobserved'])]),
   deityReborn:{ready,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_602'){
  const mult=counter(1);
  if(mult.conflict)return null;
  if(owned){
   if(mult.value!=null&&!stat(mult.value))return null;
   return {...profile({tempo:0},[],['equipped-deity-golden-active'])};
  }
  if(!stat(mult.value))return null;
  const ready=_reqDeityState().deityReady(context.deity);
  const tempo=ready?Math.max(0.55,Number(((context.deity.attack+context.deity.health)*0.04).toFixed(8))):0;
  return {...profile({tempo},[],[...(ready?['deity-awakening-timing-unobserved']:['deity-state-unobserved'])]),
   deityGolden:{ready,multiplier:mult.value,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_917'){
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  if(owned){
   return {...profile({economy:0},[],['equipped-combat-naga-deathrattle-active','reward-identity']),
    nagaSpellcraftDeathrattle:{count:0,actualGainConfirmed:false}};
  }
  const nagas=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant&&(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='NAGA'||r==='ALL')).length;
  const count=capacityKnown?Math.min(nagas,freeSlots):0;
  return {...profile({economy:Number((count*0.25).toFixed(8))},[],['reward-identity',
   ...(nagas===0?['current-board-naga-unobserved']:[]),...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   nagaSpellcraftDeathrattle:{count,nagas,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_714'){
  const limit=counter(1);
  if(limit.conflict)return null;
  if(owned){
   if(limit.value!=null&&!stat(limit.value))return null;
   return {...profile({tempo:0},[],['equipped-combat-pirate-sky-active']),
    pirateSkyDeathrattle:{limit:limit.value??null,pickedCount:0,actualGainConfirmed:false}};
  }
  if(!stat(limit.value))return null;
  const pirates=board
   .filter(e=>!e?.tags?.DORMANT&&!e?.dormant&&(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='PIRATE'||r==='ALL'))
   .map(e=>({atk:stat(e?.tags?.ATK??e?.attack)?(e?.tags?.ATK??e?.attack):0}))
   .sort((a,b)=>a.atk-b.atk);
  const picked=pirates.slice(0,Math.min(limit.value,pirates.length));
  const sumAtk=picked.reduce((s,p)=>s+p.atk,0);
  const tempo=Number((sumAtk*0.03+picked.length*0.12).toFixed(8));
  return {...profile({tempo},[],['combat-start-pirate-deathrattle-targets-lower-bound',
   ...(picked.length===0?['current-board-pirate-unobserved']:[])]),
   pirateSkyDeathrattle:{limit:limit.value,pickedCount:picked.length,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_732'){
  if(owned){
   return {...profile({tempo:0},[],['equipped-combat-resummon-active']),
    resummonLeftThree:{activeCount:0,synergy:0,actualGainConfirmed:false}};
  }
  const active=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant);
  if(active.length<4){
   return {...profile({tempo:0},[],['combat-resummon-anchor-missing']),
    resummonLeftThree:{activeCount:active.length,synergy:0,actualGainConfirmed:false}};
  }
  const left3=active.slice(0,3);
  const synergy=left3.filter(e=>{
   const m=cardFor(e?.cardId,context)?.mechanics||[];
   return m.includes('DEATHRATTLE')||m.includes('REBORN')||e?.tags?.REBORN===1;
  }).length;
  const tempo=Number((left3.length*0.15+synergy*0.25).toFixed(8));
  return {...profile({tempo},[],['combat-resummon-order-unobserved']),
   resummonLeftThree:{activeCount:active.length,synergy,actualGainConfirmed:false}};
 }
 const activeBoard=board.filter(e=>!e?.tags?.DORMANT&&!e?.dormant);
 const avengePool=activeBoard.length+activeBoard.filter(e=>{
  const m=cardFor(e?.cardId,context)?.mechanics||[];
  return m.includes('DEATHRATTLE')||m.includes('REBORN')||e?.tags?.REBORN===1;
 }).length;
 if(id==='BG30_MagicItem_410'||id==='BG30_MagicItem_410t2'){
  const th=counter(1);
  if(th.conflict)return null;
  if(owned){
   if(th.value!=null&&(!stat(th.value)||th.value<=0))return null;
   return {...profile({economy:0},[],['equipped-avenge-blood-gem-active'])};
  }
  if(!stat(th.value)||th.value<=0)return null;
  const scale=id==='BG30_MagicItem_410t2'?0.24:0.14;
  const ready=avengePool>=th.value;
  return {...profile({economy:ready?scale:0},[],['future-avenge-triggers-not-projected',
   ...(!ready?['current-board-avenge-capacity-insufficient']:[])]),
   avengeBloodGem:{threshold:th.value,avengePool,ready,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_437'){
  if(owned)return {...profile({tempo:0},[],['equipped-avenge-reborn-active'])};
  const targets=activeBoard.filter(e=>!(e?.tags?.REBORN===1||e?.reborn||(cardFor(e?.cardId,context)?.mechanics||[]).includes('REBORN'))
   &&(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='UNDEAD'||r==='ALL')).length;
  const tempo=avengePool>=5&&targets>0?Number((Math.min(2,targets)*0.22).toFixed(8)):0;
  return {...profile({tempo},[],['combat-avenge-timing-unobserved',
   ...(avengePool<5?['current-board-avenge-capacity-insufficient']:[]),
   ...(targets===0?['current-board-undead-reborn-target-unobserved']:[])]),
   avengeReborn:{avengePool,targets,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_545'){
  const th=counter(1);
  if(th.conflict)return null;
  if(owned){
   if(th.value!=null&&(!stat(th.value)||th.value<=0))return null;
   return {...profile({economy:0},[],['equipped-avenge-magnetic-active','reward-identity'])};
  }
  if(!stat(th.value)||th.value<=0)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const ready=avengePool>=th.value&&capacityKnown&&freeSlots>0;
  return {...profile({economy:ready?0.4:0},[],['reward-identity','combat-avenge-timing-unobserved',
   ...(avengePool<th.value?['current-board-avenge-capacity-insufficient']:[]),
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   avengeMagnetic:{threshold:th.value,avengePool,ready,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_864'){
  const th=counter(1),atk=counter(2),hp=counter(3);
  if(th.conflict||atk.conflict||hp.conflict)return null;
  if(owned){
   if(th.value!=null&&(!stat(th.value)||th.value<=0)||atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-avenge-permanent-stats-active'])};
  }
  if(!stat(th.value)||th.value<=0||!stat(atk.value)||!stat(hp.value))return null;
  const ready=avengePool>=th.value&&activeBoard.length>0;
  const economy=ready?Number((Math.min(4,activeBoard.length)*(atk.value+hp.value)*0.025).toFixed(8)):0;
  return {...profile({economy},[],['combat-avenge-timing-unobserved',
   ...(!ready?['current-board-avenge-capacity-insufficient']:[])]),
   avengeTeamBuff:{threshold:th.value,attack:atk.value,health:hp.value,avengePool,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_270'||id==='BG32_MagicItem_270t'){
  const th=id==='BG32_MagicItem_270t'?counter(1):{value:3,conflict:false};
  const atk=id==='BG32_MagicItem_270t'?counter(2):{value:1,conflict:false};
  const hp=id==='BG32_MagicItem_270t'?counter(3):{value:0,conflict:false};
  if(th.conflict||atk.conflict||hp.conflict)return null;
  if(owned){
   if(th.value!=null&&(!stat(th.value)||th.value<=0)||atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-avenge-spell-aura-active'])};
  }
  if(!stat(th.value)||th.value<=0||!stat(atk.value)||!stat(hp.value))return null;
  const ready=avengePool>=th.value;
  const economy=ready?Number(((atk.value+hp.value)*0.14).toFixed(8)):0;
  return {...profile({economy},[],['combat-avenge-timing-unobserved',
   ...(!ready?['current-board-avenge-capacity-insufficient']:[])]),
   avengeSpellAura:{threshold:th.value,attack:atk.value,health:hp.value,avengePool,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_415'){
  if(owned){
   return {...profile({economy:0},['discover'],['initial-reward-already-owned','combat-avenge-timing-unobserved']),
    acquisition:{count:0,mechanic:'BATTLECRY',selection:'discover',actualGainConfirmed:false}};
  }
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const discCount=capacityKnown&&freeSlots>0?1:0;
  const bc=activeBoard.filter(e=>(cardFor(e?.cardId,context)?.mechanics||[]).includes('BATTLECRY')).length;
  const avengeBonus=avengePool>=2&&bc>0?Number((Math.min(2,bc)*0.15).toFixed(8)):0;
  const economy=Number((discCount*0.55+avengeBonus).toFixed(8));
  return {...profile({economy},['discover'],['reward-identity','combat-avenge-timing-unobserved',
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   acquisition:{count:discCount,mechanic:'BATTLECRY',selection:'discover',avengePool,battlecries:bc,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_860'||id==='BG32_MagicItem_860t'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({tempo:0},[],['equipped-avenge-beetle-active'])};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const th=id==='BG32_MagicItem_860t'?8:5,summons=id==='BG32_MagicItem_860t'?2:1;
  const ready=avengePool>=th;
  const tempo=ready?Number((summons*(0.2+(atk.value+hp.value)*0.02)).toFixed(8)):0;
  return {...profile({tempo},[],['combat-avenge-timing-unobserved',
   ...(!ready?['current-board-avenge-capacity-insufficient']:[])]),
   avengeBeetle:{threshold:th,summons,attack:atk.value,health:hp.value,avengePool,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_864'||id==='BG32_MagicItem_864t'){
  if(owned)return {...profile({tempo:0},[],['equipped-avenge-combat-buff-active'])};
  const perUnit=id==='BG32_MagicItem_864t'?0.16:0.05;
  const ready=avengePool>=2&&activeBoard.length>0;
  const tempo=ready?Number((Math.min(5,activeBoard.length)*perUnit).toFixed(8)):0;
  return {...profile({tempo},[],['combat-avenge-timing-unobserved',
   ...(!ready?['current-board-avenge-capacity-insufficient']:[])]),
   avengeCombatBuff:{threshold:2,avengePool,recipients:activeBoard.length,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_849'){
  const th=counter(1);
  if(th.conflict)return null;
  if(owned){
   if(th.value!=null&&(!stat(th.value)||th.value<=0))return null;
   return {...profile({tempo:0},[],['equipped-avenge-dragon-attack-active'])};
  }
  if(!stat(th.value)||th.value<=0)return null;
  const rightUnit=activeBoard[activeBoard.length-1];
  const rightAtk=rightUnit?(rightUnit.tags?.ATK??rightUnit.attack):null;
  const otherDragons=activeBoard.slice(0,-1).filter(e=>(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='DRAGON'||r==='ALL')).length;
  const ready=avengePool>=th.value&&activeBoard.length>=2&&otherDragons>0&&stat(rightAtk)&&rightAtk>0;
  const tempo=ready?Number((Math.min(20,rightAtk)*0.04).toFixed(8)):0;
  return {...profile({tempo},[],['combat-avenge-timing-unobserved',
   ...(!ready?['current-board-avenge-dragon-target-insufficient']:[])]),
   avengeDragonAttack:{threshold:th.value,avengePool,rightAtk:stat(rightAtk)?rightAtk:null,otherDragons,actualGainConfirmed:false}};
 }
 if(['BG30_MagicItem_713','BG30_MagicItem_931','BG35_MagicItem_302','BG35_MagicItem_700'].includes(id)){
  const rem=counter(1),th=counter(2);
  if(rem.conflict||th.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value)||th.value!=null&&(!stat(th.value)||th.value<=0))return null;
   return {...profile({economy:0},[],['future-trigger-scaling-not-projected','initial-reward-already-owned'])};
  }
  if(!stat(rem.value)||!stat(th.value)||th.value<=0)return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const pool=id==='BG35_MagicItem_700'
   ?activeBoard.filter(e=>(cardFor(e?.cardId,context)?.races||[]).some(r=>r==='BEAST'||r==='ALL')).length
   :avengePool;
  const ready=pool>0&&capacityKnown&&freeSlots>0;
  const progress=ready?Math.min(1,pool/Math.max(1,rem.value)):0;
  const economy=Number((0.45*progress).toFixed(8));
  return {...profile({economy},[],['reward-identity','future-trigger-scaling-not-projected',
   ...(pool===0?['current-board-counter-source-unobserved']:[]),
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   counterReward:{remaining:rem.value,threshold:th.value,pool,actualGainConfirmed:false}};
 }
 const hasRace=(e,...rs)=>(cardFor(e?.cardId,context)?.races||[]).some(r=>rs.includes(r)||r==='ALL');
 const hasMech=(e,m)=>(cardFor(e?.cardId,context)?.mechanics||[]).includes(m)||e?.tags?.[m]===1;
 const isShielded=e=>Boolean(e?.tags?.DIVINE_SHIELD??e?.divineShield??e?.keywords?.divineShield??hasMech(e,'DIVINE_SHIELD'));
 const gemA=stat(context.bloodGemStats?.attack)?context.bloodGemStats.attack:1;
 const gemH=stat(context.bloodGemStats?.health)?context.bloodGemStats.health:1;
 if(id==='BG30_MagicItem_427'||id==='BG30_MagicItem_427t'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-damage-scaling-active'])};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const economy=activeBoard.length>=2?Number((Math.min(4,activeBoard.length-1)*(atk.value+hp.value)*0.03).toFixed(8)):0;
  return {...profile({economy},[],['combat-damage-triggers-unobserved',
   ...(activeBoard.length<2?['current-board-damage-pair-missing']:[])]),
   damageBuff:{attack:atk.value,health:hp.value,recipients:Math.max(0,activeBoard.length-1),actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_438t'){
  if(owned)return {...profile({tempo:0},[],['equipped-overflow-attack-active'])};
  const summoners=activeBoard.filter(e=>hasMech(e,'DEATHRATTLE')||hasMech(e,'REBORN')).length;
  const tempo=activeBoard.length>=5&&summoners>0?Number((Math.min(3,summoners)*0.25).toFixed(8)):0;
  return {...profile({tempo},[],['combat-summon-overflow-unobserved',
   ...(tempo===0?['current-board-overflow-condition-unmet']:[])]),
   overflowAttack:{boardSize:activeBoard.length,summoners,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_440'){
  if(owned)return {...profile({tempo:0},[],['equipped-mech-resummon-active'])};
  const mechs=activeBoard.filter(e=>hasRace(e,'MECH','MECHANICAL'));
  if(!mechs.length)return {...profile({tempo:0},[],['current-board-mech-unobserved'])};
  const minSum=Math.min(...mechs.map(e=>{
   const a=e?.tags?.ATK??e?.attack,h=e?.tags?.HEALTH??e?.health;
   return (stat(a)?a:0)+(stat(h)?h:0);
  }));
  const tempo=Number((0.25+Math.min(20,minSum)*0.025).toFixed(8));
  return {...profile({tempo},[],['combat-first-mech-death-order-unobserved']),
   mechResummon:{mechs:mechs.length,minSum,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_442'){
  if(owned)return {...profile({tempo:0},[],['equipped-quilboar-golem-active'])};
  const qbs=activeBoard.filter(e=>hasRace(e,'QUILBOAR')).length;
  const tempo=qbs>0?Number((Math.min(4,qbs)*0.22).toFixed(8)):0;
  return {...profile({tempo},[],['combat-quilboar-gem-totals-unobserved',
   ...(qbs===0?['current-board-quilboar-unobserved']:[])]),
   quilboarGolem:{quilboars:qbs,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_540'){
  if(owned)return {...profile({tempo:0},[],['equipped-beast-double-attack-active'])};
  const drBeasts=activeBoard.filter(e=>hasRace(e,'BEAST')&&(hasMech(e,'DEATHRATTLE')||hasMech(e,'REBORN'))).length;
  const tempo=drBeasts>0?Number((Math.min(3,drBeasts)*0.3).toFixed(8)):0;
  return {...profile({tempo},[],['combat-beast-summon-unobserved',
   ...(drBeasts===0?['current-board-beast-summoner-unobserved']:[])]),
   beastDoubleAttack:{summoners:drBeasts,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_546'){
  if(owned)return {...profile({tempo:0},[],['equipped-quilboar-attack-gems-active'])};
  const qbs=activeBoard.filter(e=>hasRace(e,'QUILBOAR')).length;
  const tempo=qbs>0?Number((Math.min(5,qbs)*(gemA+gemH)*0.04).toFixed(8)):0;
  return {...profile({tempo},[],['combat-quilboar-attack-order-unobserved',
   ...(qbs===0?['current-board-quilboar-unobserved']:[])]),
   quilboarAttackGems:{quilboars:qbs,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_822'||id==='BG30_MagicItem_822t2'){
  if(owned)return {...profile({tempo:0},[],['equipped-first-summon-copy-active'])};
  const summoners=activeBoard.filter(e=>hasMech(e,'DEATHRATTLE')||hasMech(e,'REBORN')).length;
  const copies=id==='BG30_MagicItem_822t2'?2:1;
  const tempo=summoners>0?Number((copies*0.35).toFixed(8)):0;
  return {...profile({tempo},[],['combat-first-summon-identity-unobserved',
   ...(summoners===0?['current-board-summoner-unobserved']:[])]),
   firstSummonCopy:{copies,summoners,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_886'){
  const rem=counter(1),lim=counter(2);
  if(rem.conflict||lim.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value)||lim.value!=null&&!stat(lim.value))return null;
   return {...profile({tempo:0},[],['equipped-summon-shield-active'])};
  }
  if(!stat(rem.value)||!stat(lim.value))return null;
  const summoners=activeBoard.filter(e=>hasMech(e,'DEATHRATTLE')||hasMech(e,'REBORN')).length;
  const triggers=Math.min(rem.value,summoners);
  return {...profile({tempo:Number((triggers*0.28).toFixed(8))},[],['combat-summon-shield-timing-unobserved',
   ...(triggers===0?['current-board-summoner-unobserved']:[])]),
   summonShield:{remaining:rem.value,limit:lim.value,triggers,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_910'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({tempo:0},[],['equipped-mech-reshield-active'])};
  }
  if(!stat(rem.value))return null;
  const shieldedMechs=activeBoard.filter(e=>hasRace(e,'MECH','MECHANICAL')&&isShielded(e)).length;
  const triggers=Math.min(rem.value,shieldedMechs);
  return {...profile({tempo:Number((triggers*0.32).toFixed(8))},[],['combat-mech-reshield-timing-unobserved',
   ...(triggers===0?['current-board-shielded-mech-unobserved']:[])]),
   mechReshield:{remaining:rem.value,triggers,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_923'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({economy:0},[],['equipped-pirate-attack-coin-active'])};
  }
  if(!stat(rem.value)||rem.value<=0)return null;
  const pirates=activeBoard.filter(e=>hasRace(e,'PIRATE')).length;
  const coins=Math.floor(pirates/rem.value);
  return {...profile({economy:_reqValueLedger().goldUtility(coins)},[],['combat-pirate-attack-count-unobserved',
   ...(coins===0?['current-board-pirate-count-insufficient']:[])]),
   pirateAttackCoin:{remaining:rem.value,pirates,coins,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_925'){
  if(owned)return {...profile({tempo:0},[],['equipped-attack-buff-active'])};
  const tempo=Number((Math.min(5,activeBoard.length)*0.14).toFixed(8));
  return {...profile({tempo},[],['combat-attack-count-unobserved',
   ...(activeBoard.length===0?['current-board-empty']:[])]),
   attackFour:{recipients:Math.min(5,activeBoard.length),actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_978'){
  if(owned)return {...profile({tempo:0},[],['equipped-combat-mech-summon-shield-active'])};
  const mechs=activeBoard.filter(e=>hasRace(e,'MECH','MECHANICAL'));
  const drMechs=mechs.filter(e=>hasMech(e,'DEATHRATTLE')||hasMech(e,'REBORN')).length;
  const tempo=mechs.length>0&&drMechs>0?Number((Math.min(3,drMechs)*0.25).toFixed(8)):0;
  return {...profile({tempo},[],['combat-mech-summon-timing-unobserved',
   ...(tempo===0?['current-board-mech-summoner-unobserved']:[])]),
   combatMechSummonShield:{mechs:mechs.length,summoners:drMechs,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_171'){
  const rem=counter(1),lim=counter(2);
  if(rem.conflict||lim.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value)||lim.value!=null&&!stat(lim.value))return null;
   return {...profile({economy:0},[],['equipped-shield-loss-spell-active','reward-identity'])};
  }
  if(!stat(rem.value)||!stat(lim.value))return null;
  const capacityKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
  const freeSlots=capacityKnown?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
  const shielded=activeBoard.filter(isShielded).length;
  const count=capacityKnown?Math.min(rem.value,shielded,freeSlots):0;
  return {...profile({economy:Number((count*0.35).toFixed(8))},[],['reward-identity','combat-shield-loss-timing-unobserved',
   ...(shielded===0?['current-board-shielded-unit-unobserved']:[]),
   ...(!capacityKnown?['current-hand-capacity-unobserved']:[])]),
   shieldLossSpell:{remaining:rem.value,limit:lim.value,count,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_200'){
  const atk=counter(1);
  if(atk.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value))return null;
   return {...profile({tempo:0},[],['equipped-beast-attack-scaling-active'])};
  }
  if(!stat(atk.value))return null;
  const beasts=activeBoard.filter(e=>hasRace(e,'BEAST')).length;
  const tempo=beasts>0?Number((Math.min(4,beasts)*atk.value*0.04).toFixed(8)):0;
  return {...profile({tempo},[],['combat-beast-attack-scaling-unobserved',
   ...(beasts===0?['current-board-beast-unobserved']:[])]),
   beastAttackScaling:{attack:atk.value,beasts,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_862'||id==='BG32_MagicItem_862t'){
  const atk=id==='BG32_MagicItem_862t'?counter(1):{value:2,conflict:false};
  const hp=id==='BG32_MagicItem_862t'?counter(2):{value:2,conflict:false};
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-deathrattle-rightmost-buff-active'])};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const drs=activeBoard.filter(e=>hasMech(e,'DEATHRATTLE')).length;
  const economy=drs>0&&activeBoard.length>0?Number((Math.min(3,drs)*(atk.value+hp.value)*0.03).toFixed(8)):0;
  return {...profile({economy},[],['future-deathrattle-triggers-not-projected',
   ...(drs===0?['current-board-deathrattle-unobserved']:[])]),
   deathrattleRightmost:{attack:atk.value,health:hp.value,deathrattles:drs,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_431t'){
  const atk=counter(3),hp=counter(5);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-deathrattle-gem-buff-active'])};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const drs=activeBoard.filter(e=>hasMech(e,'DEATHRATTLE')).length;
  const economy=drs>0?Number((Math.min(3,drs)*(atk.value+hp.value)*0.06).toFixed(8)):0;
  return {...profile({economy},[],['future-deathrattle-gem-buff-not-projected',
   ...(drs===0?['current-board-deathrattle-unobserved']:[])]),
   deathrattleGemBuff:{attack:atk.value,health:hp.value,deathrattles:drs,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_432'){
  const targets=counter(1);
  if(targets.conflict)return null;
  if(owned){
   if(targets.value!=null&&!stat(targets.value))return null;
   return {...profile({economy:0},[],['equipped-deathrattle-permanent-gems-active'])};
  }
  if(!stat(targets.value))return null;
  const drs=activeBoard.filter(e=>hasMech(e,'DEATHRATTLE')).length;
  const economy=drs>0&&activeBoard.length>0?Number((Math.min(3,drs)*Math.min(targets.value,activeBoard.length)*(gemA+gemH)*0.03).toFixed(8)):0;
  return {...profile({economy},[],['future-deathrattle-gems-not-projected',
   ...(drs===0?['current-board-deathrattle-unobserved']:[])]),
   deathrattleGems:{targets:targets.value,deathrattles:drs,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_435'){
  if(owned)return {...profile({economy:0},[],['equipped-shield-gem-splash-active'])};
  const {isGem}=_reqDataBloodGemFamily();
  const heldGems=hand.filter(e=>isGem(e?.cardId)).length;
  const shielded=activeBoard.filter(isShielded).length;
  const economy=heldGems>0&&shielded>0?Number((Math.min(3,heldGems)*shielded*(gemA+gemH)*0.035).toFixed(8)):0;
  return {...profile({economy},[],['future-blood-gem-casts-not-projected',
   ...(heldGems===0?['current-hand-blood-gem-unobserved']:[]),
   ...(shielded===0?['current-board-shielded-unit-unobserved']:[])]),
   shieldGemSplash:{heldGems,shielded,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_279'){
  if(owned)return {...profile({tempo:0},[],['equipped-blood-gem-shield-active'])};
  const {isGem}=_reqDataBloodGemFamily();
  const heldGems=hand.filter(e=>isGem(e?.cardId)).length;
  const unshielded=activeBoard.filter(e=>!isShielded(e)).length;
  const tempo=heldGems>0&&unshielded>0?Number((Math.min(heldGems,unshielded,3)*0.32).toFixed(8)):0;
  return {...profile({tempo},[],['future-blood-gem-casts-not-projected',
   ...(heldGems===0?['current-hand-blood-gem-unobserved']:[]),
   ...(unshielded===0?['current-board-unshielded-unit-unobserved']:[])]),
   gemShield:{heldGems,unshielded,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_284'){
  const gems=counter(1);
  if(gems.conflict)return null;
  if(owned){
   if(gems.value!=null&&!stat(gems.value))return null;
   return {...profile({economy:0},[],['equipped-end-turn-menagerie-gems-active'])};
  }
  if(!stat(gems.value))return null;
  const standardRaces=new Set();let allCount=0;
  for(const e of activeBoard){
   const races=cardFor(e?.cardId,context)?.races||[];
   if(races.includes('ALL'))allCount++;
   else for(const r of races)standardRaces.add(r);
  }
  const distinctTypes=Math.min(activeBoard.length,standardRaces.size+allCount);
  const economy=distinctTypes>0?Number((Math.min(5,distinctTypes)*gems.value*(gemA+gemH)*0.025).toFixed(8)):0;
  return {...profile({economy},[],['end-turn-menagerie-gems-not-projected',
   ...(distinctTypes===0?['current-board-typed-unit-unobserved']:[])]),
   menagerieGems:{gems:gems.value,distinctTypes,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_417'){
  if(owned)return {...profile({economy:0},[],['equipped-flank-dragon-keep-active'])};
  const flanks=activeBoard.length<=1?activeBoard:[activeBoard[0],activeBoard[activeBoard.length-1]];
  const flankDragons=flanks.filter(e=>hasRace(e,'DRAGON')).length;
  return {...profile({economy:Number((flankDragons*0.28).toFixed(8))},[],['combat-dragon-permanent-retain-not-projected',
   ...(flankDragons===0?['current-board-flank-dragon-unobserved']:[])]),
   flankDragonKeep:{flankDragons,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_907'){
  if(owned)return {...profile({tempo:0},[],['equipped-demon-resummon-active'])};
  const demons=activeBoard.filter(e=>hasRace(e,'DEMON'));
  if(!demons.length)return {...profile({tempo:0},[],['current-board-demon-unobserved'])};
  const maxStat=Math.max(...demons.map(e=>{
   const a=e?.tags?.ATK??e?.attack,h=e?.tags?.HEALTH??e?.health;
   return (stat(a)?a:0)+(stat(h)?h:0);
  }));
  const tempo=Number((0.4+Math.min(20,maxStat)*0.02).toFixed(8));
  return {...profile({tempo},[],['combat-first-demon-death-order-unobserved']),
   demonResummon:{demons:demons.length,maxStat,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_200'){
  if(owned)return {...profile({economy:0},[],['equipped-rally-free-refresh-active'])};
  const rallies=activeBoard.filter(e=>e?.tags?.BACON_RALLY===1||hasMech(e,'BACON_RALLY')||/进击：/.test(clean(cardFor(e?.cardId,context)?.text))).length;
  return {...profile({economy:_reqValueLedger().goldUtility(Math.min(3,rallies))},[],['combat-rally-attack-count-unobserved',
   ...(rallies===0?['current-board-rally-unobserved']:[])]),
   rallyFreeRefresh:{rallies,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_205'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({tempo:0},[],['equipped-reborn-buff-active'])};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const reborns=activeBoard.filter(e=>e?.tags?.REBORN===1||e?.reborn||hasMech(e,'REBORN')).length;
  const tempo=reborns>0&&activeBoard.length>0?Number((Math.min(3,reborns)*Math.min(5,activeBoard.length)*(atk.value+hp.value)*0.015).toFixed(8)):0;
  return {...profile({tempo},[],['combat-reborn-timing-unobserved',
   ...(reborns===0?['current-board-reborn-unobserved']:[])]),
   rebornBuff:{attack:atk.value,health:hp.value,reborns,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_230'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({tempo:0},[],['equipped-spend-double-attack-active'])};
  }
  if(!stat(rem.value)||rem.value<=0)return null;
  const ready=activeBoard.length>0&&stat(context.gold)&&context.gold>0;
  const tempo=ready?Number((Math.min(1,Math.max(0.2,context.gold/rem.value))*0.65).toFixed(8)):0;
  return {...profile({tempo},[],['future-gold-spends-not-projected',
   ...(activeBoard.length===0?['current-board-empty']:[]),
   ...(!(stat(context.gold)&&context.gold>0)?['current-gold-unobserved']:[])]),
   spendDoubleAttack:{remaining:rem.value,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_742'){
  const rel=cardFor('BG26_147',context);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==98576||rel?.id!=='BG26_147'||rel.dbfId!==98576||rel.type!=='Minion'||rel.set!=='Battlegrounds')return null;
  if(owned)return {...profile({economy:0},[],['equipped-end-turn-mech-magnetic-active'])};
  const mechs=activeBoard.filter(e=>hasRace(e,'MECH','MECHANICAL')).length;
  const flankMechs=Math.min(2,mechs);
  return {...profile({economy:Number((flankMechs*0.45).toFixed(8))},[],['end-turn-magnetic-triggers-not-projected',
   ...(mechs===0?['current-board-mech-unobserved']:[])]),
   endTurnMechAccordion:{mechs,flankMechs,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_812'){
  const rel=cardFor('BG36_624',context);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==133711||rel?.id!=='BG36_624'||rel.dbfId!==133711||rel.type!=='Battleground_spell'||rel.set!=='Battlegrounds')return null;
  if(owned)return {...profile({economy:0},[],['equipped-end-turn-repair-active'])};
  const mechs=activeBoard.filter(e=>hasRace(e,'MECH','MECHANICAL')).length;
  return {...profile({economy:mechs>0?0.35:0},[],['end-turn-repair-triggers-not-projected',
   ...(mechs===0?['current-board-mech-unobserved']:[])]),
   endTurnMechRepair:{mechs,actualGainConfirmed:false}};
 }
 const handKnownCap=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand);
 const handFreeSlots=handKnownCap?Math.max(0,slots-protectedSpawnCapacity(context).pendingCount):0;
 const heldTavernSpells=hand.filter(e=>cardFor(e?.cardId,context)?.type==='Battleground_spell').length;
 const shopMinions=(context.shop||[]).filter(e=>cardFor(e?.cardId,context)?.type==='Minion');
 if(id==='BG30_MagicItem_710'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({economy:0},[],['future-sells-not-projected','reward-identity'])};
  }
  if(!stat(rem.value)||rem.value<=0)return null;
  const ready=handKnownCap&&handFreeSlots>0&&activeBoard.length>0;
  const economy=ready?Number((0.45*Math.min(1,activeBoard.length/rem.value)).toFixed(8)):0;
  return {...profile({economy},[],['reward-identity','future-sells-not-projected',
   ...(activeBoard.length===0?['current-board-sell-source-unobserved']:[]),
   ...(!handKnownCap?['current-hand-capacity-unobserved']:[])]),
   sellMurlocCounter:{remaining:rem.value,boardCount:activeBoard.length,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_804'){
  if(owned)return {...profile({economy:0},[],['equipped-double-hero-power-active'])};
  const hasHp=(context.heroPowers||[]).some(hp=>{
   const t=hp?.tags||{};
   return t.CARDTYPE==='HERO_POWER'&&t.ZONE==='PLAY'&&!t.SILENCED&&!t.DORMANT&&require('../data/current-hero-power').disabled(hp)!==true;
  });
  return {...profile({economy:hasHp?0.45:0.2},[],['hero-power-double-trigger-outcome-not-projected']),
   doubleHeroPower:{activeHeroPowerObserved:hasHp,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_888'){
  if(owned)return {...profile({economy:0},[],['equipped-greater-copy-trinket-active'])};
  const beforeGreater=!finite(context.round)||context.round<9;
  return {...profile({economy:beforeGreater?0.35:0},[],['greater-trinket-copy-identity-unobserved',
   ...(!beforeGreater?['greater-trinket-window-passed']:[])]),
   greaterCopyTrinket:{beforeGreater,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_919'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({economy:0},[],['future-naga-plays-not-projected','reward-identity'])};
  }
  if(!stat(rem.value)||rem.value<=0)return null;
  const heldNagas=hand.filter(e=>hasRace(e,'NAGA')).length;
  const economy=handKnownCap&&handFreeSlots>0&&heldNagas>0?Number((0.45*Math.min(1,heldNagas/rem.value)).toFixed(8)):0;
  return {...profile({economy},[],['reward-identity','future-naga-plays-not-projected',
   ...(heldNagas===0?['current-hand-naga-unobserved']:[]),
   ...(!handKnownCap?['current-hand-capacity-unobserved']:[])]),
   nagaSpellcraftCounter:{remaining:rem.value,heldNagas,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_973'){
  if(owned)return {...profile({economy:0},[],['equipped-lure-refresh-active'])};
  const slot=counter(1);
  if(slot.conflict)return null;
  const data=require('@firestone-hs/reference-data');
  const validRace=data.ALL_BG_RACES.includes(slot.value)
   &&!(slot.value===data.Race.NAGA&&(owned??choice)?.tagSources?.TAG_SCRIPT_DATA_NUM_1?.initial!==false);
  if(!validRace){
   return {...profile({economy:0},[],['current-lure-race-unobserved']),
    lureRefresh:{race:null,matched:0,actualGainConfirmed:false}};
  }
  const race=data.Race[slot.value];
  const matched=activeBoard.filter(e=>hasRace(e,race)).length;
  return {...profile({economy:Number((0.2+Math.min(3,matched)*0.08).toFixed(8))},[],['future-refresh-contents-unobserved']),
   lureRefresh:{race,matched,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_170'){
  const rel=cardFor('BG36_624',context);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==133711||rel?.id!=='BG36_624'||rel.dbfId!==133711||rel.type!=='Battleground_spell'||rel.set!=='Battlegrounds')return null;
  if(owned)return {...profile({economy:0},[],['equipped-magnetic-repair-active'])};
  const heldMag=hand.filter(e=>cardFor(e?.cardId,context)?.type==='Minion'&&hasMech(e,'MAGNETIC')).length;
  const mechs=activeBoard.filter(e=>hasRace(e,'MECH','MECHANICAL')).length;
  const economy=heldMag>0&&mechs>0?Number((Math.min(3,heldMag)*0.25).toFixed(8)):0;
  return {...profile({economy},[],['future-magnetic-plays-not-projected',
   ...(heldMag===0?['current-hand-magnetic-unobserved']:[]),
   ...(mechs===0?['current-board-mech-unobserved']:[])]),
   magneticRepair:{heldMag,mechs,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_286'){
  if(owned)return {...profile({economy:0},[],['equipped-menagerie-tavern-spells-active'])};
  const standardRaces=new Set();let allCount=0;
  for(const e of activeBoard){
   const races=cardFor(e?.cardId,context)?.races||[];
   if(races.includes('ALL'))allCount++;
   else for(const r of races)standardRaces.add(r);
  }
  const distinctTypes=Math.min(activeBoard.length,standardRaces.size+allCount);
  return {...profile({economy:distinctTypes>0?Number((Math.min(5,distinctTypes)*0.22).toFixed(8)):0},[],['random-tavern-spell-outcomes-unobserved',
   ...(distinctTypes===0?['current-board-typed-unit-unobserved']:[])]),
   menagerieTavernSpells:{distinctTypes,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_400'){
  if(owned)return {...profile({tempo:0},[],['initial-transform-already-owned'])};
  const lowTier=activeBoard.filter(e=>{
   const tier=cardFor(e?.cardId,context)?.techLevel??e?.tags?.TECH_LEVEL;
   return stat(tier)&&tier<4;
  }).length;
  return {...profile({tempo:lowTier>0?Number((lowTier*0.22).toFixed(8)):0},[],['random-tier4-transform-identity-unobserved',
   ...(lowTier===0?['current-board-low-tier-unit-unobserved']:[])]),
   transformTier4:{lowTier,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_700'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-growing-tavern-spell-aura-active'])};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const economy=heldTavernSpells>0&&activeBoard.length>0?Number((heldTavernSpells*(atk.value+hp.value)*0.05).toFixed(8)):0;
  return {...profile({economy},[],['future-tavern-spell-casts-not-projected',
   ...(heldTavernSpells===0?['current-hand-tavern-spells-unobserved']:[]),
   ...(activeBoard.length===0?['current-board-spell-target-unobserved']:[])]),
   growingTavernSpellAura:{attack:atk.value,health:hp.value,heldTavernSpells,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_809'){
  if(owned)return {...profile({economy:0},[],['equipped-sell-shop-gems-active'])};
  const ready=activeBoard.length>0&&(context.shop||[]).length>0;
  return {...profile({economy:ready?0.25:0},[],['future-sells-and-shop-purchases-not-projected',
   ...(!ready?['current-board-or-shop-unobserved']:[])]),
   sellShopGems:{ready,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_844'){
  if(owned)return {...profile({economy:0},[],['initial-board-removal-already-owned'])};
  return {...profile({economy:_reqValueLedger().goldUtility(activeBoard.length*3)},[],['board-removal-tempo-loss-not-projected']),
   boardLiquidation:{boardCount:activeBoard.length,goldGain:activeBoard.length*3,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_891'){
  if(owned)return {...profile({economy:0},[],['equipped-murloc-shop-refresh-active'])};
  const shopMurlocs=shopMinions.filter(e=>hasRace(e,'MURLOC')).length;
  const boardMurlocs=activeBoard.filter(e=>hasRace(e,'MURLOC')).length;
  const economy=shopMurlocs>0?Number((shopMurlocs*0.28).toFixed(8)):boardMurlocs>0?0.15:0;
  return {...profile({economy},[],['future-refresh-contents-unobserved',
   ...(economy===0?['current-murloc-presence-unobserved']:[])]),
   murlocShopAura:{shopMurlocs,boardMurlocs,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_906'){
  const rel=cardFor('BG31_HERO_802pt7',context);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==119960||rel?.id!=='BG31_HERO_802pt7'||rel.dbfId!==119960||rel.type!=='Minion'||rel.set!=='Battlegrounds')return null;
  if(owned){
   return {...profile({economy:0},[],['initial-reward-already-owned']),
    acquisition:{cardId:'BG31_HERO_802pt7',dbfId:119960,count:0,requestedCount:0,actualGainConfirmed:false}};
  }
  const count=handKnownCap&&handFreeSlots>0?1:0;
  return {...profile({economy:Number((count*0.55).toFixed(8))},[],['future-avenge-protoss-not-projected',
   ...(!handKnownCap?['current-hand-capacity-unobserved']:[])]),
   acquisition:{cardId:'BG31_HERO_802pt7',dbfId:119960,count,requestedCount:1,actualGainConfirmed:false}};
 }
 if(id==='BG32_MagicItem_951'){
  const maxTier=counter(1);
  if(maxTier.conflict)return null;
  if(owned){
   if(maxTier.value!=null&&!stat(maxTier.value))return null;
   return {...profile({tempo:0},[],['equipped-periodic-golden-active'])};
  }
  if(!stat(maxTier.value)||maxTier.value<=0)return null;
  const eligible=activeBoard.filter(e=>{
   if(e?.tags?.PREMIUM===1||String(e?.cardId||'').endsWith('_G'))return false;
   const tier=cardFor(e?.cardId,context)?.techLevel??e?.tags?.TECH_LEVEL;
   return stat(tier)&&tier<=maxTier.value;
  }).length;
  return {...profile({tempo:eligible>0?0.55:0},[],['future-turn-golden-targets-not-projected',
   ...(eligible===0?['current-board-eligible-golden-target-unobserved']:[])]),
   periodicGolden:{maxTier:maxTier.value,eligible,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_152'){
  const rem=counter(1),th=counter(2);
  if(rem.conflict||th.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value)||th.value!=null&&(!stat(th.value)||th.value<=0))return null;
   return {...profile({economy:0},[],['equipped-health-shop-unlock-active'])};
  }
  if(!stat(rem.value)||rem.value<=0||!stat(th.value)||th.value<=0)return null;
  const ready=finite(context.health)&&context.health>10&&(context.shop||[]).length>0;
  return {...profile({economy:ready?Number((0.3/rem.value).toFixed(8)):0},[],['health-payment-shop-risk-not-projected',
   ...(!ready?['current-health-or-shop-insufficient']:[])]),
   refreshHealthBuy:{remaining:rem.value,threshold:th.value,ready,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_154'){
  if(owned)return {...profile({economy:0},[],['equipped-demon-play-consume-active'])};
  const heldDemons=hand.filter(e=>hasRace(e,'DEMON')).length;
  const demons=activeBoard.filter(e=>hasRace(e,'DEMON')).length;
  const ready=heldDemons>0&&demons>0&&shopMinions.length>0;
  return {...profile({economy:ready?Number((Math.min(3,heldDemons)*0.28).toFixed(8)):0},[],['future-demon-consume-targets-unobserved',
   ...(heldDemons===0?['current-hand-demon-unobserved']:[]),
   ...(demons===0?['current-board-demon-unobserved']:[]),
   ...(shopMinions.length===0?['current-shop-minion-unobserved']:[])]),
   demonConsume:{heldDemons,demons,shopMinions:shopMinions.length,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_155'){
  const atk=counter(1),hp=counter(2);
  if(atk.conflict||hp.conflict)return null;
  if(owned){
   if(atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-self-damage-spell-aura-active'])};
  }
  if(!stat(atk.value)||!stat(hp.value))return null;
  const economy=heldTavernSpells>0&&activeBoard.length>0?Number((heldTavernSpells*(atk.value+hp.value)*0.04).toFixed(8)):0;
  return {...profile({economy},[],['future-self-damage-and-spells-not-projected',
   ...(heldTavernSpells===0?['current-hand-tavern-spells-unobserved']:[]),
   ...(activeBoard.length===0?['current-board-spell-target-unobserved']:[])]),
   damageSpellAura:{attack:atk.value,health:hp.value,heldTavernSpells,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_850'||id==='BG35_MagicItem_850t'){
  const rel=cardFor('BG34_444',context);
  if(card.tags?.BACON_EVOLUTION_CARD_ID!==126909||rel?.id!=='BG34_444'||rel.dbfId!==126909||rel.type!=='Battleground_spell'||rel.set!=='Battlegrounds')return null;
  if(owned)return {...profile({economy:0},[],['equipped-east-wind-aura-active'])};
  const casts=id==='BG35_MagicItem_850t'?4:1;
  return {...profile({economy:Number((casts*0.14).toFixed(8))},[],['future-refresh-purchases-not-projected']),
   eastWind:{casts,actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_851'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({economy:0},[],['equipped-elemental-spell-counter-active','reward-identity'])};
  }
  if(!stat(rem.value))return null;
  const heldElems=hand.filter(e=>hasRace(e,'ELEMENTAL')).length;
  const count=handKnownCap?Math.min(rem.value,heldElems,handFreeSlots):0;
  return {...profile({economy:Number((count*0.45).toFixed(8))},[],['reward-identity','future-elemental-plays-not-projected',
   ...(heldElems===0?['current-hand-elemental-unobserved']:[]),
   ...(!handKnownCap?['current-hand-capacity-unobserved']:[])]),
   elementalSpellReward:{remaining:rem.value,heldElems,count,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_380'){
  const rem=counter(1),atk=counter(2),hp=counter(3);
  if(rem.conflict||atk.conflict||hp.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value)||atk.value!=null&&!stat(atk.value)||hp.value!=null&&!stat(hp.value))return null;
   return {...profile({economy:0},[],['equipped-elemental-growth-aura-active'])};
  }
  if(!stat(rem.value)||!stat(atk.value)||!stat(hp.value))return null;
  const elems=[...activeBoard,...hand].filter(e=>hasRace(e,'ELEMENTAL')).length;
  const economy=elems>0?Number((Math.min(4,elems)*(atk.value+hp.value)*0.05).toFixed(8)):0;
  return {...profile({economy},[],['future-elemental-plays-not-projected',
   ...(elems===0?['current-elemental-unobserved']:[])]),
   elementalBuffScale:{remaining:rem.value,attack:atk.value,health:hp.value,elementals:elems,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_412'||id==='BG36_MagicItem_412t2'){
  if(owned)return {...profile({economy:0},['discover'],['initial-trinket-transform-already-owned'])};
  return {...profile({economy:id==='BG36_MagicItem_412t2'?0.85:0.55},['discover'],['offered-sub-trinket-choices-unobserved']),
   trinketReplaceDiscover:{tier:id==='BG36_MagicItem_412t2'?'GREATER_TRINKET':'LESSER_TRINKET',maxCost:4,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_606'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({economy:0},[],['equipped-discard-copy-active'])};
  }
  if(!stat(rem.value))return null;
  const heldMinions=hand.filter(e=>cardFor(e?.cardId,context)?.type==='Minion').length;
  const ready=handKnownCap&&handFreeSlots>0&&rem.value>0&&heldMinions>0;
  return {...profile({economy:ready?0.35:0},[],['future-discard-identity-unobserved',
   ...(heldMinions===0?['current-hand-minion-unobserved']:[]),
   ...(!handKnownCap?['current-hand-capacity-unobserved']:[])]),
   discardDoubleCopy:{remaining:rem.value,heldMinions,ready,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_831'){
  if(owned)return {...profile({economy:0},[],['equipped-shop-spell-consume-active'])};
  const ready=heldTavernSpells>0&&activeBoard.length>0&&shopMinions.length>0;
  const economy=ready?Number((Math.min(3,heldTavernSpells)*0.32).toFixed(8)):0;
  return {...profile({economy},[],['future-shop-spell-consume-unobserved',
   ...(heldTavernSpells===0?['current-hand-tavern-spells-unobserved']:[]),
   ...(activeBoard.length===0?['current-board-empty']:[]),
   ...(shopMinions.length===0?['current-shop-minion-unobserved']:[])]),
   shopSpellConsume:{heldTavernSpells,shopMinions:shopMinions.length,actualGainConfirmed:false}};
 }
 if(id==='BG36_MagicItem_850'){
  const rem=counter(1);
  if(rem.conflict)return null;
  if(owned){
   if(rem.value!=null&&!stat(rem.value))return null;
   return {...profile({economy:0},[],['equipped-murloc-spell-counter-active','reward-identity'])};
  }
  if(!stat(rem.value)||rem.value<=0)return null;
  const heldMurlocs=hand.filter(e=>hasRace(e,'MURLOC')).length;
  const count=handKnownCap&&handFreeSlots>0&&heldMurlocs>0?Math.min(2,handFreeSlots)*Math.min(1,heldMurlocs/rem.value):0;
  return {...profile({economy:Number((count*0.45).toFixed(8))},[],['reward-identity','future-murloc-plays-not-projected',
   ...(heldMurlocs===0?['current-hand-murloc-unobserved']:[]),
   ...(!handKnownCap?['current-hand-capacity-unobserved']:[])]),
   murlocSpellCounter:{remaining:rem.value,heldMurlocs,actualGainConfirmed:false}};
 }
 if(['BG30_MagicItem_879','BG30_MagicItem_879t'].includes(id)){
  const strength=counter(2);if(strength.conflict||!stat(strength.value))return null;
  // Equipped shop offers already show these stats. A new choice grants an
  // opportunity to buy a better minion; it adds no current owned-board stats.
  return profile({economy:owned?0:strength.value*.04},[],['next-offer-and-purchase-unobserved']);
 }
 if(automaticHandGrants[id]){
  if(['BG30_MagicItem_430','BG35_MagicItem_840'].includes(id)&&card.tags?.TAG_SCRIPT_DATA_NUM_1!==1)return null;
  const value=one(id==='BG32_MagicItem_858'?['play']:[],automaticHandGrants[id].count);
  if(id==='BG32_MagicItem_858')value.unknown.push('random-tier4-identity');
  return value;
 }
 if(id===wisdomSupply.SOURCE){
  const fixedTavernSpell=wisdomSupply.supplyRule(cid=>cardFor(cid,context))?.fixedTavernSpell;
  if(!fixedTavernSpell)return null;
  const handKnown=stat(context.handMax)&&context.handMax>0&&Array.isArray(context.hand),
   count=!owned&&handKnown&&slots>protectedSpawnCapacity(context).pendingCount?1:0;
  return {...profile({economy:count*.55},[],['helpful-refresh-contents-unobserved',
   ...(!handKnown?['current-hand-capacity-unobserved']:[])]),
   fixedTavernSpell,acquisition:{...fixedTavernSpell,count,actualGainConfirmed:false}};
 }
 if(Object.hasOwn(openingDiscover.BOOKS,id)){
  const requestedCount=openingDiscover.bookCount(id,card);
  if(requestedCount==null)return null;
  const count=availableDiscoveries(requestedCount);
  return {...one(['discover'],count),acquisition:{count,requestedCount,selection:'discover',identity:'unknown',actualGainConfirmed:false}};
 }
 if(Object.hasOwn(openingDiscover.FACTORIES,id)){
  const tier=openingDiscover.factoryTier(id,card);
  if(tier==null)return null;
  const count=Math.max(0,availableDiscoveries(1));
  return {...one(['discover'],count),acquisition:{count,requestedCount:1,tier,selection:'discover',identity:'unknown',actualGainConfirmed:false}};
 }
 if(id===DEATHLY_PHYLACTERY)return {...one(['discover'],stat(context.handMax)&&Array.isArray(context.hand)?1:0),
  acquisition:{count:owned||!stat(context.handMax)||!Array.isArray(context.hand)?0:Math.min(1,slots),
   selection:'discover',identity:'unknown',mechanic:'DEATHRATTLE',actualGainConfirmed:false}};
 if(id==='BG30_MagicItem_993')return {...one([]),
  acquisition:{count:1,tier:7,selection:'random',identity:'unknown'}};
 if(id==='BG32_MagicItem_362t') {
  const amount=counter(1);if(amount.conflict||!stat(amount.value))return null;
  const count=availableDiscoveries(2);
  // Two nested discoveries are resources, not two already deployed 30/30s.
  // Re-enter the existing choice/deployment planner after each real reward.
  return {...profile({economy:count*0.55},['discover'],
   ['reward-identity','two-stage-discovery','deployment-and-replacement-not-projected',
    ...(owned?['initial-reward-already-owned']:[])]),
   acquisition:{count,requestedCount:2,tier:6,selection:'discover',attack:amount.value,health:amount.value,identity:'unknown',actualGainConfirmed:false}};
 }
 if(id==='BG35_MagicItem_750') {
  const remaining=counter(1),limit=counter(2);
  if(card.tags?.TAG_SCRIPT_DATA_NUM_1!==2||card.tags?.TAG_SCRIPT_DATA_NUM_2!==2||remaining.conflict||limit.conflict)return null;
  if(remaining.value==null||limit.value==null)return profile({economy:0},[],['live-learner-counter-unknown']);
  if(limit.value!==2||!stat(remaining.value)||remaining.value>2)return null;
  // A purchase is a concrete optional forecast, not a promise to spend in
  // later shops. Buying consumes one slot before the generated learner does.
  const purchases=context.trinketForecasts?.[id]?.purchases||[],seen=new Set();
  const acquisition=owned?0:choice.tags?.COST??choice.cost??context.costs?.[id];
  let gold=stat(acquisition)&&stat(context.gold)?context.gold-acquisition:null,count=0;
  for(const action of purchases) {
   if(count>=remaining.value||slots<2*(count+1))break;
   const eid=action.entityId,e=(context.shop||[]).find(e=>(e.id??e.entityId)===eid),c=cardFor(e?.cardId,context);
   const price=e?.tags?.COST??e?.cost;
   if(action.kind!=='buy'||seen.has(eid)||!e||e.cardId!==action.cardId||c?.type!=='Battleground_spell'
    ||c.set!=='Battlegrounds'||!stat(price)||gold==null||gold<price
    ||!(context.legal||[]).some(a=>a.kind==='buy'&&a.entityId===eid&&(!a.cardId||a.cardId===e.cardId))
    ||c.id==='BG28_571')continue; // health currency needs its own proven purchase route
   seen.add(eid);gold-=price;count++;
  }
  return profile({economy:count*0.55},[],['purchase-conditioned-learner-resource','learner-cast-not-projected',
   ...(purchases.length?[]:['bound-current-purchases-missing'])]);
 }
 const known=board.every(e=>stat(e.tags?.ATK??e.attack)&&stat(e.tags?.HEALTH??e.health));
 if(!known)return profile({tempo:0},[],['combat-board-stats-unknown']);
 const attack=e=>e.tags?.ATK??e.attack,health=e=>e.tags?.HEALTH??e.health;
 const withHealth=(e,gain)=>e.tags?{...e,tags:{...e.tags,HEALTH:health(e)+gain}}:{...e,health:health(e)+gain};
 if(id==='BG30_MagicItem_995') {
  if(owned)return {...profile({tempo:0},[],['equipped-combat-health-already-in-board-value']),currentCombat:{healthGain:0}};
  const repeats=_reqBoardValue().combatStartRepeat(context)?2:1,
   gains=board.map(e=>_reqTrinketSpecialists().combatTimepiece.healthForAttack(attack(e))*repeats),projected=board.map((e,i)=>withHealth(e,gains[i]));
  const scoring={...context,excludeCombatTimepiece:true};
  return {...profile({tempo:Math.max(0,evaluateBoardValue(projected,scoring).tempo-evaluateBoardValue(board,scoring).tempo)},[],['combat-only-health']),
   currentCombat:{healthGain:gains.reduce((a,b)=>a+b,0)}};
 }
 const remaining=counter(1),limit=counter(2);
 if(card.tags?.TAG_SCRIPT_DATA_NUM_1!==3||card.tags?.TAG_SCRIPT_DATA_NUM_2!==3||remaining.conflict||limit.conflict)return null;
 if(remaining.value==null||limit.value==null)return profile({tempo:0},[],['live-shield-counter-unknown']);
 if(limit.value!==3||!stat(remaining.value)||remaining.value>3)return null;
 const identities=board.map(e=>e.id??e.entityId);
 if(identities.some(id=>!Number.isSafeInteger(id)||id<=0)||new Set(identities).size!==board.length)return null;
 const shield=e=>e.tags?.DIVINE_SHIELD??e.divineShield??e.keywords?.divineShield??cardFor(e.cardId,context)?.mechanics?.includes('DIVINE_SHIELD');
 const dragons=board.filter(e=>!shield(e)&&(cardFor(e.cardId,context)?.races||[]).some(r=>r==='DRAGON'||r==='ALL'))
  .sort((a,b)=>attack(b)-attack(a));
 const selected=new Set(dragons.slice(0,remaining.value).map(e=>e.id??e.entityId));
 const projected=board.map(e=>selected.has(e.id??e.entityId)?{...e,tags:{...e.tags,DIVINE_SHIELD:1}}:e);
 return {...profile({tempo:Math.max(0,evaluateBoardValue(projected,context).tempo-evaluateBoardValue(board,context).tempo)},[],['combat-shield-delivery-not-guaranteed']),
  currentCombat:{maxShieldTriggers:selected.size}};
}

function hammerOfferValue(id,card,context,choice) {
 const hammer=require('./hammer-aura-growth');
 if(!hammer.IDS.has(id))return undefined;
 if(!hammer.definition(id,()=>card)||!require('./wandering-spell-link').liveRuleBound(choice,card))return null;
 const profile={
  requiredCapabilities:[],immediate:{tempo:0},source:'installed-card-rule:'+id,
  reason:'按当前报价的光环数值比较已在场随从的战力',
  unknown:['equipped-aura-delivery-unobserved','future-discards-not-projected'],
 };
 // Equipped Hammer stats are already part of the live roster's body values.
 if((context.trinkets||[]).some(e=>e.cardId===id))
  return {...profile,unknown:['equipped-hammer-already-in-board-value']};
 const quote=_reqOfferedPowerState().trinketCost(choice,context,card);
 if(!stat(quote?.value))return {...profile,unknown:[...profile.unknown,'current-hammer-offer-unbound']};
 const slots=_reqDataCurrentScriptSlots(),
  attack=slots.read(choice,1).value,health=card.spellSchool==='GREATER_TRINKET'?slots.read(choice,2).value:0,
  board=context.board||[],attackOf=e=>e.tags?.ATK??e.attack,healthOf=e=>e.tags?.HEALTH??e.health;
 if(!stat(attack)||!stat(health)||!board.every(e=>stat(attackOf(e))&&stat(healthOf(e))))
  return {...profile,unknown:[...profile.unknown,'current-hammer-stats-unobserved']};
 const projected=board.map(e=>e.tags?{...e,tags:{...e.tags,ATK:attackOf(e)+attack,HEALTH:healthOf(e)+health}}
  :{...e,attack:attackOf(e)+attack,health:healthOf(e)+health});
 const scoring={...context,projectEndTurn:false};
 return {...profile,immediate:{tempo:Math.max(0,evaluateBoardValue(projected,scoring).tempo-evaluateBoardValue(board,scoring).tempo)},
  currentAura:{attack,health,recipientCount:board.length,actualGainConfirmed:false}};
}

function evaluateTrinketRuleValue(id,context,choice={}) {
 const card=cardFor(id,context);
 if(!isTrinketDefinition(card))return null;
 const income=require('./scheduled-trinket-income').selectionValue(id,context,choice,cid=>cardFor(cid,context));
 if(income!==undefined)return income;
 const wallet=_reqEconomyInvestment().walletSelectionValue(id,context,choice,card);
 if(wallet!==undefined)return wallet;
 const endStats=endTurnStatRuleValue(id,card,context,choice);if(endStats!==undefined)return endStats;
 const randomEnd=randomEndTurnRuleValue(id,context,choice);if(randomEnd!==undefined)return randomEnd;
 const recruit=recruitRuleValue(id,card,context,choice);if(recruit!==undefined)return recruit;
 const feed=require('./demon-bait-growth').selectionValue(id,context,choice,cid=>cardFor(cid,context));
 if(feed!==undefined)return feed;
 const cast=require('./trinket-spell-cast').selectionValue(id,context,choice,cid=>cardFor(cid,context));
 if(cast!==undefined)return cast;
 const purchase=require('./purchase-trinket-resources').selectionValue(id,context,choice,cid=>cardFor(cid,context));
 if(purchase!==undefined)return purchase;
 const purchaseGrowth=require('./purchase-trinket-outcomes').selectionValue(id,context,choice,cid=>cardFor(cid,context));
 if(purchaseGrowth!==undefined)return purchaseGrowth;
 const hammer=hammerOfferValue(id,card,context,choice);
 if(hammer!==undefined)return hammer;
 const nextGolden=require('./next-purchase-golden').trinketSelectionValue(id,card,context,choice);
 if(nextGolden!==undefined)return nextGolden;
 const periodic=_reqPeriodicTurnStartResources().trinketSelectionValue(id,card,context,choice,{
  cardFor,protectedSpawnCapacity,futureTurnStartCapacityPotential,
 });
 if(periodic!==undefined)return periodic;
 const endTurnRes=require('./end-turn-trinket-resources').trinketSelectionValue(id,card,context,choice,{
  cardFor,protectedSpawnCapacity,futureTurnStartCapacityPotential,
 });
 if(endTurnRes!==undefined)return endTurnRes;
 const combatStart=require('./combat-start-effects').trinketSelectionValue(id,card,context,choice);
 if(combatStart!==undefined)return combatStart;
 const current=currentRuleValue(id,card,context,choice);if(current!==undefined)return current;
 const text=clean(card.text), tags={...card.tags,...choice.tags};
 const edition=card.spellSchool;
 const board=context.board||[],hand=context.hand||[];
 const slots=Math.max(0,10-hand.length);
 const horizon=finite(context.survivalTurns)?clamp(context.survivalTurns,0,6):context.health<=10?1:2;
 const forecast=context.trinketForecasts?.[id]||{};
 const count=race=>board.filter(e=>{
  const c=cardFor(e.cardId,context);
  const races=typeof context.racesFor==='function'?context.racesFor(e.cardId)
   :context.brain?.races?context.brain.races(e.cardId):c?.races||(c?.race?[c.race]:[]);
  return (races||[]).includes(race)||(races||[]).includes('ALL');
 }).length;
 const profile=(immediate,requiredCapabilities=[],unknown=[])=>({requiredCapabilities,immediate,
  source:'installed-card-rule:'+id,reason:'按卡牌快照、实际受益随从和有限兑现窗口估值',
  unknown:['heuristic-utility-not-execution-proof',...unknown]});
 const resource=(n,caps=[],unknown=[])=>profile({economy:Math.min(slots,Math.max(0,n))*0.55},caps,['reward-identity',...unknown]);
 if(id==='BG32_MagicItem_365'&&card.dbfId===120967
  &&text==='你的战斗开始时效果额外触发一次。'){
  const eid=choice.id??choice.entityId,owner=context.playerId;
  if(!Number.isSafeInteger(eid)||eid<=0||!Number.isSafeInteger(owner)||owner<=0)return null;
 const held=(context.trinkets||[]).some(e=>e.cardId===id);
 const before=evaluateBoardValue(board,context);
  const hypothetical={id:eid,cardId:id,tags:{CARDTYPE:'BATTLEGROUND_TRINKET',ZONE:'PLAY',CONTROLLER:owner,BACON_TRINKET:1},
   tagSnapshot:{kind:'full',complete:true,cardId:id,channel:'PowerTaskList',line:1,visibility:'public'},hypotheticalAcquisition:true};
 const after=held?before:evaluateBoardValue(board,{...context,trinkets:[...(context.trinkets||[]),hypothetical]});
  const tempo=Math.max(0,after.tempo-before.tempo);
  return {...profile({tempo},[],['trinket-acquisition-and-combat-trigger-not-confirmed',
   'other-start-of-combat-effects-and-trigger-order-unpriced']),
   combatRepeat:{scope:'conditional-current-copy-left-attack-and-timepiece-only',value:tempo,actualGainConfirmed:false}};
 }
 if(id==='BG30_MagicItem_951'&&edition==='GREATER_TRINKET'
  &&text==='在你出售{1}个随从后，随机获取一张元素牌。（还剩{0}个！）') {
  const threshold=tags.TAG_SCRIPT_DATA_NUM_2,remaining=tags.TAG_SCRIPT_DATA_NUM_1;
  if(!finite(threshold)||threshold<=0||!finite(remaining)||remaining<=0)return null;
  const sold=positive(forecast.soldMinions);
  const rewards=horizon>0&&sold>=remaining?1+Math.floor((sold-remaining)/threshold):0;
  return resource(rewards,[],finite(forecast.soldMinions)?[]:['forecast.soldMinions']);
 }
 if(id==='BG32_MagicItem_232'&&edition==='GREATER_TRINKET'
  &&text==='在你花掉{4}枚铸币后，使你的海盗获得+{2}/+{2}并提升此效果。（还剩{0}枚！）') {
  const threshold=tags.TAG_SCRIPT_DATA_NUM_5,remaining=tags.TAG_SCRIPT_DATA_NUM_1,amount=tags.TAG_SCRIPT_DATA_NUM_3;
  if(!finite(threshold)||threshold<=0||!finite(remaining)||remaining<=0||!finite(amount)||amount<0)return null;
  const spent=positive(forecast.spentGold);
  const firstTrigger=horizon>0&&spent>=remaining?1:0;
  return profile({growth:count('PIRATE')*firstTrigger*amount*0.2},[],
   ['effect-improvement-and-counter-reset','future-pirate-width',
    ...(finite(forecast.spentGold)?[]:['forecast.spentGold'])]);
 }
 if(id==='BG30_MagicItem_989t'&&edition==='GREATER_TRINKET'&&text==='你的亡灵拥有+{0}攻击力。') {
  const amount=tags.TAG_SCRIPT_DATA_NUM_1;
  return finite(amount)&&amount>=0?profile({tempo:count('UNDEAD')*amount*0.05},[],['combat-targets-and-summons']):null;
 }
 if(id==='BG30_MagicItem_952'&&edition==='GREATER_TRINKET') {
  const match=text.match(/^战斗开始时：使([23])个友方元素获得“亡语：召唤一个缤纷冰灵”。$/);
  if(match)return profile({tempo:Math.min(count('ELEMENTAL'),Number(match[1]))*0.45},['summon'],['deathrattle-combat-space']);
 }
 if(id==='BG36_MagicItem_370'&&edition==='GREATER_TRINKET') {
  const old=text==='发现一张你战队中随从的原始版复制，该复制具有黑暗之赐。在每个回合开始时，重复此效果。';
  const base=/^发现(?:一个|一张)友方随从的原始版复制，该复制具有黑暗之赐。每2个回合，在回合开始时，重复此效果。$/;
  const suffix='（还剩{0}回合！）';
  const remaining=tags.TAG_SCRIPT_DATA_NUM_1;
  const allowSuffix=context.yearDaggerCounterSuffix!==false
   &&context.brain?.experiment?.yearDaggerCounterSuffix!==false;
  const current=base.test(text)||(allowSuffix&&[1,2].includes(remaining)
   &&text.endsWith(suffix)&&base.test(text.slice(0,-suffix.length)));
  if(old||current)return resource(board.length?1+Math.floor(horizon/(current?2:1)):0,['discover','dark-gift'],['future-friendly-board']);
 }
 if(id==='BG36_MagicItem_430'&&edition==='GREATER_TRINKET') {
  const match=text.match(/^获取一张腐泥侵蚀。在你弃掉一张(法术)?牌后，获取一张腐泥侵蚀。$/);
  if(match){const key=match[1]?'discardedSpells':'discardedCards';
   return resource(1+(horizon>0?positive(forecast[key]):0),[],finite(forecast[key])?['spell-use-not-valued']:['forecast.'+key,'spell-use-not-valued']);}
 }
 if(id==='BG30_MagicItem_406'&&edition==='GREATER_TRINKET'
  &&text==='获取一张宰割。在每个回合开始时，再获取一张。')return resource(1+Math.floor(horizon),[],['sacrifice-spell-use-not-valued']);
 if(id==='BG36_MagicItem_414'&&edition===(_modDataCardCatalog.records[id].printed.rawTags.SPELL_SCHOOL===11?'LESSER_TRINKET':'GREATER_TRINKET')
  &&text==='在你的回合结束时，使你的随从获得+{0}/+{1}。（在每个回合开始时翻倍！）'
  &&[1,2].every(n=>tags['TAG_SCRIPT_DATA_NUM_'+n]===_modDataCardCatalog.records[id].printed.scriptSlots[n-1]))
  return profile({growth:board.length*(0.4+Math.max(0,horizon-1)*0.35)},[],['future-survival-and-board-width','doubling-bounded-not-projected']);
 return null;
}
function trinketRuleValue(id,context,choice={}){
 const value=evaluateTrinketRuleValue(id,context,choice);
 return value?{...value,knowledgeRef:require('../data/hero-trinket-knowledge').reference(id)}:value;
}
// Price one conditional next-turn arrival using the existing unnamed asset
// prior. These are neither current inventory nor assumed future actions.
const factoryIds=new Set(Object.keys(openingDiscover.FACTORIES));
const automaticHandGrants={
 BG30_MagicItem_430:{count:1,takeIndex:3,startIndex:2,pool:{keyword:'BATTLECRY'}},
 BG35_MagicItem_840:{count:1,takeIndex:0,startIndex:1,pool:{family:'chromadrake'}},
 BG36_MagicItem_303:{count:1,pool:{keyword:'CHOOSE_ONE'}},
 BG36_MagicItem_303t:{count:2,takeIndex:0,startIndex:1,pool:{keyword:'CHOOSE_ONE'}},
 BG36_MagicItem_390:{count:1,takeIndex:1,startIndex:0,pool:{cardIds:['BG31_816','BG31_818']}},
 BG32_MagicItem_831:{count:1,takeIndex:0,startIndex:2,pool:{cardIds:['BGS_115']}},
 BG32_MagicItem_858:{count:3,takeIndex:0,startIndex:null,pool:{tier:4}},
};
const periodicSupply=_reqPeriodicTurnStartResources(),periodicTrinkets=periodicSupply.TRINKET_RULES;
const observedPeriodicGrants=new Set(['BG35_MagicItem_305','BG35_MagicItem_817','BG32_MagicItem_172','BG36_MagicItem_611',
 'BG35_MagicItem_890','BG35_MagicItem_712','BG36_MagicItem_301','BG36_MagicItem_423','BG36_MagicItem_423t',
 'BG30_MagicItem_543','BG32_MagicItem_944','BG30_MagicItem_916','BG35_MagicItem_301','BG30_MagicItem_942',
 'BG30_MagicItem_987','BG35_MagicItem_309','BG32_MagicItem_950','BG35_MagicItem_434','BG32_MagicItem_931']);
const startCounts={BG32_MagicItem_361:1,BG32_MagicItem_361t:1,BG30_MagicItem_993:1,[CANDLE_TRINKET]:1,[MIRROR_PENDANT]:1,[wisdomSupply.SOURCE]:1,...COMPASS_COUNTS,...Object.fromEntries(Object.keys(SPELLCRAFT_TRINKETS).map(k=>[k,1])),
 ...Object.fromEntries(Object.entries(automaticHandGrants).filter(([id,rule])=>rule.startIndex!==null&&!Object.hasOwn(periodicTrinkets,id))
  .map(([id,rule])=>[id,rule.count]))};
function startHandRule(id,cardFor,{acquisition=false}={}){
 if(id===wisdomSupply.SOURCE)return wisdomSupply.supplyRule(cardFor);
 if(observedPeriodicGrants.has(id)){
  if(!periodicSupply.trinketDefinition(id,cardFor))return null;
  const rule=periodicTrinkets[id],bounty=rule.extra?.resourceType==='bounty',
   cardIds=Array.isArray(rule.extra?.cardIds)?rule.extra.cardIds:null,
   spellCardIds=Array.isArray(rule.extra?.spellCardIds)?rule.extra.spellCardIds:null,
   spellcraftSpell=rule.extra?.spellcraftSpell===true,
   magneticRaces=rule.extra?.mechanic&&Array.isArray(rule.extra?.races);
  if(bounty&&!require('./bounty-supply').familyBound(cardFor))return null;
  if(cardIds&&!cardIds.every(vid=>{const c=cardFor(vid);return c&&c.id===vid&&c.type==='Minion'&&!c.premium;}))return null;
  if(spellCardIds&&!spellCardIds.every(sid=>{const c=cardFor(sid);return c&&c.id===sid&&c.type==='Spell'&&!c.premium;}))return null;
  return {dbfId:rule.dbfId,count:rule.requestedCount,automaticGrant:{count:rule.requestedCount,
   ...(rule.initialCount!=null&&rule.initialCount!==rule.requestedCount?{initialCount:rule.initialCount,initialCountSlot:1}:{}),
   ...(rule.mode==='countdown'?{clock:rule}:{}),countSlot:rule.countSlot,initialMinionCardId:rule.initialMinionCardId,
   pool:bounty?{bounty}:cardIds?{cardIds}
    :spellCardIds?{spellCardIds}
    :spellcraftSpell?{spellcraftSpell:true}
    :magneticRaces?{mechanic:rule.extra.mechanic,races:rule.extra.races}
    :{fixedCardId:rule.rewardCardId,fixedCardType:rule.rewardType}}};
 }
 if(id===CORRUPTED_COIN_PORTRAIT)return acquisition?corruptedCoinPortraitRule(cardFor):null;
 if(INITIAL_MINION_GRANTS[id]){
  const rule=initialMinionGrant(id,cardFor);
  if(rule?.equipmentOnly)return {dbfId:rule.dbfId,count:1,automaticGrant:{count:1,startIndex:null,
   pool:{fixedCardId:rule.rewardCardId,fixedCardType:'Minion'}}};
  if(!acquisition&&id!==EGG_PORTRAIT)return null;
  return rule?{dbfId:rule.dbfId,count:rule.battlecryBonus?2:1,acquisitionOnly:acquisition,rewardCardId:rule.rewardCardId,
   ...(rule.battlecryBonus?{battlecryBonus:true}:{}),
   ...(rule.eggPortrait?{eggPortrait:rule.eggPortrait}:{})}:null;
 }
 const spellcraft=_reqDataCurrentSpellcraft().nativeHandRule(id,cardFor);
 if(spellcraft?.sourceType==='BATTLEGROUND_TRINKET')return spellcraft;
 const automaticGrant=automaticHandGrants[id];
 if(!automaticGrant&&!Object.hasOwn(startCounts,id))return null;
 const rule=CURRENT_RULES[id],card=cardFor(id);
 if(!isTrinketDefinition(card)||card.dbfId!==rule[0]||card.spellSchool!==rule[1]||clean(card.text)!==rule[2])return null;
 if(automaticGrant)return {dbfId:card.dbfId,count:automaticGrant.count,automaticGrant};
 const result={dbfId:card.dbfId,count:startCounts[id]};
 if(factoryIds.has(id))return openingDiscover.factoryTier(id,card)?{...result,factory:true}:null;
 if(COMPASS_COUNTS[id])return card.id===id?{...result,compass:true}:null;
 if(id===MIRROR_PENDANT)return card.id===id?{...result,originalBoardCopy:true,acquisitionOnly:acquisition}:null;
 return id===CANDLE_TRINKET?null:result;
}
function compassRace(entity,cardFor){
 if(!COMPASS_COUNTS[entity?.cardId]||!['PLAY','SETASIDE'].includes(entity.tags?.ZONE)
  ||!startHandRule(entity.cardId,cardFor)?.compass)return null;
 const slot=_reqDataCurrentScriptSlots().read(entity,1),data=require('@firestone-hs/reference-data');
 if(!data.ALL_BG_RACES.includes(slot.value))return null;
 // The definitions initialize this slot to Naga before applying the selected race.
 if(slot.value===data.Race.NAGA&&entity.tagSources?.TAG_SCRIPT_DATA_NUM_1?.initial!==false)return null;
 return data.Race[slot.value];
}
function eggPortraitClock(source,rule){
 const {read}=_reqDataCurrentScriptSlots(),remaining=read(source,1),cadence=read(source,2),
  expected=rule.eggPortrait.cadence;
 return {remaining:remaining.value!==null&&remaining.value<=expected?remaining.value:null,
  cadence:cadence.value===expected?cadence.value:null};
}

function turnStartHandRequests(context){
 const entries=[],unknown=[],current=_reqDataCurrentVisibleState(),globe=_reqTrinketSpecialists().azerothGlobe,
  integer=n=>Number.isSafeInteger(n)&&n>=0,
  supported=new Set([...Object.keys(startCounts),...openingDiscover.IDS,EGG_PORTRAIT,
   'BG35_MagicItem_840','BG32_MagicItem_361','BG32_MagicItem_361t','BG30_MagicItem_993']),
  sources=context.trinkets||[];
 for(const source of sources){
  if(!supported.has(source.cardId)||source.tags?.SILENCED||source.tags?.DORMANT)continue;
  if(sources.filter(e=>e.cardId===source.cardId).length!==1
   ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||source.tags.CONTROLLER!==context.playerId||source.tags.BACON_TRINKET!==1){unknown.push('turn-start-trinket-source-unbound:'+source.cardId);continue;}
  const globeRule=source.cardId===globe.ID,card=cardFor(source.cardId,context),bookCount=openingDiscover.bookCount(source.cardId,card);
  if(globeRule){
   const remaining=globe.countdown(source,context.playerId,card);
   if(remaining===null)unknown.push('azeroth-globe-current-countdown-unobserved');
   if(remaining!==1)continue;
  }
  const eggRule=source.cardId===EGG_PORTRAIT&&startHandRule(source.cardId,id=>cardFor(id,context)),
   profile=globeRule?{}:eggRule||(card&&currentRuleValue(source.cardId,card,context,{}));
  if(!profile){unknown.push('turn-start-trinket-definition-unbound:'+source.cardId);continue;}
  if(source.cardId===MIRROR_PENDANT&&!hasOriginalCopyTarget(context))continue;
  const race=COMPASS_COUNTS[source.cardId]?profile.acquisition.race:null;
  if(COMPASS_COUNTS[source.cardId]&&!race){unknown.push('current-compass-race-unobserved:'+source.cardId);continue;}
  if(profile.spellcraft&&!profile.spellcraft.eligibleNow)continue;
  let rewardCardId=profile.spellcraft?.cardId??profile.fixedTavernSpell?.cardId??null;
  if(eggRule){
   if(source.projectionOnly)continue;
   const clock=eggPortraitClock(source,eggRule);
   if(clock.cadence===null||clock.remaining===null){unknown.push('egg-portrait-turn-start-countdown-unobserved');continue;}
   if(clock.remaining!==1)continue;
   rewardCardId=eggRule.rewardCardId;
  }
  if(factoryIds.has(source.cardId)){
   const selected=_reqDataCurrentScriptSlots().read(source,1),reward=integer(selected.value)&&selected.value>0&&cardFor(selected.value,context);
   if(reward?.dbfId!==selected.value||!openingDiscover.factoryProduct(source.cardId,reward)){
    unknown.push('factory-selected-copy-unobserved');continue;
   }
   rewardCardId=reward.id;
  }
  entries.push({kind:'turn-start-trinket-option',sourceEntityId:source.id??source.entityId,
   sourceCardId:source.cardId,rewardCardId,arrivalMode:bookCount||globeRule?'discover':'automatic',
   ...(globeRule?{tier:6}:{}),
   ...(race?{race}:{}),
   ...(source.cardId===MIRROR_PENDANT?{form:'original-friendly-minion'}:{}),
   requestedCount:bookCount??startCounts[source.cardId]??1,actualGainConfirmed:false,scope:'conditional-next-turn-start',
   conditions:['survive-to-next-turn','retain-trinket','free-hand-space-at-arrival','observe-arrival-before-use']});
 }
 const periodic=_reqPeriodicTurnStartResources().turnStartRequests(context,cid=>cardFor(cid,context));
 entries.push(...periodic.entries);
 entries.push(...require('./season15/opening-spell-returns').requests(context));
 unknown.push(...periodic.unknown);
 return {entries,unknown};
}

function futureTurnStartCapacityPotential(context,{reservedArrivals=0}={}){
 const integer=n=>Number.isSafeInteger(n)&&n>=0,
  base={total:0,entries:[],unknown:[],pendingCount:0,currentGoldGain:0,
   scope:'conditional-next-turn-capacity-only',actualGainConfirmed:false};
 if(!Array.isArray(context.hand)||!integer(context.handMax)||context.handMax<1||!integer(reservedArrivals))
  return {...base,unknown:['current-hand-capacity-unobserved']};
 if(!require('./passive-power-choice').opportunityWindow(context).futureTurns)return base;
 const freeSlots=Math.max(0,context.handMax-context.hand.length-reservedArrivals),
  {entries,unknown}=turnStartHandRequests(context);
 // Different sources share the same slots and the existing asset ceiling.
 const requests=entries.reduce((n,e)=>n+e.requestedCount,0),count=Math.min(freeSlots,requests),discount=require('./passive-power-choice').delayDiscount(context.round,1),
  total=_reqMinionAcquisitionNative().unnamedAssetValue(count)*discount;
 for(const entry of entries)entry.value=requests?total*entry.requestedCount/requests:0;
 return {...base,total,entries,unknown,availableSlots:freeSlots,conditionalArrivalCount:count,
  blockedArrivals:Math.max(0,requests-freeSlots),discount,basis:'existing-unnamed-hand-asset-prior; one-turn-delay'};
}

function protectedSpawnCapacity(context,{reservedArrivals=0,handMax=context.handMax}={}){
 const queue=(context.protectedHandSpawns||[]).filter(e=>e.schema==='protected-hand-spawn/v1'&&e.gameId===context.gameId&&e.owner===context.playerId
  &&e.status==='observed-protected-wait'&&e.tags?.ZONE==='SETASIDE'&&e.tags.BACON_AWAITING_HAND_PROTECTED_SPAWN===1
  &&!(context.hand||[]).some(h=>(h.id??h.entityId)===e.entityId)),
  freeSlots=Number.isSafeInteger(handMax)&&Array.isArray(context.hand)?Math.max(0,handMax-context.hand.length-reservedArrivals):0,
  pendingCount=Math.min(queue.length,freeSlots);
 return {queue,freeSlots,pendingCount,contested:pendingCount>0&&pendingCount<queue.length};
}

function protectedSpawnPotential(context,options={}){
 const {queue,pendingCount,contested}=protectedSpawnCapacity(context,options),values=_reqBoardValue(),
  quotes=queue.map(e=>Math.min(.5,Math.max(0,values.observedBodyValue(e,context)??0))),
  entries=queue.map((e,i)=>{
   return {kind:'protected-hand-spawn-option',sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,entityId:e.entityId,cardId:e.cardId,
    attack:e.tags.ATK,health:e.tags.HEALTH,generatedLine:e.line,frameId:e.frameId,pendingCount:contested?null:pendingCount?1:0,
    value:pendingCount&&!contested?quotes[i]:0,
    actualGainConfirmed:false,currentGoldGain:0,scope:'observed queued entity; capacity release awaits HAND; not current combat or executable hand'};
  });
 if(contested){
  const value=quotes.sort((a,b)=>a-b).slice(0,pendingCount).reduce((sum,n)=>sum+n,0);
  entries.push({kind:'protected-hand-spawn-option',pendingCount,value,actualGainConfirmed:false,currentGoldGain:0,
   scope:'shared capacity; no arriving identity assigned; value uses the least valuable possible subset'});
 }
 const sum=entries.reduce((n,e)=>n+e.value,0),total=Math.min(.5,sum);
 if(sum>total)for(const entry of entries)entry.value*=total/sum;
 return {entries,pendingCount,total,contested,observedCount:queue.length,
  sourceEntityIds:[...new Set(queue.map(e=>e.sourceEntityId))],scope:'current observed protected-spawn capacity'};
}
function turnStartCapacityPotential(context,options={}){
 const queued=protectedSpawnPotential(context,options),
  {hand}=_reqDataCurrentSpellcraft().nextTurn({hand:context.hand}),
  opening={...context,hand},
  openingQueue=hand===context.hand?queued:protectedSpawnCapacity(opening,options),
  future=futureTurnStartCapacityPotential(
   {...opening,trinkets:(context.trinkets||[]).filter(e=>!queued.sourceEntityIds.includes(e.id??e.entityId))},
   {...options,reservedArrivals:(options.reservedArrivals??0)+openingQueue.pendingCount});
 return {...future,total:future.total+queued.total,entries:[...queued.entries,...future.entries],pendingCount:queued.pendingCount,
  protectedSpawnCount:queued.pendingCount,protectedSpawns:queued};
}

function projectOpeningArrivals(ctx,freeSlots,requests,get){
 const {eligibleCopies,copyEligibility,requiredCopies}=_reqCopyEligibility(),
  counts=new Map(),plain={count:0,threshold:0,boardCopies:0,handCopies:0};
 for(const {rewardCardId,requestedCount,rewardTags}of requests){
  if(rewardCardId&&copyEligibility({cardId:rewardCardId,tags:rewardTags},get).eligible)
   counts.set(rewardCardId,(counts.get(rewardCardId)??0)+requestedCount);
  else plain.count+=requestedCount;
 }
 const triple=require('./triple-reward');
 if(freeSlots&&counts.size&&triple.possibleMixedAcquisition(ctx,[...counts].map(([cardId,requested])=>({poolCardIds:[cardId],requested})),get))
  return projectMixedOpeningArrivals(ctx,freeSlots,[...counts,[null,plain.count]].filter(([,count])=>count>0),get);
 const groups=[];
 for(const [cardId,count]of counts){
  const threshold=requiredCopies(ctx,{cardId},get),boardCopies=eligibleCopies(ctx.board,cardId,get).length,
   handCopies=eligibleCopies(ctx.hand,cardId,get).length,copies=boardCopies+handCopies;
  if(copies<threshold&&copies+count>=threshold)groups.push({count,threshold,boardCopies,handCopies});
  else plain.count+=count;
 }
 if(plain.count)groups.push(plain);
 const total=groups.reduce((sum,g)=>sum+g.count,0);
 if(!freeSlots||groups.every(g=>!g.threshold)){
  const reserved=Math.min(freeSlots,total),available=freeSlots-reserved;
  return {reserved,mergedHandCopies:0,available,availableRange:[available,available]};
 }
 const after=admitted=>{
  let reserved=0,mergedHandCopies=0;
  for(const [i,n]of admitted.entries()){
   reserved+=n;
   const g=groups[i],merges=g.threshold?Math.floor((g.boardCopies+g.handCopies+n)/g.threshold):0;
   if(merges)mergedHandCopies+=merges*(g.threshold-1)-g.boardCopies;
  }
  return {reserved,mergedHandCopies,available:freeSlots-reserved+mergedHandCopies};
 };
 if(total<=freeSlots){
  const result=after(groups.map(g=>g.count));
  return {...result,availableRange:[result.available,result.available]};
 }
 // Different delivery orders with the same admitted counts leave the same
 // per-card copies and capacity. Stop a branch when the hand fills.
 const memo=new Map();
 function complete(admitted){
  const key=admitted.join(',');
  if(memo.has(key))return memo.get(key);
  const state=after(admitted);
  let least=state,most=state.available;
  if(state.available>0&&state.reserved<total){
   least=null;most=0;
   for(const [i,g]of groups.entries()){
    if(admitted[i]===g.count)continue;
    const next=admitted.slice();next[i]++;
    const outcome=complete(next);
    if(!least||outcome.available<least.available)least=outcome;
    most=Math.max(most,outcome.availableRange[1]);
   }
  }
  const result={...least,availableRange:[least.available,most]};
  memo.set(key,result);
  return result;
 }
 return complete(groups.map(()=>0));
}

function projectMixedOpeningArrivals(ctx,freeSlots,groups,get){
 // Only ordinary copies can participate in a later merge. Unnamed arrivals
 // and golden results occupy capacity without entering the copy inventory.
 const {copyEligibility,eligibleCopies,requiredCopies}=_reqCopyEligibility(),
  {mixedElementalAcquisition,mixedCandidateSubsets}=require('./triple-reward'),
  {chooseSubsets}=require('./planning-state'),memo=new Map();
 const groupEntities=groups.map(([cardId,count],i)=>Array.from({length:count},(_,j)=>({
  id:'opening:'+i+':'+j,cardId,tags:{CARDTYPE:'MINION',ZONE:'HAND',CONTROLLER:ctx.playerId}
 })));
 function complete(remaining,board,hand,available,reserved,mergedHandCopies){
  const key=JSON.stringify([remaining,board.map(e=>e.id),hand.map(e=>e.id).sort(),available]);
  if(memo.has(key))return memo.get(key);
  let least={reserved,mergedHandCopies,available},most=available;
  if(available>0&&remaining.some(n=>n>0)){
   least=null;most=0;
   for(const [i,left]of remaining.entries()){
    if(!left)continue;
    const next=remaining.slice();next[i]--;
    const incoming=groupEntities[i][next[i]];
    const options=[];
    if(incoming.cardId){
     const node={...ctx,board,hand},need=requiredCopies(node,incoming,get)-1,
      normal=eligibleCopies([...board,...hand],incoming.cardId,get),
      mixed=mixedElementalAcquisition(incoming,node,get);
     options.push(...chooseSubsets(normal,need));
     if(mixed)options.push(...mixedCandidateSubsets(node,mixed,get).map(({subset})=>subset));
    }
    const outcomes=options.length?options.map(consumed=>{
     const removed=new Set(consumed.map(e=>e.id)),keptHand=hand.filter(e=>!removed.has(e.id)),
      released=hand.length-keptHand.length;
     return complete(next,board.filter(e=>!removed.has(e.id)),keptHand,available-1+released,reserved+1,mergedHandCopies+released);
    }):[complete(next,board,incoming.cardId?[...hand,incoming]:hand,available-1,reserved+1,mergedHandCopies)];
    for(const outcome of outcomes){
     if(!least||outcome.available<least.available)least=outcome;
     most=Math.max(most,outcome.availableRange[1]);
    }
   }
  }
  const result={...least,availableRange:[least.available,most]};
  memo.set(key,result);
  return result;
 }
 const eligible=e=>copyEligibility(e,get).eligible;
 return complete(groups.map(([,count])=>count),(ctx.board||[]).filter(eligible),(ctx.hand||[]).filter(eligible),freeSlots,0,0);
}

function openingHandCapacity(projected,{reservedArrivals=0}={}){
 const spellcraft=_reqDataCurrentSpellcraft(),current=_reqDataCurrentVisibleState(),
  {freeSlots,queue}=protectedSpawnCapacity(projected,{reservedArrivals}),queuedSources=new Set(queue.map(e=>e.sourceEntityId)),
  {entries,unknown}=turnStartHandRequests({...projected,trinkets:(projected.trinkets||[])
   .filter(e=>!queuedSources.has(e.id??e.entityId)||factoryIds.has(e.cardId))});
 const requests=queue.map(e=>({sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,
   rewardCardId:e.cardId,rewardTags:{CARDTYPE:e.tags.CARDTYPE,PREMIUM:e.tags.PREMIUM},
   requestedCount:1,arrivalMode:'protected'}));
 const possibleFactoryRequests=entries.filter(e=>queuedSources.has(e.sourceEntityId)),get=id=>cardFor(id,projected),
  lockboxPortrait=require('./lockbox-portrait').forecastOpening(projected,get),
  possibleNewRequests=[...possibleFactoryRequests,...(lockboxPortrait?.possibleRequest?[lockboxPortrait.possibleRequest]:[])];
 requests.push(...entries.filter(e=>e.arrivalMode==='automatic'&&!queuedSources.has(e.sourceEntityId)));
 for(const e of projected.board||[]){
  const sourceEntityId=e.id??e.entityId;
  if(queuedSources.has(sourceEntityId)||e.tags?.CONTROLLER!==projected.playerId||e.tags.SILENCED||e.tags.DORMANT
   ||!current.visible(e,{types:['MINION'],zones:['PLAY']}))continue;
  const rule=spellcraft.nativeHandRule(e.cardId,get);
  if(rule)requests.push({sourceEntityId,sourceCardId:e.cardId,rewardCardId:rule.spellcraft.cardId,
   requestedCount:rule.count,arrivalMode:'automatic'});
 }
 const discoverRequests=entries.filter(e=>e.arrivalMode==='discover');
 const certain=[...requests,...discoverRequests];
 let outcome=projectOpeningArrivals(projected,freeSlots,certain,get);
 if(possibleNewRequests.length){
  // A protected card and the next round's new copy may overlap. A copy
  // can also free slots by merging, so compare both capacity outcomes.
  const {chooseSubsets}=require('./planning-state');
  let most=outcome.availableRange[1];
  for(let count=1;count<=possibleNewRequests.length;count++){
   for(const additional of chooseSubsets(possibleNewRequests,count)){
    const candidate=projectOpeningArrivals(projected,freeSlots,[...certain,...additional],get);
    if(candidate.available<outcome.available)outcome=candidate;
    most=Math.max(most,candidate.availableRange[1]);
   }
  }
  outcome={...outcome,availableRange:[outcome.available,most]};
  if(possibleFactoryRequests.length)unknown.push('factory-new-copy-with-protected-arrival-unobserved');
  if(lockboxPortrait?.possibleRequest)unknown.push('lockbox-portrait-opening-order-unobserved');
 }
 return {beforeArrivals:freeSlots,...outcome,requests,discoverRequests,...(possibleNewRequests.length?{possibleNewRequests}:{}),
  ...(lockboxPortrait?{lockboxPortrait}:{}),unknown,actualGainConfirmed:false};
}

function nextRecruitHandCapacity(context,endTurnState){
 const endingHand=endTurnState?.hand??context.hand,
  {hand}=_reqDataCurrentSpellcraft().nextTurn({hand:endingHand}),
  opening=openingHandCapacity({...context,hand,board:endTurnState?.board??context.board,trinkets:endTurnState?.trinkets??context.trinkets});
 return {...opening,expiringHandCards:endingHand.length-hand.length};
}

module.exports={trinketRuleValue,isTrinketDefinition,startHandRule,compassRace,eggPortraitClock,turnStartCapacityPotential,protectedSpawnPotential,protectedSpawnCapacity,nextRecruitHandCapacity,openingHandCapacity};
