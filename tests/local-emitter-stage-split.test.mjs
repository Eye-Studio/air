import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';

const candidate = new URL('../', import.meta.url);
const root = new URL('../../', candidate);
const read = (path, base = candidate) => readFileSync(new URL(path, base), 'utf8');
const context = { window: {} };
registerWaterSecondaryGeometry(context.window);
vm.createContext(context);
const load = (path, base) => vm.runInContext(read(path, base), context, { filename: path });
load('engine/water/wave-model.js');
load('shaders/webgpu/wgsl-module-selector.js');
for (const file of readdirSync(new URL('shaders/webgpu/', candidate)).filter(file =>
  file.startsWith('ray-') && file.endsWith('.js') && file !== 'ray-pass-manifest.js').sort()) {
  load('shaders/webgpu/' + file);
}
load('shaders/webgpu/ray-pass-manifest.js');
const api = context.window.EngineLightingStageBuilder;
const { functionRange: range, selectStageModuleSource: prune } = context.window.EngineGlassTransportBuilder;
const manifest = context.window.EngineRayPassManifest;
const ray = context.window.EngineShaderChunks.webgpuRay;
const plain = value => JSON.parse(JSON.stringify(value));
const graphs = [];

for (const kind of ['direct', 'specular']) {
  const title = kind[0].toUpperCase() + kind.slice(1);
  for (const primaryWater of [false, true]) {
    for (const pruneStageFunctions of [false, true]) {
      const original = manifest[`build${title}TransportWGSL`](ray,
        { maxSpheres: 32, primaryWater, pruneStageFunctions });
      graphs.push({ kind, original });
      test(`${kind} water=${primaryWater} pruned=${pruneStageFunctions}: ordered F32 stages and exact unchanged tails`, () => {
        const snapshot = JSON.stringify(original);
        const result = api.splitLocalEmitterStages(original, kind);
        assert.equal(JSON.stringify(original), snapshot, 'input is immutable');
        assert.equal(Object.keys(result.files).length, Object.keys(original.files).length + 2);
        const order = original.manifest.stageOrder.flatMap(phase => phase === 'lighting'
          ? ['lighting', 'headlampLighting', 'lineLighting'] : [phase]);
        assert.deepEqual(plain(result.manifest.stageOrder), plain(order));
        assert.deepEqual(plain(result.manifest.stages), Object.keys(result.files));
        assert.deepEqual(Object.keys(result.manifest.binding), ['group', 'binding', ...order]);
        assert.deepEqual(plain(result.manifest.layouts), plain(original.manifest.layouts));
        assert.equal(result.manifest.bytesPerPixel, original.manifest.bytesPerPixel);
        for (const [file, source] of Object.entries(original.files)) {
          if (file !== `${kind}-lighting.wgsl`) assert.equal(result.files[file], source, file);
        }
        const sources = ['lighting', 'headlamp-lighting', 'line-lighting'].map(phase => result.files[`${kind}-${phase}.wgsl`]);
        for (const source of sources) {
          assert.equal(prune(source, `${kind}Main`), source, 'all unreachable functions pruned');
          if (original.manifest.recordType !== 'DirectCompactPixel') {
            assert.equal(range(source, `${kind}Main`).text, range(original.files[`${kind}-lighting.wgsl`], `${kind}Main`).text);
          } else {
            assert.match(range(source, 'directMain').text, /if \(hit.t < 0.0 \|\| hit.isRing > 0.5\) \{ return; \}/);
          }
          assert.doesNotMatch(source, /\bfn (?:shadeLocalInternal|shadeInternal|waterAttenuation)\b/);
          for (const match of source.matchAll(/\bfn (\w+)\(/g)) {
            if (match[1].startsWith('shadeLocal') || match[1] === `${kind}LightLeaf` || match[1] === `${kind}Main`) continue;
            assert.equal(range(source, match[1]).text,
              range(original.files[`${kind}-lighting.wgsl`], match[1]).text, `unchanged closure: ${match[1]}`);
          }
        }
        assert.doesNotMatch(sources[0], /\bfn (?:headlampShadow|shadeLineLights|heightAboveGravityBody)\b/);
        const base = range(sources[0], 'shadeLocalBaseInternal').text;
        assert.doesNotMatch(base, /\b(?:pos|groundSurface|heightAboveGravityBody)\b/);
        assert.match(base, /return hit.color \* hit.emission;/);
        assert.match(base, /var outCol = hit.color \* ambient;/);
        assert.doesNotMatch(sources[1], /\bfn shadeLineLights\b/);
        assert.doesNotMatch(sources[2], /\bfn headlampShadow\b/);
        const oldShade = range(original.files[`${kind}-lighting.wgsl`], 'shadeLocalInternal').text;
        const head = oldShade.indexOf('  if (u.playerLightPosIntensity.w > 0.001) {');
        const line = oldShade.indexOf('  if (lineLightCount() > 0) {');
        const tail = oldShade.lastIndexOf('  return outCol;');
        assert.ok(range(sources[1], 'shadeLocalHeadlampInternal').text.includes(oldShade.slice(head, line)));
        assert.ok(range(sources[2], 'shadeLocalLineInternal').text.includes(oldShade.slice(line, tail)));
        for (const source of sources.slice(1)) {
          if (original.manifest.recordType === 'DirectCompactPixel') {
            assert.match(range(source, 'directMain').text, /, directStageRecords\[recordIndex\].color\);/);
            continue;
          }
          const leaf = range(source, `${kind}LightLeaf`).text;
          assert.doesNotMatch(leaf, /return (?:vec3f\(0\.0\)|leaf.hit.color);/);
          assert.match(leaf, /if \(!\(leaf.status == f32\(WATER_SEC_OPAQUE\)\)\) \{ return leaf.color; \}/);
          assert.match(leaf, /if \(leaf.hit.t < 0.0\) \{ return leaf.color; \}/);
          assert.match(leaf, /, leaf.color\);/);
          assert.match(source, /if \(hit.emission > 0.001\) \{ return prior; \}/);
          if (kind === 'specular') {
            assert.match(leaf, /if \(!\(leaf.useShaded > 0.5\)\) \{ return leaf.color; \}/);
          }
        }
      });
    }
  }
}

test('old builder functions remain byte-identical to the root implementation', () => {
  const scope = { window: {} };
  vm.runInNewContext(read('shaders/webgpu/ray-lighting-stage-builder.js', root), scope);
  for (const name of ['splitLightingStage', 'splitSolarVisibility', 'splitGlassSkyStage']) {
    assert.equal(api[name].toString(), scope.window.EngineLightingStageBuilder[name].toString());
  }
});

test('unsupported families, unsplit/repeated graphs and source/layout/order drift reject', () => {
  assert.throws(() => api.splitLocalEmitterStages(null, 'glass'), /requires direct or specular/);
  for (const { kind, original } of graphs.filter((_, i) => i % 4 === 0)) {
    const split = api.splitLocalEmitterStages(original, kind);
    assert.throws(() => api.splitLocalEmitterStages(split, kind), /ordered/);
    const file = `${kind}-lighting.wgsl`;
    const mutations = [
      g => { delete g.files[`${kind}-solar-lighting.wgsl`]; },
      g => { g.manifest.stageOrder.reverse(); },
      g => { g.manifest.binding.lighting = 'read'; },
      g => { g.manifest.layouts[kind === 'direct' ? 'DirectContinuationLeaf' : 'SpecularContinuationLeaf'].members.at(-2).offset++; },
      g => {
        const shade = range(g.files[file], 'shadeLocalInternal').text;
        g.files[file] = g.files[file].replace(shade, shade.replace('var outCol = hit.color * ambient;', 'var outCol = hit.color * ambient * 2.0;'));
      },
      g => {
        const shade = range(g.files[file], 'shadeLocalInternal').text;
        g.files[file] = g.files[file].replace(shade, shade.replace('return outCol;', 'return outCol * groundSurface;'));
      },
      g => {
        const compact = g.manifest.recordType === 'DirectCompactPixel';
        const policy = range(g.files[file], compact ? 'directMain' : `${kind}LightLeaf`).text;
        g.files[file] = g.files[file].replace(policy, policy.replace(compact
          ? 'if (hit.t < 0.0 || hit.isRing > 0.5)' : 'if (leaf.hit.t < 0.0)', compact
          ? 'if (hit.t <= 0.0 || hit.isRing > 0.5)' : 'if (leaf.hit.t <= 0.0)'));
      },
      g => { g.manifest.bytesPerPixel++; },
      g => { g.files[file] = g.files[file].replace('color: vec3f,', 'color: vec4f,'); },
    ];
    for (const [index, mutate] of mutations.entries()) {
      const changed = plain(original);
      mutate(changed);
      assert.throws(() => api.splitLocalEmitterStages(changed, kind), undefined, `${kind} drift case ${index}`);
    }
  }
});

// Execute the actual leaf branch source with scalar lighting stand-ins. This
// checks ownership/control flow and F32 stage boundaries, not WGSL arithmetic.
function leafCPU(source, kind, shade, calls) {
  const name = `${kind}LightLeaf`;
  const text = range(source, name).text
    .replace(/^fn \w+\([^]*?\) -> vec3f/, `function ${name}(leaf, waterMode)`)
    .replace(/\bvar\b/g, 'let');
  return vm.runInNewContext(text + `\n${name}`, {
    WATER_SEC_SKY: 1, WATER_SEC_OPAQUE: 2, f32: Math.fround, vec3f: x => x,
    select: (a, b, condition) => condition ? b : a, u: { flags1: { z: 0.75 } },
    ...Object.fromEntries(['shadeLocalInternal', 'shadeLocalBaseInternal', 'shadeLocalHeadlampInternal', 'shadeLocalLineInternal']
      .map(name => [name, (...args) => { calls.push([name, args[3], args[4]]); return shade(name, ...args); }])),
  });
}

for (const kind of ['direct', 'specular']) {
  test(`${kind}: source-executed leaf branch controls retain prior color and shadow flags`, () => {
    const { original } = graphs.find(g => g.kind === kind && g.original.manifest.primaryWater !== false);
    const result = api.splitLocalEmitterStages(original, kind);
    const calls = [];
    const shade = (name, ro, rd, hit, main, player, prior) => {
      const base = hit.emission > 0.001 ? Math.fround(hit.color * hit.emission) : Math.fround(16777216);
      if (name === 'shadeLocalBaseInternal') return base;
      if (name === 'shadeLocalHeadlampInternal') return hit.emission > 0.001 ? prior : Math.fround(prior + 1);
      if (name === 'shadeLocalLineInternal') return hit.emission > 0.001 ? prior : Math.fround(prior - 16777216);
      return hit.emission > 0.001 ? base : Math.fround(Math.fround(base + 1) - 16777216);
    };
    const originalLeaf = leafCPU(original.files[`${kind}-lighting.wgsl`], kind, shade, calls);
    const stages = ['lighting', 'headlamp-lighting', 'line-lighting']
      .map(stage => leafCPU(result.files[`${kind}-${stage}.wgsl`], kind, shade, calls));
    for (const waterMode of [false, true]) {
      for (const status of [-1, 1, 2, NaN]) {
        for (const t of [-1, 0, 1, NaN]) {
          for (const useShaded of [0, 1, NaN]) {
            for (const emission of [0, 2]) {
              const leaf = { ro: 0, rd: 1, hit: { t, color: 3, emission, isGravityBody: 1 },
                useShaded, useApprox: 0, status, color: NaN };
              calls.length = 0;
              const expected = originalLeaf(leaf, waterMode);
              const flags = calls.map(call => call.slice(1));
              calls.length = 0;
              for (const stage of stages) leaf.color = stage(leaf, waterMode);
              assert.equal(leaf.color, expected);
              assert.deepEqual(calls.map(call => call.slice(1)), [...flags, ...flags, ...flags]);
              if (flags.length) assert.deepEqual(calls.map(call => call[0]),
                ['shadeLocalBaseInternal', 'shadeLocalHeadlampInternal', 'shadeLocalLineInternal']);
            }
          }
        }
      }
    }
    // Witness: reassociating the same contributions changes this F32 result.
    assert.equal(Math.fround(Math.fround(16777216 + 1) - 16777216), 0);
    assert.equal(Math.fround(16777216 + Math.fround(1 - 16777216)), 1);
  });
}
