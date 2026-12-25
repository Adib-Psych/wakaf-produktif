'use strict';
// ADR-062: halaman lapor diuji di peramban sungguhan terhadap fungsi server di emulator Firestore.
// Jaringan produksi diblokir; semua data sintetis. Jalankan lewat emulators:exec (lihat entry-recovery.yml).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'..'),req=n=>require(require.resolve(n,{paths:[root+'/wage-backend',root+'/recovery']}));
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Butuh emulator');
const {initializeApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore'),{chromium}=req('playwright');
const {jalankan}=require('../wage-backend/lapor.cjs');
const db=getFirestore(initializeApp({projectId:'demo-wakaf-wages'},'e2e')),bukti=process.env.LAPOR_EVIDENCE;
const N='w_00000000000000000000000a',C='w_00000000000000000000000b';
const mundur=n=>new Date(Date.now()+7*3600e3-n*864e5).toISOString().slice(0,10);
async function siapkan(){
 for(const c of await db.listCollections())await db.recursiveDelete(c);
 const w=(t,n)=>({legacy_token:t,name:n,half_day:50000,full_day:100000,effective_from:'2026-10-01'}),r=(id,name)=>({id,name,active:true,retired:false});
 await db.doc('wage_policy/active').set({contract_version:1,workers:{[N]:w('NARDI','Pekerja A'),NARDI:w('NARDI','Pekerja A'),[C]:w('CHRISTO','Pekerja B'),CHRISTO:w('CHRISTO','Pekerja B')}});
 await db.doc('entry_roster/active').set({version:'r1',workers:{[N]:r(N,'Pekerja A'),[C]:r(C,'Pekerja B')}});
 await db.doc('device_entry_policy/active').set({enabled:true,epoch:1,roster_version:'r1'});await db.doc('entry_policy/active').set({paused:false,writer_epoch:1});
 for(const [u,role] of [['pemilik','staff'],['pencatat','staff_entry']])await db.doc('entry_grants/'+u).set({uid:u,enabled:true,role,worker_token:'',writer_epoch:1,grant_epoch:1});
 await db.doc('upah/active').set({data:[]});await db.doc('cashbook/active').set({data:[]});await db.doc('sop_status/kasbon').set({data:[]});
}
const tipe={'.html':'text/html','.js':'text/javascript','.json':'application/json','.png':'image/png'};
const palsu=`let cb;const S={u:null};
export const sambungan={pantau:f=>{cb=f;const u=sessionStorage.getItem('uji_u');S.u=u;f(u?{uid:u,email:u+'@contoh.test'}:null);},masuk:async()=>{S.u=window.__akun||'pencatat';sessionStorage.setItem('uji_u',S.u);cb({uid:S.u,email:S.u+'@contoh.test'});},keluar:async()=>cb(null),
panggil:async(aksi,isi={})=>{if(window.__tanpaSinyal){const e=Error('Belum tersambung ke server.');e.kode='sinyal';throw e;}const r=await(await fetch('/__fungsi',{method:'POST',body:JSON.stringify({u:S.u,d:{aksi,...isi}})})).json();if(r.ok)return r.data;const e=Error(r.pesan);e.kode=r.kode;e.rinci=r.rinci;throw e;}};`;
const server=http.createServer((q,s)=>{
 const u=q.url.split('?')[0];
 if(u==='/__fungsi'){let b='';q.on('data',x=>b+=x).on('end',async()=>{const {u,d}=JSON.parse(b);let r;try{r={ok:true,data:await jalankan(db,{uid:u,token:{email_verified:true,firebase:{sign_in_provider:'google.com'}}},d)};}catch(e){r={ok:false,kode:e.kode||'server',pesan:e.message,rinci:e.rinci};if(!e.kode)console.error(e);}s.end(JSON.stringify(r));});return;}
 if(u==='/recovery/lapor-kebun-firebase.js'){s.setHeader('content-type','text/javascript');s.end(palsu);return;}
 const f=path.join(root,u);if(!f.startsWith(root)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){s.statusCode=404;s.end();return;}
 s.setHeader('content-type',tipe[path.extname(f)]||'application/octet-stream');s.end(fs.readFileSync(f));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const asal='http://127.0.0.1:'+server.address().port;
 const b=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--no-sandbox']});
 for(const [lebar,tinggi] of [[390,844],[320,640],[768,1000],[1440,900]]){
  await siapkan();const ctx=await b.newContext({viewport:{width:lebar,height:tinggi},locale:'id-ID',timezoneId:'Asia/Jakarta'}),p=await ctx.newPage(),galat=[];p.on('pageerror',e=>galat.push(e.message));
  await p.route('**/*',r=>{const u=r.request().url();if(u.startsWith(asal)||u.startsWith('data:')||u.startsWith('blob:'))return r.continue();
   if(u.includes('open-meteo')){const n=+new URL(u).searchParams.get('past_days')+1,time=[],precipitation=[],weather_code=[];for(let d=n-1;d>=0;d--)for(let h=0;h<24;h++){time.push(mundur(d)+'T'+String(h).padStart(2,'0')+':00');precipitation.push(h===13?3:0);weather_code.push(h===13?61:0);}return r.fulfill({json:{hourly:{time,precipitation,weather_code}},headers:{'access-control-allow-origin':'*'}});}
   return r.abort();});
  const L=()=>p.locator('#layar').innerText(),T=async(t,i=0)=>{await p.locator('#layar').getByRole('button',{name:t,exact:true}).nth(i).click();},ada=t=>p.getByText(t).first().waitFor({timeout:15000}),foto=async n=>{assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),n+' melebar di '+lebar);if(bukti)await p.screenshot({path:`${bukti}/${lebar}-${n}.png`,fullPage:true});};
  const tab=async t=>{await p.locator('#tabs button',{hasText:t}).click();};
  const isi=async(o,n,kebun,kerja,lama)=>{await tab('Isi laporan');await T(o);await p.fill('#tgl',mundur(n));if(/sudah punya laporan/.test(await L()))await T('Ada kegiatan lain');await T(kebun);await T(kerja);if(lama)await T(lama);};
  const kirim=async()=>{await T('Periksa dulu');await T('Sudah benar, kirim');await ada(/Laporan sudah sampai di server/);};
  await p.goto(asal+'/lapor-kebun.html');await ada('Masuk sekali');await foto('masuk');
  await p.evaluate(()=>{window.__akun='asing';});await T('Masuk dengan Google');await ada('belum diizinkan');
  await p.evaluate(()=>{window.__akun='pencatat';});await T('Ganti akun Google');await ada('Siapa yang bekerja?');assert.equal(await p.locator('#tabs button').count(),3);
  // laporan pertama, cuaca otomatis
  await isi('Pekerja A',1,'K3','Pupuk kimia','Setengah hari');await ada('siang hujan ringan');await foto('form');await T('Periksa dulu');await foto('periksa');await T('Sudah benar, kirim');await ada(/Laporan sudah sampai di server/);
  const satu=(await db.collection('device_reports').get()).docs[0].data().submitted_body;assert.equal(satu.rainfall_24h,3);assert.equal(satu.rainfall_7d,21);
  // entry ganda: terlihat sejak nama + tanggal, dan kegiatan sama tidak punya tombol kirim
  await tab('Isi laporan');await T('Pekerja A');await T('Kemarin');await ada('sudah punya laporan');await foto('ganda');await T('Ada kegiatan lain');await T('Pupuk kimia');await ada('sudah dilaporkan');assert.equal(await p.getByRole('button',{name:'Periksa dulu'}).count(),0);
  await T('Babat rumput');await T('K3');assert.ok(await p.getByRole('button',{name:'Satu hari'}).isDisabled());await kirim();
  // perbaiki durasi: ikut untuk dua laporan, upah dihitung ulang
  await T('Perbaiki');await T('Salah durasi');await T('Satu hari');await T('Periksa dulu');await ada('Yang berubah');await foto('perbaiki');await T('Sudah benar, kirim');await ada('Laporan sudah diperbaiki');
  assert.equal((await db.doc('wage_entitlements/wage_v1_NARDI_'+mundur(1)).get()).data().tarif,100000);
  // tanpa sinyal: tersimpan di HP, terkirim sekali sesudahnya
  await isi('Pekerja A',2,'K1','Pemangkasan','Setengah hari');await p.evaluate(()=>{window.__tanpaSinyal=true;});await T('Periksa dulu');await T('Sudah benar, kirim');await ada('Belum terkirim.');await foto('tanpa-sinyal');
  await p.evaluate(()=>{window.__tanpaSinyal=false;});await T('Kirim sekarang');await ada('1 laporan sudah sampai');assert.equal((await db.collection('device_reports').get()).size,3);assert.equal(await p.evaluate(()=>localStorage.getItem('lapor_kebun_antrian_v1')),'[]');
  await isi('Pekerja B',1,'K1','Panen','Setengah hari');await kirim();
  // bayar: centang + di muka, lalu laporan berikutnya lunas sendiri
  await tab('Bayar');await ada('Upah Pekerja B: Rp50.000');assert.equal(await p.getByRole('button',{name:'Pekerja B'}).count(),0);await T('Centang semua');await p.getByLabel('Tambah hari').click();await p.getByLabel('Tambah hari').click();await foto('bayar');await T('Catat bayar Rp250.000');await foto('bayar-periksa');await T('Sudah saya serahkan');await ada('Pembayaran Rp250.000 sudah tercatat');
  await isi('Pekerja A',0,'K2','Babat rumput','Setengah hari');await T('Periksa dulu');await T('Sudah benar, kirim');await ada('Upahnya sudah dibayar di muka');await foto('daftar');
  await tab('Bayar');await ada('Sisa bayar di muka');
  // upah sudah dibayar: jadi usulan; pemilik menyetujui
  await tab('Laporan terakhir');const kartu=p.locator('article',{hasText:'Pemangkasan'});await kartu.getByRole('button',{name:'Batalkan'}).click();await T('Usulkan ke Pak Adib');await ada('Usulan terkirim');await ada('Menunggu Pak Adib');
  await p.evaluate(()=>{window.__akun='pemilik';});await p.locator('#akun').click();await p.locator('#tabs button',{hasText:'Usulan (1)'}).click();await foto('usulan');await T('Setujui');await ada('Usulan disetujui');
  assert.equal((await db.doc('wage_entitlements/wage_v1_NARDI_'+mundur(2)).get()).exists,false);
  await tab('Bayar');await T('Pekerja B');await ada('Upah Pekerja B yang belum dibayar');await T('Centang semua');await T('Catat bayar Rp50.000');await T('Sudah saya serahkan');await ada('Pembayaran Rp50.000');
  await T('Salah catat, urungkan');await T('Ya, urungkan');await p.locator('[role=status]',{hasText:'Kembali menjadi belum dibayar.'}).waitFor();
  const kas=(await db.doc('cashbook/active').get()).data().data.reduce((n,x)=>n+x.keluar,0),st=(await db.collection('payroll_states').get()).docs.map(d=>d.data()).filter(x=>x.status==='lunas');
  const kb=(await db.doc('sop_status/kasbon').get()).data().data.reduce((n,k)=>n+k.terpotong,0);assert.equal(kas+st.reduce((n,x)=>n+x.wage.tarif,0)-kb,250000,'uang keluar = yang benar-benar diserahkan');
  assert.deepEqual(galat,[]);console.log('lulus',lebar);await ctx.close();
 }
 await b.close();server.close();process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
