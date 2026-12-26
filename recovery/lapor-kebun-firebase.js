// Sambungan halaman lapor ke Google dan satu fungsi server. Tidak membaca atau menulis Firestore langsung.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js';
import {getAuth,setPersistence,browserLocalPersistence,GoogleAuthProvider,signInWithPopup,signInWithRedirect,signInWithCredential,getRedirectResult,signOut,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-functions.js';
import {firebaseConfig} from '../firebase-config.js';
const app=initializeApp(firebaseConfig,'lapor-kebun'),auth=getAuth(app),fn=httpsCallable(getFunctions(app,'asia-southeast2'),'laporKebun',{timeout:45000});
setPersistence(auth,browserLocalPersistence).catch(()=>{});
// 26 Des 2026: di iPhone, jendela login perantara Firebase gagal ("missing initial state") bila Google
// mengembalikan login ke jendela lain. Alamat resmi halaman ini karena itu satu asal dengan authDomain, dan
// tombolnya langsung dari Google: hasil login diterima halaman ini sendiri, tanpa perantara.
// Nomor klien bukan rahasia (terlihat di setiap tautan login Google) dan hanya berlaku untuk alamat ini.
const KLIEN='137839409790-4v7p72spqokkmdd6a5jsnmt00emn5rf0.apps.googleusercontent.com';
export const ALAMAT_RESMI=location.host===firebaseConfig.authDomain;
let gsi=null;
const muatGoogle=()=>gsi||(gsi=new Promise((ok,gagal)=>{const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.onload=ok;s.onerror=()=>{gsi=null;gagal(Error('Tombol Google belum terbuka. Periksa sinyal, lalu muat ulang.'));};document.head.append(s);}));
if(ALAMAT_RESMI)getRedirectResult(auth).catch(()=>{});
const PESAN={'auth/popup-blocked':'Jendela Google diblokir. Izinkan pop-up untuk halaman ini, lalu tekan Masuk lagi.','auth/popup-closed-by-user':'Jendela Google ditutup sebelum selesai. Tekan Masuk lagi.','auth/cancelled-popup-request':'Selesaikan satu jendela Google dulu.','auth/network-request-failed':'Tidak ada sinyal. Coba lagi nanti.'};
export const sambungan={
 pantau:cb=>onAuthStateChanged(auth,u=>cb(u&&!u.isAnonymous?{uid:u.uid,email:u.email||''}:null)),
 // Tombol asli Google. Dipanggil ulang setiap layar masuk digambar.
 ...(ALAMAT_RESMI?{tombol:async(tempat,gagal)=>{
  try{await muatGoogle();}catch(e){gagal(e);return;}
  google.accounts.id.initialize({client_id:KLIEN,ux_mode:'popup',auto_select:false,callback:r=>{signInWithCredential(auth,GoogleAuthProvider.credential(r.credential)).catch(()=>gagal(Error('Google sudah menjawab, tetapi masuknya belum selesai. Coba sekali lagi.')));}});
  if(tempat.isConnected)google.accounts.id.renderButton(tempat,{type:'standard',theme:'outline',size:'large',shape:'rectangular',text:'signin_with',locale:'id',width:Math.min(360,Math.max(220,tempat.clientWidth))});
 }}:{}),
 // Tanpa await sebelum popup, supaya sentuhan jari masih dianggap izin membuka jendela.
 masuk:ganti=>{if(ALAMAT_RESMI)return ganti?signOut(auth):signInWithRedirect(auth,new GoogleAuthProvider());const p=new GoogleAuthProvider();if(ganti)p.setCustomParameters({prompt:'select_account'});return signInWithPopup(auth,p).catch(e=>{throw Error(PESAN[e?.code]||'Masuk Google belum berhasil. Coba lagi.');});},
 keluar:()=>signOut(auth),
 panggil:async(aksi,isi={})=>{try{return (await fn({aksi,...isi})).data;}catch(e){const kode=e?.details?.kode,x=Error(kode?e.message:'Belum tersambung ke server. Periksa sinyal, lalu coba lagi.');x.kode=kode||'sinyal';x.rinci=e?.details?.rinci||null;throw x;}}
};
