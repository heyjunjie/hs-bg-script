'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const IDS = new Set(['BG37_232', 'BG37_232_G']);
const SELL = 'TB_BaconShop_DragSell';
const ZONES = new Set(['GRAVEYARD', 'SETASIDE', 'REMOVEDFROMGAME']);
const TYPES = new Set(['MINION', 'SPELL', 'BATTLEGROUND_SPELL']);
const whole = n => Number.isSafeInteger(n) && n >= 0;
const entityId = e => e.id ?? e.entityId;

function createBountyShopSale({ runtime, current, activity, slots, season, captureRefresh, refreshReceipt, pricing }) {
  function inspect(ctx, action, cardFor) {
    if (ctx?.clientBuild !== 260747 || action.kind !== 'sell') return null;
    const source = ctx.board.find(e => entityId(e) === action.entityId && IDS.has(e.cardId));
    if (!source || !current.visible(source,{types:['MINION'],zones:['PLAY']})
      || source.tags.CONTROLLER !== ctx.playerId || activity.read(source,'SILENCED').value !== false
      || activity.read(source,'DORMANT').value !== false) return null;
    const record = season(ctx.clientBuild).catalog.records[source.cardId], card = cardFor(source.cardId);
    const context = runtime.stamp(ctx), count = slots.read(source,1).value, sellValue = source.tags.BACON_SELL_VALUE ?? 1;
    if (card?.dbfId !== record.identity.dbfId || card.text !== record.printed.templateText
      || !context || !whole(count) || count === 0 || !whole(sellValue)) return null;
    return { context, sellerId:entityId(source), sellerCardId:source.cardId, count, sellValue };
  }

  function capture(state,action,cardFor) {
    const ctx = runtime.fromState(state,cardFor), ledger = state.parser.lifeResourceLedger();
    if (!ctx || ledger.lost) return null;
    const refreshObservation = captureRefresh(state,action,cardFor), raw = state.entities.get(action.entityId);
    const buyers = pricing.observe(state), shopOwner = ctx.botPlayerId;
    const rows = [...state.entities.values()].filter(e=>e.tags.CONTROLLER===shopOwner&&e.tags.ZONE==='PLAY'
      && TYPES.has(e.tags.CARDTYPE)).map(e=>{
      const needed=state.currentEntity(e),card=cardFor(e.cardId);
      return {id:e.id,cardId:e.cardId,bounty:card?.tags?.BACON_BOUNTY===1&&e.tags.CARDTYPE!=='MINION',
        quote:pricing.currency(needed)==='gold'?pricing.currentPrice(needed,buyers,{},cardFor):null,
        moves:e.zoneTransitions??[]};
    });
    return {selection:inspect(ctx,action,cardFor),refreshObservation,rows,
      departures:raw?.zoneTransitions??[],playerEntityId:state.humanPlayer()?.entityId,
      mark:ledger.watermark(), frames:ledger.identityFrames.filter(f=>f.bountyShopSale===action.entityId),
      goldEvents:ledger.events.filter(e=>e.owner===ctx.playerId&&['RESOURCES_USED','TEMP_RESOURCES'].includes(e.tag))};
  }

  function verify(action,before,after) {
    const expected=action.bountyShopSaleExpected,p=before.bountyShopSaleProof,q=after.bountyShopSaleProof;
    const out={status:'unobserved',saleObserved:false,refreshObserved:false,quotedBounties:[]};
    if(!p||!q||!equal(p.selection,expected)||!equal(p.refreshObservation.context,q.refreshObservation.context)
      ||p.mark.streamId!==q.mark.streamId||p.mark.epoch!==q.mark.epoch) return out;
    const frames=q.frames.filter(f=>f.completed&&f.channel==='PowerTaskList'&&f.line>p.refreshObservation.line
      &&f.completedAtSource?.line<=q.refreshObservation.line);
    if(frames.length!==1)return out;
    const [frame]=frames;
    const inSale=e=>e.channel==='PowerTaskList'&&e.line>frame.line&&e.line<=frame.completedAtSource.line
      &&e.causes?.some(f=>f.frameId===frame.frameId&&f.cardId===SELL&&f.owner===expected.context.playerId);
    const departed=q.departures.some(e=>e.cardId===expected.sellerCardId&&e.from==='PLAY'&&ZONES.has(e.to)&&inSale(e));
    const money=q.goldEvents.filter(e=>e.entityId===p.playerEntityId&&inSale(e)
      &&e.causes.some(f=>f.cardId===SELL&&f.entityId===frame.entityId&&f.type==='POWER'));
    const paid=money.every(e=>whole(e.prev)&&whole(e.value))&&money.reduce((sum,e)=>
      sum+(e.tag==='RESOURCES_USED'?e.prev-e.value:e.value-e.prev),0)===expected.sellValue;
    if(!departed||!paid)return out;
    out.saleObserved=true;
    const stock=refreshReceipt(action,{...before,refreshObservation:p.refreshObservation},{...after,refreshObservation:q.refreshObservation});
    const added=new Set(stock.added?.map(row=>row.entityId));
    const arrivals=q.rows.filter(e=>added.has(e.id)&&e.moves.some(move=>move.cardId===e.cardId&&move.to==='PLAY'&&inSale(move)));
    out.refreshObserved=stock.shopReplaced===true&&arrivals.some(e=>!e.bounty);
    if(!out.refreshObserved||stock.freshOptions!==true)return out;
    out.quotedBounties=arrivals.filter(e=>e.bounty&&e.quote?.price===1).map(({id,cardId,quote})=>({entityId:id,cardId,quote}));
    if(out.quotedBounties.length===expected.count)out.status='confirmed';
    return out;
  }

  function validate(state,action,cardFor) {
    return equal(inspect(runtime.fromState(state,cardFor),action,cardFor),action.bountyShopSaleExpected);
  }
  return { inspect, capture, verify, validate };
}

module.exports = { createBountyShopSale, IDS };
