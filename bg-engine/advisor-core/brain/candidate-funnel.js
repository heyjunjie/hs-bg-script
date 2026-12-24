'use strict';
const actionKey=a=>[a?.kind,a?.entityId,a?.target??'',a?.subOptionIndex??'',
 ...(Number.isInteger(a?.position)?['position',a.position]:[]),
 ...((a?.magneticExpected?.host?.id??a?.magneticHostId)!=null?['host',a?.magneticExpected?.host?.id??a?.magneticHostId]:[])].join(':');
const same=(a,b)=>!!a&&!!b&&actionKey(a)===actionKey(b);
const legalBinding=(a,b)=>a?.kind===b?.kind&&a?.entityId===b?.entityId
 &&(a.subOptionIndex??null)===(b.subOptionIndex??null)
 &&(b.target==null?a.target==null:a.target===b.target||(a.targets||[]).some(t=>(t.entityId??t.id??t)===b.target));
// A missing stage is unknown; absence from the selected line is not a rejection
// by the model. Execution/effect stages are joined later by decision/action ID.
function diagnosis({generated,lines,rejection,portfolio=[],prechecks,admission,timedOut,selected}){
 // Successful retention/selection proves these are not its blocking causes.
 // Preserve all failures separately, without turning another branch's failed
 // precondition into a current-state rejection or inventing legacy context.
 const reasons=selected||lines?[]:[...new Set([...prechecks.flatMap(r=>r.reasons||[r.reason]).filter(Boolean),
  ...(!generated&&admission?.worthwhile===false&&admission.reason?[admission.reason]:[]),
  ...rejection.filter(r=>r.scope!=='search-branch').map(r=>r.reason),...portfolio.flatMap(r=>r.reasons||[])])];
 const kinds=reasons.map(reason=>/time-budget|budget.exhaust|search.incomplete/i.test(reason)?'budget'
  :/REQUIRES_OBSERVATION|UNKNOWN|UNMODELED|UNSUPPORTED|unobserved/i.test(reason)?'observation'
  :/outside-final-sale-rank|protected-pair|engine|keep.core|investment.floor|current-turn-cashout-reserved/i.test(reason)?'strategic'
  :/INSUFFICIENT|MISSING|PRECONDITION|CAPACITY_PREFIX|illegal/i.test(reason)?'legality'
  :/PORTFOLIO|DUPLICATE_SEMANTICS/.test(reason)?'comparison'
  :reason===admission?.reason&&admission?.worthwhile===false?'strategic':'unclassified');
 return {stage:selected?'selected':lines?'retained':prechecks.length?'admission':!generated?'generation':portfolio.length?'portfolio':reasons.length?'transition':'search',
  reasonKind:selected?'selected':lines?'retained':kinds[0]??(!generated?'unrecorded':timedOut?'budget':'comparison'),
  reasons,reasonKinds:[...new Set(kinds)],neededObservation:reasons.filter((_,i)=>kinds[i]==='observation')};
}
function candidateFunnel({legal=[],candidates=[],plan={},selected=null,admissions=[],prechecks=[],cashout=null,generationDiagnostics=candidates.generationDiagnostics||[]}={}){
 const primitives=[...legal];
 for(const c of candidates)if(!primitives.some(a=>same(a,c.action)))primitives.push(c.action);
 for(const note of generationDiagnostics)if(!primitives.some(a=>same(a,note.action)))primitives.push(note.action);
 // The executor may add a position/branch to a primitive or take a legal
 // fallback outside generated lines. Keep that exact selected identity visible.
 if(selected&&!primitives.some(a=>same(a,selected)))primitives.push(selected);
 const rows=primitives.map(action=>{
  // A legal target menu is a parent of its bound target alternatives. Its
  // empty target key must not report "not generated" when those exist.
  // Exact selected identity and outside-generated detection remain separate.
  const targetMenu=legal.includes(action)&&action.target==null&&action.targets?.length>0,
   matches=other=>same(other,action)||targetMenu&&legalBinding(action,other);
  const generated=candidates.filter(c=>matches(c.action));
  const lines=(plan.lines||[]).filter(l=>l.steps?.some(matches));
  const rejection=[...(plan.rejections||[]),...generationDiagnostics].filter(r=>matches(r.action));
  const portfolio=(plan.foundationPortfolio?.rejected||[]).filter(r=>matches(r.firstAction));
  const admission=admissions.find(r=>r.entityId===action.entityId)||null;
  const firstPrechecks=action.kind==='sell'?prechecks.filter(r=>r.entityId===action.entityId):[],
   cashoutRestricted=generated.length>0&&!lines.length&&!same(selected,action)&&cashout?.active===true
    &&!cashout.firstActions?.some(first=>matches(first));
  if(cashoutRestricted)firstPrechecks.push({reason:'current-turn-cashout-reserved'});

  return {actionKey:actionKey(action),kind:action.kind,entityId:action.entityId,cardId:action.cardId??null,
   currentlyLegal:legal.some(a=>legalBinding(a,action)),generated:generated.length>0,
   ...(targetMenu?{targetVariants:new Set(generated.map(c=>actionKey(c.action))).size}:{}),
   model:generated.length?generated.some(c=>c.terminal)?'observation-boundary':'modeled':'unknown',
   admission,
   diagnosis:diagnosis({generated:generated.length>0,lines:lines.length,rejection,
    portfolio:plan.foundationPortfolio?.mode==='on'?portfolio:[],prechecks:firstPrechecks,admission,timedOut:plan.timedOut,selected:same(selected,action)}),
   closedLines:lines.filter(l=>l.completion?.closed===true&&!l.completion?.obligations?.length).length,
   searchReasons:[...new Set(rejection.map(r=>r.reason))],
   branchDiagnostics:rejection.filter(r=>r.scope==='search-branch').map(r=>({reason:r.reason,scope:r.scope,searchDepth:r.searchDepth,count:r.count??null})),
   ...(portfolio.length?{portfolioDiagnostics:portfolio.map(r=>({planId:r.planId,reasons:r.reasons,
    enforced:plan.foundationPortfolio?.mode==='on'}))}:{}),
   retained:lines.length>0,selected:same(selected,action),offeredToLlm:null,effectConfirmed:null,
   reason:!generated.length?'not-generated':lines.length?'retained':portfolio.length&&plan.foundationPortfolio?.mode==='on'?'portfolio-rejected':cashoutRestricted?'current-turn-cashout-reserved':plan.timedOut?'search-incomplete':'no-retained-closed-line'};
 });
 return {schemaVersion:'candidate-funnel/v1',searchComplete:!plan.timedOut,
  selectedOutsideGeneratedCandidates:!!selected&&!candidates.some(c=>same(c.action,selected)),
  counts:{legal:legal.length,generated:candidates.length,retainedLines:(plan.lines||[]).length},rows};
}
module.exports={candidateFunnel,actionKey};
