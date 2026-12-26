// Public read-only adapter. Uses existing server collections and owner validation, never Auth or writes.
import {initializeApp,getApps} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js';
import {getFirestore,collection,getDocsFromServer} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js';
import {OWNER_READ_COLLECTIONS,validateOwnerSnapshot,wageActivityMap} from './owner-dashboard.js';
import {mountPrivateDashboard} from './restored-dashboard.js';
import {projectPayroll} from './payroll-contract.mjs';
const payrollSources=['payroll_states','payroll_events'];
const wageSources=['wage_entitlements','wage_processing','wage_worker_bindings',...payrollSources];
export const PUBLIC_READ_COLLECTIONS=Object.freeze([...OWNER_READ_COLLECTIONS,...wageSources]);
const reportSources=['laporan','report_heads','entry_receipts','operation_events','operation_receipts','device_reports','device_receipts'];
const domainSources={upah:'upah',cashbook:'cashbook',opt:'opt_observations',panen:'panen_data',lots:'panen_lots',sampling:'panen_sampling',benchmark:'panen_sampling',pic:'distribusi_pic',workers:'worker_defs_custom',milestones:'milestones',sopStatus:'sop_status',cabut:'sop_status',kasbon:'sop_status',pupuk:'sop_status',sop:'sop_master',invoices:'invoices'};
function decodeReports(rows,lastReports=new Map()){
 const ids=new Set(['laporan','device_reports','report_heads'].flatMap(c=>(rows[c]||[]).map(r=>r.id))),reports=[];let rejected=0,retained=0;
 for(const id of ids){
  const selected=Object.fromEntries(reportSources.map(c=>[c,(rows[c]||[]).filter(r=>r.id===id)]));
  // Only this report's correction chain belongs in its validation unit.
  const head=selected.report_heads[0]?.data;let command=head?.command_id;const seen=new Set();
  selected.operation_events=[];selected.operation_receipts=[];
  while(typeof command==='string'&&!seen.has(command)&&seen.size<500){seen.add(command);const e=(rows.operation_events||[]).filter(r=>r.id===command);selected.operation_events.push(...e);selected.operation_receipts.push(...(rows.operation_receipts||[]).filter(r=>r.id===command));command=e[0]?.data?.operation?.predecessor;}
  try{const valid=validateOwnerSnapshot(selected).reports;reports.push(...valid);for(const report of valid)lastReports.set(report.id,structuredClone(report));}catch{rejected++;if(lastReports.has(id)){reports.push(structuredClone(lastReports.get(id)));retained++;}}
 }
 for(const id of lastReports.keys())if(!ids.has(id))lastReports.delete(id);
 return {reports,rejected,retained};
}
export function createPublicReader({readCollection,timeoutMs=15000}){
 const rows={},collections={},previous={},lastReports=new Map();let pending=null,stopped=false;
 const bounded=c=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Object.assign(Error('server-timeout'),{code:'deadline-exceeded'})),timeoutMs);Promise.resolve().then(()=>readCollection(c)).then(resolve,reject).finally(()=>clearTimeout(timer));});
 async function collect(){
  await Promise.all(PUBLIC_READ_COLLECTIONS.map(async c=>{
   const attemptedAt=new Date().toISOString();
   try{const next=await bounded(c);if(!Array.isArray(next)||next.some(r=>!r||typeof r.id!=='string'||!r.data))throw Error('invalid-source');if(!reportSources.includes(c))validateOwnerSnapshot({[c]:next});rows[c]=next;collections[c]={state:next.length?'available':'empty',lastSuccess:attemptedAt,lastAttempt:attemptedAt};}
   catch(e){collections[c]={...collections[c],state:rows[c]?'stale':'error',lastAttempt:attemptedAt,code:['permission-denied','unavailable','deadline-exceeded'].includes(e.code)?e.code:'source-unavailable'};}
  }));
  const value=validateOwnerSnapshot(Object.fromEntries(Object.entries(rows).filter(([c])=>!reportSources.includes(c)))),domains={};
  const decoded=decodeReports(rows,lastReports),unavailable=reportSources.filter(c=>['stale','error'].includes(collections[c].state));
  if(unavailable.length&&previous.reports){value.reports=structuredClone(previous.reports);domains.reports={state:'stale',unavailable,rejected:decoded.rejected,retained:decoded.retained};}
  else{value.reports=decoded.reports;domains.reports={state:unavailable.length||decoded.rejected?'partial':decoded.reports.length?'available':'empty',unavailable,rejected:decoded.rejected,retained:decoded.retained};if(!unavailable.length&&!decoded.rejected)previous.reports=structuredClone(value.reports);}
  for(const [key,c]of Object.entries(domainSources))domains[key]={state:['stale','error'].includes(collections[c].state)?collections[c].state:value[key]==null?'missing':Array.isArray(value[key])&&!value[key].length?'empty':'available',sources:[c]};
  // Display aliases only. Literal pelapor/report IDs and persisted source objects remain untouched.
  const aliases=new Map(value.wageBindings.flatMap(b=>[[b.id,b.name],[b.legacy_token,b.name]]));
  value.reports=value.reports.map(r=>aliases.has(r.pelapor)?{...r,display_name:aliases.get(r.pelapor)}:r);
  if(value.workers!==null||value.wageBindings.length){value.workers=(value.workers||[]).map(w=>aliases.has(w.token)?{...w,nama:aliases.get(w.token)}:w);for(const b of value.wageBindings)if(!value.workers.some(w=>w.token===b.id)){const old=value.workers.find(w=>w.token===b.legacy_token);value.workers.push({...old,token:b.id,nama:b.name,active:false,retired:true,display_alias:true,legacy_token:b.legacy_token});}}
  value.wageActivity=wageActivityMap(value.upah,value.reports);
  for(const wage of value.wageEntitlements){if(aliases.has(wage.pelapor))continue;const label=wage.name||wage.worker;if(!value.workers)value.workers=[];if(!value.workers.some(w=>w.token===wage.pelapor))value.workers.push({token:wage.pelapor,nama:label,active:false,retired:true,display_alias:true});}
  const wageFailures=['upah',...wageSources].filter(c=>['stale','error'].includes(collections[c].state));
  domains.upah={state:wageFailures.length?(wageFailures.some(c=>collections[c].state==='error')?'error':'stale'):value.upah==null?'missing':value.upah.length?'available':'empty',sources:['upah',...wageSources],unavailable:wageFailures};
  const errors=PUBLIC_READ_COLLECTIONS.filter(c=>['stale','error'].includes(collections[c].state));if(decoded.rejected)errors.push('reports:invalid-rows');
  try{
   if(['upah','cashbook','sop_status',...wageSources].some(c=>['stale','error'].includes(collections[c].state)))throw Error('payroll-events-unconfirmed');
   const states=(rows.payroll_states||[]).map(r=>r.data);
   for(const state of states){const event=(rows.payroll_events||[]).find(r=>r.id===state.event_id);if(!event||state.wage_id!==String(state.wage?.id)||globalThis.workerReportContent(state)!==globalThis.workerReportContent(event.data))throw Error('payroll-events-unconfirmed');}
   const projected=projectPayroll({upah:value.upah,cashbook:value.cashbook,states,kasbon:value.kasbon});value.upah=projected.upah;value.cashbook=projected.cashbook;
   // Peta tampilan saja; baris upah tidak boleh ditambah kolom (PR #41).
   value.wagePayer=Object.fromEntries(states.filter(s=>s.status==='lunas').map(s=>[s.wage_id,/^Dicatat lewat Christo$/.test(s.reason)?'lewat Christo':/^Dibayar di muka /.test(s.reason)?'dibayar di muka':'']).filter(x=>x[1]));
   previous.payroll={upah:structuredClone(value.upah),cashbook:structuredClone(value.cashbook)};
  }catch{
   errors.push('payroll-events-unconfirmed');const state=previous.payroll?'stale':'error';domains.upah={...domains.upah,state};domains.cashbook={...domains.cashbook,state};
   value.payrollUnavailable=true;
   if(previous.payroll){value.upah=structuredClone(previous.payroll.upah);value.cashbook=structuredClone(previous.payroll.cashbook);}else{value.upah=null;value.cashbook=null;}
  }
  value.raw=structuredClone(rows);
  value.missing=Object.keys(domains).filter(k=>value[k]==null);
  if(stopped)throw Error('reader-stopped');
  return {...value,_meta:{access:'public-live',collections:structuredClone(collections),domains,errors}};
 }
 function read(){if(stopped)return Promise.reject(Error('reader-stopped'));if(!pending)pending=collect().finally(()=>{pending=null;});return pending;}
 return Object.freeze({read,stop:()=>{stopped=true;}});
}
export async function mountPublicDashboard(config){
 const app=getApps().find(x=>x.name==='[DEFAULT]')||initializeApp(config),db=getFirestore(app);
 const reader=createPublicReader({readCollection:async c=>{
  const snapshot=await getDocsFromServer(collection(db,c));
  if(!snapshot.metadata||snapshot.metadata.fromCache||snapshot.metadata.hasPendingWrites)throw Object.assign(Error('server-unconfirmed'),{code:'unavailable'});
  return snapshot.docs.map(d=>({id:d.id,data:d.data()}));
 }});
 // Original shell owns its existing 60-second/online refresh lifecycle. Each read has a 15-second bound.
 const model=await mountPrivateDashboard(config,{mode:'public-live',load:()=>reader.read()});
 model.publicMode=true;model.privateMode=true;window.dashboardReadModel=model;
 return model;
}
