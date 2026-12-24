'use strict';
const baller=require('./baller-text-defs'),FROZEN=baller.FROZEN,
 clean=t=>typeof t==='string'?t.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim():null;
function describeCardText(record,{entity=null,cardsHash=null,printed=false}={}){
 const template=clean(record?.text);
 if(template==null)return {text:null,template:null,status:'text-unobserved'};
 if(baller.isBallerId(record.id)){
  const result=baller.describeBallerText(record,{entity,cardsHash,printed});if(result)return result;
  if(cardsHash===FROZEN||template.includes('@'))return {text:null,template,status:'current-parameters-unobserved'};
 }
 // @ is not a general separator: in other client templates it can represent a
 // counter or a condition whose meaning must be audited independently.
 if(template.includes('@'))return {text:null,template,status:'client-control-unresolved'};
 if(printed){
  const text=template.replace(/\{(\d+)\}/g,(token,index)=>Number.isSafeInteger(record.scriptNums?.[index])&&record.scriptNums[index]>=0?String(record.scriptNums[index]):token);
  return {text,template,status:/\{\d+\}/.test(text)?'parameter-template':'printed-initial'};
 }
 return {text:template,template,status:/\{\d+\}/.test(template)?'parameter-template':'static-text'};
}
module.exports={describeCardText};
