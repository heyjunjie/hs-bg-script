'use strict';

const definitions = () => require('../../data/card-catalog-37.2.2-260747.json').records;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const parentId = 'BG35_152pe', childId = 'BG35_152e';
const trainerIds = new Set(['BG35_152','BG35_152_G']);

function capture(state,ids,current) {
  const {parser} = state, ledger = parser.lifeResourceLedger();
  const rows = [];
  for(const mark of state.entities.values()){
    if(!ids.includes(mark.cardId)||!current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']}))continue;
    if(!['CREATOR','CREATOR_DBID','ATTACHED'].every(key=>current.currentTag(mark,key)
      &&mark.tagSources?.[key]?.channel==='PowerTaskList'))continue;
    const pair=[1,2].map(n=>{
      const key='TAG_SCRIPT_DATA_NUM_'+n;
      return mark.tagSources?.[key]?.channel==='PowerTaskList'&&current.currentTag(mark,key)
        &&integer(mark.tags[key])?mark.tags[key]:null;
    });
    const {CONTROLLER:owner,CREATOR:creator,CREATOR_DBID:dbf,ATTACHED:attached}=mark.tags;
    rows.push({id:mark.id,cardId:mark.cardId,owner,creator,dbf,attached,attack:pair[0],health:pair[1],
      moves:structuredClone(mark.zoneTransitions??[]),
      ...(mark.cardId===parentId?{writes:[1,2].map(n=>mark.tagSources?.['TAG_SCRIPT_DATA_NUM_'+n])}:{})});
  }
  return {line:parser.lineNumber,build:parser.clientBuild,streamId:ledger.streamId,epoch:ledger.epoch,lost:!!ledger.lost,
    openFrames:ledger.frames.map(frame=>frame.frameId),rows,
    ...(ids.includes('BG33_826e')?{changes:structuredClone(ledger.identityFrames.filter(frame=>frame.statMarkChanges))}:{})};
}

function birth(row,matches){
  return row.moves.find(move=>move.to==='PLAY'&&move.from!=='PLAY'&&move.channel==='PowerTaskList'
    &&move.cardId===row.cardId&&move.causes?.some(matches));
}

function sameSession(before,after){
  return before&&after&&!before.lost&&!after.lost&&before.build===260747&&after.build===before.build
    &&after.streamId===before.streamId&&after.epoch===before.epoch&&after.line>before.line;
}

function verifyStatMarks(effects,sources,action,before,after,owner,{allowSourcePlay=false}={}){
  if(!sameSession(before,after))return false;
  const existing=new Set(before.rows.map(row=>row.id)), totals=new Map(), updates=new Map();
  const matchesPlay=frame=>frame.type==='PLAY'&&frame.entityId===action.entityId
    &&frame.cardId===action.cardId&&frame.owner===owner&&frame.line>before.line
    &&!after.openFrames.includes(frame.frameId);
  const rowsById=new Map(after.rows.map(row=>[row.id,row]));
  for(const frame of after.changes??[]){
    if(!frame.completed||frame.line<=before.line||frame.completedAtSource?.line>after.line
      ||frame.owner!==owner||!frame.parents.some(matchesPlay)
      ||!sources.some(source=>source.entityId===frame.entityId&&source.cardId===frame.cardId))continue;
    for(const change of frame.statMarkChanges){
      const row=rowsById.get(change.id);
      if(row?.owner!==owner||row.attached!==change.attached||change.line>after.line)continue;
      const increments=updates.get(row.id)??[];
      increments.push({source:frame.entityId,axis:change.tag.endsWith('1')?'attack':'health',amount:change.value-change.prev});
      updates.set(row.id,increments);
    }
  }
  for(const outcome of effects){
    const key=outcome.sourceEntityId+':'+outcome.targetId;
    const old=totals.get(key)??{sourceEntityId:outcome.sourceEntityId,targetId:outcome.targetId,attack:0,health:0};
    old.attack+=outcome.attack;
    old.health+=outcome.health;
    totals.set(key,old);
  }
  const recipients=[];
  for(const entry of totals.values()){
    const source=sources.find(row=>row.entityId===entry.sourceEntityId);
    if(!source)return false;
    const marks=after.rows.filter(row=>!existing.has(row.id)&&row.owner===owner&&row.attached===entry.targetId
      &&row.creator===source.entityId&&row.dbf===source.dbfId&&[row.attack,row.health].every(integer)
      &&row.moves.some(move=>move.to==='PLAY'&&move.cardId===row.cardId&&move.channel==='PowerTaskList'
        &&move.line>before.line&&move.line<=after.line
        &&move.causes?.some(frame=>(frame.type==='TRIGGER'||allowSourcePlay&&frame.type==='PLAY')&&frame.entityId===source.entityId
          &&frame.cardId===source.cardId&&frame.owner===owner&&!after.openFrames.includes(frame.frameId))
        &&move.causes.some(matchesPlay)));
    const changed=after.rows.filter(row=>row.owner===owner&&row.attached===entry.targetId
      &&updates.get(row.id)?.some(change=>change.source===source.entityId));
    const markIds=[...new Set([...marks,...changed].map(row=>row.id))];
    const amount=axis=>marks.reduce((sum,row)=>sum+row[axis]-(updates.get(row.id)??[])
      .filter(change=>change.axis===axis).reduce((n,change)=>n+change.amount,0),0)
      +changed.flatMap(row=>updates.get(row.id)).filter(change=>change.axis===axis&&change.source===source.entityId)
        .reduce((sum,change)=>sum+change.amount,0);
    if(!markIds.length||amount('attack')!==entry.attack||amount('health')!==entry.health)return false;
    recipients.push({...entry,markIds});
  }
  return recipients;
}
function verifyFullWarband(sources,action,before,after,owner){
  const effects=sources.flatMap(({entityId,targetIds,attack,health})=>
    targetIds.map(targetId=>({sourceEntityId:entityId,targetId,attack,health})));
  const recipients=verifyStatMarks(effects,sources,action,before.marks,after.marks,owner,{allowSourcePlay:true});
  if(!recipients||!sources.every(source=>
    before.progress.some(row=>row.entityId===source.entityId&&row.cardId===source.cardId&&row.remaining===1)
    &&after.progress.some(row=>row.entityId===source.entityId&&row.cardId===source.cardId&&row.remaining===0&&row.completed)))return false;
  action.fullWarbandMissionReceipt={status:'confirmed',recipients,actualGainConfirmed:true};
  return true;
}
function verifyCaptain(expected,action,before,after,owner){
  const recipients=verifyStatMarks(expected.captainEffects,expected.sources,action,before,after,owner);
  if(!recipients)return false;
  action.pirateCaptainReceipt={status:'confirmed',recipients,actualGainConfirmed:true};
  return true;
}
function captureDream(state,current,life){
  const captureRows=capture(state,['BG32_892e'],current),hero=state.myHero(),owner=state.humanPlayer()?.playerId,
    ledger=state.parser.lifeResourceLedger();
  return {...captureRows,heroId:hero?.id,life:life.heroResources(hero,owner),
    frames:structuredClone(ledger.identityFrames.filter(frame=>frame.dreamInquisitorDamage)),
    rowsDamage:structuredClone(ledger.events.filter(row=>row.entityId===hero?.id&&['DAMAGE','ARMOR'].includes(row.tag)))};
}
function childFrames(expected,action,before,after,owner,type,filter){
  return after.frames.filter(frame=>frame.completed&&frame.type===type&&frame.channel==='PowerTaskList'
    &&frame.owner===owner&&frame.entityId===expected.sourceEntityId&&frame.cardId===expected.sourceCardId
    &&frame.line>before.line&&frame.completedAtSource?.line<=after.line&&filter(frame)
    &&frame.parents.some(root=>root.type==='PLAY'&&root.cardId===action.cardId&&root.entityId===action.entityId
      &&root.owner===owner&&root.line>before.line&&!after.openFrames.includes(root.frameId)));
}
function verifyDream(expected,action,before,after,owner){
  const recipients=verifyStatMarks(expected.dreamEffects,expected.sources,action,before,after,owner);
  if(!recipients||!before.life||!after.life||before.heroId!==after.heroId)return false;
  const first=expected.dreamDamage[0],last=expected.dreamDamage.at(-1),damage=[];
  if(['rawHealth','armor'].some(k=>before.life[k]!==first.before[k]||after.life[k]!==last.after[k]))return false;
  const grouped=new Map();
  for(const row of expected.dreamDamage){
    const current=grouped.get(row.sourceEntityId)??{sourceEntityId:row.sourceEntityId,sourceCardId:row.sourceCardId,hits:0};
    current.hits+=row.hits;
    grouped.set(row.sourceEntityId,current);
  }
  for(const source of grouped.values()){
    const frames=childFrames(source,action,before,after,owner,'TRIGGER',frame=>frame.dreamInquisitorDamage),
      areas=after.rowsDamage.filter(row=>frames.some(frame=>frame.frameId===row.leafFrameId)&&row.channel==='PowerTaskList'&&row.owner===owner);
    if(areas.some(row=>![row.prev,row.value].every(integer)))return false;
    const total=areas.reduce((n,row)=>n+Math.max(0,row.tag==='DAMAGE'?row.value-row.prev:row.prev-row.value),0);
    if(total!==source.hits)return false;
    damage.push({...source,damage:total});
  }
  action.dreamInquisitorReceipt={status:'confirmed',damage,recipients,actualGainConfirmed:true};
  return true;
}

function captureDreadguard(state,current){
  const meta=capture(state,[],current),ledger=state.parser.lifeResourceLedger(),shopOwner=state.botPlayer()?.playerId;
  const bodies=[...state.entities.values()].filter(row=>row.tags.CARDTYPE==='MINION').map(row=>({
    id:row.id,cardId:row.cardId,owner:row.tags.CONTROLLER,zone:row.tags.ZONE,attack:row.tags.ATK,health:row.tags.HEALTH,
  }));
  return {...meta,shopOwner,bodies,frames:structuredClone(ledger.identityFrames.filter(f=>f.consumeGroup?.dreadguard))};
}
function verifyDreadguard(expected,action,before,after,owner,groupMeals){
  if(!sameSession(before,after)||before.shopOwner!==after.shopOwner)return false;
  const usedFrames=new Set(),usedMeals=new Set(),meals=[];
  for(const effect of expected.dreadguardMeals){
    const frame=childFrames(effect,action,before,after,owner,'TRIGGER',row=>row.consumeGroup?.dreadguard)
      .find(row=>!usedFrames.has(row.frameId));
    if(!frame||frame.consumeGroup.meals.length!==1)return false;
    const [raw]=frame.consumeGroup.meals;
    if(usedMeals.has(raw.mealEntityId)||!effect.mealIds.includes(raw.mealEntityId))return false;
    const [meal]=groupMeals(frame,{owner,shopOwner:before.shopOwner,recipientIds:effect.recipientIds,
      mealIds:[raw.mealEntityId],factor:effect.factor});
    if(!meal)return false;
    const old=before.bodies.find(row=>row.id===meal.mealEntityId),next=after.bodies.find(row=>row.id===meal.mealEntityId),
      original=before.bodies.find(row=>row.id===meal.eaterEntityId),eater=after.bodies.find(row=>row.id===meal.eaterEntityId);
    if(!old||!next||old.cardId!==meal.mealCardId||next.cardId!==old.cardId||old.owner!==before.shopOwner
      ||next.owner!==old.owner||old.zone!=='PLAY'||next.zone!=='REMOVEDFROMGAME'
      ||!original||!eater||eater.owner!==owner||original.owner!==owner||eater.cardId!==original.cardId||eater.zone!=='PLAY'
      ||![eater.attack,eater.health,original.attack,original.health].every(integer))return false;
    usedFrames.add(frame.frameId);
    usedMeals.add(meal.mealEntityId);
    meals.push({...meal,sourceEntityId:effect.sourceEntityId,sourceCardId:effect.sourceCardId});
  }
  for(const id of new Set(meals.map(meal=>meal.eaterEntityId))){
    const old=before.bodies.find(row=>row.id===id),current=after.bodies.find(row=>row.id===id),gains=meals.filter(row=>row.eaterEntityId===id);
    if(current.attack<old.attack+gains.reduce((n,row)=>n+row.attack,0)
      ||current.health<old.health+gains.reduce((n,row)=>n+row.health,0))return false;
  }
  action.dreadguardConsumeReceipt={status:'confirmed',meals,actualGainConfirmed:true};
  return true;
}

function tierShop(state,current,data=null){
  const player=state.humanPlayer(),owner=player?.playerId;
  if(state.parser.clientBuild!==260747||!integer(owner))return [];
  const facts=definitions(), shopOwner=state.botPlayer?.()?.playerId;
  const marks=data??capture(state,[parentId,childId],current);
  if(marks.lost)return [];
  return marks.rows.flatMap(parent=>{
    const origin=state.entities.get(parent.creator),id=origin?.cardId;
    if(parent.cardId!==parentId||!trainerIds.has(id)||origin.tags.CONTROLLER!==owner
      ||parent.owner!==owner||parent.attached!==player.entityId||parent.dbf!==facts[id].identity.dbfId)return [];
    const install=birth(parent,frame=>frame.type==='POWER'&&frame.entityId===origin.id&&frame.cardId===id
      &&frame.owner===owner&&!marks.openFrames.includes(frame.frameId));
    if(!install)return [];
    const physical=install.causes.find(frame=>frame.type==='PLAY'&&frame.entityId===origin.id&&frame.cardId===id
      &&frame.owner===owner&&!marks.openFrames.includes(frame.frameId));
    const refreshPayments=marks.rows.flatMap(child=>{
      if(child.cardId!==childId||child.creator!==parent.id||child.dbf!==facts[parentId].identity.dbfId||child.owner!==owner)return [];
      const offer=state.entities.get(child.attached),tier=facts[offer?.cardId]?.printed.tier;
      if(offer?.tags.CONTROLLER!==shopOwner||offer.tags.ZONE!=='PLAY'||offer.tags.CARDTYPE!=='MINION'
        ||!integer(tier)||tier>3)return [];
      const linked=birth(child,frame=>frame.entityId===parent.id&&frame.cardId===parent.cardId&&frame.owner===owner);
      const refresh=linked?.causes.find(frame=>frame.type==='PLAY'&&frame.cardId==='TB_BaconShop_8p_Reroll_Button'&&frame.owner===owner);
      if(!refresh||marks.openFrames.includes(refresh.frameId)||linked.line<=install.line||![child.attack,child.health].every(integer))return [];
      return [{startLine:refresh.line,endLine:linked.line,recipientId:offer.id,recipientCardId:offer.cardId,
        attack:child.attack,health:child.health,actualStatGain:child.attack+child.health,
        actualGainConfirmed:true,trainingLabel:false,status:'observed-tier-limited-shop-attachment'}];
    });
    return [{schema:'shop-race-buff-entry/v1',gameId:state.gameId,playerId:owner,effectKind:'permanent-tier-shop-stats',
      sourceEntityId:origin.id,cardId:id,enchantmentEntityId:parent.id,installationLine:install.line,playLine:physical?.line,maxTier:3,
      attack:parent.attack,health:parent.health,currentOwnedStatGain:0,refreshPayments,status:'observed-effect'}];
  });
}

function captureTierInstallation(state,current){
  const data=capture(state,[parentId],current);
  return {...data,entries:tierShop(state,current,data)};
}

function verifyTierInstallation(expected,before,after,action){
  const p=before.tierShopInstallation,q=after.tierShopInstallation,[attack,health]=expected.nativePrimary.currentPair;
  if(!sameSession(p,q))return false;
  const entries=q.entries.filter(row=>row.sourceEntityId===expected.sourceEntityId&&row.cardId===expected.sourceCardId
    &&row.playerId===before.entity.controller&&row.playLine>p.line&&row.installationLine<=q.line
    &&!p.rows.some(old=>old.id===row.enchantmentEntityId)
    &&q.rows.find(mark=>mark.id===row.enchantmentEntityId)?.writes.every(write=>write?.channel==='PowerTaskList'
      &&write.line>row.playLine&&write.line<=q.line&&write.causes?.some(frame=>frame.type==='PLAY'
        &&frame.entityId===row.sourceEntityId&&frame.cardId===row.cardId&&frame.owner===row.playerId&&frame.line===row.playLine)));
  if(!entries.length||entries.reduce((n,row)=>n+(row.attack??NaN),0)!==attack*expected.count
    ||entries.reduce((n,row)=>n+(row.health??NaN),0)!==health*expected.count)return false;
  action.tierShopBuffReceipt={currentOwnedStatGain:0,currentInstallationConfirmed:true,actualFutureUseConfirmed:false,
    marks:entries.map(row=>row.enchantmentEntityId),attack:attack*expected.count,health:health*expected.count};
  return true;
}

module.exports={capture,tierShop,captureTierInstallation,verifyTierInstallation,verifyCaptain,verifyFullWarband,captureDream,verifyDream,captureDreadguard,verifyDreadguard};
