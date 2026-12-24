'use strict';

const slots=require('./current-script-slots');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const DEFS={BG33_885:{dbf:122566,pair:require('./card-catalog.json').records.BG33_885.printed.scriptSlots.slice(0,2),event:'rally'},
 BG33_885_G:{dbf:122567,pair:require('./card-catalog.json').records.BG33_885_G.printed.scriptSlots.slice(0,2),event:'rally'},
 BG23_017:{dbf:80755,pair:[2,1],event:'deathrattle'},BG23_017_G:{dbf:80773,pair:[4,2],event:'deathrattle'},
 BG26_160:{dbf:98946,pair:[1,0],event:'deathrattle',build:260747},
 BG26_160_G:{dbf:98947,pair:[2,0],event:'deathrattle',build:260747}};
const TIMEWARP_DEFS={
 BG34_Giant_306:{dbf:127431,pair:[0,2],event:'deathrattle',build:260747,healthSlot:2},
 BG34_Giant_306_G:{dbf:127433,pair:[0,4],event:'deathrattle',build:260747,healthSlot:2}};
const definitionFor=cid=>TIMEWARP_DEFS[cid]??DEFS[cid];
const text=event=>(event==='rally'?'<b>进击：</b>':'<b>战吼，亡语：</b>')+'在本局对战中，你的<b>鲜血宝石</b>使随从额外获得+{0}/+{1}。';
const sourceText=d=>d.healthSlot
 ? '<b>亡语：</b>在本局对战中，你的<b>鲜血宝石</b>会额外获得+{1}生命值。'
 : d.build
 ? '<b>亡语：</b>在本局对战中，你的<b>鲜血宝石</b>会额外获得+'+d.pair[0]+'攻击力。'
 : text(d.event);
function definition(cid,cardFor){const d=definitionFor(cid),c=d&&cardFor(cid),template=d&&sourceText(d);
 const season=require('./season-card-data').seasonCardData(c?.clientBuild),
  tuple=season?.catalog.records[cid]?.printed.scriptSlots??(d&&[...d.pair,null,null,null,null]);
 return !!d&&(!d.build||c?.clientBuild===d.build)&&c?.id===cid&&c.dbfId===d.dbf&&c.type==='Minion'&&c.set==='Battlegrounds'&&c.text===template
  &&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===template)&&c.mechanics?.includes(d.event==='rally'?'BACON_RALLY':'DEATHRATTLE')
  &&tuple.every((v,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===v
   &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===v));
}
function parameters(cid,values,literal){const d=definitionFor(cid);if(!d)return null;
 const health=d.healthSlot?values[d.healthSlot-1]:null,
  pair=d.healthSlot?(integer(health)?[0,health]:null):d.build?d.pair:slots.boundParameters(values,2);
 if(!pair)return null;
 const template=sourceText(d),rendered=template.replace('{0}',String(pair[0])).replace('{1}',String(pair[1]));
 return literal==null||literal===template||literal===rendered?pair:null;
}

module.exports={DEFS,definitionFor,definition,parameters};
