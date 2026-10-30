import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { instrumentSpecularTraversalGraph, summarizeSpecularTraversal } from '../tools/candidates/specular-traversal-diagnostics.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const before = JSON.stringify(graph);
const diagnostic = instrumentSpecularTraversalGraph(graph, builder.functionRange);
const fn = (source, name) => builder.functionRange(source, name).text;
const original = graph.files['specular-expand.wgsl'];
const expanded = diagnostic.files['specular-expand.wgsl'];

test('pure module changes only Expand and Compose; original graph and manifest/ABI stay intact', () => {
  assert.equal(JSON.stringify(graph), before);
  assert.equal(diagnostic.manifest, graph.manifest);
  assert.deepEqual(instrumentSpecularTraversalGraph(graph).files, diagnostic.files);
  assert.deepEqual(Object.keys(graph.files), Object.keys(diagnostic.files));
  for (const [file, source] of Object.entries(graph.files)) {
    if (!['specular-expand.wgsl', 'specular-compose.wgsl'].includes(file)) assert.equal(diagnostic.files[file], source);
  }
  const cleanSolver = fn(expanded, 'intersectGlobalReliefDistance')
    .replace('\n    specularTraversalSteps += 1u;', '')
    .replace('\n  specularTraversalExhausted = 1u;', '');
  assert.equal(cleanSolver, fn(original, 'intersectGlobalReliefDistance'));
  const cleanMain = fn(expanded, 'specularMain').replace(
    '\n  specularStageRecords[recordIndex].pad = f32(specularTraversalSteps + 2048u * specularTraversalExhausted);', '');
  assert.equal(cleanMain, fn(original, 'specularMain'));
  assert.match(fn(expanded, 'specularMain'), /\.leaf = leaf;\n  specularStageRecords\[recordIndex\]\.pad/);
  for (const name of ['intersectGravityBodyHit', 'traceOpaqueSceneResult', 'traceScene', 'traceSceneResult']) {
    assert.equal(fn(expanded, name), fn(original, name));
  }
  const pure = readFileSync(new URL('../tools/candidates/specular-traversal-diagnostics.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(pure, /\bimport\b|\bfetch\s*\(|\bwindow\b|\bdocument\b/);
});

test('wet/worldless/non-global, altered budgets/layout/functions and reinstrumentation fail closed', () => {
  for (const changes of [{ primaryWater: true }, { globalRelief: false }, { worldGeometry: false }]) {
    const other = manifest.buildSpecularTransportWGSL(ray, { ...params, ...changes });
    assert.throws(() => instrumentSpecularTraversalGraph(other));
  }
  assert.throws(() => instrumentSpecularTraversalGraph(diagnostic), /uninstrumented/);
  const corrupt = (file, from, to) => ({ ...graph, files: { ...graph.files, [file]: graph.files[file].replace(from, to) } });
  for (const [file, from, to] of [
    ['specular-expand.wgsl', 'i32 = 192;', 'i32 = 193;'],
    ['specular-expand.wgsl', 'let tExit = min(maxT, shell.y);', 'let tExit = maxT;'],
    ['specular-compose.wgsl', 'var color = lit;', 'var color = vec3f(0.0);'],
    ['specular-prepare.wgsl', 'continuation.pad;', '0.0;'],
  ]) assert.throws(() => instrumentSpecularTraversalGraph(corrupt(file, from, to)), /drift/);
  const altered = structuredClone(graph);
  altered.manifest.layouts.SpecularCompactPixel.members.find(v => v.name === 'pad').offset = 8;
  assert.throws(() => instrumentSpecularTraversalGraph(altered), /ABI/);
});

function runSolver(source, { field = () => 1, version = 3, enabled = true, shell = [0, 100], rd = 1, cap = .001 } = {}) {
  const samples = [];
  const env = {
    specularTraversalSteps: 0, specularTraversalExhausted: 0,
    globalReliefEnabled: () => enabled, uGravityBodyRadius: () => 100000,
    globalRelief: [version, 1, 2, 2, 0, 100, 1],
    intersectGravityBodyShellRange: () => ({ x: shell[0], y: shell[1] }),
    uCamPos: () => 0, uBodyCenter: () => -1, uCameraHeight: () => 0,
    normalize: () => 1, cross: () => 0, length: Math.abs,
    min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt,
    clamp: (x, a, b) => Math.max(a, Math.min(b, x)), select: (a, b, c) => c ? b : a,
    GLOBAL_RELIEF_MAX_STEPS: 192, GLOBAL_RELIEF_OVERRELAX: 1.5,
    globalReliefTraceSample: p => { samples.push(p); return { x: field(p), y: 1, z: cap, w: 0 }; },
  };
  const text = fn(source, 'intersectGlobalReliefDistance');
  const block = text.slice(text.indexOf('{')).replace(/\b(var|let) (\w+): (f32|i32|bool)/g, '$1 $2')
    .replace(/\b(\d+)u\b/g, '$1');
  const root = new Function('env', 'ro', 'rd', 'minT', 'maxT', `with(env) ${block}`)(env, 0, rd, .01, 1e12);
  return { root, samples, steps: env.specularTraversalSteps, exhausted: env.specularTraversalExhausted };
}

test('actual scalar solver preserves every sample/root; only true budget fallthrough sets exhausted', () => {
  const cases = [
    { enabled: false }, { shell: [-2, -1] }, { rd: 0 }, { field: () => .01 },
    { field: t => 1 - t, cap: 1e30 }, { field: t => 1 - 2 * t, cap: 1e30 },
    { shell: [0, .012] }, { version: 1 }, { version: 3 }, { version: 4 },
  ];
  for (const config of cases) {
    const baseline = runSolver(original, config), actual = runSolver(expanded, config);
    assert.equal(actual.root, baseline.root);
    assert.deepEqual(actual.samples, baseline.samples);
    assert.equal(actual.steps, Math.max(0, actual.samples.length - 1));
    const fallsThrough = Object.keys(config).length === 1 && 'version' in config;
    assert.equal(actual.exhausted, Number(fallsThrough));
    if (fallsThrough) assert.equal(actual.steps, config.version === 1 ? 192 : 1024);
  }
});

function compose(record, alpha = 17.25, passThrough = false) {
  const source = fn(diagnostic.files['specular-compose.wgsl'], 'specularMain');
  const start = source.indexOf('  var color =');
  const block = source.slice(start, source.lastIndexOf('}'));
  let stored;
  record.usePassThrough = Number(passThrough);
  const env = { specularStageRecords: [record], recordIndex: 0, pixel: 0, fxTemp: 0, fxScratch: 0,
    hit: { t: alpha }, textureLoad: () => ({ a: alpha + 1 }),
    unpackAtmosphereDistance: a => a, packAtmosphereDistance: a => a,
    u32: Math.trunc, f32: Math.fround,
    select: (a, b, c) => c ? b : a,
    vec3f: (...v) => v.length === 1 ? [v[0], v[0], v[0]] : v,
    vec4f: (rgb, a) => [...rgb, a], textureStore: (texture, pixel, v) => { stored = v; } };
  // Integer division is WGSL u32 division; all other expressions stay canonical.
  new Function('env', `with(env) { ${block.replace('packed / 2048u', 'Math.floor(packed / 2048)')
    .replace(/\b(\d+)u\b/g, '$1')} }`)(env);
  return stored;
}

test('packed endpoints and codes decode exactly, alpha unchanged and inactive leaf/base reads guarded', () => {
  for (const steps of [0, 1, 7, 8, 31, 32, 127, 128, 192, 511, 512, 1023, 1024])
    for (const exhausted of [0, 1]) for (const body of [false, true]) {
      const pad = Math.fround(steps + 2048 * exhausted);
      assert.equal(pad, steps + 2048 * exhausted);
      const result = compose({ isSpecular: 1, base: { applyReflection: 1 }, pad,
        leaf: { hit: { t: 4, isGravityBody: Number(body) } } });
      assert.deepEqual(result, [steps / 1024, exhausted, body ? 3 : 1, 17.25]);
    }
  const poison = () => { throw Error('stale continuation read'); };
  const inactive = { isSpecular: 0, get base() { return poison(); }, get leaf() { return poison(); }, get pad() { return poison(); } };
  assert.deepEqual(compose(inactive), [0, 0, 0, 17.25]);
  assert.deepEqual(compose(inactive, 3, true), [0, 0, 0, 4]);
  assert.deepEqual(compose({ isSpecular: 1, base: { applyReflection: 0 },
    get leaf() { return poison(); }, get pad() { return poison(); } }), [0, 0, 0, 17.25]);
});

function encodeHalf(value) {
  if (value === 0) return 0;
  if (value === Infinity) return 0x7c00;
  if (Number.isNaN(value)) return 0x7e00;
  const exponent = Math.floor(Math.log2(value));
  return ((exponent + 15) << 10) | Math.round((value / 2 ** exponent - 1) * 1024);
}
function capture(pixels, width = pixels.length, height = 1, pitch = 256) {
  const data = new Uint16Array(pitch * height / 2);
  data.fill(0x7e00); // Padding must never be parsed as pixels.
  for (let i = 0; i < pixels.length; i++) {
    const at = Math.floor(i / width) * pitch / 2 + i % width * 4;
    const [steps, exhausted, code] = pixels[i];
    data.set([encodeHalf(steps / 1024), encodeHalf(exhausted), encodeHalf(code), 0x7c00], at);
  }
  return data;
}

test('row-padded rgba16float captures produce exact eligible bins/counts and ignore alpha/padding', () => {
  const values = [0, 1, 7, 8, 31, 32, 127, 128, 511, 512, 1023, 1024, 192];
  const pixels = values.map((n, i) => [n, Number(n === 192 || n === 1024), i % 2 ? 3 : 1]);
  pixels.push([0, 0, 0]);
  const data = capture(pixels, 7, 2);
  const report = summarizeSpecularTraversal(data, 7, 2, 256);
  const sum = values.reduce((a, b) => a + b, 0);
  assert.deepEqual(report, { total: 14, eligible: 13, bodyHit: 6, exhausted: 2, steps: sum,
    max: 1024, mean: sum / 13,
    bins: { '0': 1, '1..7': 2, '8..31': 2, '32..127': 2, '128..511': 3, '512..1023': 2, '1024': 1 } });
  assert.equal(summarizeSpecularTraversal(capture([[0, 0, 0]]), 1, 1, 256).mean, 0);
  const offset = new Uint16Array(data.length + 16); offset.set(data, 8);
  assert.deepEqual(summarizeSpecularTraversal(offset.subarray(8, 8 + data.length), 7, 2, 256), report);
});

test('invalid pixel values, codes, pitch, dimensions, truncation and oversized capture reject', () => {
  for (const pixel of [[.5, 0, 1], [1025, 0, 1], [Infinity, 0, 1], [NaN, 0, 1],
    [0, .5, 1], [0, 0, 2], [1, 0, 0], [0, 1, 0], [1, 1, 1]]) {
    assert.throws(() => summarizeSpecularTraversal(capture([pixel]), 1, 1, 256), /invalid/);
  }
  const valid = capture([[0, 0, 0]]);
  for (const args of [[valid, 0, 1, 256], [valid, 1.5, 1, 256], [valid, 33, 1, 256],
    [valid, 1, 1, 8], [valid.subarray(1), 1, 1, 256], [new Float32Array(64), 1, 1, 256],
    [valid, 1, 131073, 256], [valid, 1, 1, Number.MAX_SAFE_INTEGER]]) {
    assert.throws(() => summarizeSpecularTraversal(...args), /shape/);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('actual instrumented Expand and Compose modules pass Naga (not GPU validation)', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR executable unavailable' : false,
}, () => {
  for (const file of ['specular-expand.wgsl', 'specular-compose.wgsl']) {
    const result = spawnSync(validator, [], { input: diagnostic.files[file], encoding: 'utf8',
      windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${file}: ${result.stdout}${result.stderr}`);
  }
});
