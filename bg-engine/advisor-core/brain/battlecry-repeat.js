'use strict';
const plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const {murkeyeRule,timewarpedMurkeyeRule}=require('../data/current-patch-rules');
const BRANN={BG_LOE_077:{dbfId:96786,count:2},TB_BaconUps_045:{dbfId:58400,count:3}};
const QUEST_EXTRA='BG27_Reward_802';
const brannPrize=require('./season15/brann-prize');
const WAR_DRUM='BG32_MagicItem_416';
const WAR_DRUM_TEXT='每回合中，有一个战吼会额外触发两次。（还剩{0}个！）';
const observedBrannDrum=(count,tribalExtra,questExtra,replays)=>count===2&&!tribalExtra&&!questExtra&&replays===1;
function warDrumCharge(e,c,owner){
 const t=e.tags,remaining=t.TAG_SCRIPT_DATA_NUM_1;
 const text=plain(t.CARDTEXT??e.cardText??c?.text);
 if(c?.id!==WAR_DRUM||c.dbfId!==121037||c.set!=='Battlegrounds'||c.type!=='Battleground_trinket'
  ||plain(c.text)!==WAR_DRUM_TEXT||text!==WAR_DRUM_TEXT&&text!==WAR_DRUM_TEXT.replace('{0}',remaining)
  ||t.ZONE!=='PLAY'||t.CARDTYPE!=='BATTLEGROUND_TRINKET'||t.CONTROLLER!==owner
  ||!Number.isSafeInteger(e.id)||e.id<=0||![0,1].includes(remaining)||t.TAG_SCRIPT_DATA_NUM_2!==2
  ||e.scriptDataNum1!=null&&e.scriptDataNum1!==remaining||e.scriptDataNum2!=null&&e.scriptDataNum2!==2)return null;
 return remaining;
}
function setWarDrumCharge(e,amount){
 const render=text=>text.replace(/(还剩\s*)[01](?=\s*个)/,(_match,prefix)=>prefix+amount);
 const tags={...e.tags,TAG_SCRIPT_DATA_NUM_1:amount};
 if(typeof tags.CARDTEXT==='string')tags.CARDTEXT=render(tags.CARDTEXT);
 return {...e,tags,scriptDataNum1:amount,...(typeof e.cardText==='string'?{cardText:render(e.cardText)}:{})};
}
function prepareNextRecruit(ctx,cardFor){
 if(ctx.turnBattlecryPrizes?.length)ctx={...ctx,turnBattlecryPrizes:[]};
 const drums=ctx.trinkets?.filter(e=>e.cardId===WAR_DRUM);
 if(drums?.length!==1)return ctx;
 const drum=drums[0];
 if(drum.tags.SILENCED||drum.tags.DORMANT||drum.silenced||drum.dormant
  ||warDrumCharge(drum,cardFor(WAR_DRUM),ctx.playerId)!==0)return ctx;
 return {...ctx,trinkets:ctx.trinkets.map(e=>e===drum?setWarDrumCharge(e,1):e)};
}
function questExtraCurrent(e,owner,cardFor){
 const c=e&&cardFor(e.cardId),t=e?.tags||{},ending='你的战吼额外触发一次。';
 return e?.cardId===QUEST_EXTRA&&t.CONTROLLER===owner&&t.ZONE==='PLAY'&&t.CARDTYPE==='BATTLEGROUND_QUEST_REWARD'
  &&require('../data/current-visible-state').visible(e,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})
  &&c?.id===QUEST_EXTRA&&c.dbfId===104673&&c.set==='Battlegrounds'&&String(c.type).toUpperCase()==='BATTLEGROUND_QUEST_REWARD'
  &&plain(c.text)==='获取{0}的一张复制。'+ending&&[t.CARDTEXT,e.cardText].every(text=>text==null||plain(text).endsWith(ending));
}
function battlecryRepeats(node,cardFor,{replays=1,source=null,globalOnly=false}={}){
 const sources=[],consumed=[],modifiers=[...(node.board||[]),...(node.trinkets||[]),
  ...(node.questRewardEntities||[]),...(node.heroPowers||[])];
 const unknown=reason=>({status:'observation-boundary',reason,count:null,sources,consumed});
 if(![1,2].includes(replays))return unknown('battlecry-replay-count-unverified');
 const prizeSources=node.turnBattlecryPrizes??[],prizeExtra=prizeSources.length;
 sources.push(...prizeSources);
 let count=1,extra=0,tribalExtra=0,questExtra=0;
 for(const e of modifiers){
  const t=e.tags||{};if(t.SILENCED||t.DORMANT||e.silenced||e.dormant)continue;
  const c=cardFor(e.cardId),text=plain(t.CARDTEXT??c?.text),rule=BRANN[e.cardId];
  if(e.cardId===QUEST_EXTRA){
   if(!questExtraCurrent(e,node.playerId,cardFor))return unknown('battlecry-quest-repeat-source-unverified');
   questExtra++;sources.push({entityId:e.id??e.entityId,cardId:e.cardId,kind:'quest-extra',extra:1});continue;
  }
  if(e.cardId==='BG36_MagicItem_215'){
   const f=require('../data/card-catalog.json').records[e.cardId];
   if(c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
    ||plain(c.text)!=='你的龙的战吼额外触发一次。'||text!==plain(c.text)
    ||t.CONTROLLER!==node.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='BATTLEGROUND_TRINKET'
    ||!Number.isSafeInteger(e.id??e.entityId)||(e.id??e.entityId)<=0)return unknown('battlecry-tribal-repeat-source-unverified');
   if(globalOnly)continue;
   const types=source&&require('../data/current-effective-races').read(source,node,cardFor);
   if(!types)return unknown('battlecry-tribal-repeat-recipient-unobserved');
   if(types.races.some(r=>r==='DRAGON'||r==='ALL')){
    tribalExtra++;sources.push({entityId:e.id??e.entityId,cardId:e.cardId,kind:'tribal-extra',extra:1,
     sourceEntityId:source.id??source.entityId,sourceCardId:source.cardId,race:'DRAGON'});
   }
   continue;
  }
  if(['BG36_701','BG36_701_G'].includes(e.cardId)&&text===`发动（{0}）：触发一个友方随从的战吼${e.cardId.endsWith('_G')?'，触发两次':''}。`)continue;
  if((murkeyeRule(c)||timewarpedMurkeyeRule(c,node.clientBuild))&&text===plain(c.text))continue;
  if(rule){
   const expected='你的战吼会触发'+(rule.count===2?'两':'三')+'次。';
   if(c?.id!==e.cardId||c.dbfId!==rule.dbfId||c.set!=='Battlegrounds'||c.type!=='Minion'
    ||plain(c.text)!==expected||text!==expected||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
    ||t.CONTROLLER!==node.playerId||!(Number.isSafeInteger(e.id)&&e.id>0||require('./planning-state').isGeneratedProjection(e)))
    return unknown('battlecry-repeat-source-unverified');
   sources.push({entityId:e.id,cardId:e.cardId,count:rule.count});count=Math.max(count,rule.count);continue;
  }
  if(e.cardId===WAR_DRUM){
   const remaining=warDrumCharge(e,c,node.playerId);
   if(remaining===null||modifiers.filter(x=>x.cardId===e.cardId).length!==1)return unknown('battlecry-repeat-count-unverified');
   if(remaining){extra+=2;consumed.push({entityId:e.id,cardId:e.cardId});}continue;
  }
  // A minion's own Battlecry may grant extra stats/quality. That prose is
  // not a global Battlecry-repeat aura (e.g. Sanguine Champion in PLAY).
  if(/战吼(?:效果)?(?:会|额外|重复|次数|触发)|你的.{0,16}战吼.{0,30}(?:两次|三次|额外|重复|次数|触发.{0,8}次)/.test(text)
   ||Object.entries(t).some(([k,v])=>k!=='EXTRA_BATTLECRIES_ADDITIONAL'&&v!==0&&/BATTLECRY.*(?:REPEAT|EXTRA)|(?:REPEAT|EXTRA).*BATTLECRY/.test(k)))
   return unknown('battlecry-repeat-count-unverified');
 }
 // A live recruit with ordinary Brann and one War Drum charge resolved
 // one Battlecry four times. Other combined repeat counts remain unbound.
 if(extra&&(count>1||tribalExtra||questExtra||prizeExtra)&&!observedBrannDrum(count,tribalExtra,questExtra+prizeExtra,replays))
  return unknown('battlecry-repeat-interaction-unverified');
 if(source?.tags?.EXTRA_BATTLECRIES_ADDITIONAL>0&&source.tags.EXTRA_BATTLECRIES_ADDITIONAL!==tribalExtra+extra+questExtra+prizeExtra)
  return unknown('battlecry-source-additional-count-unmodeled');
 // A current War Drum charge belongs to one Battlecry, even when a golden
 // activation invokes that Battlecry twice. Brann applies to each invocation.
 return {status:'known',count:(count+tribalExtra+questExtra+prizeExtra)*replays+extra,sources,consumed};
}
function verifyRepeatSources(expected,before=[],after=[],owner,{replays=1}={}){
 const sources=expected.repeatSources||[];
 if(![1,2].includes(replays)||!Array.isArray(sources)||new Set(sources.map(e=>e.entityId)).size!==sources.length)return false;
 let count=1,tribalExtra=0,questExtra=0,prizeExtra=0;
 for(const s of sources){
  if(s.cardId===brannPrize.MARKER){
   if(s.kind!==brannPrize.EFFECT||s.extra!==1||![before,after].every(list=>
    brannPrize.validRepeatSource(list.find(row=>row?.id===s.entityId),owner)))return false;
   prizeExtra++;continue;
  }
  if(s.cardId===QUEST_EXTRA){
   if(s.kind!=='quest-extra'||s.extra!==1)return false;
   for(const list of [before,after]){const e=list.find(e=>e?.id===s.entityId);
    if(!e||e.cardId!==s.cardId||e.controller!==owner||e.zone!=='PLAY'||e.cardType!=='BATTLEGROUND_QUEST_REWARD'
     ||e.cardText!=null&&!plain(e.cardText).endsWith('你的战吼额外触发一次。'))return false;}
   questExtra++;continue;
  }
  if(s.cardId==='BG36_MagicItem_215'){
   if(s.kind!=='tribal-extra'||s.extra!==1||s.race!=='DRAGON'||!s.sourceCardId||!Number.isSafeInteger(s.sourceEntityId))return false;
   for(const list of [before,after]){const e=list.find(e=>e?.id===s.entityId);
    if(!e||e.cardId!==s.cardId||e.controller!==owner||e.zone!=='PLAY'||e.cardType!=='BATTLEGROUND_TRINKET'
     ||e.cardText!=null&&plain(e.cardText)!=='你的龙的战吼额外触发一次。')return false;}
   tribalExtra++;continue;
  }
  const rule=BRANN[s.cardId];if(!rule||s.count!==rule.count)return false;
  count=Math.max(count,rule.count);
  for(const list of [before,after]){
   const e=list.find(e=>e?.id===s.entityId),text='你的战吼会触发'+(rule.count===2?'两':'三')+'次。';
   if(!e||e.cardId!==s.cardId||e.controller!==owner||e.zone!=='PLAY'||e.cardType!=='MINION'
    ||e.silenced||e.dormant||e.cardText!=null&&plain(e.cardText)!==text)return false;
  }
 }
 const consumed=expected.consumed||[];
 if(consumed.length>1||sources.length&&consumed.length&&!observedBrannDrum(count,tribalExtra,questExtra+prizeExtra,replays)
  ||expected.count!==(count+tribalExtra+questExtra+prizeExtra)*replays+2*consumed.length)return false;
 return verifyConsumedRepeatSources(consumed,before,after,owner);
}
function verifyConsumedRepeatSources(consumed,before=[],after=[],owner){
 return consumed.every(r=>{
  const a=before.find(e=>e?.id===r.entityId),b=after.find(e=>e?.id===r.entityId);
  return r.cardId===WAR_DRUM&&a&&b&&a.cardId===r.cardId&&b.cardId===a.cardId
   &&a.controller===owner&&b.controller===owner&&a.zone==='PLAY'&&b.zone==='PLAY'
   &&a.cardType==='BATTLEGROUND_TRINKET'&&b.cardType===a.cardType
   &&a.scriptData?.TAG_SCRIPT_DATA_NUM_1===1&&b.scriptData?.TAG_SCRIPT_DATA_NUM_1===0
   &&a.scriptData.TAG_SCRIPT_DATA_NUM_2===2&&b.scriptData?.TAG_SCRIPT_DATA_NUM_2===2;
 });
}
function consumeRepeatCharges(draft,consumed){
 if(!consumed.length)return;
 draft.trinkets=(draft.trinkets||[]).map(e=>consumed.some(s=>s.entityId===e.id&&s.cardId===e.cardId)
  &&e.tags.TAG_SCRIPT_DATA_NUM_1!==0?setWarDrumCharge(e,0):e);
}
// Existing frozen fact used by DIRECTOR-D11's state potential: is this card a
// global Battlecry-repeat aura, and at what verified count? Do not duplicate
// the rule elsewhere; unknown cards return null (handled as their own source).
function battlecryRepeatRule(cardId){return BRANN[cardId]||null;}
module.exports={battlecryRepeats,verifyRepeatSources,verifyConsumedRepeatSources,consumeRepeatCharges,battlecryRepeatRule,questExtraCurrent,prepareNextRecruit};
