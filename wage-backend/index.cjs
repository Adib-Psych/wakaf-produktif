'use strict';
/*
 * CLOUD FUNCTIONS UPAH (keputusan pemilik 25 Des 2026: jalur Google, menggantikan pendengar server).
 *   · empat pemicu "dokumen dibuat": laporan masuk → hak upah (processCreated) → izin bayar (buatIzin);
 *   · satu sapuan terjadwal 2× sehari: mengejar laporan yang terlewat, termasuk yang masuk
 *     sebelum fungsi ini dipasang (pemicu tidak pernah berbunyi untuk dokumen lama).
 * Semuanya idempoten, jadi pemicu ulang dan sapuan tidak menggandakan hak upah.
 *   · satu fungsi panggil (laporKebun) untuk halaman lapor: laporan, koreksi, dan catatan bayar (ADR-064).
 * Pemicu dan sapuan tidak pernah membayar. Satu pengecualian: upah yang uangnya SUDAH diserahkan di
 * muka dicatat lunas dari sisa uang itu (muka.cjs).
 */
const {initializeApp,getApps}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {onDocumentCreated}=require('firebase-functions/v2/firestore');
const {onSchedule}=require('firebase-functions/v2/scheduler');
const {onCall,HttpsError}=require('firebase-functions/v2/https');
const {processCreated}=require('./processor.cjs');
const {buatIzin}=require('./izin-bayar.cjs');
const {sapu}=require('./nightly.cjs');
const {pakaiMuka}=require('./muka.cjs');
const {jalankan,Tolak}=require('./lapor.cjs');
const app=getApps().find(a=>a.name==='[DEFAULT]')||initializeApp();
const db=getFirestore(app);
const region=process.env.FUNCTION_REGION||'asia-southeast2';
// Batas kecil menjaga biaya: beban nyata hanya beberapa laporan per hari.
const batas={region,maxInstances:2,memory:'256MiB',timeoutSeconds:60};
async function prosesLaporan(lane,id){
 const x=await processCreated(db,lane,id);
 const wage=x.worker&&x.tgl?`wage_v1_${x.worker}_${x.tgl}`:null;
 const muka=wage&&x.reason==='eligible'?await pakaiMuka(db,wage):null;
 const izin=wage&&x.reason==='eligible'&&muka.status!=='lunas'?await buatIzin(db,wage):null;
 console.log(JSON.stringify({lane,id,status:x.status,alasan:x.reason,wage,muka:muka&&muka.status,izin:izin&&izin.status,izin_alasan:izin&&izin.alasan||null}));
 return {...x,izin};
}
function handler(collection,lane){
 return onDocumentCreated({...batas,document:collection+'/{reportId}',retry:true},event=>prosesLaporan(lane,event.params.reportId));
}
exports.wagesDeviceReportCreated=handler('device_reports','device_reports');
exports.wagesDeviceReceiptCreated=handler('device_receipts','device_reports');
exports.wagesReportCreated=handler('laporan','laporan');
exports.wagesEntryReceiptCreated=handler('entry_receipts','laporan');
exports.wagesSweep=onSchedule({...batas,timeoutSeconds:300,schedule:'0 12,23 * * *',timeZone:'Asia/Jakarta',maxInstances:1,retryCount:2},async()=>{
 const r=await sapu(db,{terapkan:true});
 console.log(JSON.stringify({sapuan:r.ringkas,laporan_terakhir:r.laporan_terakhir}));
});
// Pintu tunggal halaman lapor. Identitas diperiksa di dalam (akun Google + entry_grants).
const ASAL=['https://wakaf-ngantang.firebaseapp.com','https://adib-psych.github.io'];
exports.laporKebun=onCall({region,maxInstances:3,memory:'256MiB',timeoutSeconds:60,cors:ASAL},async req=>{
 try{return await jalankan(db,req.auth,req.data);}
 catch(e){
  if(e instanceof Tolak)throw new HttpsError('failed-precondition',e.message,{kode:e.kode,rinci:e.rinci});
  console.error(JSON.stringify({laporKebun:req.data&&req.data.aksi,galat:e.message}));
  throw new HttpsError('internal','Server sedang bermasalah. Coba lagi sebentar.',{kode:'server'});
 }
});
