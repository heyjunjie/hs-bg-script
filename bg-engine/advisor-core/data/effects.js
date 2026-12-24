'use strict';
const _modCardCatalog = require('./card-catalog.json');
const {SEASON_15_BUILD,seasonCardData}=require('./season-card-data');
const _reqBrainMinionAcquisitionNative = () => require('../brain/minion-acquisition-native');
const _reqCurrentSpellcraft = () => require('./current-spellcraft');

// 手中"已建模效果"法术的冻结定义绑定表（build 255130 / toSdkCard 逐字）。
// 这张表同时被两个消费者使用：
//   · registeredEffectProfile  —— 缺卡库或定义不匹配时**明确不可执行**，
//     不让 legacy 的 chooseTarget/估值路径拿着未校验的 profile 出手；
//   · brain/hand-known-spells  —— 构造候选时再次逐字比对。
// 只覆盖这四张新入口，不动任何历史 profile。
const SPELLCRAFT_TAVERN_REWARDS = Object.freeze(Object.fromEntries([
  ['BG28_405t',105678,'tavern-spell-discovery',1],
  ['BG28_405_Gt',105679,'tavern-spell-discovery',2],
  ['BG33_319t',122259,'random-hand-supply',1],
  ['BG33_319_Gt',122260,'random-hand-supply',2],
].map(([id,dbfId,kind,amount])=>[id,Object.freeze({
  dbfId,kind,amount,type:'Spell',set:'Battlegrounds',cost:0,
  text:_modCardCatalog.records[id].printed.templateText,
  ...(kind==='random-hand-supply'?{resourceKind:'minion-stat-tavern-spells'}:{})
})])));
const HAND_KNOWN_SPELL_BINDINGS = Object.freeze({
  ...SPELLCRAFT_TAVERN_REWARDS,
  BG28_500:Object.freeze({kind:'set-armor',armor:5,dbfId:103785,type:'Battleground_spell',set:'Battlegrounds',cost:3,text:'将你的护甲值变为5点。'}),
  BG28_604:Object.freeze({kind:'butchering',dbfId:110412,type:'Battleground_spell',set:'Battlegrounds',
    text:_modCardCatalog.records.BG28_604.printed.templateText}),
  BG35_MagicItem_733t:Object.freeze({kind:'jailer-sticker',dbfId:131134,type:'Spell',set:'Battlegrounds',cost:0,
    text:_modCardCatalog.records.BG35_MagicItem_733t.printed.templateText}),
  BG29_870t:Object.freeze({kind:'surging-scales',dbfId:108520,type:'Spell',set:'Battlegrounds',cost:0,replays:2,
    text:'触发一个友方随从的<b>战吼</b>两次。'}),
  BG29_870_Gt:Object.freeze({kind:'surging-scales',dbfId:108521,type:'Spell',set:'Battlegrounds',cost:0,replays:1,
    text:'触发一个友方随从的<b>战吼</b>。'}),
  BG28_883:Object.freeze({kind:'held-battlecry-replay',dbfId:105266,type:'Battleground_spell',set:'Battlegrounds',cost:3,
    text:'触发一个友方随从的<b>战吼</b>。'}),
  BG36_MagicItem_208t:Object.freeze({kind:'recruit-deathrattle-replay',dbfId:133396,type:'Spell',set:'Battlegrounds',cost:0,
    text:'触发一个友方随从的<b>亡语</b>。'}),
  EBG_Spell_037:Object.freeze({kind:'discover-hero-power',dbfId:100910,type:'Battleground_spell',set:'Battlegrounds',cost:3,text:'<b>发现</b>一个新的英雄技能。'}),
  BGS_Treasures_011:Object.freeze({kind:'discover-hero-power',dbfId:65249,type:'Spell',set:'Battlegrounds',cost:0,text:'<b>发现</b>一个新的英雄技能。'}),
  BG28_884:Object.freeze({kind:'combat-outcome-income',dbfId:105267,type:'Battleground_spell',set:'Battlegrounds',text:'如果你在你下一场战斗中获胜，获得3枚铸币。如果平局，获得1枚。',winGold:3,tieGold:1}),
  BG28_507:Object.freeze({kind:'stats-divine-shield',dbfId:103796,type:'Battleground_spell',set:'Battlegrounds',text:'使一个随从获得<b>圣盾</b>。'}),
  BG28_573:Object.freeze({kind:'combat-spell',dbfId:104560,type:'Battleground_spell',set:'Battlegrounds',text:'<b>战斗开始时：</b>随机将一个敌方随从的生命值变为1。'}),
  BG28_603:Object.freeze({kind:'combat-spell',dbfId:110401,type:'Battleground_spell',set:'Battlegrounds',text:'当你在战斗中有空位时，召唤两只{0}/{1}的甲虫并使其获得<b>嘲讽</b>。<i>（还剩{2}只！）</i>'}),
  BG31_889:Object.freeze({kind:'combat-spell',dbfId:119599,type:'Battleground_spell',set:'Battlegrounds',text:'<b>战斗开始时：</b>你最左边的随从会获得等同于距其最近的敌方随从的属性值。'}),
  BG34_889:Object.freeze({kind:'combat-spell',dbfId:127503,type:'Battleground_spell',set:'Battlegrounds',text:'<b>战斗开始时：</b>使你最左边的随从的攻击力翻倍。'}),
  BG31_891:Object.freeze({kind:'random-shop-steal',dbfId:115900,type:'Battleground_spell',set:'Battlegrounds',cost:2,text:'随机偷取酒馆中的一个海盗。'}),
  BG28_512:Object.freeze({"kind":"random-shop-steal","dbfId":104502,"type":"Battleground_spell","set":"Battlegrounds","text":"随机偷取酒馆中的一个随从。"}),
  BG28_849:Object.freeze({"kind":"spell-shop-refresh","dbfId":104494,"type":"Battleground_spell","set":"Battlegrounds","text":"<b>刷新</b>酒馆，\n使其中变为酒馆\n法术牌。"}),
  BG28_601:Object.freeze({kind:'random-hand-supply',resourceKind:'murloc-pair',amount:2,dbfId:110400,type:'Battleground_spell',set:'Battlegrounds',text:'随机获取一张鱼人牌和一张它的复制。'}),
  BG28_606:Object.freeze({kind:'random-hand-supply',resourceKind:'spellcraft-spells',amount:3,dbfId:110406,type:'Battleground_spell',set:'Battlegrounds',text:'随机获取3张<b>塑造法术</b>的\n法术牌。'}),
  BG34_888: Object.freeze({kind:'discover-minion',dbfId:126957,type:'Battleground_spell',set:'Battlegrounds',cost:2,text:'<b>发现</b>一张亡灵牌。如果你在本回合中使用发现的这张牌，则该随从会死亡。',race:'UNDEAD',sameTurnPlayDeath:true}),
  BG28_882: Object.freeze({kind:'discover-minion',dbfId:105265,type:'Battleground_spell',set:'Battlegrounds',text:"<b>发现</b>一张<b>亡语</b>随从牌。",filter:"deathrattle"}),
  BG28_GIL_836: Object.freeze({kind:'discover-minion',dbfId:105264,type:'Battleground_spell',set:'Battlegrounds',text:"<b>发现</b>一张<b>战吼</b>随从牌。",filter:"battlecry"}),
  BG33_101: Object.freeze({kind:'discover-minion',dbfId:122864,type:'Battleground_spell',set:'Battlegrounds',text:"<b>发现</b>一个等级1的随从。",fixedTier:1}),
  BG34_Treasure_919: Object.freeze({kind:'discover-minion',dbfId:127774,type:'Battleground_spell',set:'Battlegrounds',cost:2,text:'<b>发现</b>两个等级7的随从。',fixedTier:7,discoveriesPerCast:2}),
  BG31_896: Object.freeze({kind:'discover-minion',dbfId:119718,type:'Battleground_spell',set:'Battlegrounds',text:"<b>发现</b>一个等级7的随从。",fixedTier:7}),
  BG33_899: Object.freeze({kind:'sell-transfer-left-elemental',dbfId:122862,type:'Battleground_spell',set:'Battlegrounds',text:'出售一个友方随从，使你最左边的元素获得其属性值。'}),
  EBG_Spell_032: Object.freeze({kind:'sell-transfer-random-friendly',dbfId:100899,type:'Battleground_spell',set:'Battlegrounds',cost:4,text:'出售一个友方随从，使一个随机友方随从获得其属性值。'}),
  BG31_892: Object.freeze({kind:'choose-both-discovery',dbfId:116221,type:'Battleground_spell',set:'Battlegrounds',text:'<b>发现</b>一张<b>抉择</b>牌，这张牌会同时拥有两种效果。'}),
  EBG_Spell_038: Object.freeze({kind:'typed-shop-refresh',dbfId:100911,type:'Battleground_spell',set:'Battlegrounds',text:'选择一个随从。<b>刷新</b>酒馆，使其中的牌变为该类型的随从。'}),
  BG28_607: Object.freeze({kind:'consume-current-shop',dbfId:110407,type:'Battleground_spell',set:'Battlegrounds',text:'选择一个友方恶魔，使其吞食酒馆中的3个随机随从，获得其属性值。'}),
  BG36_880: Object.freeze({kind:'consume-current-shop',dbfId:132903,type:'Battleground_spell',set:'Battlegrounds',text:'选择一个友方恶魔，使其吞食酒馆中的2个随机随从并获得其属性值和<b><b>额外关键词</b></b>。'}),
  BG28_830: Object.freeze({kind:'random-shop-golden',dbfId:104448,type:'Battleground_spell',set:'Battlegrounds',text:'随机使酒馆中的一个随从变为\n金色。'}),
  BG28_827: Object.freeze({kind:'free-refresh',dbfId:104446,type:'Battleground_spell',set:'Battlegrounds',text:'获得2次免费的<b>刷新</b>。',amount:2}),
  BG36_884: Object.freeze({kind:'known-spell-supply',dbfId:133371,type:'Battleground_spell',set:'Battlegrounds',text:'获取3张尖利箭矢。'}),
  BG37_894: Object.freeze({kind:'known-spell-supply',dbfId:135226,type:'Battleground_spell',set:'Battlegrounds',cost:3,text:'获取全部4张<b>元素祈咒</b>。'}),
  BG34_689: Object.freeze({ kind: 'persistent-shop-gems', dbfId: 126676, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '在本局对战中，在酒馆<b>刷新</b>后，使其中的随从获得+{0}/+{1}的<b>鲜血宝石</b>。' }),
  BG34_444: Object.freeze({ kind: 'persistent-random-shop-buff', dbfId: 126909, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '在本局对战中，在酒馆<b>刷新</b>后，使酒馆中一个随机随从获得+{0}/+{1}。' }),
  BG28_805: Object.freeze({ kind: 'gold-cap', dbfId: 104029, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '你的铸币上限提高1枚。', amount: 1 }),
  BG34_330: Object.freeze({ kind: 'locked-current-tier-discovery', dbfId: 127288, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '<b>发现</b>一张你当前等级的随从牌，将其锁入你的手牌1个\n回合。', lockedTurns: 1 }),
  BG28_810: Object.freeze({ kind: 'coin', dbfId: 104436, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '获得1枚铸币。', amount: 1 }),
  BG28_521t: Object.freeze({ kind: 'coin', dbfId: 120497, type: 'Spell',
    set: 'Battlegrounds', text: '获得1枚铸币。<i>（该类型中没有有效随从。）</i>', amount: 1 }),
  BG33_815: Object.freeze({ kind: 'coin', dbfId: 122186, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '获得2枚铸币。', amount: 2 }),
  BG36_303: Object.freeze({ kind: 'coin', dbfId: 132153, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '获得2枚铸币。如果你弃掉本牌，你的铸币上限提高2枚。', amount: 2 }),
  BG28_571: Object.freeze({ kind: 'coin', dbfId: 104559, type: 'Battleground_spell',
    set: 'Battlegrounds', text: '获得1枚铸币。购买本牌会消耗生命值，而非铸币。', amount: 1 }),
  BGS_Treasures_015: Object.freeze({ kind: 'stats-divine-shield', dbfId: 65259, type: 'Spell',
    set: 'Battlegrounds', text: '使一个友方随从获得+{0}攻击力和<b>圣盾</b>。', attackSlot: 1 }),
  TB_BaconShop_Triples_01: Object.freeze({ kind: 'discover-tier', dbfId: 59604, type: 'Spell',
    set: 'Battlegrounds', text: '<b>发现</b>一个<b>等级@</b>的随从。', tierSlot: 1 }),
  BGS_Treasures_039: Object.freeze({ kind: 'steal-shop-then-refresh', dbfId: 92336, type: 'Spell',
    set: 'Battlegrounds', text: '偷取酒馆中的所有卡牌，然后<b>刷新</b>酒馆。' }),
});

// Each rotating Rat King power is its own frozen definition. Never grant an
// unknown stage execution permission merely because it shares a hero parent.
const RAT_KING_FORMS=Object.freeze({
  TB_BaconShop_HP_041a:[59839,'野兽牌','BEAST'],
  TB_BaconShop_HP_041b:[59853,'机械牌','MECH'],
  TB_BaconShop_HP_041c:[59852,'鱼人牌','MURLOC'],
  TB_BaconShop_HP_041d:[59854,'恶魔牌','DEMON'],
  TB_BaconShop_HP_041f:[60922,'龙牌','DRAGON'],
  TB_BaconShop_HP_041g:[62277,'海盗牌','PIRATE'],
  TB_BaconShop_HP_041h:[64220,'元素牌','ELEMENTAL'],
  TB_BaconShop_HP_041i:[71081,'野猪人牌','QUILBOAR'],
  TB_BaconShop_HP_041j:[89813,'纳迦牌','NAGA'],
  TB_BaconShop_HP_041k:[98888,'亡灵牌','UNDEAD'],
  TB_BaconShop_HP_041l:[134672,'畸变怪','ABERRATION'],
});
function tribeDiscoverProfile(cardId,race=null,cost=2){
 return Object.freeze({cardId,mode:'activated',targetType:'none',targetPolicy:'self-discover-hand',
   resources:Object.freeze({gold:cost}),
   effect:Object.freeze({kind:'discover-current-tribe-minion',destination:'hand',...(race?{race}: {})}),
   random:true,steps:Object.freeze(['activate-hero-power','choose-discovered-minion','observe-hand']),
   coverage:'own frozen definition and current cost; discovery result requires observed offers'});
}

// Exact profiles cover effects that need custom targeting behavior. Unknown
// Literal stat buffs and their six bonus-keyword forms share the snapshot
// primary, native callbacks and the same target/receipt contract.
const FRIENDLY_COPY_PROFILE = Object.freeze({
  targetType:'friendly-minion',targetPolicy:'friendly-copy-current',
  resources:Object.freeze({gold:0,boardSlots:1,shopSlots:0}),
  effect:Object.freeze({kind:'copy-friendly-current'}),random:false,
  steps:Object.freeze(['play-from-hand','select-friendly-minion','observe-copied-form','replan-with-fresh-options']),
});
const SURGING_SCALES_PROFILE=Object.freeze({
  targetType:'friendly-minion',targetPolicy:'friendly-current-battlecry',resources:Object.freeze({gold:0}),
  effect:Object.freeze({kind:'surging-scales'}),random:false,
  steps:Object.freeze(['play-from-hand','select-friendly-battlecry','observe-battlecry-replays']),
});
const EFFECT_PROFILES = Object.freeze({
  ...Object.fromEntries(Object.entries(SPELLCRAFT_TAVERN_REWARDS).map(([cardId,spec])=>{
    const discover=spec.kind==='tavern-spell-discovery';
    return [cardId,Object.freeze({cardId,targetType:'none',targetPolicy:discover?'self-discover-tavern-spell':'self-generate-hand',
      resources:Object.freeze({gold:0,shopSlots:0,boardSlots:0}),
      effect:Object.freeze({kind:spec.kind,amount:spec.amount,destination:'hand',...(spec.resourceKind?{resourceKind:spec.resourceKind}:{})}),
      steps:Object.freeze(['cast-held-spell',discover?'observe-discovery':'observe-arrivals','replan'])})];
  })),
  BG29_870t:Object.freeze({cardId:'BG29_870t',...SURGING_SCALES_PROFILE}),
  BG29_870_Gt:Object.freeze({cardId:'BG29_870_Gt',...SURGING_SCALES_PROFILE}),
  BG28_884:Object.freeze({cardId:'BG28_884',targetType:'none',targetPolicy:'self-combat-outcome-income',
    resources:{gold:1},effect:{kind:'combat-outcome-income',winGold:3,tieGold:1,duration:'next-combat'},
    steps:['play-from-hand','observe-income-installation','observe-combat-outcome-and-payment'],
    coverage:'conditional next-combat income; source use, installation and actual payment remain separate'}),
  ...Object.fromEntries([['BG28_573',3],['BG28_603',1],['BG31_889',2],['BG34_889',2]].map(([cardId,gold])=>[cardId,Object.freeze({cardId,
    targetType:'none',targetPolicy:'self-pending-combat-spell',resources:{gold},effect:{kind:'combat-spell',duration:'next-combat'},
    duration:'next-combat',steps:['play-from-hand','observe-original-combat-secret','evaluate-next-combat'],
    coverage:'source use and separately observed installation; temporary combat effects never become recruit stats'})])),
  BG25_HERO_100p:Object.freeze({cardId:'BG25_HERO_100p',mode:'activated',targetType:'none',targetPolicy:'self-construct-undead',
    resources:Object.freeze({gold:3}),effect:Object.freeze({kind:'construct-undead',destination:'hand'}),random:true,
    steps:Object.freeze(['activate-hero-power','choose-observed-construction-stages','observe-constructed-hand-entity','replan-with-fresh-options']),
    coverage:'actual source-bound stages and creation arrival; component roles and composite combat effects remain unobserved'}),
  BG34_689:Object.freeze({cardId:'BG34_689',targetType:'none',targetPolicy:'self-persistent-shop-gems',
    resources:Object.freeze({gold:1}),effect:Object.freeze({kind:'persistent-shop-gems'}),
    steps:Object.freeze(['play-from-hand','observe-player-attachment-and-refreshed-shop']),
    coverage:'current source-use and witnessed persistent installation; actual refreshed-shop primary tracked separately; future shop identities remain observed'}),
  BG34_444:Object.freeze({cardId:'BG34_444',targetType:'none',targetPolicy:'self-persistent-random-shop-buff',
    resources:Object.freeze({gold:1}),effect:Object.freeze({kind:'persistent-random-shop-buff'}),random:true,
    steps:Object.freeze(['play-from-hand','observe-persistent-effect-and-next-refresh']),
    coverage:'current slot values; future random shop target and effect installation require observation'}),
  BG28_805:Object.freeze({cardId:'BG28_805',targetType:'none',targetPolicy:'self-increase-gold-cap',
    resources:Object.freeze({gold:3}),effect:Object.freeze({kind:'increase-gold-cap',amount:1}),
    steps:Object.freeze(['play-from-hand','observe-cap-and-cast-callbacks']),
    coverage:'fixed hand spell; future capacity and cast callbacks require observation'}),
  BG34_330:Object.freeze({cardId:'BG34_330',targetType:'none',targetPolicy:'self-discover-hand',
    resources:Object.freeze({gold:2}),effect:Object.freeze({kind:'discover-current-tier-minion',lockedTurns:1}),
    random:true,steps:Object.freeze(['play-from-hand','observe-choices','observe-locked-arrival']),
    coverage:'current-tier discovery; offer, arrival and one-turn lock require observation'}),
  BG28_810:Object.freeze({cardId:'BG28_810',targetType:'none',targetPolicy:'self-gain-gold',
    resources:Object.freeze({gold:1,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'gain-gold',amount:1,timing:'immediate'}),
    random:false,steps:Object.freeze(['play-from-hand','observe-current-gold-and-callbacks']),
    coverage:'bound Tavern Coin primary; held cast does not pay the shop price again'}),
  BG28_521t:Object.freeze({cardId:'BG28_521t',targetType:'none',targetPolicy:'self-gain-gold',
    resources:Object.freeze({gold:0,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'gain-gold',amount:1,timing:'immediate'}),
    random:false,steps:Object.freeze(['play-from-hand','observe-current-gold-and-callbacks'])}),
  BG33_814:Object.freeze({cardId:'BG33_814',targetType:'none',targetPolicy:'self-generate-current-majority',resources:{gold:2,handSlots:1},
    effect:{kind:'generate-majority-minion',duration:'immediate'},random:true,steps:['play-from-hand','observe-current-majority-minion-arrivals','replan-current-uses'],
    coverage:'current majority candidate types and repeated acquisition quantity; random body requires observation'}),
  BG33_813:Object.freeze({cardId:'BG33_813',targetType:'friendly-board',targetPolicy:'current-leftmost-friendly',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats-leftmost-friendly',attack:6,health:6,duration:'permanent'}),random:false,
    steps:Object.freeze(['play-from-hand','observe-current-leftmost-growth-and-callbacks']),
    coverage:'frozen-leftmost-bounty; current amount, board order and bounty-repeat sources required'}),
  BG33_815:Object.freeze({cardId:'BG33_815',targetType:'none',targetPolicy:'self-gain-gold',
    resources:Object.freeze({gold:0,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'gain-gold',amount:2,timing:'immediate'}),
    random:false,steps:Object.freeze(['play-from-hand','observe-current-bounty-gold-and-callbacks']),
    coverage:'fixed-wealth-bounty-primary; current Privateer count and full cast callbacks bind at each search node'}),
  BG28_521:Object.freeze({cardId:'BG28_521',targetType:'none',targetPolicy:'self-discover-majority-type',resources:{gold:4,handSlots:1},
    effect:{kind:'discover-majority-minion',duration:'immediate'},random:true,steps:['play-from-hand','observe-majority-type-discover','choose-current-offer'],
    coverage:'current-monotype-unique-majority; ties and multiple-type count remain explicit'}),
  ...Object.fromEntries(['BG28_888','BG34_272'].map(cardId=>[cardId,Object.freeze({cardId,
    targetType:'friendly-board',targetPolicy:'friendly-board-buff',resources:{gold:3,shopSlots:0,boardSlots:0},
    effect:{kind:'tribal-current-stats',attack:cardId==='BG28_888'?4:3,health:cardId==='BG28_888'?4:3,duration:'permanent'},
    random:false,steps:['play-from-hand','observe-current-tribal-primary','replan-with-fresh-options'],
    coverage:'bound-current-tribal-primary; unresolved selections and existing marks retain observation boundary'})])),
  ...Object.fromEntries(['BG33_811','BG33_812','BG35_951'].map(cardId=>[cardId,Object.freeze({cardId,
    targetType:'friendly-board',targetPolicy:'friendly-board-buff',resources:{gold:2,shopSlots:0,boardSlots:0},
    effect:{kind:'stats-four-friendly',attack:cardId==='BG35_951'?1:cardId==='BG33_812'?4:0,health:cardId==='BG35_951'?2:cardId==='BG33_811'?4:0,duration:'permanent'},
    steps:['play-from-hand','observe-four-recipient-result','replan-with-fresh-options'],
    coverage:'frozen-four-friendly-rule; subset-selection-unobserved'})])),
  BG35_MagicItem_817t: Object.freeze({
    cardId: 'BG35_MagicItem_817t', targetType: 'live-minion-tier-three-or-less',
    targetPolicy: 'live-minion-original-copy', resources: Object.freeze({ gold: 0 }),
    effect: Object.freeze({ kind: 'gain-original-minion-copy', maxTier: 3, destination: 'hand' }),
    steps: Object.freeze(['play-from-hand', 'select-live-minion', 'observe-original-or-triple', 'replan-with-fresh-options']),
    coverage: 'installed-exact-rule-and-ec13401-live-board-and-tavern-targets; automatic-effect-receipt-pending',
  }),
  BGS_Treasures_026: Object.freeze({
    cardId: 'BGS_Treasures_026', targetType: 'friendly-minion',
    targetPolicy: 'friendly-health-multiplier', resources: Object.freeze({ gold: 0 }),
    effect: Object.freeze({ kind: 'double-friendly-health-and-taunt', duration: 'permanent' }),
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion', 'verify-health-and-taunt']),
    coverage: 'current-darkmoon-prize-rule; legal-target-and-current-stats; pending-live-effect-receipt',
  }),
  TB_BaconShop_HP_052: Object.freeze({
    cardId: 'TB_BaconShop_HP_052', targetType: 'live-board-hand-or-tavern-card',
    targetPolicy: 'arcane-observed-card-replacement', resources: Object.freeze({ gold: 0 }),
    effect: Object.freeze({ kind: 'random-same-tier-card-replacement', preservesEnchantments: false }),
    random: true, steps: Object.freeze(['activate-hero-power', 'select-live-card',
      'observe-replacement', 'replan-with-fresh-options']),
    coverage: 'installed-exact-text-and-blizzard-29.2; live effect receipt pending',
  }),
  BG24_Reward_719t: Object.freeze({
    cardId: 'BG24_Reward_719t', targetType: 'friendly-minion', targetPolicy: 'friendly-temporary-golden',
    resources: Object.freeze({ gold: 0, boardSlots: 0, shopSlots: 0 }),
    effect: Object.freeze({ kind: 'make-temporary-friendly-golden', duration: 'until-next-turn' }),
    random: false, steps: Object.freeze(['play-from-hand', 'select-friendly-minion',
      'observe-golden-form', 'replan-with-fresh-options']),
    coverage: 'current-installed-spellcraft-text-and-catalog-golden-mapping',
  }),
  BG26_813t: Object.freeze({
    cardId:'BG26_813t',targetType:'friendly-minion',targetPolicy:'friendly-permanent-golden',
    resources:Object.freeze({gold:0,boardSlots:0,shopSlots:0}),
    effect:Object.freeze({kind:'make-friendly-golden',duration:'permanent'}),random:false,
    steps:Object.freeze(['play-from-hand','select-friendly-minion','observe-golden-form','replan-with-fresh-options']),
    coverage:'fixed-local-alchemy-text-and-catalog-golden-mapping',
  }),
  BG28_168: Object.freeze({
    cardId: 'BG28_168', targetType: 'friendly-board', targetPolicy: 'friendly-board-buff',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats-all-friendly', attack: 1, health: 1, duration: 'permanent' }),
    random: false, steps: Object.freeze(['play-from-hand', 'buff-all-friendly-minions']),
    coverage: 'installed-card-text-and-observed-hand-2026-10-01; growth setup live receipt pending',
  }),
  BG_EX1_564: Object.freeze({
    ...FRIENDLY_COPY_PROFILE,cardId:'BG_EX1_564',
    coverage:'installed-card-text-and-live-2026-10-01-manual-copy; automatic copied-form receipt pending',
  }),
  BG_EX1_564_G: Object.freeze({
    ...FRIENDLY_COPY_PROFILE,cardId:'BG_EX1_564_G',
    coverage:'installed-card-text; shared-current-friendly-copy-model; golden-live-receipt-pending',
  }),
  BG20_HERO_283p: Object.freeze({
    cardId: 'BG20_HERO_283p', targetType: 'none', targetPolicy: 'self-flight-route-choice',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'choose-flight-route', timing: 'delayed' }),
    random: true,
    steps: Object.freeze(['activate-hero-power', 'choose-live-flight-route',
      'confirm-choice-receipt', 'observe-delayed-reward']),
    coverage: 'installed-card-text-and-live-2026-09-28-manual-power-and-choice-receipts',
  }),
  BG28_500: Object.freeze({
    cardId: 'BG28_500', targetType: 'none', targetPolicy: 'self-set-armor',
    effect: Object.freeze({ kind: 'set-armor', armor: 5 }),
    steps: Object.freeze(['buy-from-tavern', 'observe-new-hand-option',
      'play-from-hand', 'observe-hero-armor']),
    coverage: 'installed-card-text; live buy, play and armor receipt required',
  }),
  BG28_825:Object.freeze({cardId:'BG28_825',targetType:'friendly-minion',targetPolicy:'friendly-defender-buff',
    effect:Object.freeze({kind:'stats-and-keyword',attack:7,health:7,keyword:'TAUNT',duration:'permanent'}),
    steps:Object.freeze(['play-from-hand','select-friendly-minion','observe-stats-and-taunt']),
    coverage:'frozen-local-card-text-and-parameters; live receipt required'}),
  BG20_HERO_101p: Object.freeze({
    cardId: 'BG20_HERO_101p', targetType: 'tavern-minion', targetPolicy: 'tavern-minion-to-hand-two-stats',
    effect: Object.freeze({ kind: 'take-tavern-minion-as-two-two', destination: 'hand' }),
    steps: Object.freeze(['activate-hero-power', 'select-tavern-minion', 'observe-hand-and-shop']),
    coverage: 'installed-card-text; live legal target, hand capacity and receipt required',
  }),
  TB_BaconShop_HP_077: Object.freeze({
    cardId: 'TB_BaconShop_HP_077', targetType: 'none', targetPolicy: 'self-opponent-shop-refresh',
    effect: Object.freeze({ kind: 'refresh-tavern-to-previous-opponent', timing: 'immediate' }),
    steps: Object.freeze(['activate-hero-power', 'observe-refreshed-shop']),
    coverage: 'installed-card-text; opponent copies remain unknown until observed',
  }),
  TB_BaconShop_HP_103: Object.freeze({
    cardId: 'TB_BaconShop_HP_103', targetType: 'none', targetPolicy: 'self-next-combat-tier-minion',
    effect: Object.freeze({ kind: 'summon-and-gain-current-tier-minion-next-combat' }),
    steps: Object.freeze(['activate-hero-power', 'observe-next-combat-and-hand']),
    coverage: 'installed-card-text; summon and hand gain are deferred',
  }),
  TB_BaconShop_HP_104: Object.freeze({
    cardId: 'TB_BaconShop_HP_104', targetType: 'none', targetPolicy: 'self-growing-end-turn-buff',
    effect: Object.freeze({ kind: 'growing-end-turn-buff', minAttack: 1, minHealth: 1 }),
    steps: Object.freeze(['activate-hero-power', 'observe-end-turn-buff']),
    coverage: 'installed-card-text; repeat count and end-turn result must be observed',
  }),
  BG32_HERO_001p: Object.freeze({
    cardId: 'BG32_HERO_001p', targetType: 'none', targetPolicy: 'self-increase-gold-cap',
    effect: Object.freeze({ kind: 'increase-gold-cap', amount: 1 }),
    steps: Object.freeze(['activate-hero-power', 'observe-future-turn-gold-cap']),
    coverage: 'installed-card-text; delayed economy only, no immediate gold credited',
  }),
  TB_BaconShop_HP_049: Object.freeze({
    cardId: 'TB_BaconShop_HP_049', targetType: 'tavern-card', targetPolicy: 'tavern-steal-health-cost',
    effect: Object.freeze({ kind: 'steal-tavern-card-for-health', amount: 1, healthCost: 2 }),
    random: false,
    steps: Object.freeze(['activate-hero-power', 'observe-stolen-card-and-health']),
    coverage: 'installed-card-text; v32 live targeted options and manual targeted triple receipt',
  }),
  BG21_HERO_000p: Object.freeze({
    cardId: 'BG21_HERO_000p', targetType: 'none', targetPolicy: 'self-random-board-buff',
    // The live first-turn option was legal at zero gold and the installed card
    // has no printed cost. The parser does not always expose a COST tag here.
    resources: Object.freeze({ gold: 0 }),
    effect: Object.freeze({ kind: 'random-friendly-stat-buff', minAttack: 1, minHealth: 1 }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-random-board-buff']),
    coverage: 'installed-parameterized-card-text; live improvements may be larger',
  }),
  BG21_HERO_010p: Object.freeze({
    cardId: 'BG21_HERO_010p', targetType: 'none', targetPolicy: 'self-discover-hand',
    resources: Object.freeze({ gold: 2 }),
    effect: Object.freeze({ kind: 'discover-opponent-original', destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'choose-discovered-minion', 'observe-hand']),
    coverage: 'installed-card-text-and-cost; live option and choice receipt required',
  }),
  BG23_HERO_306p: Object.freeze({
    cardId: 'BG23_HERO_306p', targetType: 'none', targetPolicy: 'self-discover-hand',
    resources: Object.freeze({ gold: 2 }),
    effect: Object.freeze({ kind: 'discover-last-combat-death', destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'choose-discovered-minion', 'observe-hand']),
    coverage: 'installed-card-text-and-cost; live option and choice receipt required',
  }),
  BG36_HERO_002p: Object.freeze({
    cardId: 'BG36_HERO_002p', targetType: 'none', targetPolicy: 'self-generate-coupled-hand',
    resources: Object.freeze({ gold: 2, handSlots: 2 }),
    effect: Object.freeze({ kind: 'generate-coupled-random-minions', amount: 2, destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-both-hand-cards', 'replan-with-fresh-options']),
    coverage: 'installed-card-text-and-cost; coupled play value is unknown until cards arrive',
  }),
  BG31_HERO_811p: Object.freeze({
    cardId: 'BG31_HERO_811p', mode:'activated', targetType: 'none', targetPolicy: 'self-unlock-zerg-tier',
    // This power becomes cheaper each turn; only the live COST may price it.
    effect: Object.freeze({ kind: 'unlock-zerg-tier', tier: 2 }),
    random: false, steps: Object.freeze(['activate-hero-power', 'observe-unlocked-power', 'replan']),
    coverage: 'installed-card-text; live decreasing cost and changed power required',
  }),
  BG31_HERO_811p2: Object.freeze({
    cardId:'BG31_HERO_811p2',mode:'activated',targetType:'none',targetPolicy:'self-unlock-zerg-tier',
    effect:Object.freeze({kind:'unlock-zerg-tier',tier:3}),random:false,
    steps:Object.freeze(['activate-hero-power','observe-unlocked-power','replan']),
    coverage:'fixed evolution chamber definition; current cost and attributed next power required',
  }),
  TB_BaconShop_HP_041: tribeDiscoverProfile('TB_BaconShop_HP_041'),
  ...Object.fromEntries(Object.entries(RAT_KING_FORMS).map(([id,form])=>[id,tribeDiscoverProfile(id,form[2])])),
  TB_BaconShop_HP_074: Object.freeze({
    cardId: 'TB_BaconShop_HP_074', targetType: 'none', targetPolicy: 'self-buried-treasure',
    resources: Object.freeze({ gold: 1 }),
    effect: Object.freeze({ kind: 'dig-for-golden-minion', destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-dig-counter', 'observe-reward']),
    coverage: 'installed-card-text-cost-and-counter; current progress must be observed',
  }),
  TB_BaconShop_HP_102: Object.freeze({
    cardId: 'TB_BaconShop_HP_102', targetType: 'none', targetPolicy: 'self-find-triple',
    resources: Object.freeze({ gold: 3, handSlots: 1 }),
    effect: Object.freeze({ kind: 'find-third-copy', destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-third-copy', 'replan-with-fresh-options']),
    coverage: 'installed-card-text-and-cost; only use with a known ordinary pair',
  }),
  TB_BaconShop_HP_702t: Object.freeze({
    cardId: 'TB_BaconShop_HP_702t', targetType: 'friendly-undead',
    targetPolicy: 'friendly-undead-sacrifice', resources: Object.freeze({ gold: 1, handSlots: 1 }),
    effect: Object.freeze({ kind: 'destroy-undead-for-undead', destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'select-expendable-undead',
      'observe-destruction', 'observe-new-undead']),
    coverage: 'installed-card-text-and-cost; live target and loss valuation required',
  }),
  TB_BaconShop_HP_075: Object.freeze({
    cardId: 'TB_BaconShop_HP_075', targetType: 'friendly-minion',
    targetPolicy: 'friendly-remove-for-discover',
    // The snapshot has no fixed cost. A missing live COST blocks the candidate.
    effect: Object.freeze({ kind: 'remove-for-lower-tier-discover', destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'select-expendable-minion',
      'observe-removal', 'choose-discovered-minion']),
    coverage: 'installed-card-text; live cost, target and choice receipt required',
  }),
  BG23_HERO_305p: Object.freeze({
    cardId: 'BG23_HERO_305p', targetType: 'none', targetPolicy: 'self-steal-whole-shop',
    effect: Object.freeze({ kind: 'steal-whole-tavern', destination: 'hand' }),
    steps: Object.freeze(['activate-hero-power', 'observe-shop-and-hand', 'replan-with-fresh-options']),
    coverage: 'installed-card-text; live COST and hand capacity required',
  }),
  BG31_HERO_005p: Object.freeze({
    cardId: 'BG31_HERO_005p', targetType: 'friendly-minion', targetPolicy: 'friendly-copy-once',
    resources: Object.freeze({ gold: 0, boardSlots: 1 }),
    effect: Object.freeze({ kind: 'summon-identical-friendly-copy', oncePerGame: true }),
    steps: Object.freeze(['activate-hero-power', 'select-friendly-minion', 'observe-board-copy']),
    coverage: 'installed-card-text; legal targets authoritative',
  }),
  BG34_HERO_001p: Object.freeze({
    cardId: 'BG34_HERO_001p', targetType: 'none', targetPolicy: 'self-shop-to-spells',
    effect: Object.freeze({ kind: 'refresh-tavern-to-spells' }),
    steps: Object.freeze(['activate-hero-power', 'observe-tavern-spells']),
    coverage: 'installed-card-text; new spell identities unknown',
  }),
  TB_BaconShop_HP_046: Object.freeze({
    cardId: 'TB_BaconShop_HP_046', targetType: 'friendly-minion', targetPolicy: 'friendly-golden-once',
    resources: Object.freeze({ gold: 0 }),
    effect: Object.freeze({ kind: 'make-friendly-golden', oncePerGame: true }),
    steps: Object.freeze(['activate-hero-power', 'select-friendly-minion', 'observe-golden']),
    coverage: 'installed-card-text; legal targets authoritative',
  }),
  TB_BaconShop_HP_053: Object.freeze({
    cardId: 'TB_BaconShop_HP_053', targetType: 'none', targetPolicy: 'self-next-combat-copy',
    effect: Object.freeze({ kind: 'copy-first-killed-next-combat', timing: 'next-combat' }),
    steps: Object.freeze(['activate-hero-power', 'observe-next-combat-and-hand']),
    coverage: 'installed-card-text; future kill is not guaranteed',
  }),
  TB_BaconShop_HP_001: Object.freeze({
    cardId: 'TB_BaconShop_HP_001', targetType: 'friendly-minion', targetPolicy: 'friendly-buff',
    effect: Object.freeze({ kind: 'stats', attack: 2, health: 2, duration: 'permanent',
      parameterSlots:Object.freeze({attack:2,health:2}),growsAfterCardPurchases: true }),
    steps: Object.freeze(['activate-hero-power', 'select-friendly-minion', 'observe-stat-growth']),
    coverage: 'installed-card-text; both stat axes use current slot2, slot1 is purchase countdown',
  }),
  TB_BaconShop_HP_702:Object.freeze({
    cardId:'TB_BaconShop_HP_702',mode:'activated',targetType:'live-board-or-tavern-minion',targetPolicy:'friendly-buff',
    resources:Object.freeze({gold:1,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats',attack:1,health:1,duration:'permanent',parameterSlots:Object.freeze({attack:2,health:2})}),
    steps:Object.freeze(['activate-hero-power','select-current-minion','observe-current-stat-growth']),
    coverage:'frozen definition; current slot2 owns both axes, death countdown slot1 is not the buff',
  }),
  TB_BaconShop_HP_018:Object.freeze({
    cardId:'TB_BaconShop_HP_018',mode:'activated',targetType:'friendly-minion',targetPolicy:'friendly-buff',
    resources:Object.freeze({gold:1,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats',attack:10,health:0,duration:'until-next-turn'}),
    steps:Object.freeze(['activate-hero-power','select-friendly-minion','observe-temporary-attack']),
    coverage:'frozen literal primary; shared next-turn expiry',
  }),
  TB_BaconShop_HP_051:Object.freeze({
    cardId:'TB_BaconShop_HP_051',mode:'activated',targetType:'none',targetPolicy:'self-current-typeless-board-buff',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'current-typeless-friendly-stats',attack:1,health:1,duration:'permanent'}),
    steps:Object.freeze(['activate-hero-power','observe-current-typeless-recipient-growth']),
    coverage:'frozen definition and current effective types; shared native stat sequence',
  }),
  BG26_HERO_102p: Object.freeze({
    cardId: 'BG26_HERO_102p', targetType: 'live-board-or-tavern-minion', targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'tier-stat-buff', stat: 'attack', duration: 'permanent' }),
    steps: Object.freeze(['activate-hero-power', 'select-friendly-minion', 'observe-stat-growth']),
    coverage: 'installed-card-text; live legal target, tier and receipt required',
  }),
  BG26_HERO_102p2: Object.freeze({
    cardId: 'BG26_HERO_102p2', targetType: 'live-board-or-tavern-minion', targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'tier-stat-buff', stat: 'health', duration: 'permanent' }),
    steps: Object.freeze(['activate-hero-power', 'select-friendly-minion', 'observe-stat-growth']),
    coverage: 'installed-card-text; live legal target, tier and receipt required',
  }),
  TB_BaconShop_HP_010: Object.freeze({
    cardId: 'TB_BaconShop_HP_010', targetType: 'friendly-minion', targetPolicy: 'friendly-divine-shield',
    effect: Object.freeze({ kind: 'keyword', keyword: 'DIVINE_SHIELD', duration: 'permanent' }),
    steps: Object.freeze(['activate-hero-power', 'select-friendly-minion', 'observe-divine-shield']),
    coverage: 'installed-card-text; board targets only',
  }),
  BG20_HERO_103p: Object.freeze({
    cardId: 'BG20_HERO_103p', targetType: 'none', targetPolicy: 'self-generate-hand',
    effect: Object.freeze({ kind: 'generate-blood-gems', amount: 2, destination: 'hand' }),
    steps: Object.freeze(['activate-hero-power', 'verify-two-gems', 'replan-with-fresh-options']),
    coverage: 'installed-card-text; generated cards must be observed',
  }),
  BG28_HERO_400p: Object.freeze({
    cardId: 'BG28_HERO_400p', targetType: 'none', targetPolicy: 'self-random-gold',
    effect: Object.freeze({ kind: 'random-gold', min: 1, max: 6, cooldown: 'rolled-amount-turns' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-gold-and-cooldown']),
    coverage: 'installed-card-text; outcome and cooldown remain live',
  }),
  BG28_HERO_801p: Object.freeze({
    cardId: 'BG28_HERO_801p', targetType: 'none', targetPolicy: 'self-generate-hand',
    effect: Object.freeze({ kind: 'generate-random-tavern-spell', amount: 1, destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-generated-spell']),
    coverage: 'installed-card-text; generated spell identity remains unknown',
  }),
  BG23_HERO_303p2: Object.freeze({
    cardId:'BG23_HERO_303p2',mode:'activated',targetType:'none',targetPolicy:'self-guess-opponent-minion',
    resources:Object.freeze({gold:0,handSlots:1}),effect:Object.freeze({kind:'guess-opponent-minion',rewardCardId:'BG28_810'}),
    steps:Object.freeze(['activate-hero-power','choose-observed-opponent-clue','observe-conditional-coin']),
  }),
  TB_BaconShop_HP_085: Object.freeze({
    cardId:'TB_BaconShop_HP_085',targetType:'none',targetPolicy:'self-generate-hand',
    effect:Object.freeze({kind:'generate-lantern-light',amount:1,destination:'hand',cardId:'BG28_885'}),
    steps:Object.freeze(['activate-hero-power','observe-generated-spell','replan-current-tier-target']),
  }),
  BG28_885: Object.freeze({
    cardId:'BG28_885',targetType:'live-board-or-tavern-minion',targetPolicy:'friendly-buff',
    effect:Object.freeze({kind:'stats',attack:0,health:0,duration:'permanent',currentTierStats:true,allowTavernTarget:true}),
  }),
  TB_BaconShop_HP_015: Object.freeze({
    cardId: 'TB_BaconShop_HP_015', targetType: 'none', targetPolicy: 'self-discover-hand',
    effect: Object.freeze({ kind: 'discover-magnetic-mech', amount: 1, destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'choose-discovered-minion', 'confirm-choice-receipt']),
    coverage: 'installed-card-text; choice must come from live options',
  }),
  TB_BaconShop_HP_064: Object.freeze({
    cardId: 'TB_BaconShop_HP_064', targetType: 'none', targetPolicy: 'self-discover-hand',
    effect: Object.freeze({ kind: 'discover-dragon', amount: 1, destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'choose-discovered-minion', 'confirm-choice-receipt']),
    coverage: 'installed-card-text; choice must come from live options',
  }),
  TB_BaconShop_HP_072: Object.freeze({
    cardId: 'TB_BaconShop_HP_072', targetType: 'none', targetPolicy: 'self-generate-hand',
    effect: Object.freeze({ kind: 'generate-pirate', amount: 1, destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-generated-pirate']),
    coverage: 'installed-card-text; pirate identity remains unknown',
  }),
  TB_BaconShop_HP_028: Object.freeze({
    cardId: 'TB_BaconShop_HP_028', targetType: 'none', targetPolicy: 'self-shop-refresh',
    effect: Object.freeze({ kind: 'refresh-with-higher-tier-minions', count: 2 }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-refreshed-shop']),
    coverage: 'installed-card-text; offers remain unknown until refresh',
  }),
  TB_BaconShop_HP_040: Object.freeze({
    cardId: 'TB_BaconShop_HP_040', targetType: 'none', targetPolicy: 'self-random-shop-steal',
    effect: Object.freeze({ kind: 'steal-random-tavern-minion-double-health', destination: 'hand' }),
    random: true, steps: Object.freeze(['activate-hero-power', 'observe-stolen-minion-and-health']),
    coverage: 'installed-card-text; selected tavern minion remains unknown',
  }),
  BG31_HERO_006p: Object.freeze({
    cardId: 'BG31_HERO_006p',
    targetType: 'none',
    targetPolicy: 'self-discount-next-tavern-spell',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'discount-next-tavern-spell', amount: 1, timing: 'next-purchase' }),
    random: false,
    steps: Object.freeze(['activate-hero-power', 'observe-shop-spell-cost', 'replan-with-fresh-options']),
    coverage: 'installed-card-text-and-live-2026-09-26-cost-1-to-0-and-buy-receipt',
  }),
  BG31_HERO_003p: Object.freeze({
    cardId:'BG31_HERO_003p',targetType:'none',targetPolicy:'self-copy-last-tavern-spell',
    resources:Object.freeze({handSlots:1}),
    effect:Object.freeze({kind:'copy-last-tavern-spell',destination:'hand',amount:1}),
    steps:Object.freeze(['activate-hero-power','observe-source-attributed-copied-spell','replan-received-card']),
    coverage:'frozen-definition; confirmed-latest-cast-counter, current-cost, legal-option and actual-hand-receipt-required',
  }),
  TB_BaconShop_HP_022:Object.freeze({
    cardId:'TB_BaconShop_HP_022',targetType:'friendly-battlecry-minion',targetPolicy:'friendly-modeled-battlecry-replay',
    effect:Object.freeze({kind:'replay-modeled-battlecry',replays:1}),
    steps:Object.freeze(['activate-hero-power','select-current-modeled-friendly-battlecry','observe-primary-and-shared-callbacks']),
    coverage:'frozen-hero-power-definition; current legal hero actor over existing complete Battlecry primary models only',
  }),
  TB_BaconShop_HP_076: Object.freeze({
    cardId: 'TB_BaconShop_HP_076',
    targetType: 'none',
    targetPolicy: 'self-gain-gold',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'gain-gold', timing: 'immediate', oncePerGame: true }),
    random: false,
    steps: Object.freeze(['activate-hero-power', 'verify-gold-gain', 'replan-with-fresh-options']),
    coverage: 'installed-card-text-and-live-2026-09-23-gold-delta; current-amount-from-live-tag',
  }),
  BG25_HERO_105p: Object.freeze({
    cardId: 'BG25_HERO_105p',
    targetType: 'none',
    targetPolicy: 'self-discover-buddy',
    effect: Object.freeze({ kind: 'discover-buddy', destination: 'hand', amount: 1 }),
    random: true,
    steps: Object.freeze(['activate-hero-power', 'choose-discovered-minion', 'confirm-choice-receipt']),
    coverage: 'installed-card-text-existing-discover-flow-pending-live-buddy-receipt',
  }),
  TB_BaconShop_HP_047: Object.freeze({
    cardId: 'TB_BaconShop_HP_047',
    targetType: 'none',
    targetPolicy: 'self-discover-tier-minion',
    // The printed cost starts at one and rises after each use. The live
    // hero-power button COST and the current legal option determine payment.
    effect: Object.freeze({ kind: 'discover-current-tier-minion', destination: 'hand' }),
    random: true,
    steps: Object.freeze(['activate-hero-power', 'choose-discovered-minion', 'confirm-choice-receipt']),
    coverage: 'installed-card-text-and-live-manual-option-choice-receipt',
  }),
  TB_BaconShop_HP_020: Object.freeze({
    cardId: 'TB_BaconShop_HP_020',
    targetType: 'secret-choice',
    targetPolicy: 'secret-choice',
    // Observed manual actions were legal at zero gold.
    // The legal game option remains mandatory; any observed COST overrides 0.
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'choose-battlegrounds-secret' }),
    random: false,
    steps: Object.freeze(['activate-hero-power', 'choose-secret', 'confirm-choice-receipt']),
    coverage: 'installed-secret-cards-and-live-zero-gold-manual-choice',
  }),
  TB_BaconShop_HP_024: Object.freeze({
    cardId: 'TB_BaconShop_HP_024',
    targetType: 'friendly-minion',
    targetPolicy: 'friendly-reborn',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'keyword', keyword: 'REBORN', duration: 'until-next-turn' }),
    random: false,
    steps: Object.freeze(['activate-hero-power', 'select-friendly-minion']),
    coverage: 'blizzard-card-library-and-live-options-verified',
  }),
  TB_BaconShop_HP_068: Object.freeze({
    cardId: 'TB_BaconShop_HP_068',
    targetType: 'tavern-card',
    targetPolicy: 'tavern-lock',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0, handSlots: 1 }),
    effect: Object.freeze({ kind: 'deferred-hand-card', unlockAfterTurns: 2 }),
    minTargetValue: 0.8,
    random: false,
    steps: Object.freeze(['activate-hero-power', 'select-tavern-card', 'move-to-hand-locked', 'unlock-after-two-turns']),
    coverage: 'blizzard-28-2-card-text-and-live-legal-targets-verified',
  }),
  BG22_HERO_000p_Alt: Object.freeze({
    cardId: 'BG22_HERO_000p_Alt',
    targetType: 'tavern-minion',
    targetPolicy: 'tavern-projectile',
    // The installed card text removes one Tavern minion for a random shot in
    // the next combat. Live game options remain the authority for cost/target.
    resources: Object.freeze({ gold: 0, shopSlots: 1, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'delayed-random-projectile', timing: 'next-combat', requiresBoardSlot: true }),
    random: true,
    steps: Object.freeze(['activate-hero-power', 'select-tavern-minion', 'verify-shop-removal', 'observe-next-combat']),
    coverage: 'installed-card-text-and-live-target-options-pending-effect-confirmation',
  }),
  BG20_GEM: Object.freeze({
    cardId: 'BG20_GEM',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats', attack: 1, health: 1, duration: 'permanent', scalesWithTavernEffects: true, allowTavernTarget: true }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-board-or-tavern-minion']),
    coverage: 'installed-card-data-verified-policy-pending-live-confirmation',
  }),
  EBG_Spell_014: Object.freeze({
    cardId: 'EBG_Spell_014',
    targetType: 'friendly-minion',
    targetPolicy: 'friendly-attack-buff',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats', attack: 4, health: 0, duration: 'permanent' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-board-minion']),
    coverage: 'installed-card-tags-and-live-manual-stat-change',
  }),
  BG35_911: Object.freeze({
    cardId: 'BG35_911',
    targetType: 'friendly-elemental',
    targetPolicy: 'friendly-elemental-tavern-half-stats',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'tavern-half-stats', duration: 'permanent' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-elemental', 'copy-half-highest-health-tavern-stats']),
    coverage: 'installed-card-text-and-live-manual-target-stat-change',
  }),
  BG32_337: Object.freeze({
    cardId: 'BG32_337',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0 }),
    // Base amount. The target adapter binds current friendly bonus keywords;
    // internal repeats multiply this buff without replaying cast callbacks.
    effect: Object.freeze({ kind: 'stats', attack: 1, health: 1, duration: 'permanent',allowTavernTarget:true,parameterSlots:{attack:1,health:2} }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-live-minion', 'repeat-for-bonus-keywords']),
    coverage: 'installed-card-data-and-live-manual-minimum-stat-gain',
  }),
  BG_EX1_014t: Object.freeze({
    cardId: 'BG_EX1_014t',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats', attack: 1, health: 1, duration: 'permanent', allowTavernTarget: true }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion']),
    coverage: 'installed-card-snapshot-verified-policy-pending-live-confirmation',
  }),
  BG28_897: Object.freeze({
    cardId: 'BG28_897',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats', attack: 2, health: 2, duration: 'permanent', allowTavernTarget: true }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion']),
    coverage: 'card-data-verified-policy-tested',
  }),
  BG35_MagicItem_872t: Object.freeze({
    cardId: 'BG35_MagicItem_872t',
    targetType: 'friendly-beast',
    targetPolicy: 'friendly-beast-reborn-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats-and-keyword', attack: 2, health: 2,
      keyword: 'REBORN', duration: 'until-next-turn' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-beast', 'grant-stats-and-reborn']),
    coverage: 'installed-card-text-and-live-legal-targets-policy-tested',
  }),
  BG28_698: Object.freeze({
    cardId: 'BG28_698',
    targetType: 'friendly-minion',
    targetPolicy: 'friendly-blood-gem-consolidate',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    // The spell applies two gems and transfers adjacent gems to the target.
    // Value only the guaranteed two gems; the transfer is a redistribution.
    effect: Object.freeze({ kind: 'stats', attack: 2, health: 2, duration: 'permanent',
      scalesWithBloodGemBuff: true, transfersAdjacentBloodGems: true }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-board-minion', 'consolidate-adjacent-blood-gems']),
    coverage: 'installed-card-text-and-live-legal-targets-verified',
  }),
  EBG_Spell_017: Object.freeze({
    cardId: 'EBG_Spell_017',
    targetType: 'friendly-minion',
    targetPolicy: 'friendly-low-tier-golden',
    resources: Object.freeze({ gold: 4, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'make-golden', maxTier: 4, duration: 'permanent' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-board-minion', 'make-golden']),
    coverage: 'installed-card-text-and-live-legal-targets-verified',
  }),
  BG28_303: Object.freeze({
    cardId: 'BG28_303',
    targetType: 'friendly-undead',
    targetPolicy: 'friendly-undead-copy',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0, handSlots: 1 }),
    effect: Object.freeze({ kind: 'destroy-and-copy-original', copyCount: 1, duration: 'immediate' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-undead', 'destroy-target', 'add-original-copy-to-hand']),
    coverage: 'current-reference-card-text-and-live-legal-targets-verified',
  }),
  BG28_303_G: Object.freeze({
    cardId: 'BG28_303_G',
    targetType: 'friendly-undead',
    targetPolicy: 'friendly-undead-copy',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0, handSlots: 2 }),
    effect: Object.freeze({ kind: 'destroy-and-copy-original', copyCount: 2, duration: 'immediate' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-undead', 'destroy-target', 'add-original-copy-to-hand']),
    coverage: 'current-reference-card-text-and-live-legal-targets-verified',
  }),
  BG28_604: Object.freeze({
    cardId: 'BG28_604',
    targetType: 'friendly-undead',
    targetPolicy: 'friendly-undead-global-buff',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'destroy-and-tribe-stat-buff', race: 'UNDEAD', duration: 'this-game', wherever: true }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-undead', 'destroy-target', 'buff-friendly-undead-this-game']),
    coverage: 'current-reference-card-text-and-live-patch-data-verified',
  }),
  BG35_MagicItem_733t:Object.freeze({cardId:'BG35_MagicItem_733t',targetType:'friendly-undead',
    targetPolicy:'friendly-undead-death-and-generation',resources:{gold:0,shopSlots:0,boardSlots:0},
    effect:{kind:'jailer-sticker',race:'UNDEAD',count:2,duration:'immediate'},random:true,
    steps:['play-from-hand','select-friendly-undead','observe-recruit-death-and-minion-arrival','replan']}),
  BG28_966:Object.freeze({cardId:'BG28_966',targetType:'none',targetPolicy:'self-shop-buff',resources:{gold:1,shopSlots:0,boardSlots:0},
    effect:{kind:'current-shop-stats',attack:1,health:2,duration:'permanent',parameterSlots:{attack:1,health:2}},
    steps:['cast-held-spell','observe-current-shop-minion-stats'],coverage:'current-visible-shop-only'}),
  BG28_504: Object.freeze({cardId:'BG28_504',targetType:'none',targetPolicy:'self-generate-hand',resources:{gold:2,shopSlots:0,boardSlots:0},
    effect:{kind:'generate-fixed-tier-minion',duration:'immediate'},random:true,
    steps:['cast-held-spell','observe-generated-or-merged-minion','replan'],coverage:'fixed-tier-and-quantity; actual-identity-requires-observation'}),
  BG28_518: Object.freeze({
    cardId: 'BG28_518',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'tribe-generate',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0, handSlots: 1 }),
    effect: Object.freeze({ kind: 'generate-minion-by-tribe', duration: 'immediate' }),
    random: true,
    steps: Object.freeze(['play-from-hand', 'select-current-minion-type', 'observe-generated-minion-in-hand']),
    coverage: 'installed-card-text-and-live-card-data-verified-policy-pending-live-confirmation',
  }),
  BG35_910: Object.freeze({
    cardId: 'BG35_910', targetType: 'friendly-minion', targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats', attack: 4, health: 4, duration: 'permanent', scalesWithTavernSpellBuff: true }),
    random: false, steps: Object.freeze(['play-from-hand', 'select-friendly-minion']),
    coverage: 'fixed-source-and-current-turn-parameters',
  }),
  BG36_624: Object.freeze({
    cardId: 'BG36_624',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    // Base +4/+8; the game also applies any Tavern Spell stat bonus.
    effect: Object.freeze({ kind: 'stats', attack: 4, health: 8, duration: 'permanent', allowTavernTarget: true, scalesWithTavernSpellBuff: true }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion']),
    coverage: 'simulator-card-verified-policy-pending-live-confirmation',
  }),
  BG31_892: Object.freeze({cardId:'BG31_892',targetType:'none',targetPolicy:'self-discover-hand',resources:Object.freeze({gold:3,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'discover-choose-one-both'}),steps:Object.freeze(['play-from-hand','discover-current-offer','observe-both-effects-arrival']),random:true}),
  EBG_Spell_038: Object.freeze({cardId:'EBG_Spell_038',targetType:'live-board-or-tavern-minion',targetPolicy:'current-minion-type-refresh',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'refresh-typed-shop'}),
    steps:Object.freeze(['play-from-hand','select-current-minion','observe-new-shop']),random:true}),
  BG33_899: Object.freeze({cardId:'BG33_899',targetType:'friendly-board',targetPolicy:'sell-transfer-left-elemental',resources:{gold:0},effect:{kind:'sell-transfer-left-elemental'},steps:['cast-held-spell','sell-current-target','transfer-current-stats','observe-sale-and-stats'],random:false}),
  EBG_Spell_032: Object.freeze({cardId:'EBG_Spell_032',targetType:'friendly-board',targetPolicy:'sell-transfer-random-friendly',resources:{gold:4},effect:{kind:'sell-transfer-random-friendly'},steps:['cast-held-spell','sell-current-target','transfer-current-stats-to-random-friendly','observe-sale-and-stats'],random:true}),
  BG28_830: Object.freeze({cardId:'BG28_830',targetType:'none',targetPolicy:'random-shop-golden',resources:{gold:0},effect:{kind:'make-random-shop-golden'},steps:['cast-from-hand','observe-shop-form','replan'],random:true}),
  BG28_827: Object.freeze({cardId:'BG28_827',targetType:'none',targetPolicy:'self-free-refresh',resources:Object.freeze({gold:1,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'gain-free-refresh',amount:2}),steps:Object.freeze(['play-from-hand','observe-free-refresh-counter-and-quote']),random:false}),
  BG32_815: Object.freeze({cardId:'BG32_815',targetType:'live-board-or-tavern-minion',targetPolicy:'friendly-buff',
    resources:Object.freeze({gold:1,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats',attack:1,health:1,duration:'permanent',nativeTavernStats:'naga-repeat',allowTavernTarget:true}),
    random:false,steps:Object.freeze(['play-from-hand','select-current-minion','native-conditional-repeat','observe-growth-and-replan'])}),
  BG28_169: Object.freeze({cardId:'BG28_169',targetType:'friendly-board',targetPolicy:'all-friendly-native-repeat',
    resources:Object.freeze({gold:4,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats-all-friendly',attack:2,health:2,duration:'permanent',nativeTavernStats:'board-twice'}),
    random:false,steps:Object.freeze(['play-from-hand','native-two-board-applications','observe-growth-and-replan'])}),
  BG34_990: Object.freeze({cardId:'BG34_990',targetType:'friendly-board',targetPolicy:'all-friendly-native-repeat',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats-all-friendly',attack:3,health:2,duration:'permanent',nativeTavernStats:'golden-extra'}),
    random:false,steps:Object.freeze(['play-from-hand','native-board-and-golden-applications','observe-growth-and-replan'])}),
  BG35_922: Object.freeze({cardId:'BG35_922',targetType:'friendly-board',targetPolicy:'all-friendly-native-repeat',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats-all-friendly',attack:2,health:2,duration:'permanent',nativeTavernStats:'naga-extra'}),
    random:false,steps:Object.freeze(['play-from-hand','native-board-and-naga-applications','observe-growth-and-replan'])}),
  BG36_246: Object.freeze({cardId:'BG36_246',targetType:'friendly-board',targetPolicy:'all-friendly-native-repeat',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats-all-friendly',attack:3,health:2,duration:'permanent',nativeTavernStats:'dragon-shield'}),
    random:false,steps:Object.freeze(['play-from-hand','native-dragon-shield-repeats','observe-growth-and-replan'])}),
  BG36_884: Object.freeze({cardId:'BG36_884',targetType:'none',targetPolicy:'self-generate-hand',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'generate-known-hand-spells',cardId:'EBG_Spell_014',amount:3}),
    random:false,steps:Object.freeze(['play-from-hand','observe-known-spell-arrivals','replan-current-arrows'])}),
  BG37_894: Object.freeze({cardId:'BG37_894',targetType:'none',targetPolicy:'self-generate-hand',
    resources:Object.freeze({gold:3,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'generate-known-hand-spells',amount:4}),
    random:false,steps:Object.freeze(['play-from-hand','observe-known-spell-arrivals','replan'])}),
  BG36_883: Object.freeze({
    cardId: 'BG36_883',
    targetType: 'friendly-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0 }),
    // Winner's Bread gives +2/+3 immediately and another +4/+6 next turn
    // after a combat win. Rank targets by current board value; the delayed
    // conditional bonus is deliberately not counted as guaranteed value.
    effect: Object.freeze({
      kind: 'stats', attack: 2, health: 3, duration: 'permanent',
      conditionalNextTurn: { condition: 'win-next-combat', attack: 4, health: 6 },
    }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion', 'conditional-next-turn-buff']),
    coverage: 'installed-simulator-card-and-live-legal-targets-verified',
  }),
  BG36_371: Object.freeze({
    cardId:'BG36_371',targetType:'none',targetPolicy:'self-deity-stats',
    effect:Object.freeze({kind:'stats-deity',attack:7,health:7,duration:'permanent',ifDiscarded:'cast-twice'}),
    random:false,steps:Object.freeze(['play-from-hand','observe-current-deity-and-living-body']),
    coverage:'bound-frozen-primary; current slots and same shared cast/receipt chain',
  }),
  BG36_301t: Object.freeze({
    cardId: 'BG36_301t',
    targetType: 'friendly-board',
    targetPolicy: 'friendly-board-buff',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({
      kind: 'stats-all-friendly', attack: 1, health: 1, duration: 'this-game',
      ifDiscarded: 'cast-twice',
    }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'buff-all-friendly-minions']),
    coverage: 'current-reference-card-text-and-live-effect-verified',
  }),
  BG23_357: Object.freeze({
    cardId: 'BG23_357',
    targetType: 'friendly-demon',
    targetPolicy: 'friendly-demon-swallower',
    resources: Object.freeze({ gold: 0, shopSlots: 1, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'consume-tavern-minion', stats: 'permanent' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-demon', 'consume-tavern-minion']),
    coverage: 'installed-card-data-verified-policy-pending-live-confirmation',
  }),
  BG23_357_G: Object.freeze({
    cardId: 'BG23_357_G',
    targetType: 'friendly-demon', targetPolicy: 'friendly-demon-swallower',
    resources: Object.freeze({ gold: 0, shopSlots: 1, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'consume-tavern-minion', stats: 'permanent', multiplier: 2 }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-demon', 'consume-tavern-minion']),
    coverage: 'fixed-card-text; native-consume-model-retained; physical-live-unverified',
  }),
  BG28_607: Object.freeze({
    cardId:'BG28_607',targetType:'friendly-demon',targetPolicy:'friendly-board-demon-swallower',
    resources:Object.freeze({gold:4,shopSlots:3,boardSlots:0}),
    effect:Object.freeze({kind:'consume-tavern-minions',count:3,stats:'permanent',bonusKeywords:false}),
    random:true,steps:Object.freeze(['play-from-hand','select-friendly-demon','consume-three-random-tavern-minions']),
    coverage:'shared frozen consume primary and SDK stat callbacks; actual meals and recipient require receipt',
  }),
  BG36_880: Object.freeze({
    cardId: 'BG36_880',
    targetType: 'friendly-demon',
    targetPolicy: 'friendly-board-demon-swallower',
    resources: Object.freeze({ gold: 3, shopSlots: 2, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'consume-tavern-minions', count: 2,
      stats: 'permanent', bonusKeywords: true }),
    random: true,
    steps: Object.freeze(['play-from-hand', 'select-friendly-demon', 'consume-two-random-tavern-minions']),
    coverage: 'installed-card-text-and-live-legal-targets-verified-policy-pending-live-confirmation',
  }),
  BG28_503: Object.freeze({
    cardId: 'BG28_503',
    targetType: 'friendly-minion',
    targetPolicy: 'friendly-health-taunt',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats-and-keyword', attack: 0, health: 3, keyword: 'TAUNT', duration: 'permanent', parameterSlots:{attack:1,health:2} }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion']),
    coverage: 'installed-card-data-and-blizzard-card-text-verified-policy-pending-live-confirmation',
  }),
  BG28_507:Object.freeze({cardId:'BG28_507',targetType:'live-board-or-tavern-minion',targetPolicy:'friendly-buff',
    resources:Object.freeze({gold:4,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'stats-and-keyword',attack:0,health:0,keyword:'DIVINE_SHIELD',duration:'permanent',allowTavernTarget:true}),
    random:false,steps:Object.freeze(['play-from-hand','select-live-minion','grant-divine-shield']),
    coverage:'frozen-shield-only-primary-and-shared-cast-receipt'}),
  BG28_520: Object.freeze({
    cardId: 'BG28_520',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'friendly-buff-taunt-toggle',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats-and-toggle-keyword', attack: 1, health: 2, keyword: 'TAUNT', duration: 'permanent', allowTavernTarget:true, parameterSlots:{attack:1,health:2} }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion', 'give-stats-and-taunt-or-remove-taunt']),
    coverage: 'installed-card-snapshot-and-live-legal-targets-verified',
  }),
  BG31_880: Object.freeze({
    cardId: 'BG31_880',
    // The client often stays in its Choose One / target modal after the
    // scripted clicks. Do not spend gold on a spell we cannot finish casting.
    executionReady: false,
    targetType: 'friendly-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'choose-one-stats', duration: 'permanent' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'choose-one-buff', 'select-friendly-minion']),
    coverage: 'target-sequence-unreliable-in-live-games',
  }),
  BG27_084: Object.freeze({
    cardId: 'BG27_084',
    executionReady: true,
    targetType: 'live-beast',
    targetPolicy: 'choose-one-beast-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 1 }),
    effect: Object.freeze({ kind: 'choose-one-beast-buff', options: ['reborn-and-stats', 'windfury-and-attack'] }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'choose-one-buff', 'select-friendly-beast']),
    coverage: 'current held source, actual branch and Beast target; shared native primary and receipts',
  }),
  BG27_084_G: Object.freeze({
    cardId: 'BG27_084_G',
    executionReady: true,
    targetType: 'live-beast',
    targetPolicy: 'choose-one-beast-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 1 }),
    effect: Object.freeze({ kind: 'choose-one-beast-buff', options: ['reborn-and-stats', 'windfury-and-attack'] }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'choose-one-buff', 'select-friendly-beast']),
    coverage: 'current held source, actual branch and Beast target; golden deployment reward remains observed',
  }),
  BG36_201: Object.freeze({
    cardId: 'BG36_201',
    activationOnly: true,
    // The shop-target executor and conservative bait transition are modeled;
    // the actual attack/deathrattle sequence still needs a live receipt.
    executionReady: true,
    targetType: 'tavern-card',
    targetPolicy: 'replace-with-bait-and-attack',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'bait-attack', golden: false }),
    random: false,
    steps: Object.freeze(['activate-board-minion', 'select-tavern-card', 'leftmost-beast-attacks-bait']),
    coverage: 'installed-card-text-and-shop-target-unit-verified-live-pending',
  }),
  BG36_201_G: Object.freeze({
    cardId: 'BG36_201_G',
    activationOnly: true,
    executionReady: true,
    targetType: 'tavern-card',
    targetPolicy: 'replace-with-bait-and-attack',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'bait-attack', golden: true }),
    random: false,
    steps: Object.freeze(['activate-board-minion', 'select-tavern-card', 'leftmost-beast-attacks-bait']),
    coverage: 'installed-card-text-and-shop-target-unit-verified-live-pending',
  }),
  BG36_099: Object.freeze({
    cardId: 'BG36_099',
    activationOnly: true,
    // The activation discards a chosen hand card and remains disabled until
    // its target and resulting Deity growth are modeled. Ordinary purchase
    // and play of the minion body can be evaluated separately.
    executionReady: false,
    targetType: 'friendly-hand-card',
    targetPolicy: 'discard-for-deity-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0, handSlots: 0 }),
    effect: Object.freeze({ kind: 'deity-stats', attack: 2, health: 2 }),
    random: false,
    steps: Object.freeze(['activate-board-minion', 'select-hand-card', 'discard', 'buff-deity']),
    coverage: 'installed-card-text-and-live-target-option-verified-execution-pending',
  }),
  BG36_099_G: Object.freeze({
    cardId: 'BG36_099_G',
    activationOnly: true,
    executionReady: false,
    targetType: 'friendly-hand-card',
    targetPolicy: 'discard-for-deity-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0, handSlots: 0 }),
    effect: Object.freeze({ kind: 'deity-stats', attack: 4, health: 4 }),
    random: false,
    steps: Object.freeze(['activate-board-minion', 'select-hand-card', 'discard', 'buff-deity']),
    coverage: 'installed-card-text-and-live-target-option-verified-execution-pending',
  }),
  BG36_312: Object.freeze({
    cardId: 'BG36_312',
    activationOnly: true,
    // The targeted discard action now has a live-option profile and preserves
    // playable spells, triples, and composition pieces before selecting junk.
    executionReady: true,
    targetType: 'friendly-hand-card',
    targetPolicy: 'discard-for-random-aberration',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0, handSlots: 0 }),
    effect: Object.freeze({ kind: 'generate-aberration', count: 1 }),
    random: true,
    steps: Object.freeze(['activate-board-minion', 'select-hand-card', 'discard', 'add-random-aberration']),
    coverage: 'installed-card-text-manual-target-sendoption-and-offline-policy',
  }),
  BG36_312_G: Object.freeze({
    cardId: 'BG36_312_G',
    activationOnly: true,
    executionReady: true,
    targetType: 'friendly-hand-card',
    targetPolicy: 'discard-for-random-aberration',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0, handSlots: 1 }),
    effect: Object.freeze({ kind: 'generate-aberration', count: 2 }),
    random: true,
    steps: Object.freeze(['activate-board-minion', 'select-hand-card', 'discard', 'add-two-random-aberrations']),
    coverage: 'installed-card-text-and-live-target-option-verified-execution-pending',
  }),
  BG28_886: Object.freeze({
    cardId:'BG28_886',targetType:'none',targetPolicy:'current-shop-minions',resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),
    effect:Object.freeze({kind:'persistent-all-shop-stats',attack:2,health:2,duration:'permanent',resourceDuration:'match',parameterSlots:{attack:1,health:2}}),
    random:false,steps:Object.freeze(['play-from-hand','buff-current-and-future-shop']),coverage:'bound-current-shop-and-persistent-installation'}),
  BG35_912: Object.freeze({
    cardId: 'BG35_912',
    targetType: 'minion-with-single-tribe',
    targetPolicy: 'tribe-tavern-buff',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'persistent-shop-race-stats', attack: 3, health: 3, duration: 'permanent',resourceDuration:'match' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-minion-tribe']),
    coverage: 'installed-card-data-verified-policy-pending-live-confirmation',
  }),
  BG28_845: Object.freeze({
    cardId: 'BG28_845',
    targetType: 'minion-with-single-tribe',
    targetPolicy: 'tribe-current-minions-buff',
    resources: Object.freeze({ gold: 2, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'tribe-current-minions-stats', attack: 2, health: 1, duration: 'permanent', parameterSlots:{attack:1,health:2} }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-minion-tribe', 'buff-minions-of-that-tribe']),
    coverage: 'same-version-primary-attachments-current-board-and-shop; native-and-multi-race-and-hand-aura-unverified',
  }),
  BG30_804: Object.freeze({
    cardId: 'BG30_804',
    targetType: 'live-board-or-tavern-minion',
    targetPolicy: 'stable-evolution-current-target',
    resources: Object.freeze({ gold: 1, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'evolve-preserve-stats', tierGain: 1, randomResult: true }),
    random: true,
    steps: Object.freeze(['play-from-hand', 'select-legal-board-or-tavern-minion', 'verify-transformation', 'replan']),
    coverage: 'fixed-card-text-live-board-or-shop-target-and-source-bound-transformation',
  }),
  // ── 手中的已知效果酒馆法术（2026-10-23） ───────────────────────────────────
  // 这四张原来不在表里，也不满足"纯 +A/+B"派生条件，于是手牌候选直接消失。
  // 现在逐张绑定冻结 DBF/type/正文，效果参数一律读实时槽位或真实规则源。
  BG36_303: Object.freeze({
    cardId: 'BG36_303', targetType: 'none', targetPolicy: 'self-gain-gold',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'gain-gold', amount: 2, timing: 'immediate' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'observe-gold-and-hand']),
    coverage: 'bound-frozen-cast-two-gold; discard-cap-investment-is-separate; live-cast-pending',
  }),
  BG28_571: Object.freeze({
    cardId: 'BG28_571', targetType: 'none', targetPolicy: 'self-gain-gold',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    // 购买本牌按生命值计价（health-purchase 已按 BACON_COSTS_HEALTH_TO_BUY=1 处理），
    // 从手里打出时不再付一次金币，也不付生命。
    effect: Object.freeze({ kind: 'gain-gold', amount: 1, timing: 'immediate', purchasePayment: 'health' }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'observe-gold-and-hand']),
    coverage: 'frozen-text-and-live-cast; purchase-cost-is-health-not-gold',
  }),
  BGS_Treasures_015: Object.freeze({
    cardId: 'BGS_Treasures_015', targetType: 'friendly-minion', targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    // 印刷 +{0}攻击力，实时槽位 TAG_SCRIPT_DATA_NUM_1=10；圣盾是关键词，不是身材。
    effect: Object.freeze({ kind: 'stats-and-keyword', health: 0, keyword: 'DIVINE_SHIELD',
      duration: 'permanent', attackSlot: 1, parameterSlots: Object.freeze({ attack: 1 }) }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion', 'grant-attack-and-divine-shield']),
    coverage: 'frozen-text-and-live-attack-slot; divine-shield-keyword-only',
  }),
  BG28_883:Object.freeze({cardId:'BG28_883',targetType:'friendly-minion',targetPolicy:'friendly-current-battlecry-replay',
    resources:Object.freeze({gold:3,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'replay-battlecry'}),
    steps:Object.freeze(['play-from-hand','trigger-friendly-battlecry','observe-actual-results'])}),
  BG31_891:Object.freeze({cardId:'BG31_891',targetType:'none',targetPolicy:'self-random-shop-steal',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'steal-random-tavern-minion',race:'PIRATE'}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-effect','replan-current-shop-and-hand'])}),
  BG28_512:Object.freeze({cardId:'BG28_512',targetType:'none',targetPolicy:'self-random-shop-steal',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'steal-random-tavern-minion'}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-effect','replan-current-shop-and-hand'])}),
  BG28_849:Object.freeze({cardId:'BG28_849',targetType:'none',targetPolicy:'self-shop-to-spells',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'refresh-tavern-to-spells'}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-effect','replan-current-shop-and-hand'])}),
  BG28_601:Object.freeze({cardId:'BG28_601',targetType:'none',targetPolicy:'self-generate-hand',
    resources:Object.freeze({gold:4,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'generate-random-hand-supply',resourceKind:'murloc-pair',amount:2}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-attributed-random-murloc-and-copy','replan-observed-hand'])}),
  BG28_606:Object.freeze({cardId:'BG28_606',targetType:'none',targetPolicy:'self-generate-hand',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'generate-random-hand-supply',resourceKind:'spellcraft-spells',amount:3}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-attributed-spellcraft-arrivals','replan-observed-hand'])}),
  EBG_Spell_037:Object.freeze({cardId:'EBG_Spell_037',targetType:'none',targetPolicy:'self-discover-hero-power',
    resources:Object.freeze({gold:3,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'discover-hero-power'}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-hero-power-offer','select-observed-hero-power','observe-power-replacement-and-replan'])}),
  BG34_888: Object.freeze({cardId:'BG34_888',targetType:'none',targetPolicy:'self-discover-hand',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'discover-minion',destination:'hand',race:'UNDEAD',sameTurnPlayDeath:true}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-discover-offer','select-observed-minion','observe-arrival-and-replan'])}),
  BG28_882: Object.freeze({cardId:'BG28_882' ,targetType:'none',targetPolicy:'self-discover-hand',
    resources:Object.freeze({gold:3,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'discover-minion',destination:'hand',filter:"deathrattle"}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-discover-offer','select-observed-minion','observe-arrival-and-replan'])}),
  BG28_GIL_836: Object.freeze({cardId:'BG28_GIL_836',targetType:'none',targetPolicy:'self-discover-hand',
    resources:Object.freeze({gold:3,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'discover-minion',destination:'hand',filter:"battlecry"}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-discover-offer','select-observed-minion','observe-arrival-and-replan'])}),
  BG33_101: Object.freeze({cardId:'BG33_101',targetType:'none',targetPolicy:'self-discover-hand',
    resources:Object.freeze({gold:3,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'discover-minion',destination:'hand',fixedTier:1}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-discover-offer','select-observed-minion','observe-arrival-and-replan'])}),
  BG34_Treasure_919: Object.freeze({cardId:'BG34_Treasure_919',targetType:'none',targetPolicy:'self-discover-hand',
    resources:Object.freeze({gold:2,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'discover-minion',destination:'hand',fixedTier:7,discoveriesPerCast:2}),
    steps:Object.freeze(['cast-held-spell','choose-observed-tier-seven-minions','observe-arrivals','replan'])}),
  BG31_896: Object.freeze({cardId:'BG31_896',targetType:'none',targetPolicy:'self-discover-hand',
    resources:Object.freeze({gold:5,shopSlots:0,boardSlots:0}),effect:Object.freeze({kind:'discover-minion',destination:'hand',fixedTier:7}),
    random:true,steps:Object.freeze(['play-from-hand','observe-source-discover-offer','select-observed-minion','observe-arrival-and-replan'])}),
  TB_BaconShop_Triples_01: Object.freeze({
    cardId: 'TB_BaconShop_Triples_01', targetType: 'none', targetPolicy: 'self-discover-tier-minion',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    // 发现等级来自本牌的实时脚本槽（实测 226 t13：TAG_SCRIPT_DATA_NUM_1=3），
    // 不是当前酒馆等级，也不能用 tier+1 顶替。
    effect: Object.freeze({ kind: 'discover-current-tier-minion', destination: 'hand',
      tierSlot: 1 }),
    random: true,
    steps: Object.freeze(['play-from-hand', 'observe-discover-offer', 'choose-current-offer']),
    coverage: 'frozen-text-and-live-tier-slot; offer-identities-unknown-until-choice',
  }),
  BGS_Treasures_039: Object.freeze({
    cardId: 'BGS_Treasures_039', targetType: 'none', targetPolicy: 'self-steal-whole-shop',
    resources: Object.freeze({ gold: 0, shopSlots: 0, boardSlots: 0 }),
    // 已知前缀：当前酒馆的牌进入手牌；随后刷新出的新酒馆内容未知。
    effect: Object.freeze({ kind: 'steal-whole-tavern', destination: 'hand', thenRefresh: true }),
    random: true,
    steps: Object.freeze(['play-from-hand', 'observe-hand-and-shop', 'replan-with-fresh-options']),
    coverage: 'known-prefix-current-shop-to-hand; refreshed-shop-unknown',
  }),
});

const SNAPSHOT_EFFECT_PROFILES = new WeakMap();

function registeredEffectProfile(cardId, cards = null) {
  if (cardId === 'BG37_Giant_889') {
    const card = cards?.getCard?.(cardId, false);
    const fixed = seasonCardData(SEASON_15_BUILD).catalog.records[cardId];
    if (card?.clientBuild !== SEASON_15_BUILD || card.dbfId !== fixed.identity.dbfId
      || card.type !== 'Battleground_spell' || card.set !== 'Battlegrounds'
      || card.cost !== fixed.printed.cost || card.text !== fixed.printed.text
      || card.battlegroundsTimewarpCard !== 1 || !card.otherTags?.includes('TARGETS_MINION')) return null;
    const keywords = require('./current-bonus-keywords').keysForBuild(card.clientBuild);
    return {
      cardId, requiresSnapshotModel: true, currentPrimaryDefinitionBound: true,
      targetType: 'live-board-or-tavern-minion', targetPolicy: 'friendly-buff',
      resources: { gold: 0, shopSlots: 0, boardSlots: 0 },
      effect: { kind: 'stats', attack: 0, health: 0, duration: 'permanent',
        keyword: keywords[0], keywords, nativeKeywordPrimary: true, nativeKeywordSource: true, allowTavernTarget: true },
      random: false, steps: ['play-from-hand', 'select-minion'],
      coverage: 'card-snapshot-derived-simple-targeted-buff',
    };
  }
  if(cardId==='BG23_HERO_303p2')return {...EFFECT_PROFILES[cardId],
    executionReady:require('../brain/holmes-guess').definition(cards?.getCard?.(cardId,false))};
  if(['BG27_084','BG27_084_G'].includes(cardId))return {...EFFECT_PROFILES[cardId],
    executionReady:require('../brain/beast-choice').definitionMatches(cardId,id=>cards?.getCard?.(id,false))};
  if(cardId==='BG25_HERO_100p')return {...EFFECT_PROFILES[cardId],
    executionReady:require('../brain/putricide-construction').definition(cards?.getCard?.(cardId,false))};
  const combatDamage=require('../brain/hero-current-stats').COMBAT_DAMAGE[cardId];
  if(combatDamage){
    const c=cards?.getCard?.(cardId,false),f=_modCardCatalog.records[cardId];
    return {cardId,mode:'activated',targetType:'none',targetPolicy:'self-combat-damage',
      resources:{gold:f.printed.cost},effect:{kind:'combat-damage',timing:'next-combat',...combatDamage},
      executionReady:c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Hero_power'&&c.set==='Battlegrounds'
        &&c.text===(f.printed.templateText??f.printed.text),
      coverage:'current source use and fixed SDK combat effect; no recruit buff or generic combat utility prior'};
  }
  if(cardId!=='BG20_GEM'&&require('./blood-gem-family').isGem(cardId))return {
    ...EFFECT_PROFILES.BG20_GEM,cardId,executionReady:require('./blood-gem-family').definitionBound(cards?.getCard?.(cardId,false))};
  if(['TB_BaconShop_HP_084','BG28_612'].includes(cardId))return require('../brain/hero-random-exchange').profile(cards,cardId);
  const deferred=require('../brain/deferred-gold-primary').profile(cardId,cards);if(deferred)return deferred;
  if(cardId==='BG26_813t'){
    const c=cards?.getCard?.(cardId,false),f=_modCardCatalog.records[cardId];
    return {...EFFECT_PROFILES.BG26_813t,executionReady:c?.id===cardId&&c.dbfId===98914
      &&c.set==='Battlegrounds'&&c.type==='Battleground_spell'&&c.cost===0
      &&c.text===(f.printed.templateText??f.printed.text)&&c.otherTags?.includes('TARGETS_FRIENDLY_MINION')};
  }
  if(cardId==='BG25_044t'){
    const c=cards?.getCard?.(cardId,false),f=_modCardCatalog.records[cardId];
    return {...EFFECT_PROFILES.BG24_Reward_719t,cardId,coverage:'fixed spellcraft source, current legal Pirate/Naga target excluding Greta',
      executionReady:c?.id===cardId&&c.dbfId===96866&&c.type==='Spell'&&c.set==='Battlegrounds'
        &&String(c.text||'').replace(/<[^>]*>|\s/g,'')===String(f.printed.templateText).replace(/<[^>]*>|\s/g,'')};
  }
  if(cardId==='BG25_HERO_103p'){
    const c=cards?.getCard?.(cardId,false),f=_modCardCatalog.records[cardId];
    return {cardId,mode:'activated',targetType:'friendly-minion',targetPolicy:'friendly-combat-marker',
      resources:{gold:0,shopSlots:0,boardSlots:0},effect:{kind:'scheduled-friendly-resummon',marker:'BG25_HERO_103pe',timing:'combat-start'},
      steps:['activate-hero-power','select-friendly-minion','observe-attached-combat-marker','fixed-SDK-combat-start-and-space-available-resummon'],
      executionReady:c?.id===cardId&&c.dbfId===98728&&c.type==='Hero_power'&&c.set==='Battlegrounds'
        &&String(c.text||'').replace(/<[^>]*>|\s/g,'')===String(f.printed.templateText).replace(/<[^>]*>|\s/g,'')};
  }
  const generationDbf={BG20_HERO_103p:71459,BG28_HERO_801p:110472,BG36_HERO_002p:134505,TB_BaconShop_HP_072:62243,TB_BaconShop_HP_085:64401}[cardId];
  if(generationDbf){
    const c=cards?.getCard?.(cardId,false),f=_modCardCatalog.records[cardId];
    return {...EFFECT_PROFILES[cardId],mode:'activated',executionReady:c?.id===cardId&&c.dbfId===generationDbf
      &&c.type==='Hero_power'&&c.set==='Battlegrounds'
      &&String(c.text||'').replace(/<[^>]*>|\s/g,'')===String(f.printed.templateText).replace(/<[^>]*>|\s/g,'')};
  }
  if(cardId==='TB_BaconShop_HP_702t'){
    const c=cards?.getCard?.(cardId,false),p=EFFECT_PROFILES[cardId];
    return {...p,mode:'activated',executionReady:c?.id===cardId&&c.dbfId===122959&&c.type==='Hero_power'
      &&c.set==='Battlegrounds'&&String(c.text||'').replace(/<[^>]*>|\s/g,'')==='消灭一个友方亡灵以随机获取一张亡灵牌。（等级2时解锁。）'};
  }
  if(cardId==='TB_BaconShop_HP_011'){
    const c=cards?.getCard?.(cardId,false);
    return {cardId,mode:'activated',targetType:'tavern-minion',targetPolicy:'current-shop-discover-replacement',
      resources:{gold:1},effect:{kind:'discover-higher-tier-shop-replacement'},random:true,
      steps:['activate-hero-power','select-current-shop-minion','choose-actual-offer','observe-shop-replacement'],
      executionReady:c?.id===cardId&&c.dbfId===57555&&c.type==='Hero_power'&&c.set==='Battlegrounds'
        &&String(c.text||'').replace(/<[^>]*>|\s/g,'')==='选择酒馆中的一个随从，另选一个更高等级的随从将其替换。'};
  }
  // A stage is a data binding of the shared discovery family, never inherited
  // execution permission from Azshara's passive base power.
  if(cardId==='BG22_HERO_007p2'){
    const c=cards?.getCard?.(cardId,false),profile=tribeDiscoverProfile(cardId,'NAGA',1);
    return {...profile,executionReady:c?.id===cardId&&c.dbfId===80007&&c.type==='Hero_power'
      &&c.set==='Battlegrounds'&&c.cost===1&&String(c.text||'').replace(/<[^>]*>|\s/g,'')==='发现一张纳迦牌。'};
  }
  if(cardId==='BG22_HERO_001p')return {cardId,mode:'activated',targetType:'none',targetPolicy:'self-invocation-choice',
    effect:{kind:'choose-combat-invocation'},resources:{gold:0},duration:'next-combat',
    executionReady:require('../brain/invocation-choice').definition(cardId,cards?.getCard?.(cardId,false))};
  if(cardId==='BG21_HERO_020p')return {cardId,mode:'activated',targetType:'minion',targetPolicy:'current-pot-target',
    effect:{kind:'pot-minion-progress'},resources:{gold:0},duration:'phase-specific',
    executionReady:require('../brain/cookie-pot').definition(cards?.getCard?.(cardId,false))};
  if(cardId==='BG36_HERO_000p')return {cardId,mode:'activated',targetType:'card',targetPolicy:'current-hand-discard',
    effect:{kind:'generate-aberration',amount:1},resources:{gold:1},duration:'instant',
    executionReady:require('../brain/aberration-payout').definitionBound(cardId,id=>cards?.getCard?.(id,false))};
  if(require('../brain/stat-assignment-primary').IDS.has(cardId))return require('../brain/stat-assignment-primary').profile(cardId,cards);
  if(cardId==='TB_BaconShop_HP_022')return {...EFFECT_PROFILES[cardId],
    executionReady:require('../brain/battlecry-replay-actor').heroDefinitionMatches(cards?.getCard?.(cardId,false))};
  if(cardId==='BG31_HERO_003p')return {...EFFECT_PROFILES[cardId],
    executionReady:require('../brain/nobundo-spell-copy').definitionMatches(cards?.getCard?.(cardId,false))};
  const passiveSoloPowers={
    TB_BaconShop_HP_009:{dbfId:57561,mode:'triggered',kind:'passive-upgrade-discount'},
    BG35_Anomaly_002t:{dbfId:132432,mode:'choice',kind:'anomaly-turnly-trinket-swap'},
    BG35_Anomaly_007t:{dbfId:131645,mode:'triggered',kind:'anomaly-lesser-trinket-copy'},
    BG35_Anomaly_008t:{dbfId:131647,mode:'triggered',kind:'anomaly-greater-trinket-copy'},
  };
  if(Object.hasOwn(passiveSoloPowers,cardId)){
    const spec=passiveSoloPowers[cardId],c=cards?.getCard?.(cardId,false),f=_modCardCatalog.records[cardId];
    const clean=s=>String(s||'').replace(/<[^>]*>|\s/g,'');
    const ready=Boolean(c&&c.id===cardId&&c.dbfId===spec.dbfId&&String(c.type||'').toUpperCase()==='HERO_POWER'
      &&String(c.set||'').toUpperCase()==='BATTLEGROUNDS'&&f&&clean(c.text)===clean(f.printed.templateText??f.printed.text));
    return {cardId,mode:spec.mode,targetType:'none',effect:{kind:spec.kind},executionReady:ready};
  }
  // 这四张新入口必须在**所有**消费者里保持同一条定义绑定：
  // 没有卡库、卡号/dbfId/type/set/正文任一不符，就明确不可执行。
  const handKnown = HAND_KNOWN_SPELL_BINDINGS[cardId];
  if(cardId==='BG27_Reward_504t')return require('../brain/minion-evolution').profile(cards);
  if(cardId==='BG30_MagicItem_416t')return require('../brain/minion-evolution').chosenProfile(cards);
  if (handKnown) {
    const card = cardId==='BG37_894'?seasonCardData(SEASON_15_BUILD).card(cardId):cards?.getCard?.(cardId, false);
    const spec = handKnownSpellBinding(cardId,card);
    const mismatch = !card ? 'card-library' : card.id !== cardId ? 'card-id'
      : card.dbfId !== spec.dbfId ? 'dbf-id' : card.type !== spec.type ? 'card-type'
      : card.set !== spec.set ? 'card-set' : card.text !== spec.text ? 'card-text'
      : spec.cost!=null&&card.cost!==spec.cost ? 'card-cost' : null;
    if (mismatch) return { ...EFFECT_PROFILES[cardId], executionReady: false,
      blockedReason: 'hand-known-spell-definition-unbound', missingFields: [mismatch] };
    return { ...EFFECT_PROFILES[cardId], executionReady: true,
      ...(['BG28_507','BG28_604'].includes(cardId)?{resources:{...EFFECT_PROFILES[cardId].resources,gold:card.cost}}:{}),
      coverage: 'bound-frozen-definition-and-live-parameters' };
  }
  if(_reqCurrentSpellcraft().IDS.has(cardId))return _reqCurrentSpellcraft().profile(cardId,cards);
  if(cardId==='BG31_819')return {cardId,targetType:'none',targetPolicy:'self-generate-hand',resources:{gold:0,shopSlots:0,boardSlots:0},
    effect:{kind:'generate-baller-pair',duration:'immediate'},steps:['cast-held-spell','observe-generated-minions','replan'],
    executionReady:_reqBrainMinionAcquisitionNative().definitionMatches(cardId,cards?.getCard?.(cardId,false))};
  if(_reqBrainMinionAcquisitionNative().configs[cardId]?.mode==='tier-generate')return _reqBrainMinionAcquisitionNative().tierProfile(cardId,cards);
  if(['BG28_504','BG28_518','BG28_521','BG33_814'].includes(cardId))return {...EFFECT_PROFILES[cardId],
    executionReady:_reqBrainMinionAcquisitionNative().definitionMatches(cardId,cards?.getCard?.(cardId,false))};
  if(cardId==='BG28_845')return {...EFFECT_PROFILES[cardId],
    executionReady:require('../brain/nature-blessing').definitionMatches(cards?.getCard?.(cardId,false))};
  // Current primary amounts come from the concrete HAND source. Printed
  // defaults are usable only after their complete definition is bound.
  const primary=require('../brain/tavern-spell-primary');
  const currentPrimary=primary.IDS.has(cardId)?cards?.getCard?.(cardId,false):null;
  const invocation=primary.INVOCATIONS[cardId];
  if(invocation){
    const bound=primary.primaryDefinitionMatches(cardId,primary.invocationCard({clientBuild:SEASON_15_BUILD},cardId));
    return {cardId,targetType:'live-board-or-tavern-minion',targetPolicy:'friendly-buff',
      resources:{gold:1,shopSlots:0,boardSlots:0},currentInvocation:true,executionReady:bound,currentPrimaryDefinitionBound:bound,
      effect:{kind:'stats',attack:invocation.printedSlots[0],health:invocation.printedSlots[1],
        parameterSlots:{attack:1,health:2},allowTavernTarget:true,duration:'permanent',nativeCurrentStats:true,elementalInvocation:true,
        conditionalKeyword:{race:'ELEMENTAL',keyword:invocation.keyword,duration:'until-next-turn'}},
      steps:['play-from-hand','select-minion','observe-current-effect'],
      coverage:'current-tavern-primary-conditional-keyword; natural expiry unobserved'};
  }
  if(currentPrimary?.dbfId!=null&&cardId!=='EBG_Spell_014'){
    const registered=EFFECT_PROFILES[cardId];
    if(!primary.primaryDefinitionMatches(cardId,currentPrimary)||!Number.isSafeInteger(currentPrimary.cost)||currentPrimary.cost<0)
      return {...registered,executionReady:false};
    return {...registered,currentPrimaryDefinitionBound:true,resources:{...registered.resources,gold:currentPrimary.cost},
      ...(['BG28_825','BG28_503'].includes(cardId)?{targetType:'live-board-or-tavern-minion',targetPolicy:'friendly-buff'}:{}),
      effect:{...registered.effect,duration:'permanent',
      ...(['BG28_825','BG28_503'].includes(cardId)?{nativeKeywordPrimary:true,keywords:['TAUNT'],allowTavernTarget:true}:{}),
      ...(['BG28_885','BG35_911'].includes(cardId)?{}:{parameterSlots:{attack:1,health:2}}),scalesWithTavernSpellBuff:false},
      coverage:'bound-current-primary-definition-and-observed-source-slots'};
  }
  if (cardId === 'BG28_698' && cards) {
    const text = String(cards.getCard?.(cardId, false)?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    const count = text.match(/^(?:本牌)?对(?:一个|1个)随从使用([23])张鲜血宝石(?:，并使其偷取相邻随从的所有鲜血宝石。|。偷取相邻随从的所有鲜血宝石。)$/);
    if (count && text.includes('相邻随从') && text.includes('所有鲜血宝石')) {
      const gems = Number(count[1]);
      return { ...EFFECT_PROFILES[cardId], targetType:'live-board-or-tavern-minion',
        effect: { ...EFFECT_PROFILES[cardId].effect,
        attack: gems, health: gems }, coverage: 'snapshot-card-text-gem-count' };
    }
    return {...EFFECT_PROFILES[cardId],executionReady:false};
  }
  if (cardId === 'BG36_624' && cards) {
    const current=cards.getCard?.(cardId,false);
    const text=String(current?.text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
    if(current?.set!=='Battlegrounds' || current.type!=='Battleground_spell'
      || text!=='使一个随从获得+{0}/+{1}。'
      || current.tags?.TAG_SCRIPT_DATA_NUM_1!==4 || current.tags?.TAG_SCRIPT_DATA_NUM_2!==8
      || !Number.isInteger(current.cost) || current.cost<0
      || !current.otherTags?.includes('TARGETS_MINION')) return {...EFFECT_PROFILES[cardId],executionReady:false};
    return {...EFFECT_PROFILES[cardId],resources:{...EFFECT_PROFILES[cardId].resources,gold:current.cost},
      effect:{...EFFECT_PROFILES[cardId].effect,parameterSlots:{attack:1,health:2}},
      coverage:'snapshot-complete-text-stats-and-price'};
  }
  if (cardId === 'BG35_MagicItem_817t') {
    const card = cards?.getCard?.(cardId, false);
    const text = String(card?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    return { ...EFFECT_PROFILES[cardId], executionReady: card?.set === 'Battlegrounds'
      && card.type === 'Spell' && card.cost === 0 && card.otherTags?.includes('TARGETS_MINION')
      && text === '选择一个等级3或以下的随从，获取一张该随从的原始版复制。' };
  }
  if (cardId === 'BGS_Treasures_026') {
    const card = cards?.getCard?.(cardId, false);
    const text = String(card?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    return { ...EFFECT_PROFILES[cardId], executionReady: card?.set === 'Battlegrounds'
      && card.type === 'Spell' && card.cost === 0
      && (card.battlegroundsDarkmoonPrizeTurn===2||card.tags?.BATTLEGROUNDS_DARKMOON_PRIZE_TURN===2
        ||card.mechanics?.includes('IS_DARKMOON_PRIZE'))
      && card.otherTags?.includes('TARGETS_FRIENDLY_MINION')
      && text === '使一个友方随从获得嘲讽，然后使其生命值翻倍。' };
  }
  if (cardId === 'TB_BaconShop_HP_052') {
    const card = cards?.getCard?.(cardId, false);
    const text = String(card?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    return { ...EFFECT_PROFILES[cardId], executionReady: card?.set === 'Battlegrounds'
      && card.type === 'Hero_power' && (card.cost == null || card.cost === 0)
      && text === '将一张牌随机替换为一张等级相同的牌。（每回合可使用两次。）' };
  }
  if (cardId === 'BG24_Reward_719t') {
    const card = cards?.getCard?.(cardId, false);
    const ready = card?.set === 'Battlegrounds' && card.type === 'Spell' && card.cost === 0
      && card.spellSchool === 'SPELLCRAFT' && card.otherTags?.includes('TARGETS_FRIENDLY_MINION')
      && String(card.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '') === '直到下回合，使一个友方随从变为金色。';
    return { ...EFFECT_PROFILES.BG24_Reward_719t, executionReady: !!ready };
  }
  if (cardId === 'BG28_168') {
    const current = cards?.getCard?.(cardId, false);
    const registered = EFFECT_PROFILES[cardId];
    if (current?.set !== 'Battlegrounds' || current.type !== 'Battleground_spell'
      || current.spellSchool !== 'TAVERN'
      || String(current.text || '').replace(/\s/g, '') !== '使你的随从获得+{0}/+{1}。'
      || current.tags?.TAG_SCRIPT_DATA_NUM_1 !== 1 || current.tags?.TAG_SCRIPT_DATA_NUM_2 !== 1)
      return { ...registered, executionReady: false };
    return registered;
  }
  if(require('../brain/minion-copy').IDS.has(cardId)){
    const current=cards?.getCard?.(cardId,false);
    const text=String(current?.text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
    const ready=current?.set==='Battlegrounds'&&current?.type==='Minion'
      &&text==='战吼：选择一个随从，成为它的复制。'
      &&current.mechanics?.includes('BATTLECRY')&&current.otherTags?.includes('TARGETS_MINION');
    return {...EFFECT_PROFILES[cardId],executionReady:!!ready};
  }
  if (cardId === 'BG20_HERO_283p') {
    const current = cards?.getCard?.(cardId, false);
    if (current?.dbfId !== 75703 || current?.type !== 'Hero_power'
      || !String(current?.text || '').includes('选择一条新航线'))
      return { ...EFFECT_PROFILES.BG20_HERO_283p, executionReady: false };
    return EFFECT_PROFILES.BG20_HERO_283p;
  }
  if (cardId === 'BG28_500') {
    const current = cards?.getCard?.(cardId, false);
    if (current?.set !== 'Battlegrounds' || current?.type !== 'Battleground_spell'
      || current?.isBaconPool !== true || current?.cost !== 3
      || String(current?.text || '').replace(/\s/g, '') !== '将你的护甲值变为5点。')
      return { ...EFFECT_PROFILES.BG28_500, executionReady: false };
    return EFFECT_PROFILES.BG28_500;
  }
  if(cardId==='BG28_825'){
    const current=cards?.getCard?.(cardId,false);
    const text=String(current?.text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
    if(current?.set!=='Battlegrounds'||current?.type!=='Battleground_spell'
      ||text!=='使一个随从获得+{0}/+{1}和嘲讽。'
      ||current.tags?.TAG_SCRIPT_DATA_NUM_1!==7||current.tags?.TAG_SCRIPT_DATA_NUM_2!==7
      ||!current.otherTags?.includes('TARGETS_MINION'))return {...EFFECT_PROFILES.BG28_825,executionReady:false};
    return EFFECT_PROFILES.BG28_825;
  }
  const registered = EFFECT_PROFILES[cardId];
  if(RAT_KING_FORMS[cardId]){
    const [dbf,label]=RAT_KING_FORMS[cardId],c=cards?.getCard?.(cardId,false),
      text=String(c?.text||'').replace(/<[^>]*>|\s/g,'');
    if(c?.id!==cardId||c.dbfId!==dbf||c.set!=='Battlegrounds'||c.type!=='Hero_power'
      ||c.cost!==2||text!==`发现一张${label}。每回合切换类型。`)
      return {...registered,executionReady:false};
  }
  const simpleHeroPowerTexts = {
    BG20_HERO_101p: '选择酒馆中的一个随从，将其属性值变为2并置入你的手牌。',
    TB_BaconShop_HP_077: '刷新酒馆，使其中的随从变为你上一个对手战队随从的原始版复制。',
    TB_BaconShop_HP_103: '战斗开始时：召唤并获取一个你当前等级的随机随从。',
    // 客户端用 @ 占位（正文是「重复@次」），因此期望值按原文写，不做归一化。
    TB_BaconShop_HP_104: '在回合结束时，使一个友方随从获得+1/+1。重复@次。（每回合都会提升！）',
    BG32_HERO_001p: '你的铸币上限提高1枚。',
    TB_BaconShop_HP_049: '偷取酒馆中的一张牌。受到2点伤害。',
    // 客户端把同一段文本用 @ 重复拼接，机制未变；按 C 口径写全文，不做截断。
    BG21_HERO_000p: '随机使{2}个友方随从获得+{0}/+{1}。被动：在每场战斗后，选择一项提升。@随机使{2}个友方随从获得+{0}/+{1}。被动：在每场战斗后，选择一项提升。',
    BG23_HERO_305p: '偷取酒馆中的所有牌。每个回合，你的下一个英雄技能消耗的铸币减少（1）枚。',
    // 客户端把两个变体用 @ 拼成一条文本（第二个变体多一句「时空扭曲随从除外」）。
    // 按 C 口径：允许列出多个可接受原文，但每一条都必须逐字相等。
    BG31_HERO_005p: ['每局对战限一次。召唤一个友方随从的一个完全相同的复制。@每局对战限一次。召唤一个友方随从的一个完全相同的复制。（时空扭曲随从除外。）',
      '每局对战限一次。召唤一个友方随从的一个完全相同的复制。'],
    BG34_HERO_001p: '刷新酒馆，使其中变为酒馆法术牌。',
    // 客户端把两个变体用 @ 拼接（第二个变体多一句“时空扭曲随从除外”）。
    TB_BaconShop_HP_046: ['每局对战限一次。使一个友方随从变为金色。@每局对战限一次。使一个友方随从变为金色。（时空扭曲随从除外。）',
      '每局对战限一次。使一个友方随从变为金色。'],
    TB_BaconShop_HP_053: '下一场战斗，获取你消灭的第一个随从的一张原始版复制。',
    TB_BaconShop_HP_001: '使一个随从获得+{1}/+{1}。在你购买4张牌后提升。（还剩{0}张！）',
    TB_BaconShop_HP_702:'使一个随从获得+{1}/+{1}。在五个友方随从死亡后提升。（还剩{0}个！）@使一个随从获得+{1}/+{1}。在五个友方随从死亡后提升。（还剩{0}个！）',
    TB_BaconShop_HP_018:'直到下个回合，使一个友方随从获得+10攻击力。',
    TB_BaconShop_HP_051:'使你没有类型的所有随从获得+1/+1。',
    BG26_HERO_102p: '每回合两次。使一个随从获得等同于你当前等级的攻击力。（下回合切换为生命值！）',
    BG26_HERO_102p2: '每回合两次。使一个随从获得等同于你当前等级的生命值。（下回合切换为攻击力！）',
    TB_BaconShop_HP_010: '使一个随从获得圣盾。',
    BG20_HERO_103p: '获取2张鲜血宝石。（每回合两次。）',
    BG28_HERO_400p: '投一枚6面骰，获得等量的铸币。（在相应数量的回合内无法再次使用！）',
    BG28_HERO_801p: '随机获取一张酒馆法术牌。',
    TB_BaconShop_HP_015: '发现一个磁力机械。（等级4时解锁。）',
    TB_BaconShop_HP_064: '发现一张龙牌。（等级4时解锁。）',
    TB_BaconShop_HP_072: '获取一个海盗。在你购买一个海盗后，你的下一个英雄技能消耗减少（1）枚铸币。',
    TB_BaconShop_HP_028: '刷新酒馆，其中包含两个比当前酒馆等级高一级的随从。',
    TB_BaconShop_HP_040: '随机偷取酒馆中的一个随从，使其生命值翻倍。',
    BG21_HERO_010p: '从你下一个对手的战队中发现一个随从的原始版复制。',
    BG23_HERO_306p: '发现一个在上一场战斗中死亡的随从的原始版复制。（第3回合解锁。）',
    // 客户端把两个变体用 @ 拼接（第二个变体把“使用”扩为“使用或传递”）。
    BG36_HERO_002p: ['随机获取2张随从牌。当你使用其中一张时，弃掉另一张。@随机获取2张随从牌。当你使用或传递其中一张时，弃掉另一张。',
      '随机获取2张随从牌。当你使用其中一张时，弃掉另一张。'],
    BG31_HERO_811p: '解锁等级2的异虫。每个回合，消耗的铸币都会减少（1）枚。被动：开局时拥有一个2/2的幼虫。',
    BG31_HERO_811p2:'解锁等级3的异虫。每个回合，消耗的铸币都会减少（1）枚。被动：你的异虫可以变异为等级2的异虫。',
    TB_BaconShop_HP_041: '发现一张特定类型的随从牌。每回合切换类型。',
    // 客户端用 @ 占位剩余次数。
    TB_BaconShop_HP_074: '挖出一个金色随从！（还要挖@次）',
    // 客户端用 @ 占位剩余愿望数。
    TB_BaconShop_HP_102: '如果你有两个相同的随从，找到第三个。（还剩@个愿望）',
    TB_BaconShop_HP_702t: '消灭一个友方亡灵以随机获取一张亡灵牌。（等级2时解锁。）',
    TB_BaconShop_HP_075: '移除一个友方随从，发现一张低一级的随从牌。',
  };
  if (Object.prototype.hasOwnProperty.call(simpleHeroPowerTexts, cardId)) {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    if (!current || current.set !== 'Battlegrounds' || current.type !== 'Hero_power'
      || (cardId === 'BG21_HERO_000p'
        && (Number(current.tags?.TAG_SCRIPT_DATA_NUM_1)!==1
          || Number(current.tags?.TAG_SCRIPT_DATA_NUM_2)!==1
          || Number(current.tags?.TAG_SCRIPT_DATA_NUM_3)!==1))
      || (cardId === 'TB_BaconShop_HP_001'
        && (Number(current.tags?.TAG_SCRIPT_DATA_NUM_1)!==4
          || Number(current.tags?.TAG_SCRIPT_DATA_NUM_2)!==2))
      || (['BG21_HERO_010p', 'BG23_HERO_306p', 'BG36_HERO_002p',
        'TB_BaconShop_HP_041', 'TB_BaconShop_HP_074', 'TB_BaconShop_HP_102',
        'TB_BaconShop_HP_702t'].includes(cardId)
        && Number(current.cost)!==registered.resources.gold)
      || (['TB_BaconShop_HP_074', 'TB_BaconShop_HP_102'].includes(cardId)
        && Number(current.tags?.TAG_SCRIPT_DATA_NUM_1)!==
          (cardId==='TB_BaconShop_HP_074'?4:3))
      || (cardId === 'TB_BaconShop_HP_046'
        && current.cost != null && Number(current.cost) !== 0)
      // 期望值可以是单条原文，也可以是多条可接受原文的数组；
      // 无论哪种都要求逐字相等（不折叠数字、不截断拼接段）。
      || !(() => { const want = simpleHeroPowerTexts[cardId];
        const list = Array.isArray(want) ? want : [want];
        return list.some(t => text === t.replace(/\s/g, '')); })()) {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'BG31_HERO_006p') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    if (!current || current.set !== 'Battlegrounds' || current.type !== 'Hero_power'
      || text !== '你购买的下一张酒馆法术牌消耗的铸币减少（1）枚。（第3回合解锁。）') {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'TB_BaconShop_HP_076') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    if (!current || current.set !== 'Battlegrounds' || current.type !== 'Hero_power'
      // 客户端用 @ 占位获得数量（TAG_SCRIPT_DATA_NUM_1 另行校验）。
      || text !== '获得@枚铸币。每回合都会提高1枚。（每局对战限一次。）'
      || Number(current.tags?.TAG_SCRIPT_DATA_NUM_1) !== 2) {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'BG25_HERO_105p') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    if (!current || current.set !== 'Battlegrounds' || current.type !== 'Hero_power'
      // 原来还要求 referencedTags 含 BACON_BUDDY，但冻结源
      // （CardDefs.Bacon.e456d49.xml 的 BG25_HERO_105p 实体）只有 CARDNAME/CARDTEXT，
      // 没有任何 ReferencedTag 元素，这个字段永远取不到 → 这张卡会被永久挡住。
      // 改为按"逐字文本 + DISCOVER 机制"绑定：正文本身就写着「发现一个伙伴」，
      // 与 enUS「Discover a Buddy.」一致，这就是这张牌做什么的直接证据。
      || text !== '发现一个伙伴。（等级2时解锁。）'
      || !current.mechanics?.includes('DISCOVER')) {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'BG22_HERO_000p_Alt') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    const expectedText = current?.clientBuild === 260747
      ? '移除一个酒馆中的随从。下场战斗中，一旦你有空位，随机对一个敌方随从发射该随从。'
      : '移除一个酒馆中的随从。下场战斗中，当你有空位时，随机对一个敌方随从发射该随从。';
    if (!current || current.set !== 'Battlegrounds' || current.type !== 'Hero_power'
      || text !== expectedText
      || !current.otherTags?.includes('TARGETS_MINION')) {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'TB_BaconShop_HP_020') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    if (!current || current.set !== 'Battlegrounds' || current.type !== 'Hero_power'
      || text !== '选择一个奥秘。将其置入战场。') {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'BG32_337') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    if (!current || current.set !== 'Battlegrounds'
      || !['Spell', 'Battleground_spell'].includes(current.type)
      || Number(current.cost) !== 2
      || !/^使一个随从获得\+\{0\}\/\+\{1\}。你的战队中每有一个不同的额外关键词，重复一次。?$/.test(text)
      || Number(current.tags?.TAG_SCRIPT_DATA_NUM_1) !== 1
      || Number(current.tags?.TAG_SCRIPT_DATA_NUM_2) !== 1
      || !current.otherTags?.includes('TARGETS_MINION')) {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'BG35_911') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    const text = String(current?.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
    if (!current || current.set !== 'Battlegrounds'
      || !['Spell', 'Battleground_spell'].includes(current.type)
      || Number(current.cost) !== 1
      || !/^使一个友方元素获得酒馆中生命值最高的随从的一半属性值[。.]?$/.test(text)) {
      return { ...registered, executionReady: false };
    }
  }
  if (cardId === 'BG30_804') {
    const current = cards && typeof cards.getCard === 'function' ? cards.getCard(cardId, false) : null;
    if (!current || current.isBaconPool !== true || current.set !== 'Battlegrounds'
      || current.type !== 'Battleground_spell' || Number(current.cost) !== 1
      || current.text !== '选择一个随从，随机将其变形成为高一级的随从并保留其属性值。'
      || !current.otherTags?.includes('TARGETS_MINION')) {
      return { ...registered, executionReady: false };
    }
  }
  // DIRECTOR-D07: the fixed build prints this spell as an unresolved '@'
  // template ("使一个随从获得+{0}攻击力。@使一个随从获得+{0}/+{1}。"). The
  // selector contract for '@' is NOT in the frozen sources, so an '@' text is
  // blocked no matter what target tag is present: knowing the target domain does
  // NOT tell us which rule applies, how many times it runs, or the health amount.
  //
  // executionReady requires ALL of:
  //   · rule applicability: no '@' at all, or the live CARDTEXT already resolved
  //     to exactly one printed variant rendered with this entity's observed slots;
  //   · every changing value known: the applicable rule's attack slot observed,
  //     and — if that rule carries a health placeholder — its health slot observed;
  //   · target named by the applicable rule (or, only when the printed text is
  //     unavailable entirely, a live TARGETS_MINION tag);
  //   · the printed cost (1) matches.
  // A rule with no health component legitimately yields health 0; a rule WITH a
  // health component and an unobserved slot is blocked, never 0.
  if (cardId === 'EBG_Spell_014' && cards && typeof cards.getCard === 'function') {
    const current = cards.getCard(cardId, false);
    const branch = require('./branch-template');
    const printed = String(current?.text || '');
    const hasText = printed.length > 0;
    const parts = branch.split(printed);
    const liveText = String(current?.tags?.CARDTEXT || '');
    const resolved = hasText && !printed.includes('@') ? true
      : hasText ? branch.matchesResolved(printed, liveText, current?.tags) : false;
    const resolvedBranch = !hasText ? null
      : !printed.includes('@') ? branch.clean(printed)
        : parts.branches.find(b => b === branch.clean(liveText)) || null;
    const tagTarget = current?.otherTags?.includes('TARGETS_MINION') === true;
    const attack = current ? branch.slotValue(current.tags, 0) : null;
    const health = current ? branch.slotValue(current.tags, 1) : null;
    const base = { ...registered, printedBranches: parts.hasSeparator ? parts.branches.length : 1 };
    if (!current || current.set !== 'Battlegrounds'
      || !['Spell', 'Battleground_spell'].includes(current.type)
      || Number(current.cost) !== 1
      || attack !== 4) {
      return { ...base, executionReady: false, blockedReason: 'EBG_SPELL_014_RULE_UNVERIFIED' };
    }
    if (hasText && !resolved) {
      const contract=require('./client-card-text-contracts.json').records.find(r=>r.cardId===cardId);
      return { ...base, executionReady: false,
        blockedReason: 'EBG_SPELL_014_SELECTOR_UNVERIFIED',
        ...(contract?.builderType===40&&current.dbfId===contract.dbfId&&printed===contract.template
          ?{currentBranchCard:{id:current.id,dbfId:current.dbfId,text:current.text}}:{}),
        missingFields: ['at-selector-contract'] };
    }
    const branchHasHealth = resolvedBranch ? /\/\+\{[0-9]\}/.test(resolvedBranch) : null;
    if (branchHasHealth === true && health == null) {
      return { ...base, executionReady: false,
        blockedReason: 'EBG_SPELL_014_HEALTH_SLOT_UNOBSERVED',
        missingFields: ['TAG_SCRIPT_DATA_NUM_2'] };
    }
    const branchTargetsMinion = resolvedBranch ? /使一个(?:友方)?随从获得/.test(resolvedBranch) : null;
    const targetProven = branchTargetsMinion === true || (!hasText && tagTarget);
    if (!targetProven) {
      return { ...base, executionReady: false,
        blockedReason: 'EBG_SPELL_014_TARGET_UNVERIFIED',
        missingFields: hasText ? ['target-clause'] : ['TARGETS_MINION'] };
    }
    const healthValue = branchHasHealth === false ? 0 : health;
    return {
      ...base,
      executionReady: true,
      effect: Object.freeze({ ...registered.effect, attack, health: healthValue }),
      healthBasis: branchHasHealth === false ? 'rule-has-no-health'
        : Number.isSafeInteger(healthValue) ? 'observed-slot' : 'unobserved-slot',
      unobservedSlots: branchHasHealth === false || Number.isSafeInteger(healthValue) ? [] : [2],
      proofSource: hasText ? 'resolved-rule' : 'live-tag',
    };
  }
  if (registered) return registered;
  if (!cards || typeof cards.getCard !== 'function') return null;

  let profiles = SNAPSHOT_EFFECT_PROFILES.get(cards);
  if (!profiles) {
    profiles = new Map();
    SNAPSHOT_EFFECT_PROFILES.set(cards, profiles);
  }
  if (profiles.has(cardId)) return profiles.get(cardId);

  const card = cards.getCard(cardId, false);
  const text = String(card && card.text || '').replace(/<[^>]*>/g, '').replace(/\s/g, '');
  const tags = card && Array.isArray(card.otherTags) ? card.otherTags : [];
  const bonusKeyword=text.match(/^使一个(?:友方)?随从获得\+\d+\/\+\d+和(嘲讽|圣盾|复生|烈毒|风怒|潜行)[。.]?$/),
    pureKeywords=text.match(/^使一个(?:友方)?随从获得(嘲讽|圣盾|复生|烈毒|风怒|潜行)(?:和(嘲讽|圣盾|复生|烈毒|风怒|潜行))?[。.]?$/),
    keywords=(pureKeywords?pureKeywords.slice(1).filter(Boolean):bonusKeyword?[bonusKeyword[1]]:[])
      .map(label=>({嘲讽:'TAUNT',圣盾:'DIVINE_SHIELD',复生:'REBORN',烈毒:'VENOMOUS',风怒:'WINDFURY',潜行:'STEALTH'}[label])),keyword=keywords[0],
    match = text.match(/^使一个(?:友方)?随从获得\+(\d+)\/\+(\d+)(?:和(?:嘲讽|圣盾|复生|烈毒|风怒|潜行))?[。.]?$/);
  const parameterized = text.match(/^使一个(?:友方)?随从获得\+\{([0-9])\}\/\+\{([0-9])\}[。.]?$/);
  const single = text.match(/^使一个(?:友方)?随从获得\+(?:(\d+)|\{([0-9])\})(攻击力|生命值)[。.]?$/);
  const scriptAmount = index => card?.tags?.[`TAG_SCRIPT_DATA_NUM_${Number(index) + 1}`];
  const singleAmount = single ? single[1] != null ? Number(single[1]) : scriptAmount(single[2]) : null;
  const attack = match ? Number(match[1]) : parameterized ? scriptAmount(parameterized[1])
    : single ? single[3]==='攻击力' ? singleAmount : 0 : pureKeywords?0:null;
  const health = match ? Number(match[2]) : parameterized ? scriptAmount(parameterized[2])
    : single ? single[3]==='生命值' ? singleAmount : 0 : pureKeywords?0:null;
  if (!card || card.set !== 'Battlegrounds' || !['Spell', 'Battleground_spell'].includes(card.type)
    || !Number.isInteger(card.cost) || card.cost < 0
    || !tags.some(tag => tag === 'TARGETS_MINION' || tag === 'TARGETS_FRIENDLY_MINION')
    || !Number.isSafeInteger(attack) || attack < 0 || !Number.isSafeInteger(health) || health < 0) {
    profiles.set(cardId, null);
    return null;
  }

  const profile = Object.freeze({
    cardId,
    requiresSnapshotModel: !!keyword || !match || card.type === 'Battleground_spell' || ['TAVERN','SPELLCRAFT'].includes(card.spellSchool),
    ...(keyword?{currentPrimaryDefinitionBound:true}:{}),
    targetType: keyword&&tags.includes('TARGETS_MINION')?'live-board-or-tavern-minion':'friendly-minion',
    targetPolicy: 'friendly-buff',
    resources: Object.freeze({ gold: card.cost, shopSlots: 0, boardSlots: 0 }),
    effect: Object.freeze({ kind: 'stats', attack, health,
      ...(keyword?{keyword,keywords,nativeKeywordPrimary:true,allowTavernTarget:tags.includes('TARGETS_MINION'),
        ...(['BG33_Reward_006t','BG34_Giant_035t','BG34_Giant_035t_G'].includes(cardId)?{nativeKeywordSource:true}:{} )}:{}),
      duration: !pureKeywords&&card.spellSchool === 'SPELLCRAFT' ? 'until-next-turn' : 'permanent',
      ...(parameterized ? {parameterSlots:{attack:Number(parameterized[1])+1,health:Number(parameterized[2])+1}}
        : single && single[2]!=null ? {parameterSlots:{[single[3]==='攻击力'?'attack':'health']:Number(single[2])+1}} : {}),
      ...(card.spellSchool === 'TAVERN' || card.type === 'Battleground_spell'
        ? { scalesWithTavernSpellBuff: true } : {}) }),
    random: false,
    steps: Object.freeze(['play-from-hand', 'select-friendly-minion']),
    coverage: 'card-snapshot-derived-simple-targeted-buff',
  });
  profiles.set(cardId, profile);
  return profile;
}

function effectProfile(cardId,cards=null){
 let profile=registeredEffectProfile(cardId,cards);if(!profile)return profile;
 if(profile.currentInvocation||cardId==='BG37_894')return profile;
 const definition=cards?.getCard?.(cardId,false),fixed=_modCardCatalog.records[cardId];
 if((profile.effect?.kind==='stats'&&['friendly-minion','friendly-elemental','live-board-or-tavern-minion'].includes(profile.targetType)
   ||['stats-all-friendly','stats-leftmost-friendly'].includes(profile.effect?.kind)&&profile.targetType==='friendly-board')
  &&fixed&&definition?.dbfId===fixed.identity.dbfId&&definition.set==='Battlegrounds'&&['Spell','Battleground_spell'].includes(definition.type))
  profile={...profile,effect:{...profile.effect,nativeCurrentStats:true}};
 if(typeof cards?.resolveCardFacts!=='function')return profile;
 const facts=cards.resolveCardFacts(cardId),effectModel=require('./effect-semantics').compileEffect(cardId,{facts});
 const result={...profile,effectModel,...(['conflict','unknown'].includes(facts.status)?{executionReady:false,executionDeniedByFacts:true}:{})};
 Object.defineProperty(result,'canonicalFacts',{value:facts,enumerable:false});return result;
}

// A printed parameter is diagnostic only once a concrete source is present.
function withObservedBuffAmounts(profile, sourceEntity) {
  if(profile?.currentBranchCard&&sourceEntity){
    const r=require('./branch-template').resolveEntity(profile.currentBranchCard,sourceEntity,sourceEntity.tags?.CONTROLLER);
    if(!r||profile.executionDeniedByFacts===true)return {...profile,executionReady:false};
    profile={...profile,executionReady:true,blockedReason:undefined,missingFields:[],
      healthBasis:r.hasHealthAxis?'observed-current-branch-slot':'rule-has-no-health',proofSource:'client-dbf-and-instance-il',
      currentBranchResolved:r,effect:{...profile.effect,health:0,
        parameterSlots:{attack:1,...(r.hasHealthAxis?{health:2}:{})}}};
  }
  if(profile?.currentSpellcraft)return _reqCurrentSpellcraft().bind(profile,sourceEntity);
  if(profile?.canonicalFacts&&sourceEntity){
    const effectModel=require('./effect-semantics').compileEffect(profile.cardId,{facts:profile.canonicalFacts,live:require('./live-card-state').projectCardState(sourceEntity,{catalog:{resolveCardFacts:()=>profile.canonicalFacts}})});
    profile={...profile,effectModel};
  }
  const slots=profile?.effect?.parameterSlots;
  if(!slots || !sourceEntity) return profile;
  if(sourceEntity.cardId!==profile.cardId) return {...profile,executionReady:false};
  const effect={...profile.effect},sourceScriptExpected={};
  for(const [stat,slot] of Object.entries(slots)) {
    const key=`TAG_SCRIPT_DATA_NUM_${slot}`;
    const observed=require('./current-script-slots').read(sourceEntity,slot),
      amount=observed.value??(Object.hasOwn(sourceEntity.tags||{},key)?null:sourceEntity[`scriptDataNum${slot}`]);
    if(!Number.isSafeInteger(amount)||amount<0) return {...profile,executionReady:false};
    effect[stat]=amount;sourceScriptExpected[key]=amount;
  }
  if(profile.cardId==='BG36_883'&&effect.conditionalNextTurn){
    const [attack,health]=[3,4].map(slot=>{
      const value=require('./current-script-slots').read(sourceEntity,slot).value;
      return Number.isSafeInteger(value)&&value>=0?value:null;
    });
    effect.conditionalNextTurn={...effect.conditionalNextTurn,attack,health};
  }
  return {...profile,effect,sourceScriptExpected};
}
const season15Beetles = Object.freeze({...HAND_KNOWN_SPELL_BINDINGS.BG28_603,
  text:'一旦你在战斗中有空位，召唤两只{0}/{1}的甲虫并使其获得<b>嘲讽</b>。<i>（还剩{2}只！）</i>'});
function handKnownSpellBinding(cardId,card){
  return cardId==='BG28_603'&&card?.clientBuild===SEASON_15_BUILD?season15Beetles:HAND_KNOWN_SPELL_BINDINGS[cardId];
}

module.exports = { EFFECT_PROFILES, HAND_KNOWN_SPELL_BINDINGS, handKnownSpellBinding, registeredEffectProfile,effectProfile, withObservedBuffAmounts };

// Historical/diagnostic route evidence only. This is intentionally outside
// EFFECT_PROFILES: it does not unlock automatic play or target selection.
function teaGuestCashoutEvidence(cardFor) {
  const guest=cardFor?.('BG32_111'),spell=cardFor?.('BG28_888');
  const clean=text=>String(text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
  if(guest?.set!=='Battlegrounds'||guest.type!=='Minion'
    ||clean(guest.text)!=='战吼，亡语：获取一张乱放的茶具。'
    ||!guest.mechanics?.includes('BATTLECRY')
    ||spell?.set!=='Battlegrounds'||spell.type!=='Battleground_spell'
    ||clean(spell.text)!=='使每个类型的各一个友方随从获得+{0}/+{1}。'
    ||Number(spell.tags?.TAG_SCRIPT_DATA_NUM_1)!==4
    ||Number(spell.tags?.TAG_SCRIPT_DATA_NUM_2)!==4) return null;
  return Object.freeze({guestCardId:'BG32_111',spellCardId:'BG28_888',
    attack:4,health:4,coverage:'diagnostic-shadow-only'});
}
module.exports.ratKingRace=cardId=>RAT_KING_FORMS[cardId]?.[2];
module.exports.teaGuestCashoutEvidence=teaGuestCashoutEvidence;
