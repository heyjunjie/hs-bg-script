'use strict';

// A detached, own-side hand-payoff projection. These are the pinned SDK's
// actual card hooks and spawn machinery, not recruit transitions or win odds.
const path=require('node:path'),services=new WeakMap(),frozen=require('../data/card-catalog.json').records;
const {seasonCardData}=require('../data/season-card-data');
const { choralIds, foragerIds, rallyIds } = require('../data/combat-input-ids');
const scoutIds=new Set(['BG32_330','BG32_330_G']);
const seasonOpeningIds=new Set([...choralIds,'BG34_142','BG34_142_G']);
const seasonSupportedIds=new Set([...seasonOpeningIds,...scoutIds]);
const openingBoardIds=new Set([...seasonOpeningIds,...foragerIds]);
const {active}=require('../data/observed-values');
function serviceFor(raw){
 if(!raw||(typeof raw!=='object'&&typeof raw!=='function'))return null;
 if(typeof raw.getCard==='function')return raw;
 let service=services.get(raw);
 if(!service){service={getCard:id=>typeof raw==='function'?raw(id):raw instanceof Map?raw.get(id):raw[id]};services.set(raw,service);}
 return service;
}
function sourceBound(e,cards,records=frozen){
 cards=serviceFor(cards);
 const c=cards?.getCard(e.cardId,false),f=records[e.cardId];
 return !!f&&c?.id===e.cardId&&c.dbfId===f.identity.dbfId&&c.set==='Battlegrounds'
  &&c.text===(f.printed.templateText??f.printed.text)
  &&(e.tags?.CARDTEXT==null||e.tags.CARDTEXT===c.text);
}
function project(board,context={}){
 const hand=context.hand||[],sources=[...board.filter(e=>openingBoardIds.has(e.cardId)||rallyIds.has(e.cardId)),
  ...hand.filter(e=>scoutIds.has(e.cardId))].filter(active);
 if(!sources.length)return {status:'not-applicable'};
 const rawCards=serviceFor(context.cards??context.brain?.cards),shared=require('./sdk-end-turn');
 const mode=context.mode??context.game?.mode;
 const season=mode==='solo' ? seasonCardData(context.clientBuild??context.game?.clientBuild) : null;
 const cards=season && rawCards?.cardCatalogIdentity?.sha256!==season.catalog.sha256
  ? require('../engine/season15-runtime').season15Runtime().cards : rawCards;
 const api=shared.sdk(season?cards:undefined),records=season?.catalog.records??frozen;
 if(!api.pinned||!cards||sources.some(e=>season&&!seasonSupportedIds.has(e.cardId)||!sourceBound(e,cards,records)))
  return {status:'observation-boundary',reason:'sdk-hand-combat-definition-unbound'};
 const held=hand.filter(e=>cards.getCard(e.cardId,false)?.type==='Minion'),all=[...board,...held],
  globals=require('./global-info-state').select(context)||{},siphon=require('./spell-siphon'),
  needsSiphonAnchor=!Object.hasOwn(globals,'TavernSpellsCastThisGame')
   &&all.some(e=>e.enchantments?.some(m=>Object.hasOwn(siphon.RULES,m.cardId))),
  siphonBinding=needsSiphonAnchor?siphon.inspectCarriers(all,context.playerId,id=>cards.getCard(id,false)):null;
 if(needsSiphonAnchor&&siphonBinding.status!=='known')
  return {status:'observation-boundary',reason:'sdk-hand-combat-siphon-anchor-unobserved'};
 if(all.some(e=>![e.tags?.ATK??e.attack,e.tags?.HEALTH??e.health].every(Number.isFinite)))
  return {status:'observation-boundary',reason:'sdk-hand-combat-current-stats-unobserved'};
 const projected=require('./planning-state').projectPlanningCounters(all),convert=(e,i)=>({...projected[i],friendly:true,
  maxAttack:projected[i].attack,maxHealth:projected[i].health,enchantments:structuredClone(e.enchantments||[])}),
  units=board.map(convert).sort((a,b)=>a.position-b.position),heldUnits=held.map((e,i)=>convert(e,board.length+i)).sort((a,b)=>a.position-b.position),
  hero={cardId:context.heroCardId||'TB_BaconShop_HERO_KelThuzad',hpLeft:context.health||30,tavernTier:context.tier||1,
   // SDK's Choral fallback represents an unseen hand. This projection has
   // the owned hand itself, including a real empty hand or literal zeros.
   friendly:true,hand:heldUnits,globalInfo:{...globals,ChoralAttackBuff:0,ChoralHealthBuff:0},heroPowers:[],trinkets:[],questEntities:[],questRewardEntities:[]},
  other={cardId:'TB_BaconShop_HERO_KelThuzad',hpLeft:30,tavernTier:1,hand:[],globalInfo:{},heroPowers:[]},
  cardsData=shared.projectionData(cards),input=api.buildFinalInput({playerBoard:{board:units,player:hero},
   opponentBoard:{board:[],player:other},gameState:{anomalies:[],currentTurn:1},options:{}},cards,cardsData),
  side=input.playerBoard,opponent=input.opponentBoard,sharedState=new api.SharedState();
 sharedState.currentEntityId=Math.max(0,...all.map(e=>Number(e.id??e.entityId)||0))+1;
 const gameState={allCards:cards,cardsData,spectator:api.spectator,sharedState,currentTurn:1,anomalies:[],
  gameState:{player:side,opponent,playerInitial:structuredClone(side),opponentInitial:structuredClone(opponent)}},
  hookInput={playerBoard:side.board,playerEntity:side.player,opponentBoard:opponent.board,opponentEntity:opponent.player,
   playerBoardBefore:side.board.slice(),opponentBoardBefore:[],playerIsFriendly:true,currentAttacker:0,gameState},
  forager=season?null:require(path.join(api.dir,'dist/cards/impl/minion/diremuck-forager')),
  oldShuffle=api.random.shuffleArray,oldPick=api.random.pickRandom,unknown=new Set(),events=[],restore=[];
 // With no observed global total, the existing bound attachment counter is
 // a local aura anchor. Delegate strip/reapply to SDK without inventing a
 // historical global zero (which would erase already observed Siphon stats).
 for(const cardId of new Set((siphonBinding?.sources||[]).map(s=>s.attachmentCardId))){
  const hook=api.mappings[cardId];if(!hook?.onSpawnedEnchantment)continue;
  const old=hook.onSpawnedEnchantment;restore.push(()=>{hook.onSpawnedEnchantment=old;});
  hook.onSpawnedEnchantment=(unit,mark,frame)=>{
   const source=siphonBinding.sources.find(s=>s.attachmentId===(mark.entityId??mark.id));
   return old(unit,mark,source?{...frame,hero:{...frame.hero,globalInfo:{...frame.hero.globalInfo,
    TavernSpellsCastThisGame:source.counterBefore}}}:frame);
  };
 }
 // Equal-attack targets are an unresolved tie, not a sampled prediction. A
 // stable representative prevents planner scores changing between reads.
 api.random.shuffleArray=rows=>{
  if(new Set(rows.map(r=>(r.entity??r).attack)).size<rows.length)unknown.add('hand-combat-tie-selection');
  return rows.slice().sort((a,b)=>(a.entity?.entityId??a.entityId)-(b.entity?.entityId??b.entityId));
 };
 api.random.pickRandom=(pool,...rest)=>{if(pool.length>1){const e=new Error('sdk-hand-combat-random-callback');e.sdkBoundary=true;throw e;}
  return pool.length?pool[0]:oldPick(pool,...rest);};
 let initialBoard;
 try{
  // SDK starts with hand sources, then the original board in position order.
  // Shared live board and hand locks make copies/Foragers compete for slots.
  for(const e of [...side.player.hand.filter(e=>scoutIds.has(e.cardId)),...side.board.slice().filter(e=>openingBoardIds.has(e.cardId))]){
   const raw=all.find(s=>(s.id??s.entityId)===e.entityId);if(!raw||!active(raw))continue;
   api.mappings[e.cardId].startOfCombat(e,hookInput);
   forager?.handleDiremuckPendingSummons(side.board,side.player,opponent.board,opponent.player,gameState);
   events.push({sourceEntityId:e.entityId,sourceCardId:e.cardId,attack:e.attack,health:e.health,trigger:'sdk-hand-combat',lifetime:'combat'});
  }
  initialBoard=side.board.map(e=>({...e}));
  // One possible Rally per current source, priced conditionally by the
  // existing valuation. No assumed deaths or newly opened slots are added.
  for(const e of side.board.slice().filter(e=>rallyIds.has(e.cardId))){
   const raw=board.find(s=>(s.id??s.entityId)===e.entityId);if(!raw||!active(raw)||side.board.length>=7)continue;
   api.mappings[e.cardId].rally(e,{attackingBoard:side.board,attackingHero:side.player,
    defendingBoard:opponent.board,defendingHero:opponent.player,gameState});
   unknown.add('flighty-scout-combat-trigger');
   events.push({sourceEntityId:e.entityId,sourceCardId:e.cardId,trigger:'sdk-hand-rally',lifetime:'combat',conditional:true});
  }
 }catch(error){if(error.sdkBoundary)return {status:'observation-boundary',reason:error.message};throw error;}
 finally{api.random.shuffleArray=oldShuffle;api.random.pickRandom=oldPick;for(const undo of restore)undo();}
 const output=units=>units.map(e=>{const raw=all.find(s=>(s.id??s.entityId)===e.entityId);
  return {...raw,id:e.entityId,cardId:e.cardId,projectionOnly:true,tags:{...raw?.tags,ZONE:'PLAY',CARDTYPE:'MINION',ATK:e.attack,HEALTH:e.health,
   DAMAGE:raw?.tags?.DAMAGE??0,...Object.fromEntries(Object.entries({DIVINE_SHIELD:'divineShield',WINDFURY:'windfury',TAUNT:'taunt',REBORN:'reborn',VENOMOUS:'venomous',POISONOUS:'poisonous'})
    .filter(([,k])=>e[k]!=null).map(([tag,k])=>[tag,Number(!!e[k])]))}};});
 return {status:'modeled',board:output(initialBoard),rallyBoard:output(side.board),events,lockedHandIds:side.player.hand.filter(e=>e.locked).map(e=>e.entityId),
  unknown:[...unknown],scope:'own-side-known-hand-payoffs; combat-only; enemy/order/other-start-effects-unmodeled'};
}
module.exports={project,sourceBound,choralIds,foragerIds,scoutIds,rallyIds,active};
