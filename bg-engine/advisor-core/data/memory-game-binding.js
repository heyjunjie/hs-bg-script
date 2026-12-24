'use strict';
// Consumer-side mapping only. Never copy log identifiers into producer data.
// Binding authority is plain BgState data, so serialization preserves it;
// a module-global cache is not evidence of identity in another worker.
const crypto=require('node:crypto');
const {visible,currentTag}=require('./current-visible-state');
const {Step}=require('@firestone-hs/reference-data');
const integer=n=>Number.isSafeInteger(n)&&n>0;
const text=s=>typeof s==='string'&&s.trim().length>0;
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const zones={1:'PLAY',3:'HAND'};
// Only derived read work is shared within one synchronous decision. Payloads
// still resolve against the original proof/store on every binding attempt.
const readScopes=new WeakMap();
const currentReadScope=state=>readScopes.get(state);
function withReadScope(state,fn){
 if(readScopes.has(state))return fn();
 readScopes.set(state,{context:null});
 try{return fn();}finally{readScopes.delete(state);}
}
// Same-build PE-only evidence managed-state-enum-audit/state-enum.txt:
// Assembly-CSharp SHA786376bd... TAG_STATE RUNNING=2, COMPLETE=3.
function phaseOf(frame){
 if(frame.state===3)return 'over';
 if(frame.state!==2)return null;
 if(frame.step===Step.BEGIN_MULLIGAN)return 'heroSelect';
 // Recruit end triggers still expose the same owned entities and counters.
 // MAIN_END observations do not expose recruit actions (see legalActions).
 if([Step.MAIN_ACTION,Step.MAIN_END].includes(frame.step)&&frame.turn%2===1)return 'recruit';
 // Own-start triggers precede MAIN_ACTION; BgState still carries combat.
 if([Step.MAIN_READY,Step.MAIN_START_TRIGGERS].includes(frame.step)&&frame.turn%2===1)return 'own-start';
 if(frame.step===Step.MAIN_START_TRIGGERS&&frame.turn%2===0)return 'combat';
 return null; // Transitional/unproven steps do not inherit the log's phase.
}
function contextForState(state){
 const scope=readScopes.get(state);
 if(scope?.context)return scope.context;
 const proof=state?.memoryGameProof,me=state?.humanPlayer?.();
 if(!proof||!me)return null;
 if(!state.memoryEpochBinding||state.memoryEpochBinding.proofId!==proof.id)
  state.memoryEpochBinding={proofId:proof.id,principal:null,epochId:null,invalidated:null};
 const heroId=state.entities.get(me.entityId)?.tags.HERO_ENTITY;
 const hero=state.entities.get(heroId);
 const shopOwner=state.botPlayer?.()?.playerId,offers=new Set(state.phase==='recruit'?(state.parser.options?.list||[])
  .filter(o=>o.error==='NONE'&&state.entities.get(o.entityId)?.cardId==='TB_BaconShop_DragBuy')
  .flatMap(o=>(o.targets||[]).filter(t=>t.error==='NONE').map(t=>t.entityId)):[]);
 const pool=typeof state.activeRows==='function'?state.activeRows():state.entities.values();
 const anchors=[...pool].filter(e=>(e.tags?.CONTROLLER===me.playerId
   ||e.tags?.CONTROLLER===shopOwner&&e.tags.ZONE==='PLAY'&&offers.has(e.id))
  &&visible(e,{types:['HERO','MINION','SPELL','BATTLEGROUND_SPELL'],zones:['PLAY','HAND']})
  &&['ZONE','CONTROLLER','CARDTYPE'].every(k=>currentTag(e,k)))
  .map(e=>({entityId:e.id,cardId:e.cardId,zone:e.tags.ZONE,controller:e.tags.CONTROLLER}));
 const game=state.entities.get(state.parser.gameEntityId)?.tags||{};
 const context={proof,store:state.memoryEpochBinding,gameId:state.gameId,turn:state.turn,phase:state.phase,
  localPlayerId:me.playerId,hero:hero?{entityId:hero.id,cardId:hero.cardId}:null,
  gameEntityId:state.parser.gameEntityId,logTurn:game.TURN,
  logStep:typeof game.STEP==='number'?game.STEP:Step[game.STEP],
  logState:typeof game.STATE==='number'?game.STATE:({INVALID:0,LOADING:1,RUNNING:2,COMPLETE:3})[game.STATE],anchors};
 if(scope)scope.context=context;
 return context;
}
function resolveBinding(payload,ctx){
 const reject=reason=>({complete:false,reason,epochId:null,basis:'independent-client-epoch-to-live-log-session'});
 const source=payload?.source,frame=payload?.frame,proof=ctx?.proof,store=ctx?.store;
 if(!proof||proof.kind!=='observed-live-create-game'||!text(proof.id)||!text(proof.sourceLog)
  ||!Number.isFinite(proof.observedAt)||proof.gameId!==ctx.gameId||!integer(proof.gameOrdinal)
  ||!store||store.proofId!==proof.id)return reject('no-live-create-game-proof');
 if(!source||!integer(source.processId)||!/^\d+$/.test(source.processCreatedFileTime||'')
  ||!text(source.readerGeneration)||!text(source.clientGameUuid))return reject('source-epoch-incomplete');
 const principal=[source.processId,source.processCreatedFileTime,source.clientGameUuid];
 if(store.principal&&JSON.stringify(store.principal)!==JSON.stringify(principal))
  store.invalidated='source-game-changed-without-new-log-create';
 if(store.invalidated)return reject(store.invalidated);
 const start=frame?.readStartedAt*1000,end=frame?.readCompletedAt*1000;
 if(frame?.consistent!==true||!integer(frame.sequence)||frame.createPhase!==2||![0,2].includes(frame.resetPhase)
  ||![start,end].every(Number.isFinite)||start<proof.observedAt||end<start||end-start>3000
  ||Math.abs(payload.capturedAt*1000-end)>1)return reject('frame-or-read-window-unproven');
 if(frame.gameEntityId!==ctx.gameEntityId||frame.turn!==ctx.turn||frame.turn!==ctx.logTurn
  ||frame.step!==ctx.logStep||frame.state!==ctx.logState
  ||(phaseOf(frame)==='own-start'?!['combat','recruit'].includes(ctx.phase):phaseOf(frame)!==ctx.phase))
  return reject('current-game-turn-step-phase-mismatch');
 const locals=(payload.players||[]).filter(p=>p.isLocal===true);
 if(locals.length!==1||payload.localPlayerId!==ctx.localPlayerId||locals[0].playerId!==ctx.localPlayerId
  ||locals[0].heroEntityId!==ctx.hero?.entityId||locals[0].heroCardId!==ctx.hero?.cardId)
  return reject('local-player-hero-mismatch');
 const rows=new Map((payload.entities||[]).map(r=>[r.entityId,r]));
 if(rows.size!==payload.entities?.length)return reject('duplicate-entity-identity');
 const anchors=ctx.anchors||[];
 const continuing=!!store.principal;
 if(!anchors.some(a=>a.entityId===ctx.hero?.entityId)
  ||!continuing&&(anchors.length<3||anchors.filter(a=>a.entityId!==ctx.hero?.entityId).length<2))return reject('multiple-current-anchors-missing');
 for(const a of anchors){
  const r=rows.get(a.entityId),zone=typeof r?.zone==='number'?zones[r.zone]:r?.zone;
  if(!r||r.cardId!==a.cardId||zone!==a.zone||r.controller!==a.controller)
   return reject('current-entity-identity-mismatch');
 }
 const epochId=digest([...principal,source.readerGeneration]);
 if(store.epochId!==epochId){
  store.previousEpochId=store.epochId;store.epochId=epochId;store.principal=principal;
  store.mappedAt=end;store.anchorIds=anchors.map(a=>a.entityId);store.gameId=ctx.gameId;
 }
 return {complete:true,reason:null,epochId,basis:'independent-client-epoch-to-live-log-session',
  ...(continuing&&anchors.length<3?{continuityBasis:'same-bound-independent-client-game'}:{}),
  proofId:proof.id,gameId:ctx.gameId,clientGameUuid:source.clientGameUuid,mappedAt:store.mappedAt,
  readStartedAt:start,readCompletedAt:end,sequence:frame.sequence,anchorIds:store.anchorIds};
}
module.exports={contextForState,resolveBinding,withReadScope,currentReadScope};
