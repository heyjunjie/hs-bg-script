'use strict';
const rule=require('../data/tavern-spell-mechanisms.json').rules.BG28_845,
 current=require('../data/current-visible-state'),read=require('../data/current-script-slots').read,
 dormant=e=>require('../data/current-activity').read(e,'DORMANT').value;
const integer=n=>Number.isSafeInteger(n)&&n>=0,positive=n=>integer(n)&&n>0,
 plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),normalize=r=>r==='MECHANICAL'?'MECH':r==='QUILLBOAR'?'QUILBOAR':r;
let native;
function nativeApi(){
 const engine=require('../simulator').getEngine();
 if(engine.version!=='1.1.773'||engine.refVersion!=='3.0.218')return null;
 if(native?.engine!==engine){
  const fs=require('fs'),path=require('path'),Module=require('module'),
   dir=path.dirname(require.resolve('@firestone-hs/simulate-bgs-battle/package.json',
    engine.baseDir?{paths:[path.join(engine.baseDir,'node_modules')]}:undefined)),
   file=path.join(dir,'dist/cards/impl/bg-spell/natural-blessing.js'),bytes=fs.readFileSync(file);
  if(require('crypto').createHash('sha256').update(bytes).digest('hex')!=='e7e22cb38cf22d560b58773037858dcc6e3f99fedb3a6a3784329266bc11ad11')return null;
  const exposed=new Module(file,module);exposed.filename=file;exposed.paths=Module._nodeModulePaths(path.dirname(file));
  exposed._compile(bytes.toString('utf8').replace('const doMinionsShareType =','let doMinionsShareType =')
   +'\nexports.currentSharesTypes=doMinionsShareType;\nexports.withCurrentTypes=(match,invoke)=>{const old=doMinionsShareType;'
   +'doMinionsShareType=match;try{return invoke();}finally{doMinionsShareType=old;}};',file);
  native={engine,match:exposed.exports.currentSharesTypes,cast:exposed.exports.NaturalBlessing.castTavernSpell,
   withCurrentTypes:exposed.exports.withCurrentTypes,isCorrectTribe:require(path.join(dir,'dist/utils')).isCorrectTribe};
 }
 return native;
}
function sharesTypes(a,b,cardFor,racesA=null,racesB=null){
 const left=racesA??cardFor(a.cardId)?.races,right=racesB??cardFor(b.cardId)?.races,api=nativeApi();
 if(!api||!Array.isArray(left)||!Array.isArray(right))return null;
 if(racesA||racesB||left.includes('ALL')||right.includes('ALL')){
  if(!api.engine.effectiveTribes?.bound)return null;
  const sdkName=r=>api.engine.Race[r]!=null?r:({MECH:'MECHANICAL',QUILBOAR:'QUILLBOAR'}[r]??r),
   aTypes=left.map(sdkName),bTypes=right.map(sdkName);
  if([...aTypes,...bTypes].some(r=>!Number.isInteger(api.engine.Race[r])))return null;
  // Use the SDK's wildcard predicate on both sides. A typeless minion still
  // has no shared tribe, including when the selected target is ALL.
  return aTypes.some(r=>api.isCorrectTribe(bTypes,api.engine.Race[r]))
   ||bTypes.some(r=>api.isCorrectTribe(aTypes,api.engine.Race[r]));
 }
 return api.match(a,b,{getCard:cardFor});
}
function castWithCurrentTypes(cardId,cast,typesById,cardFor){
 const api=nativeApi();if(!api)throw Error('nature-current-native-cast-unbound');
 return api.withCurrentTypes((a,b)=>{
  const ca=cardFor(a.cardId),cb=cardFor(b.cardId);
  if(ca&&ca.type!=='Minion'||cb&&cb.type!=='Minion')return false;
  const left=typesById.get(a.entityId),right=typesById.get(b.entityId),
   result=left&&right?sharesTypes(a,b,cardFor,left,right):null;
  if(result===null)throw Object.assign(new Error('nature-current-native-recipient-types-unbound'),{sdkBoundary:true});
  return result;
 },()=>api.cast(cardId,cast));
}
function portraitBinding(ctx,cardFor){
 const rows=(ctx.trinkets||[]).filter(e=>e.cardId==='BG32_MagicItem_894');if(!rows.length)return false;
 const c=cardFor('BG32_MagicItem_894'),f=require('../data/card-catalog.json').records.BG32_MagicItem_894;
 if(c?.dbfId!==121141||c.set!=='Battlegrounds'||c.type!=='Battleground_trinket'||plain(c.text)!==plain(f.printed.text)
  ||rows.some(e=>!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
   ||e.tags.SILENCED||e.tags.DORMANT||e.tags.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==plain(c.text)))return null;
 return rows.map(e=>({entityId:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE})).sort((a,b)=>a.entityId-b.entityId);
}
function definitionMatches(c){
 return c?.id==='BG28_845'&&c.dbfId===rule.dbfId&&c.type==='Battleground_spell'&&c.set==='Battlegrounds'
  &&c.cost===2&&c.otherTags?.includes('TARGETS_MINION')&&plain(c.text)===plain(rule.sourceText)
  &&rule.printedSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n&&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===n);
}
// Target/purchase assessment only. This does not grant a deterministic native
// transition, future-shop aura, or an effect receipt.
function choose({source,sourcePurchaseCost,targets,ctx,brain,profile,allowZeroPrimary=false,allowUnownedPrimary=false}){
 const reject=reason=>({target:null,supported:false,reason,audit:{cardId:'BG28_845',policy:'tribe-current-minions-buff',boundary:reason}}),
  owner=ctx.playerId,shopOwner=ctx.botPlayerId,t=source?.tags||{},id=source?.id??source?.entityId;
 if(!positive(owner)||!positive(id)||source?.cardId!=='BG28_845'||!positive(shopOwner)||shopOwner===owner
  ||![t.TAG_SCRIPT_DATA_NUM_1,t.TAG_SCRIPT_DATA_NUM_2].every(integer)
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)
  ||!['CONTROLLER','ZONE','CARDTYPE','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].every(k=>current.currentTag(source,k))
  ||!require('../data/current-script-slots').unused(source,3))return reject('自然祝福当前身份或强化槽位未核实');
 const fromHand=t.CONTROLLER===owner&&t.ZONE==='HAND'&&(ctx.hand||[]).some(e=>e.id===id&&e.cardId===source.cardId),
  fromShop=integer(sourcePurchaseCost)&&t.CONTROLLER===shopOwner&&t.ZONE==='PLAY'&&(ctx.shop||[]).some(e=>e.id===id&&e.cardId===source.cardId);
 if(!fromHand&&!fromShop)return reject('自然祝福未处于当前手牌或待购买酒馆位置');
 const attack=read(source,1).value,health=read(source,2).value;
 if(![attack,health].every(integer)||profile.effect.attack!==attack||profile.effect.health!==health)return reject('自然祝福当前强化数值未知');
 if(attack===0&&health===0&&!allowZeroPrimary)return reject('自然祝福当前属性收益为零；额外施放收益需要独立机制核验');
 const allowedText=[plain(rule.sourceText),plain(rule.sourceText).replaceAll('{0}',String(attack)).replaceAll('{1}',String(health))];
 if(t.CARDTEXT!=null&&(!current.currentTag(source,'CARDTEXT')||!allowedText.includes(plain(t.CARDTEXT)))
  ||source.cardText!=null&&!allowedText.includes(plain(source.cardText)))
  return reject('自然祝福当前文本与本版规则不符');
 const portrait=portraitBinding(ctx,id=>brain.card(id));
 if(portrait===null)return reject('祝福肖像的当前身份或归属未核实');
 const board=ctx.board||[],shop=(ctx.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION'),hand=(ctx.hand||[]).filter(e=>e.tags?.CARDTYPE==='MINION'),inventory=[...board,...shop,...(portrait?hand:[])];
 if(new Set(inventory.map(e=>e.id)).size!==inventory.length)return reject('自然祝福当前实体集合重复');
 const races=new Map(),typeRoster=[];
 for(const [zone,rows,controller]of [['PLAY',board,owner],['PLAY',shop,shopOwner],['HAND',portrait?hand:[],owner]])for(const e of rows){
  const c=brain.card(e.cardId),r=c?.races?.map(normalize),et=e.tags||{};
  if(!positive(e.id)||c?.id!==e.cardId||c.type!=='Minion'||!positive(c.dbfId)||!Array.isArray(r)||new Set(r).size!==r.length
   ||et.CONTROLLER!==controller||et.ZONE!==zone||et.CARDTYPE!=='MINION'||!['CONTROLLER','ZONE','CARDTYPE'].every(k=>current.currentTag(e,k))
   ||et.CARDRACE!=null&&(!current.currentTag(e,'CARDRACE')||et.CARDRACE!==c.tags?.CARDRACE&&!r.includes(normalize(et.CARDRACE)))
   ||et.CARDRACE2!=null&&(!current.currentTag(e,'CARDRACE2')||et.CARDRACE2!==c.tags?.CARDRACE2&&!r.includes(normalize(et.CARDRACE2))))
   return reject('自然祝福当前受益实体的身份或类型未知');
  const effective=require('../data/current-effective-races').read(e,ctx,id=>brain.card(id));
  if(!effective)return reject('自然祝福当前类型或变化来源未核实');
  races.set(e.id,effective.races.map(normalize));
  typeRoster.push({entityId:e.id,cardId:e.cardId,races:effective.races.map(normalize),modifier:effective.modifier});
 }
 const candidates=[];
 for(const e of inventory.filter(e=>targets.includes(e.id))){
  const selected=races.get(e.id);if(!selected.length||dormant(e)!==false)continue;
  const selectedRaces=selected.slice().sort(),race=selectedRaces.join('+');if(candidates.some(c=>c.race===race))continue;
  const matching=new Map(inventory.map(u=>[u.id,sharesTypes(u,e,id=>brain.card(id),races.get(u.id),selected)]));
  if([...matching.values()].some(v=>v===null))return reject('自然祝福固定规则库类型匹配不可用');
  const relevant=[...board,...shop,...(portrait?hand:[])].filter(u=>matching.get(u.id));
  if(relevant.some(u=>dormant(u)===null))continue;
  const owned=board.filter(u=>matching.get(u.id)&&dormant(u)===false),
   unowned=shop.filter(u=>matching.get(u.id)&&dormant(u)===false),
   held=portrait?hand.filter(u=>matching.get(u.id)&&dormant(u)===false):[];
  candidates.push({race,selectedRaces,target:e.id,boardCount:owned.length,shopCount:unowned.length,handCount:held.length,
   ownedCurrentRecipients:[...owned.map(u=>({entityId:u.id,cardId:u.cardId,zone:'board',controller:owner,attack,health})),
    ...held.map(u=>({entityId:u.id,cardId:u.cardId,zone:'hand',controller:owner,attack,health}))],
   unownedCurrentRecipients:unowned.map(u=>({entityId:u.id,cardId:u.cardId,zone:'shop',controller:shopOwner,attack,health})),
   value:(owned.length+held.length)*(attack+health)*.12,scope:'current-owned-board-and-bound-portrait-hand; unowned-shop-not-credited; future-shop-unmodeled'});
 }
 candidates.sort((a,b)=>b.value-a.value||a.target-b.target);
 const best=candidates.find(c=>c.boardCount>0||c.handCount>0||allowUnownedPrimary&&c.shopCount>0);if(!best)return reject('自然祝福没有可核实的当前已拥有场上受益集合');
 return {target:best.target,supported:true,profile,audit:{cardId:'BG28_845',policy:'tribe-current-minions-buff',selectedRace:best.race,selectedTarget:best.target,
  selectedRaces:best.selectedRaces,portraitBinding:portrait||null,typeRoster:typeRoster.sort((a,b)=>a.entityId-b.entityId),
  ownedCurrentRecipients:best.ownedCurrentRecipients,unownedCurrentRecipients:best.unownedCurrentRecipients,scope:best.scope,candidates}};
}
module.exports={definitionMatches,choose,sharesTypes,portraitBinding,castWithCurrentTypes};
