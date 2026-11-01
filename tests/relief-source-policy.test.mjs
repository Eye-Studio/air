import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseReliefSourcePolicy as choose } from '../env/browser/relief-source-policy.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const R = 6371000, full = { capability: 'full', mode: 'legacy' }, pair = { capability: 'point-pair-v3-v4', mode: 'point-pair' };
const parent = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
function point(lon, value) {
  const bytes = new Uint8Array(9 * 7 * 4), data = new DataView(bytes.buffer);
  for (let i = 0; i < 9 * 7; i++) data.setFloat32(i * 4, value, true);
  const field = createPointHeightField(bytes, { width: 9, height: 7, origin: [lon, 23.01], step: [.001, -.001],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
  return createPointRelief(parent, field, { radius: R });
}
const actor = point(0, 220), camera = point(.008, 400);
const v3 = actor.gpuPacket(R), v4 = composePointReliefCamera(actor, camera, { radius: R, moatCells: 2 }).gpuPacket(R);
const ordinary = (packet = v3, hostname = 'air.example', search = '') =>
  ({ precisionQA: false, globalRelief: true, packet, location: { hostname, search } });
const explicit = '?framePerf=1&reliefSourceCohorts=1';

test('parent-fine QA is explicit local-only, retains overview startup and falls back for point data',()=>{
  const fine=new Float32Array(16+128+602*602);fine.set([1,1,16,8,0,100,2,0,0,144,602,35,12,.5,10800,0]);
  const search=explicit+'&reliefParentFine=1';
  assert.deepEqual(choose(ordinary(fine,'localhost',search)),{capability:'parent-fine-v1',mode:'parent-fine'});
  assert.deepEqual(choose(ordinary(null,'localhost',search)),{capability:'overview-v1',mode:'parent-fine'});
  for(const p of [v3,v4])assert.deepEqual(choose(ordinary(p,'localhost',search)),{capability:'full',mode:'parent-fine'});
  for(const hostname of ['airengine.tech','localhost.evil'])assert.deepEqual(choose(ordinary(fine,hostname,search)),full);
  assert.deepEqual(choose(ordinary(fine,'localhost','?reliefParentFine=1')),full);
  for(const qa of ['orbit-inside','orbit-near','orbit-far']){
    assert.deepEqual(choose({...ordinary(fine,'localhost',search+'&qa='+qa),precisionQA:true}),{capability:'parent-fine-v1',mode:'parent-fine'});
    assert.deepEqual(choose({...ordinary(fine,'localhost',explicit+'&qa='+qa),precisionQA:true}),full);
  }
  for(const mode of ['1','adaptive'])assert.throws(()=>choose(ordinary(fine,'localhost',search+'&reliefPointPair='+mode)),/Conflicting/);
});

test('ordinary local/remote stays full after failed default gate; frozen descriptors and inputs unchanged', () => {
  for (const packet of [v3, v4]) for (const hostname of ['air.example', 'localhost', '127.0.0.1', '[::1]']) {
    const before = packet.slice(), result = choose(ordinary(packet, hostname, '?scene=earth'));
    assert.deepEqual(result, full); assert.ok(Object.isFrozen(result)); assert.deepEqual(packet, before);
  }
});

test('ordinary unknown/missing/overview/parent2/malformed/summary/padded packets stay full; never default overview', () => {
  const parent2 = v4.slice(); parent2[parent2[15]] = 2;
  const poison = v4.slice(); poison[poison[poison[15] + 37] + 32] = 0;
  const summary = v3.slice(); summary[summary[15] + 34] = 1;
  const padded = new Float32Array(v4.length + 4); padded.set(v4);
  for (const packet of [undefined, null, [], {}, new Float32Array(0), parent.gpuPacket(R), parent2, poison, summary, padded]) {
    assert.deepEqual(choose({ ...ordinary(), packet }), full);
  }
  assert.deepEqual(choose({ ...ordinary(), globalRelief: false }), full);
});

test('zero and invalid cohorts opt out; missing framePerf or exact loopback never unlocks modes', () => {
  for (const value of ['0', '', 'false', '2']) for (const hostname of ['air.example', 'localhost']) {
    assert.deepEqual(choose(ordinary(v4, hostname, `?framePerf=1&reliefSourceCohorts=${value}&reliefPointPair=1`)), full);
  }
  assert.deepEqual(choose(ordinary(v3, 'localhost', '?reliefSourceCohorts=1&reliefPointPair=1')), full);
  assert.deepEqual(choose(ordinary(v3, 'air.example', explicit + '&reliefPointPair=1')), full);
  assert.deepEqual(choose(ordinary(v3, 'localhost.evil', explicit + '&reliefPointPair=1')), full);
  // Exact hostname is required for the only admitted route: explicit local QA.
  assert.deepEqual(choose(ordinary(v3, 'LOCALHOST', explicit + '&reliefPointPair=1')), full);
});

test('legacy explicit loopback QA stays single-point/full; explicit pair policy retained even at overview startup', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    assert.deepEqual(choose(ordinary(v3, hostname, explicit)), { capability: 'single-point-v3', mode: 'legacy' });
    assert.deepEqual(choose(ordinary(v4, hostname, explicit)), full);
    for (const packet of [v3, v4]) assert.deepEqual(choose(ordinary(packet, hostname, explicit + '&reliefPointPair=1')), pair);
    assert.deepEqual(choose(ordinary(null, hostname, explicit)), { capability: 'overview-v1', mode: 'legacy' });
    assert.deepEqual(choose(ordinary(null, hostname, explicit + '&reliefPointPair=1')), { capability: 'overview-v1', mode: 'point-pair' });
    assert.deepEqual(choose(ordinary(parent.gpuPacket(R), hostname, explicit + '&reliefPointPair=1')), { capability: 'overview-v1', mode: 'point-pair' });
    const bad = v4.slice(); bad[bad[15]] = 2;
    assert.deepEqual(choose(ordinary(bad, hostname, explicit + '&reliefPointPair=1')), { capability: 'full', mode: 'point-pair' });
  }
});

test('precision QA remains full except the existing explicit local planet-shadows candidate route', () => {
  for (const qa of ['', 'planet-shadows', 'solar', 'water', 'precision', 'planet', 'other']) {
    for (const hostname of ['localhost', 'air.example']) {
      const input = { ...ordinary(v3, hostname, '?qa=' + qa), precisionQA: true };
      assert.deepEqual(choose(input), full);
      const enabled = { ...input, location: { hostname, search: explicit + '&qa=' + qa + '&reliefPointPair=1' } };
      assert.deepEqual(choose(enabled), qa === 'planet-shadows' && hostname === 'localhost' ? pair : full);
    }
  }
  const control = { ...ordinary(v3, 'localhost', '?qa=planet-shadows&framePerf=1&reliefSourceCohorts=0&reliefPointPair=1'), precisionQA: true };
  assert.deepEqual(choose(control), full);
  assert.deepEqual(choose({ ...control, location: { hostname: 'localhost', search: explicit + '&qa=planet-shadows' } }),
    { capability: 'single-point-v3', mode: 'legacy' });
});

test('explicit adaptive mode preserves startup policy and switches capabilities by strict packet schema', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    const search = explicit + '&reliefPointPair=adaptive';
    const expectations = [[v3, 'single-point-v3'], [v4, 'point-pair-v3-v4'], [null, 'overview-v1'],
      [parent.gpuPacket(R), 'overview-v1'], [new Float32Array([2]), 'full']];
    for (const [packet, capability] of expectations) {
      const result = choose(ordinary(packet, hostname, search));
      assert.deepEqual(result, { capability, mode: 'adaptive' }); assert.ok(Object.isFrozen(result));
    }
    const bad = v4.slice(); bad[bad[15]] = 2;
    assert.deepEqual(choose(ordinary(bad, hostname, search)), { capability: 'full', mode: 'adaptive' });
    for (const value of ['0', '', 'other', 'true']) {
      assert.deepEqual(choose(ordinary(v3, hostname, explicit + '&reliefPointPair=' + value)),
        { capability: 'single-point-v3', mode: 'legacy' });
    }
    for (const qa of ['', 'planet-shadows', 'water', 'precision', 'other']) {
      const input = { ...ordinary(v4, hostname, search + '&qa=' + qa), precisionQA: true };
      assert.deepEqual(choose(input), qa === 'planet-shadows' ? { capability: 'point-pair-v3-v4', mode: 'adaptive' } : full);
    }
  }
  for (const hostname of ['air.example', 'localhost.evil', 'LOCALHOST']) {
    assert.deepEqual(choose(ordinary(v4, hostname, explicit + '&reliefPointPair=adaptive')), full);
  }
  for (const search of ['?reliefPointPair=adaptive', '?framePerf=1&reliefPointPair=adaptive',
    '?framePerf=1&reliefSourceCohorts=0&reliefPointPair=adaptive']) {
    assert.deepEqual(choose(ordinary(v3, 'localhost', search)), full);
  }
});

test('rejects nonboolean flags and malformed location before any selection', () => {
  for (const key of ['precisionQA', 'globalRelief']) for (const value of [undefined, null, 0, 1, 'true', {}]) {
    assert.throws(() => choose({ ...ordinary(), [key]: value }), TypeError);
  }
  for (const location of [undefined, null, '', 42, {}, { hostname: '', search: '' },
    { hostname: 'localhost', search: null }, { hostname: false, search: '' },
    { hostname: 'localhost/path', search: '' }, { hostname: 'local host', search: '' },
    { hostname: ':', search: '' }, { hostname: 'user@localhost', search: '' },
    { hostname: 'localhost:4173', search: '' }, { hostname: '[invalid]', search: '' },
    { hostname: 'localhost', search: 'framePerf=1' }]) {
    assert.throws(() => choose({ ...ordinary(), location }), TypeError);
  }
  assert.throws(() => choose(), TypeError);
});
