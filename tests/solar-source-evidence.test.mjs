import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySolarSourceToggle} from '../tools/pack-solar-source-toggle-evidence.mjs';
import {restoreSolarPacketSource} from './helpers/solar-packet-source-revision.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/solar-source-toggle-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'8eae27f0c122e444f1beb927380c34b6932ad768d2bf17e88fa3fce76ba45b0c');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

test('actual source-disable GPU archive preserves extinction and enabled sky with independent packet checks',async()=>{
  const result=await verifySolarSourceToggle(read);assert.equal(result.length,3);
});

test('a rehashed bright disabled atmosphere cannot pass GPU acceptance',async()=>{
  const name='ground-off-scalar.bin',bytes=Buffer.from(await read('probe/'+name));bytes.writeFloatLE(1,0);
  const report=JSON.parse(await read('probe/report.json'));report.pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySolarSourceToggle(key=>key==='probe/'+name?bytes:
    key==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(key)),{name:'AssertionError'});
});

test('reviewed packet-source inverses retain historical pins and reject unrelated edits',async()=>{
  for(const path of ['rhi/webgpu-uniforms.js','native/src/gfx/uniforms.rs','engine/render/sky-indirect-frame.mjs']) {
    const source=await readFile(new URL('../'+path,import.meta.url),'utf8'),old=restoreSolarPacketSource(path,source);
    assert.notEqual(old,source.replaceAll('\r\n','\n'));assert.equal(restoreSolarPacketSource(path,old),old);
    assert.throws(()=>restoreSolarPacketSource(path,source+'\n// unrelated\n'),/Unreviewed/);
  }
});
