'use strict';

const ID='TB_BaconShop_HP_065';

function bind(player,cards) {
 const power=player.heroPowers?.find(row=>row.cardId===ID);
 if(!power||!Number.isSafeInteger(power.entityId)||!Number.isSafeInteger(power.info)||
    power.info<1||power.info>14) return null;
 const card=cards.getCard(ID,false);
 return card?.dbfId===61915&&card.scriptNums?.[0]===14
  ? {sourceEntityId:power.entityId,sourceCardId:ID,remainingBefore:power.info}
  : null;
}

function summarize(binding,samples) {
 const surviving=samples.filter(sample=>sample.nextRecruitPossible===true);
 const progress=surviving.map(sample=>sample.demonHunterTraining)
  .filter(row=>row?.sourceEntityId===binding.sourceEntityId&&row.remainingBefore===binding.remainingBefore);
 return {...binding,
  conditionalUnlockProbability:progress.length===surviving.length
   ? progress.filter(row=>row.remainingAfter===0).length/samples.length : null,
  currentGoldGain:0,actualGainConfirmed:false,nextRecruitObservationRequired:true};
}

module.exports={ID,bind,summarize};
