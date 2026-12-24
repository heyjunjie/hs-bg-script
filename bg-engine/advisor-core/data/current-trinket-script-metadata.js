'use strict';

const slots=require('./current-script-slots'),{currentCounter}=require('./current-counter'),
 {Race}=require('@firestone-hs/reference-data');
const observedSlot4={
 BG30_MagicItem_418:Race.DRAGON,BG30_MagicItem_943:200,
 BG36_MagicItem_408:Race.PIRATE,BG36_MagicItem_409:Race.QUILBOAR,BG36_MagicItem_410:Race.UNDEAD,
};
// Fixed SDK 1.1.773, simulation/start-of-combat/soc-trinket.js:
// slot 6 == 3 identifies the hero-power Trinket container; additional power
// index 1 is excluded from that pass. Neither field is an effect magnitude.
// Only an observed container is accepted, never inferred from the card ID.
function inspect(entity){
 const t=entity?.tags||{},indexObserved=['ADDITIONAL_HERO_POWER_INDEX','3919'].some(key=>Object.hasOwn(t,key)),
  index=indexObserved?currentCounter(entity,'ADDITIONAL_HERO_POWER_INDEX'):null,
  slot4=observedSlot4[entity?.cardId],hasSlot4=slot4!=null&&t.TAG_SCRIPT_DATA_NUM_4===slot4;
 for(const n of [3,4,5]){
  if(n===3&&entity?.cardId==='BG36_MagicItem_408')continue; // Spent-gold goal, bound by its own effect.
  const raw=t['TAG_SCRIPT_DATA_NUM_'+n],flat=entity?.['scriptDataNum'+n];
  if(raw==null?flat!=null:raw!==(n===4&&hasSlot4?slot4:0)
   ||slots.read(entity,n).value!==raw||flat!=null&&flat!==raw)return null;
 }
 if(indexObserved&&index===undefined)return null;
 const raw=t.TAG_SCRIPT_DATA_NUM_6,flat=entity?.scriptDataNum6;
 if(flat!=null&&flat!==raw)return null;
 const slot4Metadata=hasSlot4?(entity.cardId==='BG30_MagicItem_418'?{portraitRaceCode:slot4}:{slot4}):{};
 if(raw==null)return {slot6:null,heroPowerSlot:false,additionalHeroPowerIndex:index??null,...slot4Metadata};
 // Preserve observed container values0/1/2 as non-hero-power metadata.
 // The fixed SDK applies the hero-power pass only to exact value3; none of
 // these container values is another stat magnitude or a card-ID inference.
 // No flat-only value or undocumented value outside0..3 is accepted.
 if(t.CARDTYPE!=='BATTLEGROUND_TRINKET'||t.BACON_TRINKET!==1
  ||![0,1,2,3].includes(raw)||slots.read(entity,6).value!==raw)return null;
 return {slot6:raw,heroPowerSlot:raw===3&&index!==1,additionalHeroPowerIndex:index??null,...slot4Metadata};
}

module.exports={inspect};
