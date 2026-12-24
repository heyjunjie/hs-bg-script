'use strict';
const _reqCurrentVisibleState = () => require('./current-visible-state');
const {resolveCardFacts}=require('./card-record');
const {fingerprint}=require('../shared/canonical');
const finite=x=>typeof x==='number'&&Number.isFinite(x)?x:null;
const PUBLIC_DEFAULTS=new Set(['DAMAGE','ARMOR','TAUNT','DIVINE_SHIELD','POISONOUS','VENOMOUS','REBORN','WINDFURY','STEALTH','PREMIUM','EXHAUSTED','FROZEN']);
let _vis,_act,_slots,_mem;
const visMod=()=>_vis??(_vis=_reqCurrentVisibleState());
const actMod=()=>_act??(_act=require('./current-activity'));
const slotsMod=()=>_slots??(_slots=require('./current-script-slots'));
const memMod=()=>_mem??(_mem=require('./memory-board'));
function projectCardState(entity,{catalog=null,observation={},lightweightEnchantment=false}={}){
 const vis=visMod(),act=actMod(),slots=slotsMod();
 const e=entity||{},entityId=e.id??e.entityId??null,tags=e.tags||{},provenance={},unknownFields=[],boundNumbers={};
 const facts=lightweightEnchantment||!e.cardId?null:catalog?.resolveCardFacts?catalog.resolveCardFacts(e.cardId):resolveCardFacts(e.cardId,{catalog});
 const snapshot=e.tagSnapshot,publicComplete=snapshot?.complete===true&&snapshot.cardId===e.cardId
  &&(['public','local-known'].includes(snapshot.visibility)
   ||vis.visible(e,{types:['HERO','MINION','SPELL','BATTLEGROUND_SPELL'],zones:['PLAY','HAND','GRAVEYARD']}));
 const ownPlayer=snapshot?.complete===true&&snapshot.kind==='player'&&(Number.isSafeInteger(observation.localPlayerId)&&tags.PLAYER_ID===observation.localPlayerId||Number.isSafeInteger(observation.localPlayerEntityId)&&entityId===observation.localPlayerEntityId);
 const number=(tag,field)=>{if(boundNumbers[tag]){provenance[field]={...boundNumbers[tag].provenance};return boundNumbers[tag].value;}
  const carried=vis.memoryNumber(e,tag);
  if(carried!==null){provenance[field]={...e.live.provenance['current.'+vis.memoryField(tag)]};return carried;}
  let value=finite(tags[tag]),basis='observed-tag';const source=e.tagSources?.[tag];
  if(['SILENCED','DORMANT'].includes(tag)){
   const observed=act.read(e,tag);value=observed.value==null?null:observed.value?1:0;basis=observed.basis;
  }
  if(/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(tag)){
   const observed=slots.read(e,Number(tag.slice(-1)));
   value=observed.value;basis=observed.basis;
  }
  if(Object.hasOwn(vis.MEMORY_NUMBER_FIELDS,tag)&&Object.hasOwn(tags,tag)
   &&!vis.currentTag(e,tag)){value=null;basis='unobserved';}
  if(value==null&&!Object.hasOwn(tags,tag)&&(publicComplete&&PUBLIC_DEFAULTS.has(tag)||ownPlayer&&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(tag))){value=0;basis='complete-visible-entity-zero-default';}
  if(value==null)unknownFields.push(field);else provenance[field]={basis,tag,...source,watermark:observation.revision??null};return value;
 };
 const current={attack:number('ATK','current.attack'),maxHealth:number('HEALTH','current.maxHealth'),damage:number('DAMAGE','current.damage'),armor:number('ARMOR','current.armor'),cardTier:number('TECH_LEVEL','current.cardTier'),tavernTier:number('PLAYER_TECH_LEVEL','current.tavernTier'),cost:number('COST','current.cost'),activationCost:number('INTERACTABLE_OBJECT_COST','current.activationCost'),scriptSlots:Array.from({length:6},(_,i)=>number('TAG_SCRIPT_DATA_NUM_'+(i+1),'current.scriptSlots.'+i))};
 for(const [key,field]of Object.entries(vis.MEMORY_NUMBER_FIELDS))if(!Object.hasOwn(current,field))current[field]=number(key,'current.'+field);
 // 内存补齐：Power.log 里没有的实时数值（随从受伤后若不再广播 TAG_CHANGE，日志里
 // 就没有新的 HEALTH，战斗模拟会以 unknown-current-combat-input:<side>:<id>:health 失败）。
 // 必须在 stateHash 之前补，否则哈希与载荷会不一致。只填空缺：
 // 日志给出的观测值永远优先；内存服务没跑时 observation 返回 null，行为与接入前完全一致。
 // 上下文必须带上 cardId/zone——只按 entityId 匹配会把别的对局/别的区域的同号实体补进来
 // （实测 73 号实体把另一局 BG20_GEM/PLAY 的 44 生命补到本局 HAND 实体上）。
 const memory=entityId==null?null:memMod().observation({entityId,cardId:e.cardId??null,zone:tags.ZONE??null,controller:finite(tags.CONTROLLER),gameId:observation.gameId??null,turn:observation.turn??null,phase:observation.phase??null,localPlayerId:finite(observation.localPlayerId),memoryContext:observation.memoryContext??null});
 let memoryConflict=null;let memoryRaw=null;
 if(memory){
  const stats=memory.stats;
  const clearUnknown=field=>{for(let i=unknownFields.length-1;i>=0;i-=1)if(unknownFields[i]===field)unknownFields.splice(i,1);};
  // 健康轴语义已由离线静态 IL 确认（managed-health-il-confirmed.txt，
  // Assembly-CSharp.dll SHA256=786376bd…）：
  //   Entity::OnRealTimeTagChanged → tag44 写 SetRealTimeDamage、tag45 写 SetRealTimeHealth；
  //   GetRealTimeRemainingHP = m_realTimeHealth + m_realTimeArmor - m_realTimeDamage。
  // 所以生产的 row.health 是 **HEALTH（最大生命）轴**，不是剩余血：
  //   current.maxHealth = stats.health，current.health = maxHealth - damage。
  // 绝不拿 health+damage 反推最大生命（那会把伤害算成生命）。
  memoryRaw={attack:finite(stats.attack),maxHealth:finite(stats.health),
    damage:finite(stats.damage),armor:finite(stats.armor),semantics:'max-health'};
  // 但是：语义对≠身份对。v2须通过独立epoch到Session CREATE_GAME的映射；
  // 映射不完整时仍可能是"另一局的同号同卡"。这种情况下
  // 只保留 raw 诊断，不填可执行 current 战力字段、也不清 unknown。
  const bound=memory.identity.binding.complete===true;
  if(!bound){
   provenance['current.memoryRawObservation']={basis:'memory-raw-observation',
    binding:'incomplete',semantics:'max-health',capturedAt:memory.capturedAt,...memoryRaw,
    identity:{verified:memory.identity.verified,unverified:memory.identity.unverified},
    note:'身份绑定不完整：原始读数只作诊断，不填入可执行战力字段'};
  }else{
   for(const [key,field]of Object.entries(_reqCurrentVisibleState().MEMORY_NUMBER_FIELDS)){
    if(!Object.hasOwn(snapshot||{},'hiddenAt')&&Number.isSafeInteger(stats[field])&&stats[field]>=0
     &&(!Object.hasOwn(tags,key)||!_reqCurrentVisibleState().currentTag(e,key))){
     current[field]=stats[field];provenance['current.'+field]={basis:'memory-read-entity-'+field,capturedAt:memory.capturedAt,binding:memory.identity.binding};clearUnknown('current.'+field);
     boundNumbers[key]={value:stats[field],provenance:provenance['current.'+field]};
    }
   }
   if(Number.isFinite(current.maxHealth)&&Number.isFinite(stats.health)
     &&current.maxHealth!==stats.health)memoryConflict='health-axis';
   if(current.attack==null&&Number.isFinite(stats.attack)){current.attack=stats.attack;provenance['current.attack']={basis:'memory-read-entity-attack',capturedAt:memory.capturedAt,binding:memory.identity.binding};clearUnknown('current.attack');}
   if(current.maxHealth==null&&Number.isFinite(stats.health)){current.maxHealth=stats.health;provenance['current.maxHealth']={basis:'memory-read-entity-max-health',semantics:'max-health',capturedAt:memory.capturedAt,binding:memory.identity.binding};clearUnknown('current.maxHealth');}
   // A complete-entity zero default is not an explicit log DAMAGE/ARMOR tag.
   // A bound current read supersedes that fallback, while explicit tags win.
   if((current.damage==null||!Number.isFinite(tags.DAMAGE))&&Number.isFinite(stats.damage)&&!memoryConflict){current.damage=stats.damage;provenance['current.damage']={basis:'memory-read-entity-damage',capturedAt:memory.capturedAt,binding:memory.identity.binding};clearUnknown('current.damage');}
   if((current.armor==null||!Number.isFinite(tags.ARMOR))&&Number.isFinite(stats.armor)){current.armor=stats.armor;provenance['current.armor']={basis:'memory-read-entity-armor',capturedAt:memory.capturedAt,binding:memory.identity.binding};clearUnknown('current.armor');}
   for(let i=0;i<6;i++){
    const key='TAG_SCRIPT_DATA_NUM_'+(i+1),value=stats.scriptSlots?.[i],field='current.scriptSlots.'+i;
    if(!Object.hasOwn(snapshot||{},'hiddenAt')&&Number.isSafeInteger(value)&&value>=0&&(!Object.hasOwn(tags,key)||!_reqCurrentVisibleState().currentTag(e,key))){
     current.scriptSlots[i]=value;provenance[field]={basis:'memory-read-entity-script-slot',capturedAt:memory.capturedAt,binding:memory.identity.binding};clearUnknown(field);
    }
   }
  }
 }
 // The full client body for the generated, unbuffed Voidling omits zero ATK.
 // Health and Taunt still arrive explicitly. A bound memory stat wins above.
 if(current.attack==null&&!Object.hasOwn(tags,'ATK')&&e.cardId==='BGFYM_002t'&&facts?.printed?.attack===0
  &&tags.HEALTH===2&&tags.TAUNT===1&&[131694,131695].includes(tags.CREATOR_DBID)
  &&vis.visible(e)&&['HEALTH','TAUNT','CREATOR_DBID'].every(key=>vis.currentTag(e,key))){
  current.attack=0;
  provenance['current.attack']={basis:'complete-sale-tentacle-zero-attack',line:snapshot.line};
  unknownFields.splice(unknownFields.indexOf('current.attack'),1);
 }
// ── 单一生命轴 ────────────────────────────────────────────────────────────
// current.health 与 current.currentHealth 必须是同一个值、同一来源，不能一处补完
// damage 后另一处仍用旧值（否则会出现 health 与 currentHealth 并存两个口径）。
// 口径（IL 已确认）：current.health = maxHealth - damage。
if(Number.isFinite(current.maxHealth)&&Number.isFinite(current.damage)){
 current.health=current.maxHealth-current.damage;
 provenance['current.health']={basis:'derived-max-health-minus-damage'};
}else{
 current.health=null;
 unknownFields.push('current.health');
}
 current.currentHealth=current.health;
 if(current.health!=null)provenance['current.currentHealth']={basis:provenance['current.health'].basis};
 // 身份边界原样传播：没有独立映射时，不能把"部分核验"说成完整同局。
 if(memory){
  provenance['current.memoryIdentity']={basis:'memory-identity-check',
   verified:memory.identity.verified,unverified:memory.identity.unverified,
   bindingComplete:memory.identity.binding.complete,note:memory.identity.binding.note,
   zoneBasis:memory.identity.zoneBasis??null,healthSemantics:memory.healthSemantics??null};
  if(!memory.identity.binding.complete)current.memoryBinding='incomplete';
 }
 if(memoryConflict){(current.statsConflict=memoryConflict);provenance['current.statsConflict']={basis:'memory-rejected-inconsistent-axis'};}
 if(lightweightEnchantment){
  return {schema:'live-card-state/v1',entityId,cardId:e.cardId||null,controller:finite(tags.CONTROLLER),zone:tags.ZONE??null,position:finite(tags.ZONE_POSITION),
   gameId:observation.gameId??null,turn:observation.turn??null,phase:observation.phase??null,watermark:{revision:observation.revision??null,gsMark:observation.gsMark??null,physical:observation.physical??null},
   factsStatus:'lightweight-enchantment',printed:{},current,enchantments:[],auras:[],options:[],receipt:{sent:false,actionAttemptId:null,delivery:'unknown',effect:'unknown',application:'unknown'},provenance,unknownFields,stateHash:null};
 }
 current.keywords=Object.fromEntries(['TAUNT','DIVINE_SHIELD','POISONOUS','VENOMOUS','REBORN','WINDFURY','STEALTH','PREMIUM','EXHAUSTED','FROZEN'].map(tag=>{const v=number(tag,'current.keywords.'+tag);return [tag,v==null?null:v>0];}));
 current.resources=Object.fromEntries(['RESOURCES','TEMP_RESOURCES','RESOURCES_USED','MAXRESOURCES','MAXHANDSIZE'].map(tag=>[tag,number(tag,'current.resources.'+tag)]));
 const relevant=(observation.receipts||[]).filter(r=>r.gameId===observation.gameId&&r.turn===observation.turn&&r.entityId===entityId&&r.actionAttemptId);
 const last=relevant.at(-1),receipt={sent:last?.receiptLevel==='sendOption',actionAttemptId:last?.actionAttemptId??null,delivery:last?.deliveryStatus??'unknown',effect:last?.effectStatus??'unknown',application:last?.applicationStatus??'unknown'};
 const options=(observation.options?.list||[]).filter(o=>o.entityId===entityId||(o.targets||[]).some(t=>t.entityId===entityId)).map(o=>({index:o.index,sourceEntityId:o.entityId,role:o.entityId===entityId?'source':'target',error:o.error,targets:(o.targets||[]).map(t=>({entityId:t.entityId,index:t.index,error:t.error})),subOptions:(o.subOptions||[]).map(o=>({index:o.index,entityId:o.entityId,error:o.error}))}));
 const enchantments=observation.enchantmentsTrusted?(observation.enchantments||[]).map(x=>({...x})):structuredClone(observation.enchantments||[]);
 const result={schema:'live-card-state/v1',entityId,cardId:e.cardId||null,controller:finite(tags.CONTROLLER),zone:tags.ZONE??null,position:finite(tags.ZONE_POSITION),
  gameId:observation.gameId??null,turn:observation.turn??null,phase:observation.phase??null,watermark:{revision:observation.revision??null,gsMark:observation.gsMark??null,physical:observation.physical??null},
  factsStatus:facts?.status??'unknown',printed:{...(facts?.printed||{}),rawTags:undefined},current,enchantments,auras:structuredClone(observation.auras||[]),options,receipt,provenance,unknownFields};
 result.stateHash=fingerprint({entityId:result.entityId,cardId:result.cardId,gameId:result.gameId,turn:result.turn,phase:result.phase,watermark:result.watermark,current,enchantments:result.enchantments,auras:result.auras,options});return result;
}
module.exports={projectCardState};
