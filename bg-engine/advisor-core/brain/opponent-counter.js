'use strict';
const id=e=>e?.id??e?.entityId;
// Explicit unknown tags and zero placeholders must not become known flat stats.
const stat=(e,key,field)=>Object.hasOwn(e?.tags||{},key)?e.tags[key]:e?.[field];
const stats=e=>[stat(e,'ATK','attack'),stat(e,'HEALTH','health')];
const knownStats=e=>e?.statsKnown!==false
 &&!(e?.missingFields||[]).some(k=>/^(?:ATK|HEALTH|attack|health)$/.test(k))
 &&stats(e).every(n=>Number.isFinite(n)&&n>=0);
const knownBoard=board=>Array.isArray(board)&&board.length>0&&board.length<=7&&board.every(knownStats);
const flag=(e,key)=>{
 const field={DIVINE_SHIELD:'divineShield',VENOMOUS:'venomous',POISONOUS:'poisonous',REBORN:'reborn',
  DEATHRATTLE:'deathrattle',WINDFURY:'windfury',TAUNT:'taunt'}[key];
 const value=e?.tags?.[key]??e?.[field]??e?.keywords?.[field];
 return value===true||(Number.isFinite(value)&&value>0);
};
const lethal=e=>flag(e,'VENOMOUS')||flag(e,'POISONOUS');
const size=e=>stats(e)[0]+stats(e)[1];

function statConcentration(board){
 if(!knownBoard(board))return null;
 const totalAttack=board.reduce((n,e)=>n+stats(e)[0],0),totalHealth=board.reduce((n,e)=>n+stats(e)[1],0);
 const total=totalAttack+totalHealth;
 if(!Number.isFinite(total))return null;
 const anchor=board.reduce((a,e)=>size(e)>size(a)?e:a),[attack,health]=stats(anchor);
 const statShare=total>0?(attack+health)/total:0;
 return {entityId:id(anchor),attackShare:totalAttack>0?attack/totalAttack:0,
  healthShare:totalHealth>0?health/totalHealth:0,statShare,
  concentrated:statShare>=0.5,knownBoardSize:board.length};
}

function relativeThreats(own,board){
 if(!knownBoard(own)||!knownBoard(board))return null;
 const ownStatConcentration=statConcentration(own);
 if(!ownStatConcentration)return null;
 // Keep the median prior: the anchor must not hide threats to the other slots.
 const sizes=own.map(e=>Math.max(...stats(e))).sort((a,b)=>a-b),mid=Math.floor(sizes.length/2);
 const ownTypicalMaxStat=Math.max(1,sizes.length%2?sizes[mid]:(sizes[mid-1]+sizes[mid])/2);
 const large=board.filter(e=>Math.max(...stats(e))>ownTypicalMaxStat*1.5);
 const count=predicate=>board.filter(predicate).length;
 return {ownTypicalMaxStat,largeUnshielded:large.filter(e=>!flag(e,'DIVINE_SHIELD')).length,
  shields:count(e=>flag(e,'DIVINE_SHIELD')),reborns:count(e=>flag(e,'REBORN')),
  taunts:count(e=>flag(e,'TAUNT')),venomous:count(e=>flag(e,'VENOMOUS')),
  poisonous:count(e=>flag(e,'POISONOUS')),lethalHitters:count(lethal),
  tauntLethalHitters:count(e=>lethal(e)&&flag(e,'TAUNT')),
  unshieldedLethalTaunts:count(e=>lethal(e)&&flag(e,'TAUNT')&&!flag(e,'DIVINE_SHIELD')),
  shieldedLethalHitters:count(e=>lethal(e)&&flag(e,'DIVINE_SHIELD')),
  rebornLethalHitters:count(e=>lethal(e)&&flag(e,'REBORN')),
  repeatBodies:count(e=>flag(e,'REBORN')||flag(e,'DEATHRATTLE')),
  ownStatConcentration,knownBoardSize:board.length};
}

function observeThreats(snapshot){
 const opponent=(snapshot?.opponents||[]).find(o=>o.isNext&&!o.dead),observed=opponent?.lastBoard;
 const round=Number.isInteger(observed?.turn)&&observed.turn>0?Math.ceil(observed.turn/2):null;
 const currentTurn=Number.isInteger(snapshot?.turn)?snapshot.turn:
  snapshot?.phase==='recruit'&&Number.isInteger(snapshot.round)?snapshot.round*2-1:null;
 if(!opponent||round==null||!Number.isInteger(snapshot?.round)||snapshot.round<1
  ||snapshot.round-round<0||snapshot.round-round>1
  ||(currentTurn!=null&&observed.turn>currentTurn)
  ||(snapshot.gameId&&observed.gameId&&snapshot.gameId!==observed.gameId)
  ||!knownBoard(observed.board))return {status:'unavailable',reason:'missing-or-stale-next-opponent'};
 const own=snapshot.me?.board;
 if(!knownBoard(own))return {status:'unavailable',reason:'own-stats-unknown'};
 const relative=relativeThreats(own,observed.board);
 if(!relative)return {status:'unavailable',reason:'relative-stats-unknown'};
 return {status:'observed',gameId:snapshot.gameId??observed.gameId??null,
  playerId:opponent.playerId,seenTurn:observed.turn,seenRound:round,
  ageRounds:snapshot.round-round,...relative,
  unknown:['hidden-hand','unmodeled-deathrattle-results','next-board-changes','attack-targets-and-trigger-order'],
  winProbability:null};
}

// Parent scoring hook: recompute concentration for each projected OWN board.
// The penalty is a small comparison prior, never a combat probability or a sale rule.
function endgameGuidance(board,threat){
 if(threat?.status!=='observed')return null;
 const ownStatConcentration=statConcentration(board);
 if(!ownStatConcentration)return null;
 const concentrationRisk=threat.lethalHitters>0&&ownStatConcentration.concentrated;
 const priorities=[];
 if(threat.lethalHitters>0)priorities.push('compare-shields-and-extra-bodies','preserve-resource-attacks');
 if(threat.shields>0)priorities.push('compare-low-investment-shield-break');
 if(threat.reborns>0)priorities.push('compare-extra-attacks-against-reborn');
 if(threat.tauntLethalHitters>0)priorities.push('compare-low-investment-attacks-before-anchor');
 if(concentrationRisk)priorities.push('compare-secondary-bodies-before-more-anchor-stats');
 return {opponentId:threat.playerId,ownStatConcentration,concentrationRisk,
  concentrationPenalty:concentrationRisk?-0.3*ownStatConcentration.statShare:0,priorities,
  scope:'observed-mechanism-comparison-prior-not-simulation',
  unknown:threat.unknown||[],winProbability:null};
}

function counterAdmission(entity,threat){
 if(threat?.status!=='observed'||!knownStats(entity)||stats(entity)[0]<=0)return null;
 const matches=[];
 if(threat.largeUnshielded&&lethal(entity))matches.push('venom-against-observed-large-unshielded');
 if(threat.shields>=2&&flag(entity,'WINDFURY'))matches.push('extra-attacks-against-shields');
 if(threat.repeatBodies>=2&&flag(entity,'WINDFURY'))matches.push('extra-attacks-against-repeat-bodies');
 if(threat.lethalHitters>0&&flag(entity,'DIVINE_SHIELD'))matches.push('shield-against-observed-lethal-hits');
 if(threat.lethalHitters>0&&flag(entity,'REBORN'))matches.push('extra-body-against-observed-lethal-hits');
 if(threat.rebornLethalHitters>0&&flag(entity,'WINDFURY'))matches.push('extra-attacks-against-reborn-threats');
 if(!matches.length)return null;
 return {entityId:id(entity),cardId:entity.cardId,opponentId:threat.playerId,matches,
  deploymentRequired:true,bonus:.15,scope:'keyword-match-prior-not-simulation',winProbability:null};
}

function attackResourceProtected(entity,options){
 if(options.preserveAttackEntityIds?.includes(id(entity)))return true;
 // The actual final anchor has Rally choose-one generation. Preserve its
 // attack priority even when the legacy callback only prices end-turn income.
 if(/^BG36_331(?:_G)?$/.test(entity.cardId))return true;
 const tags=entity.tags;
 if(options.cardFor&&tags?.BACON_RALLY===1&&tags.ATK>0
  &&entity.enchantments?.some(e=>e.cardId==='BG36_MidGameEffect_000t3e2')
  &&['SILENCED','DORMANT'].every(key=>require('../data/current-activity').read(entity,key).value===false)
  &&require('./spell-siphon').copyableNonCastGift(entity,tags.CONTROLLER,options.cardFor,'BG36_MidGameEffect_000t3e2'))return true;
 const text=options.cardFor?.(entity.cardId)?.text||'';
 return /进击|\bRally\b/i.test(text);
}

// At most two insertion targets x six bodies. No factorial search or target
// certainty. evaluateResources should include attack and end-turn resources;
// options can protect other observed attack sources without guessing their yield.
function counterOrder(board,threat,evaluateResources=()=>0,options={}){
 if(threat?.status!=='observed'||!knownBoard(board)||board.length<2)return null;
 const identities=board.map(id);
 if(identities.some(x=>x==null)||new Set(identities).size!==board.length)return null;
 let protectedIds,before;
 try{
  protectedIds=board.filter(e=>attackResourceProtected(e,options)).map(id);
  before=evaluateResources(board);
 }catch{return null;}
 if(!Number.isFinite(before))return null;
 const targets=[];
 const venom=board.findIndex(lethal);
 if(threat.shields>0&&venom>=0)targets.push({index:venom,kind:'shield'});
 const guide=endgameGuidance(board,threat);
 if(guide?.concentrationRisk&&threat.tauntLethalHitters>0){
  const index=board.findIndex(e=>id(e)===guide.ownStatConcentration.entityId);
  if(index>=0&&!targets.some(t=>t.index===index))targets.push({index,kind:'lethal-taunt'});
 }
 let compared=0,best=null;
 for(const target of targets){
  const candidates=board.map((e,i)=>({e,i})).filter(({e,i})=>i>target.index
   &&!lethal(e)&&!flag(e,'DEATHRATTLE')&&!flag(e,'REBORN')&&stats(e)[0]>0
   &&!protectedIds.includes(id(e))
   &&!(guide?.ownStatConcentration.concentrated&&id(e)===guide.ownStatConcentration.entityId)
   &&(target.kind!=='lethal-taunt'||size(e)<size(board[target.index])*0.5))
   .sort((a,b)=>size(a.e)-size(b.e));
  for(const candidate of candidates){
   compared++;
   const next=board.slice();next.splice(candidate.i,1);next.splice(target.index,0,candidate.e);
   // Never delay a protected resource attack, including one between the moved slots.
   if(protectedIds.some(key=>next.findIndex(e=>id(e)===key)>identities.indexOf(key)))continue;
   let after;try{after=evaluateResources(next);}catch{continue;}
   if(!Number.isFinite(after)||after<before)continue;
   if(!best||after>best.resources.after){
    best={order:next.map(id),resources:{before,after},preservedAttackEntityIds:protectedIds,
     reason:target.kind==='shield'?'调整站位：低投入随从先尝试破圣盾，保留烈毒或剧毒攻击'
      :'调整站位：比较低投入随从先接触烈毒或剧毒嘲讽，保留主力与资源攻击',
     scope:'observed-mechanism-order-heuristic',winProbability:null,opponentId:threat.playerId};
   }
  }
 }
 return best?{...best,alternativesCompared:compared}:null;
}
module.exports={observeThreats,relativeThreats,counterAdmission,counterOrder,endgameGuidance,attackResourceProtected};
