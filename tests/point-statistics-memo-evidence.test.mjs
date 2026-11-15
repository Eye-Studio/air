import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { verifyPointMemoEvidence } from '../tools/pack-point-statistics-memo.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createPointStatisticsMemoProbe } from '../tools/helpers/point-statistics-memo-probe.mjs';

const bytes=await readFile(new URL('../docs/evidence/point-statistics-memo-gpu-20261114.zip',import.meta.url));
const files=unzipSync(bytes);
const read=async name=>{assert.ok(files[name],name);return files[name];};
test('actual GPU receipt independently reproduces exact output/reset and nonvacuous negative control',async()=>{
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'24d0d22ade3b792ba2728c597f0203e804063f9110be569e689aa5f68b2ca46f');
  const checked=await verifyPointMemoEvidence(read);
  assert.deepEqual([checked.count,checked.hits,checked.misses,checked.changed],[1458,1099,53,2304]);
});
test('executed probe shaders equal current shared source construction',async()=>{
  const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
  const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
    maxSpheres:32,worldGeometry:true,orbitalGeometry:false,globalRelief:true,
    primaryWater:false,cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'});
  const plain=createPointStatisticsMemoProbe(source,selector),instrumented=createPointStatisticsMemoProbe(source,selector,{instrument:true});
  for(const [name,code]of Object.entries({canonical:plain.canonical,cached:plain.cached,instrumented:instrumented.cached,
    poisoned:plain.cached.replace('pointStatsMemoDx = dx;','pointStatsMemoDx = vec2f(-1000.0, 1000.0);')})) {
    assert.equal(Buffer.from(await read('probe/'+name+'.wgsl')).toString('utf8'),code);
  }
});
test('failed owner and modified exact output cannot become accepted evidence',async()=>{
  await assert.rejects(verifyPointMemoEvidence(async name=>name==='owner.json'
    ? Buffer.from(JSON.stringify({passed:false,code:1,deadlineExpired:false})) : read(name)));
  const changed=Buffer.from(await read('probe/cached.bin'));changed.writeFloatLE(123,0);
  await assert.rejects(verifyPointMemoEvidence(async name=>name==='probe/cached.bin'?changed:read(name)));
});

test('actual v4 descriptor-switch receipt exposes an omitted-descriptor collision',async()=>{
  const archive=await readFile(new URL('../docs/evidence/point-statistics-memo-pair-gpu-20261115.zip',import.meta.url));
  assert.equal(createHash('sha256').update(archive).digest('hex'),'d562c0a5882c0ff08a534534e9817978b17cd2575db7aa0a81337713b0c3585f');
  const pair=unzipSync(archive),readPair=async name=>{assert.ok(pair[name],name);return pair[name];};
  const result=await verifyPointMemoEvidence(readPair);
  assert.equal(Buffer.from(pair['probe/aliased.wgsl']).toString('utf8'),
    Buffer.from(files['probe/cached.wgsl']).toString('utf8').replace('vec3u(d, first.x, first.y)','vec3u(0u, first.x, first.y)'));
  assert.deepEqual([result.count,result.hits,result.misses,result.changed,result.aliasChanged],[144,72,72,288,96]);
  const alias=Buffer.from(pair['probe/aliased.bin']);
  assert.notDeepEqual(alias,Buffer.from(pair['probe/canonical.bin']));
});

test('actual full global-relief root gate preserves positive roots and miss sentinels',async()=>{
  const archive=await readFile(new URL('../docs/evidence/point-statistics-memo-roots-gpu-20261115.zip',import.meta.url));
  assert.equal(createHash('sha256').update(archive).digest('hex'),'1003dcd8313d4506aae51fdd0a71660e48476b459ab3ed76537f91675df903c1');
  const rootFiles=unzipSync(archive);
  const result=await verifyPointMemoEvidence(async name=>{assert.ok(rootFiles[name],name);return rootFiles[name];});
  assert.deepEqual([result.count,result.positiveRoots,result.missedRoots,result.hits,result.misses],[432,288,576,88,8]);
  const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
  const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
    maxSpheres:32,worldGeometry:true,orbitalGeometry:false,globalRelief:true,
    primaryWater:false,cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'});
  const plain=createPointStatisticsMemoProbe(source,selector,{queryMode:'roots'});
  const diagnostic=createPointStatisticsMemoProbe(source,selector,{queryMode:'roots',instrument:true});
  for(const [name,code]of Object.entries({canonical:plain.canonical,cached:plain.cached,instrumented:diagnostic.cached,
    poisoned:plain.cached.replace('let local = vec3f(root, 0.0, 0.0);','let local = vec3f(0.0);')}))
    assert.equal(Buffer.from(rootFiles['probe/'+name+'.wgsl']).toString('utf8'),code);
});
