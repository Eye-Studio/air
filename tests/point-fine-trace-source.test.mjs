import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyPointFineTraceDomain, createPointFineTraceDomainWGSL } from '../shaders/webgpu/point-fine-trace-domain.mjs';
import { POINT_FINE_TRACE_DOMAIN_CONTRACT as contract } from '../engine/terrain/point-fine-trace-contract.mjs';

const loaded = await loadRayTransport('specular');
const range = loaded.builder.functionRange;
const build = options => loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, primaryWater: false, worldGeometry: true, globalRelief: true, ...options,
});
const variants = [
  ['full', {}],
  ['single', { reliefSourceCapability: 'single-point-v3' }],
  ['fused', { reliefSourceCapability: 'single-point-v3', pointSampleFusion: true, cloudTransport: false }],
  ['directional-full', { reliefDirectionalBounds: true, solarParentDirectionalBounds: true, cloudTransport: false }],
  ['directional-single', { reliefDirectionalBounds: true, solarParentDirectionalBounds: true,
    reliefSourceCapability: 'single-point-v3', cloudTransport: false }],
  ['directional-fused', { reliefDirectionalBounds: true, solarParentDirectionalBounds: true,
    reliefSourceCapability: 'single-point-v3', pointSampleFusion: true, cloudTransport: false }],
];

for (const [name, options] of variants) {
  test(`${name}: opt-in routes every parent branch only; all other functions stay exact`, () => {
    const graph = build(options);
    let modified = 0;
    for (const code of Object.values(graph.files)) {
      assert.equal(applyPointFineTraceDomain(code, range), code, 'disabled byte identity');
      assert.equal(applyPointFineTraceDomain(code, range, { enabled: false }), code);
      const actual = applyPointFineTraceDomain(code, range, { enabled: true });
      if (!code.includes('fn globalReliefTraceSample(')) {
        assert.equal(actual, code, 'no trace consumer needs no extra helper');
        continue;
      }
      modified++;
      const original = range(code, 'globalReliefTraceSample').text;
      const routed = range(actual, 'globalReliefTraceSample').text;
      const hook = `      let domain = pointFineParentTraceDomain(pos, d, distance);\n      if (domain.w > 0.5) { return vec4f(domain.xyz, 0.0); }\n`;
      const count = code.includes('// pointSampleFusion:v3-single-invocation\n') ? 2 : 1;
      assert.equal(routed.split(hook).length - 1, count);
      assert.equal(routed.split(hook).join(''), original, 'branch fallback/control flow exact');
      const helper = createPointFineTraceDomainWGSL();
      assert.equal(actual, '// pointFineParentTraceDomain:v3-owned-tail1\n'
        + code.replace(original, routed) + '\n' + helper, 'all non-entry bytes exact');
      for (const [, fn] of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
        if (fn !== 'globalReliefTraceSample') assert.equal(range(actual, fn).text, range(code, fn).text, fn);
      }
      assert.throws(() => applyPointFineTraceDomain(actual, range, { enabled: true }), /Fresh/);
    }
    assert.ok(modified > 0);
  });
}

test('source admission rejects malformed shape and nonexplicit options', () => {
  const source = build({}).files['specular-expand.wgsl'];
  for (const enabled of [null, 1, 'true']) assert.throws(() => applyPointFineTraceDomain(source, range, { enabled }));
  assert.throws(() => applyPointFineTraceDomain(null, range));
  assert.throws(() => applyPointFineTraceDomain(source, null, { enabled: true }));
  assert.throws(() => applyPointFineTraceDomain(source + source, range, { enabled: true }), /Unique/);
  const trace = range(source, 'globalReliefTraceSample').text;
  assert.throws(() => applyPointFineTraceDomain(source.replace(trace,
    trace.replace('distance, 0.0);', 'distance, 1.0);')), range, { enabled: true }), /drift/);
  const directional = build({ reliefDirectionalBounds: true }).files['specular-expand.wgsl'];
  const directionalTrace = range(directional, 'globalReliefTraceSample').text;
  assert.throws(() => applyPointFineTraceDomain(directional.replace(directionalTrace,
    directionalTrace.replace('min(distance, localERP.y)', 'distance')), range, { enabled: true }), /drift/);
});

test('shared metadata, stale-tail, point and unsupported-version guards remain explicit', () => {
  const source = createPointFineTraceDomainWGSL();
  assert.ok(Object.isFrozen(contract));
  assert.match(source, /globalRelief\[0\] != 3\.0/);
  assert.match(source, /globalRelief\[d\] != 1\.0/);
  assert.match(source, /!\(pointDistance > 1\.0\)/);
  assert.match(source, /globalRelief\[d \+ 37u\] != f32\(tail\)/);
  assert.match(source, /min\(distance, pointDistance\)/);
  assert.match(source, /return vec4f\(field, parentL, min\(distance, pointDistance\), 1\.0\)/);
  assert.ok(source.includes(`globalRelief[tail] != ${contract.tag}.0`));
  assert.ok(source.includes(`size - tail < ${contract.words}u`));
  assert.ok(source.includes(`* ${contract.distanceGuard} + 8.0`));
  assert.doesNotMatch(source, /globalReliefField\(|globalReliefNormal\(|globalReliefPointSample\(/);
  assert.match(source, /globalReliefCoarseHeight\(ll\.x, ll\.y\)/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('optional full/single/fused transport modules validate through Naga, not GPU execution', {
  skip: !validator || !existsSync(validator),
}, t => {
  let checked = 0;
  for (const [, options] of variants) for (const kind of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    const graph = loaded.manifest[`build${kind}TransportWGSL`](loaded.ray, {
      maxSpheres: 32, primaryWater: false, worldGeometry: true, globalRelief: true, ...options,
    });
    for (const [file, input] of Object.entries(graph.files)) {
      const source = applyPointFineTraceDomain(input, range, { enabled: true });
      const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${kind}/${file}: ${result.stdout}${result.stderr}`);
      checked++;
    }
  }
  t.diagnostic(`${checked} final modules validated; no GPU pipeline or dispatch`);
});
