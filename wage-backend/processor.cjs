'use strict';
const {validReportBody}=require('./report-body.cjs');
const {Timestamp,FieldValue}=require('firebase-admin/firestore');
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const lanes={device_reports:'device_receipts',laporan:'entry_receipts'};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exactKeys=(x,keys)=>obj(x)&&equal(Object.keys(x).sort(),keys.split(' ').sort());
const positive=x=>Number.isSafeInteger(x)&&x>0;
const calendar=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
function canonical(x){if(x===null||typeof x!=='object')return JSON.stringify(x);if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';}
const canonicalHash=x=>createHash('sha256').update(canonical(x),'utf8').digest('hex');
const wageId=(token,date)=>`wage_v1_${token}_${date}`;
const reportKey=(lane,id)=>`report_v1_${lane}_${id}`;
// ADR-054 (keluhan #48): a device-only detail amendment changes wording only. Every wage-relevant field
// (worker, date, duration, plots, category, ...) must equal the original, so it never needs wage review.
function detailOnlyHead(head,body,owner){
 if(!exactKeys(head,'revision command_id owner_uid body')||!positive(head.revision)||head.revision<2||head.owner_uid!==owner||!obj(head.body)||!obj(body))return false;
 const {detail:a,...lockedA}=body,{detail:b,...lockedB}=head.body;
 return equal(lockedA,lockedB)&&typeof b==='string'&&b.trim().length>0;
}
function policyValid(p){
 if(!obj(p)||p.contract_version!==1||!obj(p.workers)||!Object.keys(p.workers).length)return false;
 if(Object.keys(p).some(k=>!['contract_version','workers','legacy_report_hashes'].includes(k)))return false;
 const aliases=new Map();
 for(const [id,w] of Object.entries(p.workers)){
  if(!/^(?:w_[a-f0-9]{24}|[A-Z][A-Z0-9_]{0,63})$/.test(id)||!exactKeys(w,'legacy_token name half_day full_day effective_from')||!/^[A-Z][A-Z0-9_]{0,63}$/.test(w.legacy_token)||typeof w.name!=='string'||!w.name.trim()||!positive(w.half_day)||!positive(w.full_day)||!calendar(w.effective_from))return false;
  if(aliases.has(w.legacy_token)&&!equal(aliases.get(w.legacy_token),w))return false;
  aliases.set(w.legacy_token,w);
 }
 return p.legacy_report_hashes===undefined||obj(p.legacy_report_hashes)&&Object.entries(p.legacy_report_hashes).every(([k,v])=>/^lap_[A-Za-z0-9_-]{1,96}$/.test(k)&&/^[a-f0-9]{64}$/.test(v));
}
function original(lane,id,a,b){
 if(!a||!b)return 'pair_missing';
 if(!equal(a,b))return 'pair_mismatch';
 const extra=lane==='laporan'?'grant_epoch':'roster_version';
 if(!exactKeys(a,'contract_version report_id command_id writer_epoch '+extra+' submitted_body owner_uid committed_revision committed_at')||a.contract_version!==1||a.report_id!==id||a.command_id!==id||a.submitted_body?.id!==id||!positive(a.writer_epoch)||!(lane==='laporan'?positive(a.grant_epoch):typeof a.roster_version==='string'&&a.roster_version.length>0)||typeof a.owner_uid!=='string'||!a.owner_uid||a.committed_revision!==1||!(a.committed_at instanceof Timestamp)||!validReportBody(a.submitted_body))return 'original_contract_invalid';
 return null;
}
function legacyReason(lane,id,raw,receipt,p,acceptLegacy){
 if(lane!=='laporan'||!acceptLegacy)return 'legacy_not_enabled';
 if(!raw||['contract_version','submitted_body','report_id','command_id','owner_uid','committed_revision','committed_at','writer_epoch','grant_epoch','roster_version'].some(k=>Object.hasOwn(raw,k))||receipt)return 'legacy_shape_invalid';
 if(p.legacy_report_hashes?.[id]!==canonicalHash(raw))return 'legacy_hash_unapproved';
 // Historical sync/edit annotations are attested in the hash, but not part of the original body schema.
 const {last_synced_at,last_edited_at,...body}=raw;
 return body.id!==id||!validReportBody(body)?'legacy_body_invalid':null;
}
// Koreksi laporan perangkat (ADR-062): rantai `device_koreksi` boleh mengubah isi atau membatalkan laporan.
// Aslinya tidak pernah ditulis ulang; yang dihitung untuk upah adalah isi terakhir (kepala).
const KOREKSI='device_koreksi';
function koreksiSah(id,head,event,receipt,value){
 const o=event?.operation;
 return exactKeys(head,'revision command_id owner_uid body')&&positive(head.revision)&&head.revision>=2&&head.owner_uid===value?.owner_uid&&obj(o)&&equal(event,receipt)&&o.kind===KOREKSI&&o.target===id&&o.command_id===head.command_id&&event.revision===head.revision&&event.owner_uid===head.owner_uid&&typeof o.batal==='boolean'&&equal(o.body,head.body)&&head.body?.id===id&&validReportBody(head.body);
}
async function bacaKoreksi(tx,db,id,head,value){
 if(!obj(head)||typeof head.command_id!=='string'||!/^cmd_[A-Za-z0-9_-]{1,96}$/.test(head.command_id))return null;
 const [e,o]=await Promise.all([tx.get(db.doc('operation_events/'+head.command_id)),tx.get(db.doc('operation_receipts/'+head.command_id))]);
 return koreksiSah(id,head,e.data(),o.data(),value)?{body:head.body,batal:e.data().operation.batal,revision:head.revision}:null;
}
// Semua laporan satu pekerja pada satu tanggal, sesudah koreksi. Dipakai mesin upah dan pencegah entry ganda.
async function laporanHari(tx,db,p,token,tanggal,tambahan=null){
 const [hs,...snaps]=await Promise.all([tx.get(db.collection('report_heads').where('body.tanggal','==',tanggal)),...Object.keys(lanes).flatMap(l=>['submitted_body.tanggal','tanggal'].map(field=>tx.get(db.collection(l).where(field,'==',tanggal))))]);
 const calon=new Map(),tok=b=>p.workers[b?.pelapor]?.legacy_token;
 const masuk=(l,id,v)=>{const b=v?.submitted_body||v;calon.set(l+'/'+id,{lane:l,id,value:v,asal:b,legacy:!Object.hasOwn(v||{},'contract_version')});};
 snaps.forEach((s,i)=>s.docs.forEach(d=>masuk(Object.keys(lanes)[Math.floor(i/2)],d.id,d.data())));
 const pindahan=hs.docs.filter(d=>tok(d.data().body)===token&&!calon.has('device_reports/'+d.id)&&!calon.has('laporan/'+d.id));
 (await Promise.all(pindahan.map(d=>tx.get(db.doc('device_reports/'+d.id))))).forEach(d=>{if(d.exists)masuk('device_reports',d.id,d.data());});
 if(tambahan&&!calon.has(tambahan.lane+'/'+tambahan.id))calon.set(tambahan.lane+'/'+tambahan.id,{lane:tambahan.lane,id:tambahan.id,value:tambahan.value,asal:tambahan.asal,legacy:!tambahan.modern});
 const semua=[...calon.values()].sort((a,b)=>(a.lane+'/'+a.id).localeCompare(b.lane+'/'+b.id));
 const [receipts,heads]=await Promise.all([Promise.all(semua.map(e=>tx.get(db.doc(`${lanes[e.lane]}/${e.id}`)))),Promise.all(semua.map(e=>tx.get(db.doc(`report_heads/${e.id}`))))]);
 await Promise.all(semua.map(async(e,i)=>{
  e.receipt=receipts[i].data();e.head=heads[i].data();
  e.deviceOnly=e.lane==='device_reports'&&!semua.some(x=>x.lane==='laporan'&&x.id===e.id);
  e.kor=e.head&&e.deviceOnly&&!e.legacy?await bacaKoreksi(tx,db,e.id,e.head,e.value):null;
  e.body=e.kor?e.kor.body:e.head&&e.deviceOnly&&detailOnlyHead(e.head,e.asal,e.value?.owner_uid)?e.head.body:e.asal;
 }));
 return semua.filter(e=>!e.kor?.batal&&tok(e.body)===token&&(e.body.tanggal??e.body.tgl)===tanggal);
}

const angka=x=>Number(x)||0;
const sisaEntri=k=>Math.max(0,angka(k.jumlah)-angka(k.terpotong));
const potonganUntuk=(kasbon,key)=>kasbon.filter(k=>k?.muka===true).flatMap(k=>(k.potongan||[]).filter(x=>Array.isArray(x.upah_ids)&&x.upah_ids.length===1&&x.upah_ids[0]===key));
function lepasPotongan(kasbon,key,kini){
 return kasbon.map(k=>{if(k?.muka!==true||!(k.potongan||[]).some(x=>x.upah_ids?.length===1&&x.upah_ids[0]===key))return k;
  const buang=k.potongan.filter(x=>x.upah_ids?.length===1&&x.upah_ids[0]===key).reduce((n,x)=>n+angka(x.jumlah),0);
  return {...k,potongan:k.potongan.filter(x=>!(x.upah_ids?.length===1&&x.upah_ids[0]===key)),terpotong:angka(k.terpotong)-buang,last_modified_at:kini};});
}
const eventId=()=>'pe_'+randomUUID().replaceAll('-','');
// Batalkan catatan lunas: peristiwa pembatalan disimpan permanen; keadaan dihapus supaya hak upah boleh dihitung ulang.
function lepasLunas(tx,db,key,st,alasan){
 const eid=eventId();
 tx.create(db.doc('payroll_events/'+eid),{...st,revision:st.revision+1,predecessor:st.event_id,event_id:eid,status:'belum',paid_date:null,source:null,reason:alasan,committed_at:FieldValue.serverTimestamp()});
 tx.delete(db.doc('payroll_states/'+key));
}

// Inti perhitungan satu orang satu hari. `pemicu` = laporan yang baru masuk; null = hitung ulang sesudah koreksi.
async function hitung(tx,db,{p,old,w,tanggal,pemicu,acceptLegacy}){
 const key=wageId(w.legacy_token,tanggal),at=c=>db.doc(`${c}/${key}`),ref=at('wage_entitlements'),aggregateRef=at('wage_processing'),kasbonRef=db.doc('sop_status/kasbon');
 const reportRef=pemicu&&db.doc(`wage_processing/${reportKey(pemicu.lane,pemicu.id)}`);
 const [existing,aggregateSnapshot,stateSnapshot,target,kasbonSnapshot,reportSnapshot]=await Promise.all([tx.get(ref),tx.get(aggregateRef),tx.get(at('payroll_states')),tx.get(at('payroll_targets')),tx.get(kasbonRef),reportRef?tx.get(reportRef):null]);
 // A receipt can arrive first. It is never evidence of a complete report by itself.
 const entries=await laporanHari(tx,db,p,w.legacy_token,tanggal,pemicu&&!pemicu.batal?pemicu:null);
 let reason=null;
 const identities=new Map();
 for(const e of entries){const identity={body:e.asal,owner:e.value?.owner_uid||null,legacy:e.legacy};if(identities.has(e.id)&&!equal(identities.get(e.id),identity))reason||='report_identity_conflict';identities.set(e.id,identity);}
 const sources=[];
 for(const e of entries){
  const error=e.legacy?legacyReason(e.lane,e.id,e.value,e.receipt,p,acceptLegacy):original(e.lane,e.id,e.value,e.receipt);
  if(error){reason||=error;continue;}
  if(e.head&&!e.kor&&!(e.deviceOnly&&detailOnlyHead(e.head,e.asal,e.value?.owner_uid)))reason||='correction_requires_review';
  sources.push({lane:e.lane,report_id:e.id,revision:e.kor?e.kor.revision:1,...(e.legacy?{attestation:'policy-sha256',body_hash:canonicalHash(e.value)}:{})});
 }
 const unitOf=d=>d==='satu_hari'?'full_day':d;
 const units=new Set(entries.map(e=>unitOf(e.body.durasi)));
 const fields=new Set(entries.flatMap(e=>e.body.schema_version==='3.5'?e.body.kebun_list||[]:e.body.kebun||[]));
 if(entries.length){
  if(tanggal<w.effective_from)reason||='before_effective_date';
  if(units.has(null)||units.has('')||units.has(undefined))reason||='duration_missing';
  if([...units].some(x=>!['setengah_hari','full_day'].includes(x)))reason||='duration_unsupported';
  if(units.size>1)reason||='duration_conflict';
  if(!fields.size||[...fields].some(x=>!['K1','K2','K3','K4'].includes(x)))reason||='fund_missing';
  if(fields.has('K4')&&fields.size>1)reason||='mixed_funds';
 }
 if(!old.exists||!Array.isArray(old.data()?.data)||old.data().data.some(x=>!obj(x)||typeof x.pelapor!=='string'||!calendar(x.tgl)))reason||='legacy_wage_ledger_unavailable';
 const legacy=Array.isArray(old.data()?.data)&&old.data().data.some(x=>(p.workers[x.pelapor]?.legacy_token||x.pelapor)===w.legacy_token&&x.tgl===tanggal);
 const unit=[...units][0],rate=unit==='setengah_hari'?w.half_day:w.full_day;
 const saved=existing.data(),st=stateSnapshot.data(),kasbon=Array.isArray(kasbonSnapshot.data()?.data)?kasbonSnapshot.data().data:[];
 const id=pemicu?.id||entries[0]?.id||null,ganti=!pemicu||entries.some(e=>e.kor)||!!pemicu.kor;
 const sameOutcome=(old,next)=>old&&equal({...old,status:next.status},next)&&!(old.status==='unresolved'&&next.status!=='unresolved');
 const catat=result=>{
  // Preserve the first successful creation receipt on exact redelivery; callers still get 'existing'.
  const aggregateResult={...result,report_id:entries[0]?.id||result.report_id},aggregateOld=aggregateSnapshot.data();
  if(!aggregateOld||!equal({...aggregateOld,status:aggregateResult.status},aggregateResult)||aggregateOld.status==='unresolved'&&aggregateResult.status!=='unresolved')tx.set(aggregateRef,aggregateResult);
  if(reportRef&&!sameOutcome(reportSnapshot.data(),result))tx.set(reportRef,result);
  return result;
 };
 const lunas=st?.status==='lunas',muka=lunas&&potonganUntuk(kasbon,key).length>0;
 const sama=saved&&!reason&&!legacy&&entries.length>0&&saved.satuan===unit&&saved.tarif===rate&&saved.fund===(fields.has('K4')?'K4':'K1_K3')&&saved.worker===w.name;
 // Upah yang sudah tercatat lunas tidak pernah disentuh laporan susulan: pembaca membandingkan
 // hak upah persis dengan salinan di payroll_states, jadi satu perubahan kecil menahan seluruh buku upah.
 if(lunas&&(!muka||!ganti||sama)){
  const result={status:'existing',reason:'sudah_dibayar',report_id:id,tgl:tanggal,worker:w.legacy_token,sources};
  if(reportRef&&!sameOutcome(reportSnapshot.data(),result))tx.set(reportRef,result);
  return result;
 }
 const lepas=()=>{ // hak upah berubah: izin dan keadaan lama ikut dilepas supaya tidak pernah berbeda isi
  if(lunas){lepasLunas(tx,db,key,st,'Laporan dikoreksi; uang di muka dikembalikan ke sisa');tx.set(kasbonRef,{data:lepasPotongan(kasbon,key,new Date().toISOString()),updated_at:new Date().toISOString(),updated_by:'mesin upah'},{merge:true});}
  else if(st)tx.delete(at('payroll_states'));
  if(target.exists)tx.delete(at('payroll_targets'));
 };
 if(!entries.length){
  if(saved?.status==='belum'){lepas();tx.delete(ref);}
  if(aggregateSnapshot.exists)tx.delete(aggregateRef);
  const result={status:'existing',reason:'laporan_dibatalkan',report_id:id,tgl:tanggal,worker:w.legacy_token,sources:[]};
  if(reportRef&&!sameOutcome(reportSnapshot.data(),result))tx.set(reportRef,result);
  return result;
 }
 const baru={id:key,pelapor:w.legacy_token,tgl:tanggal,worker:w.name,model:'harian',qty:1,satuan:unit,tarif:rate,status:'belum',eligible:true,sources,fund:fields.has('K4')?'K4':'K1_K3'};
 if(saved&&!(ganti&&saved.status==='belum')&&(saved.pelapor!==w.legacy_token||saved.tgl!==tanggal||saved.id!==key||saved.model!=='harian'||saved.qty!==1||saved.satuan!==unit||saved.tarif!==rate))reason||='existing_entitlement_conflict';
 let status=existing.exists?'existing':'created';
 const updateIfChanged=patch=>{if(Object.entries(patch).some(([k,v])=>!equal(saved[k],v))){lepas();tx.update(ref,patch);}};
 if(legacy){status='existing';reason='legacy_wage_exists';if(saved?.status==='belum')updateIfChanged({eligible:false,blocked_reason:reason});}
 else if(reason){status='unresolved';if(saved?.status==='belum')updateIfChanged({eligible:false,blocked_reason:reason});}
 else if(!existing.exists)tx.create(ref,baru);
 else if(saved.status==='belum'&&ganti){if(!equal(saved,baru)){lepas();tx.set(ref,baru);}}
 else if(saved.status==='belum')updateIfChanged({sources,eligible:true,...(saved.blocked_reason?{blocked_reason:null}:{})});
 return catat({status,reason:reason||'eligible',report_id:id,tgl:tanggal,worker:w.legacy_token,sources});
}
async function processCreated(db,lane,id,{acceptLegacy=false}={}){
 if(!lanes[lane]||!/^lap_[A-Za-z0-9_-]{1,96}$/.test(id)||typeof acceptLegacy!=='boolean')throw Error('invalid-source');
 return db.runTransaction(async tx=>{
  const [r,c,ps,old,hs]=await Promise.all([tx.get(db.doc(`${lane}/${id}`)),tx.get(db.doc(`${lanes[lane]}/${id}`)),tx.get(db.doc('wage_policy/active')),tx.get(db.doc('upah/active')),tx.get(db.doc('report_heads/'+id))]);
  const p=ps.data(),first=r.data()||c.data(),asal=first?.submitted_body||first;
  const kor=lane==='device_reports'&&hs.exists&&first?await bacaKoreksi(tx,db,id,hs.data(),first):null,body=kor?kor.body:asal;
  const reportRef=db.doc(`wage_processing/${reportKey(lane,id)}`);
  const reportFailure=async reason=>{const reportSnapshot=await tx.get(reportRef),result={status:'unresolved',reason,report_id:id,tgl:calendar(body?.tanggal)?body.tanggal:null,worker:null};if(!equal(reportSnapshot.data(),result))tx.set(reportRef,result);return result;};
  if(!policyValid(p))return reportFailure('policy_invalid');
  const w=p.workers[body?.pelapor];
  if(!w)return reportFailure('worker_unmapped');
  if(!calendar(body?.tanggal))return reportFailure('business_date_invalid');
  return hitung(tx,db,{p,old,w,tanggal:body.tanggal,acceptLegacy,pemicu:{lane,id,value:r.data(),asal,modern:!!first?.contract_version,kor,batal:!!kor?.batal}});
 });
}
// Hitung ulang satu orang satu hari sesudah koreksi atau pembatalan. Aman diulang.
async function hitungHari(db,token,tanggal){
 if(!/^[A-Z][A-Z0-9_]{0,63}$/.test(token)||!calendar(tanggal))throw Error('invalid-day');
 return db.runTransaction(async tx=>{
  const [ps,old]=await Promise.all([tx.get(db.doc('wage_policy/active')),tx.get(db.doc('upah/active'))]),p=ps.data();
  if(!policyValid(p))throw Error('policy_invalid');
  const w=Object.values(p.workers).find(x=>x.legacy_token===token);if(!w)throw Error('worker_unmapped');
  return hitung(tx,db,{p,old,w,tanggal,pemicu:null,acceptLegacy:false});
 });
}
module.exports={processCreated,hitungHari,laporanHari,bacaKoreksi,koreksiSah,KOREKSI,potonganUntuk,lepasPotongan,lepasLunas,sisaEntri,eventId,wageId,calendar,canonical,canonicalHash,policyValid,original,detailOnlyHead};
