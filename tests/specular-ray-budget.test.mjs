import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createSpecularRayBudget, packSpecularRayBudgetPhase } from '../shaders/webgpu/specular-ray-budget.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const stages = ['prepare', 'expand', 'lighting', 'solar-lighting', 'compose'];
const build = options => manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, ...options });
const graph = build({ primaryWater: false });
const original = JSON.stringify(graph);
const source = stage => graph.files[`specular-${stage}.wgsl`];
const transform = (stage, code = source(stage), primaryWater = false) => createSpecularRayBudget({ code, stage, primaryWater });
const fn = (code, name) => builder.functionRange(code, name).text;
const results = Object.fromEntries(stages.map(stage => [stage, transform(stage)]));
const coarseGuard = `if (specularRayBudgetPhase.x == 1u) {
    if (any(specularRayBudgetLocal % 2u != vec2u(0u))) { return; }
    if (any(specularRayBudgetLocal >= textureDimensions(specularRayBudgetRepair))) { return; }
    if (textureLoad(specularRayBudgetRepair, vec2i(specularRayBudgetLocal), 0).x != 0u) { return; }
  }`;

test('pure opt-in extension preserves the original real pruned graph and default graph', () => {
  const full = JSON.stringify(build({}));
  for (const stage of stages) {
    const result = results[stage];
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.abi));
    assert.equal(result.abi.uniformBytes, 16);
    assert.match(result.code, /@group\(3\) @binding\(0\) var<uniform> \w+: vec4u;/);
    assert.match(result.code, /@group\(3\) @binding\(1\) var \w+: texture_2d<u32>;/);
    assert.match(result.code, /@group\(3\) @binding\(2\) var \w+: texture_2d<f32>;/);
    assert.ok(result.code.length - source(stage).length < 2100, stage);
  }
  assert.equal(JSON.stringify(graph), original);
  assert.equal(JSON.stringify(build({ primaryWater: false })), original);
  assert.equal(JSON.stringify(build({})), full);
  assert.doesNotMatch(full, /specularRayBudget/);
});

test('prepare filters phase1 only; phase0, phase2 and unknown retain the full canonical preparation', () => {
  const main = fn(results.prepare.code, 'specularMain');
  const insertion = `\n  let specularRayBudgetLocal = gid.xy + glassTile.origin;
  ${coarseGuard}`;
  assert.ok(main.includes(insertion));
  assert.equal(main.replace(insertion, ''), fn(source('prepare'), 'specularMain'));
  assert.doesNotMatch(main, /CanReuse|Reconstructed|Phase.x == [02]u|Phase.x !=|Phase.x >|Phase.x </);
  const start = main.indexOf(coarseGuard), end = start + coarseGuard.length;
  assert.ok(start > main.indexOf('arrayLength(&specularStageRecords)'));
  for (const load of ['loadPrimaryHit', 'textureLoad(litColor', 'specularStagePrepare(', 'specularStageRecords[recordIndex]'])
    assert.ok(main.indexOf(load) > end, load);
  assert.doesNotMatch(main.slice(0, start), /textureLoad|loadPrimaryHit|specularStageRecords\[/);
  // Every full-rate preparation store remains after the phase1-only early exits.
  const suffix = main.slice(end);
  for (const field of ['isSpecular', 'usePassThrough', 'atmosphereDist', 'pad', 'base'])
    assert.ok(suffix.includes(`specularStageRecords[recordIndex].${field} = continuation.${field};`), field);
});

test('all original trace, shade, mix and other helper function bytes remain identical', () => {
  for (const stage of stages) {
    const input = source(stage), output = results[stage].code;
    for (const [, name] of input.matchAll(/\bfn (\w+)\s*\(/g)) {
      if (name !== 'specularMain') assert.equal(fn(output, name), fn(input, name), `${stage}: ${name}`);
    }
  }
});

test('trace stages guard view-local even/even anchors and unsafe-only repair before any record/leaf loads', () => {
  for (const stage of stages.slice(0, 4)) {
    const main = fn(results[stage].code, 'specularMain');
    const guard = 'if (specularRayBudgetPhase.x == 2u && specularRayBudgetCanReuse(specularRayBudgetLocal)) { return; }';
    assert.match(main, /let specularRayBudgetLocal = gid.xy \+ glassTile.origin;/);
    assert.ok(main.includes(coarseGuard));
    if (stage !== 'prepare') assert.ok(main.indexOf('arrayLength(&specularStageRecords)') < main.indexOf(guard));
    const prefix = main.slice(0, main.indexOf(coarseGuard) + coarseGuard.length);
    assert.doesNotMatch(prefix.replace(coarseGuard, ''), /traceScene|textureLoad|loadPrimaryHit|specularStageRecords\[/);
    const restored = main.replace(`\n  let specularRayBudgetLocal = gid.xy + glassTile.origin;
  ${coarseGuard}${stage === 'prepare' ? '' : `\n  ${guard}`}`, '');
    assert.equal(restored, fn(source(stage), 'specularMain'));
    assert.doesNotMatch(main, /Phase.x !=|Phase.x >|Phase.x </);
  }
});

test('phase1 skips odd, out-of-bounds or nonzero eligibility without consulting reconstructed radiance', () => {
  for (const stage of stages.slice(0, 4)) {
    const main = fn(results[stage].code, 'specularMain');
    const coarse = main.indexOf(coarseGuard);
    assert.ok(coarse >= 0);
    const eligible = main.slice(coarse, coarse + coarseGuard.length);
    assert.doesNotMatch(eligible, /Reconstructed|rad\.|textureSample/);
    assert.ok(eligible.indexOf('textureDimensions') < eligible.indexOf('textureLoad'));
    assert.ok(coarse > main.indexOf('arrayLength(&specularStageRecords)'));
    assert.ok(coarse < main.indexOf('specularStageRecords[recordIndex]'));
    assert.match(main.slice(coarse), /\) \{ return; \}/);
    if (stage !== 'prepare') assert.match(main, /Phase.x == 2u && specularRayBudgetCanReuse\(specularRayBudgetLocal\)/);
  }
});

test('reuse requires in-bounds mask and radiance, zero repair, exact validity and finite bounded HDR', () => {
  const safe = fn(results.compose.code, 'specularRayBudgetCanReuse');
  for (const texture of ['Repair', 'Reconstructed']) {
    assert.match(safe, new RegExp(`local >= textureDimensions\\(specularRayBudget${texture}\\)`));
  }
  assert.ok(safe.indexOf('return false;') < safe.indexOf('textureLoad'));
  assert.match(safe, /textureLoad\(specularRayBudgetRepair, vec2i\(local\), 0\).r != 0u/);
  assert.match(safe, /rad.a == 1.0 && all\(abs\(rad\) < vec4f\(1e20\)\)/);
  assert.doesNotMatch(safe, /textureSample|clamp|primary|mix\(/);
});

test('compose phase1 has no output; phase2 changes only active local leaf color before canonical mixing', () => {
  const main = fn(results.compose.code, 'specularMain');
  const early = 'if (specularRayBudgetPhase.x == 1u) { return; }';
  assert.ok(main.indexOf(early) < main.indexOf('loadPrimaryHit'));
  assert.ok(main.indexOf(early) < main.indexOf('textureLoad'));
  assert.ok(main.indexOf(early) < main.indexOf('textureStore'));
  assert.match(main, /Phase.x == 2u && specularRayBudgetRecord.isSpecular > 0.5\s+&& specularRayBudgetRecord.base.applyReflection > 0.5/);
  assert.match(main, /specularRayBudgetRecord.leaf.color = textureLoad\(specularRayBudgetReconstructed, vec2i\(gid.xy \+ glassTile.origin\), 0\).rgb;/);
  assert.match(main, /color = specularCompactMix\(specularRayBudgetRecord\);/);
  const restored = main.replace(`\n  ${early}`, '').replace(/var specularRayBudgetRecord = specularStageRecords\[recordIndex\];[\s\S]*?color = specularCompactMix\(specularRayBudgetRecord\);/,
    'color = specularCompactMix(specularStageRecords[recordIndex]);');
  assert.equal(restored, fn(source('compose'), 'specularMain'));
  assert.match(main, /textureStore\(fxTemp, pixel, vec4f\(color, packAtmosphereDistance\(atmosphereDist\)\)\);/);
  assert.equal((main.match(/\.leaf.color =/g) || []).length, 1);
  assert.doesNotMatch(main, /primaryRGB|\.a =|\.baseColor =|specularStageRecords\[recordIndex\](?:\.\w+)*\s*=/);
});

test('phase packing is isolated 16-byte little endian and rejects all unsupported values', () => {
  for (const phase of [0, 1, 2]) {
    const bytes = packSpecularRayBudgetPhase(phase);
    assert.deepEqual([...bytes], [phase, ...Array(15).fill(0)]);
    assert.equal(new DataView(bytes.buffer).getUint32(0, true), phase);
    bytes.fill(255);
    assert.equal(packSpecularRayBudgetPhase(phase)[0], phase);
  }
  for (const bad of [undefined, null, false, true, '1', -1, 3, 1.5, NaN, Infinity, {}, []])
    assert.throws(() => packSpecularRayBudgetPhase(bad), RangeError);
});

test('reject malformed, wet, untiled, noncompact and drifted policies before transformation', () => {
  for (const bad of [undefined, null, {}, { code: '', stage: 'prepare', primaryWater: false }])
    assert.throws(() => createSpecularRayBudget(bad), TypeError);
  for (const primaryWater of [undefined, null, true, 0, 'false'])
    assert.throws(() => createSpecularRayBudget({ code: source('prepare'), stage: 'prepare', primaryWater }), TypeError);
  for (const stage of ['', 'solar', 'specular-compose.wgsl', null])
    assert.throws(() => createSpecularRayBudget({ code: source('prepare'), stage, primaryWater: false }), TypeError);
  const code = source('compose');
  for (const [before, after] of [
    ['origin: vec2u', 'origin: vec3u'], ['leaf: SpecularContinuationLeaf', 'leaf: vec4f'],
    ['applyReflection: f32', 'renamedApplyReflection: f32'],
    ['color: vec3f', 'renamedColor: vec3f'],
    ['if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }', ''],
    ['var color = pixel.leaf.color;', 'var color = pixel.leaf.color * 0.5;'],
    ['color = attenuatePrimaryWater(base.reflOrigin, pixel.leaf.hit, color);', 'color = color;'],
    ['return attenuatePrimaryWater(base.camPos, base.primaryHit, color);', 'return color;'],
    ['color = specularCompactMix(specularStageRecords[recordIndex]);', 'color = vec3f(0);'],
  ]) {
    assert.ok(code.includes(before));
    assert.throws(() => transform('compose', code.replace(before, after)), TypeError);
  }
  assert.throws(() => transform('prepare', build({ primaryWater: true }).files['specular-prepare.wgsl']), TypeError);
  for (const stage of ['prepare', 'expand']) {
    const premature = source(stage).replace('let pixel = glassTilePixel(gid);',
      'let pixel = glassTilePixel(gid); let forbidden = specularStageRecords[0];');
    assert.throws(() => transform(stage, premature), /loads before/);
  }
});

test('reserved bindings reject collisions in either attribute order; identifier collisions get private names', () => {
  for (const binding of [0, 1, 2]) for (const attributes of [
    `@group(3) @binding(${binding})`, `@binding( ${binding} ) @group( 3 )`,
    `@group(3u) @binding(${binding}u)`,
  ]) assert.throws(() => transform('expand', `${source('expand')}\n${attributes} var<uniform> other: vec4u;`), /binding collision/);
  const input = source('expand') + '\nconst specularRayBudgetPhase = 7u;';
  const result = transform('expand', input);
  assert.match(result.code, /var<uniform> specularRayBudget1_Phase: vec4u/);
  assert.match(result.code, /const specularRayBudgetPhase = 7u;/);
  assert.throws(() => transform('expand', results.expand.code), /binding collision/);
});

const validator = process.env.AIR_WGSL_VALIDATE
  || fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
test('all five transformed real pruned production modules validate through actual Naga', {
  skip: !existsSync(validator),
}, t => {
  t.diagnostic(`Validator: ${validator}`);
  for (const stage of stages) {
    const checked = spawnSync(validator, [], { input: results[stage].code,
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, `${stage}: ${checked.stdout}${checked.stderr}`);
    t.diagnostic(`${stage}: Naga PASS`);
  }
});
