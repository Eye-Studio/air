import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const bytes=readFileSync(new URL('../docs/evidence/seeded-pass-attribution-20261115.zip',import.meta.url));
assert.equal(hash(bytes),'fe2ec9198e4dae508418cbf81268c04b11682ff4d8b9227f142fac37bb6eed5a');
const files=unzipSync(bytes),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const parentBytes=readFileSync(new URL('../docs/evidence/raster-seed-terrain-20261115.zip',import.meta.url)),parent=unzipSync(parentBytes);
test('actual timestamp probe retains exact inputs, output and diagnostic observer source',()=>{
  const manifest=json('manifest.json');assert.equal(hash(parentBytes),manifest.inheritedArchiveSHA256);
  for(const[n,v]of Object.entries(manifest.references))assert.equal(hash(Buffer.from(parent[n])),v);
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);assert.deepEqual(json('probe/report.json').errors,[]);
  assert.equal(read('seeded-pass-attribution.mjs').toString(),readFileSync(new URL('../tools/helpers/seeded-pass-attribution.mjs',import.meta.url),'utf8'));
  const old=unzipSync(readFileSync(new URL('../docs/evidence/raster-seed-frustum-20261115.zip',import.meta.url)));
  for(const n of ['covered.bin','uniforms.bin','positions.bin','normals.bin','indices.bin','uvs.bin'])assert.ok(read('probe/'+n).equals(Buffer.from(old['probe/'+n])));
  const u=new Float32Array(Uint8Array.from(read('probe/uniforms.bin')).buffer);
  for(const at of [27,31,88,90,98])assert.equal(u[at],0,'Terrain-only control must not imply authored-object attribution');
});
test('raw timestamps independently reproduce per-stage durations and preserve all 24 alternating pairs',()=>{
  const records=json('probe/pass-timings.json').records;assert.equal(records.length,67);
  const measured=records.filter(r=>/^(reference|seeded)-\d+$/.test(r.name));assert.equal(measured.length,48);
  for(let i=0;i<24;i++)assert.deepEqual(measured.slice(i*2,i*2+2).map(r=>r.name),['reference-'+i,'seeded-'+i]);
  for(const r of records)for(const p of r.passes)assert.equal(p.ms,Number(BigInt(p.end)-BigInt(p.begin))/1e6);
  const med=label=>measured.flatMap(r=>r.passes.filter(p=>p.label===label).map(p=>p.ms)).sort((a,b)=>a-b)[12];
  assert.equal(med('canonical-primary'),4.980736);assert.equal(med('seed-covered'),.065536);assert.equal(med('seed-fallback'),4.521984);
  for(const r of measured.filter(r=>r.name.startsWith('seeded-')))assert.deepEqual(r.passes.map(p=>p.label),['seed-covered','seed-fallback']);
});
