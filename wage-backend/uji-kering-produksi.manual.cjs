'use strict';
// Uji kering terhadap data nyata: semua tulisan dicatat, tidak ada yang dikirim. Bukan bagian CI.
// Pakai: node uji-kering-produksi.manual.cjs (Application Default Credentials, hanya baca).
const {initializeApp,applicationDefault}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const app=initializeApp({projectId:'wakaf-ngantang',credential:applicationDefault()},'uji-kering'),asli=getFirestore(app),tulis=[];
const catat=(cara,ref)=>{tulis.push(cara+' '+ref.path);};
const db=new Proxy(asli,{get(t,k){
 if(k==='runTransaction')return (fn,o)=>t.runTransaction(tx=>fn(new Proxy(tx,{get(x,m){if(['set','update','create','delete'].includes(m))return ref=>catat(m,ref);const v=x[m];return typeof v==='function'?v.bind(x):v;}})),{readOnly:true,...o});
 if(['batch','bulkWriter','recursiveDelete'].includes(k))return ()=>{throw Error('tulis diblokir');};
 const v=t[k];return typeof v==='function'?v.bind(t):v;}});
(async()=>{
 const P=require('./processor.cjs'),{jalankan}=require('./lapor.cjs'),{pakaiMuka}=require('./muka.cjs');
 const lap=await asli.collection('device_reports').get(),hasil={};
 for(const d of lap.docs){const a=tulis.length,r=await P.processCreated(db,'device_reports',d.id);hasil[r.reason]=(hasil[r.reason]||0)+1;if(tulis.length>a&&r.reason!=='sudah_dibayar')console.log('BERUBAH',r.reason,r.tgl,r.worker,tulis.slice(a).join(', '));}
 console.log('alasan',JSON.stringify(hasil),'| tulisan yang akan terjadi',tulis.length,[...new Set(tulis.map(x=>x.split('/')[0]))].join('; '));
 const g=await asli.collection('entry_grants').get(),pg=new Set((await asli.collection('payroll_grants').get()).docs.map(d=>d.id));
 for(const d of g.docs){const x=await jalankan(db,{uid:d.id,token:{email_verified:true,firebase:{sign_in_provider:'google.com'}}},{aksi:'muat'}),j=k=>x.belum.filter(b=>b.kode===k&&b.boleh).reduce((n,b)=>n+b.jumlah,0);
  console.log(d.id.slice(0,6),d.data().role,'izin bayar lama:',pg.has(d.id),'| pekerja',x.pekerja.map(w=>w.nama).join(', '),'| laporan',x.laporan.length,'| belum NARDI',j('NARDI'),'CHRISTO',j('CHRISTO'),'| ditahan',JSON.stringify(x.tahan),'| muka',x.muka.length);}
 console.log('tulis nyata: 0');process.exit(0);
})().catch(e=>{console.error('GALAT',e);process.exit(1);});
