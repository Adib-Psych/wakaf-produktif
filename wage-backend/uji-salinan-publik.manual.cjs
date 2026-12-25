'use strict';
// Uji mesin terhadap SALINAN data yang memang terbuka untuk umum (sumber dashboard publik), di emulator.
// Kebijakan, daftar pekerja dan izin tidak terbuka, jadi diganti tiruan. Tidak ada yang ditulis ke produksi.
// Pakai: firebase emulators:exec … 'node uji-salinan-publik.manual.cjs'
const assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Butuh emulator');
const {initializeApp}=require('firebase-admin/app'),{getFirestore,Timestamp}=require('firebase-admin/firestore');
const db=getFirestore(initializeApp({projectId:'demo-wakaf-salinan'},'salinan')),P=require('./processor.cjs'),{jalankan}=require('./lapor.cjs'),{sapu}=require('./nightly.cjs');
const B='https://firestore.googleapis.com/v1/projects/wakaf-ngantang/databases/(default)/documents/';
const dec=v=>{const [k,x]=Object.entries(v)[0];return k==='mapValue'?Object.fromEntries(Object.entries(x.fields||{}).map(([a,b])=>[a,dec(b)])):k==='arrayValue'?(x.values||[]).map(dec):k==='integerValue'?Number(x):k==='timestampValue'?new Timestamp(Math.floor(Date.parse(x)/1000),Number(((x.match(/\.(\d+)Z/)||[,'0'])[1]+'000000000').slice(0,9))):x;};
const ambil=u=>JSON.parse(execFileSync('curl',['-sS','--retry','4','-m','60',B+u],{maxBuffer:1e8}).toString());
const C='device_reports device_receipts report_heads operation_events operation_receipts laporan entry_receipts wage_entitlements wage_processing payroll_states payroll_events wage_worker_bindings upah cashbook'.split(' ');
(async()=>{
 const isi={};for(const c of [...C]){isi[c]=[];let t='';do{const d=ambil(c+'?pageSize=300'+(t?'&pageToken='+encodeURIComponent(t):''));if(d.error)throw Error(c+' '+d.error.status);for(const x of d.documents||[])isi[c].push([x.name.split('/').pop(),dec({mapValue:{fields:x.fields}})]);t=d.nextPageToken;}while(t);}
 const k=ambil('sop_status/kasbon');isi.sop_status=[['kasbon',dec({mapValue:{fields:k.fields}})]];
 for(const [c,r] of Object.entries(isi))for(const [id,v] of r)await db.doc(c+'/'+id).set(v);
 const w=(t,n)=>({legacy_token:t,name:n,half_day:50000,full_day:100000,effective_from:'2026-10-01'}),workers={},ros={};
 for(const [id,b] of isi.wage_worker_bindings){workers[id]=workers[b.legacy_token]=w(b.legacy_token,b.name);ros[id]={id,name:b.name,active:true,retired:false};}
 await db.doc('wage_policy/active').set({contract_version:1,workers});await db.doc('entry_roster/active').set({version:'s',workers:ros});await db.doc('device_entry_policy/active').set({enabled:true,epoch:1,roster_version:'s'});await db.doc('entry_policy/active').set({paused:false,writer_epoch:1});
 for(const [u,role] of [['a','staff'],['b','staff_entry']])await db.doc('entry_grants/'+u).set({uid:u,enabled:true,role,worker_token:'',writer_epoch:1,grant_epoch:1});
 const foto=async()=>{const o={};for(const c of ['wage_entitlements','payroll_states'])for(const d of (await db.collection(c).get()).docs)o[c+'/'+d.id]=d.data();return o;},awal=await foto();
 const alasan={};for(const [id] of isi.device_reports){const r=await P.processCreated(db,'device_reports',id);alasan[r.reason]=(alasan[r.reason]||0)+1;}
 console.log('proses ulang',isi.device_reports.length,'laporan:',JSON.stringify(alasan));assert.deepEqual(await foto(),awal,'proses ulang tidak mengubah hak upah maupun pembayaran');
 await sapu(db,{terapkan:true});assert.deepEqual(await foto(),awal,'sapuan tidak mengubah apa pun');
 const {projectPayroll}=await import('../recovery/payroll-contract.mjs');
 const buku=async()=>{const g=async c=>(await db.collection(c).get()).docs.map(d=>d.data()),pr=new Map((await db.collection('wage_processing').get()).docs.map(d=>[d.id,d.data()]));const lama=(await db.doc('upah/active').get()).data().data,ada=new Set(lama.map(x=>x.pelapor+'|'+x.tgl));
  const p=projectPayroll({upah:[...lama,...(await g('wage_entitlements')).filter(x=>x.eligible===true&&pr.get(x.id)?.status!=='unresolved'&&!ada.has(x.pelapor+'|'+x.tgl))],cashbook:(await db.doc('cashbook/active').get()).data().data,states:await g('payroll_states'),kasbon:(await db.doc('sop_status/kasbon').get()).data().data});return {upah:p.upah.length,kas:p.cashbook.length,keluar:p.cashbook.reduce((n,x)=>n+(x.keluar||0),0)};};
 const b0=await buku();console.log('buku awal',JSON.stringify(b0));
 const auth=u=>({uid:u,token:{email_verified:true,firebase:{sign_in_provider:'google.com'}}}),pg=(u,aksi,x={})=>jalankan(db,auth(u),{aksi,...x});
 const m=await pg('b','muat');console.log('layar pencatat: pekerja',m.pekerja.map(x=>x.nama).join(', '),'| laporan',m.laporan.length,'| belum',JSON.stringify(m.belum.map(x=>[x.kode,x.tanggal,x.jumlah,x.dana])),'| ditahan',JSON.stringify(m.tahan));
 const nardi=m.belum.filter(x=>x.boleh).map(x=>x.id),jum=m.belum.filter(x=>x.boleh).reduce((n,x)=>n+x.jumlah,0);
 const r=await pg('b','bayar',{id:'by_salinan-0001',upah:nardi,tgl:m.hari_ini,muka:{hari:2,dana:'K1_K3',pelapor:'NARDI'}});assert.equal(r.serah,jum+100000);
 const b1=await buku();assert.equal(b1.keluar-b0.keluar,jum+100000);
 const l=m.laporan.find(x=>x.dibayar&&!x.batal);assert.equal((await pg('b','batalkan',{id:l.id,revisi:l.revisi,alasan:'uji'})).usulan,true);assert.deepEqual(await buku(),b1);
 await pg('a','putuskan',{usulan:(await pg('a','muat')).usulan[0].id,setuju:true});assert.equal((await buku()).keluar,b1.keluar,'uang yang keluar tetap');
 await pg('b','urungkan',{id:'by_salinan-0001'});assert.equal((await buku()).keluar,b0.keluar);
 console.log('LULUS: bayar, usulan dan urungkan di salinan data; kas kembali sama',b0.keluar);process.exit(0);
})().catch(e=>{console.error('GAGAL',e);process.exit(1);});
