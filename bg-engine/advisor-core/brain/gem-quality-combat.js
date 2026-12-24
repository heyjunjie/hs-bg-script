'use strict';
// One conditional combat trigger per current source. This is an option over
// already owned gems, never an invented next-round hand or a current buff.
const current=require('../data/current-visible-state'),activity=require('../data/current-activity'),slots=require('../data/current-script-slots');
const integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
const {DEFS,definitionFor,definition,parameters}=require('../data/gem-quality-combat-rules');
function inspect(ctx,source,cardFor){const d=definitionFor(source?.cardId),t=source?.tags||{};
 if(!d||!definition(source.cardId,cardFor)||!integer(id(source))||id(source)===0||!current.visible(source)
  ||d.healthSlot&&(ctx.clientBuild!==d.build||ctx.mode!=='solo')
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||!ctx.board?.some(e=>id(e)===id(source)&&e.cardId===source.cardId))return null;
 const pair=parameters(source.cardId,Array.from({length:6},(_,i)=>slots.read(source,i+1).value),t.CARDTEXT);
 return pair?{entityId:id(source),cardId:source.cardId,event:d.event,attack:pair[0],health:pair[1],count:1,
  condition:d.event==='rally'?'source-attacks-once':'source-deathrattle-resolves-once'}:null;
}
function potential(ctx,baseline,{heldGems=null}={}){const cardFor=id=>ctx.cards?.getCard?.(id,false)??ctx.brain?.card?.(id),strength=ctx.bloodGemStats,
  sources=(ctx.board||[]).map(e=>inspect(ctx,e,cardFor)).filter(Boolean),unmodeled=[];
 const out={total:0,count:0,sources,unmodeled,actualGainConfirmed:false,scope:'one conditional next-combat primary trigger per current source on retained owned gems; no horizon, extra attacks, generated gems, current quality change or execution authority'};
 if(!sources.length)return out;
 if(!strength||![strength.attack,strength.health].every(integer)){unmodeled.push('current-gem-quality-unobserved');return out;}
 const api=require('./activation-gem-payout'),held=heldGems&&!ctx.resourceGemQualityAdjustment?heldGems:api.heldPotential(ctx,baseline),end=baseline?.endTurnCycleDetail,
  quality=end?.bloodGemQuality;
 out.count=held.count;out.before={...strength};
 if(quality&&quality.before.attack===strength.attack&&quality.before.health===strength.health
  &&[quality.after?.attack,quality.after?.health].every(integer))out.before={...quality.after};
 else if(end?.events?.some(e=>e.bloodGemQuality)){
  unmodeled.push('end-turn-quality-distribution-needs-conditioned-combat-evaluation');return out;
 }
 out.after={attack:out.before.attack+sources.reduce((n,s)=>n+s.attack,0),health:out.before.health+sources.reduce((n,s)=>n+s.health,0)};
 if(!Object.values(out.after).every(integer)){unmodeled.push('quality-overflow');return out;}
 if(!held.count){unmodeled.push('future-gem-use-not-quantified');return out;}
 if(Number.isFinite(baseline?.growthHorizon)&&baseline.growthHorizon<=1){out.deferredReason='survival-window-prioritizes-current-use';return out;}
 const handStrength=require('./hand-gem-strength'),handBefore=handStrength.combine(out.before,held.sources||[]),
  handAfter=handStrength.combine(out.after,held.sources||[]);
 if(!handBefore||!handAfter){unmodeled.push('future-hand-gem-strength-unbound');return out;}
 const future=api.primaryUseValue(ctx,held.count,handAfter,baseline,{gem:true,currentRecruit:false});
 // Existing inventory owns its current use. Only the incremental quality is
 // discounted for the unresolved combat trigger, once, outside growth horizon.
 const sameStrength=!quality&&held.use&&held.use.usableCount===held.count&&!(held.projectedCount>0)
  &&require('node:util').isDeepStrictEqual(handBefore,held.strength),
  prior=sameStrength?held.total:api.primaryUseValue(ctx,held.count,handBefore,baseline,{gem:true,currentRecruit:false});
 out.total=Math.max(0,future-prior)*.5;out.entityIds=held.entityIds;
 out.conditions=['these-owned-gems-remain-for-later-use',...(quality?['known-end-turn-quality-replays-resolve-first']:[]),...sources.map(s=>s.condition)];return out;
}
module.exports={DEFS,definition,parameters,inspect,potential};
