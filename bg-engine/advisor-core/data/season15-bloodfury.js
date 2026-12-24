'use strict';

const ID='TB_BaconShop_HP_036';

function bind(player,cards) {
 const power=player.heroPowers?.find(row=>row.cardId===ID);
 if(!power||!Number.isSafeInteger(power.entityId)||!Number.isSafeInteger(power.info)||
    power.info<1||power.info>150) return null;
 const card=cards.getCard(ID,false);
 return card?.dbfId===59808&&card.scriptNums?.[0]===150
  ? {sourceEntityId:power.entityId,sourceCardId:ID,remainingBefore:power.info}
  : null;
}

function observeDamage(frame,attacker,target,amount,cards) {
 if(!frame||attacker.friendly!==true||!Number.isSafeInteger(amount)||amount<=0||
    cards.getCard(attacker.cardId,false)?.type!=='Minion')return;
 const healthBefore=target.health+amount;
 if(!Number.isSafeInteger(healthBefore)||healthBefore<=0)return;
 // Direct opposing health lost is known. The server's overkill and friendly-fire
 // treatment is unobserved, so those amounts stay inside a conditional range.
 frame.upper+=amount;
 if(target.friendly===false)frame.lower+=Math.min(healthBefore,amount);
}

function summarize(binding,samples) {
 const surviving=samples.filter(sample=>sample.nextRecruitPossible===true);
 const progress=surviving.map(sample=>sample.bloodfury)
  .filter(row=>row?.sourceEntityId===binding.sourceEntityId&&row.remainingBefore===binding.remainingBefore);
 const rate=axis=>progress.filter(row=>row[axis]>=binding.remainingBefore).length/samples.length;
 return {...binding,
  conditionalUnlockProbabilityRange:progress.length===surviving.length
   ? [rate('damageLower'),rate('damageUpper')] : null,
  currentGoldGain:0,actualGainConfirmed:false,nextRecruitObservationRequired:true};
}

module.exports={ID,bind,observeDamage,summarize};
