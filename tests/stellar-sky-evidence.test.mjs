import {createHistoricalRadiometricV2Provider} from './helpers/historical-radiometric-provider.mjs';
import {restoreSkyCameraAdmissionIfPresent} from './helpers/historical-sky-camera-admission.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyStellarSkyEvidence} from '../tools/pack-stellar-sky-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/stellar-radiometry-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'c2fd6af655ae195641ed1f9fe71d5815165bbcf36d1bb277b1acaf02b6d349eb');
const blobs=unzipSync(archive),read=async key=>{assert.ok(blobs[key],key);return Buffer.from(blobs[key]);};

test('actual scalar/resolved GPU skies hide daytime stars while retaining night/orbit energy',async()=>{
  const result=await verifyStellarSkyEvidence(read);
  assert.deepEqual(result.cases.map(c=>c.currentDelta),[0,0,17,1,19,19,1]);
  assert.equal(result.cases[0].legacyDelta,89);assert.equal(result.cases[1].legacyDelta,116);
});

test('executed stellar and sky function bodies are emitted by the current runtime provider',async()=>{
  const h=await loadRayTransport('direct'),ray=createHistoricalRadiometricV2Provider(h.ray),range=h.builder.functionRange;
  const source=(await read('probe/current.wgsl')).toString();
  for(const fn of ['starHash','rotateY','getStarField'])assert.equal(range(source,fn).text,range(ray.createRayStarsWGSL(),fn).text);
  for(const fn of ['getSkyColorInternal','getPrimarySkyColor'])assert.equal(range(source,fn).text,range(ray.createRaySkyWGSL(),fn).text);
  const resolved=(await read('probe/resolved.wgsl')).toString();
  assert.equal(range(resolved,'getPrimarySkyColorResolved').text,
    restoreSkyCameraAdmissionIfPresent(h.ray.createAtmosphereResolvedSkyWGSL('getPrimarySkyColorResolved',{stellarRadiometry:true})));
});

test('invented daytime contrast cannot replace the raw HDR/display/image proof',async()=>{
  const report=JSON.parse(await read('probe/report.json'));report.cases[0].currentDelta=89;
  await assert.rejects(verifyStellarSkyEvidence(key=>key==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(key)),/AssertionError/);
});
