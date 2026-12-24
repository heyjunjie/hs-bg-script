'use strict';
const {present}=require('../data/observed-values');
const {KEYS,fields,knowledge}=require('../data/current-bonus-keywords'),slots=require('../data/current-script-slots'),
 runtime=require('./spell-runtime-context'),same=require('node:util').isDeepStrictEqual;
const ID='BG32_337',MARK='BG32_337e',AMOUNTS=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
function effect(effect,board){
 if(effect?.keywordRepeatsApplied)return effect;
 const count=1+KEYS.filter(k=>board.some(e=>present(e.tags?.[k]))).length;
 return {...effect,attack:effect.attack*count,health:effect.health*count,keywordRepeatsApplied:true,
  keywordStewPrimary:{attack:effect.attack,health:effect.health,count}};
}
function inspect(node,action,cardFor){
 if(action?.kind!=='play'||action.cardId!==ID||action.target==null)return null;
 const spell=node.hand.find(e=>e.id===action.entityId&&e.cardId===ID),context=runtime.stamp(node);
 if(!context||spell?.tags.CONTROLLER!==node.playerId||spell.tags.ZONE!=='HAND'
  ||!require('./tavern-spell-primary').primaryDefinitionMatches(ID,cardFor(ID)))return null;
 const scope=node.board.some(u=>u.id===action.target)?'board':'shop',target=node[scope].find(u=>u.id===action.target);
 if(target?.tags.CARDTYPE!=='MINION'||target.tags.ZONE!=='PLAY'||target.tags.DORMANT||
  target.tags.CONTROLLER!==(scope==='board'?node.playerId:node.botPlayerId))return null;
 const attack=slots.read(spell,1).value,health=slots.read(spell,2).value;
 if(![attack,health,target.tags.ATK,target.tags.HEALTH].every(Number.isSafeInteger)||!slots.unused(spell,4))return null;
 const keywords=[],known=node.board.map(u=>({tags:u.tags,fields:knowledge(u)}));
 for(const [field,tag]of Object.entries(fields).filter(([,tag])=>KEYS.includes(tag))){
  if(known.some(u=>u.fields[field]&&present(u.tags[tag])))keywords.push(tag);
  else if(known.some(u=>!u.fields[field]))return null;
 }
 const counter=slots.read(spell,3).value;
 if(counter!=null?counter!==keywords.length:Object.hasOwn(spell.tags,'TAG_SCRIPT_DATA_NUM_3'))return null;
 return {context,sourceId:spell.id,cardId:ID,targetId:target.id,targetCardId:target.cardId,scope,
  owner:target.tags.CONTROLLER,attack,health,keywords,count:1+keywords.length};
}
function primaryCandidate({ctx,brain,action,entity,targetId,durationMs}){
 const base={...action,cardId:ID,target:targetId,spellSource:'tavern'};
 const bind=node=>{const known=inspect(node,base,id=>brain.card(id));
  return known?{...base,keywordStewExpected:known,reason:'按当前法术槽和我方实际关键词比较海鲜乱炖；附加效果到账后重算'}:null;};
 const first=bind(ctx);if(!first)return [];
 return [{action:first,actionForState:bind,handEntity:entity.id,cost:0,utility:0,durationMs,terminal:true,
  modelBoundary:'stew-primary-awaits-observed-cast-callbacks',validate:node=>!!bind(node),apply:(draft,node)=>{
   const e=bind(node)?.keywordStewExpected;if(!e)return false;
   const attack=e.attack*e.count,health=e.health*e.count;
   draft[e.scope]=draft[e.scope].map(u=>u.id===targetId?{...u,tags:{...u.tags,ATK:u.tags.ATK+attack,HEALTH:u.tags.HEALTH+health}}:u);
   if(e.scope==='board')draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:String(e.sourceId),targetId:String(targetId),
    effectId:'keyword-stew-primary',phase:'recruit',lifetime:'permanent',attack,health,benefit:attack+health}];
   return true;
  }}];
}
function capture(state,action,cardFor){
 const e=action.keywordStewExpected,source=state.entities.get(e.sourceId),target=state.entities.get(e.targetId);
 const before=source?.tags.ZONE==='HAND'&&runtime.fromState(state,cardFor);
 const marks=[...state.entities.values()].filter(m=>m.cardId===MARK&&m.tags.CARDTYPE==='ENCHANTMENT'&&m.tags.ZONE==='PLAY'
  &&m.tags.ATTACHED===e.targetId&&m.tags.CONTROLLER===e.context.playerId).map(m=>({
   id:m.id,cardId:m.cardId,cardType:m.tags.CARDTYPE,controller:m.tags.CONTROLLER,zone:m.tags.ZONE,
   creator:m.tags.CREATOR,creatorDbf:m.tags.CREATOR_DBID,attached:m.tags.ATTACHED,
   scriptData:Object.fromEntries(Array.from({length:6},(_,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),slots.read(m,i+1).value])),
   updates:Object.fromEntries(AMOUNTS.map(k=>[k,m.tagSources?.[k]])),
   moves:m.zoneTransitions?.filter(z=>z.to==='PLAY'&&z.channel==='PowerTaskList')??[]}));
 return {context:runtime.observedStamp(state),line:state.parser.lineNumber,expected:before?inspect(before,action,cardFor):null,marks,
  sourceZone:source?.tags.ZONE,departure:source?.zoneTransitions?.filter(z=>z.from==='HAND'&&z.channel==='PowerTaskList')??[],
  target:target&&{id:target.id,cardId:target.cardId,owner:target.tags.CONTROLLER,zone:target.tags.ZONE,attack:target.tags.ATK,health:target.tags.HEALTH}};
}
function verify(action,before,after){
 const e=action.keywordStewExpected,p=before.keywordStewProof,q=after.keywordStewProof;
 if(!same(e,p?.expected)||!same(e.context,q?.context)||p.sourceZone!=='HAND'||!['GRAVEYARD','REMOVEDFROMGAME','SETASIDE'].includes(q.sourceZone))return false;
 const play=q.departure.find(z=>z.line>p.line&&z.causes?.some(f=>f.type==='PLAY'&&f.entityId===e.sourceId&&f.cardId===ID&&f.owner===e.context.playerId));
 const frame=play?.causes?.find(f=>f.type==='PLAY'&&f.entityId===e.sourceId&&f.cardId===ID);
 if(!frame||!q.target||q.target.id!==e.targetId||q.target.cardId!==e.targetCardId||q.target.owner!==e.owner||q.target.zone!=='PLAY')return false;
 const old=new Map(p.marks.map(m=>[m.id,m])),
  underCast=f=>f.frameId===frame.frameId&&f.type==='PLAY'&&f.entityId===e.sourceId&&f.cardId===ID&&f.owner===e.context.playerId,
  attributed=q.marks.filter(m=>{
   const previous=old.get(m.id);
   if(!previous)return m.creator===e.sourceId&&m.moves.some(z=>z.line>=play.line&&z.line<=q.line&&z.causes?.some(underCast));
   const changed=AMOUNTS.filter(k=>m.scriptData[k]!==previous.scriptData[k]);
   return changed.length>0&&changed.every(k=>{
    const update=m.updates[k];
    return update?.channel==='PowerTaskList'&&update.line>=play.line&&update.line<=q.line&&update.causes?.some(underCast);
   });
  }),
  amounts=require('./guide-magnetic-receipt').attachmentIncrements(attributed,old,e.context.playerId);
 if(!attributed.length||!amounts)return false;
 const gain=[amounts.attack,amounts.health],guide=action.guideSpellExpected,casts=guide?.castCount??1,
  grants=guide?(guide.primaryStatLifetimes||[]).filter(g=>g.targetId===e.targetId&&g.zone===e.scope&&g.duration==='permanent'):null,
  expected=grants?.length?grants.reduce((total,g)=>[total[0]+g.attack,total[1]+g.health],[0,0])
   :guide?null:[e.attack*e.count*casts,e.health*e.count*casts];
 if(!expected||gain[0]!==expected[0]||gain[1]!==expected[1])return false;
 const hostDelta=[p.target.attack,p.target.health,q.target.attack,q.target.health].every(Number.isSafeInteger)
  ?[q.target.attack-p.target.attack,q.target.health-p.target.health]:null;
 action.keywordStewReceipt={status:'confirmed',sourceId:e.sourceId,targetId:e.targetId,scope:e.scope,keywords:e.keywords,primaryCount:e.count,
  primaryGrantCount:grants?.length??e.count*casts,modeledCasts:casts,
  attack:gain[0],health:gain[1],markEntityIds:attributed.map(m=>m.id),ownedGain:e.scope==='board'?gain[0]+gain[1]:0,
  otherHostDelta:hostDelta?{attack:hostDelta[0]-gain[0],health:hostDelta[1]-gain[1]}:null};
 return true;
}
module.exports={effect,KEYS,inspect,primaryCandidate,capture,verify};
