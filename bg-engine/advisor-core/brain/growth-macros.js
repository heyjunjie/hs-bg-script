'use strict';

const { forecastSpellWithBoardTriggers, spellGrowthExpectation, shopGrowthExpectation } = require('./effect-transition');

function describeSpellGrowth(options={}) {
  const { board = [], shop = [], hand = [], deity = null, spell, targetId,playerId=null,botPlayerId=null,
    effect, cardFor = () => null, sourceZone = 'hand', deityGrowth = true, azeriteShopGrowth = true, terrorGrowth = true }=options;
  if (!spell || !['hand', 'shop'].includes(sourceZone))
    return { status: 'invalid', reasons: ['spell-or-source-missing'] };
  let castSpell=spell,castShop=shop,castHand=hand,acquisitionProjection=null;
  if(sourceZone==='shop'&&Number.isSafeInteger(playerId)&&playerId>0){
    const observed=shop.find(e=>(e.id??e.entityId)===(spell.id??spell.entityId)&&e.cardId===spell.cardId);
    if(!observed||observed.tags?.ZONE!=='PLAY'||!Number.isSafeInteger(observed.tags.CONTROLLER)||observed.tags.CONTROLLER<=0
      ||observed.tags.CONTROLLER===playerId||Number.isSafeInteger(botPlayerId)&&observed.tags.CONTROLLER!==botPlayerId
      ||!['SPELL','BATTLEGROUND_SPELL'].includes(observed.tags.CARDTYPE))
      return {status:'observation-boundary',reasons:['purchase-cast-source-identity-unobserved']};
    castSpell={...observed,tags:{...observed.tags,ZONE:'HAND',CONTROLLER:playerId}};
    castShop=shop.filter(e=>(e.id??e.entityId)!==(observed.id??observed.entityId));castHand=[...hand,castSpell];
    acquisitionProjection={basis:'projected-post-purchase-model',entityId:observed.id??observed.entityId,
      sourceOwner:observed.tags.CONTROLLER,owner:playerId,liveReceiptClaimed:false};
  }
  // Use the same data projection for prediction and its receipt. Strategy
  // callbacks remain outside it; live modifier inventories and ownership do not.
  const current={...require('./state-semantics').makeSearchState(
    {...options,board:[],hand:[],shop:[],deity:null},{shareLiveObservations:true}),
    phase:options.phase??null,board,shop:castShop,hand:castHand,deity,playerId};
  const forecast = forecastSpellWithBoardTriggers(current, effect, targetId, cardFor, castSpell,
    { deityGrowth, azeriteShopGrowth, terrorGrowth, cards:options.cards??options.brain?.cards,
      ...(options.forecastBudget?{forecastBudget:options.forecastBudget}:{}) });
  if (forecast.status !== 'deterministic') return { status: forecast.status,
    reasons: forecast.reasons || [] };
  const routes = [];
  const shopGrowth = forecast.events.filter(e=>e.trigger==='azerite-tavern-cast');
  if (shopGrowth.length) routes.push({routeId:'elemental-azerite-shop-scaling',
    keyCards:board.filter(e=>['BG28_707','BG28_707_G'].includes(e.cardId)).map(e=>e.id??e.entityId),
    resourceCards:[spell.id??spell.entityId],payoffCards:shopGrowth.map(e=>e.targetId),
    resourceStage:sourceZone==='hand'?'ready-to-cast':'must-buy-first'});
  const expected = spellGrowthExpectation(forecast);
  if (expected) routes.push({ routeId: 'aberration-deity-spell-scaling',
    keyCards: expected.sources.map(e => e.entityId), resourceCards: [spell.id ?? spell.entityId],
    payoffCards: expected.sources.map(e => e.entityId),
    deityPlayerEntityId: expected.deity.playerEntityId,
    resourceStage: sourceZone === 'hand' ? 'ready-to-cast' : 'must-buy-first' });
  const hooktails = board.filter(unit => ['BG27_005', 'BG27_005_G'].includes(unit.cardId));
  if (hooktails.length && forecast.events.some(event => ['permanent-board-attack', 'permanent-board-stats'].includes(event.kind) || event.kind === 'permanent-stats' && event.trigger === 'sdk-hooktail-tavern-cast'))
    routes.push({ routeId: 'pirate-dragon-spell-scaling',
      keyCards: hooktails.map(unit => unit.id ?? unit.entityId),
      resourceCards: [spell.id ?? spell.entityId],
      payoffCards: board.map(unit => unit.id ?? unit.entityId),
      resourceStage: sourceZone === 'hand' ? 'ready-to-cast' : 'must-buy-first' });
  if (spell.cardId === 'BG35_911') {
    const sources = shop.filter(unit => unit.tags?.CARDTYPE === 'MINION');
    const highest = Math.max(...sources.map(unit => unit.tags.HEALTH));
    const source = sources.find(unit => unit.tags.HEALTH === highest);
    routes.push({ routeId: 'elemental-arcane-absorption',
      keyCards: source ? [source.id ?? source.entityId] : [],
      resourceCards: [spell.id ?? spell.entityId], payoffCards: [targetId],
      resourceStage: sourceZone === 'hand' ? 'ready-to-cast' : 'must-buy-first' });
  }
  const targetGain = forecast.events
    .filter(event => event.kind === 'permanent-stats' && event.targetId === targetId)
    .reduce((total, event) => total + event.attack + event.health, 0);
  if (effect.kind === 'stats' && !effect.scalesWithTavernEffects
    && !effect.scalesWithTavernSpellBuff && !effect.scalesWithBloodGemBuff
    && !effect.transfersAdjacentBloodGems && !effect.conditionalNextTurn
    && targetGain >= 6)
    routes.push({ routeId: 'observed-permanent-stat-growth',
      keyCards: [targetId], resourceCards: [spell.id ?? spell.entityId],
      payoffCards: [targetId], knownStatGain: targetGain,
      resourceStage: sourceZone === 'hand' ? 'ready-to-cast' : 'must-buy-first' });
  return { status: 'deterministic', routes, events: forecast.events, spellGrowthExpected: expected,
    deityExpected:require('./guide-spell-growth').deityExpectation(deity,forecast.nextState.deity),
    ...(acquisitionProjection?{acquisitionProjection}:{}),
    ...(forecast.primarySpellSource||forecast.gemPrimarySource||forecast.guideSources?.length||forecast.spellSiphonSources?.length||forecast.hooktailSources?.length||forecast.azeriteSources?.length||forecast.trinketCastSources?.length?{guideSpellExpected:require('./guide-spell-growth').spellExpectation(forecast,current,castSpell,targetId)}:{}),
    shopGrowthExpected: shopGrowthExpectation(forecast),
    nextBoard: forecast.nextState.board,
    nextShop: forecast.nextState.shop,
    atomicKinds: sourceZone === 'shop' ? ['buy', 'play'] : ['play'],
    observationAfterEachAction: true };
}

function describeFelboarGrowth({ board = [], hand = [], shop = [],
  legalSpellIds = [], cardFor = () => null } = {}) {
  const felboars=board.filter(unit=>unit.cardId==='BG28_633'||unit.cardId==='BG28_633_G');
  if(!felboars.length)return {status:'unsupported',reasons:['felboar-not-on-board']};
  const card=cardFor('BG28_633');
  const verified=felboars.filter(felboar=>{
    if(felboar.cardId!=='BG28_633_G')return true;
    const goldenCard=cardFor('BG28_633_G');
    return goldenCard?.text===card?.text?.replace('获得其属性值','获得其双倍属性值')
      &&goldenCard?.tags?.TAG_SCRIPT_DATA_NUM_2===3;
  });
  if(card?.text!=='在你施放{1}个法术后，吞食酒馆中的一个随从，获得其属性值。<i>（还剩{0}个！）</i>'
    ||card.tags?.TAG_SCRIPT_DATA_NUM_2!==3||!verified.length)
    return {status:'unsupported',reasons:['felboar-effect-version-unverified']};
  const ready=hand.filter(spell=>legalSpellIds.includes(spell.id??spell.entityId)
    &&spell.tags?.CARDTYPE!=='MINION');
  const {countdown}=require('./felboar-spell-counter');
  const known=verified.flatMap(unit=>{const counter=countdown(unit,{advisory:true});return counter?[{unit,...counter}]:[];});
  if(!known.length)return {status:'observation-boundary',reasons:['felboar-counter-unknown']};
  const {unit:felboar,remaining}=known.find(row=>row.remaining<=ready.length)||known[0];
  if(ready.length<remaining)
    return {status:'unsupported',reasons:['castable-spell-resource-shortage'],
      remaining,available:ready.length};
  const sources=shop.filter(unit=>unit.tags?.CARDTYPE==='MINION');
  if(!sources.length)return {status:'observation-boundary',
    reasons:['tavern-consume-source-unobserved']};
  return {status:'observation-boundary',
    reasons:['consumed-tavern-unit-random-or-later-state-dependent'],
    routes:[{routeId:'shopbuff-demon',keyCards:[felboar.id??felboar.entityId],
      resourceCards:ready.slice(0,remaining).map(spell=>spell.id??spell.entityId),
      payoffCards:[felboar.id??felboar.entityId],
      tavernSourceCards:sources.map(unit=>unit.id??unit.entityId)}],
    remaining,atomicKinds:Array(remaining).fill('play'),
    observationAfterEachAction:true};
}

module.exports = { describeSpellGrowth,describeFelboarGrowth };
