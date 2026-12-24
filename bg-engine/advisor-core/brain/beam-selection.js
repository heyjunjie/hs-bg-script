'use strict';

const { hashSearchState } = require('./state-semantics');

function selectBeam(nodes,width,semantic,stateSemantics=false,resourceRoutes=false,sharedLiveCache=null){
 const sorted=[...nodes].sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs);
 // Sorting scalar scores is cheap. Canonicalizing every discarded board was
 // unbounded work after expiry and could keep an inferior duplicate path.
 let canonicalized=0;const canonicalLimit=Math.max(32,width*8);
 const kept=[],seen=new Set(),attempted=new Set(), add=n=>{
  if(!n||attempted.has(n)||kept.length>=width)return;
  attempted.add(n);
  if(stateSemantics&&n.rulesVersion){if(canonicalized>=canonicalLimit)return;canonicalized++;const k=hashSearchState({...n,obligations:[...(n.pendingSale?['replace-sold-board-slot']:[]),
   ...(n.pendingFollowUp?[JSON.stringify(n.pendingFollowUp)]:[]),...(n.pendingEngineDeployments||[]).map(x=>JSON.stringify(x))]},{sharedLiveCache});
   if(seen.has(k))return;seen.add(k);
  }
  kept.push(n);
 };
 if(!semantic&&!resourceRoutes){for(const n of sorted){add(n);if(kept.length>=width)break;}return kept;}
 if(resourceRoutes){const routes=new Set();for(const n of sorted)for(const id of n.resourceRouteHints||[])if(!routes.has(id)){add(n);routes.add(id);}}
 add(sorted[0]);
 // Preserve strategic consequences BEFORE pruning, not merely first-action
 // types after search. No bonus is added and final selection still uses score.
  for(const predicate of [
    n=>n.pendingEngineDeployments?.length,
    n=>n.flags?.nextPurchaseStats,
    n=>n.featureDelta?.retainedHand>0,
    n=>n.featureDelta?.handSlots>0,
   n=>n.featureDelta?.growth>0,
   n=>n.featureDelta?.economy>0,
   n=>n.featureDelta?.tempo>0,
   n=>n.pendingSale,
 ]) add(sorted.find(predicate));
 for(const node of sorted){add(node);if(kept.length>=width)break;}
 return kept;
}

module.exports = { selectBeam };
