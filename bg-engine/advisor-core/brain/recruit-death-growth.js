'use strict';
const definitions={BG26_370:104877,BG26_370_G:104879,BG34_Giant_581:127714,BG34_Giant_581_G:127718,BG36_MagicItem_216:133404},
 IDS=new Set(Object.keys(definitions)),frozen=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 slots=require('../data/current-script-slots'),plain=text=>String(text??'').replace(/<[^>]*>|\s/g,'');

// Shared current-source contract for native recruit growth and its independent
// causal receipt. Death tribe/count and stat mutation remain with their callers.
function binding(raw,ctx,cardFor){
 const portrait=raw?.cardId==='BG36_MagicItem_216';
 if(!IDS.has(raw?.cardId)||raw.tags?.CONTROLLER!==ctx.playerId
  ||!current.visible(raw,{types:portrait?['BATTLEGROUND_TRINKET']:['MINION'],zones:['PLAY']})
  ||!portrait&&['SILENCED','DORMANT'].some(tag=>activity.read(raw,tag).value!==false))return null;
 const card=cardFor(raw.cardId),definition=frozen[raw.cardId],hyena=raw.cardId.startsWith('BG34_Giant_581'),
  pair=hyena||portrait?[1,2].map(slot=>slots.read(raw,slot).value):[0,raw.cardId==='BG26_370_G'?2:1],
  template=definition.printed.templateText??definition.printed.text,
  rendered=hyena||portrait?template.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1])):template;
 if(card?.dbfId!==definitions[raw.cardId]||card.type!==(portrait?'Battleground_trinket':'Minion')||card.set!=='Battlegrounds'
  ||(portrait?card.text!==template:plain(card.text)!==plain(template))
  ||raw.tags.CARDTEXT!=null&&![template,rendered].some(text=>portrait?text===raw.tags.CARDTEXT:plain(text)===plain(raw.tags.CARDTEXT))
  ||!pair.every(value=>Number.isSafeInteger(value)&&value>=0))return null;
 return {entityId:raw.id??raw.entityId,cardId:raw.cardId,owner:raw.tags.CONTROLLER,pair,
  ...(portrait?{triggerRace:'UNDEAD',recipientKind:'eternal-knights'}:{})};
}
function plaguewalkerDeathAttack(raw,cardFor){
 const cardId=raw?.cardId;
 if(!['BG34_690','BG34_690_G'].includes(cardId))return 0;
 const states=['SILENCED','DORMANT'].map(tag=>activity.read(raw,tag).value);
 if(states.includes(true))return 0;
 const c=cardFor(cardId),f=frozen[cardId],amount=slots.read(raw,2).value;
 if(!states.every(state=>state===false)||c?.dbfId!==f.identity.dbfId||c.text!==f.printed.templateText
  ||!Number.isSafeInteger(amount)||amount<0)return null;
 return amount;
}
module.exports={IDS,binding,plaguewalkerDeathAttack};
