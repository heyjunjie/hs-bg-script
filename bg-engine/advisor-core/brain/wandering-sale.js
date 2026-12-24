'use strict';
// Seller quantity and real arrival only. Random identities and linked-use
// counters never enter the planning inventory before the game supplies them.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),runtime=require('./spell-runtime-context'),
 link=require('./wandering-spell-link'),payout=require('./activation-spell-payout'),
 frozen=require('../data/card-catalog.json').records,id=e=>e?.id??e?.entityId;
const { seasonCardData } = require('../data/season-card-data');
const capturedStates=new WeakMap();
const IDS=new Set(['BG36_100','BG36_100_G','BG36_308','BG36_308_G']),STAGES=['generated-spell-arrival','observe-linked-group-and-options','refill-sold-board-slot'];
function ruleFor(cid){if(!IDS.has(cid))return null;const f=frozen[cid],minion=cid.startsWith('BG36_308');return {rule:{dbfId:f.identity.dbfId,sourceText:f.printed.templateText},
 effect:{count:cid.endsWith('_G')?4:2,usableCount:cid.endsWith('_G')?2:1,resourceType:minion?'MINION':'BATTLEGROUND_SPELL',...(minion?{race:'ABERRATION'}:{})}};}
function expected(source,ctx,cardFor){
 const rule=ruleFor(source?.cardId),context=runtime.stamp(ctx),c=source&&link.definition(source.cardId,cardFor);
 if(!rule||!context||!c||!link.liveRuleBound(source,c)||!current.visible(source,{zones:['PLAY'],types:['MINION']})
  ||source.tags.CONTROLLER!==ctx.playerId||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||[1,2,3,4,5,6].some(n=>source.tags['TAG_SCRIPT_DATA_NUM_'+n]!=null)
  ||!Number.isSafeInteger(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax)return null;
 const arrivals=Math.min(rule.effect.count,ctx.handMax-ctx.hand.length),minion=rule.effect.resourceType==='MINION';
 // All-burned output may continue into a known held refill. Partial output
 // remains an observation boundary; use binds the actual surviving group.
 const sellValue=source.tags.BACON_SELL_VALUE??1;if(!Number.isSafeInteger(sellValue)||sellValue<0)return null;
 return {family:'wandering-spell-sale',schema:'wandering-spell-sale/v1',context,sourceEntityId:id(source),cardId:source.cardId,
  sourceStats:{attack:source.tags.ATK,health:source.tags.HEALTH,damage:source.tags.DAMAGE??0},
  sourceCardId:source.cardId,owner:ctx.playerId,dbfId:c.dbfId,sellValue,count:rule.effect.count,arrivals,burned:minion&&arrivals<rule.effect.count?null:rule.effect.count-arrivals,
  ...(minion?{resourceType:'MINION',race:rule.effect.race,usableCount:rule.effect.usableCount,requested:rule.effect.count,arrivalsMax:rule.effect.count,heroCardId:ctx.heroCardId}:{}),
  handMax:ctx.handMax,handBefore:ctx.hand.map(payout.handRow).sort((a,b)=>a.id-b.id),
  modelBoundary:arrivals?minion?'random-minion-sale-arrival-unobserved':'wandering-spell-arrival-unobserved':null,pendingStages:arrivals?[minion?'generated-minion-arrival':STAGES[0],...STAGES.slice(1)]:[],
  scope:minion?'fixed generated quantity and current free-slot lower bound; coupled usable count is separate from occupied capacity; identities, merges and actual uses await observation':arrivals?'fixed sale quantity and actual current free capacity; random identities, linked-use counters and later input require observation'
   :'full current hand; primary generated spells burn and add no hand-arrival growth or future usable inventory'};
}
function prior(count,sourceCardId='BG36_100'){const rule=ruleFor(sourceCardId),uses=Math.min(count,rule.effect.usableCount);
 return rule.effect.resourceType==='MINION'?require('./minion-acquisition-native').unnamedAssetValue(uses):require('./hero-resource-plan').randomTavernSpellPrior(uses);}
function arrivalCount(before,draft,candidate,cards,resourceType='BATTLEGROUND_SPELL'){
 const e=(candidate.actionForState?.(before)??candidate.action)?.wanderingSaleExpected;if(!e)return 0;
 if((e.resourceType??'BATTLEGROUND_SPELL')!==resourceType)return 0;
 const source=before.board.find(s=>id(s)===candidate.action.entityId),actual=expected(source,before,cid=>cards?.getCard?.(cid,false));
 return equal(e,actual)&&candidate.removeBoard===id(source)&&!draft.board.some(s=>id(s)===id(source))
  &&equal(draft.hand.map(payout.handRow).sort((a,b)=>a.id-b.id),e.handBefore)?e.arrivals:0;
}
function validateAction(state,action,cardFor){
 if(action.kind!=='sell'||!IDS.has(action.cardId))return true;
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw);
 if(activity.read(source,'SILENCED').value===true)return !action.wanderingSaleExpected;
 const ctx=runtime.fromState(state,cardFor),e=ctx&&expected(source,ctx,cardFor);
 return !!e&&equal(e,action.wanderingSaleExpected);
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw);
 const ledger=action.wanderingSaleExpected?.resourceType==='MINION'?state.parser.lifeResourceLedger():null;
 const proof={...payout.capture(state,action,cardFor),selection:ctx&&expected(source,ctx,cardFor),
  ...(ledger?{generatedAcquisition:require('./triple-reward').captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId}),
   openFrames:ledger.frames.map(f=>({frameId:f.frameId,entityId:f.entityId,cardId:f.cardId,owner:f.owner,line:f.line,
    coupledMinionSale:f.coupledMinionSale,targetId:f.targetId})),
   saleFrames:structuredClone(ledger.identityFrames.filter(f=>f.coupledMinionSale||f.cardId==='TB_BaconShop_CheckTriples'))}:{})};
 capturedStates.set(proof,state);return proof;
}
function verify(action,before,after){
 const e=action.wanderingSaleExpected,p=before?.wanderingSaleProof,q=after?.wanderingSaleProof;
 if(action.kind!=='sell'||!e||!equal(p?.selection,e)||!q||!runtime.receiptMatches(e.context,before,after,{required:true})
  ||before.entity?.id!==e.sourceEntityId||before.entity?.cardId!==e.sourceCardId||before.entity?.zone!=='PLAY'
  ||after.entity?.id!==e.sourceEntityId||after.entity?.cardId!==e.sourceCardId
  ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(after.entity?.zone)
  ||p.handMax!==e.handMax||q.handMax!==e.handMax||after.gold!==before.gold+e.sellValue)return false;
 const parser=capturedStates.get(q)?.parser;
 const season=parser?.gameType==='GT_BATTLEGROUNDS'?seasonCardData(parser.clientBuild):null;
 const records=season?.catalog.records??frozen;
 const acceptCard=r=>{const c=records[r.cardId];return e.resourceType==='MINION'?r.cardType==='MINION'&&c?.printed.races.some(race=>race===e.race||race==='ALL')
   :c?.printed.type==='BATTLEGROUND_SPELL'&&c.printed.set==='BATTLEGROUNDS'
   &&['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType);
 };
 // A golden and another generated minion can have the same hand delta as
 // two ordinary arrivals when both consumed copies came from the board.
 // Let the shared acquisition receipt retain that identity and board change.
 if(e.resourceType==='MINION'){
  if(q.openFrames.some(f=>f.owner===e.owner&&f.line>p.watermark&&(f.coupledMinionSale&&f.targetId===e.sourceEntityId
   ||f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId)))return false;
  const saleRoot=(q.saleFrames||[]).find(f=>f.coupledMinionSale&&f.targetId===e.sourceEntityId&&f.owner===e.owner&&f.line>p.watermark);
  if(saleRoot&&!saleRoot.completed)return false;
  const tripleCheckerFrames=saleRoot?q.saleFrames.filter(f=>f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'
   &&f.owner===e.owner&&f.completed&&f.parents.some(parent=>parent.frameId===saleRoot.frameId)):null;
  const acquired=require('./triple-reward').verifyGeneratedAcquisition(e,p,q,before,after,
   {creatorIds:[e.sourceEntityId],acceptCard,removedEntityId:e.sourceEntityId,receiptAction:action,saleRoot,tripleCheckerFrames});
  if(acquired.confirmed){
   const release=link.recordSaleMerge(capturedStates.get(q),e,acquired,saleRoot);
   if(release)action.generatedAcquisitionReceipt.linkedMergeRelease=release;
   return true;
  }
  const mergeObserved=q.generatedAcquisition.rows.some(r=>r.tags.ZONE==='HAND'&&r.tags.PREMIUM===1&&!p.existingIds.includes(r.id));
  if(mergeObserved)return false;
 }
 return payout.verifyArrivals(e,p,q,before,after,{acceptCard});
}
module.exports={IDS,STAGES,ruleFor,expected,prior,arrivalCount,validateAction,capture,verify};
