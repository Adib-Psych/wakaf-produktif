// Sambungan halaman lapor ke Google dan satu fungsi server. Tidak membaca atau menulis Firestore langsung.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js';
import {getAuth,setPersistence,browserLocalPersistence,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/10.13.0/firebase-functions.js';
import {firebaseConfig} from '../firebase-config.js';
const app=initializeApp(firebaseConfig,'lapor-kebun'),auth=getAuth(app),fn=httpsCallable(getFunctions(app,'asia-southeast2'),'laporKebun',{timeout:45000});
setPersistence(auth,browserLocalPersistence).catch(()=>{});
const PESAN={'auth/popup-blocked':'Jendela Google diblokir. Izinkan pop-up untuk halaman ini, lalu tekan Masuk lagi.','auth/popup-closed-by-user':'Jendela Google ditutup sebelum selesai. Tekan Masuk lagi.','auth/cancelled-popup-request':'Selesaikan satu jendela Google dulu.','auth/network-request-failed':'Tidak ada sinyal. Coba lagi nanti.'};
export const sambungan={
 pantau:cb=>onAuthStateChanged(auth,u=>cb(u&&!u.isAnonymous?{uid:u.uid,email:u.email||''}:null)),
 // Tanpa await sebelum popup, supaya sentuhan jari masih dianggap izin membuka jendela.
 masuk:ganti=>{const p=new GoogleAuthProvider();if(ganti)p.setCustomParameters({prompt:'select_account'});return signInWithPopup(auth,p).catch(e=>{throw Error(PESAN[e?.code]||'Masuk Google belum berhasil. Coba lagi.');});},
 keluar:()=>signOut(auth),
 panggil:async(aksi,isi={})=>{try{return (await fn({aksi,...isi})).data;}catch(e){const kode=e?.details?.kode,x=Error(kode?e.message:'Belum tersambung ke server. Periksa sinyal, lalu coba lagi.');x.kode=kode||'sinyal';x.rinci=e?.details?.rinci||null;throw x;}}
};
