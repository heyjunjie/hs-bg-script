'use strict';
const ID='BG36_MagicItem_402',DBF=134638,TEXT='获取一张残忍的精神鞭笞者。你的残忍的精神鞭笞者还会使相邻的随从获得属性值。',
 current=require('../data/current-visible-state'),integer=n=>Number.isSafeInteger(n)&&n>0;
function definitionMatches(c){return c?.id===ID&&c.dbfId===DBF&&c.type==='Battleground_trinket'&&c.set==='Battlegrounds'
 &&c.text===TEXT&&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===TEXT)&&c.tags?.AURA===1&&(c.tags?.BACON_TRINKET==null||c.tags.BACON_TRINKET===1)
 &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===null);}
const textMatches=value=>value==null||value===TEXT;
// Equipping the portrait in the lesser trinket slot supplies container tags
// 1=0, 4=126 and 6=1. The minion's own slots still supply the stat amounts.
const portraitSlotValues=[0,null,null,126,null,1];
const slotKey=n=>'TAG_SCRIPT_DATA_NUM_'+n;
const boundSlots=read=>portraitSlotValues.every((value,i)=>{
 const observed=read(i+1);return observed==null||observed===value;
});
function inspect(ctx,cardFor){
 const rows=(ctx.trinkets||[]).filter(e=>e.cardId===ID),fail=()=>({status:'observation-boundary',reasons:['mindslasher-neighbor-trinket-source-unbound']});
 if(!rows.length)return {status:'none'};if(rows.length!==1)return fail();
 const e=rows[0],t=e.tags||{},id=e.id??e.entityId,keys=['CONTROLLER','ZONE','CARDTYPE','AURA','BACON_TRINKET','CARDTEXT',...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];
 if(!definitionMatches(cardFor(ID))||!integer(id)||!integer(ctx.playerId)||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'
  ||t.CARDTYPE!=='BATTLEGROUND_TRINKET'||t.AURA!==1||(t.BACON_TRINKET!=null&&t.BACON_TRINKET!==1)
  ||keys.some(k=>Object.hasOwn(t,k)&&!current.currentTag(e,k))
  ||!boundSlots(n=>t[slotKey(n)])||!textMatches(t.CARDTEXT)||!textMatches(e.cardText))return fail();
 return {status:'bound',source:{family:'deity-portrait',entityId:id,cardId:ID,dbfId:DBF,owner:ctx.playerId,zone:'PLAY',ruleText:TEXT}};
}
function boardOrder(ctx){
 const row=(ctx.board||[]).slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
 if(!row.length||new Set(row.map(e=>e.id??e.entityId)).size!==row.length||row.some((e,i)=>!integer(e.id??e.entityId)||e.tags.ZONE_POSITION!==i+1
  ||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'||!current.currentTag(e,'ZONE_POSITION')))return null;
 return row.map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,controller:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION}));
}
function verify(source,before,after){return source.cardId===ID&&source.dbfId===DBF&&source.ruleText===TEXT&&source.zone==='PLAY'
 &&[before,after].every(e=>e&&e.id===source.entityId&&e.cardId===ID&&e.controller===source.owner&&e.zone==='PLAY'
  &&e.cardType==='BATTLEGROUND_TRINKET'&&e.trinketAura===1&&e.baconTrinket===1&&textMatches(e.cardText)
  &&boundSlots(n=>e.scriptData?.[slotKey(n)]));}
function combatBound(row,cards){return definitionMatches(cards.getCard(ID))&&row?.cardId===ID&&integer(row.entityId??row.id)
 &&textMatches(row.cardText)&&boundSlots(n=>row['scriptDataNum'+n])
 &&(row.tags==null||textMatches(row.tags.CARDTEXT)
  &&(row.tags.AURA==null||row.tags.AURA===1)&&(row.tags.BACON_TRINKET==null||row.tags.BACON_TRINKET===1)
  &&boundSlots(n=>row.tags[slotKey(n)]));}
module.exports={ID,inspect,boardOrder,verify,definitionMatches,combatBound};
