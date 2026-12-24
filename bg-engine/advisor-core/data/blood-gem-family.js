'use strict';
// Four frozen playable gem forms share quality, repeats and cast callbacks.
// Their conditional keywords remain distinct, rather than aliases of GEM.
const catalog=require('./card-catalog.json').records,
 keywords={BG20_GEM:null,BG20_GEM_DivineShield:'DIVINE_SHIELD',BG20_GEM_Reborn:'REBORN',BG20_GEM_Taunt:'TAUNT'},
 IDS=new Set(Object.keys(keywords)),current=require('./current-visible-state'),activity=require('./current-activity'),
 sageAmounts=new Map([['BG20_HERO_103_Buddy',1],['BG20_HERO_103_Buddy_G',2]]);
const { SEASON_15_BUILD }=require('./season-card-data');
function bloodbinderGem(entity, clientBuild) {
 const tags=entity?.tags;
 return clientBuild===SEASON_15_BUILD&&entity?.cardId==='BG20_GEM'&&tags?.CARDTYPE==='SPELL'
  &&Number.isSafeInteger(tags.CREATOR)&&tags.CREATOR>0
  &&(tags.CREATOR_DBID===126583||tags.CREATOR_DBID===127389)
  &&current.currentTag(entity,'CREATOR')&&current.currentTag(entity,'CREATOR_DBID');
}
function spec(id){const r=IDS.has(id)&&catalog[id];return r?{cardId:id,dbfId:r.identity.dbfId,
 text:r.printed.templateText,keyword:keywords[id]}:null;}
function definitionBound(card){const r=spec(card?.id);return !!r&&card.dbfId===r.dbfId&&card.type==='Spell'
 &&card.set==='Battlegrounds'&&card.text===r.text&&(card.tags?.CARDTEXT==null||card.tags.CARDTEXT===r.text)
 &&Array.from({length:6},(_,i)=>i+1).every(n=>(card.scriptNums?.[n-1]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===(n<=2?1:null));}

function automaticApplicationRule({identity,printed}){
 if(identity?.cardId!=='BG20_GEM_No_Impact'||identity.dbfId!==73635||printed.type!=='SPELL'||printed.set!=='BATTLEGROUNDS'
  ||printed.templateText!==''||printed.cost!==0||printed.scriptSlots?.[0]!==1||printed.scriptSlots?.[1]!==1)return null;
 const event='source-linked-automatic-gem',duration='from-creating-effect',
  targets={selector:'observed-power-target',owner:'self',zone:'BOARD',cardType:'MINION',count:1};
 return {triggers:[{event,owner:'self'}],targets,duration,executionStatus:'automatic-effect-only',
  effects:[{operation:'apply-blood-gem-pair',trigger:event,targets,duration,
   attack:{slot:1,value:null,basis:'current-script-slot'},health:{slot:2,value:null,basis:'current-script-slot'}}],
  observationRequired:['creating-source','closed-power-and-current-gem-pair','actual-recipient-gem-attachment'],
  semanticUnresolved:['automatic-gem-other-callbacks-and-source-dependent-retention-unverified']};
}

function copyRequests(ctx,cardFor,primaryRequested){
 const sources=[];
 for(const row of ctx.board||[]){
  const additionalPerGem=sageAmounts.get(row.cardId);
  if(!additionalPerGem)continue;
  if(!current.visible(row,{zones:['PLAY']})||row.tags.CONTROLLER!==ctx.playerId)return null;
  const silenced=activity.read(row,'SILENCED').value,dormant=activity.read(row,'DORMANT').value;
  if(silenced===true||dormant===true)continue;
  const card=cardFor(row.cardId),printed=catalog[row.cardId];
  if(silenced!==false||dormant!==false||card?.id!==row.cardId||card.dbfId!==printed.identity.dbfId
   ||card.set!=='Battlegrounds'||card.type!=='Minion'||card.text!==(printed.printed.templateText??printed.printed.text)
   ||row.tags.CARDTEXT!=null&&(!current.currentTag(row,'CARDTEXT')||row.tags.CARDTEXT!==card.text))return null;
  sources.push({entityId:row.id,cardId:row.cardId,additionalPerGem});
 }
 sources.sort((a,b)=>a.entityId-b.entityId);
 return {primaryRequested,sources,additionalRequested:primaryRequested*sources.reduce((total,source)=>total+source.additionalPerGem,0)};
}

function arrivalSource(expected,event,creator,{targetFrameId}){
 const target=expected.generationSourceEntityId;
 if(!expected.bloodGemCopies)return creator===target?target:null;
 const targetIndex=event.causes.findIndex(frame=>frame.frameId===targetFrameId);
 if(targetIndex===-1)return null;
 const copyFrame=event.causes.findLast((frame,index)=>index>targetIndex&&sageAmounts.has(frame.cardId));
 if(!copyFrame)return creator===target?target:null;
 const copy=expected.bloodGemCopies.sources.find(source=>source.entityId===copyFrame.entityId&&source.cardId===copyFrame.cardId);
 // Extra arrivals require the observed copy actor beneath this same production.
 return copy&&copyFrame.channel==='PowerTaskList'&&copyFrame.owner===expected.owner&&['POWER','TRIGGER'].includes(copyFrame.type)
  &&(creator===copy.entityId||creator===target)?copy.entityId:null;
}

module.exports={IDS,spec,definitionBound,automaticApplicationRule,isGem:id=>IDS.has(id),bloodbinderGem,copyRequests,arrivalSource};
