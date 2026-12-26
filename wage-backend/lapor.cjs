'use strict';
/*
 * HALAMAN LAPOR KEBUN — satu pintu server (ADR-062, disetujui Adib 26 Des 2026).
 *
 * Halaman pekerja tidak menulis ke Firestore. Semua lewat fungsi ini, jadi aturan berikut berlaku
 * apa pun yang terjadi di HP:
 *   · orang + hari + kegiatan yang sama tidak bisa masuk dua kali;
 *   · kegiatan lain di hari yang sama memakai durasi yang sama, upahnya tetap satu;
 *   · perbaikan dan pembatalan ditulis sebagai rantai baru, isi lama tetap tersimpan;
 *   · upah belum dibayar: perbaikan langsung berlaku. Sudah dibayar: menjadi usulan untuk pemilik;
 *   · akun pencatat (staff_entry) hanya boleh mencatat bayar untuk pekerja di PEKERJA_DIBAYARKAN;
 *   · bayar di muka paling banyak MAKS_HARI_MUKA hari setengah hari.
 * Tidak ada uang yang dipindahkan; yang dicatat adalah uang yang sudah diserahkan.
 */
const {FieldValue}=require('firebase-admin/firestore');
const {isDeepStrictEqual:equal}=require('node:util');
const {randomUUID}=require('node:crypto');
const P=require('./processor.cjs');
const {validReportBody}=require('./report-body.cjs');
const {buatIzin}=require('./izin-bayar.cjs');
const {rencanaPotong,potong,keadaanLunas,pakaiMuka}=require('./muka.cjs');

// Yang tampil = aktif di entry_roster DAN ada di sini (pratinjau yang disetujui: dua orang).
const PELAPOR=['CHRISTO','NARDI'];
const PEKERJA_DIBAYARKAN=['NARDI'],MAKS_HARI_MUKA=7;
const KEGIATAN=['pemupukan_kimia','pemupukan_organik','babat_rumput','pemangkasan','panen','penjemuran','sortasi_buah','penyemprotan','build_rorak','kompos_kulit_kopi','tanam_penaung','opt_monitoring','lain'];
const CUACA=['cerah','mendung','hujan_ringan','hujan_deras'];
class Tolak extends Error{constructor(kode,pesan,rinci){super(pesan);this.kode=kode;this.rinci=rinci||null;}}
const tolak=(kode,pesan,rinci)=>{throw new Tolak(kode,pesan,rinci);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const hariIni=()=>new Date(Date.now()+7*3600e3).toISOString().slice(0,10);
const teks=(x,maks)=>typeof x==='string'&&x.trim().length>0&&x.length<=maks;
const danaDari=kebun=>kebun.includes('K4')?'K4':'K1_K3';
const cocok=(re,x)=>typeof x==='string'&&re.test(x);
const LAP=/^lap_[A-Za-z0-9_-]{1,96}$/,WAGE=/^wage_v1_[A-Z][A-Z0-9_]{0,63}_\d{4}-\d\d-\d\d$/,BAYAR=/^by_[A-Za-z0-9-]{8,60}$/;

async function pengguna(db,auth){
 const t=auth?.token;
 if(!auth?.uid||t?.email_verified!==true||t.firebase?.sign_in_provider!=='google.com')tolak('masuk','Masuk dulu dengan akun Google yang diizinkan Pak Adib.');
 const [p,g]=await Promise.all([db.doc('entry_policy/active').get(),db.doc('entry_grants/'+auth.uid).get()]),a=p.data(),b=g.data();
 if(!a||a.paused!==false||!b||b.uid!==auth.uid||b.enabled!==true||b.writer_epoch!==a.writer_epoch||!['staff','staff_entry'].includes(b.role))tolak('izin','Akun Google ini belum diizinkan mengisi laporan.');
 return {uid:auth.uid,pemilik:b.role==='staff',lewat:b.role==='staff'?'Adib':'Christo'};
}
async function dasar(tx,db){
 const [pol,ros,wp]=await Promise.all([tx.get(db.doc('device_entry_policy/active')),tx.get(db.doc('entry_roster/active')),tx.get(db.doc('wage_policy/active'))]);
 const d=pol.data(),r=ros.data(),p=wp.data();
 if(!d||d.enabled!==true||!r||r.version!==d.roster_version||!P.policyValid(p))tolak('siap','Daftar pekerja belum siap di server. Laporan tetap tersimpan di HP.');
 return {d,r,p};
}
const token=(b,id)=>b.p.workers[id]?.legacy_token;
const kunciUpah=(b,x)=>P.wageId(token(b,x.pelapor),x.tanggal);

function susun(b,masukan,{id,lama}){
 const m=masukan;
 if(!obj(m))tolak('isi','Isi laporan tidak terbaca.');
 const w=b.p.workers[m.pelapor],r=b.r.workers?.[m.pelapor];
 if(!w||!r||r.active!==true||r.retired!==false||!PELAPOR.includes(w.legacy_token)&&lama?.pelapor!==m.pelapor)tolak('pelapor','Pekerja ini tidak ada di daftar aktif.');
 if(!P.calendar(m.tanggal)||m.tanggal>hariIni()||m.tanggal<w.effective_from)tolak('tanggal','Tanggal kerja tidak bisa dipakai. Pilih hari ini atau hari sebelumnya.');
 const kebun=Array.isArray(m.kebun)?[...new Set(m.kebun)].sort():[];
 if(!kebun.length||kebun.some(k=>!['K1','K2','K3','K4'].includes(k)))tolak('kebun','Pilih kebunnya dulu.');
 if(kebun.includes('K4')&&kebun.length>1)tolak('kebun','K4 dilaporkan sendiri, terpisah dari K1 sampai K3.');
 if(!KEGIATAN.includes(m.kategori)&&m.kategori!==lama?.kategori)tolak('kegiatan','Pilih kegiatannya dulu.');
 if(!['setengah_hari','full_day'].includes(m.durasi))tolak('durasi','Pilih setengah hari atau satu hari.');
 const pohon=m.pohon??0;if(!Number.isSafeInteger(pohon)||pohon<0||pohon>5000)tolak('pohon','Jumlah pohon tidak masuk akal.');
 const catatan=typeof m.catatan==='string'?m.catatan.trim():'';if(catatan.length>2000)tolak('catatan','Catatan terlalu panjang.');
 const hujan=k=>{const v=m[k];if(v===null||v===undefined)return null;if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1500)tolak('hujan','Angka hujan tidak masuk akal.');return v;};
 const h1=hujan('hujan_24h'),h7=hujan('hujan_7d'),tanpaHujan='Data hujan tidak tersedia; angka 0 bukan hasil ukur.';
 const pakaiLama=lama&&h1===null&&h7===null;
 const body={id,tgl:m.tanggal,tanggal:m.tanggal,pelapor:m.pelapor,bidang:kebun[0].slice(1),kategori:m.kategori,kebun_list:kebun,kebun_primary:kebun[0],kebun_list_str:kebun.join('+'),pohon,detail:catatan||'(no detail)',durasi:m.durasi,
  detail_form:lama&&lama.kategori===m.kategori?lama.detail_form:null,rainfall_24h:pakaiLama?lama.rainfall_24h:h1??0,rainfall_7d:pakaiLama?lama.rainfall_7d:h7??0,compliance:lama?.compliance??'compliant',alerts:pakaiLama?lama.alerts:h1===null?[tanpaHujan]:[],created_at:lama?.created_at??new Date().toISOString(),schema_version:'3.5',src:lama?.src??'wakif_form'};
 if(!validReportBody(body))tolak('isi','Isi laporan tidak sesuai. Muat ulang halaman lalu coba lagi.');
 return body;
}
function tambahan(m){
 const foto=m.foto===undefined?[]:m.foto;
 if(!Array.isArray(foto)||foto.length>3||foto.some(f=>typeof f!=='string'||f.length>280000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(f)))tolak('foto','Foto tidak bisa dikirim. Paling banyak 3 foto.');
 const c=k=>CUACA.includes(m[k])?m[k]:null,j=m.jarak_km;
 return {cuaca_pagi:c('cuaca_pagi'),cuaca_siang:c('cuaca_siang'),cuaca_sumber:['open-meteo','pekerja'].includes(m.cuaca_sumber)?m.cuaca_sumber:null,jarak_kebun_km:typeof j==='number'&&Number.isFinite(j)&&j>=0&&j<20000?Math.round(j*10)/10:null,foto,jumlah_foto:foto.length};
}
const ringkasBody=b=>({pelapor:b.pelapor,tanggal:b.tanggal,kebun:b.kebun_list,kategori:b.kategori,durasi:b.durasi,pohon:b.pohon,catatan:b.detail==='(no detail)'?'':b.detail});

async function periksaHari(tx,db,b,body,kecuali){
 const hari=(await P.laporanHari(tx,db,b.p,token(b,body.pelapor),body.tanggal)).filter(e=>e.id!==kecuali);
 const kembar=hari.find(e=>e.body.kategori===body.kategori);
 if(kembar)tolak('ganda','Kegiatan ini sudah dilaporkan untuk orang dan hari yang sama. Perbaiki laporan yang sudah ada.',{id:kembar.id});
 return hari;
}

async function selesaikan(db,hari){
 const hasil={};
 for(const key of new Set(hari)){
  const [,tok,tgl]=key.match(/^wage_v1_(.+)_(\d{4}-\d\d-\d\d)$/);
  const h=await P.hitungHari(db,tok,tgl);let m=null;
  if(h.reason==='eligible'){m=await pakaiMuka(db,key);if(m.status!=='lunas')await buatIzin(db,key);}
  hasil[key]={alasan:h.reason,muka:m?.status==='lunas'?m.tgl:null};
 }
 return hasil;
}

async function kirim(db,u,{id,laporan}){
 if(!cocok(LAP,id))tolak('isi','Nomor laporan tidak sah.');
 const extra=tambahan(laporan||{});
 const x=await db.runTransaction(async tx=>{
  const b=await dasar(tx,db),ref=db.doc('device_reports/'+id),ada=await tx.get(ref);
  if(ada.exists){if(ada.data().owner_uid!==u.uid)tolak('isi','Nomor laporan sudah dipakai.');return {key:kunciUpah(b,ada.data().submitted_body),sudah:true};}
  const body=susun(b,laporan,{id}),hari=await periksaHari(tx,db,b,body,id);
  const lain=hari.find(e=>(e.body.durasi==='satu_hari'?'full_day':e.body.durasi)!==body.durasi);
  if(lain)tolak('durasi','Durasi harus sama dengan laporan lain di hari itu.',{id:lain.id});
  const row={contract_version:1,report_id:id,command_id:id,writer_epoch:b.d.epoch,roster_version:b.d.roster_version,submitted_body:body,owner_uid:u.uid,committed_revision:1,committed_at:FieldValue.serverTimestamp()};
  tx.create(ref,row);tx.create(db.doc('device_receipts/'+id),row);
  tx.set(db.doc('report_extras/'+id),{...extra,uid:u.uid,dibuat:FieldValue.serverTimestamp()});
  return {key:kunciUpah(b,body),sudah:false};
 });
 await P.processCreated(db,'device_reports',id);
 const h=await selesaikan(db,[x.key]);
 return {id,sudah:x.sudah,upah:h[x.key]};
}

async function bacaLaporan(tx,db,id){
 const [r,c,l,h]=await Promise.all([tx.get(db.doc('device_reports/'+id)),tx.get(db.doc('device_receipts/'+id)),tx.get(db.doc('laporan/'+id)),tx.get(db.doc('report_heads/'+id))]);
 if(!r.exists||l.exists||P.original('device_reports',id,r.data(),c.data()))tolak('isi','Laporan ini tidak bisa diubah dari sini. Hubungi Pak Adib.');
 const value=r.data(),head=h.data();let body=value.submitted_body,batal=false;
 if(head){const kor=await P.bacaKoreksi(tx,db,id,head,value);if(kor){body=kor.body;batal=kor.batal;}else if(P.detailOnlyHead(head,body,value.owner_uid))body=head.body;else tolak('isi','Riwayat laporan ini perlu diperiksa dulu. Hubungi Pak Adib.');}
 return {id,value,head,body,batal,revisi:head?.revision||1};
}
function tulisKoreksi(tx,db,L,{body,batal,alasan,uid}){
 const cid='cmd_kor_'+randomUUID(),revision=L.revisi+1;
 const operation={kind:P.KOREKSI,command_id:cid,target:L.id,expected_revision:L.revisi,predecessor:L.head?.command_id||L.id,reason:alasan,body,batal,actor_uid:uid};
 const row={operation,owner_uid:L.value.owner_uid,writer_epoch:L.value.writer_epoch,roster_version:L.value.roster_version,revision,committed_at:FieldValue.serverTimestamp()};
 tx.create(db.doc('operation_events/'+cid),row);tx.create(db.doc('operation_receipts/'+cid),row);
 tx.set(db.doc('report_heads/'+L.id),{revision,command_id:cid,owner_uid:L.value.owner_uid,body});
}
const barisKasMuka=({id,tgl,nama,jumlah,ket,dana,kini})=>({id:'cb_'+id,tgl,tipe:'bayar_upah',kat:'3.2',ket:`Bayar di muka ${nama} — ${ket} [kasbon]`,masuk:0,keluar:jumlah,src:'autolink',nota:null,ref:'kasbon_'+id,last_modified_at:kini,...(dana==='K4'?{fund:'K4'}:{})});

// Satu perbaikan atau pembatalan. paksa = pemilik menyetujui perubahan pada upah yang sudah dibayar.
async function ubah(db,u,{id,revisi,laporan,alasan,batal=false},{paksa=false,usulan=null}={}){
 if(!cocok(LAP,id)||!teks(alasan,200))tolak('alasan','Pilih dulu apa yang salah.');
 if(laporan)tambahan(laporan);
 const hasil=await db.runTransaction(async tx=>{
  const b=await dasar(tx,db),L=await bacaLaporan(tx,db,id);
  if(L.batal)tolak('batal','Laporan ini sudah dibatalkan.');
  if(L.revisi!==revisi)tolak('berubah','Laporan ini baru saja berubah. Buka lagi dari daftar.');
  const body=batal?L.body:susun(b,laporan,{id,lama:L.body});
  if(!batal&&equal(body,L.body))tolak('sama','Belum ada yang diubah.');
  const kLama=kunciUpah(b,L.body),kBaru=kunciUpah(b,body);
  const hari=batal?[]:await periksaHari(tx,db,b,body,id);
  const ikut=hari.filter(e=>(e.body.durasi==='satu_hari'?'full_day':e.body.durasi)!==body.durasi);
  if(ikut.length&&kLama!==kBaru)tolak('durasi','Durasi harus sama dengan laporan lain di hari itu.',{id:ikut[0].id});
  const saudara=[];for(const e of ikut){if(e.lane!=='device_reports')tolak('durasi','Durasi laporan lain di hari itu tidak bisa ikut diubah. Hubungi Pak Adib.');saudara.push(await bacaLaporan(tx,db,e.id));}
  const kunci=[...new Set([kLama,kBaru])];
  const [st,kb,cb,up,usul]=await Promise.all([Promise.all(kunci.map(k=>tx.get(db.doc('payroll_states/'+k)))),tx.get(db.doc('sop_status/kasbon')),tx.get(db.doc('cashbook/active')),tx.get(db.doc('upah/active')),tx.get(db.collection('report_proposals').where('report_id','==',id))]);
  if(!usulan&&usul.docs.some(d=>d.data().status==='menunggu'))tolak('usulan','Laporan ini masih menunggu jawaban Pak Adib.');
  const kasbon=Array.isArray(kb.data()?.data)?kb.data().data:[];
  const tunai=st.map((s,i)=>({key:kunci[i],st:s.data()})).filter(x=>x.st?.status==='lunas'&&!P.potonganUntuk(kasbon,x.key).length);
  const lamaLunas=(up.data()?.data||[]).some(x=>kunci.includes(P.wageId(b.p.workers[x.pelapor]?.legacy_token||x.pelapor,x.tgl)));
  if((tunai.length||lamaLunas)&&!paksa){
   const uid='us_'+randomUUID();
   tx.create(db.doc('report_proposals/'+uid),{id:uid,report_id:id,revisi,batal,laporan:batal?null:{...ringkasBody(body)},sebelum:ringkasBody(L.body),alasan,uid:u.uid,status:'menunggu',dibuat:FieldValue.serverTimestamp()});
   return {usulan:uid,kunci:[]};
  }
  const kini=new Date().toISOString(),berdampak=batal||kLama!==kBaru||L.body.durasi!==body.durasi||danaDari(L.body.kebun_list)!==danaDari(body.kebun_list);
  if(berdampak&&lamaLunas)tolak('lama','Upah hari itu ada di catatan lama. Perlu diperiksa satu per satu bersama Claude.');
  if(berdampak&&tunai.length){
   // Uangnya sudah diserahkan: tetap tercatat keluar pada tanggal yang sama sebagai sisa di muka, lalu upah dihitung ulang.
   const kas=cb.data()?.data;if(!Array.isArray(kas))tolak('siap','Buku kas belum terbaca.');
   const k2=[...kasbon],kas2=[...kas];
   for(const x of tunai){const w=x.st.wage,kid='km_'+randomUUID(),jumlah=w.tarif*w.qty,ket='dari upah '+w.tgl+' yang laporannya dikoreksi';
    k2.push({id:kid,tgl:x.st.paid_date,pelapor:w.pelapor,jumlah,keperluan:'Sisa upah '+w.tgl+' sesudah koreksi laporan',catatan:'',sumber:'lapor_kebun',terpotong:0,potongan:[],muka:true,semua:true,dana:w.fund||'K1_K3',uid:u.uid,created_at:kini,last_modified_at:kini});
    kas2.push(barisKasMuka({id:kid,tgl:x.st.paid_date,nama:w.worker,jumlah,ket,dana:w.fund,kini}));
    P.lepasLunas(tx,db,x.key,x.st,'Koreksi laporan disetujui pemilik');}
   tx.set(db.doc('sop_status/kasbon'),{data:k2,updated_at:kini,updated_by:'halaman lapor'},{merge:true});
   tx.set(db.doc('cashbook/active'),{data:kas2,updated_at:kini,updated_by:'halaman lapor'},{merge:true});
  }
  tulisKoreksi(tx,db,L,{body,batal,alasan,uid:u.uid});
  for(const s of saudara)tulisKoreksi(tx,db,s,{body:{...s.body,durasi:body.durasi},batal:false,alasan:'Mengikuti durasi laporan lain di hari yang sama',uid:u.uid});
  if(!batal&&Array.isArray(laporan.foto)&&laporan.foto.length)tx.set(db.doc('report_extras/'+id),{foto:laporan.foto,jumlah_foto:laporan.foto.length},{merge:true});
  if(usulan)tx.update(db.doc('report_proposals/'+usulan),{status:'disetujui',dijawab:FieldValue.serverTimestamp()});
  return {usulan:null,kunci};
 });
 return {id,usulan:!!hasil.usulan,upah:hasil.kunci.length?await selesaikan(db,hasil.kunci):{}};
}
async function putuskan(db,u,{usulan,setuju}){
 if(!u.pemilik)tolak('izin','Hanya Pak Adib yang bisa memutuskan usulan.');
 if(!cocok(/^us_[a-f0-9-]{36}$/,usulan)||typeof setuju!=='boolean')tolak('isi','Usulan tidak dikenal.');
 const ref=db.doc('report_proposals/'+usulan),d=(await ref.get()).data();
 if(!d||d.status!=='menunggu')tolak('usulan','Usulan ini sudah dijawab.');
 if(!setuju){await ref.update({status:'ditolak',dijawab:FieldValue.serverTimestamp()});return {status:'ditolak'};}
 await ubah(db,u,{id:d.report_id,revisi:d.revisi,laporan:d.laporan,alasan:d.alasan,batal:d.batal},{paksa:true,usulan});
 return {status:'disetujui'};
}

async function bayar(db,u,{id,upah,tgl,muka}){
 if(!cocok(BAYAR,id)||!Array.isArray(upah)||upah.length>60||new Set(upah).size!==upah.length||upah.some(k=>!cocok(WAGE,k)))tolak('isi','Pilihan bayar tidak terbaca.');
 if(!P.calendar(tgl)||tgl>hariIni())tolak('tanggal','Pilih tanggal uangnya diserahkan.');
 const hari=muka?.hari||0,dana=muka?.dana;
 if(!Number.isSafeInteger(hari)||hari<0||hari>MAKS_HARI_MUKA||hari>0&&!['K1_K3','K4'].includes(dana))tolak('muka','Bayar di muka paling banyak '+MAKS_HARI_MUKA+' hari.');
 if(!upah.length&&!hari)tolak('isi','Centang dulu hari yang dibayar.');
 const hasil=await db.runTransaction(async tx=>{
  const b=await dasar(tx,db),bref=db.doc('payroll_batches/'+id),kr=db.doc('sop_status/kasbon'),cr=db.doc('cashbook/active');
  const [ada,kb,cb,...isi]=await Promise.all([tx.get(bref),tx.get(kr),tx.get(cr),...upah.flatMap(k=>['wage_entitlements','wage_processing','payroll_states'].map(c=>tx.get(db.doc(c+'/'+k))))]);
  if(ada.exists){if(ada.data().uid!==u.uid)tolak('isi','Nomor pembayaran sudah dipakai.');return ada.data();}
  let kasbon=kb.data()?.data;const kas=cb.data()?.data;
  if(!Array.isArray(kasbon)||!Array.isArray(kas))tolak('siap','Buku kas belum terbaca. Coba lagi.');
  const daftar=upah.map((k,i)=>({key:k,w:isi[i*3].data(),p:isi[i*3+1].data(),st:isi[i*3+2].data()}));
  for(const x of daftar){
   if(!x.w||x.w.eligible!==true||x.w.status!=='belum'||x.p?.reason!=='eligible')tolak('upah','Ada upah yang belum siap dibayar. Muat ulang daftarnya.');
   if(x.st?.status==='lunas')tolak('lunas','Ada hari yang sudah tercatat lunas. Muat ulang daftarnya.');
   if(kas.some(c=>c.id==='cb_payroll_'+x.key||typeof c.ref==='string'&&c.ref==='upah_'+x.key))tolak('kas','Ada hari yang sudah punya catatan kas. Hubungi Pak Adib.');
  }
  const orang=[...new Set(daftar.map(x=>x.w.pelapor))];
  if(orang.length>1)tolak('isi','Bayar satu orang dulu.');
  const tok=orang[0]||(cocok(/^[A-Z][A-Z0-9_]{0,63}$/,muka?.pelapor)?muka.pelapor:null),pekerja=Object.values(b.p.workers).find(w=>w.legacy_token===tok);
  if(!pekerja)tolak('isi','Pekerjanya tidak dikenal.');
  if(!u.pemilik&&!PEKERJA_DIBAYARKAN.includes(tok))tolak('izin','Upah ini hanya bisa dicatat oleh Pak Adib.');
  if(kasbon.some(k=>k&&k.muka!==true&&k.pelapor===tok&&P.sisaEntri(k)>0))tolak('kasbon','Masih ada kasbon lama. Pembayaran ini dicatat oleh Pak Adib.');
  const kini=new Date().toISOString(),bruto=daftar.reduce((n,x)=>n+x.w.tarif*x.w.qty,0);let dipotong=0;const lunas=[];
  for(const x of daftar.sort((a,c)=>a.w.tgl.localeCompare(c.w.tgl))){
   const ambil=rencanaPotong(kasbon,{pelapor:tok,dana:x.w.fund,tarif:x.w.tarif,tgl:'9999-12-31',sebagian:true});
   if(ambil.length){kasbon=potong(kasbon,ambil,x.key,tgl,kini);dipotong+=ambil.reduce((n,a)=>n+a.jumlah,0);}
   const row=keadaanLunas({wage:x.w,previous:x.st||null,tgl,reason:'Dicatat lewat '+u.lewat,uid:u.uid});
   tx.set(db.doc('payroll_states/'+x.key),row);tx.create(db.doc('payroll_events/'+row.event_id),row);lunas.push({key:x.key,event:row.event_id});
  }
  let mid=null;const jumlahMuka=hari*pekerja.half_day;
  if(hari){mid='km_'+id.slice(3);
   kasbon=[...kasbon,{id:mid,tgl,pelapor:tok,jumlah:jumlahMuka,keperluan:`Bayar di muka ${hari} hari`,catatan:'',sumber:'lapor_kebun',terpotong:0,potongan:[],muka:true,hari,dana,uid:u.uid,created_at:kini,last_modified_at:kini}];
   tx.set(cr,{data:[...kas,barisKasMuka({id:mid,tgl,nama:pekerja.name,jumlah:jumlahMuka,ket:`${hari} hari kerja berikutnya`,dana,kini})],updated_at:kini,updated_by:'halaman lapor'},{merge:true});}
  if(dipotong||hari)tx.set(kr,{data:kasbon,updated_at:kini,updated_by:'halaman lapor'},{merge:true});
  const batch={id,uid:u.uid,lewat:u.lewat,pelapor:tok,nama:pekerja.name,upah:lunas,tgl,bruto,dipotong,muka:mid,hari_muka:hari,jumlah_muka:jumlahMuka,serah:bruto-dipotong+jumlahMuka,dibuat:kini,dana_muka:hari?dana:null,status:'tercatat'};
  tx.create(bref,batch);return batch;
 });
 // Upah yang belum dicentang tetapi dikerjakan sesudah uang di muka diserahkan langsung memakai uang itu.
 if(hasil.muka){const e=await db.collection('wage_entitlements').where('pelapor','==',hasil.pelapor).get();
  for(const k of e.docs.map(d=>d.data()).filter(w=>w.tgl>=hasil.tgl).map(w=>w.id).sort())await pakaiMuka(db,k);}
 return {id,serah:hasil.serah};
}
async function urungkan(db,u,{id}){
 if(!cocok(BAYAR,id))tolak('isi','Pembayaran tidak dikenal.');
 const kunci=await db.runTransaction(async tx=>{
  const bref=db.doc('payroll_batches/'+id),kr=db.doc('sop_status/kasbon'),cr=db.doc('cashbook/active');
  const [bs,kb,cb]=await Promise.all([tx.get(bref),tx.get(kr),tx.get(cr)]),x=bs.data();
  if(!x||x.status!=='tercatat')tolak('isi','Pembayaran ini sudah diurungkan.');
  if(!u.pemilik&&(x.uid!==u.uid||new Date(Date.parse(x.dibuat)+7*3600e3).toISOString().slice(0,10)!==hariIni()))tolak('izin','Pembayaran hari lain hanya bisa diurungkan oleh Pak Adib.');
  let kasbon=kb.data()?.data||[];const m=x.muka&&kasbon.find(k=>k.id===x.muka),terpakai=m?[...new Set((m.potongan||[]).flatMap(q=>q.upah_ids))]:[];
  const st=await Promise.all([...x.upah.map(y=>y.key),...terpakai].map(k=>tx.get(db.doc('payroll_states/'+k)))),kini=new Date().toISOString();
  x.upah.forEach((y,i)=>{const s=st[i].data();if(s?.status!=='lunas'||s.event_id!==y.event)tolak('berubah','Salah satu upahnya sudah berubah. Hubungi Pak Adib.');});
  const semua=[...x.upah.map(y=>y.key),...terpakai];
  semua.forEach((k,i)=>{const s=st[i].data();if(s?.status==='lunas')P.lepasLunas(tx,db,k,s,'Salah catat, diurungkan lewat '+u.lewat);kasbon=P.lepasPotongan(kasbon,k,kini);});
  if(x.muka){kasbon=kasbon.filter(k=>k.id!==x.muka);
   tx.set(cr,{data:(cb.data()?.data||[]).map(c=>c.ref==='kasbon_'+x.muka?{...c,keluar:0,voided_kasbon:true,ket:'[DIBATALKAN] '+c.ket,last_modified_at:kini}:c),updated_at:kini,updated_by:'halaman lapor'},{merge:true});}
  tx.set(kr,{data:kasbon,updated_at:kini,updated_by:'halaman lapor'},{merge:true});
  tx.update(bref,{status:'diurungkan',diurungkan:kini,diurungkan_uid:u.uid});
  return semua;
 });
 await selesaikan(db,kunci);
 return {id};
}

async function muat(db,u){
 const ambil=c=>db.collection(c).get().then(s=>s.docs.map(d=>d.data()));
 const b=await db.runTransaction(tx=>dasar(tx,db),{readOnly:true});
 const [lap,heads,ev,ent,st,pr,kbs,batch,usul,ex]=await Promise.all([db.collection('device_reports').get(),db.collection('report_heads').get(),ambil('operation_events'),ambil('wage_entitlements'),ambil('payroll_states'),db.collection('wage_processing').get(),db.doc('sop_status/kasbon').get(),ambil('payroll_batches'),ambil('report_proposals'),db.collection('report_extras').select('cuaca_pagi','cuaca_siang','jumlah_foto').get()]);
 const kepala=new Map(heads.docs.map(d=>[d.id,d.data()])),peristiwa=new Map(ev.map(e=>[e.operation?.command_id,e])),lunas=new Map(st.filter(s=>s.status==='lunas').map(s=>[s.wage_id,s]));
 const kasbon=Array.isArray(kbs.data()?.data)?kbs.data().data:[],aktif=Object.values(b.r.workers).filter(w=>w.active&&!w.retired).map(w=>({id:w.id,nama:w.name,kode:token(b,w.id)})).filter(w=>PELAPOR.includes(w.kode)),kode=new Set(aktif.map(w=>w.kode));
 const cuaca=new Map(ex.docs.map(d=>[d.id,d.data()])),batas=new Date(Date.now()-60*864e5).toISOString().slice(0,10);
 const laporan=lap.docs.map(d=>{const v=d.data(),h=kepala.get(d.id),o=h&&peristiwa.get(h.command_id)?.operation,body=h?.body||v.submitted_body,key=kunciUpah(b,body),s=lunas.get(key),pot=P.potonganUntuk(kasbon,key).length>0;
  return {id:d.id,...ringkasBody(body),revisi:h?.revision||1,diperbaiki:o?.kind===P.KOREKSI?h.revision-1:0,batal:o?.batal===true,dibayar:s?s.paid_date:null,muka:!!s&&pot,foto:cuaca.get(d.id)?.jumlah_foto||0,usulan:usul.some(x=>x.report_id===d.id&&x.status==='menunggu')};}).filter(x=>x.tanggal>=batas&&kode.has(token(b,x.pelapor))).sort((a,c)=>c.tanggal.localeCompare(a.tanggal)||a.id.localeCompare(c.id));
 const boleh=w=>u.pemilik||PEKERJA_DIBAYARKAN.includes(w.pelapor);
 const belum=ent.filter(w=>w.eligible===true&&!lunas.has(w.id)&&kode.has(w.pelapor)).sort((a,c)=>a.tgl.localeCompare(c.tgl)).map(w=>({id:w.id,kode:w.pelapor,tanggal:w.tgl,jumlah:w.tarif*w.qty,durasi:w.satuan,dana:w.fund,boleh:boleh(w)}));
 const tahan=pr.docs.filter(d=>d.id.startsWith('wage_v1_')&&d.data().status==='unresolved'&&kode.has(d.data().worker)).map(d=>({kode:d.data().worker,tanggal:d.data().tgl,alasan:d.data().reason}));
 const muka=kasbon.filter(k=>k?.muka===true&&kode.has(k.pelapor)&&P.sisaEntri(k)>0).map(k=>({kode:k.pelapor,tgl:k.tgl,dana:k.dana,jumlah:k.jumlah,sisa:P.sisaEntri(k)}));
 const riwayat=batch.filter(x=>x.status==='tercatat'&&(u.pemilik||x.uid===u.uid)).sort((a,c)=>c.dibuat.localeCompare(a.dibuat)).slice(0,8).map(x=>({id:x.id,nama:x.nama,tgl:x.tgl,serah:x.serah,hari:x.upah.length,hari_muka:x.hari_muka,lewat:x.lewat,boleh_urung:u.pemilik||new Date(Date.parse(x.dibuat)+7*3600e3).toISOString().slice(0,10)===hariIni()}));
 const usulan=u.pemilik?usul.filter(x=>x.status==='menunggu').map(x=>({id:x.id,batal:x.batal,alasan:x.alasan,sebelum:x.sebelum,sesudah:x.laporan})):[];
 return {hari_ini:hariIni(),pemilik:u.pemilik,pekerja:aktif.map(w=>({...w,setengah:b.p.workers[w.id].half_day,penuh:b.p.workers[w.id].full_day,dibayarkan:u.pemilik||PEKERJA_DIBAYARKAN.includes(w.kode)})),laporan,belum,tahan,muka,riwayat,usulan,maks_muka:MAKS_HARI_MUKA};
}
async function foto(db,u,{id}){if(!cocok(LAP,id))tolak('isi','Laporan tidak dikenal.');return {foto:(await db.doc('report_extras/'+id).get()).data()?.foto||[]};}

const AKSI={muat,kirim,perbaiki:(db,u,x)=>ubah(db,u,{...x,batal:false}),batalkan:(db,u,x)=>ubah(db,u,{...x,laporan:null,batal:true}),putuskan,bayar,urungkan,foto};
async function jalankan(db,auth,data){
 if(!obj(data)||!Object.hasOwn(AKSI,data.aksi))tolak('isi','Permintaan tidak dikenal. Muat ulang halaman.');
 const u=await pengguna(db,auth),{aksi,...isi}=data;
 return AKSI[aksi](db,u,isi);
}
module.exports={jalankan,Tolak,hariIni,selesaikan,PEKERJA_DIBAYARKAN,MAKS_HARI_MUKA,KEGIATAN};
