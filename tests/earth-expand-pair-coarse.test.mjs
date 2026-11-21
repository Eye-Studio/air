import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  REGIONAL_HEIGHT_ORIGINAL,
  REGIONAL_HEIGHT_SINGLE_CALL,
  EARTH_EXPAND_PAIR_COARSE_SAMPLE,
  elideEarthExpandPairCoarse,
  elideRegionalCoarseParent,
} from '../shaders/webgpu/regional-parent-elision.mjs';

const loaded = await loadRayTransport('specular');
const { manifest, ray, builder, window: host } = loaded;
const range = builder.functionRange;
const file = 'specular-expand.wgsl';
const dryPair = {
  maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, reliefSourceCapability: 'point-pair-v3-v4',
  reliefDirectionalBounds: true, solarParentDirectionalBounds: true,
  lineLighting: false, cloudTransport: false,
};
const build = overrides => manifest.buildSpecularTransportWGSL(ray, { ...dryPair, ...overrides });

test('proof pins: dry pair Expand keeps measured primary, primary-only sampleHeight, and field parent path', () => {
  const baseline = build({ earthExpandPairCoarse: false });
  const expand = baseline.files[file];
  assert.ok(expand.includes('// pointPairReliefSource:v3-v4-parent1\n'));
  assert.equal(range(expand, 'globalReliefPrimaryHeight').text, REGIONAL_HEIGHT_ORIGINAL);
  assert.equal(range(expand, 'globalReliefSampleHeight').text, EARTH_EXPAND_PAIR_COARSE_SAMPLE);
  assert.ok(range(expand, 'globalReliefField').text.includes('var height = globalReliefSampleHeight(ll.x, ll.y);'));
  assert.equal(host.EnginePointSampleFusion.elideRegionalCoarseParent.elideEarthExpandPairCoarse,
    elideEarthExpandPairCoarse);
});

test('opt-in rewrites only Expand primary to the measured single-call shape; other specular modules unchanged', () => {
  const baseline = build({ earthExpandPairCoarse: false });
  const enabled = build({ earthExpandPairCoarse: true });
  assert.notEqual(enabled.files[file], baseline.files[file]);
  assert.equal(range(enabled.files[file], 'globalReliefPrimaryHeight').text, REGIONAL_HEIGHT_SINGLE_CALL);
  assert.equal(enabled.files[file], elideEarthExpandPairCoarse(baseline.files[file], range));
  assert.equal(enabled.files[file], elideRegionalCoarseParent(baseline.files[file], range));
  assert.equal(REGIONAL_HEIGHT_SINGLE_CALL.split('globalReliefCoarseHeight(lat, lon)').length, 2);
  for (const name of Object.keys(baseline.files)) {
    if (name !== file) assert.equal(enabled.files[name], baseline.files[name], name);
  }
  assert.deepEqual({ ...enabled, files: undefined }, { ...baseline, files: undefined });
});

test('default OFF: false/undefined leave pair graphs byte-identical; regionalParentElision alone does not enable', () => {
  const baseline = build({ earthExpandPairCoarse: false });
  assert.deepEqual(build({}), baseline);
  assert.deepEqual(build({ earthExpandPairCoarse: undefined }), baseline);
  assert.deepEqual(build({ regionalParentElision: true }), baseline);
  assert.deepEqual(build({ regionalParentElision: false }), baseline);
  assert.deepEqual(build({ regionalParentElision: true, earthExpandPairCoarse: false }), baseline);
});

test('negative: wet/cloud/wrong capability/nonboolean reject; Direct/Glass/Glossy never rewrite', async () => {
  for (const value of [null, 0, 1, 'true', [], {}]) {
    assert.throws(() => build({ earthExpandPairCoarse: value }), /Earth expand pair coarse|boolean/i);
  }
  assert.throws(() => build({ earthExpandPairCoarse: true, primaryWater: true,
    solarParentDirectionalBounds: false }), /dry point-pair/i);
  assert.throws(() => build({ earthExpandPairCoarse: true, cloudTransport: true,
    solarParentDirectionalBounds: false }), /dry point-pair/i);
  assert.throws(() => build({
    earthExpandPairCoarse: true, reliefSourceCapability: 'single-point-v3', pointSampleFusion: true,
  }), /dry point-pair/i);
  for (const kind of ['direct', 'glass', 'glossy']) {
    const hostKind = await loadRayTransport(kind);
    const method = 'build' + kind[0].toUpperCase() + kind.slice(1) + 'TransportWGSL';
    const graph = extra => hostKind.manifest[method](hostKind.ray, { ...dryPair, ...extra });
    const baseline = graph({ earthExpandPairCoarse: false });
    assert.deepEqual(graph({ earthExpandPairCoarse: true }), baseline, kind);
  }
});

test('helper rejects drifted sampleHeight/field/cohort and leaves caller source unchanged', () => {
  const source = build({ earthExpandPairCoarse: false }).files[file];
  const copy = source.slice();
  const output = elideEarthExpandPairCoarse(source, range);
  assert.equal(source, copy);
  assert.equal(output.replace(REGIONAL_HEIGHT_SINGLE_CALL, REGIONAL_HEIGHT_ORIGINAL), source);
  assert.throws(() => elideEarthExpandPairCoarse(output, range), /Fresh|canonical primary/i);
  assert.throws(() => elideEarthExpandPairCoarse(
    source.replace(EARTH_EXPAND_PAIR_COARSE_SAMPLE,
      'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return 0.0;\n}'), range),
  /primary-only/i);
  assert.throws(() => elideEarthExpandPairCoarse(
    source.replace('// pointPairReliefSource:v3-v4-parent1\n', ''), range), /Fresh/i);
  assert.throws(() => elideEarthExpandPairCoarse(null, range), TypeError);
});
