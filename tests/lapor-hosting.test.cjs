'use strict';
// 26 Des 2026: login iPhone gagal ("missing initial state") saat halaman dan perantara login beda asal.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),b=f=>fs.readFileSync(path.join(root,f),'utf8');
test('alamat resmi halaman lapor satu asal dengan authDomain, di semua tautan',()=>{
 const d=b('firebase-config.js').match(/authDomain: "([^"]+)"/)[1],url='https://'+d+'/';
 assert.ok(b('lapor-kebun.html').includes(`location.replace('${url}')`));assert.ok(b('monitor-v2.html').includes(`const entryUrl = '${url}'`));assert.ok(b('wage-backend/index.cjs').includes(`'https://${d}'`));
 assert.match(b('recovery/lapor-kebun-firebase.js'),/ALAMAT_RESMI=location\.host===firebaseConfig\.authDomain/);
});
test('hanya halaman lapor yang dirakit ke Hosting',()=>{
 execFileSync(process.execPath,[root+'/operations/hosting/rakit.cjs']);const out=path.join(root,'hosting-keluaran'),isi=fs.readdirSync(out,{recursive:true}).filter(f=>fs.statSync(path.join(out,f)).isFile()).sort();
 assert.deepEqual(isi,['firebase-config.js','images/logo-wakaf-produktif-transparan.png','index.html','recovery/lapor-kebun-firebase.js','recovery/lapor-kebun.js','worker-manifest.json']);
 assert.equal(JSON.parse(fs.readFileSync(out+'/worker-manifest.json')).start_url,'./');assert.equal(JSON.parse(b('firebase.json')).hosting.public,'hosting-keluaran');
});
