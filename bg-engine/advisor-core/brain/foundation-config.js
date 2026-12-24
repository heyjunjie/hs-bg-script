'use strict';
const KEYS=['stateSemantics','planContinuity','candidatePortfolio','resourceRoutes','valueLedger','onlinePacket','strategicMemory','experienceExport'];
const DEPENDENCIES={planContinuity:['stateSemantics'],candidatePortfolio:['planContinuity'],resourceRoutes:['stateSemantics','candidatePortfolio'],valueLedger:['stateSemantics'],onlinePacket:['candidatePortfolio','valueLedger'],strategicMemory:['resourceRoutes','valueLedger']};
function foundationConfig(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('invalid-foundation-config');
 for(const k of Object.keys(input))if(k!=='trace'&&!KEYS.includes(k))throw new Error('unknown-foundation-feature:'+k);
 const result={trace:true,...Object.fromEntries(KEYS.map(k=>[k,'off'])),...input};
 if(typeof result.trace!=='boolean')throw new Error('invalid-trace-flag');
 for(const k of KEYS){if(!['off','shadow','on'].includes(result[k]))throw new Error('invalid-feature-mode:'+k);
 if(result[k]==='on')for(const dep of DEPENDENCIES[k]||[])if(result[dep]!=='on')throw new Error(k+' requires '+dep+' on');}
 return Object.freeze(result);
}
module.exports={foundationConfig,DEPENDENCIES};
