'use strict';
// The fixed client identifies Tavern spells and bounty membership differently
// from the selected SDK's generic SPELL/mechanic filter. Adapt this one pool
// at the simulator boundary; preserve canonical card facts and all other pools.
const HASH='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 IDS=Object.freeze(['BG33_811','BG33_812','BG33_813','BG33_814','BG33_815']),
 boundCardsCache=new WeakMap();
function bindCurrentBountyPool(data,cards,engine){
 if(cards?.cardsSource?.immutable!==true||cards.cardsSource.sha256!==HASH||!cards.cardCatalogIdentity)
  return {status:'not-applicable'};
 if(engine?.version!=='1.1.773'||engine.refVersion!=='3.0.218')throw Error('current-bounty-pool-engine-unbound');
 if(!boundCardsCache.get(cards)){
  const checked=cards.getCards().filter(c=>c.set==='Battlegrounds'&&c.premium!==true
   &&['Battleground_spell','Spell'].includes(c.type)&&c.tags?.BACON_BOUNTY===1).map(c=>c.id).sort();
  if(JSON.stringify(checked)!==JSON.stringify(IDS)||!require('./bounty-pool-defs').familyBound(id=>cards.getCard(id,false)))
   throw Error('current-bounty-pool-definition-unbound');
  boundCardsCache.set(cards,true);
 }
 const pool=IDS.slice();
 const before=[...(data.bountyTavernSpellIds||[])];data.bountyTavernSpellIds=pool;
 const binding={status:'bound',source:'fixed-client-bounty-tag',sourceSha256:HASH,before,ids:pool.slice(),
  scope:'selected-SDK-simulation-pool-only; server distribution and future observed identity remain separate'};
 data.currentBountyPoolBinding=binding;return binding;
}
module.exports={bindCurrentBountyPool};
