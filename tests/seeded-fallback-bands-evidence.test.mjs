import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const hash=b=>createHash('sha256').update(b).digest('hex'),zip=readFileSync(new URL('../docs/evidence/seeded-fallback-bands-20261115.zip',import.meta.url));
assert.equal(hash(zip),'0833fed59edb4f8be90cf8acf667333f920ba6144ad11584fa0b129c1481e6ca');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const parentBytes=readFileSync(new URL('../docs/evidence/raster-seed-terrain-20261115.zip',import.meta.url)),parent=unzipSync(parentBytes);
test('all row bands together retain exact prior primary output and terminal GPU validation',()=>{
  const manifest=json('manifest.json');assert.equal(hash(parentBytes),manifest.inheritedArchiveSHA256);
  for(const[n,v]of Object.entries(manifest.references))assert.equal(hash(Buffer.from(parent[n])),v);
  const old=unzipSync(readFileSync(new URL('../docs/evidence/raster-seed-frustum-20261115.zip',import.meta.url)));
  assert.ok(read('probe/covered.bin').equals(Buffer.from(old['probe/covered.bin'])));
  assert.equal(read('seeded-fallback-bands.mjs').toString(),readFileSync(new URL('../tools/helpers/seeded-fallback-bands.mjs',import.meta.url),'utf8'));
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);assert.deepEqual(json('probe/report.json').errors,[]);
});
test('timestamp bands retain ordered raw samples, without pretending split costs are additive',()=>{
  const rows=json('probe/pass-timings.json').records.filter(r=>/^(reference|seeded)-\d+$/.test(r.name));assert.equal(rows.length,48);
  for(const r of rows){
    for(const p of r.passes)assert.equal(p.ms,Number(BigInt(p.end)-BigInt(p.begin))/1e6);
    if(r.name.startsWith('seeded-'))assert.deepEqual(r.passes.map(p=>p.label),['seed-covered','seed-fallback-0','seed-fallback-1','seed-fallback-2']);
  }
  const med=label=>rows.flatMap(r=>r.passes.filter(p=>p.label===label).map(p=>p.ms)).sort((a,b)=>a-b)[12];
  assert.equal(med('canonical-primary'),4.390912);assert.equal(med('seed-fallback-0'),3.60448);assert.equal(med('seed-fallback-1'),3.342336);assert.equal(med('seed-fallback-2'),0);
});
test('upper band is not pure sky: retained raw canonical data has distant positive hits',()=>{
  const a=Buffer.from(parent['probe/canonical.bin']),b=read('probe/covered.bin');const counts=[];
  for(const[min,max]of[[0,64],[64,128],[128,320]]){
    let changed=0,negative=0,positive=0;
    for(let y=min;y<max;y++)for(let x=0;x<512;x++){
      const at=y*8192+x*16;if(!a.subarray(at,at+16).equals(b.subarray(at,at+16)))changed++;
      else if(a.readFloatLE(at+12)>0)positive++;else negative++;
    }counts.push({changed,negative,positive});
  }
  assert.deepEqual(counts,[{changed:0,negative:31684,positive:1084},{changed:15169,negative:1,positive:17598},{changed:98304,negative:0,positive:0}]);
});
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('all three executed band modules compile in native Naga',{skip:!existsSync(validator)},()=>{
  for(let i=0;i<3;i++){const r=spawnSync(validator,[],{input:read('probe/seed-fallback-'+i+'.wgsl'),windowsHide:true,timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,String(r.stderr));}
});
