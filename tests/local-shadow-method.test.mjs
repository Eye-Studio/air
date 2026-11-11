import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';

const scope = { window: {} };
registerWaterSecondaryGeometry(scope.window);
vm.createContext(scope);
const load = path => vm.runInContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), scope);
load('engine/water/wave-model.js');
load('shaders/webgpu/wgsl-module-selector.js');
for (const file of readdirSync(new URL('../shaders/webgpu/', import.meta.url)).filter(file =>
  file.startsWith('ray-') && file.endsWith('.js') && file !== 'ray-pass-manifest.js').sort()) {
  load('shaders/webgpu/' + file);
}
load('shaders/webgpu/ray-pass-manifest.js');
const { window: w } = scope;
const ray = w.EngineShaderChunks.webgpuRay;
const manifest = w.EngineRayPassManifest;
const { functionRange: range, selectStageModuleSource: prune } = w.EngineWgslModuleSelector;
const build = (kind, primaryWater) => manifest[`build${kind === 'direct' ? 'Direct' : 'Specular'}TransportWGSL`](ray,
  { maxSpheres: 32, primaryWater });
const beforeLoad = JSON.stringify(build('direct', false));
const windowKeys = Object.keys(w);
load('shaders/webgpu/local-shadow-method.js');
const api = w.EngineLocalShadowMethod;
const methods = [0, 0.5 - 1e-9, 0.5, 1.5 - 1e-9, 1.5, 1.5 + 1e-9,
  2.5 - 1e-9, 2.5, 2.5 + 1e-9, 2.500001, 3];

test('F32 buckets, strict inputs and stable pair keys', () => {
  const expected = [[0, 'hard/single'], [0.5, 'sampled4/single'],
    [1.5, 'sampled4/single'], [2.5, 'analytic/sampled3'], [3, 'analytic/analytic'],
    [0.499999, 'hard/single'], [1.500001, 'sampled4/sampled3'],
    [2.499999, 'sampled4/sampled3'], [2.500001, 'analytic/analytic']];
  for (const [method, key] of expected) assert.equal(api.classify(method).key, key);
  for (const boundary of [0.5, 1.5, 2.5]) {
    for (const offset of [-1e-9, 0, 1e-9]) {
      assert.equal(Math.fround(boundary + offset), boundary);
      assert.equal(api.classify(boundary + offset).key, api.classify(boundary).key);
    }
  }
  for (const bad of [undefined, null, {}, '2.5', NaN, Infinity, -Infinity, -1e-12, 3.000000001]) {
    assert.throws(() => api.classify(bad), /finite number/);
    assert.throws(() => api.specialize('', bad, 'main'), /finite number/);
  }
  assert.ok(Object.isFrozen(api.classify(2.5)));
});

test('loading is explicit and default builders remain byte-identical', () => {
  assert.deepEqual(Object.keys(w).filter(key => !windowKeys.includes(key)), ['EngineLocalShadowMethod']);
  assert.equal(JSON.stringify(build('direct', false)), beforeLoad);
  assert.equal(Object.keys(api).join(','), 'classify,specialize');
});

const graphs = [];
for (const kind of ['direct', 'specular']) {
  for (const wet of [false, true]) {
    const original = build(kind, wet);
    const graph = w.EngineLightingStageBuilder.splitLocalEmitterStages(original, kind);
    graphs.push({ kind, wet, graph });
    test(`${kind} wet=${wet}: exact non-target functions, resources and selected closures`, () => {
      const snapshot = JSON.stringify(graph);
      const base = graph.files[`${kind}-lighting.wgsl`];
      assert.equal(api.specialize(base, 3, `${kind}Main`), base);
      for (const role of ['headlamp', 'line']) {
        const source = graph.files[`${kind}-${role}-lighting.wgsl`];
        const target = role === 'headlamp' ? 'headlampShadow' : 'lineLightIrradiance';
        for (const method of methods) {
          const code = api.specialize(source, method, `${kind}Main`);
          assert.equal(prune(code, `${kind}Main`), code);
          assert.doesNotMatch(range(code, target).text, /u\.flags0\.z/);
          // Selector only removes functions; globals/resource ABI must survive verbatim.
          const stripFunctions = text => {
            const names = [...text.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
            for (const name of names) text = text.replace(range(text, name).text, '');
            return text.replace(/\s+/g, ' ');
          };
          assert.equal(stripFunctions(code), stripFunctions(source));
          const originalTarget = range(source, target).text;
          const foldedTarget = range(code, target).text;
          // Each original selected body survives byte-for-byte, not a rewritten
          // approximation of its formulas, shadow calls or weights.
          const guard = role === 'headlamp'
            ? api.classify(method).headlamp === 'hard' ? 'if (u.flags0.z < 0.5) {'
              : api.classify(method).headlamp === 'sampled4' ? 'if (u.flags0.z < 2.5) {' : null
            : api.classify(method).line === 'analytic' ? 'if (u.flags0.z > 2.5) {'
              : api.classify(method).line === 'sampled3' ? 'if (u.flags0.z > 1.5) {' : 'else {';
          let selected;
          if (guard) {
            const open = originalTarget.indexOf(guard) + guard.length - 1;
            let end = open + 1, depth = 1;
            for (; depth; end++) {
              if (originalTarget[end] === '{') depth++;
              if (originalTarget[end] === '}') depth--;
            }
            selected = originalTarget.slice(open + 1, end - 1);
          } else {
            selected = originalTarget.slice(originalTarget.indexOf('  let lightAngularRadius ='), originalTarget.lastIndexOf('}'));
          }
          assert.ok(foldedTarget.includes(selected));
          for (const m of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
            if (m[1] !== target) assert.equal(range(code, m[1]).text, range(source, m[1]).text);
          }
          const choice = api.classify(method);
          if (role === 'line' && choice.line === 'analytic') {
            assert.doesNotMatch(code, /\bfn (?:lineLightSampleVisibility|intersectGravityBody|intersectGlobalReliefDistance)\b/);
            assert.match(code, /fn characterLineLightVisibilityAnalytic\(/);
          } else if (role === 'line') {
            assert.doesNotMatch(code, /\bfn (?:sphereLineLightVisibilityAnalytic|boxLineLightVisibilityAnalytic|characterLineLightVisibilityAnalytic)\b/);
            assert.match(code, /fn lineLightSampleVisibility\(/);
            assert.match(code, /fn intersectGravityBody\(/);
          } else if (choice.headlamp === 'analytic') {
            assert.doesNotMatch(code, /fn headlampShadowBlocked\(/);
            assert.match(code, /fn headlampSphereVisibilityAnalytic\(/);
          } else {
            assert.match(code, /fn headlampShadowBlocked\(/);
            assert.doesNotMatch(code, /fn headlamp(?:Sphere|Box)VisibilityAnalytic\(/);
          }
        }
      }
      assert.equal(JSON.stringify(graph), snapshot);
      assert.equal(JSON.stringify(build(kind, wet)), JSON.stringify(original));
    });
  }
}

test('reject source/guard drift, duplicates, missing entry and invalid options', () => {
  const source = graphs[0].graph.files['direct-headlamp-lighting.wgsl'];
  const line = graphs[0].graph.files['direct-line-lighting.wgsl'];
  for (const changed of [source.replace('if (u.flags0.z < 0.5)', 'if (u.flags0.z <= 0.5)'),
    source.replace('let sampleCount = 4;', 'let sampleCount = 3;'),
    source + '\n' + range(source, 'headlampShadow').text,
    line.replace('u.flags0.z > 2.5', 'u.flags0.z >= 2.5'),
    line.replace('allowShadows > 0.5', 'allowShadows >= 0.5'),
    line.replace(' / 3.0;', ' / 4.0;'), source.slice(0, -20)]) {
    assert.throws(() => api.specialize(changed, 3, 'directMain'));
  }
  for (const [s, entry] of [[null, 'main'], [source, {}], [source, 'bad()'],
    [source, 'absent'], ['fn base() {}', 'absent'], ['fn base() {} fn base() {}', 'base']]) {
    assert.throws(() => api.specialize(s, 0, entry));
  }
  assert.equal(api.specialize('fn base() {}', 0, 'base'), 'fn base() {}');
  const saved = w.EngineWgslModuleSelector;
  w.EngineWgslModuleSelector = null;
  assert.throws(() => api.specialize(source, 0, 'directMain'), /selector/);
  w.EngineWgslModuleSelector = saved;
});

// Execute target branch source, with scalar geometry and helper stand-ins. This
// checks actual guards/call counts, NOT vector math, shader compilation or GPU.
function execute(source, name, method, shadows, allow, blocked = false) {
  const calls = [];
  const helper = (name, result) => (...args) => { calls.push(name); return result; };
  let text = range(source, name).text;
  text = text.replace(/^fn \w+\(([^]*?)\) -> \w+/, (_, args) =>
    `function target(${args.split(',').map(p => p.split(':')[0].trim()).join(',')})`)
    .replace(/\bvar\b/g, 'let');
  const context = {
    u: { flags0: { y: shadows, z: Math.fround(method) }, playerLightPosIntensity: { xyz: 1 } },
    f32: Math.fround, vec3f: x => x, max: Math.max, min: Math.min, sqrt: Math.sqrt, atan: Math.atan,
    clamp: (x, a, b) => Math.min(b, Math.max(a, x)), length: Math.abs, dot: (a, b) => a * b,
    normalize: () => 1, shadowRayOrigin: () => 0, uHeadlampRadius: () => 0.1,
    diskBasis: () => [1, 1], diskSample: () => 1, closestPointOnLineSegment: () => 1,
    headlampShadowBlocked: helper('hard', blocked),
    headlampSphereVisibilityAnalytic: helper('sphere', 0.5),
    headlampBoxVisibilityAnalytic: helper('box', 0.5),
    characterShadowBlocked: helper('character', blocked), intersectGravityBody: helper('world', -1),
    sphereLineLightVisibilityAnalytic: helper('sphere', blocked ? 0 : 0.5),
    boxLineLightVisibilityAnalytic: helper('box', 0.5),
    characterLineLightVisibilityAnalytic: helper('character', 0.5),
    lineLightSampleVisibility: helper('sample', blocked ? 0 : 0.5),
  };
  const fn = vm.runInNewContext(text + '\ntarget', context);
  const result = name === 'headlampShadow' ? fn(0, 1) : fn(0, 1, 1, 3, 1, 0.1, allow);
  return { result, calls };
}

for (const { kind, wet, graph } of graphs) {
  test(`${kind} wet=${wet}: source-executed branch and shadow-enable controls`, () => {
    for (const role of ['headlamp', 'line']) {
      const name = role === 'headlamp' ? 'headlampShadow' : 'lineLightIrradiance';
      const source = graph.files[`${kind}-${role}-lighting.wgsl`];
      for (const method of methods) {
        const code = api.specialize(source, method, `${kind}Main`);
        for (const shadows of [0, 0.5, 1, NaN]) for (const allow of [0, 0.5, 1, NaN]) for (const blocked of [false, true]) {
          const actual = execute(code, name, method, shadows, allow, blocked);
          assert.deepEqual(actual, execute(source, name, method, shadows, allow, blocked));
          assert.ok(Number.isFinite(actual.result));
          if (role === 'headlamp' ? shadows < 0.5 : !(allow > 0.5 && shadows >= 0.5)) assert.deepEqual(actual.calls, []);
          else if (role === 'headlamp' && api.classify(method).headlamp !== 'analytic') {
            assert.equal(actual.calls.length, api.classify(method).headlamp === 'hard' ? 1 : 4);
          } else if (role === 'line' && api.classify(method).line !== 'analytic') {
            assert.equal(actual.calls.length, api.classify(method).line === 'single' ? 1 : 3);
          }
        }
      }
    }
  });
}
