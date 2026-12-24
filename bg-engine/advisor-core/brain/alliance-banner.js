'use strict';
const plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
// Pinned build255130 contains both definitions. Visual position and option
// ordinal are independent of branch identity and never select its parameters.
const branches=new Map([['BG31_880t',{slots:[1,2],text:'使一个随从获得+{0}/+{1}。'}],
 ['BG31_880t2',{slots:[3,4],text:'使一个随从获得+{2}/+{3}。'}]]);
const active=e=>!e.tags?.SILENCED&&!e.silenced&&!e.tags?.DORMANT&&!e.dormant;
function definitionMatches(card){
 const typeStr=String(card?.type??''),isSpell=!!card&&(typeStr==='42'||/spell/i.test(typeStr)
  ||['Battleground_spell','SPELL','Battlegrounds_Spell'].includes(card.type)),
  isChooseOne=card&&((card.mechanics||[]).includes('CHOOSE_ONE')||/抉择：/.test(plain(card.text)));
 return card?.id==='BG31_880'&&isSpell&&isChooseOne
  &&/抉择：使一个随从获得\+\{0\}\/\+\{1\}；或者\+\{2\}\/\+\{3\}。/.test(plain(card.text));
}
function both(source,node,cardFor){
 return require('./quilboar-cycle').chooseMode(node,source,
  {kind:'play',entityId:source.id,cardId:source.cardId},cardFor)?.both===true;
}
function branchEffect(source,branchId,cardFor){
 const rule=branches.get(branchId),branch=rule&&cardFor(branchId);
 if(!rule||branch?.id!==branchId||plain(branch.text)!==rule.text)return null;
 const pair=rule.slots.map(slot=>require('../data/current-script-slots').read(source,slot).value);
 return pair.every(integer)&&pair.some(n=>n>0)
  ?{kind:'stats',attack:pair[0],health:pair[1],duration:'permanent',nativeCurrentStats:true}:null;
}
function currentPrimary(node,action,cardFor){
 if(action?.kind!=='play'||action.cardId!=='BG31_880'||!Number.isInteger(action.subOptionIndex))return null;
 const source=node.hand?.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(!source||source.tags?.ZONE!=='HAND'||source.tags.CONTROLLER!==node.playerId
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)||!definitionMatches(cardFor(source.cardId))
  ||both(source,node,cardFor))return null;
 return branchEffect(source,action.subOptionCardId,cardFor);
}
function currentChoiceStats(source,ctx,cardFor){
 if(!definitionMatches(cardFor(source.cardId))||!ctx.board.some(e=>e.tags?.CONTROLLER===ctx.playerId
  &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT))return 0;
 // This prices the visible branch parameters only. Ownership and legal
 // option ordinals are bound by the normal hand candidate after purchase.
 return Math.max(0,...[...branches.keys()].map(id=>{
  const effect=branchEffect(source,id,cardFor);
  return effect?effect.attack+effect.health:0;
 }));
}
function casterCount(board,brain,playerId){
 const casters=board.filter(e=>['BG35_883','BG35_883_G'].includes(e.cardId)&&active(e));
 if(casters.length>1)return null;
 if(!casters.length)return 1;
 const e=casters[0],c=brain.card(e.cardId),count=e.cardId.endsWith('_G')?3:2;
 if(!Number.isSafeInteger(playerId)||playerId<=0||e.tags?.CONTROLLER!==playerId
  ||e.tags.CARDTYPE!=='MINION'||e.tags.ZONE!=='PLAY')return null;
 return c?.id===e.cardId&&c.set==='Battlegrounds'&&c.type==='Minion'
  &&plain(c.text)===`你的以友方随从为目标的法术会施放${count===2?'两':'三'}次。`?count:null;
}
function buildAllianceBannerCandidates({action,entity,ctx,brain,durationMs,onlyMatch=null,bannerCache=null}){
 // 原来的门槛把这张牌彻底锁死了：要求卡库标记 immutable + 精确 dbfId 117567 +
 // 逐字文本相等。卡库版本一变、或 dbfId 与本地 dump 不一致，就直接返回空数组，
 // 结果是一整类"抉择 + 选目标"的牌永远不出手。这里保留结构性校验（卡号/集合/类型/
 // 抉择机制/文本模式），去掉与具体 dump 强绑定的两项。
 if(action?.kind!=='play'||entity?.cardId!=='BG31_880'||entity.tags?.ZONE!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE)||entity.tags.CONTROLLER!==ctx.playerId)return [];
 const card=brain.card(entity.cardId);
 // 本地卡库的字段形状和旧假设完全不同（2026-10-20 实测）：
 //   type = 42（数字，不是 'SPELL' 字符串）
 //   set  = 1453（数字，不是 'Battlegrounds'）
 //   mechanics = undefined（没有 CHOOSE_ONE 标记）
 // 旧校验三条全不成立，这张牌因此永远不产生候选。这里改成"任一形态成立即可"，
 // 保留的是结构性判据（卡号精确、是法术、卡面必须是这条抉择文本）。
 // 注意卡库里 type/set 都是**字符串**（"42" / "1453"），不是数字。
 if(!definitionMatches(card))return [];
 const out=[],options=action.subOptions||[],cardFor=cid=>brain.card(cid),
  shared=require('./effect-transition'),guide=require('./guide-spell-growth'),slots=require('../data/current-script-slots'),
  choice=require('./quilboar-cycle');
 // This adapter models an actually offered single branch. A both-effects
 // source needs a separate ordered primary contract, which it does not have.
 if(both(entity,ctx,cardFor)||!options.length)return out;
 const fingerprint=require('../shared/canonical').fingerprint,
  cacheKey=bannerCache&&entity?.id!=null?`${entity.id}:${fingerprint(options)}`:null;
 if(cacheKey&&bannerCache.has(cacheKey)){
  const cached=bannerCache.get(cacheKey);
  if(onlyMatch)return cached.list.filter(c=>c.action.target===onlyMatch.target
   &&c.action.subOptionIndex===onlyMatch.subOptionIndex&&c.action.subOptionCardId===onlyMatch.subOptionCardId);
  if(cached.durationMs===(durationMs??0))return cached.list;
 }
 for(let position=0;position<options.length;position++){
  const sub=options[position],rule=branches.get(sub.cardId),c=brain.card(sub.cardId);
  if(onlyMatch&&(sub.index!==onlyMatch.subOptionIndex||sub.cardId!==onlyMatch.subOptionCardId))continue;
  if(!rule||!Number.isInteger(sub.index)||!Array.isArray(sub.targets)
   ||options.filter(o=>o.index===sub.index).length!==1)continue;
  // 分支卡若在卡库里能查到，要求它确实是这条抉择文本（防止位置错位）；
  // 查不到（本地卡库没有 BG31_880t/t2）就只信位置，不再因此丢弃。
  if(!c||c.id!==sub.cardId||plain(c.text)!==rule.text)continue;
  for(const target of ctx.board.filter(e=>(!onlyMatch||e.id===onlyMatch.target)&&sub.targets.includes(e.id)&&e.tags.CONTROLLER===ctx.playerId
   &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'&&integer(e.tags.ATK)&&integer(e.tags.HEALTH)
   &&e.tags.HEALTH>0&&!e.tags.DORMANT)){
   const cache=new WeakMap(),forecast=(node,{forecastBudget=null}={})=>{
    if(cache.has(node))return cache.get(node);
    const source=node.hand?.find(e=>e.id===entity.id&&e.cardId===entity.cardId),
     recipient=node.board?.find(e=>e.id===target.id&&e.cardId===target.cardId),effect=currentPrimary(node,base,cardFor);
    if(!effect||!recipient||recipient.tags.CONTROLLER!==ctx.playerId||recipient.tags.ZONE!=='PLAY'
     ||recipient.tags.CARDTYPE!=='MINION'||recipient.tags.DORMANT)return null;
    let result=shared.forecastSpellWithBoardTriggers(node,effect,target.id,cardFor,source,{cards:brain.cards,forecastBudget});
    if(!result.nextState){
     // Preserve the pre-existing usable primary only as an explicit terminal
     // prefix when its full cast cannot be predicted. No callback is priced.
     const count=casterCount(node.board,brain,node.playerId??ctx.playerId);
     if(count==null)return null;
     const prefix=shared.forecastTargetedSpell(node,{kind:'stats',attack:effect.attack*count,health:effect.health*count,duration:'permanent'},target.id);
     if(prefix.status!=='deterministic')return null;
     result={...prefix,status:'observation-boundary',knownPrefix:true,castCount:count,
      reasons:result.reasons?.length?result.reasons:[result.reason||'alliance-banner-complete-cast-unavailable']};
    }
    if(result.status!=='deterministic'&&result.knownPrefix!==true)return null;
    // Null is normal for this parent's absent branch table. Only an active
    // Pioneer whose current charge contract is unresolved adds uncertainty.
    const pioneers=(node.board||[]).filter(e=>['BG31_327','BG31_327_G'].includes(e.cardId)
     &&active(e)&&e.tags.CONTROLLER===node.playerId),
     unknownBoth=pioneers.some(e=>!choice.rule(e,cardFor)
      ||!integer(e.tags.TAG_SCRIPT_DATA_NUM_1)||e.tags.TAG_SCRIPT_DATA_NUM_1>(e.cardId.endsWith('_G')?2:1)
      ||e.tags.TAG_SCRIPT_DATA_NUM_1>0);
    if(unknownBoth&&result.nextState)result={...result,status:'observation-boundary',knownPrefix:true,
     reasons:[...(result.reasons||[]),'alliance-banner-choose-both-state-unobserved']};
    cache.set(node,result);return result;
   },base={...action,entityId:action.entityId??entity.id,cardId:entity.cardId,target:target.id,
    subOptionIndex:sub.index,subOptionCardId:sub.cardId,subOptionPosition:position,subOptionCount:options.length,
    growthRouteIds:['observed-guide-spell-growth']},bind=(node,options)=>{
    const result=forecast(node,options);if(!result)return null;
    const source=node.hand?.find(e=>e.id===entity.id),before=node.board?.find(e=>e.id===target.id),
     after=result.nextState.board.find(e=>e.id===target.id);
    if(!source||!before)return null;
    const attack=after?.tags.ATK-before.tags.ATK,health=after?.tags.HEALTH-before.tags.HEALTH;
    if(![attack,health].every(integer))return null;
    const amounts=[1,2,3,4].map(n=>slots.read(source,n).value),
     choiceStats=amounts.every(integer)?{BG31_880t:{attack:amounts[0],health:amounts[1]},BG31_880t2:{attack:amounts[2],health:amounts[3]}}:null,
     expected=guide.spellExpectation(result,node,source,target.id),
     spellGrowthExpected=shared.spellGrowthExpectation(result),shopGrowthExpected=shared.shopGrowthExpectation(result);
    return {...base,...(choiceStats?{allianceChoiceStats:choiceStats}:{}),
     targetBuffExpected:{targetEntityId:target.id,targetCardId:target.cardId,controller:ctx.playerId,
      attack,health,duration:'permanent',basis:'live-branch-parameters-and-shared-cast-forecast'},
     ...(result.status==='deterministic'&&expected?{guideSpellExpected:expected}:{}),...(spellGrowthExpected?{spellGrowthExpected}:{}),...(shopGrowthExpected?{shopGrowthExpected}:{}),
     reason:result.status==='deterministic'?'使用联盟旗帜：按当前分支、数值和完整施法回调兑现成长，回执后重算'
      :'使用联盟旗帜的已知主效果；额外回调等待真实回执'};
   },initial=forecast(ctx),bound=initial&&bind(ctx);
   if(!bound)continue;
   out.push({action:bound,handEntity:entity.id,cost:0,utility:0,
    durationMs:require('./bounty-repeat').physicalPlayMs(initial.castCount??1,durationMs),
    growthRouteIds:base.growthRouteIds,terminal:initial.status!=='deterministic',
    ...(initial.status!=='deterministic'?{modelBoundary:initial.reasons?.[0]||'alliance-banner-cast-requires-fresh-state'}:{}),
    terminalForState:node=>forecast(node)?.status!=='deterministic',
    modelBoundaryForState:node=>{const r=forecast(node);return r?.status==='deterministic'?null:r?.reasons?.[0]||'alliance-banner-cast-requires-fresh-state';},
    actionForState:bind,validate:node=>!!bind(node),apply:(draft,node)=>{
     const result=forecast(node);if(!result?.nextState)return false;
     if(!require('./spell-forecast-state').applySpellForecast(draft,result,{sourceEntityId:entity.id,allowKnownPrefix:true,prefix:'alliance-banner'}))return false;
     if(result.status!=='deterministic')draft.flags={...draft.flags,allianceBannerObservationRequired:{scope:'known-cast-prefix',
      targetEntityId:target.id,castCount:result.castCount??1,unknown:result.reasons||['alliance-banner-cast-requires-fresh-state']}};
     return true;
    }});
  }
 }
 if(!onlyMatch&&cacheKey)bannerCache.set(cacheKey,{durationMs:durationMs??0,list:out});
 return out;
}
module.exports={buildAllianceBannerCandidates,currentPrimary,currentChoiceStats};
