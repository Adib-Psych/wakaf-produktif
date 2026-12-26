// Halaman lapor pekerja (ADR-064). Tampilan saja: semua aturan ganda, koreksi dan bayar diputuskan server.
const KEGIATAN={pemupukan_kimia:'Pupuk kimia',pemupukan_organik:'Pupuk organik',babat_rumput:'Babat rumput',pemangkasan:'Pemangkasan',panen:'Panen',penjemuran:'Penjemuran',sortasi_buah:'Sortasi buah'};
const KEGIATAN_LAIN={penyemprotan:'Semprot',build_rorak:'Buat rorak',kompos_kulit_kopi:'Kompos kulit kopi',tanam_penaung:'Tanam penaung',opt_monitoring:'Cek hama',lain:'Pekerjaan lain'};
const SEMUA={...KEGIATAN,...KEGIATAN_LAIN},DUR={setengah_hari:'Setengah hari',full_day:'Satu hari'},DANA={K1_K3:'Kebun wakaf',K4:'K4'};
const CUACA={cerah:'cerah',mendung:'mendung',hujan_ringan:'hujan ringan',hujan_deras:'hujan deras'};
const ALASAN=['Salah tanggal','Salah orang','Salah durasi','Salah kebun','Salah kegiatan','Kurang lengkap'];
const TAHAN={mixed_funds:'ada kerja K4 dan kebun lain di hari yang sama',duration_conflict:'durasinya berbeda-beda di hari yang sama'};
const KEBUN={lat:-7.853459,lng:112.371056},KUNCI='lapor_kebun_antrian_v1';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const rp=n=>'Rp'+Number(n).toLocaleString('id-ID');
const lokal=s=>new Date(s+'T12:00:00');
export const tanggal=(s,p)=>lokal(s).toLocaleDateString('id-ID',p?{day:'numeric',month:'short'}:{weekday:'long',day:'numeric',month:'long',year:'numeric'});
const hariWIB=(n=0)=>new Date(Date.now()+7*3600e3-n*864e5).toISOString().slice(0,10);
const selisih=s=>Math.round((lokal(hariWIB())-lokal(s))/864e5);
const uuid=()=>crypto.randomUUID();
const durasi=d=>d==='satu_hari'?'full_day':d;
const kosong=()=>({pelapor:'',tanggal:hariWIB(),kebun:[],kategori:'',durasi:'',pohon:'',catatan:'',foto:[],beda:false,cuaca_pagi:'',cuaca_siang:'',hujan_24h:'',hujan_7d:''});
const kodeCuaca=c=>c==null?null:c<=2?'cerah':c<=48?'mendung':[65,67,75,82,86,95,96,99].includes(c)?'hujan_deras':'hujan_ringan';

// Cuaca titik kebun untuk tanggal kerja, bukan untuk hari pengisian.
export async function ambilCuaca(tgl,ambil=fetch){
 const mundur=Math.min(92,selisih(tgl)+7);
 const r=await ambil(`https://api.open-meteo.com/v1/forecast?latitude=${KEBUN.lat}&longitude=${KEBUN.lng}&hourly=precipitation,weather_code&past_days=${mundur}&forecast_days=1&timezone=Asia%2FJakarta`);
 if(!r.ok)throw Error('cuaca');const h=(await r.json()).hourly,kini=new Date(Date.now()+7*3600e3).toISOString().slice(0,16);
 const awal=new Date(lokal(tgl)-6*864e5),dari=awal.getFullYear()+'-'+String(awal.getMonth()+1).padStart(2,'0')+'-'+String(awal.getDate()).padStart(2,'0');
 let h1=0,h7=0,n1=0,n7=0;const kode={};
 h.time.forEach((t,i)=>{if(t>kini)return;const d=t.slice(0,10),p=h.precipitation[i];if(d===tgl)kode[t.slice(11,13)]=h.weather_code[i];if(typeof p!=='number')return;if(d===tgl){h1+=p;n1++;}if(d>=dari&&d<=tgl){h7+=p;n7++;}});
 if(!n1||n7<24*5)throw Error('cuaca');const b=x=>Math.round(x*10)/10;
 return {tgl,cuaca_pagi:kodeCuaca(kode['08']),cuaca_siang:kodeCuaca(kode['13']),hujan_24h:b(h1),hujan_7d:b(h7)};
}
const jarak=(a,b)=>{const k=Math.PI/180,x=Math.sin((b.lat-a.lat)*k/2)**2+Math.cos(a.lat*k)*Math.cos(b.lat*k)*Math.sin((b.lng-a.lng)*k/2)**2;return 12742*Math.asin(Math.sqrt(x));};
async function kecilkan(file){
 const m=await createImageBitmap(file),c=document.createElement('canvas');
 for(const [sisi,mutu] of [[1100,.65],[900,.55],[700,.45],[500,.4]]){const s=Math.min(1,sisi/Math.max(m.width,m.height));c.width=Math.round(m.width*s);c.height=Math.round(m.height*s);c.getContext('2d').drawImage(m,0,0,c.width,c.height);const u=c.toDataURL('image/jpeg',mutu);if(u.length<=270000)return u;}
 throw Error('foto');
}

export function mountLaporKebun(S0,{simpan=globalThis.localStorage}={}){
 const $=i=>document.getElementById(i);window.laporKebunSiap=true;
 let user=null,D=null,sibuk='',galat='',pesan='',tab='isi',layar='form',form=kosong(),edit=null,extra='',alasan='',tanya='',cuaca=null,cuacaStatus='',posisi=null,fotoBuka=null;
 let cek={},yakin=false,tb=hariWIB(),hariMuka=0,danaMuka='K1_K3',orangBayar='',byId='by_'+uuid(),generasi=0;
 const antrian=()=>{try{const x=JSON.parse(simpan.getItem(KUNCI)||'[]');return Array.isArray(x)?x:[];}catch{return [];}};
 const tulisAntrian=x=>{try{simpan.setItem(KUNCI,JSON.stringify(x));return true;}catch{return false;}};
 const milikku=()=>antrian().filter(x=>x.uid===user?.uid);
 const orang=id=>D?.pekerja.find(w=>w.id===id),nama=id=>orang(id)?.nama||'Pekerja',perKode=k=>D?.pekerja.find(w=>w.kode===k);
 const keg=k=>SEMUA[k]||String(k||'').replaceAll('_',' ');
 const semuaLaporan=()=>[...(D?.laporan||[]),...milikku().map(x=>({...x.laporan,id:x.id,revisi:0,antri:true}))];
 const serupa=()=>form.pelapor&&form.tanggal?semuaLaporan().filter(l=>!l.batal&&l.id!==edit&&l.pelapor===form.pelapor&&l.tanggal===form.tanggal):[];
 const isiTeks=l=>`${keg(l.kategori)} di ${l.kebun.join(' dan ')}, ${(DUR[durasi(l.durasi)]||'durasi belum diisi').toLowerCase()}`;
 const judul=l=>`${nama(l.pelapor)}, ${tanggal(l.tanggal)}`;
 const tek=(a,v,l,on,dis)=>`<button type="button" data-a="${a}" data-v="${esc(v)}"${on==null?'':` aria-pressed="${!!on}"`}${dis?' disabled':''}>${esc(l)}</button>`;
 const kabar=()=>(galat?`<div class="kot w" role="alert"><b>${esc(galat)}</b></div>`:'')+(pesan?`<div class="kot" role="status"><b>${esc(pesan)}</b></div>`:'');

 function kartuCuaca(){
  const f=form,c=cuaca?.tgl===f.tanggal?cuaca:null;
  const pil=(k,l)=>`<label class="lbl small" for="${k}">${l}</label><select id="${k}" data-f="${k}"><option value="">Tidak tahu</option>${Object.entries(CUACA).map(([v,t])=>`<option value="${v}"${f[k]===v?' selected':''}>${t}</option>`).join('')}</select>`;
  const auto=c?`<p>${[c.cuaca_pagi&&'Pagi '+CUACA[c.cuaca_pagi],c.cuaca_siang&&'siang '+CUACA[c.cuaca_siang]].filter(Boolean).join(', ')||'Cuaca pagi dan siang belum tersedia'}. Hujan hari itu ${c.hujan_24h.toLocaleString('id-ID')} mm.</p><p class="small">Perkiraan model Open-Meteo di titik kebun, bukan hasil ukur.</p>`:`<p>${cuacaStatus==='gagal'?'Cuaca otomatis belum tersedia. Laporan tetap bisa dikirim.':'Mengambil cuaca…'}</p>`;
  return `<div class="kot"><h3>Cuaca kebun</h3>${f.beda?`<div class="dua"><div>${pil('cuaca_pagi','Pagi')}</div><div>${pil('cuaca_siang','Siang')}</div></div><div class="dua"><div><label class="lbl small" for="hujan_24h">Hujan hari itu (mm)</label><input id="hujan_24h" data-f="hujan_24h" inputmode="decimal" value="${esc(f.hujan_24h)}"></div><div><label class="lbl small" for="hujan_7d">Hujan seminggu (mm)</label><input id="hujan_7d" data-f="hujan_7d" inputmode="decimal" value="${esc(f.hujan_7d)}"></div></div>`:auto}<div class="ops">${tek('beda','',f.beda?'Pakai cuaca otomatis':'Beda dengan di kebun')}</div></div>`;
 }
 function vForm(){
  const f=form,s=serupa(),asli=edit&&D.laporan.find(l=>l.id===edit),sama=asli&&asli.pelapor===f.pelapor&&asli.tanggal===f.tanggal;
  const kunci=s.length&&!sama?durasi(s[0].durasi):'';if(kunci&&DUR[kunci])f.durasi=kunci;
  const kembar=s.find(l=>f.kategori&&l.kategori===f.kategori);
  let h=`<div class="isi">${kabar()}`;
  if(asli)h+=`<div class="kot b"><h3>Memperbaiki laporan</h3><p>${esc(judul(asli))}: ${esc(isiTeks(asli))}</p>${asli.dibayar&&!asli.muka?'<p><b>Upah hari ini sudah dibayar. Perbaikan dikirim ke Pak Adib dulu.</b></p>':''}<div class="ops">${tek('batalEdit','','Tidak jadi')}</div></div><div><span class="q">Apa yang salah?</span><div class="ops">${ALASAN.map(a=>tek('alasan',a,a,alasan===a)).join('')}</div></div>`;
  h+=`<div><span class="q">Siapa yang bekerja?</span><div class="ops">${D.pekerja.map(w=>tek('pelapor',w.id,w.nama,f.pelapor===w.id)).join('')}</div></div>
  <div><span class="q">Kerja hari apa?</span><div class="ops">${tek('tanggal',hariWIB(),'Hari ini',f.tanggal===hariWIB())}${tek('tanggal',hariWIB(1),'Kemarin',f.tanggal===hariWIB(1))}</div><label class="lbl small" for="tgl">Atau pilih tanggal</label><input type="date" id="tgl" max="${hariWIB()}" value="${f.tanggal}"><p class="tgl">${tanggal(f.tanggal)}</p></div>`;
  if(s.length&&!edit&&extra!==f.pelapor+f.tanggal)return h+`<div class="kot w"><h3>${esc(nama(f.pelapor))} sudah punya laporan untuk ${tanggal(f.tanggal)}</h3>${s.map(l=>`<p>${esc(isiTeks(l))}${l.antri?' (belum terkirim)':''}</p>`).join('')}<div class="ops">${s.filter(l=>!l.antri&&!l.usulan).map(l=>tek('perbaiki',l.id,s.length>1?'Perbaiki '+keg(l.kategori):'Perbaiki laporan itu')).join('')}${tek('extra','','Ada kegiatan lain')}</div></div></div>`;
  h+=`<div><span class="q">Kebun mana?</span><div class="ops">${['K1','K2','K3','K4'].map(x=>tek('kebun',x,x,f.kebun.includes(x))).join('')}</div><p class="small" style="margin-top:6px">K1 sampai K3 boleh lebih dari satu. K4 dilaporkan sendiri.</p></div>
  <div><span class="q">Kerja apa?</span><div class="ops">${Object.entries(KEGIATAN).map(([k,l])=>tek('kategori',k,l,f.kategori===k)).join('')}</div><label class="lbl small" for="glain">Kegiatan lainnya</label><select id="glain"><option value="">Pilih</option>${Object.entries({...KEGIATAN_LAIN,...(f.kategori&&!SEMUA[f.kategori]?{[f.kategori]:keg(f.kategori)}:{})}).map(([k,l])=>`<option value="${esc(k)}"${f.kategori===k?' selected':''}>${esc(l)}</option>`).join('')}</select></div>`;
  if(kembar)return h+`<div class="kot w"><h3>${esc(keg(f.kategori))} sudah dilaporkan</h3><p>${esc(judul(kembar))}: ${esc(isiTeks(kembar))}</p><div class="ops">${kembar.antri||kembar.usulan?'':tek('perbaiki',kembar.id,'Perbaiki laporan itu')}${tek('kategori','','Pilih kegiatan lain')}</div></div></div>`;
  const campur=s.some(l=>l.kebun.includes('K4')!==f.kebun.includes('K4'))&&f.kebun.length;
  h+=`<div><span class="q">Berapa lama?</span><div class="ops">${Object.entries(DUR).map(([i,n])=>tek('durasi',i,n,f.durasi===i,kunci&&kunci!==i)).join('')}</div>${kunci?'<p class="small" style="margin-top:6px">Mengikuti laporan pertama di hari yang sama.</p>':''}</div>
  ${campur?'<div class="kot w"><h3>K4 dan kebun lain di hari yang sama</h3><p>Laporan tetap bisa dikirim. Upahnya menunggu Pak Adib.</p></div>':''}${edit?'':kartuCuaca()}
  <div><label class="q" for="pohon">Berapa pohon? <span class="small">Boleh kosong</span></label><input id="pohon" data-f="pohon" inputmode="numeric" value="${esc(f.pohon)}"></div>
  <div><label class="q" for="catatan">Catatan <span class="small">Boleh kosong</span></label><textarea id="catatan" data-f="catatan" rows="3" maxlength="2000" placeholder="${f.kategori==='panen'?'Contoh: merah 12 kg, hijau 2 kg':''}">${esc(f.catatan)}</textarea></div>
  <div><label class="q" for="ft">Foto <span class="small">Paling banyak 3</span></label><input type="file" id="ft" accept="image/*" multiple${f.foto.length>=3?' disabled':''}>${f.foto.length?`<div class="foto">${f.foto.map(u=>`<img alt="Foto pekerjaan" src="${esc(u)}">`).join('')}</div><div class="ops" style="margin-top:8px">${tek('hapusFoto','','Hapus foto')}</div>`:''}</div></div>`;
  const kurang=[!f.pelapor&&'nama',!f.kebun.length&&'kebun',!f.kategori&&'kegiatan',!f.durasi&&'durasi',edit&&!alasan&&'apa yang salah'].filter(Boolean);
  return h+`<div class="kaki">${kurang.length?`<p class="small">Belum diisi: ${kurang.join(', ')}</p>`:''}<button class="pri" type="button" data-a="periksa"${kurang.length?' disabled':''}>Periksa dulu</button></div>`;
 }
 const beda=(a,b)=>[['Nama',nama(a.pelapor),nama(b.pelapor)],['Hari',tanggal(a.tanggal),tanggal(b.tanggal)],['Kebun',a.kebun.join(', '),b.kebun.join(', ')],['Kegiatan',keg(a.kategori),keg(b.kategori)],['Lama',DUR[durasi(a.durasi)]||'kosong',DUR[durasi(b.durasi)]||'kosong'],['Pohon',+a.pohon||'kosong',+b.pohon||'kosong'],['Catatan',a.catatan||'kosong',(b.catatan||'').trim()||'kosong'],...(b.foto?.length?[['Foto','','ditambah '+b.foto.length]]:[])].filter(x=>x[1]!==x[2]);
 const tabel=r=>`<div class="beda">${r.map(x=>`<span>${x[0]}</span><span>${x[1]===''?'':`<s>${esc(x[1])}</s> menjadi `}<b>${esc(x[2])}</b></span>`).join('')}</div>`;
 function vPeriksa(){
  const f=form,l=edit&&D.laporan.find(x=>x.id===edit),r=l?beda(l,f):[],n=selisih(f.tanggal),sama=l&&!r.length;
  return `<div class="isi">${kabar()}<div><p class="small">${l?'Perbaikan ini':'Laporan ini'} akan dikirim</p><p class="big">${esc(nama(f.pelapor))}<br>${tanggal(f.tanggal)}<br>${DUR[f.durasi]}, ${esc(f.kebun.join(' dan '))}<br>${esc(keg(f.kategori))}</p></div>${l?sama?'<div class="kot w"><h3>Belum ada yang diubah</h3></div>':`<div class="kot b"><h3>Yang berubah</h3>${tabel(r)}</div>`:''}${n>2?`<div class="kot w"><h3>Tanggal ini ${n} hari yang lalu</h3><p>Pastikan harinya benar.</p></div>`:''}</div>
  <div class="kaki"><button class="pri" type="button" data-a="kirim"${sama||sibuk?' disabled':''}>${sibuk||(l&&l.dibayar&&!l.muka?'Kirim ke Pak Adib':'Sudah benar, kirim')}</button><button type="button" data-a="ubah"${sibuk?' disabled':''}>Ubah dulu</button></div>`;
 }
 function vDaftar(){
  const q=milikku();
  const kartu=l=>`<article class="lap${l.batal?' off':''}"><b>${esc(judul(l))}</b><p>${esc(isiTeks(l))}</p>${l.catatan?`<p class="small">${esc(l.catatan)}</p>`:''}<p>${l.batal?'<span class="tag r">Dibatalkan</span>':l.usulan?'<span class="tag b">Menunggu Pak Adib</span>':l.dibayar?`<span class="tag">${l.muka?'Lunas, dibayar di muka '+tanggal(l.dibayar,1):'Upah sudah dibayar'}</span>`:'<span class="tag">Terkirim</span>'}${l.diperbaiki&&!l.batal?'<span class="tag b">Sudah diperbaiki</span>':''}</p>${fotoBuka?.id===l.id?`<div class="foto besar">${fotoBuka.foto.map(u=>`<img alt="Foto pekerjaan" src="${esc(u)}">`).join('')}</div>`:''}
  ${l.batal||l.usulan?'':tanya===l.id?`<div class="kot w" style="margin-top:10px"><h3>Batalkan laporan ini?</h3><p>Pakai bila orangnya tidak bekerja hari itu.</p><div class="ops">${tek('jadiBatal',l.id,sibuk||(l.dibayar&&!l.muka?'Usulkan ke Pak Adib':'Ya, batalkan'),null,!!sibuk)}${tek('tanya','','Tidak')}</div></div>`:`<div class="ops" style="margin-top:10px">${tek('perbaiki',l.id,'Perbaiki')}${tek('tanya',l.id,'Batalkan')}${l.foto?tek('foto',l.id,fotoBuka?.id===l.id?'Tutup foto':`Lihat foto (${l.foto})`):''}</div>`}</article>`;
  return `<div class="isi">${kabar()}${q.length?`<div class="kot w"><h3>${q.length} laporan belum terkirim</h3>${q.map(x=>`<p>${esc(judul(x.laporan))}: ${esc(isiTeks(x.laporan))}</p>${x.galat?`<p><b>${esc(x.galat)}</b></p><div class="ops">${tek('buang',x.id,'Hapus dari HP ini')}</div>`:''}`).join('')}<p class="small">Tersimpan di HP ini. Jangan hapus data browser.</p><div class="ops">${tek('ulang','',sibuk||'Kirim sekarang',null,!!sibuk)}</div></div>`:''}${D.laporan.map(kartu).join('')||'<p>Belum ada laporan.</p>'}</div>`;
 }
 function hitung(){
  const w=perKode(orangBayar),n=D.belum.filter(x=>x.kode===orangBayar&&x.boleh),v=n.filter(x=>cek[x.id]),jum=a=>a.reduce((t,x)=>t+x.jumlah,0),k4=jum(v.filter(x=>x.dana==='K4')),tot=jum(v);
  const sisa=d=>D.muka.filter(m=>m.kode===orangBayar&&m.dana===d).reduce((t,m)=>t+m.sisa,0),pw=Math.min(sisa('K1_K3'),tot-k4),pk=Math.min(sisa('K4'),k4),dm=hariMuka*(w?.setengah||0);
  return {w,n,v,k4,tot,potong:pw+pk,dm,serah:tot-pw-pk+dm,jum};
 }
 function vBayar(){
  const bisa=D.pekerja.filter(w=>w.dibayarkan);if(!bisa.some(w=>w.kode===orangBayar))orangBayar=(bisa.find(w=>D.belum.some(x=>x.kode===w.kode))||bisa[0])?.kode||'';
  if(!orangBayar)return `<div class="isi">${kabar()}<p>Belum ada upah yang bisa dicatat dari akun ini.</p></div>`;
  const {w,n,v,k4,tot,potong,dm,serah,jum}=hitung(),ada=v.length||hariMuka,dini=v.some(x=>x.tanggal>tb),muka=D.muka.filter(m=>m.kode===orangBayar);
  const rinci=[v.length&&[`${v.length} hari sudah dikerjakan`,rp(tot)],potong&&['Dipotong bayar di muka yang tersisa','-'+rp(potong)],hariMuka&&[`${hariMuka} hari ke depan (${DANA[danaMuka].toLowerCase().replace('k4','K4')})`,rp(dm)]].filter(Boolean).map(x=>`<p class="baris"><span>${x[0]}</span><b class="n">${x[1]}</b></p>`).join('');
  let h=`<div class="isi">${kabar()}`;
  if(yakin&&ada)return h+`<div><p class="small">Uang yang diserahkan ke ${esc(w.nama)}</p><p class="big" style="font-size:30px">${rp(serah)}</p><p>Diserahkan ${tanggal(tb)}</p></div><div class="kot">${rinci}</div>${v.length?`<p>Hari yang lunas: ${v.map(x=>tanggal(x.tanggal,1)).join(', ')}</p>`:''}${hariMuka?'<p>Hari ke depan lunas sendiri begitu laporannya masuk.</p>':''}</div><div class="kaki"><button class="pri" type="button" data-a="lunas"${sibuk?' disabled':''}>${sibuk||'Sudah saya serahkan'}</button><button type="button" data-a="yakin" data-v=""${sibuk?' disabled':''}>Kembali</button></div>`;
  if(bisa.length>1)h+=`<div class="ops">${bisa.map(x=>tek('orangBayar',x.kode,x.nama,x.kode===orangBayar)).join('')}</div>`;
  h+=`<div><p class="small">Upah ${esc(w.nama)} yang belum dibayar</p><p class="big" style="font-size:26px">${n.length?`${rp(jum(n))}, ${n.length} hari`:'Tidak ada'}</p></div>`;
  h+=D.tahan.filter(t=>t.kode===orangBayar).map(t=>`<div class="kot w"><h3>Upah ${tanggal(t.tanggal)} menunggu Pak Adib</h3><p>${esc(TAHAN[t.alasan]||'Laporannya perlu diperiksa.')}</p></div>`).join('');
  if(muka.length)h+=`<div class="kot b"><h3>Sisa bayar di muka</h3>${muka.map(m=>`<p class="baris"><span>${tanggal(m.tgl,1)}, ${DANA[m.dana]}</span><b class="n">${rp(m.sisa)}</b></p>`).join('')}<p class="small">Dipakai otomatis untuk laporan kerja berikutnya.</p></div>`;
  if(n.length)h+=`<div><button type="button" data-a="semua" style="width:100%">${v.length===n.length?'Kosongkan centang':'Centang semua'}</button><div class="cen">${n.map(x=>{const l=D.laporan.filter(q=>!q.batal&&q.tanggal===x.tanggal&&orang(q.pelapor)?.kode===x.kode);return `<label><input type="checkbox" id="ck-${esc(x.id)}" data-k="${esc(x.id)}"${cek[x.id]?' checked':''}><span><b>${tanggal(x.tanggal).replace(/ \d{4}$/,'')}</b><br><span class="small">${esc(l.map(q=>keg(q.kategori)).join(', ')||'Kerja kebun')}, ${(DUR[x.durasi]||'').toLowerCase()}</span></span><span class="n">${rp(x.jumlah)}</span></label>`;}).join('')}</div></div>`;
  h+=`<div><span class="q">Bayar juga untuk hari ke depan?</span><div class="ops" style="align-items:center;flex-wrap:nowrap"><button type="button" data-a="hariMuka" data-v="-1" aria-label="Kurangi hari" style="flex:0 0 56px"${hariMuka?'':' disabled'}>-</button><p style="flex:1;text-align:center"><b>${hariMuka?`${hariMuka} hari, ${rp(dm)}`:'Tidak'}</b></p><button type="button" data-a="hariMuka" data-v="1" aria-label="Tambah hari" style="flex:0 0 56px"${hariMuka<D.maks_muka?'':' disabled'}>+</button></div>${hariMuka?`<p class="small" style="margin:6px 0 8px">Dihitung setengah hari. Rencana kerjanya di mana?</p><div class="ops">${Object.entries(DANA).map(([k,l])=>tek('danaMuka',k,l,danaMuka===k)).join('')}</div>`:''}</div>
  <div><span class="q">Uangnya diserahkan kapan?</span><div class="ops">${tek('tb',hariWIB(),'Hari ini',tb===hariWIB())}${tek('tb',hariWIB(1),'Kemarin',tb===hariWIB(1))}</div><label class="lbl small" for="tby">Atau pilih tanggal</label><input type="date" id="tby" max="${hariWIB()}" value="${tb}"><p class="tgl">${tanggal(tb)}</p></div>${dini?'<div class="kot w"><h3>Ada hari kerja sesudah tanggal bayar</h3><p>Periksa lagi tanggal atau centangnya.</p></div>':''}`;
  h+=D.riwayat.map(x=>`<article class="lap"><b>${esc(x.nama)}: ${rp(x.serah)}</b><p class="small">${x.hari} hari${x.hari_muka?` dan ${x.hari_muka} hari ke depan`:''}. Diserahkan ${tanggal(x.tgl)}, dicatat ${esc(x.lewat)}.</p>${x.boleh_urung?tanya===x.id?`<div class="kot w" style="margin-top:10px"><h3>Urungkan catatan ini?</h3><p>Harinya kembali menjadi belum dibayar.</p><div class="ops">${tek('urung',x.id,sibuk||'Ya, urungkan',null,!!sibuk)}${tek('tanya','','Tidak')}</div></div>`:`<div class="ops" style="margin-top:10px">${tek('tanya',x.id,'Salah catat, urungkan')}</div>`:''}</article>`).join('');
  const sendiri=D.belum.filter(x=>!x.boleh);if(sendiri.length)h+=[...new Set(sendiri.map(x=>x.kode))].map(k=>`<p class="small">Upah ${esc(perKode(k)?.nama)}: ${rp(jum(sendiri.filter(x=>x.kode===k)))}, ${sendiri.filter(x=>x.kode===k).length} hari. Dicatat oleh Pak Adib.</p>`).join('');
  return h+`</div><div class="kaki">${ada?`<div class="small">${rinci}${k4&&k4<tot?`<p>Yang dikerjakan: kebun wakaf ${rp(tot-k4)}, K4 ${rp(k4)}</p>`:''}</div>`:'<p class="small">Centang hari yang dibayar</p>'}<button class="pri" type="button" data-a="yakin" data-v="1"${ada?'':' disabled'}>Catat bayar ${rp(serah)}</button></div>`;
 }
 function vUsulan(){return `<div class="isi">${kabar()}${D.usulan.map(u=>`<article class="lap"><b>${u.batal?'Usul pembatalan':'Usul perbaikan'}</b><p>${esc(judul(u.sebelum))}: ${esc(isiTeks(u.sebelum))}</p><p class="small">${esc(u.alasan)}. Upahnya sudah dibayar.</p>${u.batal?'':tabel(beda(u.sebelum,u.sesudah))}<p class="small" style="margin-top:8px">Bila disetujui, uang yang sudah diserahkan tetap tercatat dan memotong pembayaran berikutnya.</p><div class="ops" style="margin-top:10px">${tek('setuju',u.id,sibuk||'Setujui',null,!!sibuk)}${tek('tolak',u.id,'Tolak',null,!!sibuk)}</div></article>`).join('')||'<p>Tidak ada usulan yang menunggu.</p>'}</div>`;}
 function gambar(atas){
  $('hari').textContent=tanggal(hariWIB());$('akun').hidden=!user;$('akun').textContent=user?user.email||'Akun':'';$('akun').setAttribute('aria-label','Akun Google '+(user?.email||'')+', tekan untuk ganti');
  $('tabs').hidden=!D;if(D)$('tabs').innerHTML=[['isi','Isi laporan'],['daf','Laporan terakhir'+(milikku().length?` (${milikku().length})`:'')],['byr','Bayar'],...(D.pemilik?[['usl','Usulan'+(D.usulan.length?` (${D.usulan.length})`:'')]]:[])].map(([k,l])=>`<button type="button" role="tab" data-t="${k}" aria-selected="${tab===k}">${l}</button>`).join('');
  $('layar').innerHTML=!user?`<div class="isi">${kabar()}<p>Masuk sekali dengan akun Google yang diizinkan Pak Adib. Berikutnya langsung terbuka.</p>${S0.tombol?'<div id="gsi" style="min-height:44px"></div>':''}</div><div class="kaki">${S0.tombol?'<p class="small">Tombolnya tidak jalan?</p><button type="button" data-a="masuk">Coba cara lain</button>':'<button class="pri" type="button" data-a="masuk">Masuk dengan Google</button>'}</div>`
   :!D?`<div class="isi">${kabar()}${galat?'':'<p role="status">Mengambil data…</p>'}</div>${galat?`<div class="kaki"><button class="pri" type="button" data-a="muatUlang">Coba lagi</button><button type="button" data-a="gantiAkun">Ganti akun Google</button></div>`:''}`
   :tab==='daf'?vDaftar():tab==='byr'?vBayar():tab==='usl'?vUsulan():layar==='periksa'?vPeriksa():vForm();
  if(!user&&S0.tombol)S0.tombol($('gsi'),e=>{galat=e.message;gambar();});
  if(atas)scrollTo({top:0});
 }
 async function muat(){const g=++generasi;try{const d=await S0.panggil('muat');if(g===generasi&&user)D=d;}catch(e){if(g===generasi){if(!D)galat=e.message;else if(e.kode!=='sinyal')galat=e.message;}}if(g===generasi)gambar();}
 async function cuacaUntuk(t){if(cuaca?.tgl===t)return;cuacaStatus='ambil';try{const c=await ambilCuaca(t);if(form.tanggal===t){cuaca=c;cuacaStatus='';}}catch{if(form.tanggal===t)cuacaStatus='gagal';}if(tab==='isi'&&layar==='form'&&form.tanggal===t&&!form.beda&&!document.activeElement?.dataset?.f)gambar();}
 const angka=x=>{const n=Number(String(x).replace(',','.'));return String(x).trim()!==''&&Number.isFinite(n)&&n>=0?n:null;};
 function bungkus(f){
  const c=cuaca?.tgl===f.tanggal?cuaca:null,w=f.beda?{cuaca_pagi:f.cuaca_pagi||null,cuaca_siang:f.cuaca_siang||null,hujan_24h:angka(f.hujan_24h),hujan_7d:angka(f.hujan_7d),cuaca_sumber:'pekerja'}:c?{cuaca_pagi:c.cuaca_pagi,cuaca_siang:c.cuaca_siang,hujan_24h:c.hujan_24h,hujan_7d:c.hujan_7d,cuaca_sumber:'open-meteo'}:{};
  return {pelapor:f.pelapor,tanggal:f.tanggal,kebun:[...f.kebun].sort(),kategori:f.kategori,durasi:f.durasi,pohon:+f.pohon||0,catatan:f.catatan.trim(),...(f.foto.length?{foto:f.foto}:{}),...(edit?{}:{...w,jarak_km:posisi&&f.tanggal===hariWIB()?jarak(posisi,KEBUN):null})};
 }
 // Laporan disimpan di HP dulu, baru dikirim. Nomornya tetap, jadi kirim ulang tidak menggandakan.
 async function kirimAntrian(){
  let ok=0,gagal=null;
  for(const x of milikku()){try{await S0.panggil('kirim',{id:x.id,laporan:x.laporan});tulisAntrian(antrian().filter(y=>y.id!==x.id));ok++;}
   catch(e){if(e.kode==='sinyal'||e.kode==='server'||e.kode==='siap'){gagal=e;break;}tulisAntrian(antrian().map(y=>y.id===x.id?{...y,galat:e.message}:y));gagal=e;}}
  return {ok,gagal};
 }
 async function jalankan(teks,kerja){if(sibuk)return;sibuk=teks;galat='';pesan='';gambar();try{await kerja();}catch(e){galat=e.message;if(['berubah','lunas','upah','usulan','batal'].includes(e.kode))await muat();}finally{sibuk='';gambar(true);}}
 const mulaiEdit=id=>{const l=D.laporan.find(x=>x.id===id);if(!l)return;edit=id;extra='';alasan='';tanya='';tab='isi';layar='form';form={...kosong(),pelapor:l.pelapor,tanggal:l.tanggal,kebun:[...l.kebun],kategori:l.kategori,durasi:durasi(l.durasi)||'',pohon:l.pohon?String(l.pohon):'',catatan:l.catatan};};
 const bersih=()=>{edit=null;extra='';alasan='';layar='form';form=kosong();cuacaUntuk(form.tanggal);};
 const A={
  masuk:()=>{S0.masuk(false).catch(e=>{galat=e.message;gambar();});},gantiAkun:()=>{S0.masuk(true).catch(e=>{galat=e.message;gambar();});},muatUlang:()=>{galat='';muat();return 1;},
  pelapor:v=>{form.pelapor=v;},tanggal:v=>{form.tanggal=v;cuacaUntuk(v);},durasi:v=>{form.durasi=v;},kategori:v=>{form.kategori=v;},alasan:v=>{alasan=v;},beda:()=>{form.beda=!form.beda;},hapusFoto:()=>{form.foto=[];},
  kebun:v=>{const k=form.kebun;form.kebun=k.includes(v)?k.filter(x=>x!==v):v==='K4'?['K4']:[...k.filter(x=>x!=='K4'),v].sort();},
  extra:()=>{extra=form.pelapor+form.tanggal;},tanya:v=>{tanya=v;},perbaiki:v=>{mulaiEdit(v);return 1;},batalEdit:()=>{bersih();return 1;},periksa:()=>{layar='periksa';return 1;},ubah:()=>{layar='form';return 1;},
  kirim:()=>{jalankan('Mengirim…',async()=>{
   if(edit){const l=D.laporan.find(x=>x.id===edit),r=await S0.panggil('perbaiki',{id:edit,revisi:l.revisi,laporan:bungkus(form),alasan});bersih();tab='daf';await muat();pesan=r.usulan?'Usulan terkirim. Menunggu Pak Adib.':'Laporan sudah diperbaiki.';return;}
   const id='lap_'+uuid(),laporan=bungkus(form),tersimpan=tulisAntrian([...antrian(),{uid:user.uid,id,laporan,dibuat:new Date().toISOString()}]);let r;
   try{r=await S0.panggil('kirim',{id,laporan});}
   catch(e){if(tersimpan&&['sinyal','server','siap'].includes(e.kode)){bersih();tab='daf';galat='Belum terkirim. Laporan tersimpan di HP ini dan dikirim lagi saat ada sinyal.';return;}tulisAntrian(antrian().filter(x=>x.id!==id));if(e.kode==='ganda'){layar='form';await muat();}throw e;}
   tulisAntrian(antrian().filter(x=>x.id!==id));bersih();tab='daf';await muat();pesan='Laporan sudah sampai di server.'+(r.upah?.muka?' Upahnya sudah dibayar di muka.':'');});},
  ulang:()=>{jalankan('Mengirim…',async()=>{const r=await kirimAntrian();await muat();if(r.gagal)throw r.gagal;pesan=`${r.ok} laporan sudah sampai di server.`;});},
  buang:v=>{const x=antrian().find(y=>y.id===v);if(x?.galat)tulisAntrian(antrian().filter(y=>y.id!==v));},
  jadiBatal:v=>{jalankan('Mengirim…',async()=>{const l=D.laporan.find(x=>x.id===v),r=await S0.panggil('batalkan',{id:v,revisi:l.revisi,alasan:'Orangnya tidak bekerja hari itu'});tanya='';await muat();pesan=r.usulan?'Usulan terkirim. Menunggu Pak Adib.':'Laporan dibatalkan.';});},
  foto:v=>{if(fotoBuka?.id===v){fotoBuka=null;return;}jalankan('Membuka…',async()=>{fotoBuka={id:v,foto:(await S0.panggil('foto',{id:v})).foto};});},
  orangBayar:v=>{orangBayar=v;cek={};hariMuka=0;},danaMuka:v=>{danaMuka=v;},hariMuka:v=>{hariMuka=Math.max(0,Math.min(D.maks_muka,hariMuka+Number(v)));},tb:v=>{tb=v;},yakin:v=>{yakin=!!v;return 1;},
  semua:()=>{const {n,v}=hitung();cek={};if(v.length!==n.length)n.forEach(x=>{cek[x.id]=1;});},
  lunas:()=>{jalankan('Mencatat…',async()=>{const {v,serah}=hitung(),r=await S0.panggil('bayar',{id:byId,upah:v.map(x=>x.id),tgl:tb,...(hariMuka?{muka:{hari:hariMuka,dana:danaMuka,pelapor:orangBayar}}:{})});byId='by_'+uuid();cek={};yakin=false;hariMuka=0;tb=hariWIB();await muat();pesan=`Pembayaran ${rp(r.serah)} sudah tercatat.`+(r.serah===serah?'':' Jumlahnya berbeda dari layar tadi, periksa lagi.');});},
  urung:v=>{jalankan('Mengurungkan…',async()=>{await S0.panggil('urungkan',{id:v});tanya='';await muat();pesan='Kembali menjadi belum dibayar.';});},
  setuju:v=>{jalankan('Menyimpan…',async()=>{await S0.panggil('putuskan',{usulan:v,setuju:true});await muat();pesan='Usulan disetujui.';});},tolak:v=>{jalankan('Menyimpan…',async()=>{await S0.panggil('putuskan',{usulan:v,setuju:false});await muat();pesan='Usulan ditolak.';});}
 };
 document.addEventListener('click',e=>{const b=e.target.closest?.('button');if(!b||b.disabled)return;
  if(b.id==='akun'){A.gantiAkun();return;}
  if(b.dataset.t){tab=b.dataset.t;galat=pesan=tanya='';yakin=false;gambar(true);return;}
  const a=A[b.dataset.a];if(!a)return;if(!sibuk&&!['kirim','ulang','lunas','jadiBatal','urung','setuju','tolak','masuk','gantiAkun'].includes(b.dataset.a))galat=pesan='';
  const r=a(b.dataset.v);if(!sibuk)gambar(!!r);});
 document.addEventListener('input',e=>{const k=e.target.dataset?.f;if(!k||e.target.tagName==='SELECT')return;if(k==='pohon')e.target.value=e.target.value.replace(/\D/g,'').slice(0,4);if(k.startsWith('hujan'))e.target.value=e.target.value.replace(/[^\d.,]/g,'');form[k]=e.target.value;});
 document.addEventListener('change',e=>{const t=e.target,i=t.id;
  if(t.dataset?.k){if(t.checked)cek[t.dataset.k]=1;else delete cek[t.dataset.k];gambar();$(i)?.focus({preventScroll:true});return;}
  if(t.tagName==='SELECT'&&t.dataset?.f){form[t.dataset.f]=t.value;return;}
  if(i==='tgl'&&t.value){if(t.value<=hariWIB()){form.tanggal=t.value;cuacaUntuk(t.value);}gambar();}
  if(i==='tby'&&t.value){if(t.value<=hariWIB())tb=t.value;gambar();}
  if(i==='glain'){form.kategori=t.value;gambar();}
  if(i==='ft'){const f=form;(async()=>{for(const x of [...t.files].slice(0,3-f.foto.length))try{f.foto.push(await kecilkan(x));}catch{galat='Foto itu tidak bisa dibaca.';}gambar();})();}});
 addEventListener('online',async()=>{if(!user||sibuk)return;if(milikku().some(x=>!x.galat))await kirimAntrian();muat();});
 addEventListener('beforeunload',e=>{if(sibuk)e.preventDefault();});
 S0.pantau(async u=>{const ganti=u?.uid!==user?.uid;user=u;if(ganti){D=null;galat=pesan='';cek={};generasi++;}gambar();if(!u)return;
  cuacaUntuk(form.tanggal);navigator.geolocation?.getCurrentPosition(p=>{posisi={lat:p.coords.latitude,lng:p.coords.longitude};},()=>{},{timeout:15000,maximumAge:600000});
  if(milikku().some(x=>!x.galat))await kirimAntrian();muat();});
 gambar();
}
