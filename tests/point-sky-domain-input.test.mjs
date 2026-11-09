import test from 'node:test';
import assert from 'node:assert/strict';
import {makePointSkyDomainInput} from '../engine/render/point-sky-domain-input.mjs';
import {packSkyRadianceFieldInput} from '../rhi/webgpu-sky-radiance-input.mjs';
import {matchesSkyIndirectFrame} from '../rhi/webgpu-sky-indirect.mjs';
import {buildCurrentEarthSurfaceFixture} from '../tools/helpers/current-earth-surface-fixture.mjs';

function descriptor() {
  return {enabled:true, indirectEnabled:true, atmosphereEnabled:true, sunEnabled:true,
    modelRevision:'test-v1', bodyId:'earth', bodyCenter:[0, -6371000, 0], radius:6371000,
    anchor:[10, 20, 30], east:[1, 0, 0], up:[0, 1, 0], north:[0, 0, 1],
    sunDirection:[Math.SQRT1_2, Math.SQRT1_2, 0], sunIntensity:36,
    atmosphereDensity:1, atmosphereThickness:1, resolution:[64, 32]};
}

// Test policy only: checks packet consistency, never qualifies a spatial ball.
function policy(s, o, d, ready) {
  const data = packSkyRadianceFieldInput(s, o, d, ready);
  data[3] = -1;data[7] = 1;data[11] = s.atmosphereDensity;data[15] = s.atmosphereThickness;
  data[18] = -100;data[19] = 100;return data;
}

function input(length = 124) {
  const s = descriptor(), o = [1, 2, 3], uniforms = new Float32Array(length);
  uniforms.set(s.sunDirection, 40);uniforms[43] = s.sunIntensity;uniforms[44] = 1;
  uniforms[46] = 1;uniforms[47] = s.atmosphereDensity;uniforms[48] = s.atmosphereThickness;
  uniforms.set(s.bodyCenter.map((v, i) => v - o[i]), 56);uniforms.set(o, 60);uniforms[89] = s.radius;
  uniforms[123] = 71;
  return {descriptor:s, uniforms, renderOrigin:o, maxDistance:32, bodyRadius:s.radius, packInput:policy};
}

for (const length of [124, 128]) test(`owns and pads ${length} F32 words without changing inputs`, () => {
  const args = input(length);
  if (length === 128) args.uniforms.set([4, 5, 6, 7], 124);
  const before = args.uniforms.slice(), result = makePointSkyDomainInput(args);
  assert.ok(Object.isFrozen(result));assert.deepEqual(Object.keys(result), ['frame', 'config', 'domain', 'snapshot', 'origin']);
  assert.equal(result.frame.length, 128);assert.equal(result.config.byteLength, 64);assert.equal(result.domain.byteLength, 80);
  assert.deepEqual(result.frame.slice(0, length), before);
  assert.deepEqual(result.frame.slice(124), new Float32Array(length === 124 ? 4 : [4, 5, 6, 7]));
  assert.deepEqual(result.config, new Float32Array([9, 18, 27, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]));
  assert.notEqual(result.frame.buffer, args.uniforms.buffer);
  assert.notEqual(result.config.buffer, result.domain.buffer);
  args.uniforms.fill(0);args.descriptor.anchor[0] = 999;args.renderOrigin[0] = 999;
  assert.deepEqual(result.frame.slice(0, length), before);assert.equal(result.snapshot.anchor[0], 10);assert.equal(result.origin[0], 1);
});

test('rejects malformed/nonfinite frames and unsupported physical descriptors before policy', () => {
  const badFrames = [null, [], new Float64Array(124), new Float32Array(123), new Float32Array(125), new Float32Array(129)];
  for (const length of [124, 128]) for (const value of [NaN, Infinity, -Infinity]) {
    const f = input(length).uniforms;f[length - 1] = value;badFrames.push(f);
  }
  for (const uniforms of badFrames) assert.equal(makePointSkyDomainInput({...input(), uniforms}), null);
  for (const change of [s => {s.enabled = false;}, s => {s.indirectEnabled = false;},
    s => {s.atmosphereEnabled = false;}, s => {s.resolution = [32, 64];},
    s => {s.radius++;}, s => {s.east = [1, 1, 0];}, s => {s.anchor[0] = NaN;},
    s => {s.extra = true;}, s => {delete s.bodyId;}]) {
    const args = input();change(args.descriptor);
    args.packInput = () => assert.fail('policy must not run');
    assert.equal(makePointSkyDomainInput(args), null);
  }
  assert.equal(makePointSkyDomainInput({...input(), descriptor:null}), null);
  for (const bodyRadius of [NaN, Infinity, -1, 0, 1e40, 6371001])
    assert.equal(makePointSkyDomainInput({...input(), bodyRadius}), null);
});

test('matches current Sun, body, atmosphere and render origin using the runtime matcher', () => {
  for (const index of [40, 41, 42, 43, 44, 46, 47, 48, 56, 57, 58, 60, 61, 62, 64, 89]) {
    const args = input();args.uniforms[index] += 1;
    assert.equal(makePointSkyDomainInput(args), null, `word ${index}`);
  }
  for (const renderOrigin of [[1, 2, 4], [NaN, 2, 3], [1, 2], new Float64Array([1, 2, 3]), new Array(3)])
    assert.equal(makePointSkyDomainInput({...input(), renderOrigin}), null);
  const args = input();args.descriptor.bodyCenter[0]++;
  assert.equal(makePointSkyDomainInput(args), null);
});

test('trusted policy null rejects; malformed callbacks/packets and thrown errors propagate', () => {
  assert.equal(makePointSkyDomainInput({...input(), packInput:() => null}), null);
  for (const packInput of [undefined, null, {}, 0])
    assert.throws(() => makePointSkyDomainInput({...input(), packInput}), /packInput/);
  for (const packet of [undefined, false, [], new Float64Array(20), new Float32Array(19), Promise.resolve(null)])
    assert.throws(() => makePointSkyDomainInput({...input(), packInput:() => packet}), TypeError);
  const error = Error('policy error');
  assert.throws(() => makePointSkyDomainInput({...input(), packInput:() => {throw error;}}), e => e === error);
  for (const maxDistance of [undefined, NaN, Infinity, -1, 1000001])
    assert.throws(() => makePointSkyDomainInput({...input(), maxDistance}), /distance/);
});

test('enforces every private domain frame/profile/bounds constraint', () => {
  const mutations = [];
  for (const base of [0, 4, 8, 12]) for (let i = 0; i < 3; i++) mutations.push(p => {p[base + i]++;});
  for (const [index, value] of [[16, 0], [11, 2], [15, 2], [17, -1], [17, 33], [17, 1000001],
    [3, -1.1], [7, 1.1], [3, .9], [7, .5], [18, 101]]) mutations.push(p => {p[index] = value;});
  mutations.push(p => {p[3] = .5;p[7] = .4;});
  for (let i = 0; i < 20; i++) for (const value of [NaN, Infinity, -Infinity])
    mutations.push(p => {p[i] = value;});
  for (const mutate of mutations) assert.throws(() => makePointSkyDomainInput({...input(),
    packInput:(...args) => {const p = policy(...args);mutate(p);return p;}}), TypeError);
});

test('preserves ordered altitude bounds and smaller admitted distances without invented geometry tests', () => {
  const result = makePointSkyDomainInput({...input(), packInput:(...args) => {
    const p = policy(...args);p[17] = 0;p[18] = 1234;p[19] = 1234;return p;
  }});
  assert.equal(result.domain[17], 0);assert.equal(result.domain[18], 1234);assert.equal(result.domain[19], 1234);
  const args = input();args.descriptor.anchor[0] = 1e40;
  assert.throws(() => makePointSkyDomainInput(args), /overflows F32/);
});

test('policy side effects cannot alias frame, config, domain, snapshot or origin', () => {
  const args = input();let returned;
  args.packInput = (s, o, d, ready) => {
    assert.ok(Object.isFrozen(s));assert.ok(Object.isFrozen(o));assert.equal(d, 32);assert.equal(ready, true);
    for (const key of ['anchor', 'bodyCenter', 'east', 'up', 'north', 'sunDirection', 'resolution']) {
      assert.ok(Object.isFrozen(s[key]));assert.notEqual(s[key], args.descriptor[key]);
      assert.throws(() => {s[key][0] = 42;}, TypeError);
    }
    assert.throws(() => {o[0] = 42;}, TypeError);
    args.uniforms.fill(0);args.descriptor.east[0] = 0;args.renderOrigin[0] = 100;
    returned = policy(s, o, d, ready);return returned;
  };
  const result = makePointSkyDomainInput(args), saved = result.domain.slice();
  returned.fill(NaN);
  assert.deepEqual(result.domain, saved);assert.equal(result.frame[43], 36);
  assert.equal(result.config[4], 1);assert.equal(result.snapshot.east[0], 1);assert.equal(result.origin[0], 1);
});

test('CPU actual Earth fixture frame agrees with the runtime matcher after browser-length padding', async () => {
  const actual = await buildCurrentEarthSurfaceFixture(), m = actual.metadata;
  const s = {...descriptor(), bodyCenter:m.bodyCenter, radius:m.radius, anchor:m.receivers[0].worldPosition,
    east:m.east, up:m.up, north:m.north, sunDirection:m.up};
  const uniforms = actual.frame.slice(0, 124);
  assert.equal(matchesSkyIndirectFrame({descriptor:s, renderOrigin:m.origin}, uniforms,
    {renderOrigin:{x:m.origin[0], y:m.origin[1], z:m.origin[2]}}), false, 'legacy matcher still requires 128');
  const result = makePointSkyDomainInput({descriptor:s, uniforms, renderOrigin:m.origin,
    maxDistance:32, bodyRadius:m.radius, packInput:policy});
  assert.ok(result);assert.deepEqual(result.frame, actual.frame);
  assert.equal(matchesSkyIndirectFrame({descriptor:result.snapshot, renderOrigin:result.origin}, result.frame,
    {renderOrigin:{x:m.origin[0], y:m.origin[1], z:m.origin[2]}}), true);
});
