'use strict';
const _reqDataCurrentEffectiveRaces = () => require('../data/current-effective-races');
const _reqBountyRepeat = () => require('./bounty-repeat');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const rules=require('../data/tavern-spell-mechanisms.json').rules;
const configs={BG28_504:{kind:'generate-fixed-tier-minion',mode:'fixed-tier-generate',count:1,tier:1},BG28_518:{kind:'generate-minion-by-tribe',mode:'generate'},BG28_521:{kind:'discover-majority-minion',mode:'discover'},
 BG33_814:{kind:'generate-majority-minion',mode:'majority-generate'},
 BG31_819:{kind:'generate-baller-pair',mode:'specified-pair',count:2,outputs:rules.BG31_819.effects.map(effect=>effect.pool.cardId)},
 BG31_920t:{kind:'generate-current-tier-naga',mode:'tier-generate',count:1},
 BG31_920_Gt:{kind:'generate-current-tier-naga',mode:'tier-generate',count:2}},
 catalog=require('../data/card-catalog.json').records,
 runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 {normalizeRace:normalize,sameRaceList,matchesSelectedType}=require('../data/race-alias'),
 fingerprint=require('../shared/canonical').fingerprint,id=e=>e.id??e.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 reject=reason=>({status:'observation-boundary',reasons:[reason]});
const seasonFor=ctx=>(ctx?.game?.mode??ctx?.mode)!=='duos'
 ?require('../data/season-card-data').seasonCardData(ctx?.game?.clientBuild??ctx?.clientBuild):null;
const recordsFor=ctx=>seasonFor(ctx)?.catalog.records??catalog;
const subsidyCoin='BG28_521t';
const subsidySources=new Set(['BG28_518','BG28_521']);
function intrinsicGoldenMinion(cardId,definition){
 const f=recordsFor(definition)[cardId];
 return f?.printed?.type==='MINION'&&f.identity?.normalDbfId===null
  &&f.printed.rawTags?.ONLY_GOLD_IN_GUIDE===1&&f.printed.rawTags?.PREMIUM===1;
}
const notEarnedGolden=e=>e?.tags?.PREMIUM!==1||intrinsicGoldenMinion(e.cardId,e.definition);
function countedAcquisition(cardId){return cardId==='BG33_814'||cardId==='BG31_819'||configs[cardId]?.mode==='fixed-tier-generate'||configs[cardId]?.mode==='generate'||tierSpell(cardId);}
function tierSpell(cardId){return configs[cardId]?.mode==='tier-generate';}
function definitionMatches(cardId,c){
 if(tierSpell(cardId)){const f=catalog[cardId];return c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Spell'&&c.set==='Battlegrounds'
  &&c.cost===0&&c.spellSchool==='SPELLCRAFT'&&c.tags?.SPELL_SCHOOL===10&&plain(c.text)===plain(f.printed.templateText)
  &&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n
   &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===(f.printed.rawTags['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null));}
 const rule=rules[cardId];return !!configs[cardId]&&!!rule&&c?.id===cardId&&c.dbfId===rule.dbfId&&c.type==='Battleground_spell'&&c.set==='Battlegrounds'
 &&c.cost===catalog[cardId].printed.cost&&plain(c.text)===plain(rule.sourceText)&&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??null)===null&&c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]==null);}
function sourceParametersMatch(source){const t=source?.tags||{},cid=source?.cardId;
 if(!tierSpell(cid))return [1,2,3,4,5,6].every(n=>t['TAG_SCRIPT_DATA_NUM_'+n]==null)
  &&(t.CARDTEXT==null||current.currentTag(source,'CARDTEXT')&&plain(t.CARDTEXT)===plain(rules[cid]?.sourceText))
  &&(source.cardText==null||plain(source.cardText)===plain(rules[cid]?.sourceText));
 const tier=t.TAG_SCRIPT_DATA_NUM_1,template=catalog[cid].printed.templateText,
  textOk=text=>[plain(template),plain(template.replace('@',String(tier)))].includes(plain(text));
 return integer(tier)&&tier>=1&&tier<=7&&current.currentTag(source,'TAG_SCRIPT_DATA_NUM_1')&&t.IS_BACON_POOL_SPELL!==1
  &&[2,3,4,5,6].every(n=>t['TAG_SCRIPT_DATA_NUM_'+n]==null)&&t.CARDTYPE==='SPELL'
  &&(t.COST==null||t.COST===0&&current.currentTag(source,'COST'))
  &&(t.SPELL_SCHOOL==null||[10,'SPELLCRAFT'].includes(t.SPELL_SCHOOL)&&current.currentTag(source,'SPELL_SCHOOL'))
  &&(t.CARDTEXT==null||current.currentTag(source,'CARDTEXT')&&textOk(t.CARDTEXT))&&(source.cardText==null||textOk(source.cardText));
}
// Reuse the frozen primary for quantity/type only. Its hardcoded tier 1 is
// not the current Spellcraft tier; no probed identity enters search state.
function tierRequests(cardId,ctx){const api=require('./sdk-end-turn').sdk(ctx),impl=api.mappings[cardId],requests=[],received=[],old=api.handInventory.addCardsInHand;
 if(api.engine.version!=='1.1.773'||api.engine.refVersion!=='3.0.218'||typeof impl?.castTavernSpell!=='function')return null;
 try{api.handInventory.addCardsInHand=(_hero,_board,ids)=>received.push(...ids);
  impl.castTavernSpell(cardId,{hero:{},board:[],gameState:{cardsData:{getRandomMinionForTribe:(race,tier)=>{
   requests.push({race,tier});return 'unobserved-acquisition-probe';}}}});
 }finally{api.handInventory.addCardsInHand=old;}
 return requests.length===configs[cardId].count&&received.length===requests.length
  &&requests.every(r=>r.race===require('@firestone-hs/reference-data').Race.NAGA&&r.tier===1)?requests.length:null;
}
function tierProfile(cardId,cards){if(!tierSpell(cardId))return null;return {cardId,targetType:'none',targetPolicy:'self-generate-hand',
 resources:{gold:0,shopSlots:0,boardSlots:0},effect:{kind:configs[cardId].kind},random:true,
 executionReady:definitionMatches(cardId,cards?.getCard?.(cardId,false)),steps:['play-from-hand','observe-current-tier-naga-arrival','replan'],
 coverage:'observed-held-spellcraft-tier-and-frozen-sdk-quantity; future-parent-increments-unmodeled'};}
function selectorTypes(e,owner,cardFor,ctx){if(!e)return null;const c=cardFor(e.cardId),f=recordsFor(ctx)[e.cardId],t=e.tags||{};
 if(c?.id!==e?.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||!sameRaceList(c.races||[],f.printed.races||[])
  ||t.CARDTYPE!=='MINION'||t.CONTROLLER!==owner||t.ZONE!=='PLAY'||activity.read(e,'DORMANT').value!==false
  ||['CONTROLLER','ZONE','CARDTYPE'].some(k=>!current.currentTag(e,k)))return null;
 return _reqDataCurrentEffectiveRaces().read(e,ctx,cardFor);
}
function inspect(ctx,effect,targetId,source,cardFor){const cfg=configs[source?.cardId],context=runtime.stamp(ctx),t=source?.tags||{};
 if(!cfg||!context||ctx.flags?.minionAcquisitionReceiptRequired||!definitionMatches(source.cardId,cardFor(source.cardId))||effect?.kind!==cfg.kind
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='HAND'||!['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)
  ||(ctx.hand||[]).filter(e=>id(e)===id(source)&&e.cardId===source.cardId).length!==1
  ||['CONTROLLER','ZONE','CARDTYPE'].some(k=>!current.currentTag(source,k))||!sourceParametersMatch(source)
  ||ctx.hand.length>(ctx.handMax??10)||!require('./nature-blessing-native').callbackInputsObserved(ctx))return reject('minion-acquisition-current-source-unobserved');
 if(cfg.mode==='specified-pair'){
  // Casting frees its own hand slot before either minion arrives. A merge
  // may free another; a single remaining slot does not prove which one survived.
  const effects=rules[source.cardId].effects,outputs=cfg.outputs;
  if(targetId!=null||!integer(ctx.handMax)||!ctx.handMax||t.COST!==0||!current.currentTag(source,'COST')
   ||outputs.some((cid,i)=>{const c=cardFor(cid),rule=effects[i];return c?.id!==cid||c.dbfId!==catalog[cid].identity.dbfId||
    c.type!=='Minion'||rule?.operation!=='generate-card'||rule.count!==1||rule.pool.exactReferencedName!==c.name;}))
   return reject('specified-baller-source-or-capacity-unobserved');
  const arrivals=Math.min(outputs.length,ctx.handMax-ctx.hand.length+1);
  return {schema:'minion-acquisition/v1',status:'bound',cardId:source.cardId,sourceEntityId:id(source),dbfId:rules[source.cardId].dbfId,
   context,mode:cfg.mode,target:null,outputs:[...outputs],count:outputs.length,arrivals,arrivalsMax:outputs.length,handMax:ctx.handMax,
   handBefore:ctx.hand.map(e=>[id(e),e.cardId]),scope:'specified regular Fire and Ice Ballers; arrival order, burns, merges and sale slots require observation'};
 }
 if(cfg.mode==='fixed-tier-generate'){
  if(targetId!=null||!integer(ctx.handMax)||ctx.handMax<1)return reject('fixed-tier-generation-current-capacity-unobserved');
  return {schema:'minion-acquisition/v1',status:'bound',cardId:source.cardId,sourceEntityId:id(source),dbfId:rules[source.cardId].dbfId,
   context,mode:cfg.mode,target:null,count:cfg.count,arrivals:Math.min(cfg.count,ctx.handMax-ctx.hand.length+1),arrivalsMax:cfg.count,
   tier:cfg.tier,handMax:ctx.handMax,handBefore:ctx.hand.map(e=>[id(e),e.cardId]),
   scope:'fixed current tier and quantity; random identity, body and triple acquisition require observation'};
 }
 if(source.cardId==='BG33_814')return friendlySelection(ctx,targetId,source,cardFor);
 if(tierSpell(source.cardId)){
  const count=tierRequests(source.cardId,ctx);if(targetId!=null||!count||!integer(ctx.handMax)||ctx.handMax<1)return reject('tier-naga-current-quantity-or-capacity-unobserved');
  return {schema:'minion-acquisition/v1',status:'bound',cardId:source.cardId,sourceEntityId:id(source),dbfId:catalog[source.cardId].identity.dbfId,
   context,mode:cfg.mode,race:'NAGA',target:null,count,arrivals:Math.min(count,ctx.handMax-ctx.hand.length+1),arrivalsMax:count,handMax:ctx.handMax,
   tier:t.TAG_SCRIPT_DATA_NUM_1,handBefore:ctx.hand.map(e=>[id(e),e.cardId]),
   scope:'observed current Spellcraft tier; SDK quantity and tribe; random identity, pool availability and merge capacity require observation'};
 }
 const season=seasonFor(ctx),version=season?{clientBuild:season.clientBuild}:{};
 let race,target=null,typeRoster=null,majorityRaces=null,possibleRaces=null,selectionUnknownReason=null,observeOfferTypes=false;
 if(cfg.mode==='generate'){
  const unit=[...ctx.board,...ctx.shop].find(e=>id(e)===targetId),owner=ctx.board.includes(unit)?ctx.playerId:ctx.botPlayerId,r=unit&&selectorTypes(unit,owner,cardFor,ctx);
  if(!r)return reject('minion-generation-current-type-selection-unobserved');
  if(!r.races.length)selectionUnknownReason=season?'minion-generation-subsidy-arrival-required':'minion-generation-current-typeless-result-unobserved';
  else if(r.races.length!==1||r.races[0]==='ALL')selectionUnknownReason='minion-generation-current-type-selection-unobserved';
  race=selectionUnknownReason?null:r.races[0];target={entityId:id(unit),cardId:unit.cardId,controller:owner,race,races:r.races,modifier:r.modifier};
 }else{
  if(targetId!=null)return reject('majority-discover-current-types-unobserved');
  const majority=currentMajority(ctx,cardFor,{includeEmpty:true});
  if(majority.status!=='bound')return reject('majority-discover-current-types-unobserved');
  typeRoster=majority.roster;majorityRaces=majority.races;
  const hasMixedTypes=hasMixedTypeVoters(typeRoster);
  if(hasMixedTypes){
   possibleRaces=possibleMajorityRaces(majority);
   if(possibleRaces.length===1)race=possibleRaces[0];
   else{
    observeOfferTypes=true;
    selectionUnknownReason='majority-discover-multiple-type-counting-unobserved';
   }
  }else if(!majorityRaces.length){
   observeOfferTypes=true;
   selectionUnknownReason='majority-discover-no-type-unobserved';
  }else if(majorityRaces.length!==1)selectionUnknownReason='majority-discover-type-tie-unobserved';
  else race=majorityRaces[0];
 }
 if(selectionUnknownReason){
  if(!integer(ctx.handMax)||ctx.handMax<1)return reject('minion-acquisition-current-capacity-unobserved');
  return {schema:'minion-acquisition/v1',status:'bound',cardId:source.cardId,sourceEntityId:id(source),dbfId:rules[source.cardId].dbfId,
   context,mode:cfg.mode,race:null,target,...version,...(typeRoster?{typeRoster,majorityRaces}:{}),...(possibleRaces?{possibleRaces}:{}),
   ...(observeOfferTypes?{observeOfferTypes:true}:{}),
   handBefore:ctx.hand.map(e=>[id(e),e.cardId]),handMax:ctx.handMax,
   inputOnly:true,selectionKnown:false,selectionUnknownReason,requested:1,count:null,arrivals:null,
   ...(cfg.mode==='generate'?{arrivalsMin:0,arrivalsMax:1}:{}),
   ...(season&&cfg.mode==='generate'&&target.races.length===0?{knownRewardCardId:subsidyCoin}:{}),
   scope:'bound current cast input only; type selection, output quantity and identity require observation; discover opening not promised'};
 }
 return {schema:'minion-acquisition/v1',status:'bound',cardId:source.cardId,sourceEntityId:id(source),dbfId:rules[source.cardId].dbfId,context,mode:cfg.mode,race,target,...version,...(typeRoster?{typeRoster}:{}),
  handBefore:ctx.hand.map(e=>[id(e),e.cardId]),count:1,...(cfg.mode==='generate'?{arrivals:1,arrivalsMax:1,handMax:ctx.handMax}:{}),scope:'one current typed minion acquisition; identity and body require observation; discover opening and final acquisition are distinct stages'};
}
const hasMixedTypeVoters=roster=>roster.some(unit=>unit.living&&(unit.races.length>1||unit.races.includes('ALL')));

function possibleMajorityRaces(majority) {
 if (!hasMixedTypeVoters(majority.roster)) return majority.races;
 const certain = new Map();
 for (const {living,races} of majority.roster) if(living&&races.length===1&&races[0]!=='ALL'){
  const race=races[0];certain.set(race,(certain.get(race)??0)+1);
 }
 // A tribe cannot win if even all of its mixed voters cannot reach a rival's fixed votes.
 const floor=Math.max(0,...certain.values());
 return majority.counts.filter(([,votes])=>votes>=floor).map(([race])=>race);
}

function currentMajority(ctx,cardFor,{includeEmpty=false}={}){
 if(!integer(ctx.playerId)||ctx.playerId<1||!Array.isArray(ctx.board)||new Set(ctx.board.map(id)).size!==ctx.board.length)return reject('friendly-bounty-current-majority-roster-unbound');
 const counts=new Map(),roster=[],ref=require('@firestone-hs/reference-data'),all=ref.ALL_BG_RACES.map(r=>normalize(ref.Race[r])),records=recordsFor(ctx);
 for(const unit of ctx.board){const c=cardFor(unit.cardId),f=records[unit.cardId],t=unit.tags||{};
  if(c?.id!==unit.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
   ||!sameRaceList(c.races,f.printed.races)||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
   ||!['CONTROLLER','ZONE','CARDTYPE','HEALTH'].every(k=>current.currentTag(unit,k))||!integer(t.HEALTH)||!integer(t.DAMAGE??0))
   return reject('friendly-bounty-current-majority-roster-unbound');
  const effective=_reqDataCurrentEffectiveRaces().read(unit,ctx,cardFor);if(!effective)return reject('friendly-bounty-effective-type-unobserved');
  if(['CARDRACE','CARDRACE2'].some(k=>{
   if(t[k]==null)return false;
   const race=normalize(typeof t[k]==='number'?ref.Race[t[k]]:t[k]);
   return !current.currentTag(unit,k)||t[k]!==c.tags?.[k]&&!c.races?.map(normalize).includes(race)&&!effective.races.includes(race)
    &&!(effective.races.length===0&&['INVALID','NONE'].includes(race));
  }))return reject('friendly-bounty-current-majority-roster-unbound');
  const living=t.HEALTH>(t.DAMAGE??0),types=effective.races.includes('ALL')?all:effective.races.map(normalize);
  roster.push({entityId:id(unit),cardId:unit.cardId,living,races:effective.races.map(normalize),modifier:effective.modifier});
  if(living)for(const type of new Set(types))counts.set(type,(counts.get(type)||0)+1);
 }
 const maximum=Math.max(0,...counts.values()),types=[...counts].filter(([,n])=>n===maximum).map(([r])=>r);
 if(!maximum&&!includeEmpty)return reject('friendly-bounty-no-observed-majority-type');
 return {status:'bound',counts:[...counts],roster,races:types};
}
function friendlySelection(ctx,targetId,source,cardFor){
 const maxTier=ctx.maxTavernTier??ctx.game?.maxTavernTier??7;
 if(targetId!=null||source.tags.BACON_BOUNTY!==1||cardFor(source.cardId)?.tags?.BACON_BOUNTY!==1
  ||cardFor(source.cardId).text!==rules.BG33_814.sourceText||source.tags.CARDTEXT!=null&&source.tags.CARDTEXT!==rules.BG33_814.sourceText
  ||!integer(ctx.handMax)||ctx.handMax<1||!integer(ctx.tier)||ctx.tier<1||ctx.tier>Math.min(maxTier,7))return reject('friendly-bounty-source-capacity-or-tier-unobserved');
 const majority=currentMajority(ctx,cardFor);if(majority.status!=='bound')return majority;
 const types=((ctx.game?.clientBuild??ctx.clientBuild)===260747||(ctx.game?.clientBuild??ctx.clientBuild)===258741)?possibleMajorityRaces(majority):majority.races;
 const repeat=_reqBountyRepeat().inspect(ctx,source,cardFor);if(repeat.status!=='known')return repeat;
 const count=repeat.casts,arrivals=Math.min(count,ctx.handMax-ctx.hand.length+1);
 return {schema:'minion-acquisition/v1',status:'bound',cardId:source.cardId,sourceEntityId:id(source),dbfId:122185,context:runtime.stamp(ctx),
  mode:'majority-generate',race:types.length===1?types[0]:null,races:types,target:null,count,arrivals,arrivalsMax:count,handMax:ctx.handMax,tier:ctx.tier,
  handBefore:ctx.hand.map(e=>[id(e),e.cardId]),repeatSources:repeat.sources,majority:{counts:majority.counts,roster:majority.roster,sdkFirst:types[0],tiePolicy:'observe-one-of-current-equal-majorities'},
  scope:'current bounty cast count and typed arrival lower bound; random identities and possible merge capacity require observation'};
}
function decorate(result,selection){
 if(!result.nextState||result.status!=='deterministic'&&!(selection.inputOnly&&result.knownPrefix===true))return result;
 const friendly=selection.cardId==='BG33_814',multiple=countedAcquisition(selection.cardId),casts=result.castCount??1;
 const repeatedChef=selection.cardId==='BG28_518'&&casts>1&&casts===(result.requestedCastCount??casts)
  &&selection.handMax-selection.handBefore.length+1>=casts;
 if(casts!==(friendly?selection.count:1)&&!repeatedChef)return reject('minion-acquisition-repeat-capacity-unmodeled');
 if(selection.inputOnly||repeatedChef)return {...result,status:'observation-boundary',knownPrefix:true,
  reasons:[...(result.reasons||[]),selection.selectionUnknownReason??'minion-acquisition-identity-requires-observation'],
  acquisition:repeatedChef?{...selection,expectedPrimaryCasts:casts}:selection,
  nextState:{...result.nextState,flags:{...result.nextState.flags,minionAcquisitionReceiptRequired:selection.sourceEntityId}}};
 const pending={schema:'pending-minion-acquisition/v1',context:selection.context,sourceEntityId:selection.sourceEntityId,cardId:selection.cardId,
  count:multiple?selection.arrivals:1,...(multiple?{selection}: {})};
 return {...result,status:'observation-boundary',knownPrefix:true,reasons:['minion-acquisition-identity-requires-observation'],acquisition:selection,
  nextState:{...result.nextState,flags:{...result.nextState.flags,minionAcquisitionReceiptRequired:selection.sourceEntityId,
   pendingMinionAcquisitions:[...(result.nextState.flags?.pendingMinionAcquisitions||[]),pending]}}};}
function potential(ctx){const entries=ctx.pendingMinionAcquisitions??ctx.flags?.pendingMinionAcquisitions,context=runtime.stamp(ctx),root=ctx.ownedHandBaseline,seen=new Map(),anonymousSources=require('./quilboar-cycle').pendingAnonymousMinions(ctx);
 if(!context||!Array.isArray(entries))return {count:0,total:0,anonymousSources};
 for(const p of entries){
  if(p?.schema==='pending-rally-minion/v1'&&require('./rally-minion-resource').pendingValid(ctx,p)){
   seen.set('rally:'+p.expected.sourceEntityId,p.count);continue;
  }
  const source=(root||[]).find(e=>id(e)===p?.sourceEntityId&&e.cardId===p.cardId);
  if(p?.schema==='pending-jailer-sticker/v1'){
   if(source?.cardId==='BG35_MagicItem_733t'&&source.tags.CONTROLLER===ctx.playerId&&source.tags.ZONE==='HAND'
    &&integer(p.count)&&p.count>0&&fingerprint(p.context)===fingerprint(context)
    &&!ctx.hand.some(e=>id(e)===p.sourceEntityId))seen.set(p.sourceEntityId,p.count);
   continue;
  }
  if(p?.schema!=='pending-minion-acquisition/v1'||(countedAcquisition(p.cardId)?!integer(p.count)||p.count<1||p.count!==p.selection?.arrivals:p.count!==1)||!configs[p.cardId]||!source||source.tags?.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='HAND'
   ||!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)||fingerprint(p.context)!==fingerprint(context)||(ctx.hand||[]).some(e=>id(e)===p.sourceEntityId))continue;
  if(!seen.has(p.sourceEntityId))seen.set(p.sourceEntityId,p.count);
 }const count=anonymousSources.reduce((n,e)=>n+e.count,0)+[...seen.values()].reduce((n,c)=>n+c,0);
 for(const [key,n]of seen){
  const rally=typeof key==='string'&&key.startsWith('rally:'),
   mode=rally?'rally':configs[root.find(e=>id(e)===key).cardId]?.mode??'death-generate';
  anonymousSources.push({sourceKey:rally?key.slice(6):String(key),count:n,owner:'acquisition',acquisitionMode:mode,
   deployment:mode!=='discover',...(mode==='discover'?{deploymentBoundary:'unobserved-choice-input-before-deployment'}:{})});
 }
 const quoted=require('./anonymous-minion-value').quote(ctx,anonymousSources);
 return {count,total:quoted.total,anonymousSources,anonymousQuote:quoted,scope:'heuristic conditional future card asset; no assigned identity, stats, combat or realized gold'};
}
const unnamedAssetValue=require('./anonymous-minion-value').quantity;
function arrivalCount(before,draft,candidate,cards){
 if(candidate.action?.rallyResourceExpected)return require('./rally-minion-resource').arrivalCount(before,draft,candidate,cards);
 const resource=candidate.action?.battlecryReplayExpected;
 if(resource?.resourceType==='MINION'){
  const api=require('./battlecry-resource'),lookup=id=>cards?.getCard?.(id,false),
   fresh=require('./resource-payment-join').selectPrimary(resource.mode==='resource-battlecry-play'?api.inspectPlay(before,candidate.action.entityId,lookup):api.inspect(before,candidate.action.entityId,candidate.action.target,lookup),candidate.paymentAllocationChoice),
   pending=draft.flags?.knownSpellPayoutObservationRequired?.expected;
  return require('node:util').isDeepStrictEqual(require('./resource-payment-join').selectPrimary(resource,candidate.paymentAllocationChoice),fresh)&&require('node:util').isDeepStrictEqual(fresh,pending)
   &&api.pendingBound(draft,fresh,lookup)?fresh.jointReward?.totalArrivals??fresh.arrivals:0;
 }
 const cid=candidate.action?.cardId;if(candidate.action?.kind!=='play'||!countedAcquisition(cid))return 0;
 const pending=draft.flags?.pendingMinionAcquisitions?.find(e=>e.cardId===cid&&e.sourceEntityId===candidate.action.entityId),selection=pending?.selection,
  source=before.hand.find(e=>id(e)===candidate.action.entityId),expected=source&&inspect(before,{kind:configs[cid].kind},selection?.target?.entityId??null,source,cid=>cards?.getCard?.(cid,false));
 return selection?.status==='bound'&&fingerprint(expected)===fingerprint(selection)&&pending.count===selection.arrivals
  &&candidate.handEntity===selection.sourceEntityId&&!draft.hand.some(e=>id(e)===selection.sourceEntityId)?selection.arrivals:0;
}
function compute(node,sourceId,targetId,brain){const source=node.hand?.find(e=>id(e)===sourceId);if(!source)return null;
 const effects=require('../data/effects'),profile=effects.effectProfile(source.cardId,brain.cards);if(!profile||profile.executionReady===false)return null;
 const r=require('./effect-transition').forecastSpellWithBoardTriggers(node,profile.effect,targetId,cid=>brain.card(cid),source,{cards:brain.cards});
 return r.nextState&&r.acquisition?r:null;}
function expected(result,node,source,targetId){const growth=require('./guide-spell-growth').spellExpectation(result,node,source,targetId);
 const observable=countedAcquisition(source.cardId)&&configs[source.cardId]?.mode!=='generate'
  ||growth?.sources?.length&&(growth.recipients?.length||growth.deity||growth.undeadAttackBonus||growth.elementalShopIncrement);
 return {...result.acquisition,callbackBinding:fingerprint(growth),growth:observable?growth:null};}
function buildCandidates({brain,ctx,action,entity,durationMs=1200}){const cfg=configs[entity.cardId];if(!cfg||action.kind!=='play'||action.entityId!==id(entity))return [];
 const targets=cfg.mode==='generate'?[...new Set(action.targets||[])]:!(action.targets||[]).length?[null]:[];
 return targets.flatMap(targetId=>{const first=compute(ctx,id(entity),targetId,brain);if(!first)return [];
  const bind=node=>{const r=compute(node,id(entity),targetId,brain),source=node.hand.find(e=>id(e)===id(entity));if(!r)return null;const bound=expected(r,node,source,targetId);
   return {...action,cardId:entity.cardId,target:targetId,spellSource:tierSpell(entity.cardId)?'ordinary':'tavern',growthRouteIds:['observed-minion-acquisition'],minionAcquisitionExpected:bound,
    ...(bound.growth?{guideSpellExpected:bound.growth}:{}),reason:bound.inputOnly?'施放当前合法来源并观察类型选择与结果；未预支产物或发现开启':cfg.mode==='fixed-tier-generate'?'获取等级1的随从；按实际入手或三连后的实体重新经营':cfg.mode==='specified-pair'?'施放寒热骤变取得投球手；按实际入手、容量和售出收益重新经营':cfg.mode==='generate'?'按当前类型获取随从，结果出现后重新观测':cfg.mode==='tier-generate'?'按本张塑造法术的当前等级获取纳迦，到账后重新比较用途':cfg.mode==='majority-generate'?'按当前多数类型获取随从，实际到账后比较经济、战吼与成长用途':'打开当前多数类型的发现，选择后重新观测'};};
  return [{action:bind(ctx),handEntity:id(entity),cost:0,utility:0,durationMs:cfg.mode==='discover'?Math.max(5000,durationMs):durationMs,terminal:true,
   modelBoundary:first.acquisition.selectionUnknownReason??'minion-acquisition-identity-requires-observation',validate:node=>!!compute(node,id(entity),targetId,brain),actionForState:bind,
   apply:(draft,node)=>{const r=compute(node,id(entity),targetId,brain);return !!r&&require('./spell-forecast-state').applySpellForecast(draft,r,{sourceEntityId:id(entity),allowKnownPrefix:true,prefix:'minion-acquisition'});}}];
 });}
function fromState(state,cardFor){return runtime.fromState(state,cardFor);}
function validateAction(state,action,cardFor,cards=null){if(action.kind!=='play'||!configs[action.cardId]||!action.minionAcquisitionExpected||state.pendingChoice)return false;
 const ctx=fromState(state,cardFor),source=ctx?.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId);if(!source)return false;
 const r=compute(ctx,action.entityId,action.target??null,{cards:cards??{getCard:cardFor},card:cardFor});return !!r&&fingerprint(expected(r,ctx,source,action.target??null))===fingerprint(action.minionAcquisitionExpected);}
const clone=e=>e?{id:id(e),cardId:e.cardId,tags:structuredClone(e.tags),cardText:e.cardText??null,tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:structuredClone(e.tagSources??{}),
 ...(e.memoryScriptSlots?{memoryScriptSlots:structuredClone(e.memoryScriptSlots)}:{}),...(e.live?{live:structuredClone(e.live)}:{})}:null;
function capture(state,action,cardFor){const ctx=fromState(state,cardFor),raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),
 choiceApi=require('../bg-choice'),mode=action.minionAcquisitionExpected?.mode,discover=mode==='discover',
 choice=choiceApi.captureChoiceOffer(state,cardFor),season=seasonFor(ctx),records=season?.catalog.records??catalog;
 const definition=(cardId,e)=>{const c=cardFor?.(cardId),f=records[cardId];return c&&c.id===cardId&&c.dbfId===f?.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  ?{cardId:c.id,dbfId:c.dbfId,races:c.races?.map(normalize),
   ...(season?{clientBuild:season.clientBuild}:{}),
   ...(discover&&ctx&&e?.cardId===cardId?{effectiveRaces:_reqDataCurrentEffectiveRaces().read(e,ctx,cardFor)?.races.map(normalize)??null}:{}),
   ...(action.cardId==='BG33_814'||tierSpell(action.cardId)||configs[action.cardId]?.mode==='fixed-tier-generate'?{tier:c.techLevel}: {})}:null;},
  card=e=>e?{...clone(e),definition:definition(e.cardId,e)}:null,
  typedChoice=c=>c?{...c,entities:c.entities.map(e=>({id:e.id,cardId:e.cardId,definition:definition(e.cardId,state.entities.get(e.id)),
   tags:{CARDTYPE:e.cardType==='Minion'?'MINION':null}}))}:null;
 const generatedAcquisition=require('./triple-reward').captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId});
 generatedAcquisition.rows=generatedAcquisition.rows.map(r=>({...r,definition:card(state.entities.get(r.id))?.definition??null}));
 const subsidy=season&&subsidySources.has(action.cardId);
 const castFrames=action.minionAcquisitionExpected?.inputOnly||action.cardId==='BG28_518'||subsidy
  ?require('../life-resource-events').captureIdentityFrames(state,[]):null;
 const deferredBirths=action.cardId==='BG28_518'&&castFrames?captureDeferredChefBirths(state,action,castFrames,generatedAcquisition.rows):[];
 return {context:runtime.observedStamp(state),definitionsBound:typeof cardFor==='function'&&definitionMatches(action.cardId,cardFor(action.cardId)),source:clone(source),watermark:state.parser?.lineNumber??null,
  handMax:ctx?.handMax,generatedAcquisition,
  ...(discover||mode==='specified-pair'||action.minionAcquisitionExpected?.inputOnly||subsidy?{castUse:{...require('./hand-known-spells').captureHandUse(state,action,cardFor),
   handBound:!!source&&source.tags?.ZONE==='HAND'&&definitionMatches(source.cardId,cardFor?.(source.cardId))}}:{}),
  ...(subsidy?{subsidyCoins:[...state.entities.values()].filter(e=>e.cardId===subsidyCoin&&e.tags.CONTROLLER===ctx.playerId
   &&_reqHandKnownSpells().definitionBound(e,{card:cardFor})).map(e=>({...clone(e),zoneTransitions:structuredClone(e.zoneTransitions??[])}))}:{}),
  ...(castFrames?{castFrames}:{}),...(deferredBirths.length?{deferredBirths}:{}),
  existingIds:[...state.entities.keys()],hand:[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===ctx?.playerId&&e.tags.ZONE==='HAND'&&e.tags.CARDTYPE==='MINION').map(card),
  ...(action.cardId==='BG33_814'?{repeat:_reqBountyRepeat().inspect(ctx,source,cardFor),repeatProof:_reqHandKnownSpells().captureBountyCoin(state,action)}:{}),
  selection:ctx&&source?.tags.ZONE==='HAND'?inspect(ctx,require('../data/effects').effectProfile(source.cardId,{getCard:cardFor})?.effect,action.target??null,source,cardFor):null,
  choice:typedChoice(choice),...(discover?{choiceOfferLine:state.pendingChoice?.offerLine,
   knownChoiceIds:[...state.choiceHistory.keys()],discoverResult:captureDiscoverResult(state,action,cardFor,typedChoice),
   ...(action.minionAcquisitionExpected?.inputOnly?{recruitOptionRevision:
    state.parser.options?.complete&&state.parser.optionsCaughtUp(0)?state.parser.options.seq:null}:{})}:{})};
}
function captureDeferredChefBirths(state,action,castFrames,rows){
 const ledger=state.parser.lifeResourceLedger(),owner=state.humanPlayer()?.playerId;
 const frames=castFrames.frames.filter(f=>f.completed&&f.channel==='PowerTaskList'&&f.completedAtSource?.channel==='PowerTaskList'
  &&f.entityId===action.entityId&&f.cardId===action.cardId&&f.targetId===action.target&&f.owner===owner);
 const roots=frames.filter(f=>f.type==='PLAY');
 return rows.flatMap(row=>{
  if(!row.definitionBound||row.tags.CREATOR!==action.entityId||row.tags.CREATOR_DBID!==rules.BG28_518.dbfId
   ||!['CREATOR','CREATOR_DBID','ZONE'].every(k=>current.currentTag(row,k)))return [];
  const birth=(row.zoneTransitions||[]).find(z=>z.initial&&z.to===row.tags.ZONE&&z.cardId===row.cardId
   &&z.channel==='PowerTaskList'&&z.taskListId!=null);
  if(!birth)return [];
  return roots.filter(f=>birth.line>f.line&&ledger.taskBelongsTo(f.taskListId,birth.taskListId)).flatMap(root=>{
   if(row.tags.ZONE==='HAND')
    return [{kind:'hand',id:row.id,cardId:row.cardId,line:birth.line,frameId:root.frameId,
     powerFrames:birth.causes?.filter(c=>c.type==='POWER').map(c=>c.frameId)??[]}];
   if(row.tags.ZONE!=='SETASIDE'||row.tags.TRANSIENT_ENTITY!==1)return [];
   const primary=frames.find(f=>f.type==='POWER'&&birth.causes?.some(c=>c.frameId===f.frameId)
    &&f.line>root.line&&birth.line<=f.completedAtSource.line&&ledger.taskBelongsTo(root.taskListId,f.taskListId));
   return primary?[{kind:'shadow',id:row.id,cardId:row.cardId,line:birth.line,frameId:root.frameId,powerFrameId:primary.frameId}]:[];
  });
 });
}
function chefStagedSettlement(x,b,a,after) {
 const p=b.castFrames?.watermark,q=a.castFrames?.watermark;
 if(x.cardId!=='BG28_518'||!p||!q||p.streamId!==q.streamId||p.epoch!==q.epoch)return null;
 const births=(a.deferredBirths||[]).filter(r=>r.line>b.watermark&&r.line<=a.watermark&&r.frameId>p.frameSequence&&!b.existingIds.includes(r.id));
 const staged=births.filter(r=>r.kind==='shadow');
 if(!staged.length)return null;
 const hand=a.hand.filter(e=>e.definition&&notEarnedGolden(e)&&observedGeneratedCard(e,x,b,a));
 const matches=hand.map(e=>{
  const arrived=births.find(r=>r.kind==='hand'&&r.id===e.id&&r.cardId===e.cardId);
  if(!arrived)return null;
  const eligible=staged.filter(s=>s.frameId===arrived.frameId&&s.cardId===arrived.cardId&&s.line<arrived.line);
  const inline=eligible.filter(s=>arrived.powerFrames.includes(s.powerFrameId));
  const sources=inline.length?inline:eligible;
  return sources.length===1?sources[0]:null;
 });
 if(!previousCopiesRetained(b,a)||!integer(a.handMax)||a.handMax!==b.handMax
  ||!Array.isArray(after.handCards)||after.handCards.length>a.handMax
  ||hand.length!==staged.length||matches.some(s=>!s)||new Set(matches.map(s=>s.powerFrameId)).size!==staged.length
  ||new Set(matches.map(s=>s.frameId)).size!==1)return {confirmed:false};
 return {confirmed:true,hand};
}
function captureDiscoverResult(state,action,cardFor,typedChoice){
 const context=runtime.observedStamp(state);
 const choices=[...state.choiceHistory.values()].filter(h=>h.source===action.cardId&&h.sourceEntityId===action.entityId
  &&h.gameId===context?.gameId&&h.turn===context.turn&&h.playerId===context.playerId);
 if(choices.length!==1)return choices.length?{conflict:true}:null;
 const h=choices[0],offer=typedChoice(require('../bg-choice').captureChoiceOffer(state,cardFor,h)),
  stages=require('./scout-choice-chain').selectionStages(h,action.entityId,context.gameId,context.turn,context.playerId),
  selected=stages.sent&&stages.authoritative&&stages.authIds.length===1&&stages.sentIds.length===1?offer.entities.find(e=>e.id===stages.authIds[0]):null,
  unit=selected&&state.entities.get(selected.id);
 // The client can release the selected offer to hand after the spell frame has closed.
 const offeredBySource=unit?.tags?.CREATOR===action.entityId&&unit.tags.CREATOR_DBID===rules[action.cardId].dbfId
  &&unit.tags.CONTROLLER===context.playerId&&['CREATOR','CREATOR_DBID'].every(k=>current.currentTag(unit,k)
   &&unit.tagSources?.[k]?.channel==='PowerTaskList'&&unit.tagSources[k].line<=h.offerLine);
 const move=unit?.cardId===selected?.cardId?unit?.zoneTransitions?.find(z=>z.cardId===selected.cardId&&z.to==='HAND'
  &&z.channel==='PowerTaskList'&&(offeredBySource&&z.from==='SETASIDE'&&z.line>h.offerLine
   ||z.causes?.some(f=>f.type==='PLAY'&&f.cardId===action.cardId&&f.entityId===action.entityId&&f.owner===context.playerId))):null;
 return {offer,offerLine:h.offerLine,selectedId:selected?.id??null,arrival:move?{entityId:selected.id,cardId:selected.cardId,arrivalLine:move.line}:null};
}
function matchesRace(e,x){const c=e?.definition,f=recordsFor(c)[e?.cardId];
 if(!c||!f)return false;
 if(x.mode==='fixed-tier-generate')return c?.cardId===e?.cardId&&c.dbfId===f?.identity.dbfId&&c.tier===f.printed.tier&&c.tier===x.tier&&e.tags?.CARDTYPE==='MINION';
 if(x.mode==='specified-pair')return x.outputs.includes(e?.cardId)&&e.tags?.CARDTYPE==='MINION'&&c?.cardId===e.cardId&&c.dbfId===f?.identity.dbfId;
 if(c.cardId!==e.cardId||c.dbfId!==f.identity.dbfId||!sameRaceList(c.races,f.printed.races)||e.tags.CARDTYPE!=='MINION')return false;
 if(x.cardId==='BG28_518'&&x.inputOnly)return matchesSelectedType(x.target.races,c.races);
 const allowed=x.majorityRaces??(x.cardId==='BG33_814'?x.races:[x.race]);
 const types=x.mode==='discover'&&Object.hasOwn(c,'effectiveRaces')?c.effectiveRaces:c.races;
 return (x.observeOfferTypes?Array.isArray(types):types?.some(r=>r==='ALL'||allowed.includes(r)))
 &&(x.cardId!=='BG33_814'||integer(c.tier)&&c.tier<=x.tier)&&(!tierSpell(x.cardId)||c.tier===f.printed.tier&&c.tier===x.tier);}
function previousCopiesRetained(b,a){return b.generatedAcquisition.rows.filter(r=>['PLAY','HAND'].includes(r.tags.ZONE))
 .every(old=>a.generatedAcquisition.rows.some(r=>r.id===old.id&&r.cardId===old.cardId&&r.tags.ZONE===old.tags.ZONE));}
function differentFromSelectedMinion(cardId,selection){
 return selection.cardId!=='BG28_518'||cardId!==selection.target.cardId;
}
function verifyGeneratedMerge(x,b,a,before,after,action,selectedArrival=null,observedCast=null){
 // The spell consumes a slot before generation. Reuse the same ordered
 // acquisition/merge receipt as Rally, with that actual departure removed
 // from the hand baseline; never masquerade it as a shop purchase.
 if(!integer(b.handMax)||a.handMax!==b.handMax)return false;
 const hand=(before.handCards||[]).filter(r=>r.id!==x.sourceEntityId),
  handBefore=hand.map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((a,b)=>a.id-b.id),
  e={owner:x.context.playerId,sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId,heroCardId:b.generatedAcquisition.heroCardId,
   requested:x.count??1,arrivals:x.arrivals??1,handMax:b.handMax,handBefore};
 const paired=x.mode==='specified-pair',result=require('./triple-reward').verifyGeneratedAcquisition(e,b,a,{...before,handCards:hand},after,
  {creatorIds:[x.sourceEntityId],receiptAction:paired?undefined:action,
   acceptCard:(r,row)=>differentFromSelectedMinion(row.cardId,x)&&(!selectedArrival||r.id===selectedArrival.entityId)
    &&(observedCast&&x.cardId!=='BG28_518'?!!row.definition:matchesRace(row,x)),
   selectedArrivals:selectedArrival?[selectedArrival]:[],matchEffectCause:observedCast,directMergeFromSetaside:true});
 if(!result.confirmed)return false;
 if(!paired){
  const held=a.hand.filter(r=>result.incomingIds.includes(r.id)&&!result.consumedIds.includes(r.id));
  recordArrivals(action,x,[...held,...result.merges.map(m=>({id:m.goldenId,cardId:m.goldenCardId}))],'merged-arrival');
  return true;
 }
 const rows=result.incomingIds.map(id=>a.generatedAcquisition.rows.find(r=>r.id===id));
 if(!recordPair(action,x,rows))return false;
 action.generatedAcquisitionReceipt={...result,status:'confirmed'};return true;
}
function recordArrivals(action,x,rows,stage='arrival'){
 action.minionAcquisitionReceipt={...action.minionAcquisitionReceipt,status:'confirmed',stage,
  sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId,outputStatus:'observed',actualGainConfirmed:rows.length>0,
  arrivals:rows.map(r=>{const types=r.definition?.races??recordsFor(x)[r.cardId]?.printed.races;
   return {entityId:r.id,cardId:r.cardId,...(Array.isArray(types)?{races:types.map(normalize)}:{})};})};
}
// A discovery may consume the board engines that already saw this spell.
// The triple receipt owns identity; the applied stat tags own inheritance.
function mergedSpellGrowth(action,before,after,expected){
 const receipt=action.generatedAcquisitionReceipt,b=before.minionAcquisitionProof,a=after.minionAcquisitionProof,
  arrival=a?.discoverResult?.arrival;
 if(action.minionAcquisitionReceipt?.stage!=='merged-arrival'||!arrival||!receipt?.consumedBoardCopies.length)return null;
 const group=receipt.merges.find(m=>m.consumedIds.includes(arrival.entityId)),
  consumed=new Set(receipt.consumedBoardCopies.map(r=>r.id));
 if(!group||!receipt.consumedBoardCopies.every(r=>group.consumedIds.includes(r.id)))return null;
 const byId=new Map(a.generatedAcquisition.rows.map(r=>[r.id,r])),golden=byId.get(group.goldenId),
  selected=byId.get(arrival.entityId),parts=group.consumedIds.map(id=>byId.get(id)),
  from=selected.zoneTransitions.find(z=>z.to==='HAND'&&z.line===arrival.arrivalLine),
  cast=from?.causes.find(f=>f.type==='PLAY'&&f.entityId===action.entityId&&f.cardId===action.cardId);
 if(!cast||cast.line<=b.watermark||golden?.tags.ZONE!=='HAND')return null;
 const checker=golden.zoneTransitions.find(z=>z.initial&&z.to==='HAND')?.causes.findLast(f=>f.cardId==='TB_BaconShop_CheckTriples');
 const records=recordsFor(selected.definition),normal=records[selected.cardId].printed,printedGolden=records[golden.cardId].printed,
  axes=[['ATK','attack'],['HEALTH','health']];
 if(!checker||parts.some(r=>r.cardId!==selected.cardId))return null;
 for(const [tag,axis] of axes){
  const observed=golden.tagSources[tag]?.acquisitionCast;
  if(observed?.frameId!==cast.frameId||observed.zone!=='HAND'||observed.leafFrameId!==checker.frameId
   ||!parts.every(r=>integer(r.tags[tag])&&r.tagSources[tag]?.channel==='PowerTaskList'
    &&r.tagSources[tag].line<r.tagSources.ZONE.line)
   ||golden.tags[tag]!==printedGolden[axis]+parts.reduce((n,r)=>n+r.tags[tag]-normal[axis],0))return null;
 }
 const recipients=[];
 for(const row of expected.recipients.filter(r=>consumed.has(r.entityId))){
  const part=byId.get(row.entityId),gain={entityId:row.entityId};
  for(const [tag,axis] of axes){
   gain[axis]=part.tags[tag]-row.before[axis];
   if(gain[axis]!==row[axis])return null;
   if(!gain[axis])continue;
   const observed=part.tagSources[tag],cause=observed?.acquisitionCast;
   if(cause?.frameId!==cast.frameId||cause.zone!=='PLAY'||observed.line>=arrival.arrivalLine)return null;
  }
  recipients.push(gain);
 }
 return {consumed,statInheritance:{goldenEntityId:golden.id,attack:golden.tags.ATK,health:golden.tags.HEALTH,
  consumedEntityIds:group.consumedIds,preMergeGrowth:recipients}};
}
function observedGeneratedCard(e,x,b,a){
 return differentFromSelectedMinion(e.cardId,x)&&!b.existingIds.includes(e.id)&&e.tags.CONTROLLER===x.context.playerId&&e.tags.ZONE==='HAND'
  &&e.tags.CREATOR===x.sourceEntityId&&e.tags.CREATOR_DBID===x.dbfId
  &&e.tagSnapshot?.complete===true&&e.tagSnapshot.channel==='PowerTaskList'&&e.tagSnapshot.line>b.watermark&&!Object.hasOwn(e.tagSnapshot,'hiddenAt')
  &&['CONTROLLER','ZONE','CARDTYPE','CREATOR','CREATOR_DBID'].every(k=>current.currentTag(e,k)&&e.tagSources[k]?.channel==='PowerTaskList'
   &&e.tagSources[k].line>b.watermark&&e.tagSources[k].line<=a.watermark);
}
function recordPair(action,x,rows){
 if(rows.length<x.arrivals||rows.length>x.count||new Set(rows.map(r=>r.cardId)).size!==rows.length)return false;
 const arriving=[...rows].sort((l,r)=>l.tagSources.CREATOR.line-r.tagSources.CREATOR.line);
 action.minionAcquisitionReceipt={status:'confirmed',sourceEntityId:x.sourceEntityId,
  arrivals:arriving.map(r=>({entityId:r.id,cardId:r.cardId})),scope:'observed created entities only; no projected sale or gold'};
 return true;
}
function closedSourceCasts(x,b,a){
 const p=b.castUse,q=a.castUse,mark=b.castFrames?.watermark,frames=a.castFrames?.frames;
 const afterMark=a.castFrames?.watermark;
 if(!p||!q||!integer(mark?.frameSequence)||!Array.isArray(frames)
  ||mark.streamId!==afterMark?.streamId||mark.epoch!==afterMark?.epoch)return null;
 return frames.filter(f=>f.frameId>mark.frameSequence&&['PLAY','POWER'].includes(f.type)
  &&f.entityId===x.sourceEntityId&&f.cardId===x.cardId&&f.owner===x.context.playerId
  &&f.channel==='PowerTaskList'&&f.line>p.line&&f.completed===true
  &&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line<=q.line);
}
function verifySubsidy(action,x,b,a,before,after){
 if(!a.subsidyCoins?.length||a.choice||a.discoverResult?.offer)return false;
 const closed=closedSourceCasts(x,b,a);
 if(!closed?.length)return false;
 const frames=closed.filter(f=>f.targetId===(x.target?.entityId??null)||!x.target&&f.targetId===0);
 const gained=a.subsidyCoins.filter(e=>observedGeneratedCard(e,x,b,a)&&e.zoneTransitions.some(z=>
  z.to==='HAND'&&z.cardId===e.cardId&&z.channel==='PowerTaskList'&&z.line>b.watermark&&z.line<=a.watermark
  &&frames.some(f=>z.line<=f.completedAtSource.line&&z.causes?.some(c=>c.frameId===f.frameId))));
 if(gained.length!==(x.expectedPrimaryCasts??1)||!previousCopiesRetained(b,a)
  ||!_reqHandKnownSpells().verifyHandUse(action,{context:x.context,
   sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId},b.castUse,a.castUse,before,after))return false;
 recordArrivals(action,x,gained,'subsidy-coin-arrival');
 action.minionAcquisitionReceipt.castConfirmed=true;
 return true;
}
function verifyInputPrefix(action,x,b,a,before,after){
 const receipt={status:'unobserved',stage:'cast',sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId,
  castConfirmed:false,selectionKnown:false,raceConfirmed:false,outputStatus:'unmodeled',outputReason:x.selectionUnknownReason,
  actualGainConfirmed:false,requested:x.requested,
  ...(x.cardId==='BG28_518'?{arrivalsMin:x.arrivalsMin,arrivalsMax:x.expectedPrimaryCasts??x.arrivalsMax}:{}),
  scope:'current source cast only; type selection, discovery opening and output remain unmodeled'};
 const hadChoiceReceipt=!!action.minionAcquisitionReceipt;
 action.minionAcquisitionReceipt={...receipt,...action.minionAcquisitionReceipt};
 const p=b.castUse,q=a.castUse,closed=closedSourceCasts(x,b,a);
 if(!closed)return false;
 const transitions=q.transitions.filter(t=>closed.some(f=>t.line<=f.completedAtSource.line
  &&t.causes?.some(c=>c.frameId===f.frameId&&c.entityId===f.entityId&&c.cardId===f.cardId)));
 // A source-bound server offer already proved the outer hand play.
 if(!hadChoiceReceipt&&!_reqHandKnownSpells().verifyHandUse(action,{context:x.context,sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId},
  p,{...q,transitions},before,after))return false;
 if(!hadChoiceReceipt)action.minionAcquisitionReceipt.status='confirmed-input-prefix';
 action.minionAcquisitionReceipt.castConfirmed=true;
 const observedCast=z=>closed.find(f=>z.line<=f.completedAtSource.line&&z.causes?.some(c=>c.frameId===f.frameId));
 if(x.mode==='discover'){
  if(!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(a.source.tags.ZONE))return false;
  const selected=a.discoverResult,arrival=selected?.arrival;
  if(hadChoiceReceipt&&arrival&&matchesDiscoverOffer(selected.offer,x,b)&&arrival.arrivalLine>b.watermark&&arrival.arrivalLine<=a.watermark){
   const gained=a.hand.find(r=>r.id===selected.selectedId&&r.cardId===arrival.cardId&&notEarnedGolden(r)
    &&observedGeneratedCard(r,x,b,a));
   if(gained&&previousCopiesRetained(b,a))recordArrivals(action,x,[gained]);
   else verifyGeneratedMerge(x,b,a,before,after,action,arrival,observedCast);
   if(action.minionAcquisitionReceipt.actualGainConfirmed)Object.assign(action.minionAcquisitionReceipt,{
    choiceId:selected.offer.id,selectedEntityId:selected.selectedId,
    scope:'observed cast, client choice and owned arrival; the type selection rule remains unknown',outputReason:null});
  }
  if(action.minionAcquisitionReceipt.actualGainConfirmed)return true;
  // An input-only cast can return control without a visible offer. A closed
  // source plus fresh applied options settles the input, without crediting a reward.
  return !selected?.offer&&!hadChoiceReceipt&&integer(b.recruitOptionRevision)
    &&integer(a.recruitOptionRevision)&&a.recruitOptionRevision>b.recruitOptionRevision;
 }
 if(x.mode==='generate'){
  const castFrame=z=>closed.find(f=>f.targetId===x.target.entityId&&z.line<=f.completedAtSource.line
    &&z.causes?.some(c=>c.frameId===f.frameId)),
   staged=chefStagedSettlement(x,b,a,after),
   gained=a.hand.filter(e=>matchesRace(e,x)&&observedGeneratedCard(e,x,b,a)
    &&a.generatedAcquisition.rows.find(r=>r.id===e.id)?.zoneTransitions?.some(z=>z.to==='HAND'
      &&z.cardId===e.cardId&&z.channel==='PowerTaskList'&&castFrame(z)));
  if(staged?.confirmed){
   if(!staged.hand.every(e=>matchesRace(e,x))||x.expectedPrimaryCasts!=null&&staged.hand.length!==x.expectedPrimaryCasts){
    action.minionAcquisitionReceipt.status='awaiting-source-owned-arrival';
    return false;
   }
   recordArrivals(action,x,staged.hand);
   action.minionAcquisitionReceipt.observedPrimaryCasts=staged.hand.length;
   delete action.minionAcquisitionReceipt.arrivalsMax;
  }else if(x.expectedPrimaryCasts!=null){
   action.minionAcquisitionReceipt.status='awaiting-source-owned-arrival';
   return false;
  }else if(!staged&&gained.length===1&&previousCopiesRetained(b,a)&&notEarnedGolden(gained[0]))recordArrivals(action,x,gained);
  else verifyGeneratedMerge(x,b,a,before,after,action,null,castFrame);
  if(action.minionAcquisitionReceipt.actualGainConfirmed){
   delete action.minionAcquisitionReceipt.outputReason;
   action.minionAcquisitionReceipt.scope='observed cast and source-owned acquisition; the type selection rule remains unknown';
  }else if(staged||x.knownRewardCardId===subsidyCoin){
   action.minionAcquisitionReceipt.status='awaiting-source-owned-arrival';
   return false;
  }
 }
 return true;
}
function discoverOfferBound(c,x,b){
 return c?.complete===true&&!c.conflict&&c.sourceEntityId===x.sourceEntityId&&c.source===x.cardId
  &&c.gameId===x.context.gameId&&c.turn===x.context.turn&&c.playerId===x.context.playerId
  &&(c.sourcePlayerId==null||c.sourcePlayerId===x.context.playerId)&&c.countMin===1&&c.countMax===1
  &&c.entities.length>0&&new Set(c.entities.map(e=>e.id)).size===c.entities.length
  &&c.entities.every(e=>integer(e.id)&&e.id>0&&!b.existingIds.includes(e.id));
}
function matchesDiscoverOffer(c,x,b){
 return discoverOfferBound(c,x,b)&&c.entities.every(e=>matchesRace(e,x));
}
function compatibleOfferRaces(offer,selection){
 const types=offer.entities.map(e=>e.definition?.effectiveRaces);
 const candidates=selection.observeOfferTypes&&types.every(Array.isArray)
  ?[...new Set(types.flat().filter(race=>race!=='ALL'))]
  :selection.majorityRaces??[selection.race];
 return candidates.filter(race=>race&&types.every(list=>list?.includes('ALL')||list?.includes(race)));
}
function verify(action,before,after){const x=action.minionAcquisitionExpected,b=before?.minionAcquisitionProof,a=after?.minionAcquisitionProof;
 delete action.minionAcquisitionReceipt;
 delete action.generatedAcquisitionReceipt;
 if(action.kind!=='play'||x?.schema!=='minion-acquisition/v1'||!configs[x.cardId]||x.cardId!==action.cardId||x.sourceEntityId!==action.entityId||(x.inputOnly
  ?!['BG28_518','BG28_521'].includes(x.cardId)||x.selectionKnown!==false||x.requested!==1||x.count!==null||x.arrivals!==null
  :x.cardId==='BG33_814'?![1,2,3].includes(x.count):x.count!==(configs[x.cardId].count??1))
  ||!b?.definitionsBound||!a?.definitionsBound||fingerprint(b.context)!==fingerprint(x.context)||fingerprint(a.context)!==fingerprint(x.context)
  ||!integer(b.watermark)||!integer(a.watermark)||a.watermark<b.watermark||!b.selection)return false;
 const {callbackBinding,growth,expectedPrimaryCasts,...selection}=x;
 if(fingerprint(selection)!==fingerprint(b.selection))return false;
 // The physical cast consumes its parameters. Its discarded entity need not
 // remain readable; the pre-input source binds the actual arriving tier/type.
 if(!sourceParametersMatch(b.source)||tierSpell(x.cardId)&&b.source.tags.TAG_SCRIPT_DATA_NUM_1!==x.tier)return false;
 for(const p of [b,a]){const s=p.source,t=s?.tags;if(s?.id!==action.entityId||s.cardId!==x.cardId||t.CONTROLLER!==x.context.playerId||!['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)
  ||['CONTROLLER','ZONE','CARDTYPE'].some(k=>!current.currentTag(s,k)))return false;}
 if(b.source.tags.ZONE!=='HAND'||b.choice)return false;
 if(verifySubsidy(action,x,b,a,before,after))return true;
 const selected=x.mode==='discover'?a.discoverResult:null;
 if(x.mode==='discover'){
  const c=a.choice??selected?.offer,offerLine=a.choice?a.choiceOfferLine:selected?.offerLine;
  const opened=discoverOfferBound(c,x,b)&&integer(offerLine)&&offerLine>b.watermark
   &&offerLine<=a.watermark&&!b.knownChoiceIds.includes(c.id)
   &&_reqHandKnownSpells().verifyHandUse(action,{context:x.context,
    sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId},b.castUse,a.castUse,before,after,()=>true);
  if(opened){
   const selectedId=a.choice?null:selected?.selectedId,compatibleOfferedRaces=compatibleOfferRaces(c,x);
   action.minionAcquisitionReceipt={status:selectedId==null?'confirmed-choice-opening':'confirmed-choice-selection',
    stage:selectedId==null?'choice':'selection',sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId,
    choiceId:c.id,choiceAwaitingSelection:!!a.choice,offeredEntityIds:c.entities.map(e=>e.id),
    offeredCardsObserved:c.entities.every(e=>e.tags.CARDTYPE==='MINION'),
    ...(compatibleOfferedRaces.length?{compatibleOfferedRaces}:{}),
    ...(compatibleOfferedRaces.length===1?{observedOfferRace:compatibleOfferedRaces[0]}:{}),
    ...(selectedId==null?{}:{selectedEntityId:selectedId,selectionConfirmed:true}),actualGainConfirmed:false};
  }
  if(a.choice||!x.inputOnly&&!opened)return false;
 }
 if(x.inputOnly)return verifyInputPrefix(action,x,b,a,before,after);
 if(!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(a.source.tags.ZONE))return false;
 if(x.mode==='discover'&&(!selected?.arrival||!matchesDiscoverOffer(selected.offer,x,b)
  ||selected.arrival.arrivalLine<=b.watermark||selected.arrival.arrivalLine>a.watermark))return false;
 if(x.cardId==='BG33_814'){
  if(after.gold!==before.gold||!Number.isFinite(before.gold)||[b,a].some(p=>p.source.tags.BACON_BOUNTY!==1||p.repeat?.status!=='known'||p.repeat.casts!==x.count
   ||fingerprint(p.repeat.sources)!==fingerprint(x.repeatSources)||p.repeatProof.sources.some(e=>e.silenced==null||e.dormant==null)))return false;
  if(x.repeatSources.some(s=>!_reqBountyRepeat().verify(s,b.repeatProof.sources.find(e=>e.id===s.entityId),a.repeatProof.sources.find(e=>e.id===s.entityId),x.context.playerId,x.count)))return false;
  const gained=a.hand.filter(e=>!b.existingIds.includes(e.id));
  const ordinary=previousCopiesRetained(b,a)&&gained.length>=x.arrivals&&gained.length<=x.arrivalsMax&&gained.every(e=>notEarnedGolden(e)&&matchesRace(e,x)&&e.tags.CONTROLLER===x.context.playerId&&e.tags.ZONE==='HAND'
   &&e.tags.CREATOR===action.entityId&&(e.tags.CREATOR_DBID==null||e.tags.CREATOR_DBID===x.dbfId)
   &&e.tagSnapshot?.complete===true&&e.tagSnapshot.channel==='PowerTaskList'&&e.tagSnapshot.line>b.watermark&&!Object.hasOwn(e.tagSnapshot,'hiddenAt')
   &&['CONTROLLER','ZONE','CARDTYPE','CREATOR'].every(k=>current.currentTag(e,k)&&e.tagSources[k]?.channel==='PowerTaskList'
    &&e.tagSources[k].line>b.watermark&&e.tagSources[k].line<=a.watermark));
  if(ordinary){recordArrivals(action,x,gained);return true;}
  return verifyGeneratedMerge(x,b,a,before,after,action);
 }
 const chef=chefStagedSettlement(x,b,a,after);
 if(chef&&!chef.confirmed&&expectedPrimaryCasts==null)return verifyGeneratedMerge(x,b,a,before,after,action);
 if(chef||expectedPrimaryCasts!=null){
  if(!chef?.confirmed||expectedPrimaryCasts!=null&&chef.hand.length!==expectedPrimaryCasts||!chef.hand.every(e=>matchesRace(e,x)))return false;
  recordArrivals(action,x,chef.hand);
  action.minionAcquisitionReceipt.observedPrimaryCasts=chef.hand.length;
  return true;
 }
 const gained=a.hand.filter(e=>(!selected||e.id===selected.selectedId)&&matchesRace(e,x)&&observedGeneratedCard(e,x,b,a));
 if((tierSpell(x.cardId)||x.mode==='specified-pair')&&(after.gold!==before.gold||!Number.isFinite(before.gold)||a.handMax!==x.handMax||b.handMax!==x.handMax
  ||!Array.isArray(after.handCards)||after.handCards.length>x.handMax))return false;
 if(x.mode==='specified-pair'){
  if(!_reqHandKnownSpells().verifyHandUse(action,{context:x.context,sourceEntityId:x.sourceEntityId,sourceCardId:x.cardId},
   b.castUse,a.castUse,before,after))return false;
  return previousCopiesRetained(b,a)&&gained.every(e=>e.tags.PREMIUM!==1)&&recordPair(action,x,gained)
   ||verifyGeneratedMerge(x,b,a,before,after,action);
 }
 const ordinary=previousCopiesRetained(b,a)&&gained.length===(x.arrivals??1)&&gained.every(notEarnedGolden);
 const merged=!ordinary&&verifyGeneratedMerge(x,b,a,before,after,action,selected?.arrival);
 if(ordinary)recordArrivals(action,x,gained);
 if(x.mode==='discover'&&(ordinary||merged))Object.assign(action.minionAcquisitionReceipt,{
  choiceId:selected?.offer.id??null,selectedEntityId:selected?.selectedId??null});
 return ordinary||merged;
}
module.exports={configs,tierProfile,definitionMatches,inspect,decorate,potential,selectorTypes,currentMajority,possibleMajorityRaces,unnamedAssetValue,arrivalCount,buildCandidates,validateAction,capture,verify,mergedSpellGrowth};
