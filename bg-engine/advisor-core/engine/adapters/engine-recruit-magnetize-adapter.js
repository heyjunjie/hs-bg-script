'use strict';
// Keep the fixed SDK magnetization/callback order. Narrow its inactive source
// checks and its "wherever" stat recipients only in recruit projections.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),Module=require('node:module'),cache=new Map();
function load(dir){
 if(cache.has(dir))return cache.get(dir);
 const file=path.join(dir,'dist/simulation/magnetize.js'),bytes=fs.readFileSync(file),
  hash=crypto.createHash('sha256').update(bytes).digest('hex'),
  season15=hash==='aace101cfa4f9c85a43f9ec6be505494c0ae0692efbc568ba5784357a60ba921';
 if(!season15&&hash!=='eb38a9af499a3e2e351130b8b8a892d033e0d1562311ee6dabae36579f2be09c')return {status:'unavailable',reason:'recruit-magnetize-hook-unbound'};
 let source=bytes.toString('utf8');
 for(const id of ['BG34_177','BG34_177_G']){
  const cardId=season15?`card_ids_1.CardIds.DoubleDemolisher_${id}`:`"${id}"`,
   before=`board.some((e) => e.cardId === ${cardId})`;
  if(source.split(before).length!==2)return {status:'unavailable',reason:'recruit-magnetize-multiplier-unbound'};
  source=source.replace(before,`board.some((e) => e.cardId === ${cardId} && !e.silenced && !e.dormant)`);
 }
 const loop='for (const entity of board) {\n                    const drBoomBases';
 if(!source.includes(loop))return {status:'unavailable',reason:'recruit-magnetize-count-growth-unbound'};
 source=source.replace(loop,'for (const entity of [...board, ...hero.hand.filter((e) => ["BG31_176", "BG31_176_G"].includes(e.cardId))]) {\n                    if (entity.silenced || entity.dormant) continue;\n                    const drBoomBases');
 // Current normal Electromagnetic Device is +3/+3; the greater one is +4/+4.
 const normalDevice='2 * electromagneticDevices';
 if(source.split(normalDevice).length!==3)return {status:'unavailable',reason:'recruit-magnetize-device-primary-unbound'};
 source=source.replaceAll(normalDevice,'3 * electromagneticDevices');
 const copy=new Module(file,module);copy.filename=file;copy.paths=Module._nodeModulePaths(path.dirname(file));copy._compile(source,file);
 const result={status:'bound',magnetizeToTarget:copy.exports.magnetizeToTarget,sourceSha256:hash,
  scope:'fixed SDK primary; active multipliers and retained hand count growth'};
 cache.set(dir,result);return result;
}
module.exports={load};
