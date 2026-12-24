'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { read: readRace } = require('../../data/current-effective-races');
const { read: readSlot } = require('../../data/current-script-slots');
const { knowledge: bonusKeywordKnowledge } = require('../../data/current-bonus-keywords');
const { makeSearchState } = require('../state-semantics');
const { projectSpellMarks } = require('./held-tavern-spells');

const profiles = Object.freeze(Object.fromEntries(Object.entries({
  BG28_814:{ targeted:true, effect:'end-turn-stat-attachment', recipientScope:'friendly-target', marker:'BG28_814e' },
  BG37_311:{ targeted:false, effect:'end-turn-stat-attachment', recipientScope:'friendly-dragons', marker:'BG37_311e' },
  BG37_320:{ targeted:false, effect:'permanent-beast-aura', recipientScope:'owned-beasts' },
  BG33_817:{ targeted:false, effect:'shielded-minion-stats', recipientScope:'friendly-current-shields' },
  BG35_149:{ targeted:true, effect:'targeted-and-murloc-stats', recipientScope:'friendly-target-and-murlocs' },
  BG36_624:{ targeted:true, effect:'targeted-stats', recipientScope:'friendly-target' },
}).map(([id,rule])=>[id,Object.freeze(rule)])));

const profile = cardId => Object.hasOwn(profiles,cardId) ? profiles[cardId] : null;
const id = row => row.id??row.entityId;
const integer = value => Number.isSafeInteger(value)&&value>=0;
const unavailable = reason => ({status:'unmodeled',reason});
const activeBody = row => !row.tags.DORMANT&&row.tags.HEALTH>(row.tags.DAMAGE??0);
const beastAura = ['GoldrinnBuffAtk','GoldrinnBuffHealth'];

function project(context, source, targetId, cards) {
  const spell = source?.cardId, rule = profile(spell);
  if (!rule || context.mode!=='solo' || (context.clientBuild??context.game?.clientBuild)!==SEASON_15_BUILD)
    return unavailable('generated-spell-primary-outside-season');
  const cardFor = cardId => cards.getCard(cardId,false);
  const fixed = seasonCardData(SEASON_15_BUILD).card(spell), card = cardFor(spell);
  if (card?.dbfId!==fixed.dbfId || card.text!==fixed.text || id(source)==null
    || source.tags?.CONTROLLER!=null && source.tags.CONTROLLER!==context.playerId)
    return unavailable('generated-spell-primary-source-unbound');
  const pair = [source.attack??readSlot(source,1).value,source.health??readSlot(source,2).value];
  if (!pair.every(integer)) return unavailable('generated-spell-primary-pair-unbound');
  const board = context.board.filter(row=>row.tags.CARDTYPE==='MINION'&&row.tags.CONTROLLER===context.playerId);
  const target = rule.targeted ? board.find(row=>id(row)===targetId&&activeBody(row)) : null;
  if (rule.targeted ? !target : targetId!=null) return unavailable('generated-spell-primary-target-unbound');

  const own = (row, zone) => ({ id:id(row),cardId:row.cardId,owner:row.tags.CONTROLLER,zone });
  const targetsOf = (rows, race, zone) => {
    const typed = rows.map(row=>({ row,types:readRace(row,context,cardFor)?.races }));
    return typed.some(row=>!row.types) ? null : typed.filter(row=>row.types.some(type=>type===race||type==='ALL'))
      .map(result=>own(result.row,zone));
  };
  let recipients;
  switch (rule.recipientScope) {
    case 'friendly-target': recipients=[own(target,'BOARD')]; break;
    case 'friendly-dragons': recipients=targetsOf(board,'DRAGON','BOARD'); break;
    case 'friendly-current-shields': {
      const alive=board.filter(activeBody);
      if (alive.some(row=>!bonusKeywordKnowledge(row,SEASON_15_BUILD).divineShield))
        return unavailable('generated-spell-primary-current-shields-unobserved');
      recipients=alive.filter(row=>row.tags.DIVINE_SHIELD>0).map(row=>own(row,'BOARD'));
      break;
    }
    case 'friendly-target-and-murlocs': {
      const murlocs=targetsOf(board.filter(activeBody),'MURLOC','BOARD');
      recipients=murlocs&&[own(target,'BOARD'),...murlocs];
      break;
    }
    case 'owned-beasts': {
      const beasts=targetsOf(board,'BEAST','BOARD');
      const held=targetsOf((context.hand??[]).filter(row=>row.tags?.CARDTYPE==='MINION'&&row.tags.CONTROLLER===context.playerId),'BEAST','HAND');
      recipients=beasts&&held&&[...beasts,...held];
      break;
    }
  }
  if(!recipients)return unavailable('generated-spell-primary-recipient-types-unobserved');
  const nextState={...context,...makeSearchState(context,{shareLiveObservations:true})},boundaries=[];
  const [attack,health]=pair;
  const rowEvent = recipient => ({ sourceEntityId:id(source),sourceCardId:spell,targetId:recipient.id,
    targetZone:recipient.zone,attack,health });
  let events;
  if(rule.marker){
    if(!projectSpellMarks(nextState,{sourceId:id(source),spellDbfId:fixed.dbfId,marker:rule.marker,recipients,pair}))
      return unavailable('generated-spell-primary-end-turn-recipient-changed');
    events=recipients.map(recipient=>({...rowEvent(recipient),kind:'end-turn-stat-attachment',timing:'next-end-turn',
      currentOwnedStatGain:false}));
  }else{
    if(recipients.length){
      const sourceEntity={...source,id:id(source),tags:{...source.tags,CONTROLLER:context.playerId,ZONE:'HAND',CARDTYPE:'BATTLEGROUND_SPELL'}};
      const stats=require('../sdk-end-turn').project(nextState,sourceEntity,{cards,projectedOrder:true,primaryEndOnly:true,
        primaryStatSequence:recipients.map(recipient=>({targetId:recipient.id,targetZone:recipient.zone,attack,health}))});
      if(stats.status!=='modeled'||stats.unpriced?.length)
        return unavailable(stats.reason??stats.unpriced?.[0]??'generated-spell-primary-native-stat-callback-unbound');
    }
    events=recipients.map(recipient=>({...rowEvent(recipient),kind:'permanent-stats',timing:'immediate'}));
    if(rule.effect==='permanent-beast-aura'){
      const observed=require('../global-info-state').select(context);
      const known=beastAura.filter(key=>integer(observed?.[key]));
      nextState.globalInfo={...nextState.globalInfo,...Object.fromEntries(known.map(key=>[key,observed[key]+pair[beastAura.indexOf(key)]]))};
      if(known.length!==beastAura.length)boundaries.push('generated-spell-primary-existing-beast-aura-unobserved');
      boundaries.push('generated-spell-primary-future-shop-beast-stats-unobserved');
    }
  }
  return {status:'modeled',nextState,events,scope:'generated-spell-primary-only',callbackStatus:'unobserved',boundaries};
}

module.exports={profile,project};
