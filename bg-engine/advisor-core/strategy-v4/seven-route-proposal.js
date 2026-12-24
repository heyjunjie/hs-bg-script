'use strict';
const id=e=>e.id??e.entityId;
function proposalOffers(routes,entities){
 return routes.filter(r=>r.available&&r.coverage?.patch!=='incompatible'
  &&!r.coverage?.unsupported?.length&&!r.coverage?.effectConflicts?.length
  &&(r.ownedCore?.length||r.resources?.ready)).flatMap(r=>{
   const cards=new Set((r.missingCore||[]).flatMap(g=>g.cardIds||[]));
   const targets=entities.filter(e=>cards.has(e.cardId)).map(e=>({entityId:id(e),cardId:e.cardId}));
   return targets.length?[{routeId:r.id,name:r.name,targets,goals:['assemble','pivot','cashout']}]:[];
  }).slice(0,12);
}
function validateProposal(value,offers,context){
 const reject=reason=>({status:'rejected',reason,proposal:null});
 if(value==null)return {status:'none',proposal:null};
 if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['route_id','entity_id','goal'].includes(k)))return reject('invalid-schema');
 if(!context?.gameId||!context.rulesVersion||!context.stateHash||!Number.isInteger(context.round)||!Number.isInteger(context.revision))return reject('missing-context');
 const route=offers?.find(r=>r.routeId===value.route_id);
 const target=route?.targets.find(t=>t.entityId===value.entity_id);
 if(!target||!route.goals.includes(value.goal))return reject('not-in-observed-offers');
 return {status:'accepted',proposal:{...context,routeId:route.routeId,entityId:target.entityId,cardId:target.cardId,
  goal:value.goal,executable:false,scope:'request-local-regeneration-only'}};
}
function consumeProposal(proposal,context,entities){
 if(!proposal)return {accepted:false,reason:'no-proposal'};
 if(proposal.gameId!==context.gameId||proposal.round!==context.round||proposal.rulesVersion!==context.rulesVersion
  ||!Number.isInteger(context.revision)||context.revision<proposal.revision)return {accepted:false,reason:'stale-proposal'};
 if(!entities.some(e=>id(e)===proposal.entityId&&e.cardId===proposal.cardId))return {accepted:false,reason:'target-no-longer-observed'};
 return {accepted:true,routeId:proposal.routeId,entityId:proposal.entityId,reason:'regenerate-and-revalidate'};
}
function selectRoutePortfolio(routes,{preferredRoute=null,limit=5}={}){
 const kept=[],add=r=>{if(r&&!kept.includes(r)&&kept.length<limit)kept.push(r);};
 add(routes[0]);add(routes.find(r=>r.id===preferredRoute));
 add(routes.find(r=>r.coverage?.status==='ready'));
 add(routes.find(r=>r.visibleEntry&&r.missingCore?.length===1));
 for(const route of routes)add(route);
 return kept;
}
module.exports={proposalOffers,validateProposal,consumeProposal,selectRoutePortfolio};
