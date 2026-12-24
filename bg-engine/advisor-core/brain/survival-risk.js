'use strict';

// Recent actual damage is a warning bound, not a forecast of the next fight.
// Missing armor is a lower bound; missing health never becomes zero health.
function survivalRisk({health,armor=null,previousCombat=null,round=null,gameId=null,turn=null,combatModel=null}={}){
 const effectiveHealth=Number.isFinite(health)?health+Math.max(0,Number.isFinite(armor)?armor:0):null;
 const fresh=(!Number.isInteger(round)||!Number.isInteger(previousCombat?.round)||previousCombat.round===round-1)
  &&(!gameId||!previousCombat?.gameId||gameId===previousCombat.gameId);
 const recentDamageTaken=fresh&&previousCombat?.actual==='lost'&&Number.isFinite(previousCombat.damageTaken)
  &&previousCombat.damageTaken>0?previousCombat.damageTaken:null;
 const recentDamageCouldBeLethal=effectiveHealth!=null&&recentDamageTaken!=null&&recentDamageTaken>=effectiveHealth;
 const emergencySurvival=effectiveHealth!=null&&(effectiveHealth<=2||recentDamageCouldBeLethal);
 const recentDamagePressure=effectiveHealth!=null&&recentDamageTaken!=null&&recentDamageTaken*2>=effectiveHealth;
 const modelValid=!!gameId&&Number.isInteger(turn)&&combatModel?.gameId===gameId&&combatModel.turn===turn
  &&combatModel.scope==='observed-opponent-simulation'&&Number.isSafeInteger(combatModel.iterations)&&combatModel.iterations>=100
  &&Number.isSafeInteger(combatModel.opponentId)&&combatModel.opponentId>0&&effectiveHealth!=null
  &&Number.isInteger(combatModel.seenTurn)&&combatModel.seenTurn<=turn
  &&turn-combatModel.seenTurn<=(combatModel.next===true&&combatModel.observedAfterElimination===true?8:4)
  &&[combatModel.lostLethalProbability,combatModel.lossProbability].every(n=>Number.isFinite(n)&&n>=0&&n<=1)
  &&combatModel.lostLethalProbability<=combatModel.lossProbability;
 const modeledLethalProbability=modelValid?combatModel.lostLethalProbability:null;
 const modelPressure=modeledLethalProbability!==null&&modeledLethalProbability>=.25;
 const riskBand=effectiveHealth==null?'unknown':emergencySurvival?'critical'
  :effectiveHealth<=12||recentDamagePressure||modelPressure?'dangerous':effectiveHealth<=25?'moderate':'safe';
 return {riskBand,effectiveHealth,emergencySurvival,recentDamageTaken,recentDamageCouldBeLethal,
  recentDamagePressure,lifeBasis:Number.isFinite(armor)?'health-plus-armor':'health-only-lower-bound',lethalProbability:null,
  modeledLethalProbability,modelEvidence:modelValid?{...combatModel,calibrated:false,
   limitation:'observed-opponent-may-have-changed; hidden-state-and-model-error'}:null,
  evidence:[...(recentDamageCouldBeLethal?['recent-actual-damage-at-least-current-life']:[]),
   ...(modelPressure?['observed-opponent-model-lethal-pressure']:[])],
  uncertainty:['next-combat-outcome-unknown']};
}
function recruitSurvival({health,armor,snapshotHealth,previousCombat,recentDefeat,nextOpponentCombat,nextOpponentId,game,round,gameId,turn,priorRisk,clientBuild}){
 const risk=survivalRisk({health,armor,previousCombat,round,gameId,turn,combatModel:priorRisk?.modelEvidence});
 const life=risk.effectiveHealth,recentDamage=risk.recentDamageTaken??priorRisk?.recentDamageTaken??0;
 const emergencySurvival=Boolean(risk.emergencySurvival||priorRisk?.emergencySurvival||priorRisk?.actualLethalRisk
  ||life<=10||(recentDamage>=10&&life<=recentDamage+3));
 const lowHpNoClimb=emergencySurvival||life<=12||snapshotHealth<=12||health<=8;
 const cautionHealth=life<=20||snapshotHealth<=20;
 // The last fight against this opponent is available before recruiting.
 // A heavy hit in a recent capped fight is pressure, not a new damage forecast.
 const rematchPressure=!!gameId&&nextOpponentId>0&&nextOpponentCombat?.opponentId===nextOpponentId
  &&nextOpponentCombat.gameId===gameId&&nextOpponentCombat.turn<turn&&turn-nextOpponentCombat.turn<=6
  &&nextOpponentCombat.actual==='lost'&&nextOpponentCombat.damageTaken>0&&nextOpponentCombat.damageTaken*2>=life
  &&(game?.damageCap==null||game.damageCap>=life);
 // An intervening win or tie preserves life; it does not undo a recent hit
 // that would already exhaust the player's current health and armor.
 const recentDefeatPressure=life>0&&!!gameId&&recentDefeat?.gameId===gameId
  &&recentDefeat.round===round-2&&recentDefeat.actual==='lost'&&recentDefeat.damageTaken>=life
  &&previousCombat?.gameId===gameId&&previousCombat.round===round-1&&['won','tied'].includes(previousCombat.actual)
  &&(game?.damageCap==null||game.damageCap>=life);
 // After the second Timewarp window, one recorded heavy hit can consume
 // the allowance for two losses even when neither hit is currently lethal.
 const recentTwoHitDamage=risk.recentDamageTaken==null?null:Math.min(risk.recentDamageTaken,
  game?.damageCap>0?game.damageCap:Infinity);
 const lateTwoHitPressure=clientBuild===260747&&round>=9&&life>0&&recentTwoHitDamage!=null&&recentTwoHitDamage*2>=life;
 const prioritizeCurrentCombat=emergencySurvival||rematchPressure||recentDefeatPressure||lateTwoHitPressure||risk.modeledLethalProbability>=.25;
 return {...risk,emergencySurvival,lowHpNoClimb,cautionHealth,prioritizeCurrentCombat,recentDamage,
  riskBand:emergencySurvival?'critical':rematchPressure||recentDefeatPressure||lateTwoHitPressure||lowHpNoClimb?'dangerous':risk.riskBand,
  evidence:[...risk.evidence,...(rematchPressure?['same-opponent-observed-damage-pressure']:[]),
   ...(recentDefeatPressure?['recent-defeat-damage-at-least-current-life']:[]),
   ...(lateTwoHitPressure?['two-recent-size-hits-could-exhaust-life']:[])],
  ...(lateTwoHitPressure?{lateTwoHitPressure:{damageTaken:risk.recentDamageTaken,comparisonDamage:recentTwoHitDamage,effectiveHealth:life}}:{}),
  ...(rematchPressure?{rematchPressure:{opponentId:nextOpponentId,seenRound:nextOpponentCombat.round,
   damageTaken:nextOpponentCombat.damageTaken,damageCap:game?.damageCap??null}}:{}),
  ...(recentDefeatPressure?{recentDefeatPressure:{seenRound:recentDefeat.round,damageTaken:recentDefeat.damageTaken}}:{}),
 };
}
module.exports={survivalRisk,recruitSurvival};
