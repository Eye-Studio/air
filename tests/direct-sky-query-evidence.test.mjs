import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySkyEvidence} from '../tools/pack-direct-sky-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const archive=readFileSync(new URL('../docs/evidence/direct-sky-queries-20261110/qualification.zip',import.meta.url));
assert.equal(archive.length,12320129);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(archive),'5168b7111b04e5272954b15a1a3ca599f70cab441465549a35659e896a48369e');
const files=unzipSync(archive),index=JSON.parse(Buffer.from(files['index.json']));
assert.equal(index.version,1);
const read=async path=>{
  const entry=index.entries[path];assert.ok(entry,path);
  const bytes=Buffer.from(files['blobs/'+entry.sha256]);assert.equal(bytes.length,entry.bytes);assert.equal(sha(bytes),entry.sha256);return bytes;
};
test('retained sky roots preserve15cases, reject6unfinished schedules and match16full-frame outputs',async()=>{
  const result=await verifySkyEvidence(read);
  assert.equal(result.skyCases,15);assert.equal(result.negativeControls,6);
  assert.equal(result.fullFrameSamples,16);assert.equal(result.maxObservedF16Ulp,0);
  assert.equal(result.promotionAccepted,false);
});
test('current factory emits the actually qualified WGSL; later JS drift guards do not repin old evidence',async()=>{
  const h=await loadRayTransport('direct'),params=JSON.parse(await read('positive/params.json'));
  const base=h.manifest.buildDirectTransportWGSL(h.ray,params);
  const graph=h.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(base);
  for(const [file,source]of Object.entries(graph.files))assert.equal(source,(await read('positive/assembled-'+file)).toString());
});
test('a forged completion bit cannot masquerade as a valid retained negative control',async()=>{
  const name='controls/negative-missing-resolve-scratch.bin',bytes=await read(name);
  for(let i=0;i<561;i++){bytes.writeUInt32LE(2,i*464+24);bytes.writeUInt32LE(0,i*464+32);}
  const report=JSON.parse(await read('controls/report.json'));
  report.pins['negative-missing-resolve-scratch.bin']={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySkyEvidence(path=>path===name?bytes:path==='controls/report.json'
    ?Buffer.from(JSON.stringify(report)):read(path)),error=>error.actual===0&&error.expected===561);
});
