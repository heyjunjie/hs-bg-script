'use strict';

const { deityReady } = require('../deity-state');

const ritual = 'BG37_900e';
const crasher = 'BG30_129';
const macaw = 'BGS_078';
const murkeye = 'BG22_403';
const gargoyle = 'BG37_041';
const priest = 'BG37_034';
const templeGuard = 'BG37_312';
const recruiter = 'BG36_312';
const growingOoze = 'BG36_305';
const oozeSources = ['BG37_521','BG37_514'];
const active = unit => !unit.raw?.tags?.SILENCED && !unit.raw?.tags?.DORMANT;
const onBoard = (board,id) => board.some(unit=>unit.baseId===id&&active(unit));
const ritualCarrier = unit => active(unit)&&Array.isArray(unit.raw?.enchantments)
  && unit.raw.enchantments.some(attachment=>attachment.cardId===ritual);

const routes = [
  {
    id: 'season15-undead-overflow-rally', name: '溢出亡灵（鹦鹉）', group: '亡灵流', race: 'UNDEAD',
    cores: [crasher,macaw], transitionCardIds: [gargoyle,'BG34_694'],
    description: '叠加邪恶仪式，让金刚鹦鹉重复触发最左侧的召唤亡语。',
    entry({board}) {
      const target = board.find(unit=>unit.baseId!==macaw&&active(unit)&&unit.keywords.deathrattle);
      return onBoard(board,crasher)&&onBoard(board,macaw)&&Boolean(target&&ritualCarrier(target));
    },
  },
  {
    id: 'season15-undead-overflow-battlecry', name: '溢出亡灵（小瞎眼）', group: '亡灵流', race: 'UNDEAD',
    cores: [crasher,murkeye], transitionCardIds: [gargoyle,'BG34_694'],
    description: '让小瞎眼重复巡逻石像鬼的战吼，逐轮把仪式落到亡灵身上。',
    entry({board}) {
      return onBoard(board,crasher)&&board.some((unit,index)=>unit.baseId===murkeye&&active(unit)
        && [board[index-1],board[index+1]].some(adjacent=>adjacent?.baseId===gargoyle&&active(adjacent)))
        && board.some(ritualCarrier);
    },
  },
  {
    id: 'season15-quilboar-keywords', name: '额外关键词野猪人', group: '野猪流', race: 'QUILBOAR',
    cores: [priest,templeGuard], transitionCardIds: ['BG37_015','BG37_016','BG28_583'],
    description: '有确认宝石质量和当前合法触发时，比较元素祈咒或神殿守卫给虚触大地祭司带来的增长。',
    entry({ctx,legal,brain}) {
      const { currentKeywords, knownGems, observedActive, invocationBindings, offeredTargets, keywordRoster } = require('../guide-strategy');
      if (!currentKeywords(ctx) || !knownGems(ctx) || !ctx.board.some(unit=>[priest,priest+'_G'].includes(unit.cardId)
        && unit.tags.CONTROLLER===ctx.playerId && observedActive(unit))) return false;
      const cardFor=id=>brain?.card(id);
      if (invocationBindings({...ctx,legal},cardFor).length) return true;
      const {inspect}=require('./activation'), {TEMPORARY_KEYWORD_MARKS}=require('./temporary-spend-keywords');
      return (legal??[]).some(action=>action.kind==='activate'&&[templeGuard,templeGuard+'_G'].includes(action.cardId)
        && offeredTargets(action).some(target=>{
          const proof=inspect(ctx,{...action,target},cardFor);
          if (!(proof?.parameters.amount>0)) return false;
          const recipient=ctx.board.find(unit=>unit.id===target);
          if (!observedActive(recipient)) return false;
          const keywords=keywordRoster([recipient]);
          return keywords!==null&&keywords.length<Object.keys(TEMPORARY_KEYWORD_MARKS).length;
        }));
    },
  },
  {
    id: 'season15-aberration-ooze', name: '成长软泥怪弃牌', group: '畸变怪', race: null,
    cores: [recruiter], transitionCardIds: [...oozeSources,'BGFYM_005'],
    description: '保留可见产软泥与弃牌来源，在神明已经绑定时比较成长和本轮战力。',
    entry({board,hand,ctx,legal,brain}) {
      if(!onBoard(board,recruiter)||!deityReady(ctx.deity))return false;
      const ooze=new Set(hand.filter(unit=>unit.cardId===growingOoze).map(unit=>unit.id));
      const bindings=require('../guide-strategy').discardBindings({...ctx,legal},[recruiter],ooze);
      return bindings.some(binding=>binding.targetEntityIds.some(target=>require('../aberration-payout')
        .inspect(ctx,ctx.board.find(unit=>unit.id===binding.sourceEntityId),target,id=>brain?.card(id)).status==='known'));
    },
  },
  {
    id: 'season15-dragonstorm-loop', name: '巨龙风暴循环', group: '龙流', race: 'DRAGON',
    cores: ['BG37_011'], transitionCardIds: ['BG37_012','BG31_301','BG37_Giant_400','BG34_633'],
    description: '鳞甲龙君在场时，用手里可部署的龙接续巨龙风暴发动。',
    entry({board,hand,boardMax,legal}) {
      return onBoard(board,'BG37_011')&&board.some(unit=>unit.baseId!=='BG37_011'&&unit.tribes.includes('DRAGON'))
        && hand.some(unit=>unit.isMinion&&unit.tribes.includes('DRAGON')&&!unit.raw?.tags?.LITERALLY_UNPLAYABLE)
        && (board.length<boardMax||legal?.some(action=>action.kind==='sell'
          &&board.some(unit=>unit.id===action.entityId&&unit.baseId!=='BG37_011')));
    },
  },
  {
    id: 'season15-pirate-bounty', name: '海盗赏金采购', group: '海盗流', race: 'PIRATE',
    cores: ['BG37_033'], transitionCardIds: ['BG33_821','BG33_822','BG37_232'],
    description: '使用实际生成的低价悬赏和随从采购触发自由斗士，卖出刷新后按新报价重算。',
    entry({board,legal,brain,bgState,ctx}) {
      return onBoard(board,'BG37_033')&&board.some(unit=>unit.baseId!=='BG37_033'&&unit.tribes.includes('PIRATE'))
        && legal?.some(action=>{
          if(action.kind!=='buy'||action.healthPurchase)return false;
          const cost=brain.buyCost(bgState,action);
          return Number.isFinite(cost)&&cost>=0&&cost<=2&&cost<=ctx.gold;
        });
    },
  },
  {
    id: 'season15-murloc-spell-loop', name: '血鳍鱼人法术循环', group: '鱼人流', race: 'MURLOC',
    cores: ['BG37_023'], transitionCardIds: ['BG37_864','BG32_336','BG35_143','BG37_Giant_806'],
    description: '血鳍智者复制手牌中最左的酒馆法术，逐轮兑现法术与手牌成长。',
    entry({board,hand}) {
      const spell=hand.find(unit=>unit.cardDef?.spellSchool==='TAVERN');
      return onBoard(board,'BG37_023')&&Boolean(spell&&require('./bloodfin-scholar').supportsSpell(spell.cardId));
    },
  },
];

module.exports = routes.map(route=>({
  ...route,
  learningRank: 34,
  coreGroups: [{ role: 'growth', cardIds: route.cores }],
}));
