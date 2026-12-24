'use strict';
// Thin recruit adapter over the pinned Gatekeeper -> castTavernSpell -> Tea
// implementation. The existing type matcher enumerates admissible choices;
// the SDK still selects within each choice and applies all stat callbacks.
const {active}=require('../data/observed-values'),id=e=>e.id??e.entityId;
const ids=new Set(['BG36_640','BG36_640_G']);
const reject=reason=>({status:'observation-boundary',reason});
function project(ctx,source,cardFor,{scenarioPicker=null,spellCardId=null,cards:currentCards=null}={}){
 const shared=require('./sdk-end-turn'),api=shared.sdk(ctx),tribal=require('./tribal-primary-spells');
 if(!ids.has(source?.cardId)||!active(source))return {status:'not-applicable'};
 if(typeof currentCards?.getCard!=='function')return reject('targeted-tea-card-service-unavailable');
 const retention=require('../engine/adapters/engine-retention-stats-adapter');
 if(retention.needsRecruitPhase([...ctx.board,...ctx.hand])&&!retention.supportsRecruit(api.engine,currentCards))
  return reject('targeted-tea-recruit-phase-adapter-unbound');
 const binding=require('./guide-spell-source').inspectGuideSpellSource(source,cardFor,ctx.playerId),rows=tribal.recipients(ctx,cardFor),
  choice=rows&&require('../data/tribal-selection').representativeSets(rows);
 if(!api.pinned||!binding||!choice?.sets.length
  ||!tribal.definitionsBound('BG28_888',cardFor)||!require('./nature-blessing-native').callbackInputsObserved(ctx))
  return reject('targeted-tea-current-inputs-unbound');
 const selection={sourceEntityId:id(source),sourceCardId:source.cardId,sets:choice.sets,loops:source.cardId.endsWith('_G')?2:1,
  guaranteedEntityIds:choice.sets[0].filter(entityId=>choice.sets.every(set=>set.includes(entityId)))},
  selectionUnknown=choice.sets.length>1&&!scenarioPicker;
 const globals=require('./global-info-state').select(ctx)||{},pair=['TavernSpellAttackBuff','TavernSpellHealthBuff'],
  bonusKnown=pair.every(k=>Number.isSafeInteger(globals[k])&&globals[k]>=0),
  next=require('./state-semantics').makeSearchState(ctx),currentTargetedTea={scenarioPicker,selectionUnknown,calls:0},
  result=shared.project(next,next.board.find(e=>id(e)===id(source)),{cards:currentCards,projectedOrder:true,
   spellCast:{targetId:id(source),targetZone:'BOARD',spellCardId,currentTargetedTea}});
 if(result.status!=='modeled')return result;
 if(currentTargetedTea.calls!==selection.loops)return reject('targeted-tea-sdk-cast-count-unbound');
 const events=(result.events||[]).map(event=>({...event,
  kind:event.kind??(event.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats'),
  targetCardId:next[event.zone]?.find(e=>id(e)===event.targetId)?.cardId??event.cardId,
  trigger:'sdk-targeted-tea'}));
 return {...result,nextState:next,events,selection,selectionUnknown,bonusKnown,bonus:bonusKnown?Object.fromEntries(pair.map(k=>[k,globals[k]])):null,
  scope:selectionUnknown?'guaranteed-recipient-prefix; remaining-selection-unobserved':bonusKnown?'current-fixed-sdk-tea-chain':'known-base-tea-prefix; additive-spell-quality-unobserved'};
}
function outcomes(candidate,node,forecast){
 const first=forecast(node),x=first?.targetedTeaSelection;if(!x||x.sets.length<2)return null;
 const loops=x.loops*(first.requestedCastCount??first.castCount??1),count=Math.pow(x.sets.length,loops);
 return {scope:'admissible-not-probabilistic',expectedCount:Number.isSafeInteger(count)?count:2049,outcomeAt:index=>{
  let value=index;const r=forecast(node,size=>{const n=value%size;value=Math.floor(value/size);return n;});
  if(!r?.nextState||r.reasons?.some(reason=>!['targeted-tea-global-stat-bonus-unobserved'].includes(reason)))return null;
  const state=require('./state-semantics').makeSearchState(r.nextState);state.hand=state.hand.filter(e=>id(e)!==candidate.entityId);return state;
 }};
}
module.exports={ids,project,outcomes};
