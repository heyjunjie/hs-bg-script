'use strict';
const _reqScoutSaleEffect = () => require('./scout-sale-effect');

// Verify a registered sale discovery against the BgState records.
// A sale can open more than one discover (golden printed count 2). Each choice
// record is bound by source/game/turn; authoritative selections are aggregated
// and deduplicated. Settlement may be an attributed hand arrival, a native
// triple under the same sale, or an observed full-hand burn.
const STAGES = ['sale', 'offers', 'sent', 'authoritative', 'arrival'];
const saleWindows=new WeakMap();

const { authoritativeIds, selectionStages } = require('../bg-choice');

function statusOf(chain = {}) {
  const sale = chain.sale || {};
  const list = Array.isArray(chain.histories) ? chain.histories
    : (chain.history ? [chain.history] : []);
  const sourceId = sale.sourceEntityId;
  const need = Number.isSafeInteger(sale.count) && sale.count > 0 ? sale.count : 1;
  const saleOk = !!sale.scoutSaleExpected && Number.isSafeInteger(sourceId)
    && Number.isSafeInteger(sale.controller) && Number.isSafeInteger(sale.turn)
    && typeof sale.gameId === 'string' && sale.gameId.length > 0
    && sale.saleConfirmed === true;
  if (!saleOk) return { status: 'pending:sale', reason: 'sale-prefix-unconfirmed', stages: {} };
  if (!list.length) return { status: 'pending:offers', reason: 'choice-record-missing', stages: {} };

  const per = list.map(history=>selectionStages(history,sourceId,sale.gameId,sale.turn,sale.controller));
  const conflict = per.some(x => x.history.clientConflict || x.history.resultConflict || x.history.offerConflict);
  const scoutTier = Number.isInteger(sale.tier) && _reqScoutSaleEffect().SCOUT_IDS.has(sale.cardId) ? sale.tier : null;
  const offeredCards = new Map(per.flatMap(({history,optionIds})=>optionIds.map((id,index)=>
    [id,history.cardIds?.[index]??history.entityRefs?.[index]?.cardId])));
  const catalog = scoutTier === null ? null : (require('../data/season-card-data').seasonCardData(chain.clientBuild)?.catalog.records
    ?? require('../data/card-catalog.json').records);
  const currentOffers = scoutTier === null || per.every(({history,optionIds})=>
    history.source===sale.cardId&&optionIds.every((id,index)=>{
      const cardId=history.cardIds?.[index]??history.entityRefs?.[index]?.cardId,record=catalog[cardId],card=record?.printed;
      if(card?.type!=='MINION'||card.tier!==scoutTier)return false;
      if(chain.clientBuild!==260747)return true;
      const channels=record.availability.channels;
      return (!record.identity.normalId||record.identity.normalId===cardId)
        &&channels.buddy!==true&&channels.duosExclusive!==true;
    }));
  const selected = new Map(per.flatMap(row=>row.authoritative?row.authIds.map(id=>[id,row.history.id]):[]));
  const authUnion=[...selected.keys()];
  const arrivals = (Array.isArray(chain.arrivals) ? chain.arrivals : (chain.arrival ? [chain.arrival] : []))
    .filter(a => Number.isSafeInteger(a?.entityId));
  const arrived = new Set(arrivals.filter(a => a.zone === 'HAND' && a.controller === sale.controller
    && (a.creator === sourceId || a.lastAffectedBy === sourceId)
    && (scoutTier === null || offeredCards.get(a.entityId) === a.cardId)
    && a.gameId === sale.gameId && a.turn === sale.turn).map(a => a.entityId));
  const burns = (chain.burns ?? []).filter(b => authUnion.includes(b.entityId) && !arrived.has(b.entityId));
  const burned = new Set(burns.map(b => b.entityId));
  const acquisition=chain.generatedAcquisitionReceipt,merged=new Set(acquisition?.incomingIds.filter(id=>
    acquisition.consumedIds.includes(id))??[]);
  const stages = {
    sale: { confirmed: true },
    offers: { confirmed: currentOffers && per.every(x => x.offers), choices: per.length },
    sent: { confirmed: per.every(x => x.sent) },
    authoritative: { confirmed: per.every(x => x.authoritative) && authUnion.length >= need,
      selected: authUnion.length, required: need },
    arrival: { confirmed: !chain.saleWindowOpen&&authUnion.length >= need
        && authUnion.every(id => arrived.has(id) || burned.has(id) || merged.has(id)),
      arrived: [...arrived].filter(id => authUnion.includes(id)).length, required: need - burned.size,
      ...(merged.size ? { merged: merged.size } : {}),
      ...(burned.size ? { burned: burned.size } : {}) },
  };
  const inheritance=sale.family==='stat-inheriting-discover-sale'?{statInheritance:{status:'observed-output-only',predictionVerified:false,
    sourceStats:sale.sourceStats,arrivals:arrivals.filter(a=>authUnion.includes(a.entityId)),
    inputObservations:list.map(h=>h.statInheritanceBeforeInput).filter(Boolean),
    scope:'actual discovered hand stats; transfer reference, source aura order and retention remain unmodeled'}}:{};
  if (conflict) return { status: 'conflict', stages,...inheritance };
  for (const stage of STAGES) {
    if (!stages[stage].confirmed) return { status: 'pending:' + stage, stages,...inheritance };
  }
  const selections=authUnion.map(entityId=>({entityId,choiceId:selected.get(entityId),
    cardId:offeredCards.get(entityId)??null,
    destination:arrived.has(entityId)?'hand':burned.has(entityId)?'burned':'merged'}));
  return { status: 'confirmed', stages,selections,...inheritance,
    ...(acquisition ? {generatedAcquisitionReceipt:acquisition} : {}),
    ...(burns.length ? { overflow: { status: 'confirmed', burns } } : {}) };
}

// All choice records created by THIS sale (same source/game/turn).
function choicesForSale(choiceHistory, sale) {
  const values = choiceHistory?.values ? [...choiceHistory.values()] : Object.values(choiceHistory || {});
  return values.filter(c => c && c.sourceEntityId === sale.sourceEntityId
    && c.gameId === sale.gameId && c.turn === sale.turn);
}

// Every authoritative selected entity currently in the owner's HAND and
// attributed to the seller (creator or LAST_AFFECTED_BY). Live BgState only.
function arrivalsFor(state, sale, histories) {
  const selected = [...new Set(histories.flatMap(h => authoritativeIds(h?.authoritativeResult)))];
  if (!selected.length) return [];
  const entities = state?.entities?.values ? [...state.entities.values()] : [];
  const owner = sale.controller ?? state?.humanPlayer?.()?.playerId;
  const out = [];
  for (const id of selected) {
    const e = entities.find(x => (x.id ?? x.entityId) === id);
    if (!e) continue;
    const zone = e.tags?.ZONE ?? e.zone;
    const controller = e.tags?.CONTROLLER ?? e.controller;
    const lastAffectedBy = e.tags?.LAST_AFFECTED_BY ?? e.lastAffectedBy ?? null;
    const creator = e.tags?.CREATOR ?? e.creator ?? null;
    if (zone !== 'HAND' || controller !== owner) continue;
    if (creator !== sale.sourceEntityId && lastAffectedBy !== sale.sourceEntityId) continue;
    out.push({ entityId: id, cardId: e.cardId, zone, controller, creator, lastAffectedBy,
      gameId: state?.gameId ?? null, turn: state?.turn ?? null,
      ...(sale.family==='stat-inheriting-discover-sale'?{currentStats:{attack:e.tags.ATK,health:e.tags.HEALTH,damage:e.tags.DAMAGE??0}}:{}) });
  }
  return out;
}

function saleBurns(state, sale, histories) {
  const rule=_reqScoutSaleEffect().discoverRuleFor(sale.cardId)?.rule;
  if(!rule)return [];
  const dbfId=rule.dbfId, burns=[];
  for(const h of histories){
    const hand=h.scoutSelectionCapacity;
    if(!hand||hand.held!==hand.max)continue;
    const stage=selectionStages(h,sale.sourceEntityId,sale.gameId,sale.turn,sale.controller);
    if(!stage.offers||!stage.sent||!stage.authoritative
      ||stage.sentIds.length!==1||stage.authIds.length!==1)continue;
    const entityId=stage.authIds[0],cardId=h.cardIds?.[stage.optionIds.indexOf(entityId)],
      row=state.entities.get(entityId), t=row?.tags;
    if(!cardId||row?.cardId!==cardId||t.CONTROLLER!==sale.controller||t.CARDTYPE!=='MINION'
      ||t.CREATOR!==sale.sourceEntityId||t.CREATOR_DBID!==dbfId)continue;
    const moves=row.zoneTransitions||[];
    if(moves.some(z=>z.to==='HAND'))continue;
    const mark=moves.find(z=>z.cardId===cardId&&z.from==='SETASIDE'&&z.to==='GRAVEYARD'
      &&z.channel==='PowerTaskList'&&z.line>hand.line
      &&z.causes?.some(f=>f.type==='TRIGGER'&&f.entityId===sale.sourceEntityId
        &&f.cardId===sale.cardId&&f.owner===sale.controller)
      &&z.causes.some(f=>f.type==='POWER'&&f.cardId==='TB_BaconShop_DragSell'
        &&f.targetId===sale.sourceEntityId&&f.owner===sale.controller));
    if(mark)burns.push({choiceId:h.id,entityId,cardId,line:mark.line,hand});
  }
  return burns;
}

function saleWindow(state,sourceId){
  const window=saleWindows.get(state);
  return window?.gameId===state.gameId&&window.turn===state.turn?window.sales.get(sourceId):null;
}

function beginSale(state,block,cards){
  if(block.type!=='POWER'||block.observation?.channel!=='PowerTaskList')return;
  const actor=state.entities.get(block.entityId);
  if(actor?.cardId!=='TB_BaconShop_DragSell')return;
  const source=state.entities.get(block.targetId),owner=state.humanPlayer()?.playerId,
    scout=_reqScoutSaleEffect(),cardFor=id=>cards.getCard(id,false);
  const rule=scout.discoveryFor(source,cards)?.rule;
  if(!rule||source.tags.CONTROLLER!==owner
   ||source.tags.ZONE!=='PLAY'||actor.tags.CONTROLLER!==owner)return;
  const definition=cardFor(source.cardId);
  if(definition?.dbfId!==rule.dbfId||definition.text!==rule.sourceText)return;
  let window=saleWindows.get(state);
  if(!window||window.gameId!==state.gameId||window.turn!==state.turn){
    window={gameId:state.gameId,turn:state.turn,sales:new Map()};
    saleWindows.set(state,window);
  }
  const triples=require('./triple-reward');
  window.sales.set(source.id,{frameId:block.frameId,sourceCardId:source.cardId,streamId:block.streamId,epoch:block.epoch,
    cardFor,before:triples.captureSelectedAcquisition(state,cardFor),root:null});
}

function endSale(state,block){
  if(block.type!=='POWER'||block.cardId!=='TB_BaconShop_DragSell')return;
  const window=saleWindow(state,block.targetId);
  if(window?.frameId===block.frameId&&block.completed&&block.streamId===window.streamId&&block.epoch===window.epoch)
    window.root=block;
}

function observedMerge(state,sale,histories,window,burns){
  const {root,before,cardFor}=window;
  const owner=sale.controller,selectedArrivals=[];
  for(const choice of histories){
    const stage=selectionStages(choice,sale.sourceEntityId,sale.gameId,sale.turn,owner);
    if(choice.source!==sale.cardId||!stage.offers||!stage.sent||!stage.authoritative||stage.sentIds.length!==stage.authIds.length)continue;
    for(const entityId of stage.authIds){
      const cardId=choice.cardIds?.[stage.optionIds.indexOf(entityId)],row=state.entities.get(entityId);
      if(!cardId||row?.cardId!==cardId||row.tags.CONTROLLER!==owner||row.tags.CARDTYPE!=='MINION'
       ||row.tags.CREATOR!==sale.sourceEntityId)continue;
      const entry=row.zoneTransitions?.find(z=>z.from==='SETASIDE'&&z.to==='HAND'&&z.cardId===cardId
        &&z.channel==='PowerTaskList'&&z.line>before.watermark&&z.line<=root.completedAtSource.line
        &&z.causes?.some(f=>f.frameId===root.frameId)
        &&z.causes.some(f=>f.type==='TRIGGER'&&f.entityId===sale.sourceEntityId&&f.cardId===sale.cardId&&f.owner===owner));
      if(entry)selectedArrivals.push({entityId,cardId,arrivalLine:entry.line});
    }
  }
  if(!selectedArrivals.some(x=>state.entities.get(x.entityId).tags.ZONE!=='HAND'))return null;
  const ledger=state.parser.lifeResourceLedger(),frames=ledger.identityFrames.filter(f=>
    f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'&&f.owner===owner&&f.completed
    &&f.completedAtSource.channel==='PowerTaskList'&&f.parents.some(parent=>parent.frameId===root.frameId));
  if(!frames.length||ledger.streamId!==window.streamId||ledger.epoch!==window.epoch)return null;
  const triples=require('./triple-reward'),after=triples.captureSelectedAcquisition(state,cardFor),
    {handRow}=require('./activation-spell-payout'),handBefore=before.hand.map(handRow).sort((a,b)=>a.id-b.id);
  const result=triples.verifyGeneratedAcquisition({
    sourceEntityId:sale.sourceEntityId,sourceCardId:sale.cardId,owner,heroCardId:before.generatedAcquisition.heroCardId,
    handMax:before.handMax,handBefore,requested:selectedArrivals.length+burns.length,arrivals:selectedArrivals.length,
  },before,after,{handCards:handBefore},{handCards:after.hand.map(handRow)},{
    creatorIds:[sale.sourceEntityId],removedEntityId:sale.sourceEntityId,selectedArrivals,
    acceptCard:r=>selectedArrivals.some(row=>row.entityId===r.id&&row.cardId===r.cardId),
    saleRoot:root,tripleCheckerFrames:frames,
  });
  return result.confirmed?{...result,status:'confirmed'}:null;
}

function darkGiftSale(state, sale, saleConfirmed) {
  if (!saleConfirmed) return { status:'pending:sale', reason:'sale-prefix-unconfirmed', stages:{} };
  const source = state.entities.get(sale.sourceEntityId);
  const gifts = require('./dark-discovery');
  const settlement = require('./dark-gift-settlement');
  const facts = gifts.currentGiftRecords(state);
  const rows = source?.cardId === sale.cardId && source.tags.CONTROLLER === sale.controller
    && sale.gameId === state.gameId && sale.turn === state.turn && facts
    ? settlement.sourceGiftChoices(state, source) : [];
  const receipts = rows.map(row => row.receipt);
  const matchingTier = rows.length > 0 && rows.every(({choice}) =>
    settlement.matchesGiftPool(choice,facts,{minTier:sale.tier,maxTier:sale.tier}));
  const selected = new Set(receipts.flatMap(row => row.selectedEntityIds ?? []));
  const arrivals = new Set(receipts.filter(row => row.actualGainConfirmed)
    .flatMap(row => row.arrivals.map(arrival => arrival.arrivalEntityId)));
  const stages = {
    sale:{confirmed:true}, offers:{confirmed:matchingTier,choices:rows.length},
    sent:{confirmed:rows.every(({choice}) => selectionStages(choice,choice.sourceEntityId,sale.gameId,sale.turn,sale.controller).sent)},
    authoritative:{confirmed:selected.size === sale.count,selected:selected.size,required:sale.count},
    arrival:{confirmed:selected.size === sale.count && arrivals.size === selected.size
      && [...selected].every(id => arrivals.has(id)),arrived:arrivals.size,required:sale.count},
  };
  const pending = STAGES.find(stage => !stages[stage].confirmed);
  if(pending)return {status:'pending:'+pending,stages,darkGiftChoices:receipts};
  const selections=rows.flatMap(({choice,receipt})=>receipt.selectedEntityIds.map(entityId=>({entityId,choiceId:choice.id,
    cardId:choice.cardIds[choice.entityIds.indexOf(entityId)],destination:'hand'})));
  return {status:'confirmed',stages,selections,darkGiftChoices:receipts};
}

function fromState({ state, sale, saleConfirmed }) {
  if (sale.family === 'timewarp-dark-gift-sale') return darkGiftSale(state, sale, saleConfirmed);
  const histories = choicesForSale(state?.choiceHistory, sale);
  if (!histories.length) return { status: 'pending:offers', reason: 'choice-record-missing', stages: {} };
  const window=saleWindow(state,sale.sourceEntityId),burns=saleBurns(state,sale,histories);
  return statusOf({ sale: { ...sale, saleConfirmed }, histories,
    clientBuild:state.parser?.gameType==='GT_BATTLEGROUNDS'?state.parser.clientBuild:null,
    saleWindowOpen:!!window&&!window.root,
    generatedAcquisitionReceipt:window?.root&&observedMerge(state,sale,histories,window,burns),
    arrivals: arrivalsFor(state, sale, histories), burns });
}

function capture({ sale, choiceHistory, choiceId, arrival }) {
  const history = choiceHistory?.get?.(choiceId) || choiceHistory?.[choiceId] || null;
  if (!history) return { status: 'pending:offers', reason: 'choice-record-missing', stages: {} };
  return statusOf({ sale, history, arrival });
}

function uiRounds() {
  return { status: 'unknown', reason: 'ui-round-count-not-observed' };
}

module.exports={selectionStages, statusOf, capture, fromState, beginSale, endSale, choicesForSale, choiceForSale: choicesForSale,
  arrivalsFor, uiRounds, authoritativeIds, STAGES };
