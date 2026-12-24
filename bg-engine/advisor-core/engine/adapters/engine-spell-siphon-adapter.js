'use strict';
const path=require('node:path'),upstream=require('../../data/upstream-rule-loader'),installed=new WeakMap(),
 FIELD='TavernSpellsCastThisGame',integer=n=>Number.isSafeInteger(n)&&n>=0;
function knownCounter(hero){
 const known=integer(hero?.handSelfCounterKnowledge?.[FIELD])||hero?.globalInfoKnownFields?.includes(FIELD);
 const value=hero?.globalInfo?.[FIELD];
 return known&&integer(value)?value:null;
}
function install({simDir,version,refVersion}){
 const hand=require(path.join(simDir,'dist/simulation/cards-in-hand.js'));
 if(installed.has(hand))return installed.get(hand);
 const siphon=require(path.join(simDir,'dist/cards/impl/enchantments/spell-siphon.js')),
  native=upstream.load(simDir,'dist/cards/impl/enchantments/spell-siphon.js'),
  auras=require(path.join(simDir,'dist/simulation/auras.js')),
  sanitation=require(path.join(simDir,'dist/input-sanitation.js'));
 // Existing mappings retain this object. Imported module exports are read
 // dynamically by the native dispatchers and the selected arrival module.
 Object.assign(siphon.SpellSiphon,native.SpellSiphon);
 siphon.syncSpellSiphon=native.syncSpellSiphon;
 siphon.syncHandSpellSiphon=native.syncHandSpellSiphon;
 const arrival=upstream.load(simDir,'dist/simulation/cards-in-hand.js').addCardsInHand,
  originalArrival=hand.addCardsInHand,originalImplicit=auras.setImplicitDataHero,
  originalInput=sanitation.buildFinalInput;
 hand.addCardsInHand=function(hero){
  // SDK779 synchronizes before insertion and all arrival callbacks. Keep the
  // old path when its global history is only a host-supplied zero default.
  return (knownCounter(hero)!==null?arrival:originalArrival).apply(this,arguments);
 };
 auras.setImplicitDataHero=function(hero){
  const result=originalImplicit.apply(this,arguments),count=knownCounter(hero);
  if(count!==null)native.syncHandSpellSiphon(hero.hand,count);
  return result;
 };
 // buildFinalInputForPlayer is private; its sanitized hand is only exposed
 // by this public return. Sync these actual arrays after the original setup.
 sanitation.buildFinalInput=function(){
  const result=originalInput.apply(this,arguments);
  for(const key of ['playerBoard','playerTeammateBoard','opponentBoard','opponentTeammateBoard']){
   const hero=result[key]?.player,count=knownCounter(hero);
   if(count!==null)native.syncHandSpellSiphon(hero.hand,count);
  }
  return result;
 };
 const metadata={id:'selected-37.0.2-spell-siphon/v1',engine:version,reference:refVersion,installed:true,
  scope:'dual-axis attached spell history; observed global counters only; native pre-arrival order'};
 installed.set(hand,metadata);return metadata;
}
module.exports={install,knownCounter};
