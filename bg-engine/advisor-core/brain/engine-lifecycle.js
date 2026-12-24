'use strict';

const idOf=e=>e?.id??e?.entityId;
const base=id=>typeof id==='string'?id.replace(/_G$/,''):'';

// Admission is a request to compare a complete deployment, never permission
// to buy or an estimate of unobserved future growth.
function enginePurchaseOpportunity(entity,ctx,compositions=[]) {
 if(!entity||idOf(entity)==null||entity.tags?.CARDTYPE!=='MINION'
   ||!Number.isFinite(ctx.cost)||ctx.cost<0||!Number.isFinite(ctx.gold)||ctx.gold<0
   ||!Number.isFinite(ctx.remainingMs)||ctx.remainingMs<6000||!Number.isFinite(ctx.health)||ctx.health<=0
   ||!ctx.allowFinanced&&(ctx.cost>ctx.gold||ctx.health<=10)
   ||!(ctx.shop||[]).some(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId))return null;
 for(const route of compositions){
  if(!route.available||route.allowAssembly===false||route.coverage?.patch==='incompatible'
    ||route.coverage?.unsupported?.length||route.coverage?.effectConflicts?.length)continue;
  const group=route.missingCore?.find(g=>['keyCards','resourceSources','payoff'].includes(g.axis)
    &&g.cardIds?.includes(base(entity.cardId)));
  if(!group||!(route.ownedCore?.length||route.resources?.ready===true))continue;
  const coreIds=new Set((route.ownedCore||[]).flatMap(g=>typeof g==='string'?[g]:[g.cardId,...(g.cardIds||[])].filter(Boolean)).map(base));
  const ownedEntities=new Set((route.ownedCore||[]).flatMap(g=>g.entityIds||[]));
  const retained=(ctx.board||[]).filter(e=>ownedEntities.has(idOf(e))||coreIds.has(base(e.cardId))).map(idOf);
  const saleIds=new Set((ctx.legal||[]).filter(a=>a.kind==='sell').map(a=>a.entityId));
  const fundingRows=(ctx.board||[]).filter(e=>saleIds.has(idOf(e))&&!retained.includes(idOf(e)))
   .map(e=>({entityId:idOf(e),value:e.tags?.BACON_SELL_VALUE??1}))
   .filter(e=>Number.isFinite(e.value)&&e.value>0);
  const required=Math.max(0,ctx.cost-ctx.gold);
  const income=ctx.allowFinanced&&Number.isFinite(ctx.knownHeroIncome?.gain)&&ctx.knownHeroIncome.gain>0
    &&(ctx.legal||[]).some(a=>a.kind==='heroPower'&&a.entityId===ctx.knownHeroIncome.entityId)?ctx.knownHeroIncome.gain:0;
  if(required>0&&(!ctx.allowFinanced||fundingRows.reduce((n,r)=>n+r.value,0)+income<required))continue;
  return {routeId:route.id,routeName:route.name,stage:'assembling',groupId:group.id,
   axis:group.axis,entityId:idOf(entity),cardId:entity.cardId,cost:ctx.cost,
   requiresDeployment:true,verifiedGrowth:0,
   ...(ctx.allowFinanced?{funding:{required,sources:fundingRows,knownHeroIncome:income?ctx.knownHeroIncome:null,retainedEntityIds:retained}}:{}),
   evidence:route.ownedCore?.length?'observed-owned-component':'observed-resource-ready'};
 }
 return null;
}

function advanceEngineIntent(previous,snapshot,compositions=[],evidence={}) {
 const exit=reason=>({intent:null,reasons:[reason]});
 if(!snapshot.gameId||!snapshot.rulesVersion||!Number.isInteger(snapshot.round))return exit('identity-unknown');
 if(evidence.manualOverride)return exit('manual-override');
 if(previous&&(previous.gameId!==snapshot.gameId||previous.rulesVersion!==snapshot.rulesVersion))return exit('identity-changed');
 if(previous&&snapshot.round>previous.expiresRound)return exit('expired-without-progress');
 let intent=previous?structuredClone(previous):null;
 const opportunity=evidence.opportunity;
 if(!intent&&opportunity)intent={gameId:snapshot.gameId,rulesVersion:snapshot.rulesVersion,
  routeId:opportunity.routeId,routeName:opportunity.routeName,coreEntityId:opportunity.entityId,
  coreCardId:opportunity.cardId,createdRound:snapshot.round,expiresRound:snapshot.round+2,
  stage:'assembling',progress:0,purchaseCost:opportunity.cost,observedSpend:null};
 if(!intent)return exit('no-observed-engine');
 const same=e=>idOf(e)===intent.coreEntityId&&e.cardId===intent.coreCardId;
 const deployed=(snapshot.board||[]).some(same),held=(snapshot.hand||[]).some(same);
 if(intent.progress>0&&!deployed&&!held)return exit('core-lost');
 const route=compositions.find(r=>r.id===intent.routeId);
 if(!route||!route.available||route.coverage?.patch==='incompatible'
   ||route.coverage?.unsupported?.length||route.coverage?.effectConflicts?.length)return exit('route-unavailable');
 const progress=deployed?2:held?1:0,advanced=progress>intent.progress;
 if(advanced){intent.progress=progress;intent.expiresRound=snapshot.round+2;intent.lastProgressRound=snapshot.round;}
 intent.missingAxes=[...(route.missingAxes||[])];
 intent.stage=snapshot.health<=10?'survival':deployed&&route.coverage?.status==='ready'?'operating'
  :advanced||!previous?'assembling':'waiting';
 return {intent,reasons:[advanced?'observed-deployment-progress':previous?'retained-without-renewal':'visible-engine-opportunity']};
}

module.exports={enginePurchaseOpportunity,advanceEngineIntent};
