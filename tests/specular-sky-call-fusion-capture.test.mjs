import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { reliefWrapCapture } from '../tools/relief-wrap-capture.mjs';
import { fuseSpecularSkyCallSource, fuseSpecularSkyCallCapture }
  from '../tools/specular-sky-call-fusion-capture.mjs';

const path = process.env.AIR_SPECULAR_SKY_CALL_FUSION_CAPTURE
  || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const actual = (name, body) => test(name, {
  skip: !existsSync(path) && 'Original217 capture absent',
}, body);
const sha = value => createHash('sha256').update(value).digest('hex');
function decode(bytes) {
  assert.equal(bytes.subarray(0, 8).toString(), 'AIRSPC01');
  const size = bytes.readUInt32LE(8);
  assert.equal(bytes.length, 16 + size + bytes.readUInt32LE(12));
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
}
async function fixture() {
  const input = readFileSync(path);
  const { builder } = await loadRayTransport('specular');
  const range = builder.functionRange;
  const wrapped = reliefWrapCapture(input, range);
  const baseline = decode(wrapped);
  const source = baseline.meta.manifest.stages.find(s => s.id === 'specularSolarLighting').code;
  assert.equal(sha(source), 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad');
  return { input, range, wrapped, baseline, source };
}

test('unknown sources fail the SHA pin before function lookup', () => {
  for (const source of [undefined, null, 42, '', 'fn specularSolarLight() {}']) {
    assert.throws(() => fuseSpecularSkyCallSource(source, () => assert.fail('Pin first')),
      /Audited wrapped Solar source required/);
  }
});

actual('actual capture: only Solar function changes; payload, ABI, schedule and other stages identical', async () => {
  const { input, range, wrapped, baseline, source } = await fixture();
  const saved = Buffer.from(input);
  const output = fuseSpecularSkyCallCapture(input, range), candidate = decode(output);
  assert.deepEqual(input, saved);
  assert.deepEqual(candidate.payload, baseline.payload);
  assert.deepEqual(output.subarray(0, 8), wrapped.subarray(0, 8));
  assert.equal(output.readUInt32LE(12), wrapped.readUInt32LE(12));
  const changes = [];
  for (const [i, stage] of candidate.meta.manifest.stages.entries()) {
    const original = baseline.meta.manifest.stages[i];
    if (stage.code !== original.code) changes.push(stage.id);
    if (stage.id === 'specularSolarLighting') {
      assert.equal(stage.code, fuseSpecularSkyCallSource(source, range));
      const before = range(source, 'specularSolarLight');
      const after = range(stage.code, 'specularSolarLight');
      assert.equal(stage.code.slice(0, after.start) + before.text + stage.code.slice(after.end), source);
      assert.equal((before.text.match(/getSkyColor\(/g) || []).length, 2);
      assert.equal((after.text.match(/getSkyColor\(/g) || []).length, 1);
      const init = '  var mainShadows = 1.0;\n  var reflectionShadows = 1.0;\n';
      assert.equal(before.text.split(init).length, 2);
      assert.equal(after.text.split(init).length, 2);
      assert.equal(before.text.slice(0, before.text.indexOf(init) + init.length),
        after.text.slice(0, after.text.indexOf(init) + init.length));
      // Independent surgery oracle: delete only the new predicate/return block,
      // restore only the two old returns. Every other byte must be identical.
      const start = after.text.indexOf('  var sky = false;');
      const end = after.text.indexOf('  if (waterMode) {\n    if (!(leaf.status');
      assert.ok(start > 0 && end > start);
      const restored = (after.text.slice(0, start) + after.text.slice(end))
        .replace('  if (waterMode) {\n', `  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
`)
        .replace('  } else {\n', `  } else {
    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
`);
      assert.equal(restored, before.text, 'All remaining floating math and control flow byte-identical');
      const shade = '  var color = shadeSolarInternal(';
      assert.equal(after.text.slice(after.text.indexOf(shade)), before.text.slice(before.text.indexOf(shade)));
    } else {
      assert.equal(stage.code, original.code, stage.id);
    }
    stage.code = original.code;
  }
  assert.deepEqual(changes, ['specularSolarLighting']);
  assert.deepEqual(candidate.meta, baseline.meta, 'Includes layouts, formats, units, settings and pass dependencies');
});

actual('actual source and capture reject reinjection, drift and wrong function boundaries', async () => {
  const { input, range, wrapped, source } = await fixture();
  const fused = fuseSpecularSkyCallSource(source, range);
  for (const invalid of [fused, source + '\n', source.replace('leaf.hit.t < 0.0', 'leaf.hit.t <= 0.0')]) {
    assert.throws(() => fuseSpecularSkyCallSource(invalid, () => assert.fail('Pin first')),
      /Audited wrapped Solar source required/);
  }
  for (const bytes of [wrapped, fuseSpecularSkyCallCapture(input, range)]) {
    assert.throws(() => fuseSpecularSkyCallCapture(bytes, range), /Audited relief wrap source required/);
  }
  assert.throws(() => fuseSpecularSkyCallSource(source, (s, name) => range(s, 'specularMain')),
    /function boundary changed/);
  assert.throws(() => fuseSpecularSkyCallSource(source, (s, name) => ({ ...range(s, name), end: -1 })),
    /function boundary changed/);
});

actual('production default/wet/dry Solar bodies equal the measured SHA-pinned candidate exactly', async () => {
  const { source, range } = await fixture();
  const measured = range(fuseSpecularSkyCallSource(source, range), 'specularSolarLight').text;
  const { manifest, ray, builder, result } = await loadRayTransport('specular');
  const canonical = range(result.helpersWGSL, 'specularLightLeaf').text;
  assert.equal((canonical.match(/getSkyColor\(/g) || []).length, 2, 'Unsplit canonical remains unchanged');
  for (const options of [{}, { primaryWater: true }, { primaryWater: false }]) {
    const graph = manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, ...options });
    const solar = range(graph.files['specular-solar-lighting.wgsl'], 'specularSolarLight').text;
    assert.equal(solar, measured, JSON.stringify(options));
    assert.equal((solar.match(/getSkyColor\(/g) || []).length, 1);
    assert.equal(graph.manifest.bytesPerPixel, options.primaryWater === false ? 384 : 1024);
    assert.deepEqual(Object.keys(graph.files), ['specular-prepare.wgsl', 'specular-expand.wgsl',
      'specular-lighting.wgsl', 'specular-solar-lighting.wgsl', 'specular-compose.wgsl']);
    const local = builder.functionRange(graph.files['specular-lighting.wgsl'], 'specularLightLeaf').text;
    assert.doesNotMatch(local, /getSkyColor|waterAttenuation/);
    assert.equal(local, canonical.replace('  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }\n', '')
      .replace('return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);', 'return vec3f(0.0);')
      .replace('return getSkyColor(leaf.rd);', 'return vec3f(0.0);')
      .replace('shadeInternal(', 'shadeLocalInternal('));
  }
});

// Execute the complete actual function body; only WGSL syntax/vector products
// are translated. Calls are instrumented, not replaced by a decision re-model.
function harness(text, constants) {
  let code = text.slice(text.indexOf('{') + 1, text.lastIndexOf('}'));
  code = code.replaceAll('getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath)',
    'multiply(getSkyColor(leaf.rd), waterAttenuation(leaf.waterPath))')
    .replaceAll('skyColor * waterAttenuation(leaf.waterPath)',
      'multiply(skyColor, waterAttenuation(leaf.waterPath))')
    .replaceAll('color *= waterAttenuation(leaf.waterPath)',
      'color = multiply(color, waterAttenuation(leaf.waterPath))')
    .replace(/\bvar\b/g, 'let');
  assert.doesNotMatch(code, /\bfn\b|\*=|\b(?:skyColor|getSkyColor\(leaf.rd\)) \*/);
  const run = new Function('leaf', 'waterMode', 'u', 'WATER_SEC_SKY', 'WATER_SEC_OPAQUE',
    'f32', 'vec3f', 'select', 'getSkyColor', 'waterAttenuation', 'shadeSolarInternal', 'multiply', code);
  return (leaf, waterMode, flags) => {
    const calls = [], reads = [];
    const raw = new WeakMap();
    const f = Math.fround;
    const multiply = (a, b) => a.map((v, i) => f(v * b[i]));
    const watch = (value, prefix) => {
      const proxy = new Proxy(value, { get(target, key) {
        reads.push(prefix + String(key));
        return key === 'hit' ? watch(target[key], 'hit.') : target[key];
      } });
      raw.set(proxy, value);
      return proxy;
    };
    const color = run(watch(leaf, 'leaf.'), waterMode, { flags1: { z: flags } },
      constants.sky, constants.opaque, f, v => [v, v, v], (a, b, p) => p ? b : a,
      rd => { calls.push(['sky', rd]); return [f(0.1234567), f(-0), f(1e20)]; },
      distance => { calls.push(['Beer', distance]); return [f(0.99), f(0.5), f(1e-10)]; },
      (...args) => {
        calls.push(['shadeSolar', ...args.map(arg => raw.get(arg) || arg)]);
        return [f(1.25), f(-0), f(0.0001)];
      }, multiply);
    return { color, calls, reads };
  };
}

actual('actual translated branches preserve f32 outputs/call order for water/dry, NaN/Inf and all statuses', async () => {
  const { source, range } = await fixture();
  const constants = {};
  for (const [name, key] of [['SKY', 'sky'], ['OPAQUE', 'opaque']]) {
    const match = source.match(new RegExp(`const WATER_SEC_${name}: u32 = (\\d+)u;`));
    assert.ok(match);
    constants[key] = Number(match[1]);
  }
  const original = harness(range(source, 'specularSolarLight').text, constants);
  const candidate = harness(range(fuseSpecularSkyCallSource(source, range), 'specularSolarLight').text, constants);
  const values = [NaN, Infinity, -Infinity, -1, -0, 0, 0.5, Math.fround(0.50000006), 1];
  const statuses = [NaN, Infinity, -Infinity, -1, -0, 0, 0.5, 1, 2, 3, 4, 5];
  let cases = 0;
  for (const water of [false, true]) for (const status of statuses) for (const t of values)
    for (const useShaded of values) for (const useApprox of values) for (const gravity of values) {
      const leaf = { status, useShaded, useApprox, waterPath: Math.fround(1.2345),
        ro: [1, 2, 3], rd: [0, 0, -1], color: [0.1, 0.2, 0.3],
        hit: { t, isGravityBody: gravity, color: [0.6, -0, 0.8] } };
      const flags = values[cases++ % values.length];
      const before = original(leaf, water, flags), after = candidate(leaf, water, flags);
      assert.deepEqual(after, before, 'Selected loads, floating results, call arguments and order');
      const sky = water ? status === constants.sky : t < 0;
      const names = after.calls.map(c => c[0]);
      if (sky) assert.deepEqual(names, water ? ['sky', 'Beer'] : ['sky']);
      else if (water && status !== constants.opaque || !water && !(useShaded > 0.5)) {
        assert.deepEqual(names, []);
      } else {
        assert.deepEqual(names, water ? ['shadeSolar', 'Beer'] : ['shadeSolar']);
        const args = after.calls[0];
        assert.equal(args[4], water ? 1 : gravity > 0.5 || useApprox > 0.5 ? 0 : flags);
        assert.equal(args[5], water ? 1 : flags);
      }
    }
  assert.equal(cases, 157464);
});
