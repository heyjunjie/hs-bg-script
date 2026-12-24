'use strict';
// Conditional next-combat entitlement. Neither a planned cast nor a combat
// probability credits spendable gold or the player's unconditional turn bank.
const runtime=require('./spell-runtime-context'),equal=require('node:util').isDeepStrictEqual;
const CARD_ID='BG28_884',MARKER_ID='BG28_884e',SCHEMA='combat-outcome-income-use/v1';
const SOURCE_DBF=require('../data/card-catalog.json').records[CARD_ID].identity.dbfId;
function project(draft,expected){
 const bank=draft.scheduledGold??{schema:'scheduled-gold/v1',context:expected.context,nextTurnGold:null,overdrawnGold:null,
  projected:[],unknown:['scheduled-gold-player-bank-unobserved']};
 draft.scheduledGold={...bank,combatOutcomePending:[...(bank.combatOutcomePending||[]),{
  schema:SCHEMA,context:{...expected.context},sourceEntityId:expected.sourceEntityId,sourceCardId:expected.sourceCardId,
  winGold:expected.winGold,tieGold:expected.tieGold,castCount:expected.castCount,
  projected:true,observed:false,explicitUnknown:expected.explicitUnknown}]};
}
function conditionalDividend(bank,rawOdds,context){
 const stamp=runtime.stamp(context),rows=bank?.combatOutcomePending||[];
 if(!stamp||!equal(bank?.context,stamp))return null;
 const won=rawOdds?.won,tied=rawOdds?.tied;
 if(!Number.isFinite(won)||!Number.isFinite(tied)||won<0||tied<0||won+tied>1)return null;
 const current=rows.filter(row=>row.schema===SCHEMA&&equal(row.context,stamp)&&row.sourceCardId===CARD_ID);
 // Each original spell owns one entitlement. A repeated installation remains
 // unresolved for that source without erasing independently bound installs.
 const known=current.filter((row,i)=>Number.isSafeInteger(row.sourceEntityId)&&row.sourceEntityId>0&&row.winGold===3&&row.tieGold===1
   &&!row.explicitUnknown&&(row.observed===true&&row.installationCount===1||row.projected===true&&row.castCount===1)
   &&!current.some((other,j)=>i!==j&&other.sourceEntityId===row.sourceEntityId));
 return {expectedGold:known.reduce((sum,row)=>sum+row.winGold*won+row.tieGold*tied,0),
  pendingCount:known.length,unpricedCount:rows.length-known.length,currentGoldGain:0,actualGainConfirmed:false,
  basis:'same-context-next-combat-won-tied-probabilities; no-future-weight-applied'};
}

function pendingInstallations(state){
 const current=require('../data/current-visible-state'),owner=state.humanPlayer?.()?.playerId;
 return [...state.entities.values()].filter(raw=>raw.cardId===MARKER_ID).map(raw=>state.currentEntity?.(raw)??raw)
  .filter(e=>e.cardId===MARKER_ID&&e.tags?.CONTROLLER===owner
   &&current.visible(e,{types:['ENCHANTMENT'],zones:[e.tags.ZONE]}))
  .map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,controller:owner,zone:e.tags.ZONE,
   attachedEntityId:current.currentTag(e,'ATTACHED')?e.tags.ATTACHED??null:null,
   creatorEntityId:current.currentTag(e,'CREATOR')?e.tags.CREATOR??null:null,
   creatorDbfId:current.currentTag(e,'CREATOR_DBID')?e.tags.CREATOR_DBID??null:null,
   transitions:structuredClone(e.zoneTransitions||[])}));
}
function installation(row,{owner,playerEntityId,sourceId,afterLine,throughLine,openFrameIds}){
 if(row.zone!=='PLAY'||row.controller!==owner||playerEntityId==null||row.attachedEntityId!==playerEntityId
  ||row.creatorEntityId!==sourceId||row.creatorDbfId!==SOURCE_DBF)return null;
 for(const moved of row.transitions){
  if(moved.cardId!==MARKER_ID||moved.from!=='SETASIDE'||moved.to!=='PLAY'||moved.channel!=='PowerTaskList'
   ||moved.line<=afterLine||moved.line>throughLine)continue;
  const causes=(moved.causes||[]).filter(f=>f.entityId===sourceId&&f.cardId===CARD_ID&&f.owner===owner
   &&f.channel==='PowerTaskList'&&f.line>afterLine&&f.line<=moved.line&&!openFrameIds?.includes(f.frameId)),
   primary=causes.findLast(f=>f.type==='POWER');
  if(primary)return {line:moved.line,primary,play:causes.findLast(f=>f.type==='PLAY')};
 }
 return null;
}
function settledOwnedPlay(source,proof){
 const frame=proof?.play;
 if(!frame||source.tags.ZONE!=='GRAVEYARD')return false;
 const started=source.zoneTransitions?.find(t=>t.cardId===CARD_ID&&t.from==='HAND'&&t.to==='PLAY'
  &&t.channel==='PowerTaskList'&&t.line>frame.line&&t.line<=proof.primary.line&&t.causes?.some(f=>f.frameId===frame.frameId));
 return !!started&&source.zoneTransitions.some(t=>t.cardId===CARD_ID&&t.from==='PLAY'&&t.to==='GRAVEYARD'
  &&t.channel==='PowerTaskList'&&t.line>=proof.line&&t.causes?.some(f=>f.frameId===frame.frameId));
}
function observe(state){
 const context=runtime.observedStamp(state);if(!context)return [];
 const active=pendingInstallations(state).filter(marker=>marker.zone==='PLAY');
 if(!active.length)return [];
 const ledger=state.parser?.lifeResourceLedger?.(),game=state.entities.get(state.parser?.gameEntityId),
  turn=game?.tagSources?.TURN,turnBound=game?.tags.TURN===context.turn&&turn?.channel==='PowerTaskList',
  openFrameIds=ledger?.frames.map(f=>f.frameId),playerEntityId=state.humanPlayer()?.entityId;
 return active.map(marker=>{
  const raw=state.entities.get(marker.creatorEntityId),source=raw&&(state.currentEntity?.(raw)??raw),
   sourceEntityId=source?.cardId===CARD_ID&&source.tags?.CONTROLLER===context.playerId?(source.id??source.entityId):null,
   singleMarker=!active.some(other=>other.entityId!==marker.entityId&&other.creatorEntityId===marker.creatorEntityId),
   proof=singleMarker&&sourceEntityId&&turnBound&&ledger&&!ledger.lost&&installation(marker,{
    owner:context.playerId,playerEntityId,sourceId:sourceEntityId,afterLine:turn.line,throughLine:state.parser.lineNumber,openFrameIds}),
   installed=proof&&settledOwnedPlay(source,proof);
  return {schema:SCHEMA,context,sourceEntityId,sourceCardId:CARD_ID,markerEntityId:marker.entityId,
   markerCardId:marker.cardId,attachedEntityId:marker.attachedEntityId,creatorEntityId:marker.creatorEntityId,
   winGold:3,tieGold:1,castCount:null,observed:true,projected:false,
   ...(installed?{installationCount:1,installationLine:proof.line}:{}),
   explicitUnknown:installed?null:'combat-income-marker-runtime-and-multiplicity-unproven'};
 });
}
function settlements(state){
 const now=runtime.observedStamp(state),combat=state.lastCombat;
 if(!now||combat?.gameId!==now.gameId||combat.turn+1!==now.turn
  ||!['won','tied','lost'].includes(combat.actual)||!combat.combatIncome?.length)return [];
 const ledger=state.parser.lifeResourceLedger();
 if(ledger.lost)return [];
 const paid=require('./scheduled-trinket-income').sourceIncomePayments(state,{sourceCardIds:[MARKER_ID]});
 return combat.combatIncome.flatMap(e=>{
  if(e.context.playerId!==now.playerId)return [];
  const marker=state.entities.get(e.markerEntityId);
  const used=marker?.zoneTransitions?.findLast(z=>z.line>e.installationLine&&z.cardId===MARKER_ID
   &&z.from==='PLAY'&&z.to==='GRAVEYARD'&&z.channel==='PowerTaskList');
  const trigger=used?.causes?.findLast(f=>f.type==='TRIGGER'&&f.cardId===MARKER_ID&&f.entityId===e.markerEntityId
   &&f.owner===now.playerId&&f.channel==='PowerTaskList');
  const frame=trigger&&ledger.identityFrames.find(f=>f.frameId===trigger.frameId&&f.completed&&f.completedAtSource.line>=used.line
   &&f.gameTurn===now.turn&&['MAIN_READY','MAIN_START_TRIGGERS'].includes(f.gameStep));
  if(!frame)return [];
  const payment=paid.find(p=>p.source.frameId===frame.frameId),
   expectedGold=combat.actual==='won'?e.winGold:combat.actual==='tied'?e.tieGold:0,
   observedGold=payment?.observedCurrentGoldGain??(expectedGold===0?0:null);
  return [{schema:'combat-outcome-income-settlement/v1',context:now,combatTurn:combat.turn,result:combat.actual,
   resultEvidence:combat.resultEvidence,sourceEntityId:e.sourceEntityId,sourceCardId:CARD_ID,markerEntityId:e.markerEntityId,
   expectedGold,observedGold,actualGainConfirmed:observedGold===expectedGold,trainingLabel:false,
   evidence:{installationLine:e.installationLine,consumedLine:used.line,frameId:frame.frameId,endLine:frame.completedAtSource.line,
    creditLines:payment?.evidence.credits.map(row=>row.line)??[]}}];
 });
}
module.exports={CARD_ID,MARKER_ID,SCHEMA,project,conditionalDividend,pendingInstallations,installation,observe,settlements};
