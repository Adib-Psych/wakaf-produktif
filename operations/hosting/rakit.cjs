'use strict';
// Merakit halaman lapor untuk Firebase Hosting (alamat = authDomain). Hanya berkas di daftar ini yang ikut.
const fs=require('node:fs'),path=require('node:path'),akar=path.resolve(__dirname,'../..'),keluar=path.join(akar,'hosting-keluaran');
const BERKAS={'lapor-kebun.html':'index.html','firebase-config.js':'firebase-config.js','recovery/lapor-kebun.js':'recovery/lapor-kebun.js','recovery/lapor-kebun-firebase.js':'recovery/lapor-kebun-firebase.js','images/logo-wakaf-produktif-transparan.png':'images/logo-wakaf-produktif-transparan.png'};
fs.rmSync(keluar,{recursive:true,force:true});
for(const [dari,ke] of Object.entries(BERKAS)){const t=path.join(keluar,ke);fs.mkdirSync(path.dirname(t),{recursive:true});fs.copyFileSync(path.join(akar,dari),t);}
const m=JSON.parse(fs.readFileSync(path.join(akar,'worker-manifest.json')));
fs.writeFileSync(path.join(keluar,'worker-manifest.json'),JSON.stringify({...m,id:'./',start_url:'./',scope:'./'},null,1));
