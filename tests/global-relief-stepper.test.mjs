import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createGlobalReliefStepper as create,
  redirectGlobalReliefStepperCalls as redirect } from '../tools/global-relief-stepper.mjs';
import { steppedSpecularCapture } from '../tools/specular-stepper-capture.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const rootName = 'intersectGlobalReliefDistance';
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
const variants = [
  ['full', {}],
  ['single', { reliefSourceCapability: 'single-point-v3' }],
  ['fused', { reliefSourceCapability: 'single-point-v3', pointSampleFusion: true }],
].map(([name, options]) => [name,
  manifest.buildSpecularTransportWGSL(ray, { ...params, ...options }).files['specular-expand.wgsl']]);
const source = variants[0][1];
const root = range(source, rootName).text;
const output = create(source, range);
const fn = (s, name) => range(s, name).text;
const body = text => text.slice(text.indexOf('{') + 1, -1);
const compact = text => text.replace(/\s+/g, '');
const mutate = (before, after) => {
  assert.ok(root.includes(before), `Mutation anchor: ${before}`);
  return source.replace(root, root.replace(before, after));
};
const fields = ['miss', 'ro', 'rd', 'tEnter', 'tExit', 'rdLen', 'tangentSpeed',
  'stepLimit', 't', 'trace', 'f', 'retryConservative'];

test('full/single/fused actual Specular sources stay an exact byte prefix; no root call-site rewiring', () => {
  assert.equal(new Set(variants.map(([, s]) => s)).size, 3);
  for (const [name, s] of variants) {
    const generated = create(s, range);
    assert.equal(generated.slice(0, s.length), s, name);
    assert.equal(fn(generated, rootName), fn(s, rootName), name);
    for (const helper of ['initGlobalReliefStepper', 'advanceGlobalReliefStepper', 'intersectGlobalReliefStepped']) {
      assert.ok(fn(generated, helper), `${name}: ${helper}`);
    }
    for (const field of fields) assert.match(generated.slice(s.length), new RegExp(`\\b${field}:`));
    assert.match(fn(generated, 'advanceGlobalReliefStepper'), /state: ptr<function, GlobalReliefStepperState>/);
    assert.match(fn(generated, 'intersectGlobalReliefStepped'), /advanceGlobalReliefStepper\(&state\)/);
  }
});

test('generated phases preserve actual initializer and canonical body arithmetic', () => {
  const init = fn(output, 'initGlobalReliefStepper');
  const advance = fn(output, 'advanceGlobalReliefStepper');
  for (const expression of [
    'intersectGravityBodyShellRange(ro, rd, R + maxH)',
    'normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos()',
    'min(rdLen, length(cross(bodyRayOrigin, rd)) / (R + globalRelief[4]))',
    'select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0)',
    'globalReliefTraceSample(ro + rd * t, rd, tangentSpeed)',
  ]) {
    assert.ok(root.includes(expression));
    const expected = expression.replace(/\b\w+\b/g, word => fields.includes(word) ? `state.${word}` : word);
    assert.ok(compact(init).includes(compact(expected)), expression);
  }
  for (const expression of [
    'min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed)',
    'min(abs(f) / rate * factor, trace.z / rdLen)',
    'abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001',
    't - f * (tNext - t) / denom', 'clamp(tHit, tEnter, tExit)',
  ]) {
    assert.ok(root.includes(expression));
    const expected = expression.replace(/\b\w+\b/g, word => fields.includes(word) ? `(*state).${word}` : word);
    assert.ok(compact(advance).includes(compact(expected)), expression);
  }
  assert.doesNotMatch(advance, /\b(?:for|while|loop|continue)\b/);
  assert.equal((advance.match(/globalReliefTraceSample\(/g) || []).length, 1);
  assert.equal((init.match(/globalReliefTraceSample\(/g) || []).length, 1);
});

test('changed physical constants and body expressions propagate rather than use a maintained formula', () => {
  for (const [before, after, helper] of [
    ['R + maxH', 'R + maxH * 1.125', 'initGlobalReliefStepper'],
    ['max(0.05, abs(t)', 'max(0.071, abs(t)', 'initGlobalReliefStepper'],
    ['* 1.00001', '* 1.00037', 'advanceGlobalReliefStepper'],
    ['abs(denom) > 1.0e-30', 'abs(denom) > 2.0e-29', 'advanceGlobalReliefStepper'],
    ['t - f * (tNext - t) / denom', 't - f * (tNext - t) / (denom * 1.125)', 'advanceGlobalReliefStepper'],
  ]) {
    const changed = mutate(before, after), generated = create(changed, range);
    assert.equal(generated.slice(0, changed.length), changed);
    assert.notEqual(fn(generated, helper), fn(output, helper), before);
    const expected = after.replace(/\b\w+\b/g, word => fields.includes(word)
      ? `${helper.startsWith('init') ? 'state' : '(*state)'}.${word}` : word);
    assert.ok(compact(fn(generated, helper)).includes(compact(expected)), before);
  }
});

// Execute the actual WGSL statements as scalar JS, not a second ray solver.
// Vector geometry, f32 rounding and backend behavior remain coordinator GPU gates.
function executable(text, context, args) {
  const js = body(text).replace(/\(\*state\)/g, 'state').replace(/&state\b/g, 'state')
    .replace(/\b(\d+)u\b/g, '$1')
    .replace('var state: GlobalReliefStepperState;', 'var state = { iteration: 0, done: 0, result: 0 };')
    .replace(/\bloop\s*\{/g, 'while (true) {');
  return new Function(...Object.keys(context), ...args, js).bind(null, ...Object.values(context));
}
function harness(s, { version = 1, field = () => 1, rate = 1, exit = 1e9, enabled = true, radius = 6371000 } = {}) {
  let calls = 0;
  const maxSteps = Number(s.match(/GLOBAL_RELIEF_MAX_STEPS: i32 = (\d+)/)[1]);
  const context = {
    GLOBAL_RELIEF_MAX_STEPS: maxSteps, GLOBAL_RELIEF_OVERRELAX: 1.5,
    globalRelief: [version, 1, 2, 2, -12000, 10000],
    globalReliefEnabled: () => enabled, uGravityBodyRadius: () => radius,
    intersectGravityBodyShellRange: () => ({ x: 0, y: exit }),
    globalReliefTraceSample: t => { calls++; return { x: field(t, calls), y: rate, z: 1e30, w: 0 }; },
    min: Math.min, max: Math.max, abs: Math.abs, length: Math.abs,
    sqrt: Math.sqrt, normalize: x => x, cross: () => 0,
    uCamPos: () => 1, uBodyCenter: () => 0, uCameraHeight: () => 0,
    clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)), select: (a, b, c) => c ? b : a,
  };
  const generated = create(s, range);
  return {
    canonical: executable(fn(s, rootName), context, ['ro', 'rd', 'minT', 'maxT']),
    init: executable(fn(generated, 'initGlobalReliefStepper'), context, ['ro', 'rd', 'minT', 'maxT']),
    advance: executable(fn(generated, 'advanceGlobalReliefStepper'), context, ['state']),
    calls: () => calls,
  };
}

for (const version of [1, 3]) for (const retry of [false, true]) {
  test(`budget ${version === 1 ? 192 : 1024}: retries=${retry} consume iterations; extra retirement queries nothing`, () => {
    // Alternating endpoint values force a rejected enlarged step followed by
    // an accepted conservative retry, without reaching a root or interval end.
    const options = { version, field: (_t, query) => retry && query % 2 === 0 ? 0.1 : 1 };
    const h = harness(source, options), state = h.init(0, 1, 0, 1e9);
    const limit = version === 1 ? 192 : 1024;
    assert.equal(state.stepLimit, limit);
    assert.equal(h.calls(), 1);
    for (let i = 1; i <= limit; i++) {
      h.advance(state);
      assert.equal(state.iteration, i);
      assert.equal(state.done, 0);
      assert.equal(h.calls(), i + 1);
      assert.equal(state.retryConservative, retry && i % 2 === 1);
    }
    const queries = h.calls();
    h.advance(state);
    assert.equal(state.done, 1);
    assert.equal(state.iteration, limit);
    assert.equal(state.result, -1);
    assert.equal(h.calls(), queries);
    h.advance(state);
    assert.equal(h.calls(), queries);
    const oracle = harness(source, options);
    assert.equal(oracle.canonical(0, 1, 0, 1e9), state.result);
    assert.equal(oracle.calls(), queries);
  });
}

test('canonical and stepped roots/query counts agree on hits, exits, thin surfaces and init misses', () => {
  for (const [, s] of variants) for (const options of [
    { field: t => 2 - t }, { field: t => t - 2 }, { field: () => 0 },
    { field: t => Math.min(Math.abs(t - 1.05) - 0.05, 5 - t) },
    { field: () => 1, exit: 0.5 }, { enabled: false }, { radius: 0.1 },
  ]) {
    const oracle = harness(s, options), actual = harness(s, options);
    const expected = oracle.canonical(0, 1, 0, 10), state = actual.init(0, 1, 0, 10);
    let advances = 0;
    while (!state.done && advances++ < 1026) actual.advance(state);
    assert.equal(state.done, 1);
    assert.equal(state.result, expected);
    assert.equal(actual.calls(), oracle.calls());
    const calls = actual.calls(); actual.advance(state); assert.equal(actual.calls(), calls);
  }
});

test('malformed signature, loop anchors and exhaustion reject with scoped admission errors', () => {
  for (const [before, after, error] of [
    ['ro: vec3f', 'ro: vec4f', /Canonical root signature/],
    ['i < stepLimit', 'i <= stepLimit', /Canonical bounded root loop/],
    ['i = i + 1', 'i = i + 2', /Canonical bounded root loop/],
    ['  return miss;\n}', '  return 0.0;\n}', /Canonical root exhaustion/],
  ]) assert.throws(() => create(mutate(before, after), range), error);
  assert.throws(() => create(source, () => ({ start: 0, end: 1, text: root })), /Canonical root range/);
  assert.throws(() => create(null, range), /Root source and functionRange required/);
  assert.throws(() => create(source, null), /Root source and functionRange required/);
  assert.throws(() => create(output, range), /Fresh root source required/);
});

test('nested loops, iteration-dependent bodies and unknown persistent locals fail closed', () => {
  for (const statement of ['for (var j = 0; j < 1; j++) {}', 'while (false) {}',
    'loop { break; }', 'let index = i;']) {
    assert.throws(() => create(mutate('var rate =', `${statement}\n    var rate =`), range),
      /Nested root loops or iteration-dependent body unsupported/);
  }
  const unknown = mutate('var t = tEnter;', 'let futureBound = 2.0;\n  var t = tEnter;')
    .replace('var rate = trace.y * rdLen;', 'var rate = trace.y * rdLen * futureBound;');
  assert.throws(() => create(unknown, range), /Unspecified persistent root local: futureBound/);
  assert.throws(() => create(mutate('var rate =', 'let result = 1.0;\n    var rate ='), range),
    /Reserved stepper local collision/);
});

test('nested/line comments are not syntax and identifier substrings are not state fields', () => {
  const changed = mutate('var rate =',
    '/* for (var i = 0; i < stepLimit; i = i + 1) { /* return f; */ } */\n'
    + '    // continue; return t; while (true) { result iteration\n'
    + '    let traceShadow = 1.0; let tNextShadow = traceShadow;\n    var rate =');
  const generated = create(changed, range), advance = fn(generated, 'advanceGlobalReliefStepper');
  assert.equal(generated.slice(0, changed.length), changed);
  assert.match(advance, /let traceShadow = 1\.0; let tNextShadow = traceShadow;/);
  assert.doesNotMatch(advance, /state\)\.traceShadow|state\)\.tNextShadow|\/\*/);
  const broken = mutate('var rate =', '/* unterminated\n    var rate =');
  assert.throws(() => create(broken, () => ({ start: source.indexOf(root),
    end: source.indexOf(root) + (broken.length - source.length + root.length),
    text: broken.slice(source.indexOf(root), source.indexOf(root) + broken.length - source.length + root.length) })),
  /Unterminated root comment/);
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
test('optional actual Naga validates pointer helpers in full/single/fused Specular modules',
  { skip: !validator || !existsSync(validator) }, () => {
    for (const [name, s] of variants) {
      const result = spawnSync(validator,
        [], { input: create(s, range), encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
    }
  });

function captureFixture(patch = {}) {
  const meta = { schemaVersion: 1, kind: 'single-frame-specular-capture',
    transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' },
    validationErrors: [], retainedSettings: { frame: 217, dispatch: [13, 7, 1] },
    manifest: { stages: ['specularPrepare', 'specularExpand', 'specularLighting',
      'specularSolarLighting', 'specularCompose'].map(id => ({ id,
      code: ['specularExpand', 'specularSolarLighting'].includes(id) ? source : '// untouched stage',
      workgroup: [8, 8, 1] })) }, ...patch };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(257, 12);
  const payload = Buffer.from(Array.from({ length: 257 }, (_, i) => i & 255));
  return { bytes: Buffer.concat([header, json, payload]), meta, payload };
}

test('capture transform preserves input bytes, payload, metadata and canonical root; only callers/helpers change', () => {
  const { bytes, meta, payload } = captureFixture(), original = Buffer.from(bytes);
  const changed = steppedSpecularCapture(bytes, range), size = changed.readUInt32LE(8);
  assert.deepEqual(bytes, original);
  assert.equal(changed.subarray(0, 8).toString(), 'AIRSPC01');
  assert.equal(changed.readUInt32LE(12), payload.length);
  assert.equal(changed.length, 16 + size + payload.length);
  assert.deepEqual(changed.subarray(16 + size), payload);
  const actual = JSON.parse(changed.subarray(16, 16 + size));
  for (let i = 0; i < actual.manifest.stages.length; i++) {
    const stage = actual.manifest.stages[i], before = meta.manifest.stages[i];
    if (before.code === source) {
      assert.equal(fn(stage.code, rootName), root);
      const originalRange = range(source, rootName);
      const expected = source.slice(0, originalRange.start)
        .replaceAll('intersectGlobalReliefDistance(', 'intersectGlobalReliefStepped(')
        + root + source.slice(originalRange.end)
        .replaceAll('intersectGlobalReliefDistance(', 'intersectGlobalReliefStepped(')
        + create(source, range).slice(source.length);
      assert.equal(stage.code, expected);
    } else assert.equal(stage.code, before.code);
    stage.code = before.code;
  }
  assert.deepEqual(actual, meta);
});

test('capture transform rejects malformed framing/extents, wrong admission metadata and missing actual callers', () => {
  const { bytes } = captureFixture();
  for (const input of [null, Buffer.alloc(15), Buffer.from(bytes).fill(0, 0, 8)]) {
    assert.throws(() => steppedSpecularCapture(input, range), /Capture framing/);
  }
  for (const input of [bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.alloc(1)]),
    (() => { const b = Buffer.from(bytes); b.writeUInt32LE(16 * 1024 * 1024 + 1, 8); return b; })()]) {
    assert.throws(() => steppedSpecularCapture(input, range), /Capture extent/);
  }
  for (const patch of [{ schemaVersion: 2 }, { validationErrors: ['poison'] },
    { transport: { plan: { recordStride: 1104 }, passGrouping: 'grouped' } },
    { transport: { plan: { recordStride: 384 }, passGrouping: 'separate' } }]) {
    assert.throws(() => steppedSpecularCapture(captureFixture(patch).bytes, range), /Valid dry Specular capture required/);
  }
  const fixture = captureFixture();
  fixture.meta.manifest.stages.find(stage => stage.id === 'specularSolarLighting').code = '// no root';
  assert.throws(() => steppedSpecularCapture(captureFixture({ manifest: fixture.meta.manifest }).bytes, range),
    /Actual body and solar root callers required/);
});

test('redirect patches whitespace/comment-separated actual calls, preserves comments, root and identifier boundaries', () => {
  const prefix = '// offset witness: \u{1f680} intersectGlobalReliefDistance(\n'
    + '/* outer intersectGlobalReliefDistance ( /* nested */ ) */\n';
  const tail = '\nfn caller() -> f32 {\n'
    + '  let a = intersectGlobalReliefDistance \n\t( vec3f(0), vec3f(1), 0., 1.);\n'
    + '  let b = intersectGlobalReliefDistance/* preserve gap */(vec3f(0), vec3f(1), 0., 1.);\n'
    + '  let c = myintersectGlobalReliefDistance(vec3f(0));\n'
    + '  let d = intersectGlobalReliefDistanceSuffix(vec3f(0));\n'
    + '  return a + b;\n}\n';
  const input = prefix + root + tail;
  const expected = prefix + root + tail
    .replace('intersectGlobalReliefDistance \n\t(', 'intersectGlobalReliefStepped \n\t(')
    .replace('intersectGlobalReliefDistance/* preserve gap */(', 'intersectGlobalReliefStepped/* preserve gap */(');
  assert.equal(redirect(input, range), expected);
  assert.equal(fn(redirect(input, range), rootName), root);
  const fixture = captureFixture();
  for (const stage of fixture.meta.manifest.stages) if (stage.code === source) {
    const r = range(source, rootName);
    stage.code = source.slice(0, r.start).replaceAll(`${rootName}(`, `${rootName} \n (`)
      + root + source.slice(r.end).replaceAll(`${rootName}(`, `${rootName} \n (`);
  }
  const bytes = steppedSpecularCapture(captureFixture({ manifest: fixture.meta.manifest }).bytes, range);
  const stages = JSON.parse(bytes.subarray(16, 16 + bytes.readUInt32LE(8))).manifest.stages;
  for (const stage of stages.filter(s => s.code.includes('fn initGlobalReliefStepper'))) {
    assert.match(stage.code, /intersectGlobalReliefStepped \n \(/);
    assert.doesNotMatch(stage.code, /intersectGlobalReliefDistance \n \(/);
    assert.equal(fn(stage.code, rootName), root);
  }
});

test('comment-only callers cannot admit a root definition or required capture stage', () => {
  const onlyComments = root + '\n// intersectGlobalReliefDistance (fake)\n'
    + '/* intersectGlobalReliefDistance( /* nested */ fake) */\n';
  assert.throws(() => redirect(onlyComments, range), /Actual root caller required/);
  const fixture = captureFixture();
  fixture.meta.manifest.stages.find(s => s.id === 'specularSolarLighting').code = onlyComments;
  assert.throws(() => steppedSpecularCapture(captureFixture({ manifest: fixture.meta.manifest }).bytes, range),
    /Actual root caller required/);
});

test('root omission requires boolean option and changes only generated driver body, not framing/payload or helpers', () => {
  const { bytes, payload } = captureFixture(), original = Buffer.from(bytes);
  const normal = steppedSpecularCapture(bytes, range);
  assert.deepEqual(steppedSpecularCapture(bytes, range, { omitRoot: false }), normal);
  for (const omitRoot of [null, 0, 1, 'true', {}, []]) {
    assert.throws(() => steppedSpecularCapture(bytes, range, { omitRoot }), /Explicit boolean root omission required/);
  }
  const omitted = steppedSpecularCapture(bytes, range, { omitRoot: true });
  assert.deepEqual(bytes, original);
  assert.equal(omitted.subarray(0, 8).toString(), 'AIRSPC01');
  assert.equal(omitted.readUInt32LE(12), payload.length);
  assert.equal(omitted.length, 16 + omitted.readUInt32LE(8) + payload.length);
  assert.deepEqual(omitted.subarray(16 + omitted.readUInt32LE(8)), payload);
  const decode = b => JSON.parse(b.subarray(16, 16 + b.readUInt32LE(8)));
  const actual = decode(omitted), expected = decode(normal);
  let changed = 0;
  for (let i = 0; i < actual.manifest.stages.length; i++) {
    const stage = actual.manifest.stages[i], before = expected.manifest.stages[i];
    if (before.code.includes('fn intersectGlobalReliefStepped(')) {
      const driver = range(stage.code, 'intersectGlobalReliefStepped');
      assert.equal(compact(body(driver.text)), 'return-1.0;');
      assert.equal(fn(stage.code, rootName), root);
      for (const helper of ['initGlobalReliefStepper', 'advanceGlobalReliefStepper']) {
        assert.equal(fn(stage.code, helper), fn(before.code, helper));
      }
      stage.code = stage.code.slice(0, driver.start) + fn(before.code, 'intersectGlobalReliefStepped')
        + stage.code.slice(driver.end);
      changed++;
    }
  }
  assert.equal(changed, 2);
  assert.deepEqual(actual, expected);
});
