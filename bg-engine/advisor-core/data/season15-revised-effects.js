'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('./season-card-data');
const { keysForBuild } = require('./current-bonus-keywords');

// Rules whose old per-card binding describes a different version. The catalog
// provides form-specific values, related card identities and live slot defaults.
function revisedEffect(facts) {
  if (facts.availability?.rulesetId !== 'hsdata-260747-37.2.2') return null;
  const cardId = facts.identity.cardId;
  const record = seasonCardData(SEASON_15_BUILD).catalog.records[cardId];
  if (!record || record.identity.dbfId !== facts.identity.dbfId
      || record.printed.templateText !== facts.printed.templateText
      || !record.printed.scriptSlots.every((n, i) => facts.printed.scriptSlots?.[i] === n)) return null;
  const wheel = require('./season15-yogg-wheel').wheelRule(cardId);
  if (wheel) return wheel;
  const { normalId, relatedIds } = record.identity;
  const gold = Boolean(normalId);
  const copies = gold ? 2 : 1;
  const slot = n => ({ basis: 'current-script-slot', slot: n, value: record.printed.scriptSlots[n - 1] });
  const pair = () => ({ attack: slot(1), health: slot(2) });
  const effect = (operation, fields) => ({ operation, ...fields });
  const board = { owner: 'self', zone: 'BOARD' };
  const deity = { owner: 'self', zone: 'RESERVED_DEITY' };
  const hand = { owner: 'self', zone: 'HAND' };
  const add = (targets, stats = pair()) => effect('add-stats', { targets, ...stats });
  const generate = (card, count) => effect('generate-card', { cardId: card, count, destination: 'HAND' });
  const buffDeity = () => add(deity);
  const improve = (scope, duration) => effect('improve-source-effect', { scope, duration });
  const rule = (events, effects, fields = {}) => {
    const names = Array.isArray(events) ? events : [events];
    return { triggers: names.map(event => ({ event, owner: 'self' })),
      effects: names.flatMap(trigger => effects.map(item => ({ ...item, trigger })))
        .map((item, sequence) => ({ ...item, sequence })),
      ...fields };
  };
  const self = {...board,selector:'self'};
  const all = {...board,count:'all'};
  const invocationIds = ['BG37_890','BG37_891','BG37_892','BG37_893'];
  const invocationKeywords = ['DIVINE_SHIELD','TAUNT','REBORN','WINDFURY'];
  const keywords = keysForBuild(SEASON_15_BUILD);
  const supply = (pool,count=copies,extra={}) => effect('generate-cards',{pool,count,destination:'HAND',...extra});
  const cast = (id,count=copies,options={}) => effect('cast-spell',{cardId:id,count,...options});
  const mission = (objective, reward, counter={remaining:slot(1),threshold:slot(2)}) =>
    rule('mission-completed',[reward],{counter:{kind:objective,...counter},limits:{oncePerSource:true}});
  const active = (cost,effects,fields={}) => rule('activate',effects,{
    cost:{type:'gold',amount:cost},executionStatus:'requires-current-legal-option',...fields});
  const spell = effects => rule('spell-cast',effects,{cost:{type:'none',value:0,basis:'held-tavern-spell'},executionStatus:'requires-current-legal-option'});
  const permanentRace = (race,stats=pair()) => ({...add({owner:'self',zone:'ALL_ZONES',race,count:'all'},stats),duration:'match'});
  const nextTurn = 'until-next-owner-turn';
  const bonusCount = {from:'distinct-friendly-bonus-keywords',keywords};
  const gem = (targets,count) => effect('play-blood-gems',{targets,count});
  const grant = (targets,keyword,count=1) => effect('grant-keyword',{targets,keyword,count});
  const selected = {selector:'current-legal-minion-target'};
  const handReward = (operation,pool,fields={}) => effect(operation,{
    pool,count:copies,destination:'HAND',capacity:'current-hand-limit',random:true,...fields,
  });
  const discover = (pool,fields={}) => handReward('discover-card',pool,{
    requiresObservedOffers:true,repeatOrder:'select-then-resolve',...fields,
  });
  const drawObservations = {random:true,observationRequired:['current-eligible-pool','source-linked-hand-arrival']};
  const choiceObservations = {random:true,observationRequired:[
    'current-client-offers','authoritative-selection','source-linked-hand-arrival',
  ]};
  switch (normalId ?? cardId) {
    case 'BGS_123': return rule('battlecry',[
      handReward('generate-card',{cardType:'MINION',race:'ELEMENTAL'}),
    ],drawObservations);
    case 'BG34_319': return rule(['battlecry','deathrattle','rally'],[
      handReward('generate-card',{cardType:'MINION',tier:6}),
    ],drawObservations);
    case 'BGS_020': return rule('battlecry',[
      discover({cardType:'MINION',race:'MURLOC'},{condition:'owner-controls-other-murloc'}),
    ],choiceObservations);
    case 'BG28_550': return rule('battlecry',[
      discover({cardType:'BATTLEGROUND_SPELL'}),
    ],choiceObservations);
    case 'BG26_525': return rule('battlecry',[
      discover({cardType:'MINION',race:'DEMON'},{resultBinding:'selected-demon'}),
      effect('deal-damage',{targets:{owner:'self',zone:'HERO'},amountFrom:'selected-card-tier',
        after:'each-selected-demon'}),
    ],{...choiceObservations,observationRequired:[...choiceObservations.observationRequired,'selection-linked-hero-damage']});
    case 'BG32_340': return rule('battlecry',[
      effect('destroy-entity',{targets:{...board,race:'UNDEAD',count:1,selector:'current-legal-option',
        requiresCurrentLegalOptions:true}}),
      discover({cardType:'MINION',race:'UNDEAD'},{condition:'selected-friendly-undead-destroyed'}),
    ],{...choiceObservations,observationRequired:['selected-friendly-undead-death',...choiceObservations.observationRequired]});
    case 'BG29_503': return rule('battlecry',[
      effect('discover-and-magnetize',{targets:{...board,race:'MECH',count:1,selector:'current-legal-option',
        requiresCurrentLegalOptions:true},pool:{cardType:'MINION',race:'MECH',keyword:'MAGNETIC'},count:copies,
        requiresObservedOffers:true,repeatOrder:'select-then-resolve',random:true}),
    ],{random:true,observationRequired:['current-client-offers','authoritative-selection','source-linked-magnetic-attachment']});
    case 'BG28_518': return {...spell([
      handReward('generate-card',{cardType:'MINION',race:'same-type-as-selected-minion'},{
        targets:{...selected,zones:['BOARD','SHOP'],count:1},exclude:'selected-card-id',
        fallback:{cardId:'BG28_521t',condition:'no-valid-minion'},
      }),
    ]),random:true,observationRequired:['current-effective-selector-types','source-linked-hand-arrival-or-merge']};
    case 'BG28_521': return {...spell([
      discover({cardType:'MINION',race:'majority-friendly-type'},{
        fallback:{cardId:'BG28_521t',condition:'no-valid-minion'},
      }),
    ]),random:true,observationRequired:['current-effective-board-types',...choiceObservations.observationRequired]};
    case 'BG35_912': return {...spell([
      effect('persistent-shop-race-stats',{targets:{owner:'tavern',zone:'SHOP',cardType:'MINION',count:'all',
        typeFrom:{...selected,zones:['BOARD','SHOP'],count:1,requiresCurrentLegalOptions:true}},...pair(),duration:'match',
        marker:'BG_ShopBuff_MultiRace',resultLayerCardId:'BG_ShopBuff_MultiRace_Ench'}),
    ]),observationRequired:['current-offered-typed-selector','source-linked-player-mark','actual-eligible-shop-recipients']};
    case 'BG_ShopBuff_MultiRace_Ench': return rule('enchantment-attached',[
      effect('bind-current-shop-stat-layer',{targets:{owner:'tavern',zone:'SHOP',cardType:'MINION',selector:'attached-entity'},
        parent:'BG_ShopBuff_MultiRace',sourceCardId:'BG35_912',scope:'already-applied-attached-layer',
        amountFrom:'source-linked-applied-shop-increment',duration:'while-attached'}),
    ],{observationRequired:['player-mark-or-source-spell-origin','attached-shop-entity-observed-stat-changes']});
    case 'BG32_873': return rule('friendly-hero-damaged',[
      effect('rewind-damage',{targets:'friendly-hero',amount:'just-dealt-damage'}),
      effect('add-stats',{targets:{owner:'shop-controller',zone:'SHOP',count:'all'},...pair(),duration:'turn'}),
    ]);
    case 'BG33_823': return rule('gold-spent',[
      effect('generate-card',{pool:{family:'BOUNTY'},count:1,destination:'HAND',random:true}),
    ],{random:true,counter:{remaining:slot(1),threshold:slot(3),reset:'after-proc'}});
    case 'BG34_690': return rule('deathrattle',[
      effect('player-race-stat-aura',{race:'UNDEAD',stat:'ATK',amount:slot(1),condition:'combat',duration:'match',zones:'wherever-they-are'}),
      effect('player-race-stat-aura',{race:'UNDEAD',stat:'ATK',amount:slot(2),condition:'outside-combat',duration:'match',zones:'wherever-they-are'}),
    ],{exclusiveConditions:true});
    case 'BG36_109': return rule('card-enters-owner-hand',[
      effect('add-stats',{targets:{owner:'friendly',zone:'RESERVED_DEITY',count:1},...pair(),duration:'phase-dependent'}),
    ]);
    case 'BGS_041': return rule('owner-battlecry-triggered',[
      effect('add-stats',{targets:{owner:'friendly',zone:'BOARD',count:'all',race:'DRAGON'},...pair(),duration:'phase-dependent'}),
    ]);
    case 'BG34_444': return spell([
      effect('register-refresh-trigger',{duration:'match',effect:effect('add-stats',{
        targets:{owner:'shop-controller',zone:'SHOP',count:1,selection:'random'},...pair(),random:true,
      })}),
    ],{random:true});
    case 'BG31_330': return rule('battlecry',[
      effect('reduce-purchase-cost',{targets:{owner:'self',zone:'PLAYER'},appliesTo:'tavern-spell',
        currency:'gold',amount:copies,minimumCost:0,uses:1,consumeOn:'tavern-spell-bought',
        duration:'until-next-eligible-purchase',marker:'BG31_330e'}),
    ],{observationRequired:['source-linked-discount','observed-tavern-spell-price-and-payment']});
    case 'BG34_856':
    case 'BG34_865': return rule(cardId.startsWith('BG34_856')?'deathrattle':'battlecry',[
      effect('register-refresh-trigger',{marker:'BG34_854pe',duration:'match',repetitions:copies,
        effect:effect('add-stats',{targets:{owner:'tavern',zone:'SHOP',cardType:'MINION',count:1,selector:'random'},
          ...pair(),random:true})}),
    ],{random:true,observationRequired:['current-source-script-slots','source-linked-player-mark','actual-refresh-recipient']});
    case 'BG35_150': return rule('battlecry',[
      effect('schedule-refresh-add-card',{targets:{owner:'tavern',zone:'SHOP'},cardId:'BG35_150t',
        count:copies,refreshes:gold?3:slot(1),marker:'BG35_150pe'}),
    ],{observationRequired:['current-refresh-stock','source-linked-stock-update','observed-refresh-consumption']});
    case 'BG35_152': return rule('battlecry',[
      effect('persistent-shop-stats',{targets:{owner:'tavern',zone:'SHOP',cardType:'MINION',count:'all',maxTier:3},
        ...pair(),duration:'match',marker:'BG35_152pe'}),
    ],{observationRequired:['current-source-script-slots','source-linked-player-mark','actual-eligible-shop-recipients']});
    case 'BG35_152pe': return rule('owner-tavern-refreshed',[
      effect('persistent-shop-stats',{targets:{owner:'tavern',zone:'SHOP',cardType:'MINION',count:'all',maxTier:3},
        ...pair(),resultLayerCardId:'BG35_152e',duration:'while-attached'}),
    ],{observationRequired:['owned-player-mark-values','attributed-eligible-shop-recipient']});
    case 'BG35_152e': return rule('enchantment-attached',[
      effect('add-stats',{targets:{owner:'tavern',zone:'SHOP',cardType:'MINION',selector:'attached',maxTier:3},
        ...pair(),sourceCardId:'BG35_152pe',duration:'while-attached'}),
    ],{observationRequired:['current-recipient-and-parent-marker','actual-attachment-values']});
    case 'TB_BaconShopBadsongE': return rule('enchantment-attached',[
      effect('read-source-linked-copy-marker',{duration:'while-attached',
        host:'actual-attached-entity',source:'creator-entity-and-matching-creator-dbf',
        hostCost:'current-host-COST-only',shopPayment:'separate-buyer-quote-and-settlement'}),
    ],{executionStatus:'source-and-host-observation',observationRequired:['current-marker-host-and-creator',
      'distinct-buyer-quote-and-paid-currency'],semanticUnresolved:['unobserved-source-specific-copy-transformations']});
    case 'BG_OldGod': return {
      triggers:[{event:'combat-start'},{event:'friendly-aberration-died'}],
      effects:[effect('track-deity-awakening',{trigger:'combat-start',owner:'self',zone:'SECRET',sequence:0,
        identity:{slot:6,corroboratingTag:'BACON_EVOLUTION_CARD_ID'},
        remaining:{slot:1},attack:{slot:2},health:{slot:3},threshold:{slot:4},
        source:'owned-active-deity-sigil'}),
      effect('awaken-reserved-deity',{trigger:'friendly-aberration-died',sequence:1,
        condition:'owned-remaining-count-reaches-zero',position:'most-recent-qualifying-death',
        selectedBy:'current-owned-sigil-identity',capacity:'native-combat-board-limit'})],
      executionStatus:'owned-secret-and-current-combat-counter',
      observationRequired:['active-owned-sigil-stats-and-remaining','natural-awakening-source-and-position'],
    };
    case 'BG32_201': return rule('friendly-board-space-available',[
      effect('summon',{cardId:'BG32_201t',count:slot(1),perAvailableSlot:1,
        after:'all-start-of-combat-effects',location:'friendly-board',attackImmediately:true,
        remaining:'consume-one-before-each-immediate-attack'}),
    ],{limits:{perCombat:slot(1)},duration:'combat',executionStatus:'fixed-season15-combat-sdk'});
    case 'BG32_MagicItem_960': return {
      triggers:[{event:'combat-start'},{event:'friendly-board-space-available'}],
      effects:[{operation:'add-stats',trigger:'combat-start',sequence:0,
        targets:{...hand,cardType:'MINION',selector:'highest-current-health',ties:'random-one'},
        attack:{value:4,basis:'printed'},health:{value:4,basis:'printed'},retainSelectedEntity:true},
      {operation:'summon-copy',trigger:'friendly-board-space-available',sequence:1,from:'same-buffed-held-entity',
        after:'all-start-of-combat-effects',count:1,requiresStillInHand:true,capacity:'native-combat-board-limit'}],
      duration:'combat',limits:{perCombat:1},executionStatus:'fixed-season15-combat-sdk',
    };
    case 'BG30_MagicItem_822':
    case 'BG30_MagicItem_822t2': return rule('friendly-board-space-available',[
      effect('summon-copy',{count:slot(2),from:{owner:'self',selector:'first-summon-this-combat'},
        after:'all-start-of-combat-effects',requiresFreeSlots:slot(2),snapshot:'first-summon-before-copy',
        timingBasis:'fixed-season15-combat-sdk'}),
    ],{limits:{perCombat:1},duration:'combat',observationRequired:['actual-first-summon-and-client-copy-order']});
    case 'BG35_MagicItem_154': return rule('owner-plays-minion',[effect('consume-minion-for-stats',{
      condition:{sourceRace:'DEMON',playedBy:'self'},targets:{...board,race:'DEMON',exceptPlayedEntity:true,
        selector:'one-eligible-other-demon'},meal:{owner:'tavern',zone:'SHOP',cardType:'MINION',count:1},
      statsFrom:'actual-consumed-shop-entity',removeMeal:true,modifiers:'current-owned-consume-modifiers',
      ifEmpty:'no-meal-or-no-recipient-no-effect',
    })],{random:true,observationRequired:['same-trigger-eater-and-consumed-shop-entity','owned-claw-current-modifiers']});
    case 'BG30_MagicItem_303': return rule('friendly-board-space-available',[
      effect('summon',{cardId:'BG_TTN_401',count:slot(1),destination:'BOARD',
        after:'all-start-of-combat-effects',capacity:'native-combat-board-limit'}),
    ],{limits:{perCombat:1},duration:'combat'});
    case 'BG30_MagicItem_440': return rule('friendly-board-space-available',[
      effect('summon-copy',{count:1,from:{owner:'self',race:'MECH',selector:'first-death-this-combat'},
        exact:true,after:'all-start-of-combat-effects',capacity:'native-combat-board-limit'}),
    ],{limits:{perCombat:1},duration:'combat'});
    case 'BGS_078': return rule('rally',[
      effect('trigger-minion-ability',{ability:'deathrattle',repetitions:copies,
        targets:{...board,selector:'leftmost-eligible',filter:'valid-deathrattle',count:1,exceptSource:true},
        targetTiming:'snapshot-at-activation',requiresCarrierDeath:false}),
    ],{duration:'combat',executionStatus:'fixed-season15-combat-sdk'});
    case 'BGFYM_000':
    case 'BGFYM_009':
    case 'BGFYM_011': {
      const awaken = 'friendly-aberration-died';
      const summon = {
        operation:'summon', trigger:awaken, sequence:0, cardId, count:1,
        from:deity, statsFrom:'stored-deity-stats', requiresCounterRemaining:0,
        position:'most-recent-qualifying-death', capacity:'native-combat-board-limit',
        condition:'same-owner-reserved-deity-is-eligible-to-awaken',
      };
      const common = {
        counter:{kind:'friendly-aberration-deaths-this-combat',threshold:slot(1),decrementOn:awaken,reset:'combat-start'},
        duration:'combat', executionStatus:'fixed-season15-combat-sdk',
        observationRequired:['same-owner-deity-secret-and-stored-stats','qualifying-combat-death-order'],
      };
      if ((normalId ?? cardId) === 'BGFYM_000') return {
        ...common, triggers:[{event:awaken},{event:'after-awaken'}],
        effects:[summon,{
          operation:'add-stats',trigger:'after-awaken',sequence:1,
          targets:{...board,alive:true,exceptSource:true,count:'all'},
          attack:{basis:'source-current-attack',multiplier:copies},
          health:{basis:'source-current-health',multiplier:copies},
          allocation:'total-shared-across-eligible-targets', ifNoEligibleTargets:'no-effect',
          simulatorAllocation:{basis:'fixed-season15-cthun-afterAwaken',perAxis:'floor-total-divided-by-target-count',
            remainder:'one-to-each-distinct-random-target',attackAndHealth:'separate-draws'},
        }],
        semanticUnresolved:['client-allocation-of-individual-stat-shares-unobserved'],
      };
      if ((normalId ?? cardId) === 'BGFYM_009') return {
        ...common, triggers:[{event:awaken},{event:'deathrattle'}],
        effects:[summon,{
          operation:'return-deity-to-sleep',trigger:'deathrattle',sequence:1,targets:deity,
          counter:{resetTo:slot(2),decrementOn:awaken,excludeDeities:true},repeatable:'each-deathrattle',
        }],
      };
      return {
        ...common, triggers:[{event:awaken},{event:'deathrattle'}],
        effects:[summon,{
          operation:'summon-copy',trigger:'deathrattle',sequence:1,
          from:{owner:'self',race:'ABERRATION',excludeDeities:true,selector:'first-deaths-this-combat'},
          count:slot(2), statsFrom:['maxAttack','maxHealth'], capacity:'native-combat-board-limit',
        }],
      };
    }
    case 'BG27_HERO_801p2e': return rule('attached-state',[
      effect('restrict-play', {
        condition:{creatorCardId:'BG37_HERO_301p',creatorDbfId:136237},
        targets:{...hand,selector:'same-owned-attached-card',requiresTag:'LITERALLY_UNPLAYABLE'},
        remainingGold:{basis:'current-script-slot',slot:1,value:null}, duration:'while-source-lock-is-observed',
      }),
    ],{
      executionStatus:'passive-trigger', receiptStatus:'attachment-bound-to-actual-card-and-creator',
      observationRequired:['owned-attached-hand-entity','current-source-and-lock-tags'],
      semanticUnresolved:['attachment-release-and-restored-legal-play-unobserved'],
    });
    case 'BG22_402': return rule('combat-start',[
      {...add(self),repeats:{perDistinctFriendlyMinionType:copies}},
      effect('grant-random-keyword',{targets:self,keywords,countPerDistinctFriendlyMinionType:copies})],{duration:'combat',random:true});
    case 'BG24_003': return rule('own-turn-end',[add({...all,race:'DRAGON'},{attack:slot(2),health:slot(2)}),
      improve('source-buff','permanent')]);
    case 'BG25_032': return rule('card-enters-owner-hand',[{...add({...board,race:'PIRATE',exceptSource:true,count:1}),repeats:copies}]);
    case 'BG26_800': return rule('deathrattle',[effect('summon',{cardId:'BG26_800t',count:2*copies,printedStats:[0,1],keywords:['TAUNT']})]);
    case 'BG26_814': return rule('battlecry',[{...add({...selected,race:'PIRATE'},{attack:slot(1),health:slot(2)}),
      repeats:copies,scaling:'gold-spent-this-turn'}]);
    case 'BG30_124': return {triggers:[{event:'friendly-undead-summoned'},{event:'friendly-undead-summon-no-space'}],
      effects:[{...add(self),trigger:'friendly-undead-summoned',sequence:0},
        {...add(self,{attack:slot(3),health:slot(4)}),trigger:'friendly-undead-summon-no-space',sequence:1}],duration:'permanent'};
    case 'BG30_129': return rule('friendly-summon-no-space',[add(all)],{duration:'permanent'});
    case 'BG31_871': return rule('owner-tavern-spell-cast',[effect('consume-minion-for-stats',{
      targets:{...board,race:'DEMON',exceptSource:true,selector:'random-other-friendly'},
      meal:{owner:'tavern',zone:'SHOP',cardType:'MINION',selector:'random',count:1},
      statsFrom:'actual-consumed-shop-entity',statsFactor:copies,removeMeal:true,modifiers:'current-owned-consume-modifiers',
      ifEmpty:'no-meal-or-no-recipient-no-effect',
    })],{random:true,observationRequired:['same-trigger-eater-and-consumed-shop-entity']});
    case 'BG32_892': return rule('owner-tavern-spell-cast',[effect('deal-damage',{targets:{zone:'HERO',owner:'self'},amount:1}),
      add({...all,race:'DEMON'})],{repeats:copies});
    case 'BG33_826': return rule('owner-tavern-spell-cast',[{...add({...all,race:'PIRATE'}),repeats:copies}]);
    case 'BG33_893': return rule('owner-card-play',[{...add({...all,race:'MURLOC'}),condition:{playedTierAtMost:slot(3)}}]);
    case 'BGS_121': return rule('deathrattle',[supply('minion',copies,{race:'ELEMENTAL',random:true})]);
    case 'BG28_814': return spell([effect('grant-trigger',{targets:{...selected,owner:'friendly'},
      event:'own-turn-end',effect:add(self)})]);
    case 'BG33_817': return spell([add({...all,requiredKeyword:'DIVINE_SHIELD'})]);
    case 'BG35_149': return spell([add(selected),add({...all,race:'MURLOC'})]);
    case 'BG34_Giant_305': return rule('avenge',[generate('BG20_GEM',copies),
      effect('increase-blood-gem-bonus',{attack:copies,health:copies,duration:'match'})],{counter:{friendlyDeaths:slot(1)}});
    case 'BG32_237t': case 'BG32_237_Gt': return rule('choose-one',[effect('increase-tavern-spell-stat-bonus',{attack:slot(1),duration:'match'})]);
    case 'BG32_237t2': case 'BG32_237_Gt2': return rule('choose-one',[effect('increase-tavern-spell-stat-bonus',{health:slot(1),duration:'match'})]);
    case 'BG36_305': return rule('discard-self',[add(all),buffDeity(),improve('future-growing-oozes','match')],{tripleEligible:false});
    case 'BG36_305e': return rule('enchantment-attached',[add({...board,selector:'attached-minion'})],
      {executionStatus:'source-and-host-observation'});
    case 'BG36_305pe': return rule('enchantment-attached',[
      effect('read-player-counter',{field:'GrowingOozesDiscardedThisGame',value:slot(1),ownerTag:4898}),
    ],{executionStatus:'owned-player-counter-observation'});
    case 'BG37_170': return mission('mechs-magnetized-to-source',effect('multiply-stats',{targets:self,multiplier:gold?3:2}));
    case 'BG37_516': return mission('cards-added-to-hand',effect('increase-tavern-spell-stat-bonus',{attack:slot(3),health:slot(4),duration:'match'}));
    case 'BG37_Giant_170': return rule('self-sold',[supply('magnetic-satellite',2,{inheritFromSource:['stats',...keywords],...(gold?{golden:true}:{})})]);
    case 'BG37_Giant_230': return rule(['battlecry','deathrattle','rally'],[effect('grant-or-advance-locked-chest',{
      cardId:relatedIds[0],countIfAbsent:1,advanceTurnsIfPresent:slot(1)})]);
    case 'BG37_Giant_301': return active(slot(1),[generate(relatedIds[0],slot(2))]);
    case 'BG37_Giant_302': return rule('deathrattle',[generate(relatedIds[0],copies)]);
    case 'BG37_Giant_307': return rule('own-turn-end',[supply('chromadrake'),effect('trigger-battlecry',{from:'generated-chromadrakes'})]);
    case 'BG37_Giant_522': return {...active(slot(1),[supply('tavern-spell',slot(2))]),
      triggers:[{event:'activate'},{event:'owner-spell-cast',source:'linked-generated-cohort'}],
      effects:[{...supply('tavern-spell',slot(2)),trigger:'activate',random:true,sequence:0},
        {operation:'discard-card',from:'remaining-linked-cohort',afterCasts:copies,trigger:'owner-spell-cast',sequence:1}]};
    case 'BG37_Giant_523': return rule('identity-state',[{...add({...self,zone:'ALL_ZONES'}),multiplier:'cards-discarded-this-game'}]);
    case 'BG37_Giant_524': return rule('owner-spell-targets-self',[generate(relatedIds[0],copies)],
      {limits:{perTurn:slot(2),remaining:slot(1)}});
    case 'BG37_Giant_805': return active(slot(1),[effect('discover-and-teach-spell-to-generated-murloc',{
      pool:'tavern-spell',stats:[1,1],destination:'HAND',repeats:copies})]);
    case 'BG37_Giant_815': return rule('friendly-quilboar-played',[generate('BG20_GEM',copies),gem(self,copies)]);
    case 'BG37_Giant_816': return rule(['battlecry','deathrattle'],[supply('keyword-blood-gem',copies,{
      cardIds:['BG20_GEM_Taunt','BG20_GEM_DivineShield','BG20_GEM_Reborn']})]);
    case 'BG37_Giant_825': return active(slot(1),[effect('destroy-minion',{targets:{...board,exceptSource:true,selector:'chosen'}}),
      effect('grant-deathrattle',{targets:self,duration:nextTurn,effect:{operation:'summon-copy',from:'destroyed-minion',count:copies}})]);
    case 'BG37_Giant_880': return spell([effect('gain-gold',{amount:slot(1),scaling:'owner-turns-held'})]);
    case 'BG37_Giant_882': return spell([effect('discover-card',{pool:'minion',race:'majority-friendly-type',withDarkGift:true,count:1})]);
    case 'BG37_Giant_895': return rule('self-sold',[effect('discover-card',{pool:'minion',tier:slot(1),withDarkGift:true,count:copies,tierGrowth:'each-owner-turn'})]);
    case 'BG37_Giant_899': return active(slot(1),[effect('discover-card',{pool:'minor-timewarp',cardType:'MINION',chronumCost:2,count:copies})]);
    case 'BG37_Giant_910': return active(0,[effect('guess-opponent-minion',{opponent:'next'}),
      effect('copy-card',{from:'correctly-guessed-minion',destination:'HAND',count:copies,condition:'guess-correct'})]);
    case 'BG37_Giant_911': return active(slot(1),[effect('discover-card',{pool:'minion',matchTypeOf:{...board,exceptSource:true,selector:'chosen'},count:copies})]);
    case 'BG34_Giant_032': return rule('friendly-elemental-played',[effect('persistent-shop-stats',{targets:{zone:'SHOP',cardType:'MINION'},...pair(),duration:'match'})]);
    case 'BG34_Giant_205': return rule('own-turn-end',[{...add({...board,selector:'one-per-minion-type'}),scaling:'tavern-spells-cast-this-turn'}]);
    case 'BG34_Giant_319': return {triggers:[{event:'own-turn-end'},{event:'owner-card-play'}],
      effects:[{...add(all),trigger:'own-turn-end',sequence:0},
        {...improve('source-buff','permanent'),trigger:'owner-card-play',condition:{playedTierAtMost:3},sequence:1}]};
    case 'BG34_Giant_333': return rule('self-sold',[supply('minion',slot(1),{tier:7,random:true,countGrowth:'each-owner-turn'})]);
    case 'BG34_PreMadeChamp_013': return rule('gold-spent',[effect('persistent-shop-stats',{
      targets:{zone:'SHOP',cardType:'MINION'},attack:slot(3),health:slot(4),duration:'match'})],{counter:{remaining:slot(1),threshold:slot(5),reset:'on-payout'}});
    case 'BG34_PreMadeChamp_076': return active(slot(2),[supply('blood-gem-counting-as-tavern-spell',slot(1))]);
    case 'BG37_515': return rule('deathrattle',[effect('discard-card',{from:'HAND',selector:'rightmost',count:slot(1)}),
      effect('summon',{cardId,count:1,condition:'discard-cost-paid'})]);
    case 'BG37_Giant_232': return active(slot(1),[effect('discover-card',{pool:'minion',golden:true,tier:slot(2),count:copies})]);
    case 'BG37_Giant_400': return rule(['battlecry','deathrattle','rally'],[generate(relatedIds[0],copies)]);
    case 'BG37_Giant_526': return active(0,[effect('discard-card',{from:'HAND',count:'all'}),{...add(all),multiplier:'actual-discard-count'}]);
    case 'BG37_Giant_528': return rule('deathrattle',[{...buffDeity(),scaling:'cards-discarded-this-game'}]);
    case 'BG37_Giant_529': return rule('owner-card-discard',[effect('copy-card',{from:'discarded-card',destination:'HAND',count:1})],
      {limits:{perTurn:slot(2),remaining:slot(1)}});
    case 'BG37_Giant_533': return active(slot(1),[effect('discover-card',{pool:'minion',race:'MECH',keyword:'MAGNETIC',count:slot(2)})]);
    case 'BG37_Giant_535': case 'BG37_Giant_830': return rule(['battlecry','deathrattle'],[generate(relatedIds[0],copies)]);
    case 'BG37_Giant_811': return rule('blood-gem-played-on-minion',[
      {...grant({selector:'blood-gem-target'},'KEYWORD_RESILIENT'),duration:nextTurn}],{limits:{perTurn:slot(2),remaining:slot(1)}});
    case 'BG37_Giant_822': return rule('deathrattle',[effect('grant-deathrattle',{targets:{...board,race:'UNDEAD',exceptSource:true},
      effect:{operation:'summon',cardId,count:1}})]);
    case 'BG37_Giant_885': return spell([effect('discover-card',{pool:'minion',tier:6,withDarkGift:true,count:2})]);
    case 'BG37_Giant_886': return spell([effect('copy-original-minion',{from:selected,destination:'HAND',count:1}),
      effect('choose-dark-gift',{targets:{selector:'original-copy-in-hand'}})]);
    case 'BG37_Giant_892': return active(slot(1),[effect('discover-card',{pool:'minion',minTier:slot(2),race:'majority-friendly-type',withDarkGift:true,count:copies})]);
    case 'BG37_Giant_893': return active(slot(1),[effect('discover-card',{pool:'major-timewarp',chronumCost:2,count:copies})]);
    case 'BG37_Giant_894': return {triggers:[{event:'deathrattle'},{event:'minion-played'}],effects:[
      {...add({...board,selector:'one-per-minion-type'}),duration:'permanent',trigger:'deathrattle',sequence:0},
      {...improve('source-buff','permanent'),trigger:'minion-played',condition:'typeless-minion-played',sequence:1}]};
    case 'BG37_Giant_897': return active(slot(1),[effect('discover-card',{pool:'darkmoon-prize',tier:slot(2),count:copies})]);
    case 'BG37_Giant_900': return rule('deathrattle',[effect('summon',{token:'Plant',count:2*copies,printedStats:[1,1]})]);
    case 'BG37_Giant_902': return rule('owner-card-play',[add({...all,minTierFrom:'played-card-tier'})]);
    case 'BG34_Giant_066': return rule('identity-state',[effect('extra-shop-spell',{count:slot(1)}),
      effect('increase-tavern-spell-stat-bonus',{attack:2*copies,health:2*copies,duration:'while-source-active'})]);
    case 'BG34_Giant_067': return rule('own-turn-end',[generate('BGS_115',copies)]);
    case 'BG34_Giant_202': return rule('owner-deathrattle-triggered',[{...add(self),duration:'permanent'}]);
    case 'BG34_Giant_581': return rule('friendly-beast-died',[{...add(self),duration:'permanent'}]);
    case 'BG22_HERO_002p': case 'BG22_HERO_003p':
      return rule('friendly-board-space-available',[effect('summon-copy',{
        from:{...board,selector:cardId==='BG22_HERO_002p'?'highest-attack':'highest-health'},count:1})],
        {limits:{minRound:7,perCombat:1},duration:'combat'});
    case 'BG23_HERO_201p': return {triggers:[{event:'minion-sold'},{event:'friendly-board-space-available',phase:'combat'}],
      effects:[{operation:'increase-stored-tentacle-stats',attack:1,health:1,trigger:'minion-sold',sequence:0},
        {operation:'summon',token:'tentacle',statsFrom:'current-hero-power',keywords:['TAUNT'],count:1,limit:'once-per-combat',
          trigger:'friendly-board-space-available',sequence:1}],observationRequired:['current-tentacle-stat-pair']};
    case 'BG25_HERO_103p': return {triggers:[{event:'hero-power-used'},{event:'combat-start'},{event:'friendly-board-space-available'}],
      cost:{type:'gold',value:record.printed.cost,basis:'printed-default'},executionStatus:'requires-current-legal-option',
      effects:[{operation:'mark-minion',targets:{...board,selector:'chosen'},trigger:'hero-power-used',sequence:0},
        {operation:'destroy-minion',targets:{selector:'marked-minion'},trigger:'combat-start',sequence:1},
        {operation:'summon-copy',from:'marked-destroyed-minion',exact:true,count:1,limit:'once-per-mark',
          trigger:'friendly-board-space-available',sequence:2}]};
    case 'BG22_HERO_000p_Alt': return {triggers:[{event:'hero-power-used'},{event:'friendly-board-space-available',phase:'next-combat'}],
      effects:[{operation:'remove-shop-minion',targets:{zone:'SHOP',selector:'chosen'},trigger:'hero-power-used',sequence:0},
        {operation:'launch-stored-shop-minion',targets:{owner:'enemy',random:true},trigger:'friendly-board-space-available',sequence:1}],
      cost:{type:'gold',value:record.printed.cost,basis:'printed-default'},executionStatus:'requires-current-legal-option'};
    case 'BG34_Giant_082': return rule('avenge',[effect('increase-gold-cap',{amount:slot(2)})],{counter:{friendlyDeaths:slot(1)}});
    case 'BG34_Giant_209': return rule('own-turn-end',[cast(relatedIds[0],copies,{targets:{...board,selector:'adjacent',race:'MECH'}})]);
    case 'BG34_Giant_300': return rule('friendly-hero-damaged',[
      effect('rewind-damage',{targets:{owner:'self',zone:'HERO'}}),add({...all,race:'DEMON'},{health:slot(3)})]);
    case 'BG34_Giant_583': return active(slot(2),[
      effect('consume-friendly-minion',{targets:{...board,exceptSource:true},statsFactor:copies}),effect('gain-gold',{amount:slot(1)})]);
    case 'BG34_Giant_604': return active(slot(1),[effect('increase-gold-cap',{amount:slot(2)})]);
    case 'BG37_Giant_304': return rule(['battlecry','rally'],[effect('add-to-future-refresh',{cardId:relatedIds[0],count:copies,refreshes:slot(1)})]);
    case 'BG37_Giant_305': return active(slot(1),[effect('consume-shop-minions',{
      targets:{zone:'SHOP',cardType:'MINION',selector:'chosen'},count:1,statsFactor:copies,inheritKeywords:keywords})]);
    case 'BG37_Giant_306': return active(slot(1),[cast(relatedIds[0],copies,{targets:{...board,selector:'self-and-another-friendly'}})]);
    case 'BG37_Giant_520': return active(slot(1),[effect('discard-card',{from:'HAND',count:1}),
      {...grant({...board,race:'ABERRATION',selector:'leftmost'},'REBORN',copies),duration:'permanent'}]);
    case 'BG37_Giant_521': return rule('source-gains-stats',[effect('add-stats-from-entity',{targets:deity,
      from:'actual-source-stat-gain',factor:copies,condition:{outsideCombat:true,phase:'recruit'}})]);
    case 'BG37_Giant_525': return rule('owner-card-discard',[effect('inherit-keywords-and-stats',{
      from:'discarded-minion',condition:{discardedCardType:'MINION'},keywords,statsFactor:copies,targets:self})]);
    case 'BG37_Giant_835': return rule('friendly-elemental-played',[effect('cast-random-spell',{
      cardIds:invocationIds,count:copies,targets:{selector:'played-elemental'}})]);
    case 'BG37_Giant_836': return active(slot(1),[effect('sell-minion',{targets:{...board,selector:'chosen'}}),
      effect('inherit-keywords-and-stats',{from:'sold-minion',targets:self,statsFactor:copies,keywords})]);
    case 'BG37_Giant_891': return active(slot(1),[effect('multiply-stats',{targets:{...board,selector:'lowest-attack',count:2},multiplier:gold?3:2})]);
    case 'BG37_Giant_896': return rule('owner-tavern-spell-cast',[effect('cast-spell-copy',{condition:{target:'friendly-minion'},
      from:'just-cast-tavern-spell',targets:{selector:'left-neighbor-of-target'},count:copies})]);
    case 'BG37_HeroPowerSpell_000': case 'BG37_HeroPowerSpell_001': case 'BG37_HeroPowerSpell_003':
    case 'BG37_HeroPowerSpell_004': case 'BG37_HeroPowerSpell_005':
      return rule('card-bought',[effect('set-secondary-hero-power',{cardId:relatedIds[0],owner:'self'})],{duration:'match'});
    case 'BG34_Giant_362': return rule('deathrattle',[cast(relatedIds[0],2*copies)]);
    case 'BG34_Giant_680': return {triggers:[{event:'attack-damage'},{event:'rally'}],effects:[
      {operation:'cleave-damage',trigger:'attack-damage',targets:{selector:'neighbors-of-attack-target'},sequence:0},
      {...grant(self,'DIVINE_SHIELD'),trigger:'rally',condition:{otherFriendlyGolden:true},sequence:1}]};
    case 'BG34_PreMadeChamp_022': return rule('own-turn-end',[cast(relatedIds[0],2*copies)]);
    case 'BG34_PreMadeChamp_078': return active(slot(2),[effect('discard-card',{from:'HAND',count:1}),
      {...gem(all,slot(1)),condition:{paidByDiscard:true}}]);
    case 'BG37_176': return rule('friendly-divine-shield-prevented-damage',[effect('add-stat',{
      stat:'ATK',amountFrom:'prevented-damage',multiplier:copies,targets:self})]);
    case 'BG37_181': return rule('friendly-divine-shield-lost',[{...grant(self,'DIVINE_SHIELD'),condition:{shieldLoser:'another-friendly'}}]);
    case 'BG37_Giant_171': return rule('own-turn-end',[cast(relatedIds[0],copies,{additionalRepeats:{per:'friendly-shielded-minion',count:copies}})]);
    case 'BG37_Giant_172': return rule('combat-start',[effect('grant-or-reinforce-shield',{
      targets:{...board,selector:'adjacent'},extraAbsorptionsIfShielded:slot(1)})]);
    case 'BG37_Giant_231': return rule('purchase',[effect('reduce-card-cost',{amount:slot(1),filter:'minion-stat-tavern-spell'})]);
    case 'BG37_Giant_233': return rule('shop-offer-created',[effect('replace-shop-offer',{
      filter:{cardType:'MINION',tierAtMost:gold?3:2},replacementPool:'bounty'})]);
    case 'BG37_Giant_303': return rule('avenge',[cast(relatedIds[0],copies)],{counter:{friendlyDeaths:slot(1)}});
    case 'BG37_Giant_401': return active(slot(2),[effect('trigger-end-of-turn',{targets:all,repeats:copies})]);
    case 'BG37_Giant_402': return rule('purchase',[effect('reduce-card-cost',{amount:copies,filter:{zone:'SHOP',cardType:'MINION',keyword:'BATTLECRY'}})]);
    case 'BG37_Giant_500': return rule('minion-played',[effect('trigger-card-effects',{targets:{selector:'played-friendly-minion'},
      filter:{anyKeywords:['DEATHRATTLE','BACON_RALLY']},triggerExisting:['deathrattle','rally'],repeats:copies})]);
    case 'BG37_Giant_502': {
      const target = {...selected,race:'DEMON',exceptSource:true};
      return active(slot(1),[add(target,{health:slot(2)}),grant(target,'KEYWORD_RESILIENT')]);
    }
    case 'BG37_Giant_503': return rule('owner-tavern-spell-cast',[effect('add-to-future-refresh',{cardId:relatedIds[0],refreshes:1,count:slot(1)})]);
    case 'BG37_Giant_531': return rule('deathrattle',[effect('add-stats-from-entity',{targets:deity,from:'source-maximum-attack',factor:copies})]);
    case 'BG37_Giant_532': return rule('identity-state',[grant(self,'MAGNETIC'),grant(self,'KEYWORD_RESILIENT')],{duration:'printed'});
    case 'BG37_Giant_534': return rule('combat-start',[effect('add-stats-from-entity',{targets:self,from:'deity',factor:copies})]);
    case 'BG37_Giant_801': return rule('battlecry',[effect('make-golden',{targets:{...selected,race:'MURLOC',exceptSource:true},count:copies})]);
    case 'BG37_Giant_810': return rule('gold-spent',[gem({...all,race:'QUILBOAR'},copies)],
      {counter:{remaining:slot(1),threshold:slot(3),reset:'on-payout'}});
    case 'BG37_Giant_812': return rule(['battlecry','activate'],[gem({...all,exceptSource:true},slot(1))],
      {cost:{type:'gold',amount:slot(2),appliesTo:'activate'},executionStatus:'requires-current-legal-option'});
    case 'BG37_Giant_823': return rule('friendly-deathrattle-minion-died',[
      effect('increase-tavern-spell-stat-bonus',{attack:slot(1),duration:'match'})]);
    case 'BG37_Giant_826': return active(slot(1),[effect('copy-original-minion',{
      from:{...board,random:true,excludeTimewarped:true},count:copies,destination:'HAND'})]);
    case 'BG37_Giant_831': return active(slot(1),[effect('multiply-stats',{targets:{zone:'SHOP',cardType:'MINION',count:'all'},multiplier:gold?3:2})]);
    case 'BG37_Giant_887': return spell([effect('modify-refresh',{kind:'helpful-refresh',frequency:'sometimes',duration:'this-turn'})]);
    case 'BG37_Giant_889': return spell(keywords.map(keyword=>grant(selected,keyword)));
    case 'BG37_Giant_901': return active(slot(1),[effect('add-stats-from-entity',{targets:{...board,exceptSource:true,selector:'chosen'},from:'source',factor:copies})]);
    case 'TB_BaconShop_HP_038':
      return rule('own-turn-start',[generate(relatedIds[0],2),
        {...generate(relatedIds[0],1),recipients:'each-other-player'}]);
    case 'BG30_103':
      return mission('source-survives-combat',generate('TB_BaconShop_Triples_01',copies),{});
    case 'BG37_001': return mission('cards-bought',effect('discover-card',{pool:'minion',tier:4,count:copies}));
    case 'BG37_005': return rule('identity-state',[grant(self,'KEYWORD_RESILIENT')],{duration:'printed'});
    case 'BG37_006': return rule('self-attacked',[supply('tavern-spell')],{random:true});
    case 'BG37_007': return rule('identity-state',[{...add({...self,zone:'ALL_ZONES'}),
      multiplier:'total-damage-taken-by-friendly-hero-this-game'}],{duration:'match'});
    case 'BG37_007e': return rule('enchantment-attached',[
      effect('read-source-linked-history-layer',{host:'attached-pain-promoter',source:'same-minion-and-form',
        counter:'HeroDamageTakenThisGame',value:'already-included-in-host-stats',
        attack:'source-script-slot-1-times-counter',health:'source-script-slot-2-times-counter'}),
    ],{executionStatus:'source-and-host-observation'});
    case 'BG37_008': return mission('times-attacked',supply('minion',copies,{race:'DEMON',golden:true,random:true}));
    case 'BG37_009': return rule('own-turn-end',[effect('discount-next-purchase',{
      amount:slot(1),uses:copies,filter:{cardType:'MINION',keyword:'BATTLECRY'}})]);
    case 'BG37_011': return { ...active(slot(1),[cast(relatedIds[0])]),
      triggers:[{event:'activate'},{event:'friendly-dragon-played'}],
      effects:[{...cast(relatedIds[0]),trigger:'activate',sequence:0},
        {operation:'refresh-activation',trigger:'friendly-dragon-played',targets:self,sequence:1}]};
    case 'BG37_012': return rule('own-turn-end',[supply('chromadrake')],{random:true});
    case 'BG37_013': return rule('self-sold',[generate(relatedIds[0],copies)]);
    case 'BG37_014': return rule('deathrattle',[{...add({...all,race:'ELEMENTAL'}),repeats:copies,
      scaling:'friendly-elementals-played-this-game'}]);
    case 'BG37_015': case 'BG37_016':
      return rule(normalId==='BG37_015'||cardId==='BG37_015'?'own-turn-end':['battlecry','deathrattle'],
        [supply('elemental-invocation',copies,{cardIds:invocationIds})],{random:true});
    case 'BG37_018': return rule('friendly-board-space-available',[
      effect('summon',{cardId:relatedIds[0],count:1,inheritKeywords:{from:'source',pool:keywords}})],{limits:{perCombat:1}});
    case 'BG37_019': return {triggers:[{event:'friendly-divine-shield-lost'},{event:'friendly-magnetic-attached'}],
      effects:[{...add(all),trigger:'friendly-divine-shield-lost',sequence:0},
        {...improve('source-buff','permanent'),trigger:'friendly-magnetic-attached',sequence:1}]};
    case 'BG37_022': return rule('minion-played',[supply('tavern-spell',copies,{tier:slot(3)})],
      {counter:{remaining:slot(1),threshold:slot(2),reset:'on-payout'},random:true});
    case 'BG37_023': return rule('own-turn-end',[effect('cast-spell-copy',{from:{...hand,selector:'leftmost-tavern-spell'},
      preferredTarget:'self-if-legal',count:copies,consumeOriginal:false})]);
    case 'BG37_031': return rule('own-turn-start',[effect('reduce-card-cost',{targets:{zone:'SHOP',count:2},
      amount:slot(1),random:true})]);
    case 'BG37_033': return rule('card-bought',[{...add({...all,race:'PIRATE'}),condition:{purchaseCostAtMost:2},repeats:copies}]);
    case 'BG35_431': return rule('own-turn-end',[{...gem({...board,count:'all',exceptSource:true},copies),
      repeats:{base:1,additionalPerDistinctKeyword:1,keywords}}]);
    case 'BG37_034': return rule('friendly-bonus-keyword-gained',[gem({...board,count:'all',exceptSource:true},slot(1))]);
    case 'BG37_035': return active(slot(2),[{...gem({...board,exceptSource:true,selector:'chosen'},slot(1)),
      scaling:bonusCount}]);
    case 'BG37_037': return mission('spells-cast-on-source',effect('increase-blood-gem-bonus',{attack:slot(3),health:slot(4),duration:'match'}));
    case 'BG37_038': return rule('gold-spent',[effect('grant-random-keyword',{targets:self,keywords,count:copies,duration:nextTurn})],
      {counter:{remaining:slot(1),threshold:slot(3),reset:'on-payout'},random:true});
    case 'BG37_039': return rule('friendly-summon-no-space',[add({...board,selector:'highest-health'})]);
    case 'BG37_041': case 'BG37_322': return rule('battlecry',[generate(relatedIds[0],copies)]);
    case 'BG37_042': return mission('friendly-minions-died',permanentRace('UNDEAD',{attack:slot(2)}),{remaining:slot(1),threshold:slot(3)});
    case 'BG37_049': return rule('friendly-aberration-summoned',[
      {...add({...board,selector:'summoned-minion'},{attack:slot(1)}),scaling:'cards-discarded-this-game'}]);
    case 'BG37_050': return rule('friendly-aberration-summoned',[add(self),buffDeity()]);
    case 'BG37_051': return rule('deathrattle',[effect('summon',{cardId:'BGFYM_002t',count:2*copies,
      printedStats:[1,1],gainAttackFrom:'source-attack'})]);
    case 'BG37_052': return active(0,[effect('discard-card',{from:'HAND',selector:'chosen-and-neighbors'}),
      effect('gain-gold',{amountPerActuallyDiscarded:copies})]);
    case 'BG37_054': return rule('avenge',[add(deity,{attack:slot(2),health:slot(3)})],{counter:{friendlyDeaths:slot(1)}});
    case 'BG37_110': return rule('owner-spell-targets-self',[effect('summon',{token:'Skeleton',printedStats:[1,1],count:copies})],
      {limits:{perTurn:slot(2),remaining:slot(1)}});
    case 'BG37_173': return rule('owner-spell-targets-self',[cast(relatedIds[0])]);
    case 'BG37_178': return rule('friendly-divine-shield-lost',[effect('increase-tavern-spell-stat-bonus',{attack:copies,duration:'match'})]);
    case 'BG37_180': return mission('friendly-divine-shields-lost',supply('minion',2*copies,{race:'MECH',keyword:'MAGNETIC',random:true}));
    case 'BG37_182': return rule('self-attacked',[grant({...board,exceptSource:true,distinct:true},'DIVINE_SHIELD',copies)]);
    case 'BG37_231': return active(slot(1),[effect('reduce-card-cost',{targets:{zone:'SHOP',count:'all'},amount:slot(2)})]);
    case 'BG37_232': return rule('self-sold',[effect('refresh-shop',{}),effect('add-to-shop',{pool:'bounty',count:2*copies,cost:1})]);
    case 'BG37_238': return rule('purchase',[effect('set-purchase-cost',{targets:self,currency:'gold',value:2})]);
    case 'BG37_304': return rule(['deathrattle','rally'],[generate(relatedIds[0],copies)]);
    case 'BG37_312': return active(slot(1),[effect('grant-random-keyword',{targets:{...selected,exceptSource:true},count:slot(2),keywords,duration:nextTurn})]);
    case 'BG37_314': return mission('owner-turn-end-source-attack-at-least',effect('increase-gold-cap',{amount:slot(2)}),{threshold:slot(1)});
    case 'BG37_318': return rule('own-turn-end',[add({...board,selector:'one-per-minion-type'}),improve('source-buff','permanent')]);
    case 'BG37_321': return active(slot(1),[effect('discover-card',{pool:'deathrattle-minion',count:copies}),
      effect('copy-deathrattle',{from:'discovered-minions',targets:self,duration:nextTurn})]);
    case 'BG37_323': return rule('avenge',[effect('increase-tavern-spell-stat-bonus',{attack:slot(2),health:slot(3),duration:'match'})],
      {counter:{friendlyDeaths:slot(1)}});
    case 'BG37_324': return mission('damage-dealt-by-source',supply('minion',copies,{tier:7,random:true}));
    case 'BG37_325': return rule('battlecry',[generate(relatedIds[0],slot(1))]);
    case 'BG37_326': return rule('deathrattle',[generate(relatedIds[0],slot(1))]);
    case 'BG37_327': case 'BG37_521': return rule('rally',[generate(relatedIds[0],copies)]);
    case 'BG37_328': return rule('owner-spell-targets-self',[permanentRace('BEAST')]);
    case 'BG37_330': return rule('deathrattle',[effect('summon',{token:'Ape',count:1,...pair(),scaling:'tavern-spells-cast-this-game'})]);
    case 'BG37_400': return mission('friendly-board-full',{...add(all,{attack:slot(2),health:slot(3)}),duration:'permanent'},{});
    case 'BG37_510': return rule('avenge',[effect('deal-damage',{targets:{owner:'enemy',zone:'BOARD',selector:'highest-health'},
      amountFrom:'source-attack',repeats:copies})],{counter:{friendlyDeaths:slot(1)}});
    case 'BG37_512': return active(slot(1),[effect('discard-card',{from:'HAND',count:1}),
      {...grant({...board,race:'ABERRATION',selector:'leftmost'},'REBORN',copies),duration:nextTurn}]);
    case 'BG37_512e2': return rule('enchantment-attached',[
      {...grant({...board,selector:'attached-minion'},'REBORN'),duration:nextTurn},
    ],{executionStatus:'source-and-host-observation'});
    case 'BG37_514': return rule(['battlecry','deathrattle'],[generate(relatedIds[0],copies)]);
    case 'BG37_862': return active(slot(3),[effect('increase-spell-stats',{targets:{...hand,selector:'chosen-minion-stat-tavern-spell'},...pair()})]);
    case 'BG37_863': return mission('damage-dealt-by-source',generate(relatedIds[0],copies));
    case 'BG37_864': return rule('battlecry',[{...add({...hand,cardType:'MINION',count:1}),scaling:'tavern-spells-cast-this-turn'}]);
    case 'BG37_870': return active(slot(1),[effect('destroy-minion',{targets:{...board,race:'UNDEAD',exceptSource:true}}),
      effect('gain-gold',{amount:slot(2),condition:'target-destroyed'})]);
    case 'BG37_871': return active(slot(1),[cast(relatedIds[0],copies,{targets:{...selected,race:'UNDEAD',exceptSource:true}})]);
    case 'BG37_876': return rule('friendly-deathrattle-minion-died',[permanentRace('UNDEAD',{attack:slot(1)})]);
    case 'BG37_883': return rule('own-turn-end',[{...add({...all,race:'ELEMENTAL'}),
      repeats:{base:copies,additionalPerDistinctKeyword:copies,keywords}}]);
    case 'BG37_886': return mission('friendly-bonus-keyword-gained',generate(relatedIds[0],copies));
    case 'BG37_887': return rule('friendly-bonus-keyword-gained',[{...add(self),repeats:copies}]);
    case 'BG37_888': return rule('friendly-bonus-keyword-gained',[{...add(all),repeats:copies}]);
    case 'BG37_311': return spell([effect('grant-trigger',{targets:{...all,race:'DRAGON'},event:'own-turn-end',effect:add(self)})]);
    case 'BG37_320': return spell([permanentRace('BEAST')]);
    case 'BG37_890': case 'BG37_891': case 'BG37_892': case 'BG37_893': {
      const keyword = invocationKeywords[invocationIds.indexOf(cardId)];
      return spell([{...add(selected),duration:'permanent'},
        {...grant(selected,keyword),condition:{targetRace:'ELEMENTAL'},duration:nextTurn,attachmentCardId:cardId+'e'}]);
    }
    case 'BG37_890e': case 'BG37_891e': case 'BG37_892e': case 'BG37_893e':
      return rule('enchantment-attached',[
        {...grant({...board,selector:'attached-minion'},invocationKeywords[invocationIds.indexOf(cardId.slice(0,-1))]),duration:nextTurn},
      ],{executionStatus:'source-and-host-observation'});
    case 'BG37_891e2':
      return rule('enchantment-attached',[{...add({...board,selector:'attached-minion'}),duration:'permanent'}],
        {executionStatus:'source-and-host-observation'});
    case 'BG37_894': return spell(invocationIds.map(id=>generate(id,1)));
    case 'BG37_900': return spell([effect('grant-deathrattle',{targets:{...selected,race:'UNDEAD'},
      effect:effect('summon',{token:'Skeleton',count:1,printedStats:[1,1]})})]);
    case 'BG37_901': return spell([effect('cast-random-tavern-spell',{count:slot(1),preferredTarget:'chosen-minion-if-legal'})]);
    case 'BG31_301': return active(slot(2),[effect('trigger-end-of-turn',{targets:{...board,exceptSource:true},repeats:copies})]);
    case 'BG33_884': return rule('friendly-rally-minion-attacks',[gem(all,slot(1))]);
    case 'BG23_017':
      return rule(['battlecry', 'deathrattle'], [effect('increase-blood-gem-bonus', pair())], {duration:'match'});
    case 'BG26_805':
      return rule('combat-start', [{ ...add(all, { attack: copies, health: 0 }), duration: 'combat' }]);
    case 'BG31_300':
      return rule('battlecry', [cast(relatedIds[0], copies, { targets: { ...selected, owner: 'friendly' } })]);
    case 'BG25_016':
      return rule('rally', [effect('remove-keywords', { targets: { selector:'current-attack-target' },
        keywords: ['TAUNT', 'REBORN', 'KEYWORD_RESILIENT'] })]);
    case 'BG26_523':
      return {triggers: [{event:'friendly-hero-damaged'}, {event:'own-turn-end'}],
        effects:[{...add({...board, race:'DEMON', count:'all'}), trigger:'friendly-hero-damaged', sequence:0},
          {...improve('source-buff','permanent'), trigger:'own-turn-end', sequence:1}]};
    case 'BG27_556':
      return rule('friendly-board-space-available', [effect('summon-from-hand', {
        targets:{...hand, race:'MURLOC', selector:'highest-attack'}, count:slot(1), duration:'combat'})],
        {limits:{perCombat:1}, duration:'combat'});
    case 'BG28_603':
      return {triggers:[{event:'spell-cast'}, {event:'friendly-board-space-available', phase:'combat'}],
        effects:[{operation:'schedule-summon',trigger:'spell-cast',count:slot(3),sequence:0},
          {operation:'summon',trigger:'friendly-board-space-available',token:'Beetle',...pair(),keywords:['TAUNT'],
            remaining:slot(3),limitedBy:'board-capacity',sequence:1}], executionStatus:'requires-current-legal-option'};
    case 'BG28_633':
      return rule('owner-spell-cast', [effect('consume-shop-minions', {count:1, statsFactor:copies})],
        {counter:{remaining:slot(1),threshold:slot(2), reset:'on-payout'}, duration:'permanent'});
    case 'BG29_300':
      return rule('self-damaged', [add({...hand, cardType:'MINION',count:1})], {random:true});
    case 'BG31_148':
      return rule('battlecry',[{...add({...board,exceptSource:true,count:'all'}),
        repeats:{base:1,plus:'distinct-friendly-bonus-keywords',keywords:keysForBuild(SEASON_15_BUILD)}}]);
    case 'BG32_235':
      return rule('own-turn-end',[{...add({...board,selector:'adjacent'}),
        repeats:{base:1,plus:'friendly-golden-count'}}]);
    case 'BG32_237':
      return rule('choose-one',[effect('increase-tavern-spell-stat-bonus',{alternatives:[{attack:slot(1)},{health:slot(1)}]})],
        {duration:'match', executionStatus:'selection-requires-live-options'});
    case 'BG34_950':
      return {triggers:[{event:'activate', owner:'self'}, {event:'minion-bought', condition:'next-after-activation-this-turn'}],
        cost:{type:'gold', value:0, basis:'printed-default'}, executionStatus:'requires-current-legal-option',
        effects:[{operation:'schedule-next-purchase-buff', trigger:'activate',expires:'owner-turn-end',sequence:0},
          {...add({...hand, selector:'purchased-minion'}),trigger:'minion-bought',sequence:1},
          {operation:'multiply-stats', multiplier:gold?3:2,targets:{...hand,selector:'purchased-minion'},trigger:'minion-bought',sequence:2}]};
    case 'BG35_602':
      return rule('friendly-beast-summoned',[add({...board,selector:'summoned-beast'},{attack:slot(2)}),
        improve('source-attack-buff','permanent')]);
    case 'BG35_814':
      return rule('mission-completed',[effect('grant-keyword',{keyword:'DIVINE_SHIELD',targets:{...board,selector:'self'}})],
        {counter:{kind:'source-attack-at-least',threshold:slot(1)},limits:{oncePerSource:true},duration:'permanent'});
    case 'BG36_098':
      return rule('self-sold',[generate(relatedIds[0],copies)]);
    case 'BG36_100':
      return {triggers:[{event:'self-sold'}, {event:'owner-spell-cast',source:'linked-generated-cohort'}],
        random:true,effects:[{operation:'generate-cards',pool:'tavern-spell',count:2*copies,destination:'HAND',trigger:'self-sold',sequence:0},
          {operation:'discard-card',from:'remaining-linked-cohort',afterCasts:copies,count:copies,trigger:'owner-spell-cast',sequence:1}]};
    case 'BG36_113':
      return rule('deathrattle',[buffDeity()]);
    case 'BG36_116':
      return rule('deathrattle',[effect('summon',{cardId:relatedIds[0],count:copies}),
        add({...board,count:'all'},{attack:slot(1)})]);
    case 'BG36_241':
      return rule('rally',[effect('cast-spell',{cardId:relatedIds[0],count:copies})]);
    case 'BG34_320': return rule('rally',[
      {...add({...board,selector:'one-per-distinct-minion-type'}),duration:'permanent',targetTiming:'new-selection-per-repeat'},
      {...improve('source-rally-buff','permanent'),
        attackStep:{basis:'printed-base-script-slot',slot:1,value:record.printed.scriptSlots[0]},
        healthStep:{basis:'printed-base-script-slot',slot:2,value:record.printed.scriptSlots[1]}}],{
      repeats:copies,random:true,repeatOrder:'select-apply-then-improve-each-time',
      sequenceBasis:'build-260747-client-card-text-and-printed-slots',
      observationRequired:['current-source-attack-and-health-slots','natural-same-game-selected-recipients-and-next-recruit-retention']});
    case 'BG36_344':
      return rule('card-discovered',[{...add({...board,race:'PIRATE',exceptSource:true,count:'all'}),
        scaling:'golden-minions-played-this-game'}]);
    case 'BG36_762':
      return rule('owner-spell-targets-self',[effect('persistent-shop-stats',{targets:{owner:'tavern',zone:'SHOP',cardType:'MINION'},...pair()})],
        {duration:'match'});
    case 'BG36_763':
      return rule('mission-completed',[generate(relatedIds[0],copies)],
        {counter:{kind:'damage-dealt-by-source',threshold:slot(2),remaining:slot(1)},limits:{oncePerSource:true}});
    case 'BG36_854':
      return rule(['battlecry','deathrattle'],[generate(relatedIds[0],copies)]);
    case 'BGFYM_005':
      return rule('owner-card-discard',[buffDeity(),improve('source-deity-buff','permanent')]);
    case 'BGS_018':
      return rule('deathrattle',[add({owner:'self',zone:'ALL_ZONES',race:'BEAST',count:'all'})], {duration:'match'});
    default: return null;
  }
}

module.exports = { revisedEffect };
