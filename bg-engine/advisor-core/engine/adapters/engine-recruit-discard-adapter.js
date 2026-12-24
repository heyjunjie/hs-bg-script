'use strict';
// Reuse the pinned callback. Its historical || defaults replace observed zero;
// repair only those two operators in this isolated recruit entry point.
const fs=require('fs'),path=require('path'),Module=require('module'),cache=new Map();
function load(dir){
 if(cache.has(dir))return cache.get(dir);
 const result={status:'bound'};
 for(const [key,name,exported,healthDefault]of[
  ['cutthroat','cutthroat-kthir','CutthroatKthir','atk'],
  ['mindbender','mindbender-ghursha','MindbenderGhursha','(']
 ]){
  const file=path.join(dir,'dist/cards/impl/minion/'+name+'.js');let source=fs.readFileSync(file,'utf8');
  for(const [before,after]of [['minion.scriptDataNum1 || (','minion.scriptDataNum1 ?? ('],
   ['minion.scriptDataNum2 || '+healthDefault,'minion.scriptDataNum2 ?? '+healthDefault]]){
   if(source.split(before).length!==2)return {status:'unavailable',reason:key+'-sdk-current-pair-unbound'};
   source=source.replace(before,after);
  }
  const loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(path.dirname(file));loaded._compile(source,file);
  result[key]=loaded.exports[exported];
 }
 cache.set(dir,result);return result;
}
module.exports={load};
