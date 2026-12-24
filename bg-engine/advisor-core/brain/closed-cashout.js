'use strict';
const {teaGuestCashoutEvidence}=require('../data/effects');

function buildClosedCashout({snapshot,legal=[],cardFor,saleEntityId,saleValue=1,
  observedPayoff=null}={}) {
 const unsupported=reason=>({status:'unsupported',reason,executionReady:false});
 const rule=teaGuestCashoutEvidence(cardFor);
 if(!rule)return unsupported('CARD_RULE_EVIDENCE_MISSING_OR_CHANGED');
 const board=snapshot?.me?.board||[],hand=snapshot?.me?.hand||[];
 if(board.length!==7)return unsupported('BOARD_NOT_FULL');
 const guest=hand.find(e=>e.cardId===rule.guestCardId);
 if(!guest||hand.length>=10)return unsupported('GUEST_OR_HAND_CAPACITY_MISSING');
 const sale=board.find(e=>e.entityId===saleEntityId);
 if(!sale||!legal.some(a=>a.kind==='sell'&&a.entityId===saleEntityId))
  return unsupported('FRESH_LEGAL_SALE_MISSING');
 if(!Number.isFinite(saleValue)||saleValue<0)return unsupported('SALE_VALUE_UNKNOWN');
 const afterSale=board.filter(e=>e.entityId!==saleEntityId);
 const projected=[...afterSale,guest];
 const types=new Set();let all=false;
 for(const unit of projected){
  const card=cardFor(unit.cardId);
  if(!card)return unsupported('BOARD_CARD_RULE_MISSING');
  const races=card.races||[];
  if(races.includes('ALL'))all=true;
  else for(const race of races)if(race&&race!=='NONE')types.add(race);
 }
 const lower=types.size*(rule.attack+rule.health);
 const upper=(types.size+Number(all))*(rule.attack+rule.health);
 const pairing=board.filter(e=>e.cardId===sale.cardId).length>=2;
 let observed=null;
 if(observedPayoff){
  const ids=observedPayoff.targetIds||[];
  if(new Set(ids).size!==ids.length||ids.some(id=>!projected.some(e=>e.entityId===id))
    ||observedPayoff.buffAttack!==rule.attack||observedPayoff.buffHealth!==rule.health)
    return unsupported('OBSERVED_PAYOFF_CONFLICT');
  observed=ids.length*(rule.attack+rule.health);
  if(observed<lower||observed>upper)return unsupported('OBSERVED_PAYOFF_OUTSIDE_RULE_RANGE');
 }
 return {
  status:'shadow-observation-boundary',executionReady:false,
  source:{gameId:snapshot.gameId||null,turn:snapshot.turn??null,
    cardRuleEvidence:['BG32_111:installed-text','BG28_888:installed-text-and-tags'],
    observedPayoffSource:observedPayoff?.source||null},
  steps:[
   {kind:'sell',entityId:sale.entityId,cardId:sale.cardId,requiresFreshOption:false},
   {kind:'play',entityId:guest.entityId,cardId:guest.cardId,requiresFreshOption:true},
   {kind:'play',entityId:null,cardId:rule.spellCardId,requiresFreshOption:true},
  ],
  observationBoundary:'after-each-action-require-new-options-and-effects',
  resourceLedger:{goldDelta:saleValue,boardSlotsAfterSale:1,boardSlotsAfterGuest:0,
   generatedHandSlotsRequired:1,potentialPermanentStatsRange:[lower,upper],
   observedPermanentStatsDelta:observed,lostPairValue:pairing?1:0,
   lostActivationPotential:cardFor(sale.cardId)?.mechanics?.includes('INTERACTABLE_OBJECT')===true,
   lostBoardStats:Number.isFinite(sale.attack)&&Number.isFinite(sale.health)
    ?sale.attack+sale.health:null},
 };
}
module.exports={buildClosedCashout};
