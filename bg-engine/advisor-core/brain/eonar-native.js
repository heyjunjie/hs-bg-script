'use strict';
const runtime=require('./spell-runtime-context'),ledger=require('./shop-race-buff-ledger'),current=require('../data/current-visible-state'),
 rule=require('../data/tavern-spell-mechanisms.json').rules.BG35_912,integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e.id??e.entityId,
 fingerprint=require('../shared/canonical').fingerprint,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),reject=reason=>({status:'observation-boundary',reasons:[reason]});
function definitionMatches(c){return c?.id==='BG35_912'&&c.dbfId===130312&&c.type==='Battleground_spell'&&c.set==='Battlegrounds'&&c.cost===2&&plain(c.text)===plain(rule.sourceText)
 &&rule.printedSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n&&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===n);}
function definitionsBound(cardFor){return typeof cardFor==='function'&&definitionMatches(cardFor('BG35_912'))&&[['BG_ShopBuff_MultiRace',130595,'Tavernhaveincreasedstats.(DNT)'],['BG_ShopBuff_MultiRace_Ench',130596,'属性值提高。']].every(([id,dbf,text])=>{
 const c=cardFor(id);return c?.id===id&&c.dbfId===dbf&&c.type==='Enchantment'&&c.set==='Battlegrounds'&&plain(c.text)===text&&[1,2,3,4,5,6].every(n=>c.scriptNums?.[n-1]==null&&c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]==null);});}
function inspect(ctx,effect,targetId,source,cardFor){const context=runtime.stamp(ctx),amounts=ledger.sourceAmounts(source),target=[...ctx.board||[],...ctx.shop||[]].find(e=>id(e)===targetId),
 owner=target?.tags.CONTROLLER,types=ledger.eonarTypes(target,owner,ctx,cardFor),race=ledger.eonarSelectedRace(types,ctx);
 if(!context||!definitionsBound(cardFor)||source?.cardId!=='BG35_912'||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='HAND'
  ||!ctx.hand.some(e=>id(e)===id(source)&&e.cardId===source.cardId)||!amounts||effect?.kind!=='persistent-shop-race-stats'||effect.duration!=='permanent'||effect.resourceDuration!=='match'
  ||effect.attack!==amounts.attack||effect.health!==amounts.health||!ledger.eonarSelectorAllowed(types,ctx)||!race&&ctx.mode==='duos'
  ||![ctx.playerId,ctx.botPlayerId].includes(owner)||!require('./nature-blessing-native').callbackInputsObserved(ctx))return reject('eonar-current-source-type-or-callback-unobserved');
 const rows=[];for(const unit of ctx.shop||[]){if(unit.tags?.CARDTYPE!=='MINION')continue;const r=ledger.eonarTypes(unit,ctx.botPlayerId,ctx,cardFor),t=unit.tags;
  if(!r||![t.ATK,t.HEALTH].every(integer)||t.HEALTH<=0||['ATK','HEALTH'].some(k=>!current.currentTag(unit,k))||!Array.isArray(unit.enchantments))return reject('eonar-current-shop-inventory-unobserved');
  if(!race||!ledger.eonarShopMatches(race,r))continue;
  if(![t.ATK+amounts.attack,t.HEALTH+amounts.health].every(integer))return reject('eonar-current-shop-amount-unobserved');
  rows.push({entityId:id(unit),cardId:unit.cardId,controller:t.CONTROLLER,before:{attack:t.ATK,health:t.HEALTH},...amounts});
 }
 if(new Set((ctx.shop||[]).map(id)).size!==(ctx.shop||[]).length)return reject('eonar-duplicate-shop-identity');
 return {schema:'eonar-current-cast/v1',context,sourceEntityId:id(source),cardId:'BG35_912',targetId,race,targetCardId:target.cardId,targetOwner:owner,rows,...amounts,
  ...(!race?{targetRaces:types,selectionKnown:false}:{}),resourceBefore:fingerprint(ctx.shopRaceBuffs??null),
  scope:race?'current eligible shop recipients and a permanent increment; future shop bodies require observation':
   'current legal target with unresolved race selection; the actual installation and affected offers require observation'};
}
function apply(ctx,effect,{spell,cardFor,cards}={}){
 const selected=effect.eonarSelection;
 if(!selected||fingerprint(runtime.stamp(ctx))!==fingerprint(selected.context))return reject('eonar-current-contract-changed');
 const x=inspect(ctx,effect,selected.targetId,spell,cardFor);
 if(!x.schema||x.targetCardId!==selected.targetCardId||x.targetOwner!==selected.targetOwner||x.race!==selected.race
  ||fingerprint(x.targetRaces??null)!==fingerprint(selected.targetRaces??null))
  return reject('eonar-current-contract-changed');
 if(x.selectionKnown===false)return {status:'deterministic',nextState:ctx,events:[]};
 const result=require('./hand-keyword-primary').projectNative(ctx,effect,null,spell,cardFor,{cards,applyKeyword:false,
  statOperations:x.rows.map(r=>({targetId:r.entityId,targetZone:'SHOP',attack:r.attack,health:r.health}))});
 if(!result.nextState)return result;
 const resource=ctx.shopRaceBuffs??{schema:'shop-race-buffs/v1',gameId:ctx.gameId,playerId:ctx.playerId,entries:[],baselineKnown:false,missing:['shop-race-history-unavailable']},
  previous=resource.entries.find(e=>e.status==='planned-cast'&&e.sourceEntityId===x.sourceEntityId&&e.cardId===x.cardId),
  entry={schema:'shop-race-buff-entry/v1',gameId:ctx.gameId,playerId:ctx.playerId,sourceEntityId:x.sourceEntityId,cardId:x.cardId,castTurn:ctx.turn,targetId:x.targetId,race:x.race,attack:x.attack,health:x.health,status:'planned-cast',
   ...(previous?{castCount:(previous.castCount??1)+1}:{})};
 if(previous&&(previous.targetId!==x.targetId||previous.race!==x.race||previous.attack!==x.attack||previous.health!==x.health))
  return reject('eonar-repeated-primary-changed');
 return {...result,nextState:{...result.nextState,shopRaceBuffs:{...resource,entries:[...resource.entries.filter(e=>e!==previous),entry]}},
  events:result.events.map(e=>e.primarySpellEffect?{...e,kind:'permanent-shop-stats',targetCardId:x.rows.find(r=>r.entityId===e.targetId)?.cardId,
   trigger:'eonar-current-primary'}:e)};
}
function decorate(result,selection){
 if(!result.nextState)return result;
 const castCount=result.castCount??1;
 if(castCount!==(result.requestedCastCount??castCount))return result;
 const waiting=selection.selectionKnown===false;
 return {...result,...(waiting?{status:'observation-boundary',knownPrefix:true,
  reasons:[...(result.reasons??[]),'eonar-selected-race-requires-observation']}:{}),
  eonarSelection:{...selection,...(castCount>1?{castCount}:{}),rows:selection.rows.map(row=>{const after=result.nextState.shop.find(e=>id(e)===row.entityId);
  return {...row,attack:after.tags.ATK-row.before.attack,health:after.tags.HEALTH-row.before.health};})}};}
function compute(node,sourceId,targetId,brain,forecastBudget){const source=node.hand?.find(e=>id(e)===sourceId&&e.cardId==='BG35_912');if(!source)return null;
 const effects=require('../data/effects'),p=effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,brain.cards),source);if(!p||p.executionReady===false)return null;
 const r=require('./effect-transition').forecastSpellWithBoardTriggers(node,p.effect,targetId,cid=>brain.card(cid),source,{cards:brain.cards,forecastBudget});return r.nextState&&r.eonarSelection?r:null;}
function choose({source,sourcePurchaseCost,targets,ctx,brain,profile}){
 const held=source?.tags.CONTROLLER===ctx.playerId&&source.tags.ZONE==='HAND'&&ctx.hand.some(e=>id(e)===id(source)),
  shop=source?.tags.CONTROLLER===ctx.botPlayerId&&source.tags.ZONE==='PLAY'&&ctx.shop.some(e=>id(e)===id(source))&&integer(sourcePurchaseCost);
 if(!held&&!shop)return {supported:false,target:null,reason:'当前永久酒馆法术的来源尚未核实'};
 const owned={...source,tags:{...source.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},node={...ctx,hand:[...ctx.hand.filter(e=>id(e)!==id(source)),owned]},
  p=require('../data/effects').withObservedBuffAmounts(profile,owned),candidates=[...new Set(targets)].map(targetId=>inspect(node,p.effect,targetId,owned,cid=>brain.card(cid))).filter(x=>x.schema)
   .sort((a,b)=>Number(!!b.race)-Number(!!a.race)||b.rows.length-a.rows.length||a.targetId-b.targetId),best=candidates[0];
 return best?{supported:true,target:best.targetId,profile:p,audit:{cardId:'BG35_912',policy:'tribe-tavern-buff',selectedRace:best.race,selectedTarget:best.targetId,scope:best.scope}}:
  {supported:false,target:null,reason:'当前类型、酒馆受益集合或已有附魔需要重新观测'};
}
function expectation(result,node,source,targetId){const growth=require('./guide-spell-growth').spellExpectation(result,node,source,targetId);
 return {...result.eonarSelection,callbackBinding:fingerprint(growth),
  growth:growth?.recipients?.length||growth?.elementalShopIncrement?growth:null};}
function buildCandidates({brain,ctx,action,entity,durationMs=1200,forecastBudget,prospective=false}){if(entity.cardId!=='BG35_912'||action.kind!=='play'||action.entityId!==id(entity))return [];
 return [...new Set(action.targets||[])].flatMap(targetId=>{
  const forecasts=new WeakMap(),forecast=node=>{
   if(!forecasts.has(node))forecasts.set(node,compute(node,id(entity),targetId,brain,forecastBudget));
   return forecasts.get(node);
  };
  const first=forecast(ctx);
  if(!first||first.eonarSelection.attack+first.eonarSelection.health<=0&&!first.events.some(e=>e.attack>0||e.health>0))return [];
  const bind=node=>{const r=forecast(node),source=node.hand.find(e=>id(e)===id(entity));if(!r)return null;const expected=expectation(r,node,source,targetId);
   return {...action,cardId:entity.cardId,target:targetId,spellSource:'tavern',eonarExpected:expected,...(expected.growth?{guideSpellExpected:expected.growth}:{}),
    reason:expected.selectionKnown===false?'按服务器选项施放，观察永久附魔和实际受益随从后重算':'强化当前该类型的酒馆随从，并保留本局永久酒馆增益；结算后重算'};};
  const a=bind(ctx),duration=expected=>expected.castCount>1?require('./bounty-repeat').physicalPlayMs(expected.castCount,durationMs):durationMs;
  const terminalForState=node=>forecast(node)?.status!=='deterministic';
  return [{action:a,handEntity:id(entity),cost:0,utility:0,durationMs:duration(a.eonarExpected),durationForAction:a=>duration(a.eonarExpected),
   forecastOnly:prospective,terminal:first.status!=='deterministic',terminalForState,
   modelBoundaryForState:node=>terminalForState(node)?forecast(node)?.reasons?.[0]??'eonar-callback-requires-observation':null,validate:node=>!!forecast(node),actionForState:bind,
   apply:(draft,node)=>{const r=forecast(node);return !!r&&require('./spell-forecast-state').applySpellForecast(draft,r,{sourceEntityId:id(entity),allowKnownPrefix:true,prefix:'eonar'});}}];
 });
}
function validateAction(state,action,cardFor,cards=null){const node=runtime.fromState(state,cardFor),source=node?.hand.find(e=>id(e)===action.entityId&&e.cardId==='BG35_912');if(!source||!action.eonarExpected)return false;
 const r=compute(node,action.entityId,action.target,{cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),card:cardFor});return !!r&&fingerprint(expectation(r,node,source,action.target))===fingerprint(action.eonarExpected);}
const copy=e=>e?{id:id(e),cardId:e.cardId,tags:structuredClone(e.tags),tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:structuredClone(e.tagSources??{})}:null;
function capture(state,action,cardFor){const node=runtime.fromState(state,cardFor),target=state.entities.get(action.target),
 observed=[...node?.board??[],...node?.shop??[]].find(e=>id(e)===action.target);
 return {context:node&&runtime.stamp(node),definitionsBound:definitionsBound(cardFor),watermark:state.parser.lineNumber,playerEntityId:state.humanPlayer?.()?.entityId,
  source:copy(state.entities.get(action.entityId)),target:copy(target),targetRaces:ledger.eonarTypes(observed,target?.tags.CONTROLLER,node,cardFor),resource:ledger.observe(state),
  shop:node?.shop.filter(e=>e.tags.CARDTYPE==='MINION').map(e=>({id:id(e),cardId:e.cardId,tags:structuredClone(e.tags)})),
  marks:[...state.entities.values()].filter(e=>['BG_ShopBuff_MultiRace','BG_ShopBuff_MultiRace_Ench'].includes(e.cardId))
   .map(e=>({...copy(e),zoneTransitions:structuredClone(e.zoneTransitions??[])}))};
}
function verify(action,before,after){const x=action.eonarExpected,b=before.eonarProof,a=after.eonarProof;
 delete action.eonarReceipt;
 if(!x||x.cardId!=='BG35_912'||action.cardId!==x.cardId||action.entityId!==x.sourceEntityId||action.target!==x.targetId||!b||!a||!b.definitionsBound||!a.definitionsBound
  ||fingerprint(b.context)!==fingerprint(x.context)||fingerprint(a.context)!==fingerprint(x.context)||fingerprint(b.resource)!==x.resourceBefore
  ||!integer(b.watermark)||!integer(a.watermark)||a.watermark<b.watermark||b.playerEntityId!==a.playerEntityId)return false;
 const entry=a.resource.entries.find(e=>e.sourceEntityId===x.sourceEntityId&&e.cardId===x.cardId);
 if(!entry||b.resource.entries.some(e=>e.sourceEntityId===x.sourceEntityId)||entry.gameId!==x.context.gameId||entry.playerId!==x.context.playerId||entry.castTurn!==x.context.turn
  ||entry.targetId!==x.targetId||entry.race!==x.race||entry.attack!==x.attack||entry.health!==x.health||entry.startLine<=b.watermark||entry.endLine>a.watermark
  ||(entry.castCount??1)!==(x.castCount??1))return false;
 for(const p of [b,a]){const s=p.source,t=p.target,amounts=ledger.sourceAmounts(s);
  if(s?.id!==x.sourceEntityId||s.cardId!==x.cardId||s.tags.CONTROLLER!==x.context.playerId||amounts?.attack!==x.attack||amounts?.health!==x.health
   ||t?.id!==x.targetId||t.cardId!==x.targetCardId||t.tags.CONTROLLER!==x.targetOwner||t.tags.ZONE!=='PLAY'
   ||fingerprint(p.targetRaces)!==fingerprint(x.targetRaces??[x.race]))return false;
 }
 if(b.source.tags.ZONE!=='HAND'||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(a.source.tags.ZONE))return false;
 let installationId,applications;
 if(x.selectionKnown===false){
  if(entry.selectionKnown!==false||fingerprint(entry.targetRaces)!==fingerprint(x.targetRaces))return false;
  ({installationId,applications}=entry);
 }else{
  for(const row of x.rows){const old=b.shop.find(e=>e.id===row.entityId),next=a.shop.find(e=>e.id===row.entityId);
   if(!old||!next||old.cardId!==row.cardId||next.cardId!==row.cardId||next.tags.CONTROLLER!==row.controller||next.tags.ZONE!=='PLAY'
    ||old.tags.ATK!==row.before.attack||old.tags.HEALTH!==row.before.health
    ||next.tags.ATK!==row.before.attack+row.attack||next.tags.HEALTH!==row.before.health+row.health)return false;
  }
  const witness=ledger.eonarPrimaryWitness({...entry,endLine:entry.firstEndLine??entry.endLine,marksBefore:b.marks,
   rows:x.rows.map(r=>({id:r.entityId,cardId:r.cardId,attack:r.before.attack,health:r.before.health}))},
   {marks:a.marks,shop:a.shop,playerEntityId:a.playerEntityId});
  if(!witness)return false;
  installationId=witness.installation;
  applications=witness.applications.map(mark=>{
   const row=x.rows.find(r=>r.entityId===mark.entityId);
   return {...mark,cardId:row.cardId,attack:row.attack,health:row.health};
  });
 }
 action.eonarReceipt={status:'confirmed',sourceEntityId:x.sourceEntityId,targetId:x.targetId,
  targetRaces:x.targetRaces??[x.race],race:x.race,selectionKnown:x.selectionKnown!==false,castCount:entry.castCount??1,
  installationId,persistentEffectConfirmed:Number.isSafeInteger(installationId),applications};
 return true;
}

module.exports={definitionMatches,definitionsBound,inspect,apply,decorate,choose,buildCandidates,validateAction,capture,verify};
