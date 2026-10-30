import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { applyDirectionalShadowFunnel, DIRECTIONAL_SHADOW_FUNNEL_WGSL } from '../tools/candidates/directional-shadow-funnel.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const FILE = 'specular-solar-lighting.wgsl';
const oracleTest = readFileSync(new URL('./directional-shadow-funnel.test.mjs', import.meta.url), 'utf8');
const captured = oracleTest.match(/const ORIGINAL = `([\s\S]*?)`;/);
assert.ok(captured, 'independent original WGSL capture must remain available');
const original = captured[1].trim();
const { builder, manifest, ray } = await loadRayTransport('specular');
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false };
function fixture(options = {}) {
  const current = manifest.buildSpecularTransportWGSL(ray, { ...params, ...options });
  const found = range(current.files[FILE], 'directionalShadow');
  assert.equal(found.text, original, 'registered source must remain the independent original');
  const source = current.files[FILE];
  const graph = Object.freeze({ ...current, extra: Object.freeze({ marker: 7 }),
    files: Object.freeze({ ...current.files, [FILE]: source }) });
  return { graph, current, source };
}

test('registered shader generator is locked to the independent original; candidate stays tools-only', () => {
  const context = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-shadow-directional.js', import.meta.url), 'utf8'), context);
  assert.equal(context.window.EngineShaderChunks.webgpuRay.createRayShadowDirectionalWGSL().trim(), original);
  assert.notEqual(original, DIRECTIONAL_SHADOW_FUNNEL_WGSL);
  assert.equal((original.match(/intersectGravityBody\(/g) || []).length, 2);
  assert.equal((DIRECTIONAL_SHADOW_FUNNEL_WGSL.match(/intersectGravityBody\(/g) || []).length, 1);
});

test('pure transform replaces only the original function and preserves every other file and manifest identity', () => {
  const { graph, source } = fixture();
  const before = JSON.stringify(graph), found = range(source, 'directionalShadow');
  const result = applyDirectionalShadowFunnel(graph, range);
  assert.notEqual(result, graph); assert.notEqual(result.files, graph.files);
  assert.equal(result.manifest, graph.manifest); assert.equal(result.extra, graph.extra);
  assert.deepEqual(Reflect.ownKeys(result), Reflect.ownKeys(graph));
  assert.deepEqual(Reflect.ownKeys(result.files), Reflect.ownKeys(graph.files));
  for (const name of Object.keys(graph.files)) {
    if (name !== FILE) assert.equal(result.files[name], graph.files[name]);
  }
  assert.equal(result.files[FILE], source.slice(0, found.start) + DIRECTIONAL_SHADOW_FUNNEL_WGSL + source.slice(found.end));
  assert.equal(JSON.stringify(graph), before);
  assert.deepEqual(applyDirectionalShadowFunnel(graph, range), result, 'same original input is deterministic');
});

test('source drift anywhere in the original function, duplicate/missing function and double application fail closed', () => {
  const { graph } = fixture();
  const withSource = source => ({ ...graph, files: { ...graph.files, [FILE]: source } });
  for (const [from, to] of [['0.025', '0.026'], ['sampleCount = 10', 'sampleCount = 9'],
    ['if (h.t > 0.015)', 'if (h.t >= 0.015)'], ['receiverIsGravityBody < 0.5', 'receiverIsGravityBody <= 0.5'],
    ['clamp(visibility, 0.0, 1.0)', 'clamp(visibility, 0.0, 0.9)']]) {
    assert.ok(original.includes(from));
    assert.throws(() => applyDirectionalShadowFunnel(withSource(graph.files[FILE].replace(original, original.replace(from, to))), range), /Unexpected/);
  }
  assert.throws(() => applyDirectionalShadowFunnel(withSource(graph.files[FILE] + '\n' + original), range), /Expected one/);
  assert.throws(() => applyDirectionalShadowFunnel(withSource(graph.files[FILE].replace(original, '')), range), /Expected one/);
  assert.throws(() => applyDirectionalShadowFunnel(applyDirectionalShadowFunnel(graph, range), range), /already applied/);
});

test('argument/range guards reject malformed inputs, and CRLF original text retains untouched surroundings', () => {
  const { graph } = fixture();
  for (const input of [null, {}, { files: {} }, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyDirectionalShadowFunnel(input, range), /Specular solar/);
  }
  assert.throws(() => applyDirectionalShadowFunnel(graph), /functionRange/);
  const found = range(graph.files[FILE], 'directionalShadow');
  for (const invalid of [null, { ...found, start: -1 }, { ...found, end: Infinity }, { ...found, text: original + ' ' }]) {
    assert.throws(() => applyDirectionalShadowFunnel(graph, () => invalid), /Invalid/);
  }
  const source = graph.files[FILE].replace(/\n/g, '\r\n');
  const crlf = { ...graph, files: { ...graph.files, [FILE]: source } };
  const old = range(source, 'directionalShadow');
  assert.equal(applyDirectionalShadowFunnel(crlf, range).files[FILE],
    source.slice(0, old.start) + DIRECTIONAL_SHADOW_FUNNEL_WGSL + source.slice(old.end));
});

test('module is self-contained browser-safe JavaScript without imports, filesystem or host APIs', async () => {
  const source = readFileSync(new URL('../tools/candidates/directional-shadow-funnel.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s|\brequire\s*\(|\b(?:process|Buffer|window|document|fetch)\b/);
  const browserModule = await import('data:text/javascript,' + encodeURIComponent(source));
  const { graph } = fixture();
  assert.deepEqual(browserModule.applyDirectionalShadowFunnel(graph, range), applyDirectionalShadowFunnel(graph, range));
});

const localValidator = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(localValidator) ? localValidator : null);
test('transformed actual Specular solar sources validate with Naga across dry/wet and clear/cloud profiles', {
  skip: !validator,
}, () => {
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const { graph } = fixture({ primaryWater, cloudTransport });
    const source = applyDirectionalShadowFunnel(graph, range).files[FILE];
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
