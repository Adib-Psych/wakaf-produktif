'use strict';
/*
 * BAYAR DI MUKA (ADR-062, keputusan Adib 26 Des 2026; dasar kasbon ADR-035).
 * Uang yang diserahkan sebelum dikerjakan dicatat di sop_status/kasbon dengan `muka:true` dan satu
 * baris kas keluar penuh pada hari diserahkan. Begitu hak upah hari kerja sesudahnya terbentuk,
 * upah itu dicatat lunas dari sisa uang tersebut, yang terlama dulu, dalam dana yang sama.
 * Baris kas upahnya menjadi neto (keluar 0) karena uangnya sudah keluar.
 */
const {FieldValue}=require('firebase-admin/firestore');
const {sisaEntri,eventId}=require('./processor.cjs');

function rencanaPotong(kasbon,{pelapor,dana,tarif,tgl,sebagian=false}){
 const calon=kasbon.filter(k=>k?.muka===true&&k.pelapor===pelapor&&k.dana===dana&&sisaEntri(k)>0&&(k.semua===true||k.tgl<=tgl)).sort((a,b)=>a.tgl.localeCompare(b.tgl)||a.id.localeCompare(b.id));
 let kurang=tarif;const ambil=[];
 for(const k of calon){if(!kurang)break;const x=Math.min(sisaEntri(k),kurang);ambil.push({id:k.id,jumlah:x,tgl:k.tgl,uid:k.uid});kurang-=x;}
 return kurang&&!sebagian?[]:ambil;
}
function potong(kasbon,ambil,key,tgl,kini){
 return kasbon.map(k=>{const a=ambil.find(x=>x.id===k.id);return a?{...k,terpotong:(Number(k.terpotong)||0)+a.jumlah,potongan:[...(k.potongan||[]),{tgl,jumlah:a.jumlah,upah_ids:[key]}],last_modified_at:kini}:k;});
}
// Keadaan bayar dengan bentuk yang sama persis dengan recovery/payroll-contract.mjs.
function keadaanLunas({wage,previous,tgl,reason,uid}){
 return {wage_id:wage.id,wage,revision:previous?previous.revision+1:1,predecessor:previous?previous.event_id:null,event_id:eventId(),status:'lunas',paid_date:tgl,source:wage.fund==='K4'?'pribadi':'wakif',reason,owner_uid:uid,committed_at:FieldValue.serverTimestamp()};
}
async function pakaiMuka(db,key){
 return db.runTransaction(async tx=>{
  const at=c=>db.doc(c+'/'+key),kr=db.doc('sop_status/kasbon');
  const [e,s,p,k]=await Promise.all([tx.get(at('wage_entitlements')),tx.get(at('payroll_states')),tx.get(at('wage_processing')),tx.get(kr)]);
  const w=e.data(),st=s.data(),kasbon=k.data()?.data;
  if(!w||w.eligible!==true||w.status!=='belum'||p.data()?.reason!=='eligible'||st?.status==='lunas'||!Array.isArray(kasbon))return {status:'tidak_dipakai'};
  const ambil=rencanaPotong(kasbon,{pelapor:w.pelapor,dana:w.fund,tarif:w.tarif,tgl:w.tgl});
  if(!ambil.length)return {status:'tidak_cukup'};
  const kini=new Date().toISOString(),row=keadaanLunas({wage:w,previous:st||null,tgl:ambil[0].tgl,reason:'Dibayar di muka '+ambil[0].tgl,uid:ambil[0].uid});
  tx.set(at('payroll_states'),row);tx.create(db.doc('payroll_events/'+row.event_id),row);
  tx.set(kr,{data:potong(kasbon,ambil,key,w.tgl,kini),updated_at:kini,updated_by:'mesin upah'},{merge:true});
  return {status:'lunas',tgl:ambil[0].tgl};
 });
}
module.exports={rencanaPotong,potong,keadaanLunas,pakaiMuka};
