'use strict';
// Pinned 255130 identities. A text/identity change requires separate acceptance.
const RULES=Object.freeze({
 BG36_MidGameEffect_000t30e:Object.freeze({gift:'BG36_MidGameEffect_000t30',giftDbf:132555,dbf:132561,amount:3}),
 BG36_MidGameEffect_000t30te:Object.freeze({gift:'BG36_MidGameEffect_000t30t',giftDbf:133480,dbf:133481,amount:2}),
});
const text=amount=>`在本局对战中，你施放过一个酒馆法术，便拥有+${amount}/+${amount}。（已施放{1}个）`;
function definition(cardId){
 for(const [attachment,rule]of Object.entries(RULES)){
  if(cardId===attachment)return {...rule,attachment,dbfId:rule.dbf,type:'ENCHANTMENT'};
  if(cardId===rule.gift)return {...rule,attachment,dbfId:rule.giftDbf,type:'SPELL'};
 }
 return null;
}
module.exports={RULES,text,definition};
