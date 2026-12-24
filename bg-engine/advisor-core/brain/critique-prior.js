'use strict';

// A critique is bounded advice about the local scorer, not an action. The
// online layer may point at an offered plan and a blind spot; the local
// planner turns that into a small candidate-family weight for the next search.
const BLIND_SPOTS = [
  'sell-redeploy',
  'discover-ev',
  'resource-conversion',
  'hand-slot',
  'opponent-counter',
  'trinket-synergy',
  'other',
];
const MAX_CRITIQUES = 3;
const MAX_DELTA = 1.5;
const MAX_FAMILY_WEIGHT = 0.5;
const MAX_CANDIDATE_WEIGHT = 0.6;

function readCritiques(value, planIds) {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(planIds || []);
  const out = [];
  for (const row of value.slice(0, MAX_CRITIQUES)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    if (typeof row.plan_id !== 'string' || !allowed.has(row.plan_id)) continue;
    if (!Number.isFinite(row.delta)) continue;
    const blindSpot = typeof row.blind_spot === 'string' ? row.blind_spot : 'other';
    if (!BLIND_SPOTS.includes(blindSpot)||blindSpot==='other') continue;
    out.push({
      planId: row.plan_id,
      delta: Math.max(-MAX_DELTA, Math.min(MAX_DELTA, row.delta)),
      blindSpot,
      reason: typeof row.reason === 'string' ? row.reason.slice(0, 180) : null,
    });
  }
  Object.defineProperty(out,'rejections',{value:value.slice(0,MAX_CRITIQUES)
    .filter(row=>!row||!BLIND_SPOTS.includes(row.blind_spot)||row.blind_spot==='other')
    .map(row=>({planId:row?.plan_id??null,category:row?.blind_spot??null,reason:'unsupported-category'}))});
  return out;
}

function critiqueWeights(critiques) {
  const weights = {};
  for (const row of critiques || []) {
    // +/-1.5 delta maps to +/-0.375; each family stays within +/-0.5.
    const weight = row.delta * 0.25;
    weights[row.blindSpot] = Math.max(-MAX_FAMILY_WEIGHT,
      Math.min(MAX_FAMILY_WEIGHT, (weights[row.blindSpot] || 0) + weight));
  }
  return weights;
}

function candidateBlindSpots(candidate) {
  const action = candidate?.action;
  if (!action) return [];
  const spots = [];
  if (action.kind === 'sell') spots.push('sell-redeploy');
  if (action.kind === 'darkGift') spots.push('discover-ev');
  if (action.kind === 'refresh') spots.push('resource-conversion');
  if (['buy', 'play'].includes(action.kind)
    && (candidate.spell || candidate.addHand?.tags?.CARDTYPE === 'BATTLEGROUND_SPELL'
      || candidate.addBoard?.tags?.CARDTYPE === 'BATTLEGROUND_SPELL')) {
    spots.push('resource-conversion');
  }
  if (action.kind === 'play' && candidate.saleFollowUp) spots.push('sell-redeploy');
  if(candidate.handEntity!=null||candidate.handSlotDelta>0)spots.push('hand-slot');
  if(candidate.engineDeployment?.counter===true||candidate.counterAdmission||action.counterExpected)spots.push('opponent-counter');
  if(action.spendTrinketExpected||candidate.spendTrinketExpected||candidate.trinketSynergyProven===true)spots.push('trinket-synergy');
  return spots;
}
function readCritiqueReport(value,planIds){
 const accepted=readCritiques(value,planIds),rejected=[];
 for(const row of Array.isArray(value)?value.slice(0,MAX_CRITIQUES):[]){
  if(!row||!BLIND_SPOTS.includes(row.blind_spot)||row.blind_spot==='other')rejected.push({planId:row?.plan_id??null,category:row?.blind_spot??null,reason:'unsupported-category'});
 }
 return {accepted,rejected};
}

function applyCritiqueToCandidate(candidate, weights) {
  if (!candidate || !weights) return 0;
  let bonus = 0;
  for (const spot of candidateBlindSpots(candidate)) {
    if (Number.isFinite(weights[spot])) bonus += weights[spot];
  }
  return Math.max(-MAX_CANDIDATE_WEIGHT, Math.min(MAX_CANDIDATE_WEIGHT, bonus));
}

module.exports = { BLIND_SPOTS, MAX_CRITIQUES, MAX_DELTA,
  readCritiques, readCritiqueReport,critiqueWeights, candidateBlindSpots, applyCritiqueToCandidate };
