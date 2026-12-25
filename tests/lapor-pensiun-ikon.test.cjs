// 25 Des 2026: ikon PWA lama (lapor.html tanpa ?w=) harus mengarahkan ke formulir resmi.
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const s=fs.readFileSync('lapor.html','utf8');
function jalankan(cari,pensiun=true){
 const awal=s.indexOf('async function init() {'),akhir=s.indexOf('  // 3. Brand + greeting',awal);assert.ok(awal>0&&akhir>awal);
 const kelas={},el=id=>({classList:{add:c=>(kelas[id]??=[]).push(c),remove:()=>{}}});
 const ctx={URLSearchParams,window:{location:{search:cari}},WORKER_MAP:{CHRISTO:{name:'Christo'}},STATE:{},LAPOR_LAMA_PENSIUN:pensiun,document:{body:el('body'),getElementById:el}};
 vm.runInNewContext(s.slice(awal,akhir)+'}\ninit();',ctx);return kelas;
}
test('ikon tanpa token dan link bertoken sama-sama menampilkan halaman pengganti',()=>{
 for(const c of ['','?w=CHRISTO','?w=TIDAKADA']){const k=jalankan(c);assert.deepEqual(k.retiredPage,['on'],c);assert.equal(k.errorPage,undefined);assert.deepEqual(k.body,['lapor-pensiun']);}
});
test('halaman pengganti dan ikon baru menuju formulir resmi',()=>{
 assert.match(s.slice(s.indexOf('id="retiredPage"'),s.indexOf('MAIN APP')),/href="monitor-v2\.html#isi-laporan"/);
 assert.equal(JSON.parse(fs.readFileSync('worker-manifest.json','utf8')).start_url,'./monitor-v2.html#isi-laporan');
});
