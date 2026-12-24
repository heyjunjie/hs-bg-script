'use strict';

const RULES=Object.freeze({
 BG26_135:{kind:'battlecry',amount:1},BG26_135_G:{kind:'battlecry',amount:2},
 BG34_Giant_001:{kind:'battlecry',slot:1,combatDeathrattle:true},
 BG34_Giant_001_G:{kind:'battlecry',slot:1,combatDeathrattle:true},
 BG36_509:{kind:'activate',slot:2},BG36_509_G:{kind:'activate',slot:2},
 BG28_800:{kind:'spell',amount:2},BG31_825t:{kind:'spell',amount:2},BG31_825_Gt:{kind:'spell',amount:4},
 BG31_825t2:{kind:'spell',amount:4,dueIn:2},BG31_825_Gt2:{kind:'spell',amount:8,dueIn:2},
});
const COMBAT_DEATHRATTLE_IDS=new Set(Object.keys(RULES).filter(cid=>RULES[cid].combatDeathrattle));

module.exports={RULES,COMBAT_DEATHRATTLE_IDS};
