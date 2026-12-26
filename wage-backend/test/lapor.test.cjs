'use strict';
// ADR-064: halaman lapor kebun. Emulator saja, data sintetis; tidak ada nama atau uang nyata.
const {test,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {jalankan,hariIni}=require('../lapor.cjs');
const {processCreated}=require('../processor.cjs');
const enabled=!!process.env.FIRESTORE_EMULATOR_HOST,o={skip:!enabled};
const app=enabled?initializeApp({projectId:'demo-wakaf-lapor'},'lapor-tests'):null,db=app?getFirestore(app):null;
const N='w_00000000000000000000000a',C='w_00000000000000000000000b',M='w_00000000000000000000000c';
const mundur=n=>new Date(Date.now()+7*3600e3-n*864e5).toISOString().slice(0,10);
const auth=(uid,x={})=>({uid,token:{email_verified:true,firebase:{sign_in_provider:'google.com'},...x}});
const pemilik=auth('u-pemilik'),pencatat=auth('u-pencatat');
const panggil=(a,aksi,x={})=>jalankan(db,a,{aksi,...x});
const kode=k=>e=>e.kode===k;
let nomor=0;const lapId=()=>'lap_uji'+(++nomor),byId=()=>'by_uji-0000-'+(++nomor);
const isi=(x={})=>({pelapor:N,tanggal:mundur(1),kebun:['K3'],kategori:'pemupukan_kimia',durasi:'setengah_hari',pohon:10,catatan:'uji',...x});
const kirim=async(x={},a=pencatat)=>{const id=lapId();await panggil(a,'kirim',{id,laporan:isi(x)});return id;};
const wid=(tok,n)=>`wage_v1_${tok}_${mundur(n)}`;
const get=async p=>(await db.doc(p).get()).data();
const kas=async()=>(await get('cashbook/active')).data,kasbon=async()=>(await get('sop_status/kasbon')).data;
// Aturan emas pembaca dashboard: tiap keadaan bayar punya hak upah yang sama persis, dan kas neto cocok.
async function cocok(){
 const {projectPayroll}=await import('../../recovery/payroll-contract.mjs');
 const ent=(await db.collection('wage_entitlements').get()).docs.map(d=>d.data()),pr=new Map((await db.collection('wage_processing').get()).docs.map(d=>[d.id,d.data()]));
 const st=(await db.collection('payroll_states').get()).docs.map(d=>d.data());
 for(const s of st){const e=await get('payroll_events/'+s.event_id);assert.deepEqual(e,s,'keadaan = peristiwa');}
 const upah=ent.filter(w=>w.eligible===true&&pr.get(w.id)?.status!=='unresolved');
 for(const t of (await db.collection('payroll_targets').get()).docs)assert.deepEqual(t.data().wage,await get('wage_entitlements/'+t.id),'izin = hak upah');
 return projectPayroll({upah,cashbook:await kas(),states:st,kasbon:await kasbon()});
}
const keluar=c=>c.reduce((n,x)=>n+x.keluar,0);
beforeEach(async()=>{if(!enabled)return;for(const c of await db.listCollections())await db.recursiveDelete(c);
 const w=(t,n)=>({legacy_token:t,name:n,half_day:50000,full_day:100000,effective_from:'2026-10-01'});
 await db.doc('wage_policy/active').set({contract_version:1,workers:{[N]:w('NARDI','Pekerja A'),NARDI:w('NARDI','Pekerja A'),[M]:w('MUSIMAN','Pekerja C'),[C]:w('CHRISTO','Pekerja B'),CHRISTO:w('CHRISTO','Pekerja B')}});
 const r=(id,name)=>({id,name,active:true,retired:false});
 await db.doc('entry_roster/active').set({version:'r1',workers:{[N]:r(N,'Pekerja A'),[C]:r(C,'Pekerja B'),[M]:r(M,'Pekerja C')}});
 await db.doc('device_entry_policy/active').set({enabled:true,epoch:1,roster_version:'r1'});
 await db.doc('entry_policy/active').set({paused:false,writer_epoch:1});
 for(const [u,role] of [['u-pemilik','staff'],['u-pencatat','staff_entry']])await db.doc('entry_grants/'+u).set({uid:u,enabled:true,role,worker_token:'',writer_epoch:1,grant_epoch:1});
 await db.doc('upah/active').set({data:[]});await db.doc('cashbook/active').set({data:[],version:'1.1'});await db.doc('sop_status/kasbon').set({data:[],version:'kasbon-1.0'});
});
after(async()=>{if(app)await deleteApp(app);});

test('hanya akun Google berizin yang bisa memakai pintu ini',o,async()=>{
 await assert.rejects(panggil(null,'muat'),kode('masuk'));
 await assert.rejects(panggil(auth('u-pencatat',{firebase:{sign_in_provider:'anonymous'}}),'muat'),kode('masuk'));
 await assert.rejects(panggil(auth('u-asing'),'muat'),kode('izin'));
 await assert.rejects(panggil(pencatat,'__proto__'),kode('isi'));
});
test('laporan baru menjadi satu hak upah dan izin bayar; kirim ulang nomor yang sama tidak menggandakan',o,async()=>{
 const id=lapId();for(let i=0;i<2;i++)await panggil(pencatat,'kirim',{id,laporan:isi()});
 assert.equal((await db.collection('device_reports').get()).size,1);assert.deepEqual(await get('device_reports/'+id),await get('device_receipts/'+id));
 const w=await get('wage_entitlements/'+wid('NARDI',1));assert.equal(w.tarif,50000);assert.deepEqual(await get('payroll_targets/'+w.id),{enabled:true,wage:w});await cocok();
});
test('orang + hari + kegiatan sama ditolak, juga saat dikirim bersamaan (kasus 15 & 16 Sep 2026)',o,async()=>{
 const id=await kirim();await assert.rejects(kirim(),e=>e.kode==='ganda'&&e.rinci.id===id);
 const h=await Promise.allSettled([1,2,3].map(()=>kirim({tanggal:mundur(2)})));assert.equal(h.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await db.collection('device_reports').get()).size,2);
});
test('kegiatan lain di hari yang sama: upah tetap satu, durasi harus sama',o,async()=>{
 await kirim();await assert.rejects(kirim({kategori:'babat_rumput',durasi:'full_day'}),kode('durasi'));await kirim({kategori:'babat_rumput'});
 const w=await get('wage_entitlements/'+wid('NARDI',1));assert.equal(w.sources.length,2);assert.deepEqual((await get('payroll_targets/'+w.id)).wage,w);assert.equal((await cocok()).upah.length,1);
});
test('laporan susulan di hari yang sudah dibayar tidak merusak buku upah',o,async()=>{
 await kirim();const w=await get('wage_entitlements/'+wid('NARDI',1));await panggil(pencatat,'bayar',{id:byId(),upah:[w.id],tgl:hariIni()});
 await kirim({kategori:'babat_rumput'});assert.deepEqual(await get('wage_entitlements/'+w.id),w);
 const p=await cocok();assert.equal(p.upah[0].status,'lunas');assert.equal(keluar(p.cashbook),50000);
});
test('perbaikan belum dibayar: durasi, tanggal, orang dan kebun menghitung ulang upah',o,async()=>{
 const id=await kirim();const ubah=(revisi,x)=>panggil(pencatat,'perbaiki',{id,revisi,laporan:isi(x),alasan:'Salah durasi'});
 await ubah(1,{durasi:'full_day'});assert.equal((await get('wage_entitlements/'+wid('NARDI',1))).tarif,100000);await cocok();
 await assert.rejects(ubah(1,{durasi:'setengah_hari'}),kode('berubah'));await assert.rejects(ubah(2,{durasi:'full_day'}),kode('sama'));
 await ubah(2,{tanggal:mundur(3)});assert.equal(await get('wage_entitlements/'+wid('NARDI',1)),undefined);assert.equal((await get('wage_entitlements/'+wid('NARDI',3))).tarif,50000);
 await ubah(3,{tanggal:mundur(3),pelapor:C,kebun:['K4']});assert.equal(await get('wage_entitlements/'+wid('NARDI',3)),undefined);assert.equal((await get('wage_entitlements/'+wid('CHRISTO',3))).fund,'K4');
 assert.equal((await cocok()).upah.length,1);assert.equal((await get('device_reports/'+id)).submitted_body.pelapor,N,'asli tidak ditulis ulang');
 assert.equal((await db.collection('operation_events').get()).size,3);
 await processCreated(db,'device_reports',id);assert.equal((await db.collection('wage_entitlements').get()).size,1,'pemicu ulang memakai isi terbaru');
 await kirim({tanggal:mundur(1)});await assert.rejects(kirim({tanggal:mundur(3),pelapor:C,kebun:['K4']}),kode('ganda'));
});
test('perbaikan durasi ikut mengubah laporan lain di hari yang sama',o,async()=>{
 const id=await kirim();await kirim({kategori:'babat_rumput'});await panggil(pencatat,'perbaiki',{id,revisi:1,laporan:isi({durasi:'full_day'}),alasan:'Salah durasi'});
 const w=await get('wage_entitlements/'+wid('NARDI',1));assert.equal(w.tarif,100000);assert.equal(w.sources.length,2);await cocok();
});
test('pembatalan mencabut upah; dua laporan sehari menyisakan satu',o,async()=>{
 const a=await kirim(),b=await kirim({kategori:'lain'});await panggil(pencatat,'batalkan',{id:a,revisi:1,alasan:'Tidak bekerja'});
 assert.equal((await get('wage_entitlements/'+wid('NARDI',1))).sources.length,1);await panggil(pencatat,'batalkan',{id:b,revisi:1,alasan:'Tidak bekerja'});
 assert.equal((await db.collection('wage_entitlements').get()).size,0);assert.equal((await db.collection('payroll_targets').get()).size,0);
 await assert.rejects(panggil(pencatat,'perbaiki',{id:b,revisi:2,laporan:isi(),alasan:'x'}),kode('batal'));await kirim();assert.equal((await cocok()).upah.length,1);
});
test('bayar berkala dengan centang; pencatat hanya untuk pekerja yang diizinkan',o,async()=>{
 for(const n of [1,2,3])await kirim({tanggal:mundur(n)});await kirim({pelapor:C});
 await assert.rejects(panggil(pencatat,'bayar',{id:byId(),upah:[wid('CHRISTO',1)],tgl:hariIni()}),kode('izin'));
 await assert.rejects(panggil(pencatat,'bayar',{id:byId(),upah:[],tgl:hariIni(),muka:{hari:1,dana:'K1_K3',pelapor:'CHRISTO'}}),kode('izin'));
 await assert.rejects(panggil(pencatat,'bayar',{id:byId(),upah:[wid('NARDI',1)],tgl:mundur(-1)}),kode('tanggal'));
 const id=byId(),x={id,upah:[wid('NARDI',2),wid('NARDI',3)],tgl:hariIni()};for(let i=0;i<2;i++)assert.equal((await panggil(pencatat,'bayar',x)).serah,100000);
 await assert.rejects(panggil(pencatat,'bayar',{...x,id:byId()}),kode('lunas'));
 const p=await cocok();assert.equal(p.upah.filter(w=>w.status==='lunas').length,2);assert.equal(keluar(p.cashbook),100000);
 const m=await panggil(pencatat,'muat');assert.deepEqual(m.pekerja.map(w=>w.kode).sort(),['CHRISTO','NARDI']);assert.equal(m.belum.length,2);assert.equal(m.belum.find(w=>w.kode==='CHRISTO').boleh,false);assert.equal(m.riwayat.length,1);assert.deepEqual(m.usulan,[]);
 await panggil(pencatat,'urungkan',{id});const q=await cocok();assert.equal(q.upah.filter(w=>w.status==='lunas').length,0);assert.equal(keluar(q.cashbook),0);
 await assert.rejects(panggil(pencatat,'urungkan',{id}),kode('isi'));await panggil(pencatat,'bayar',{...x,id:byId()});assert.equal(keluar((await cocok()).cashbook),100000);
 await panggil(pemilik,'bayar',{id:byId(),upah:[wid('CHRISTO',1)],tgl:hariIni()});await cocok();
});
test('sesudah diurungkan, laporannya tetap bisa dikoreksi tanpa menahan buku upah',o,async()=>{
 const id=await kirim(),by=byId();await panggil(pencatat,'bayar',{id:by,upah:[wid('NARDI',1)],tgl:hariIni()});await panggil(pencatat,'urungkan',{id:by});
 await panggil(pencatat,'perbaiki',{id,revisi:1,laporan:isi({durasi:'full_day'}),alasan:'Salah durasi'});const p=await cocok();assert.equal(p.upah[0].tarif,100000);
});
test('pencatat tidak bisa mengurungkan pembayaran hari lain',o,async()=>{
 await kirim();const id=byId();await panggil(pencatat,'bayar',{id,upah:[wid('NARDI',1)],tgl:hariIni()});await db.doc('payroll_batches/'+id).update({dibuat:new Date(Date.now()-3*864e5).toISOString()});
 await assert.rejects(panggil(pencatat,'urungkan',{id}),kode('izin'));await panggil(pemilik,'urungkan',{id});
});
test('bayar di muka: kas keluar sekali, laporan berikutnya lunas sendiri, dana tidak dicampur',o,async()=>{
 await kirim({tanggal:mundur(6)});const id=byId();
 await assert.rejects(panggil(pencatat,'bayar',{id,upah:[],tgl:mundur(5),muka:{hari:8,dana:'K1_K3',pelapor:'NARDI'}}),kode('muka'));
 assert.equal((await panggil(pencatat,'bayar',{id,upah:[wid('NARDI',6)],tgl:mundur(5),muka:{hari:3,dana:'K1_K3',pelapor:'NARDI'}})).serah,200000);
 assert.equal(keluar((await cocok()).cashbook),200000);
 await kirim({tanggal:mundur(4)});assert.equal((await get('payroll_states/'+wid('NARDI',4))).paid_date,mundur(5));
 await kirim({tanggal:mundur(3),kebun:['K4']});assert.equal(await get('payroll_states/'+wid('NARDI',3)),undefined);
 const dua=await kirim({tanggal:mundur(2)});let p=await cocok();assert.equal(keluar(p.cashbook),200000,'kas tidak terhitung dua kali');assert.equal((await kasbon())[0].terpotong,100000);
 // satu hari penuh, sisanya hanya setengah hari: masuk daftar bayar dan dipotong
 await kirim({tanggal:mundur(1),durasi:'full_day'});assert.equal(await get('payroll_states/'+wid('NARDI',1)),undefined);
 assert.equal((await panggil(pencatat,'bayar',{id:byId(),upah:[wid('NARDI',1)],tgl:hariIni()})).serah,50000);p=await cocok();assert.equal(keluar(p.cashbook),250000);
 // laporan dibatalkan: sisanya kembali
 await panggil(pencatat,'batalkan',{id:dua,revisi:1,alasan:'Tidak bekerja'});assert.equal((await kasbon())[0].terpotong,100000);p=await cocok();assert.equal(keluar(p.cashbook),250000);
 const m=await panggil(pencatat,'muat');assert.deepEqual(m.muka.map(x=>[x.sisa,x.dana]),[[50000,'K1_K3']]);
});
test('bayar di muka tanpa centang; urungkan sesudah terpakai mengembalikan semuanya',o,async()=>{
 const id=byId();await panggil(pencatat,'bayar',{id,upah:[],tgl:mundur(3),muka:{hari:2,dana:'K1_K3',pelapor:'NARDI'}});await kirim({tanggal:mundur(2)});
 assert.equal((await get('payroll_states/'+wid('NARDI',2))).status,'lunas');await panggil(pencatat,'urungkan',{id});
 const p=await cocok();assert.equal(keluar(p.cashbook),0);assert.equal(p.upah[0].status,'belum');assert.equal((await kasbon()).length,0);assert.ok((await kas())[0].voided_kasbon);
});
test('upah sudah dibayar: perbaikan menjadi usulan, uang yang keluar tetap tercatat',o,async()=>{
 const id=await kirim();await panggil(pencatat,'bayar',{id:byId(),upah:[wid('NARDI',1)],tgl:hariIni()});
 const r=await panggil(pencatat,'perbaiki',{id,revisi:1,laporan:isi({durasi:'full_day'}),alasan:'Salah durasi'});assert.equal(r.usulan,true);
 assert.equal((await get('wage_entitlements/'+wid('NARDI',1))).tarif,50000);await assert.rejects(panggil(pencatat,'batalkan',{id,revisi:1,alasan:'x'}),kode('usulan'));
 const us=(await panggil(pemilik,'muat')).usulan;assert.equal(us.length,1);await assert.rejects(panggil(pencatat,'putuskan',{usulan:us[0].id,setuju:true}),kode('izin'));
 await panggil(pemilik,'putuskan',{usulan:us[0].id,setuju:true});let p=await cocok();
 assert.equal(p.upah[0].tarif,100000);assert.equal(p.upah[0].status,'belum');assert.equal(keluar(p.cashbook),50000,'uang yang sudah keluar tidak hilang dari kas');
 assert.equal((await panggil(pencatat,'bayar',{id:byId(),upah:[wid('NARDI',1)],tgl:hariIni()})).serah,50000);p=await cocok();assert.equal(keluar(p.cashbook),100000);
 await assert.rejects(panggil(pemilik,'putuskan',{usulan:us[0].id,setuju:true}),kode('usulan'));
});
test('usulan ditolak tidak mengubah apa pun; usulan tanpa dampak upah tidak menyentuh pembayaran',o,async()=>{
 const id=await kirim();await panggil(pencatat,'bayar',{id:byId(),upah:[wid('NARDI',1)],tgl:hariIni()});const awal=await get('payroll_states/'+wid('NARDI',1));
 await panggil(pencatat,'batalkan',{id,revisi:1,alasan:'Salah'});await panggil(pemilik,'putuskan',{usulan:(await panggil(pemilik,'muat')).usulan[0].id,setuju:false});assert.equal(await get('report_heads/'+id),undefined);
 await panggil(pencatat,'perbaiki',{id,revisi:1,laporan:isi({catatan:'lebih lengkap',kebun:['K2']}),alasan:'Kurang lengkap'});await panggil(pemilik,'putuskan',{usulan:(await panggil(pemilik,'muat')).usulan[0].id,setuju:true});
 assert.deepEqual(await get('payroll_states/'+wid('NARDI',1)),awal);assert.equal((await get('report_heads/'+id)).body.detail,'lebih lengkap');await cocok();
});
test('K4 dan kebun lain di hari yang sama: laporan diterima, upah menunggu pemilik',o,async()=>{
 await kirim();await kirim({kategori:'babat_rumput',kebun:['K4']});const m=await panggil(pencatat,'muat');assert.equal(m.belum.length,0);assert.equal(m.tahan[0].alasan,'mixed_funds');await cocok();
});
test('isi yang tidak masuk akal ditolak; hujan kosong diberi keterangan, bukan dianggap hasil ukur',o,async()=>{
 for(const [x,k] of [[{tanggal:mundur(-1)},'tanggal'],[{tanggal:'2026-09-01'},'tanggal'],[{kebun:[]},'kebun'],[{kebun:['K1','K4']},'kebun'],[{kategori:'bohong'},'kegiatan'],[{durasi:''},'durasi'],[{pelapor:'w_x'},'pelapor'],[{pelapor:M},'pelapor'],[{pohon:-1},'pohon'],[{foto:['data:text/html,x']},'foto']])await assert.rejects(kirim(x),kode(k),JSON.stringify(x));
 const a=await kirim(),b=await kirim({kategori:'lain',hujan_24h:6.4,hujan_7d:41,cuaca_pagi:'cerah',cuaca_sumber:'open-meteo',foto:['data:image/jpeg;base64,'+'A'.repeat(100)]});
 assert.match((await get('device_reports/'+a)).submitted_body.alerts[0],/bukan hasil ukur/);assert.equal((await get('device_reports/'+b)).submitted_body.rainfall_24h,6.4);assert.equal((await panggil(pencatat,'foto',{id:b})).foto.length,1);
});
test('sapuan memperbaiki hitungan bila koreksi terhenti di tengah',o,async()=>{
 const {sapu}=require('../nightly.cjs');const id=await kirim();await panggil(pencatat,'batalkan',{id,revisi:1,alasan:'x'});
 await db.doc('wage_entitlements/'+wid('NARDI',1)).set({id:wid('NARDI',1),pelapor:'NARDI',tgl:mundur(1),worker:'Pekerja A',model:'harian',qty:1,satuan:'setengah_hari',tarif:50000,status:'belum',eligible:true,sources:[{lane:'device_reports',report_id:id,revision:1}],fund:'K1_K3'});
 const r=await sapu(db,{terapkan:true});assert.ok(r.ringkas.koreksi_dihitung>=1);assert.equal((await db.collection('wage_entitlements').get()).size,0);
});
