'use strict';
const catalog=require('./card-catalog.json').records,current=require('./current-visible-state'),activity=require('./current-activity'),{Race}=require('@firestone-hs/reference-data'),{normalizeRace}=require('./race-alias');
const normalize=value=>normalizeRace(typeof value==='number'?Race[value]:value);
function read(entity,owner,ctx){const t=entity?.tags||{},f=(require('./season-card-data').seasonCardData(ctx?.game?.clientBuild??ctx?.clientBuild)?.catalog.records??catalog)[entity?.cardId],r=f?.printed.races?.map(normalize);
 if(!require('./static-race-scope').permits(entity,ctx))return null;
 if(f?.printed.type!=='MINION'||f.printed.set!=='BATTLEGROUNDS'||!Array.isArray(r)||t.CARDTYPE!=='MINION'||t.CONTROLLER!==owner||t.ZONE!=='PLAY'
  ||['CONTROLLER','ZONE','CARDTYPE'].some(k=>!current.currentTag(entity,k))||activity.read(entity,'DORMANT').value!==false)return null;
 for(const key of ['CARDRACE','CARDRACE2'])if(t[key]!=null){const observed=normalize(typeof t[key]==='number'?Race[t[key]]:t[key]);
  if(!current.currentTag(entity,key)||!r.includes(observed)&&!(r.length===0&&['INVALID','NONE'].includes(observed)))return null;
 }
 if(entity.enchantments?.some(e=>e.cardId==='BG36_MidGameEffect_000t22e'))return null;
 return r;
}
const TRIBE_MAP = Object.freeze({
  MECH: 'MECH', MECHANICAL: 'MECH', ABERRATION: 'ABERRATION', ABERRANT: 'ABERRATION',
  PIG: 'QUILBOAR', QUILBOAR: 'QUILBOAR', BEAST: 'BEAST', DEMON: 'DEMON', DRAGON: 'DRAGON',
  ELEMENTAL: 'ELEMENTAL', MURLOC: 'MURLOC', NAGA: 'NAGA', PIRATE: 'PIRATE', UNDEAD: 'UNDEAD', ALL: 'ALL',
});

function normTribe(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return TRIBE_MAP[normalize(raw)] || null;
  return TRIBE_MAP[String(raw).trim().toUpperCase()] || TRIBE_MAP[normalize(raw)] || null;
}

module.exports={ normTribe,read,normalize};
