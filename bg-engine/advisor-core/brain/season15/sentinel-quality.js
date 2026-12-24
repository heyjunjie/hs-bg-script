'use strict';

const { seasonCardData, SEASON_15_BUILD } = require('../../data/season-card-data');
const slots=require('../../data/current-script-slots');
const current=require('../../data/current-visible-state');
const activity=require('../../data/current-activity');
const {exactVariants}=require('../../data/guide-rule-text');
const forms=/^BG35_341(?:_G)?$/;
const axes=['TavernSpellAttackBuff','TavernSpellHealthBuff'];
const matches=id=>forms.test(id||'');
const pair=(source,first=2)=>[slots.read(source,first).value,slots.read(source,first+1).value];

function inspect(ctx,source,cardFor,host=null) {
  if(ctx?.mode!=='solo'||ctx.clientBuild!==SEASON_15_BUILD||!matches(source?.cardId)
    ||source.tags.CONTROLLER!==ctx.playerId||!current.visible(source,{types:['MINION'],zones:['HAND']})
    ||['DORMANT','SILENCED'].some(tag=>activity.read(source,tag).value!==false))return null;
  const card=cardFor(source.cardId),exact=seasonCardData(SEASON_15_BUILD).card(source.cardId);
  const [attack,health]=pair(source);
  if(card?.id!==exact.id||card.dbfId!==exact.dbfId||card.text!==exact.text||attack===null||health===null
    ||[source.cardText,source.tags.CARDTEXT].some(text=>text!=null&&!exactVariants(exact.text,source.tags).includes(text)))return null;
  return { sourceId:source.id,cardId:source.cardId,owner:ctx.playerId,attack,health,hostId:host?.id??null };
}

function currentAura(hero, values, invoke) {
  const before=axes.map(key=>hero.globalInfo[key]??0),result=invoke();
  for(const [index,key]of axes.entries())hero.globalInfo[key]=before[index]+values[index];
  return result;
}

function capture(state,binding) {
  const source=state.entities.get(binding.sourceId),ledger=state.parser.lifeResourceLedger();
  const marks=binding.hostId===null?[]:[...state.entities.values()].flatMap(entity=>{
    const tags=entity.tags;
    if(entity.cardId!=='BG35_341e'||tags.CARDTYPE!=='ENCHANTMENT'||tags.ZONE!=='PLAY'
      ||tags.ATTACHED!==binding.hostId||tags.CREATOR!==binding.sourceId||tags.CONTROLLER!==binding.owner
      ||!['ATTACHED','CREATOR'].every(tag=>current.currentTag(entity,tag)))return [];
    return [{id:entity.id,line:entity.tagSources.ATTACHED.line,pair:pair(entity,1)}];
  });
  return {line:state.parser.lineNumber,stream:ledger.streamId,epoch:ledger.epoch,marks,
    moves:source?.zoneTransitions?.filter(move=>move.channel==='PowerTaskList'&&move.from==='HAND'
      &&move.cardId===binding.cardId&&move.causes?.some(frame=>frame.type==='PLAY'&&frame.entityId===binding.sourceId
        &&frame.cardId===binding.cardId&&frame.owner===binding.owner))??[]};
}

function observed(binding,before,after) {
  if(!before||!after||before.stream!==after.stream||before.epoch!==after.epoch)return false;
  if(binding.hostId===null)return after.moves.some(move=>move.to==='PLAY'&&move.line>before.line);
  return after.moves.some(move=>move.line>before.line&&!['HAND','PLAY'].includes(move.to))
    &&after.marks.some(mark=>mark.line>before.line&&mark.pair[0]===binding.attack&&mark.pair[1]===binding.health
    &&!before.marks.some(old=>old.id===mark.id));
}

module.exports={inspect,matches,pair,currentAura,capture,observed};