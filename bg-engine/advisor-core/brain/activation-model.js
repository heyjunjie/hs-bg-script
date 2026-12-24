'use strict';
const _reqResourceGrowth = () => require('./resource-growth');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modUtil = require('node:util');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqPlayedDragonGrowth = () => require('./played-dragon-growth');
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');

// Forecast transitions for board Activate effects inside the bounded turn
// planner. Each step states its gold cost, the target it needs, how it edits
// the forecast (apply) and a conservative value for what the board score
// cannot see (cards in hand, next-turn gold). Deterministic effects stay
// non-terminal so the planner can compare "activate, then buy/play" with
// spending the same gold elsewhere. Random results end the branch.

const {activationProfile,activationRuntime,sewerActivationCardMatches}=require('../data/activated-effects');
const {tyraelParameters,tyraelTargetEligible}=require('./plan-commitment');
const plaguewalkerPortrait=require('./undead-sacrifice-models').plaguewalker;

const GENERATED='GENERATED_UNKNOWN';
const {randomSpellCastOpportunity}=require('./hero-resource-plan');
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:null;};
const attackOf=e=>num(e?.tags?.ATK)??num(e?.attack)??0;
const healthOf=e=>num(e?.tags?.HEALTH)??num(e?.health)??0;
const withStats=(e,attack,health,extraTags={})=>({...e,attack,health,tags:{...(e.tags||{}),ATK:attack,HEALTH:health,...extraTags}});
const buffed=(e,a,h)=>withStats(e,attackOf(e)+a,healthOf(e)+h);
const racesOf=(e,brain)=>{
 const r=brain.races?brain.races(e.cardId):null;
 return Array.isArray(r)?r:(brain.card?.(e.cardId)?.races||[]);
};
const generated=(source,kind,i,cardType,cardId=GENERATED)=>({id:`gen:${source}:${kind}:${i}`,cardId,generated:true,
 tags:{CARDTYPE:cardType,ZONE:'HAND'}});
// A crowded hand has an opportunity cost, but an available slot is still a
// resource. The turn planner compares that cost and replans after arrival.
const usefulRoom=node=>Math.max(0,(node.handMax??10)-node.hand.length);
// One activation per source per forecast line; the next real options list
// says whether the game allows another.
const once=(entityId,apply)=>(draft,node)=>{
 if(node.flags?.activated?.[entityId])return false;
 draft.flags={...draft.flags,activated:{...(draft.flags.activated||{}),[entityId]:true}};
 return apply?apply(draft,node):undefined;
};
function recordNativeStats(draft,sourceId,events,effectId='activation-native-stats'){
 draft.transitionEvents=[...(draft.transitionEvents||[]),...events.map(e=>({sourceId:String(e.sourceEntityId??sourceId),
  targetId:String(e.targetId),effectId,phase:'recruit',lifetime:e.lifetime??'permanent',attack:e.attack,health:e.health,
  ...(e.kind?{kind:e.kind}:{}),...(e.summoned?{kind:'summon',lifetime:'once',attack:0,health:0,
   summoned:e.summoned,spawnAttack:e.attack,spawnHealth:e.health}:{}),
  ...(e.temporaryStatKey?{temporaryStatKey:e.temporaryStatKey}:{}),uncertainty:'deterministic'}))];
}

// Friendly board targets, by forecast value of the edited board.
function friendlyTargetSteps({action,runtime,ctx,brain,edit,label,extra={},validateTarget=null,nativeStatMode=null,resolveStats=null}){
 return (action.targets||[]).filter(id=>id!==action.entityId).map(id=>ctx.board.find(e=>e.id===id)).filter(Boolean).flatMap(target=>{
  const edited=edit(target);if(!edited)return [];
  // The shared transition prices the primary together with payment and its
  // growth callbacks. A stat trade can be worthwhile after that settlement.
  return [{target:target.id,cost:runtime.cost,reason:`发动：${label(target)}`,
   apply:once(action.entityId,(draft,node)=>{
    // The target must still be on the forecast board, unchanged in identity.
    const current=draft.board.find(e=>e.id===target.id);
    if(!current||validateTarget&&!validateTarget(current,target))return false;
    const stats=resolveStats?resolveStats(current,draft):runtime;
    if(nativeStatMode&&!node.activationNativeSkip){
     const result=_reqSdkEndTurn().project(draft,draft.board.find(e=>e.id===action.entityId),{
      cards:brain.cards,random:node.activationNativeRandom,projectedOrder:true,
      primaryStats:{targetId:target.id,targetZone:'BOARD',mode:nativeStatMode,attack:stats.attack,health:stats.health}});
     if(result.status!=='modeled')return result;
     recordNativeStats(draft,action.entityId,result.events);
    }else draft.board=draft.board.map(e=>edited.board?.[e.id]?edited.patch(e,stats):e);
   }),...extra}];
 });
}
function tyraelSetTotals(target,runtime,ctx,cardFor){
 const layer=require('./undead-player-bonus').layerFor(target,ctx,cardFor);
 if(!layer.races?.some(race=>race==='UNDEAD'||race==='ALL'))return runtime;
 const globals=_reqGlobalInfoState().select(ctx);
 return {attack:runtime.attack+(layer.attack??globals?.UndeadAttackBonus??0),
  health:runtime.health+(layer.health??globals?.UndeadHealthBonus??0)};
}

// Sewer may only use a server-offered, friendly, other Murloc in PLAY.
// Missing tribe evidence blocks prediction; contradictory evidence blocks it
// even when one source says Murloc. A dual tribe's primary race may differ.
function sewerMurloc(entity,brain,playerId){
 const normalize=require('../data/current-static-races').normalize;
 const tags=entity?.tags;
 if(!Number.isSafeInteger(playerId)||playerId<=0||!entity?.cardId
   ||tags?.CONTROLLER!==playerId||tags.ZONE!=='PLAY'||tags.CARDTYPE!=='MINION')return false;
 const card=brain.card?.(entity.cardId);
 let catalog=null;
 if(card){
  if(card.id!==entity.cardId||card.type!=='Minion'||card.set!=='Battlegrounds')return false;
  if(Object.hasOwn(card,'races')){
   if(!Array.isArray(card.races)||card.races.some(r=>typeof r!=='string'))return false;
   catalog=card.races.map(normalize);
  }
  if(Object.hasOwn(card,'race')){
   if(typeof card.race!=='string'||(catalog&&!catalog.includes(card.race)))return false;
   if(!catalog)catalog=[card.race];
  }
 }
 const primary=normalize(tags.CARDRACE),subset=tags.BACON_SUBSET_MURLOC;
 if(tags.CARDRACE!=null&&typeof primary!=='string')return false;
 if(subset!=null&&subset!==0&&subset!==1)return false;
 const hasMurloc=r=>r==='MURLOC'||r==='ALL';
 const live=hasMurloc(primary)||subset===1;
 const printed=catalog?.some(hasMurloc);
 if(catalog){
  if(!printed||primary!=null&&!catalog.includes(primary)&&!catalog.includes('ALL'))return false;
 }
 if(subset===0&&(live||printed))return false;
 return live||printed===true;
}
const sameRuntime=(a,b)=>!!a&&!!b&&['cost','attack','health'].every(k=>a[k]===b[k]);
const uniqueBoardEntity=(ctx,id)=>{
 const matches=ctx.board?.filter(e=>e.id===id)||[];
 return matches.length===1?matches[0]:null;
};
function sewerSourceValid(source,ctx,brain,cardId,runtime,playerId=ctx.playerId){
 return source?.cardId===cardId&&sewerActivationCardMatches(brain.card?.(cardId),cardId)
  &&sewerMurloc(source,brain,playerId)&&source.tags.SILENCED!==1
  &&source.tags.DORMANT!==1&&source.tags.EXHAUSTED!==1
  &&sameRuntime(activationRuntime(source),runtime);
}
function sewerSteps({action,entity,runtime,ctx,brain}){
 const sourceId=action.entityId,cardId=entity?.cardId,playerId=ctx.playerId;
 if(action.kind!=='activate'||entity?.id!==sourceId||action.cardId&&action.cardId!==cardId
   ||!sewerSourceValid(entity,ctx,brain,cardId,runtime)
   ||!sewerSourceValid(uniqueBoardEntity(ctx,sourceId),ctx,brain,cardId,runtime))return [];
 const eligible=(state,id,targetCardId,owner=state.playerId)=>{
  if(id===sourceId)return false;
  const target=uniqueBoardEntity(state,id);
  return !!target&&(!targetCardId||target.cardId===targetCardId)
   &&sewerMurloc(target,brain,owner)
   &&Number.isSafeInteger(target.tags.ATK)&&target.tags.ATK>=0
   &&Number.isSafeInteger(target.tags.HEALTH)&&target.tags.HEALTH>0
   &&Number.isSafeInteger(target.tags.ATK+runtime.attack)
   &&Number.isSafeInteger(target.tags.HEALTH+runtime.health);
 };
 const offered=Array.isArray(action.targets)?action.targets:[];
 const targets=[...new Set(offered)].filter(id=>eligible(ctx,id));
 const steps=friendlyTargetSteps({action:{...action,targets},runtime,ctx,brain,
  nativeStatMode:'add',
  edit:t=>({board:{[t.id]:true},patch:e=>buffed(e,runtime.attack,runtime.health)}),
  label:t=>`使${brain.card?.(t.cardId)?.name||t.cardId}获得+${runtime.attack}/+${runtime.health}`,
  extra:brain.experiment?.yearSewerKeywordBoundary!==false
   ?{terminal:true,modelBoundary:'sewer-extra-keyword-requires-fresh-state'}:{}});
 return steps.map(step=>{
  const targetCardId=uniqueBoardEntity(ctx,step.target).cardId,apply=step.apply;
  return {...step,apply:(draft,node)=>{
   // Validate before once() writes flags. Neither the comparison switch nor
   // a stale forecast can bypass the offered IDs, ownership or observed slots.
   if(action.entityId!==sourceId||action.cardId&&action.cardId!==cardId
     ||!Array.isArray(action.targets)||!action.targets.includes(step.target)
     ||![node,draft].every(state=>{
      // The existing transition adapter omits playerId from its draft. Bind
      // the owner proven at generation; a present conflicting owner fails.
      const owner=state.playerId===undefined?playerId:state.playerId;
      return sewerSourceValid(uniqueBoardEntity(state,sourceId),state,brain,cardId,runtime,owner)
       &&eligible(state,step.target,targetCardId,owner);
     }))return false;
   return apply(draft,node);
  }};
 });
}

function stepsFor({action,entity,ctx,brain,discardTargets}){
 const profile=activationProfile(action.cardId||entity?.cardId);
 if(!profile||!profile.executionReady)return [];
 const runtime=profile.kind==='set-friendly-stats'?tyraelParameters(entity):activationRuntime(entity,profile);
 if(!runtime||!Number.isFinite(runtime.cost))return [];
 const name=e=>brain.card?.(e.cardId)?.name||e.cardId;
 const src=action.entityId;
 switch(profile.kind){
 case 'replay-battlecry':return require('./battlecry-resource').steps({action,entity,runtime,ctx,brain});
 case 'empower-next-magnetic':{
  const c=brain.card?.(entity.cardId),plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
  const repeats=entity.cardId.endsWith('_G')?3:2;
  if(c?.type!=='Minion'||c.set!=='Battlegrounds'
   ||plain(c.text)!==`圣盾。发动（{0}）：在本回合中，对本随从的下一个磁力吸附额外触发${repeats===3?'2次':'一次'}。`
   ||entity.tags.SILENCED||entity.tags.DORMANT
   ||!ctx.hand.some(e=>e.tags?.MAGNETIC===1||e.tags?.MODULAR===1))return [];
  return [{target:null,cost:runtime.cost,utility:0,reason:'发动复映无人机：比较本轮下一次磁力吸附的额外收益',
   apply:once(src,draft=>{draft.flags={...draft.flags,magneticEmpowers:{...draft.flags.magneticEmpowers,[src]:{cardId:entity.cardId,repeats}}};})}];
 }
 case 'discard-for-deity':{
  const c=brain.card?.(entity.cardId),plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,''),
   slots=_reqDataCurrentScriptSlots();
  if(c?.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!=='发动（{2}）：弃掉一张牌以使你的神明获得+{0}/+{1}。'
   ||!require('./deity-state').deityReady(ctx.deity)||[1,2].some((slot,i)=>entity.tags?.['TAG_SCRIPT_DATA_NUM_'+slot]!==[runtime.attack,runtime.health][i])
   ||(Object.hasOwn(entity.tags||{},'INTERACTABLE_OBJECT_COST')
    ?!_reqDataCurrentVisibleState().currentTag(entity,'INTERACTABLE_OBJECT_COST')||entity.tags.INTERACTABLE_OBJECT_COST!==runtime.cost
    :slots.read(entity,3).value!==runtime.cost))return [];
  return discardTargets(profile,runtime).map(best=>({target:best.target,handEntity:best.target,cost:runtime.cost,
   ...(Number.isFinite(best.discardRetentionValue)?{discardRetentionValue:best.discardRetentionValue,discardRetentionForState:best.discardRetentionForState}:{}),
   ...(best.discardDependencies?{discardDependencies:best.discardDependencies}:{}),
   reason:best.reason,utility:best.utility,apply:once(src,(draft,node)=>{
    if(!require('./deity-state').deityReady(draft.deity))return false;
    if(!node.activationNativeSkip){
     const result=_reqSdkEndTurn().project(draft,draft.board.find(e=>e.id===src),{
      cards:brain.cards,random:node.activationNativeRandom,projectedOrder:true,primaryDeity:{attack:runtime.attack,health:runtime.health}});
     if(result.status!=='modeled')return result;
     recordNativeStats(draft,src,result.events,'discard-activate-deity');return;
    }
    draft.deity={...draft.deity,attack:draft.deity.attack+runtime.attack,health:draft.deity.health+runtime.health};
    draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:String(src),targetId:`player:${draft.deity.playerEntityId}:deity`,
     effectId:'discard-activate-deity',phase:'recruit',lifetime:'permanent',attack:runtime.attack,health:runtime.health,
     benefit:runtime.attack+runtime.health,uncertainty:'deterministic'}];
   })}));
 }
 case 'buff-friendly-minion':
  if(profile.requiresObservedParameters)return sewerSteps({action,entity,runtime,ctx,brain});
  return friendlyTargetSteps({action,runtime,ctx,brain,
   nativeStatMode:'add',
   edit:t=>({board:{[t.id]:true},patch:e=>buffed(e,runtime.attack,runtime.health)}),
   label:t=>`使${name(t)}获得+${runtime.attack}/+${runtime.health}`,
   extra:profile.randomExtraKeyword&&brain.experiment?.yearSewerKeywordBoundary!==false
    ?{terminal:true,modelBoundary:'sewer-extra-keyword-requires-fresh-state'}:{}});
 case 'set-friendly-stats':
  return friendlyTargetSteps({action,runtime,ctx,brain,
    nativeStatMode:'set',
    resolveStats:(target,node)=>tyraelSetTotals(target,runtime,node,id=>brain.card(id)),
    edit:t=>tyraelTargetEligible(t,runtime)
     ?{board:{[t.id]:true},patch:(e,stats)=>({...withStats(e,stats.attack,stats.health,{DAMAGE:0}),
       damage:0,maxHealth:stats.health,maxAttack:stats.attack})}:null,
    validateTarget:(current,initial)=>current?.cardId===initial.cardId
      &&current.tags?.CONTROLLER===initial.tags?.CONTROLLER&&tyraelTargetEligible(current,runtime),
   label:t=>`把${name(t)}的属性值变为${runtime.attack}/${runtime.health}`});
 case 'bait-tavern-card': {
  return (action.targets||[]).flatMap(target=>{
   const expected=baitBinding(ctx,{...action,target},id=>brain.card(id));if(!expected)return [];
   const offer=ctx.shop.find(e=>e.id===target);
   return [{target,cost:expected.source.cost,terminal:true,baitActivationExpected:expected,
    reason:`发动：替换${name(offer)}为鱼饵，比较最左野兽的实际攻击、奋战与亡语收益`,
    utility:-Math.max(0,brain.purchaseAssessment(offer,ctx,0)?.value||0),
    apply:once(src,(draft,node)=>{
     if(node.activationNativeSkip)return;
     const binding=baitBinding(draft,{...action,target},id=>brain.card(id));
     if(!binding)return false;
     const result=_reqSdkEndTurn().project(draft,draft.board.find(e=>e.id===binding.attacker.entityId),{
      cards:brain.cards,random:node.activationNativeRandom,projectedOrder:true,
      primaryBait:{golden:binding.baitCardId==='BG36_205_G',targetId:target}});
     if(result.status!=='modeled')return result;
     recordNativeStats(draft,src,result.events,'lionfish-native-recruit-attack');
    })}];
  });
 }
 case 'sacrifice-undead': {
  return (action.targets||[]).flatMap(target=>{
   const expected=sacrificeBinding(ctx,{...action,target},id=>brain.card(id));if(!expected)return [];
   return [{target,cost:runtime.cost,terminal:true,sacrificeExpected:expected,
    reason:`发动：复生并消灭${name(ctx.board.find(e=>e.id===target))}，按实际亡语与复生比较收益`,
    apply:once(src,(draft,node)=>{
     if(node.activationNativeSkip)return;
     const result=_reqSdkEndTurn().project(draft,draft.board.find(e=>e.id===src),{cards:brain.cards,
      random:node.activationNativeRandom,projectedOrder:true,primarySacrifice:{targetId:target,attack:runtime.attack,health:runtime.health,
       portraitSources:plaguewalkerPortrait.inspect(node,node.board.find(e=>e.id===target),id=>brain.card(id))}});
     if(result.status!=='modeled')return result;
     recordNativeStats(draft,src,result.events,'sacrifice-native');
    })}];
  });
 }
 case 'generate-tavern-spell': case 'generate-aberration': case 'grow-tavern-spells':
 case 'discard-for-blood-gems': {
  const count=profile.kind==='discard-for-blood-gems'?runtime.amount:profile.kind==='grow-tavern-spells'?0:runtime.amount;
  const cardType=profile.kind==='generate-aberration'?'MINION':'BATTLEGROUND_SPELL';
  const cardId=profile.kind==='discard-for-blood-gems'?'BG20_GEM':GENERATED;
  return discardTargets(profile,runtime).map(best=>({target:best.target,cost:runtime.cost,handEntity:best.target,
   ...(Number.isFinite(best.discardRetentionValue)?{discardRetentionValue:best.discardRetentionValue,discardRetentionForState:best.discardRetentionForState}:{}),
   ...(best.discardDependencies?{discardDependencies:best.discardDependencies}:{}),
   reason:best.reason,utility:best.utility-(best.terminalResourceRewardValue??0),
   ...(best.discardResourcePrimary?{discardResourcePrimary:best.discardResourcePrimary}:{}),
   ...(best.investment?{investment:best.investment,modelBoundary:best.modelBoundary}:{}),
   terminal:!!best.terminal||profile.kind==='generate-tavern-spell'||profile.kind==='generate-aberration',
   apply:once(src,(draft,node)=>{
    if(count>0&&profile.kind!=='generate-aberration'){
     const discarded=node.hand.find(e=>e.id===best.target);
     const joint=_reqResourceGrowth().discardShrineCapacity(node,discarded,count,brain.cards);
     if(joint){draft.flags={...draft.flags,discardPrimarySharesSlots:joint};return;}
    }
    const room=Math.max(0,(draft.handMax??10)-draft.hand.length);
    for(let i=0;i<Math.min(count,room);i++){
     const row=generated(src,profile.kind,i,cardType,cardId);
     if(profile.kind==='discard-for-blood-gems'){
      row.projectionOnly=true;row.resourceSourceId=src;row.resourceFamily='discard-gem';
      row.tags={...row.tags,CONTROLLER:node.playerId,CARDTYPE:'SPELL'};
     }
     draft.hand.push(row);
    }
   })}));
 }
 case 'discover-tavern-spell': case 'generate-random-minion': case 'generate-known-spells':
 case 'generate-blood-gems': {
  const count=runtime.amount;
  const cardType=profile.kind==='generate-random-minion'?'MINION':'BATTLEGROUND_SPELL';
  const cardId=profile.kind==='generate-known-spells'?runtime.spellCardId:profile.kind==='generate-blood-gems'?'BG20_GEM':GENERATED;
  // Value per card: a random tribal minion is roughly a free 3-gold buy of
  // unknown quality; discovered/known spells and gems are bounded by what
  // the board already rewards. Blood gems that do not fit in hand are cast
  // on the leftmost minion (+1/+1 each).
  const each=profile.kind==='generate-random-minion'?0.45:profile.kind==='generate-blood-gems'?0.15
   :profile.kind==='generate-known-spells'?0.3:0.55;
  // 手牌位不足时鲜血宝石会溢出到随从身上。只有当前强度被真实观测到，
  // 溢出量才是精确值；强度未知（bloodGemStats=null）时只能给出印刷下限，
  // 此时分支必须止于观测边界：不能让后续步骤建立在一个假精确的加成上。
  const gemStrengthKnown=Number.isSafeInteger(ctx.bloodGemStats?.attack)&&Number.isSafeInteger(ctx.bloodGemStats?.health);
  const gemOverflowExpected=profile.kind==='generate-blood-gems'
   &&Array.isArray(ctx.hand)&&count>Math.max(0,(ctx.handMax??10)-ctx.hand.length);
  const gemLowerBoundOnly=gemOverflowExpected&&!gemStrengthKnown;
  return [{target:null,cost:runtime.cost,reason:`发动：获取${count}张${profile.kind==='generate-random-minion'?'随机随从':profile.kind==='generate-blood-gems'?'鲜血宝石':'法术牌'}`,
   terminal:profile.kind==='discover-tavern-spell'||profile.kind==='generate-random-minion'||gemLowerBoundOnly,
   ...(gemLowerBoundOnly?{modelBoundary:{kind:'blood-gem-overflow-lower-bound',basis:'printed-floor',
     observation:'current-gem-strength-unobserved',gems:count}}:{}),
   utility:each*Math.min(count,usefulRoom(ctx)),
   utilityForState:node=>each*Math.min(count,usefulRoom(node)),
   apply:once(src,(draft)=>{
    const room=Math.max(0,(draft.handMax??10)-draft.hand.length);
    if(room<=0&&profile.kind!=='generate-blood-gems')return false;
    for(let i=0;i<Math.min(count,room);i++){
     if(profile.kind==='generate-blood-gems'){
      // A hand blood gem is an ordinary SPELL owned by the activating player.
      // Without both tags the arrival receipt cannot count it and the later gem
      // cast cannot bind it (inspectBloodGemSource requires CARDTYPE 'SPELL').
      const gem=generated(src,profile.kind,i,'SPELL',cardId);
      gem.tags.CONTROLLER=Number.isSafeInteger(ctx.playerId)?ctx.playerId:null;
      draft.hand.push(gem);
     }else draft.hand.push(generated(src,profile.kind,i,cardType,cardId));
    }
    const overflow=count-Math.max(0,room);
    if(profile.kind==='generate-blood-gems'&&overflow>0&&draft.board.length){
     // Overflow gems are cast with the CURRENT observed gem strength, the same
     // number the hand-gem path spends. 只有"当前强度"被真实观测到（attack/health
     // 都是安全整数）时，溢出加成才是精确值。观测缺失时不能用印刷的 +1/+1 冒充
     // 已知强度——那会把一个下限当成精确收益，并让预测实体看起来像实到实体。
     const gem=draft.bloodGemStats??ctx.bloodGemStats,
      known=Number.isSafeInteger(gem?.attack)&&Number.isSafeInteger(gem?.health),
      gemAttack=known?gem.attack:1,
      gemHealth=known?gem.health:1;
     draft.board=draft.board.map((e,i)=>i===0?buffed(e,overflow*gemAttack,overflow*gemHealth):e);
     if(!known)draft.flags={...draft.flags,
      bloodGemStrengthObservationRequired:{reason:'blood-gem-strength-unobserved',lowerBound:{attack:gemAttack,health:gemHealth},
        gems:overflow,basis:'printed-floor-not-current-strength'}};
    }
   })}];
 }
 case 'coins-next-turn': {
  if(!Number.isSafeInteger(runtime.amount)||runtime.amount<=0)return [];
  return [{target:null,cost:runtime.cost,reason:`发动：下回合获得${runtime.amount}枚铸币`,utility:0,apply:once(src)}];
 }
 case 'cast-random-spells':
  return [{target:null,cost:runtime.cost,reason:`发动：随机施放${runtime.amount}个酒馆法术`,
   utility:randomSpellCastOpportunity(runtime.amount),terminal:true,apply:once(src)}];
 // recruit-candidates uses tavern-steal's current stock orders through the
 // same full transition and SDK callbacks; this arithmetic fallback cannot
 // choose a tied card, fabricate ownership or impose a seven-card cap.
 case 'steal-tavern-minion':return [];
 case 'upgrade-deathrattle': {
  const fixed = require('../data/minion-mechanisms.json').rules[entity.cardId];
  const card = brain.card?.(entity.cardId);
  if (card?.dbfId !== fixed?.dbfId || card?.text !== fixed?.sourceText) return [];
  return [{target:null,cost:runtime.cost,reason:'发动：提升本随从的亡语',apply:once(src,(draft,node)=>{
   const source = node.board.find(e=>e.id===src&&e.cardId===profile.cardId);
   if (source?.tags.INTERACTABLE_OBJECT!==1||source.tags.SILENCED||source.tags.DORMANT) return false;
   const current = activationRuntime(source,profile);
   if (current?.cost!==runtime.cost) return false;
   const attack=current.attack+profile.attack,health=current.health+profile.health;
   draft.board=draft.board.map(e=>e.id!==src?e:{...e,scriptDataNum1:attack,scriptDataNum2:health,
    scriptDataNum3:current.attack,scriptDataNum4:current.health,
    tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health,
     TAG_SCRIPT_DATA_NUM_3:current.attack,TAG_SCRIPT_DATA_NUM_4:current.health,INTERACTABLE_OBJECT:0}});
  })}];
 }
 case 'buff-next-purchase':
  // Gains the bought minion's stats (twice for golden). Consumed by the buy.
  return [{target:null,cost:runtime.cost,reason:`发动：本随从获得本回合下一次购买随从的${runtime.amount===2?'双倍':''}属性值`,
   apply:once(src,draft=>{draft.flags={...draft.flags,nextPurchaseStats:appendNextPurchase(draft.flags?.nextPurchaseStats,
    {source:src,sourceCardId:action.cardId||entity?.cardId,multiplier:runtime.amount})};})}];
 case 'buff-tavern-minions':
  return [{target:null,cost:runtime.cost,reason:`发动：酒馆随从获得+${runtime.attack}/+${runtime.health}，再随机获得嘲讽、圣盾或风怒（只预测保证属性）`,
   apply:once(src,(draft,node)=>{
    if(!draft.shop.some(e=>e.tags?.CARDTYPE==='MINION'))return false;
    if(!node.activationNativeSkip){
     const result=_reqSdkEndTurn().project(draft,draft.board.find(e=>e.id===src),{
      cards:brain.cards,random:node.activationNativeRandom,projectedOrder:true,
      primaryStatSequence:draft.shop.filter(e=>e.tags.CARDTYPE==='MINION').map(e=>({targetId:e.id,targetZone:'SHOP',attack:runtime.attack,health:runtime.health}))});
     if(result.status!=='modeled')return result;
     recordNativeStats(draft,src,result.events,'tavern-activate-stats');
    }else draft.shop=draft.shop.map(e=>e.tags?.CARDTYPE==='MINION'?buffed(e,runtime.attack,runtime.health):e);
    draft.flags={...draft.flags,tavernBuffed:true};
   })}];
 case 'demons-consume-tavern':
  // Current source/meal/modifier binding and all complete outcomes belong to
  // consume-activation's shared SDK path, not a second greedy formula.
  return [];
 default: return [];
 }
}

// A minion purchase gives its stats to the activated Living Cell, not the buy.
const pendingNextPurchases=pending=>pending?.sources??(pending?[pending]:[]);
function appendNextPurchase(pending,entry){
 // Re-observing the same activation must not duplicate its pending effect.
 const sources=[...pendingNextPurchases(pending).filter(p=>p.source!==entry.source),entry].sort((a,b)=>a.source-b.source);
 return {...sources[0],...(sources.length>1?{sources}:{})};
}
function applyNextPurchase(draft,shopEntityId,copyGains=null){
 const pending=draft.flags?.nextPurchaseStats;if(!pending)return;
 const bought=draft.hand.find(e=>e.id===shopEntityId&&e.tags?.CARDTYPE==='MINION');
 if(!bought)return;
 const events=[];
 draft.board=draft.board.map(e=>{const source=pendingNextPurchases(pending).find(p=>e.id===p.source
  &&(!p.sourceCardId||e.cardId===p.sourceCardId));
  const gain=copyGains?.find(g=>g.entityId===e.id);
  if(!source)return e;
  const attack=gain?.attack??attackOf(bought)*source.multiplier,health=gain?.health??healthOf(bought)*source.multiplier;
  events.push({sourceId:String(e.id),targetId:String(e.id),effectId:'next-purchase-copy:'+shopEntityId,
   phase:'recruit',lifetime:'permanent',attack,health,benefit:attack+health,uncertainty:'deterministic'});
  return buffed(e,attack,health);});
 draft.transitionEvents=[...(draft.transitionEvents||[]),...events];
 draft.flags={...draft.flags,nextPurchaseStats:null};
}

function purchaseCopyExpectation(ctx,entityId,cardFor){
 const pending=pendingNextPurchases(ctx.flags?.nextPurchaseStats),p=(ctx.shop||[]).find(e=>e.id===entityId),t=p?.tags,
  integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
 if(!pending.length||t?.CARDTYPE!=='MINION'||t.ZONE!=='PLAY'||t.CONTROLLER!==ctx.botPlayerId
  ||![t.ATK,t.HEALTH].every(integer)||!t.HEALTH)return null;
 const sources=[];
 for(const entry of pending){
  const source=(ctx.board||[]).find(e=>e.id===entry.source&&e.cardId===entry.sourceCardId);
  if(!source)continue; // A sold recipient cannot receive the queued effect.
  const c=cardFor(source.cardId),s=source.tags,multiplier=source.cardId==='BG36_180'?1:source.cardId==='BG36_180_G'?2:null;
  if(!multiplier||entry.multiplier!==multiplier||c?.type!=='Minion'||c.set!=='Battlegrounds'
   ||plain(c.text)!==`发动（{0}）：获得你在本回合中购买的下一个随从的${multiplier===2?'双倍':''}属性值。`
   ||s.CONTROLLER!==ctx.playerId||s.ZONE!=='PLAY'||s.CARDTYPE!=='MINION'||s.SILENCED||s.DORMANT
   ||![s.ATK,s.HEALTH].every(integer)||!s.HEALTH)return null;
  sources.push({entityId:source.id,cardId:source.cardId,multiplier,before:{attack:s.ATK,health:s.HEALTH},
   attack:t.ATK*multiplier,health:t.HEALTH*multiplier});
 }
 return sources.length?{scope:'current-next-purchase-primary-floor',owner:ctx.playerId,
  purchase:{entityId,cardId:p.cardId,shopOwner:ctx.botPlayerId,attack:t.ATK,health:t.HEALTH},sources}:null;
}
function purchaseCopyStillValid(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),expected=action.purchaseCopyExpected;
 if(!ctx||action.kind!=='buy'||action.entityId!==expected?.purchase?.entityId||action.cardId!==expected.purchase.cardId)return false;
 ctx.flags={nextPurchaseStats:{sources:expected.sources.map(s=>({source:s.entityId,sourceCardId:s.cardId,multiplier:s.multiplier}))}};
 return _modUtil.isDeepStrictEqual(expected,purchaseCopyExpectation(ctx,action.entityId,cardFor));
}
function verifyPurchaseCopy(action,before,after){
 const e=action.purchaseCopyExpected,a=before?.entity,b=after?.entity,p=e?.purchase;
 const acquired=b?.id===a?.id&&b?.cardId===a?.cardId&&b?.zone==='HAND'&&b?.controller===e?.owner,
  triple=action.tripleExpected,merged=triple?.stage==='acquisition'&&triple.source.id===p?.entityId
   &&triple.source.cardId===p?.cardId&&triple.playerId===e?.owner&&before?.tripleRows&&after?.tripleRows
   &&require('./triple-reward').verifyTripleAcquisition(triple,before.tripleRows,after.tripleRows)==='confirmed';
 return e?.scope==='current-next-purchase-primary-floor'&&action.kind==='buy'&&action.entityId===p.entityId&&action.cardId===p.cardId
  &&a?.id===p.entityId&&a.cardId===p.cardId&&a.zone==='PLAY'&&a.controller===p.shopOwner
  &&a.attack===p.attack&&a.health===p.health&&(acquired||merged)
  &&e.sources.length>0&&e.sources.every(s=>{
   const x=before.purchaseCopySources?.find(x=>x?.id===s.entityId),y=after.purchaseCopySources?.find(x=>x?.id===s.entityId);
   return x?.cardId===s.cardId&&y?.cardId===s.cardId&&[x,y].every(v=>v.controller===e.owner&&v.zone==='PLAY'&&v.cardType==='MINION')
    &&x.attack===s.before.attack&&x.health===s.before.health&&y.attack>=x.attack+s.attack&&y.health>=x.health+s.health;
  });
}

function sacrificeBinding(node,action,cardFor){
 const source=node.board.find(e=>e.id===action.entityId&&e.cardId===action.cardId),target=node.board.find(e=>e.id===action.target),
  ids={BG36_511:132322,BG36_511_G:132323},card=source&&cardFor(source.cardId),current=_reqDataCurrentVisibleState(),
  slots=_reqDataCurrentScriptSlots(),activity=require('../data/current-activity'),plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),
  text='发动（{0}）：使一个不同的友方亡灵获得复生，然后消灭该亡灵以获得+{1}/+{2}。';
 if(!source||!target||source.id===target.id||card?.dbfId!==ids[source.cardId]||card.type!=='Minion'||card.set!=='Battlegrounds'||plain(card.text)!==text
  ||![source,target].every(e=>current.visible(e,{zones:['PLAY']})&&e.tags.CONTROLLER===node.playerId&&e.tags.CARDTYPE==='MINION')
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false||activity.read(target,'DORMANT').value!==false)return null;
 const pair=[1,2,3].map(n=>slots.read(source,n).value),[cost,attack,health]=pair,races=require('../data/current-effective-races').read(target,node,cardFor),
  rendered=text.replaceAll('{0}',String(cost)).replaceAll('{1}',String(attack)).replaceAll('{2}',String(health));
 if(!pair.every(n=>Number.isSafeInteger(n)&&n>=0)||!races?.races.some(r=>r==='UNDEAD'||r==='ALL')
  ||source.tags.INTERACTABLE_OBJECT_COST!=null&&source.tags.INTERACTABLE_OBJECT_COST!==cost
  ||[source.tags.CARDTEXT,source.cardText].some(t=>t!=null&&![text,rendered].includes(plain(t))))return null;
 const portraitSources=plaguewalkerPortrait.inspect(node,target,cardFor);
 return {schema:'native-sacrifice/v1',source:{entityId:source.id,cardId:source.cardId,owner:node.playerId,cost,attack,health},
  target:{entityId:target.id,cardId:target.cardId},context:_reqSpellRuntimeContext().stamp(node),generatedTargetsAttributed:false,
  ...(portraitSources.length?{portraitSources}:{})};
}
function validateSacrifice(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 return !!ctx&&_modUtil.isDeepStrictEqual(action.sacrificeExpected,sacrificeBinding(ctx,action,cardFor));
}
function baitBinding(node,action,cardFor){
 const source=node.board.find(e=>e.id===action.entityId&&e.cardId===action.cardId),target=node.shop?.find(e=>e.id===action.target),
  ids={BG36_201:132794,BG36_201_G:132795},c=source&&cardFor(source.cardId),
  fixed=require('../data/card-catalog.json').records[source?.cardId],runtime=source&&activationRuntime(source,activationProfile(source.cardId));
 if(!source||!target||c?.dbfId!==ids[source.cardId]||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==fixed?.printed.templateText||source.tags.CONTROLLER!==node.playerId||source.tags.SILENCED||source.tags.DORMANT
  ||target.tags.CONTROLLER!==node.botPlayerId||target.tags.ZONE!=='PLAY'
  ||!['MINION','SPELL','BATTLEGROUND_SPELL'].includes(target.tags.CARDTYPE)||!Number.isFinite(runtime?.cost))return null;
 let attacker=null;
 for(const e of node.board){
  if(e.tags.DORMANT===1)continue;
  const types=require('../data/current-effective-races').read(e,node,cardFor);if(!types)return null;
  if(types.races.some(r=>r==='BEAST'||r==='ALL')){attacker=e;break;}
 }
 // CANT_ATTACK is set on unforced recruit-phase units. The offered
 // Lionfish ability instructs the selected Beast to make a forced strike.
 if(!attacker||!Number.isFinite(attacker.tags.ATK)||attacker.tags.ATK<=0)return null;
 const rallyGift=require('./rally-minion-resource').charismaBinding(attacker,node.playerId,cardFor);
 return {schema:'native-bait-activation/v1',context:_reqSpellRuntimeContext().stamp(node),
  source:{entityId:source.id,cardId:source.cardId,cost:runtime.cost,owner:node.playerId},
  target:{entityId:target.id,cardId:target.cardId,owner:node.botPlayerId,type:target.tags.CARDTYPE},
  attacker:{entityId:attacker.id,cardId:attacker.cardId,...(rallyGift?{rallyGift}:{})},
  baitCardId:source.cardId.endsWith('_G')?'BG36_205_G':'BG36_205'};
}
function nativeStatAction(node,action){
 const source=node.board.find(e=>e.id===action?.entityId&&e.cardId===action.cardId),profile=activationProfile(source?.cardId);
 if(action?.kind!=='activate')return false;
 if(['buff-friendly-minion','set-friendly-stats','buff-tavern-minions','discard-for-deity','sacrifice-undead','bait-tavern-card'].includes(profile?.kind))return true;
 const expected=action.bloodGemPayoutExpected;
 // Enumerate the same whole transition when a bound payment allocation can
 // leave generated Gems overflowing. The selected allocation, not this outer
 // admission, owns the actual count and native overflow application.
 return ['BG36_370','BG36_370_G'].includes(source?.cardId)&&profile?.kind==='generate-blood-gems'
  &&action.activation?.kind===profile.kind&&expected?.schemaVersion===1
  &&expected.sourceEntityId===source.id&&expected.sourceCardId===source.cardId&&expected.owner===node.playerId
  &&expected.cost===action.activation.cost&&expected.count===action.activation.amount
  &&_modUtil.isDeepStrictEqual(expected.context,_reqSpellRuntimeContext().stamp(node))
  &&(expected.overflow>0||expected.paymentCapacityDependent===true);
}
function completeNative(node,candidate,options,transition,spending){
 const sdk=_reqSdkEndTurn(),frames=_reqPlayedDragonGrowth(),sourceId=candidate.action.entityId,
  orderUnknown=!!(spending.expected?.triggered&&spending.recipients.length&&spending.expected.primaryStatActivation),
  // Payment and the activation run in one transition. A second enumerator
  // for paid growth would restart the activation's unresolved choice.
  r=sdk.enumerate(node,sourceId,{forecastBudget:options.forecastBudget,completeTransition:(ctx,random)=>{
   try{return transition({...ctx,activationNativeRandom:random},{...candidate,activationNativeBound:true,
    playedDragonBound:true,playedDragonRandom:random,
    spendNativeBound:true,spendNativeRandom:random,spendNativeFirst:orderUnknown?sdk.pickProjected([true,false],random,{probabilityKnown:false}):false});}
   catch(error){if(!error.sdkBoundary)throw error;return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}
    :{status:'observation-boundary',reason:error.message};}
  }});
 if(r.status!=='enumerated'){
  const result=transition({...node,activationNativeSkip:true},{...candidate,activationNativeBound:true,
   playedDragonBound:true,playedDragonSkip:true,spendNativeBound:true,spendNativeSkip:true});
  return result.nextState?{...result,status:'observation_boundary',
   reasons:[r.reason??r.reasons?.[0]??'activation-native-outcomes-unobserved',...(result.reasons||[])]}:result;
 }
 const results=r.worlds.map(w=>w.result),outcomes=results.flatMap(r=>r.admissibleOutcomes?.outcomes??[r.nextState]),
  bait=candidate.action.baitActivationExpected,
  profile=activationProfile(candidate.action.cardId),includeShop=profile?.kind==='buff-tavern-minions'||!!bait,
  frameOptions={includeShop,currentDamage:true},
  knownIds=[...node.board,...node.hand,...(includeShop?node.shop:[])].map(e=>e.id).filter(n=>Number.isSafeInteger(n)&&n>0&&n!==bait?.target.entityId),
  terminalObservation=results.some(r=>r.status==='observation_boundary'),minimum=terminalObservation||includeShop,
  goldSpent=results[0].goldSpendGrowth?.before,
  spentBefore=Number.isSafeInteger(goldSpent)?{GoldSpentThisGame:goldSpent}:null,
  questOutcomes=outcomes.map(state=>require('./quest-growth-models').statQuestReceipt.describe(node,state,id=>options.cards?.getCard?.(id,false))),
  questChanges=questOutcomes[0]&&questOutcomes.every(change=>_modUtil.isDeepStrictEqual(change,questOutcomes[0]))?questOutcomes[0]:null,
  expected={schema:'activation-native-stats/v1',context:_reqSpellRuntimeContext().stamp(node),knownIds,...frameOptions,
   ...(questChanges?{questChanges}:{}),
   ...(spentBefore?{nativeEntryGlobalsBefore:spentBefore,
    nativeEntryGlobalsOutcomes:outcomes.map(state=>frames.entryGlobals(state,Object.keys(spentBefore)))}:{}),
   before:frames.frame(node,knownIds,null,frameOptions),outcomes:outcomes.map(s=>frames.frame(s,knownIds,null,frameOptions)),
   minimum,...(candidate.action.sacrificeExpected?{boardSizes:outcomes.map(s=>s.board.length),rebornOutcomes:outcomes.map(s=>{
    const born=s.board.filter(e=>e.rebornFromEntityId===candidate.action.target);
    return frames.frame(s,born.map(e=>e.id)).map(row=>({...row,
     ...(born.find(e=>e.id===row.id)?.retainedFromEntityId?{retainedAttributes:true}:{})}));
   })}:{}),
   scope:candidate.action.sacrificeExpected?'known-surviving-and-removed-entities; new-identities-unattributed':minimum?'known-activation-prefix':'represented-full-transition',
   sourceOrderObserved:false,sourceOrderMode:orderUnknown?'represented-unobserved-orders':'single-primary-native-order',generatedTargetsAttributed:false,probabilityKnown:false};
 return {...results[0],activationNativeStatsExpected:expected,admissibleOutcomes:{scope:'admissible-not-probabilistic',
  completeTransitions:true,terminalObservation,expectedCount:outcomes.length,outcomes,
  source:{scope:'activation-native-stats',entityId:sourceId,cardId:candidate.action.cardId,
   expectedDigest:require('node:crypto').createHash('sha256').update(JSON.stringify(expected)).digest('hex'),
   sourceOrderObserved:false,sourceOrderMode:expected.sourceOrderMode,probabilityKnown:false,actualGainConfirmed:false}}};
}
function verifyNativeStats(action,before,after){
 const e=action.activationNativeStatsExpected,a=before.activationNativeStats,b=after.activationNativeStats,
  frames=_reqPlayedDragonGrowth(),equal=_modUtil.isDeepStrictEqual;
 if(!a||!b||!equal(a.context,e.context)||!equal(b.context,e.context)||!frames.matches(e.before,a.frame)
  ||e.nativeEntryGlobalsBefore&&!equal(e.nativeEntryGlobalsBefore,a.nativeEntryGlobals)
  ||e.heroResourcesBefore&&!equal(e.heroResourcesBefore,a.heroResources)
  ||!e.outcomes.some((f,i)=>frames.matches(f,b.frame,{minimum:e.minimum})&&(!e.boardSizes||b.boardSize===e.boardSizes[i])
   &&(!e.nativeEntryGlobalsOutcomes||equal(e.nativeEntryGlobalsOutcomes[i],b.nativeEntryGlobals))
   &&(!e.heroResourceOutcomes||equal(e.heroResourceOutcomes[i],b.heroResources))))return false;
 const sacrifice=action.sacrificeExpected,
  portraitArrival=sacrifice?.portraitSources?.length
   ?observeSacrificePortrait(sacrifice,e,before.sacrificeIdentity,after.sacrificeIdentity):null,
  reborn=portraitArrival?portraitArrival.reborn
   :sacrifice?observeSacrificeIdentity(action,before.sacrificeIdentity,after.sacrificeIdentity):null;
 if(portraitArrival&&before.gold-after.gold!==sacrifice.source.cost)return false;
 action.activationNativeStatsReceipt={status:e.scope,sourceOrderObserved:e.sourceOrderObserved,sourceOrderMode:e.sourceOrderMode,generatedTargetsAttributed:false,
  ...(e.heroResourcesBefore?{heroResources:{before:a.heroResources,after:b.heroResources,scope:'observed hero life and armor terminal state; individual damage pulses not independently attributed'}}:{}),
  ...(reborn?{reborn}:{}),...(portraitArrival?{portraitArrival}:{}),probabilityKnown:false,trainingLabel:false};
 return reborn?.status!=='awaiting-source-frame'&&(!portraitArrival||portraitArrival.status==='confirmed');
}
function captureSacrificeIdentity(state,action,cardFor,read){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),ledger=state.parser?.lifeResourceLedger?.();if(!ctx||!ledger)return null;
 const rows=_reqPlayedDragonGrowth().frame(ctx,ctx.board.map(e=>e.id),read),
  expected=action.sacrificeExpected,hasPortrait=!!expected?.portraitSources?.length;
 if(hasPortrait&&!rows.some(row=>row.id===expected.target.entityId))rows.push({id:expected.target.entityId});
 const identity=require('../life-resource-events').captureIdentityFrames(state,rows,ledger);
 if(hasPortrait)identity.portraitInventory={...require('./activation-spell-payout').captureArrivalInventory(state),
  portrait:plaguewalkerPortrait.capture(state,cardFor),
  rebornBirths:require('../life-resource-events').captureRebornBirths(state,ctx.board,expected.target.entityId,expected.target.cardId),
  generatedAcquisition:require('./triple-reward').captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx.heroCardId})};
 return identity;
}
function observeSacrificePortrait(expected,stats,before,after){
 const p=before?.portraitInventory,q=after?.portraitInventory,
  count=Number.isSafeInteger(p?.handMax)?Math.min(expected.portraitSources.length,Math.max(0,p.handMax-p.hand.length)):null,
  {source,target}=expected,a=before?.watermark,b=after?.watermark,
  result={status:'unobserved',expected:count,arrivals:[]};
 if(count===null||!q||!a||!b||before.lost||after.lost||a.streamId!==b.streamId||a.epoch!==b.epoch)return result;
 const roots=after.frames.filter(f=>f.frameId>a.frameSequence&&f.completed&&f.channel==='PowerTaskList'&&f.type==='POWER'
  &&f.entityId===source.entityId&&f.cardId===source.cardId&&f.owner===source.owner&&f.targetId===target.entityId);
 const transitions=after.bodies.find(e=>e.id===target.entityId)?.transitions??[];
 for(const root of roots){
  // For this activation the client can leave the presentation PLAY frame
  // open after the rules POWER closes. Use its recorded ancestry to bind the
  // action, then require the death, actual birth and hand arrival in POWER.
  const outer=root.parents.find(f=>f.frameId>a.frameSequence&&f.type==='PLAY'&&f.channel===root.channel
    &&f.entityId===source.entityId&&f.cardId===source.cardId&&f.owner===source.owner&&f.targetId===target.entityId),
   death=transitions.find(t=>t.cardId===target.cardId&&!t.initial&&t.from==='PLAY'&&t.to==='GRAVEYARD'
   &&t.channel==='PowerTaskList'&&t.line>root.line&&t.line<=root.completedAtSource.line
   &&t.causes?.some(f=>f.frameId===root.frameId));
  if(!outer||!death)continue;
  const arrivals=plaguewalkerPortrait.attributedHandArrivals(expected,p,{...q,identity:after},outer,root,death);
  if(arrivals.length!==count)continue;
  const bodies=after.bodies.filter(body=>body.owner===source.owner&&body.zone==='PLAY'&&body.cardId===target.cardId
   &&!before.entityIds.includes(body.id)&&body.created?.complete===true&&body.created.channel===root.channel
   &&body.created.line>=death.line&&body.created.line<=root.completedAtSource.line
   &&q.rebornBirths.some(birth=>birth.id===body.id&&birth.rebornLine>=death.line&&birth.rebornLine<=root.completedAtSource.line)
   &&body.transitions.some(t=>t.initial&&t.to==='PLAY'&&t.line>=body.created.line&&t.line<=root.completedAtSource.line
    &&t.causes?.at(-1)?.frameId===root.frameId));
  const matches=_reqPlayedDragonGrowth().matches;
  const outcome=stats.rebornOutcomes?.find(rows=>rows.length===bodies.length&&rows.every(row=>
   bodies.filter(body=>matches([row],[{...body,id:row.id}])).length===1));
  if(!outcome)continue;
  const reborn={status:'confirmed-source-linked-reborn',entities:bodies.map(body=>({
   fromEntityId:target.entityId,entityId:body.id,cardId:body.cardId})),
   attributeScope:'current-observed-native-result; lifetime-unverified',trainingLabel:false};
  return {status:'confirmed',expected:count,arrivals,reborn,
   ...(count===0?{scope:'closed sacrifice with no hand capacity'}:{})};
 }
 return result;
}
function observeSacrificeIdentity(action,before,after){
 const expected=action.activationNativeStatsExpected,source=action.sacrificeExpected,fail=reason=>({status:'unattributed',reason,trainingLabel:false}),
  a=before?.watermark,b=after?.watermark;
 if(!a||!b||a.streamId!==b.streamId||a.epoch!==b.epoch)return fail('identity-stream-unobserved');
 const isRoot=f=>f.frameId>a.frameSequence&&f.channel==='PowerTaskList'&&['POWER','PLAY'].includes(f.type)
  &&f.entityId===source.source.entityId&&f.cardId===source.source.cardId&&f.owner===source.source.owner&&f.targetId===source.target.entityId;
 if(after.open.some(isRoot))return {status:'awaiting-source-frame',trainingLabel:false};
 const roots=after.frames.filter(f=>f.frameId>a.frameSequence&&f.completed&&f.channel==='PowerTaskList'
  &&['POWER','PLAY'].includes(f.type)&&f.entityId===source.source.entityId&&f.cardId===source.source.cardId
  &&f.owner===source.source.owner&&f.targetId===source.target.entityId),
  frames=after.frames.filter(f=>f.frameId>a.frameSequence&&f.completed&&f.channel==='PowerTaskList'&&f.triggerKeyword==='REBORN'
   &&f.entityId===source.target.entityId&&f.cardId===source.target.cardId
   &&f.parents.some(p=>roots.some(r=>r.frameId===p.frameId)));
 if(!frames.length)return fail('completed-source-linked-reborn-frame-unobserved');
 const bodies=after.bodies.filter(row=>!before.entityIds.includes(row.id)&&row.owner===source.source.owner&&row.created?.complete===true
  &&row.created.channel==='PowerTaskList'&&row.created.cardId===row.cardId&&row.transitions.some(t=>{
   const leaf=t.causes?.at(-1);return t.channel==='PowerTaskList'&&t.to==='PLAY'&&leaf?.triggerKeyword==='REBORN'
    &&frames.some(f=>f.frameId===leaf.frameId&&t.line>=f.line&&t.line<=f.completedAtSource.line);
  })),matches=_reqPlayedDragonGrowth().matches,
  outcome=expected.rebornOutcomes?.find(rows=>rows.length>0&&rows.length===bodies.length&&rows.every(row=>
   bodies.filter(body=>body.cardId===row.cardId&&matches([row],[{...body,id:row.id}])).length===1));
 if(!outcome)return {status:'source-linked-reborn-attributes-unconfirmed',entityIds:bodies.map(r=>r.id),trainingLabel:false};
 return {status:'confirmed-source-linked-reborn',entities:outcome.map(row=>({fromEntityId:source.target.entityId,
  entityId:bodies.find(body=>body.cardId===row.cardId&&matches([row],[{...body,id:row.id}])).id,cardId:row.cardId,
  ...(row.retainedAttributes?{retainedAttributes:true}:{})})),
  attributeScope:'current-observed-native-result; lifetime-unverified',trainingLabel:false};
}
// Discard gems use the same source-attributed hand inventory receipt as other
// spell payouts. Other simultaneous arrivals (such as Portrait) are verified
// by their own existing effect, rather than standing in for a missing gem.
const QUALITY_TEXT='<b>发动（{2}）：</b>弃一张牌。在本局对战中，你的酒馆法术使随从额外获得+{0}/+{1}。';
const qualityIds={BG36_300:132136,BG36_300_G:132137};
function spellQualityExpected(ctx,action,cardFor){
 const context=_reqSpellRuntimeContext().stamp(ctx),source=ctx.board?.find(e=>e.id===action.entityId&&e.cardId===action.cardId),
  target=ctx.hand?.find(e=>e.id===action.target),c=source&&cardFor(source.cardId),slots=_reqDataCurrentScriptSlots(),
  attack=source&&slots.read(source,1).value,health=source&&slots.read(source,2).value,
  cost=source?.tags.INTERACTABLE_OBJECT_COST??(source&&slots.read(source,3).value),integer=n=>Number.isSafeInteger(n)&&n>=0,
  activity=require('../data/current-activity'),current=_reqDataCurrentVisibleState(),plain=s=>String(s).replace(/<[^>]*>|\s/g,'');
 if(!context||!qualityIds[source?.cardId]||c?.id!==source.cardId||c.dbfId!==qualityIds[source.cardId]
  ||c.set!=='Battlegrounds'||c.type!=='Minion'||c.text!==QUALITY_TEXT
  ||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='MINION'
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||source.tags.EXHAUSTED!==0||!current.currentTag(source,'EXHAUSTED')||ctx.flags?.activated?.[source.id]
  ||source.tags.INTERACTABLE_OBJECT_COST!=null&&!current.currentTag(source,'INTERACTABLE_OBJECT_COST')
  ||target?.tags.CONTROLLER!==ctx.playerId||target.tags.ZONE!=='HAND'||![attack,health,cost].every(integer)
  ||action.activation?.kind!=='grow-tavern-spells'||action.activation.cost!==cost)return null;
 const rendered=QUALITY_TEXT.replace(/\{(\d+)\}/g,(_,n)=>[attack,health,cost][n]);
 if([source.tags.CARDTEXT,source.cardText].some(t=>t!=null&&![QUALITY_TEXT,rendered].some(s=>plain(t)===plain(s))))return null;
 return {context,sourceEntityId:source.id,sourceCardId:source.cardId,targetEntityId:target.id,targetCardId:target.cardId,
  cost,attack,health,scope:'additive tavern-spell quality before discard and its callbacks'};
}
function bindSpellQualityCandidate(candidate,ctx,cardFor){
 const expected=spellQualityExpected(ctx,candidate.action,cardFor);if(!expected)return null;
 const bind=node=>{const action=candidate.actionForState?candidate.actionForState(node):candidate.action;
  const current=action&&spellQualityExpected(node,action,cardFor);return current?{...action,spellQualityActivationExpected:current}:null;};
 return {...candidate,action:{...candidate.action,spellQualityActivationExpected:expected},actionForState:bind,
  validate:node=>!!bind(node)&&(!candidate.validate||candidate.validate(node))};
}
function projectSpellQuality(node,draft,action,cardFor){
 if(!action?.spellQualityActivationExpected)return;
 const e=spellQualityExpected(node,action,cardFor);
 if(!e||!_modUtil.isDeepStrictEqual(e,action.spellQualityActivationExpected))return;
 const discarded=node.hand.find(row=>row.id===e.targetEntityId),
  selfCast=_reqResourceGrowth().discardSelfCastPrimary(discarded,cardFor);
 const projectedDiscard=projectKnownSpellQuality(draft,{TavernSpellAttackBuff:e.attack,TavernSpellHealthBuff:e.health},
  cardFor,selfCast?discarded:null);
 draft.transitionEvents=[...(draft.transitionEvents||[]),{kind:'activate-tavern-spell-quality',sourceId:String(e.sourceEntityId),
  effectId:'discard-tavern-spell-quality',phase:'recruit',lifetime:'permanent',attack:e.attack,health:e.health,
  uncertainty:'current observed parameters',receipt:'unobserved'}];
 return projectedDiscard;
}
function projectKnownSpellQuality(draft,delta,cardFor,discardedSpell=null){
 const known=_reqGlobalInfoState().select(draft);
 for(const [key,value]of Object.entries(delta))if(value&&Number.isSafeInteger(known?.[key]))
  draft.globalInfo={...draft.globalInfo,[key]:known[key]+value};
 return _reqTavernSpellPrimary().projectQualityChange(draft,delta,cardFor,discardedSpell);
}
function currentSpellQuality(ctx,cardFor){
 const globals=ctx&&_reqGlobalInfoState().select(ctx),slots=_reqDataCurrentScriptSlots();
 return {quality:{TavernSpellAttackBuff:globals?.TavernSpellAttackBuff??null,TavernSpellHealthBuff:globals?.TavernSpellHealthBuff??null},
  hand:(ctx?.hand||[]).filter(e=>e.cardId!=='BG28_885'&&_reqTavernSpellPrimary().spellQualityRule(ctx,e,cardFor))
   .map(e=>({entityId:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,slots:[1,2,3,4].map(n=>slots.read(e,n).value)}))};
}
function captureSpellQuality(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),ledger=state.parser?.lifeResourceLedger?.(),
  target=state.entities.get(action.target),
  selfCast=action.resourceGrowthExpected?.castSources?.some(({source})=>source.family==='tavern-spell-primary'&&source.entityId===action.target);
 return {context:_reqSpellRuntimeContext().observedStamp(state),line:state.parser?.lineNumber,
  streamId:ledger?.streamId,epoch:ledger?.epoch,lost:ledger?.lost,openFrameIds:ledger?.frames.map(f=>f.frameId),
  expected:ctx&&spellQualityExpected(ctx,action,cardFor),transitions:structuredClone(target?.zoneTransitions||[]),
  ...(selfCast?{discardedSlotSources:[1,2].map(slot=>target?.tagSources?.['TAG_SCRIPT_DATA_NUM_'+slot])}:{}),
  ...currentSpellQuality(ctx,cardFor)};
}
function verifyDiscardedSpellQuality(action,source,before,after,oldSource,newSource){
 const e=action.spellQualityActivationExpected,p=before.spellQualityProof,q=after.spellQualityProof,
  slots=_reqDataCurrentScriptSlots(),old=[1,2].map(slot=>slots.captured(oldSource,slot)),
  next=[1,2].map(slot=>slots.captured(newSource,slot));
 if(!p||!q||!old.every(Number.isSafeInteger))return false;
 const discarded=q.transitions.find(t=>t.cardId===e.targetCardId&&t.from==='HAND'&&t.channel==='PowerTaskList'
  &&t.causes?.some(f=>f.type==='POWER'&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
   &&f.owner===e.context.playerId&&f.targetId===e.targetEntityId&&f.line>p.line&&!q.openFrameIds?.includes(f.frameId)));
 if(!discarded)return false;
 for(const [i,gain]of [e.attack,e.health].entries()){
  const tag=q.discardedSlotSources?.[i];
  if(next[i]!==old[i]+gain||next[i]!==[source.attack,source.health][i]
   ||gain&&!(tag?.channel==='PowerTaskList'&&tag.cardId===e.targetCardId&&tag.line>p.line&&tag.line<discarded.line))return false;
 }
 return _reqTavernSpellPrimary().verifyPrimarySpellSource(source,oldSource,newSource,old);
}
function validateSpellQuality(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 return !!ctx&&!!action.spellQualityActivationExpected&&_modUtil.isDeepStrictEqual(
  spellQualityExpected(ctx,action,cardFor),action.spellQualityActivationExpected);
}
function verifySpellQuality(action,before,after){
 const e=action.spellQualityActivationExpected,p=before.spellQualityProof,q=after.spellQualityProof,equal=_modUtil.isDeepStrictEqual,
  a=before.entity,b=after.entity,old=before.targetEntity,next=after.targetEntity;
 if(!e||!equal(p?.expected,e)||!equal(e.context,p.context)||!equal(e.context,q?.context)
  ||p.lost||q.lost||typeof p.streamId!=='string'||p.streamId!==q.streamId||p.epoch!==q.epoch||!(q.line>p.line)
  ||before.gold-e.cost!==after.gold||[a,b].some(s=>s?.id!==e.sourceEntityId||s.cardId!==e.sourceCardId||s.controller!==e.context.playerId||s.zone!=='PLAY')
  ||old?.id!==e.targetEntityId||old.cardId!==e.targetCardId||old.controller!==e.context.playerId||old.zone!=='HAND'
  ||next?.id!==old.id||next.cardId!==old.cardId||next.controller!==old.controller||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(next.zone)
  ||!q.transitions.some(t=>t.cardId===e.targetCardId&&t.from==='HAND'&&!t.initial&&t.channel==='PowerTaskList'
   &&t.line>p.line&&t.line<=q.line&&t.causes?.some(f=>['PLAY','POWER'].includes(f.type)&&f.entityId===e.sourceEntityId
    &&f.cardId===e.sourceCardId&&f.owner===e.context.playerId&&f.channel==='PowerTaskList'&&f.line>p.line
    &&f.line<=t.line&&!q.openFrameIds?.includes(f.frameId))))return false;
 const {observations,contradicted,applied}=spellQualityApplication(e,p,q);
 action.spellQualityActivationReceipt={status:contradicted?'unobserved':'confirmed',currentUseConfirmed:true,
  attack:e.attack,health:e.health,applicationStatus:applied?'observed':observations.length?'partial-observed':'rule-inferred-unobserved',actualGainConfirmed:applied,observations,
  scope:'closed current discard use; quality application independently observed'};
 return !contradicted;
}
function spellQualityApplication(e,p,q){
 const observations=[];
 for(const [key,delta]of Object.entries({TavernSpellAttackBuff:e.attack,TavernSpellHealthBuff:e.health}))
  if(delta&&Number.isSafeInteger(p.quality[key])&&Number.isSafeInteger(q.quality[key]))
   observations.push({kind:'player-quality',axis:key==='TavernSpellAttackBuff'?'attack':'health',key,before:p.quality[key],after:q.quality[key],delta});
 for(const held of p.hand){
  const current=q.hand.find(s=>s.entityId===held.entityId&&s.cardId===held.cardId&&s.owner===held.owner&&s.zone===held.zone);if(!current)continue;
  const pairs=['BG36_883','BG31_886'].includes(held.cardId)?[0,2]:[0];
  for(const offset of pairs)for(const [axis,delta]of [[0,e.attack],[1,e.health]]){
   const n=offset+axis;
   if(delta&&Number.isSafeInteger(held.slots[n])&&Number.isSafeInteger(current.slots[n]))
    observations.push({kind:'held-spell-quality',axis:axis===0?'attack':'health',entityId:held.entityId,slot:n+1,before:held.slots[n],after:current.slots[n],delta});
  }
 }
 const contradicted=observations.some(o=>o.after<o.before+o.delta),
  applied=!contradicted&&['attack','health'].every(axis=>Number.isSafeInteger(e[axis])&&(!e[axis]||observations.some(o=>o.axis===axis&&o.after>=o.before+o.delta)));
 return {observations,contradicted,applied};
}
function verifyDiscardGems(action,before,after){
 const a=before.entity,b=after.entity,p=before.discardGemInventory,q=after.discardGemInventory,
  activation=action.activation??p?.activation,
  amount=a?.scriptData?.TAG_SCRIPT_DATA_NUM_1,cost=a?.interactableCost??a?.scriptData?.TAG_SCRIPT_DATA_NUM_2??p?.activation?.cost,
  integer=n=>Number.isSafeInteger(n)&&n>=0;
 if(!p||!q||!['BG28_582','BG28_582_G'].includes(action.cardId)||!integer(amount)||!integer(cost)
  ||activation?.amount!==amount||activation.cost!==cost||!integer(p.handMax)
  ||a.id!==action.entityId||a.cardId!==action.cardId||a.cardType!=='MINION'||a.zone!=='PLAY'
  ||b?.id!==a.id||b.cardId!==a.cardId||b.controller!==a.controller||b.zone!=='PLAY')return false;
 const inventory=require('./activation-spell-payout'),old=new Set(before.handCards.map(e=>e.id)),
  joint=action.resourceGrowthExpected?.jointDiscardCapacity,
  exhausted=a.currentNumbers?.EXHAUSTED===0&&b.currentNumbers?.EXHAUSTED===1,
  root=joint||!exhausted?inventory.closedDiscardPower(p,q):null,
  discarded=after.targetEntity;
 // In the current client the activation button can close without an EXHAUSTED write.
 if(!exhausted&&(!root||p.interactable?.value!==1||q.interactable?.value!==0||q.interactable.line<=p.watermark
  ||discarded?.id!==action.target||discarded.controller!==a.controller
  ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(discarded.zone)
  ||!q.targetMoves.some(event=>!event.initial&&event.from==='HAND'&&event.to===discarded.zone
    &&event.cardId===discarded.cardId&&event.channel==='PowerTaskList'
    &&event.causes?.some(cause=>cause.frameId===root.frameId))))return false;
 const arrivals=_reqResourceGrowth().primaryDiscardArrivalCount(action,before,after,Math.min(amount,Math.max(0,p.handMax-before.handCards.length+1))),
  expected={owner:a.controller,sourceEntityId:a.id,generatedCardId:'BG20_GEM',
   handBefore:p.hand.map(inventory.handRow).sort((a,b)=>a.id-b.id),
   arrivals};
 if(arrivals===null||joint&&!root)return false;
 return inventory.verifyArrivals(expected,p,q,before,{...after,
  handCards:after.handCards.filter(e=>old.has(e.id)||e.cardId==='BG20_GEM')},{removedEntityId:action.target,
  ...(root?{acceptCreator:(row,raw)=>row.creator===a.id&&inventory.discardPowerOwnsArrival(root,raw)}:{})});
}
module.exports={stepsFor,applyNextPurchase,appendNextPurchase,purchaseCopyExpectation,purchaseCopyStillValid,verifyPurchaseCopy,verifyDiscardGems,
 nativeStatAction,baitBinding,completeNative,verifyNativeStats,sacrificeBinding,validateSacrifice,captureSacrificeIdentity,
 spellQualityExpected,bindSpellQualityCandidate,projectSpellQuality,projectKnownSpellQuality,spellQualityApplication,currentSpellQuality,captureSpellQuality,validateSpellQuality,verifySpellQuality,verifyDiscardedSpellQuality,
 attackOf,healthOf,GENERATED,randomSpellCastOpportunity};
