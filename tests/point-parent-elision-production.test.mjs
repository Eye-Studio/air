import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { elideOpaquePointParent as elide } from '../shaders/webgpu/point-parent-elision.mjs';
import { fuseSinglePointTraceSample as fuse } from '../shaders/webgpu/point-sample-fusion.mjs';
import { fuseSinglePointTraceSample as legacyFusion } from './fixtures/point-sample-fusion-legacy.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const names = ['globalReliefField', 'pointFusionField'];
const markers = ['// pointSampleFusion:v3-single-invocation\n',
  '// singlePointReliefSource:v3-parent1-no-camera\n'];
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, reliefSourceCapability: 'single-point-v3',
  reliefDirectionalBounds: true, solarParentDirectionalBounds: true,
  lineLighting: false, cloudTransport: false, pointSampleFusion: true, pointParentElision: false,
  regionalParentElision: false };
const graphs = [false, true].map(reliefDirectionalBounds =>
  manifest.buildSpecularTransportWGSL(ray, { ...params, reliefDirectionalBounds,
    solarParentDirectionalBounds: reliefDirectionalBounds }));
const source = graphs[1].files['specular-expand.wgsl'];
const fn = (s, name) => range(s, name).text;
const compact = s => s.replace(/\s+/g, '');
const replaceFn = (s, name, value) => {
  const r = range(s, name);
  return s.slice(0, r.start) + value + s.slice(r.end);
};
const present = s => names.filter(name => s.includes(`fn ${name}(`));

function restoreFields(original, output) {
  for (const name of present(original)) output = replaceFn(output, name, fn(original, name));
  // A tools-only transform may prepend its own single-line receipt, but nothing else.
  assert.ok(output.endsWith(original), 'all bytes outside target fields must remain exact');
  const prefix = output.slice(0, output.length - original.length);
  assert.match(prefix, /^(?:\/\/[^\r\n]*\r?\n)*$/);
}

function executeField(text, weight, { poisonParent = false, parent = 19, point = 7, altitude = 101 } = {}) {
  const calls = [];
  const sample = () => { calls.push('point'); return { x: point, y: weight }; };
  const body = text.slice(text.indexOf('{') + 1, -1).replace(/\b(\d+)u\b/g, '$1');
  const execute = new Function('pos', 'd', 'frame', 'coordinate', 'globalRelief', 'u32',
    'globalReliefLatLon', 'globalReliefDirection', 'globalReliefSampleHeight',
    'globalReliefPointSample', 'pointHeightSample', 'globalReliefRadialAltitude', 'mix', body);
  const value = execute({}, 0, {}, {}, [0, 0, 0], Math.trunc,
    () => ({ x: 0, y: 0 }), p => p, () => {
      calls.push('parent');
      if (poisonParent) throw Error('unused parent evaluated');
      return parent;
    }, sample, sample, () => altitude, (a, b, t) => a * (1 - t) + b * t);
  return { value, calls };
}

test('actual dry clear single-v3 Specular graph changes only present field bodies', () => {
  let affected = 0;
  for (const graph of graphs) {
    const output = { ...graph, files: { ...graph.files } };
    for (const [file, code] of Object.entries(graph.files)) {
      if (!present(code).length) continue;
      output.files[file] = elide(code, range);
      assert.notEqual(output.files[file], code, file);
      restoreFields(code, output.files[file]);
      affected++;
    }
    assert.deepEqual(output.manifest, graph.manifest);
    assert.deepEqual(Object.keys(output.files), Object.keys(graph.files));
    for (const [file, code] of Object.entries(graph.files)) {
      if (!present(code).length) assert.equal(output.files[file], code, file);
    }
  }
  assert.ok(affected >= 2, 'exercise actual affected graphs, not an empty source set');
});

test('both fields sample once and branch on exact weight one before parent evaluation', () => {
  const output = elide(source, range);
  for (const name of names) {
    const before = fn(source, name), after = fn(output, name);
    const sample = before.match(/let sample = ([^;]+);/)[0];
    const guard = /if\s*\(\s*sample\.y\s*==\s*1\.0\s*\)\s*\{\s*return globalReliefRadialAltitude\(pos\)\s*-\s*sample\.x;\s*\}/;
    assert.match(after, guard, name);
    assert.equal(after.split(sample).length, 2, 'retain one actual point sample');
    assert.ok(after.indexOf(sample) < after.search(guard));
    assert.ok(after.search(guard) < after.indexOf('globalReliefSampleHeight('));
    const fallback = after.replace(sample, '').replace(guard, '');
    const originalFallback = before.replace(sample, '');
    const inlineFallback = originalFallback.replace('var height =', 'let height =')
      .replace('let parentHeight = height;', '')
      .replace('height = mix(height, sample.x, sample.y);', '')
      .replace('globalReliefRadialAltitude(pos) - height;',
        'globalReliefRadialAltitude(pos) - mix(height, sample.x, sample.y);');
    assert.ok([originalFallback, inlineFallback].some(s => compact(s) === compact(fallback)),
      'retain original parent sampling and exact mix arithmetic, optionally inlining its result');
    assert.match(after, /mix\(height, sample\.x, sample\.y\)/);
    assert.deepEqual(executeField(after, 1, { poisonParent: true }), { value: 94, calls: ['point'] });
    for (const weight of [0, 0.25, 0.5, 1 - 2 ** -24, 1 + 2 ** -23]) {
      const expected = executeField(before, weight);
      const actual = executeField(after, weight);
      assert.equal(actual.value, expected.value, `${name} weight=${weight}`);
      assert.deepEqual(actual.calls, ['point', 'parent'], `${name} weight=${weight}`);
    }
  }
});

test('either field alone is accepted; neither field fails closed', () => {
  for (const name of names) {
    const other = names.find(n => n !== name);
    const input = replaceFn(source, other, '');
    const output = elide(input, range);
    assert.notEqual(fn(output, name), fn(input, name));
    restoreFields(input, output);
  }
  const empty = names.reduce((s, name) => replaceFn(s, name, ''), source);
  assert.throws(() => elide(empty, range));
});

test('whole-field pins reject drift even outside the reordered sample and mix', () => {
  for (const name of names) {
    const original = fn(source, name);
    const mutations = [
      original.replace('{', '{\n  // unexpected field policy'),
      original.replace('ll.x, ll.y', 'll.y, ll.x'),
      original.replace('let parentHeight = height;', 'let parentHeight = height + 0.0;'),
      original.replace('mix(height, sample.x, sample.y)', 'mix(height, sample.x, min(sample.y, 1.0))'),
      original.replace('globalReliefRadialAltitude(pos) - height', 'globalReliefRadialAltitude(pos) - height + 0.01'),
      original.replace('let sample = ', 'let sample = 0.0 * '),
    ];
    for (const changed of mutations) {
      assert.notEqual(changed, original);
      assert.throws(() => elide(replaceFn(source, name, changed), range), name);
    }
    assert.throws(() => elide(source + '\n' + original, range), `duplicate ${name}`);
  }
});

test('canonical markers, nonfused and pair domains, repeated transforms fail closed', () => {
  for (const marker of markers) {
    assert.ok(source.includes(marker));
    assert.throws(() => elide(source.replace(marker, ''), range));
    assert.throws(() => elide(source.replace(marker, marker.replace(':v3', ':v4')), range));
    assert.throws(() => elide(marker + source, range));
  }
  for (const reliefSourceCapability of ['single-point-v3', 'point-pair-v3-v4', 'full']) {
    const graph = manifest.buildSpecularTransportWGSL(ray,
      { ...params, reliefSourceCapability, pointSampleFusion: false });
    assert.throws(() => elide(graph.files['specular-expand.wgsl'], range), reliefSourceCapability);
  }
  assert.throws(() => elide(elide(source, range), range));
  for (const input of ['', null, 12, {}]) assert.throws(() => elide(input, range));
  assert.throws(() => elide(source, null));
});

test('invalid, inconsistent and wrong-function ranges cannot bypass pins', () => {
  const valid = range(source, names[0]);
  for (const result of [null, {}, { ...valid, start: -1 }, { ...valid, end: source.length + 1 },
    { ...valid, start: valid.start + 0.5 }, { ...valid, end: NaN },
    { ...valid, text: valid.text + ' ' }, range(source, 'globalReliefNormal')]) {
    assert.throws(() => elide(source, () => result));
  }
  assert.throws(() => elide(source, () => { throw Error('range failure'); }));
});


// Independent frozen research oracle (d5edacd01), not the production helper.
const MARKER = '// pointParentElision:exact-weight-one\n';
const PINS = Object.freeze({ globalReliefField: 0xd78aa646, pointFusionField: 0xef1b7a64 });

/** Tools-only: skip an unused finite parent at exact point weight one.
 * This does not infer pure-domain coverage or change the root algorithm. */
function researchElide(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
    || source.split('// pointSampleFusion:v3-single-invocation\n').length !== 2
    || source.split('// singlePointReliefSource:v3-parent1-no-camera\n').length !== 2
    || source.includes('pointParentElision:')) throw TypeError('Fresh fused single-point source required');
  const edits = [];
  for (const [name, pin] of Object.entries(PINS)) {
    const token = 'fn ' + name + '(';
    if (!source.includes(token)) continue;
    if (source.indexOf(token) !== source.lastIndexOf(token)) throw Error('Duplicate parent-elision field: ' + name);
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0
      || r.end <= r.start || r.end > source.length || source.slice(r.start, r.end) !== r.text
      || source.indexOf(token) !== r.start || !r.text.startsWith(token)) throw Error('Parent-elision range drift: ' + name);
    let hash = 2166136261;
    for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== pin) throw Error('Parent-elision field policy drift: ' + name);
    const sample = name === 'globalReliefField' ? 'globalReliefPointSample(pos)'
      : 'pointHeightSample(u32(globalRelief[d + 2u]), frame, coordinate)';
    const signature = r.text.slice(0, r.text.indexOf('{') + 1);
    edits.push({ ...r, text: signature + `
  let sample = ${sample};
  if (sample.y == 1.0) {
    return globalReliefRadialAltitude(pos) - sample.x;
  }
  let ll = globalReliefLatLon(globalReliefDirection(pos));
  let height = globalReliefSampleHeight(ll.x, ll.y);
  return globalReliefRadialAltitude(pos) - mix(height, sample.x, sample.y);
}` });
  }
  if (!edits.length) throw Error('Parent-elision field required');
  let result = source;
  for (const r of edits.sort((a, b) => b.start - a.start)) result = result.slice(0, r.start) + r.text + result.slice(r.end);
  return MARKER + result;
}



test('production defaults equal frozen research helper after independent legacy fusion', () => {
  let affected = 0;
  for (const lineLighting of [false, true]) {
    for (const reliefDirectionalBounds of [false, true]) {
      for (const solarParentDirectionalBounds of [false, true]) {
        const p = { ...params, lineLighting, reliefDirectionalBounds, solarParentDirectionalBounds };
        const raw = { ...p, pointSampleFusion: false };
        const legacy = { ...p, pointParentElision: false };
        const defaults = { ...p };
        delete defaults.pointParentElision;
        for (const role of ['trace', 'atmosphere', 'output']) {
          checkModule(role, manifest.buildRayPassWGSL(ray, role, raw),
            manifest.buildRayPassWGSL(ray, role, legacy),
            manifest.buildRayPassWGSL(ray, role, defaults),
            manifest.buildRayPassWGSL(ray, role, { ...defaults, pointParentElision: true }));
        }
        for (const role of ['Direct', 'Glass', 'Specular']) {
          const build = options => manifest['build' + role + 'TransportWGSL'](ray, options);
          if (role === 'Specular' && solarParentDirectionalBounds && !reliefDirectionalBounds) {
            assert.throws(() => build(defaults), /Solar parent bounds require/);
            assert.throws(() => build(legacy), /Solar parent bounds require/);
            continue;
          }
          const original = build(raw), old = build(legacy), current = build(defaults);
          const explicit = build({ ...defaults, pointParentElision: true });
          assert.deepEqual({ ...current, files: null }, { ...original, files: null }, role);
          assert.deepEqual({ ...old, files: null }, { ...original, files: null }, role);
          assert.deepEqual(Object.keys(current.files), Object.keys(original.files), role);
          assert.deepEqual(Object.keys(old.files), Object.keys(original.files), role);
          assert.deepEqual(explicit, current, role + ': explicit true');
          for (const [file, code] of Object.entries(original.files)) {
            checkModule(role + '/' + file, code, old.files[file], current.files[file], explicit.files[file]);
          }
        }
      }
    }
  }
  assert.ok(affected >= 40, 'exercise affected modules across all flag combinations');
  function checkModule(label, raw, old, current, explicit) {
    if (!raw.includes('fn globalReliefTraceSample(')) {
      assert.equal(old, raw, label);
      assert.equal(current, raw, label);
      assert.equal(explicit, raw, label);
      return;
    }
    const frozen = legacyFusion(raw, range);
    const expected = researchElide(frozen, range);
    assert.equal(old, frozen, label + ': opt-out retains independent legacy bytes');
    assert.equal(current, expected, label + ': default retains research bytes');
    assert.equal(explicit, expected, label + ': explicit true');
    assert.equal(fuse(raw, range, { parentElision: false }), frozen, label + ': pure opt-out');
    assert.equal(fuse(raw, range), expected, label + ': pure default');
    assert.equal(fuse(raw, range, { parentElision: true }), expected, label + ': pure true');
    assert.notEqual(expected, frozen, label + ': positive elision witness');
    affected++;
  }
});

test('excluded domains stay unchanged without fusion and reject explicit fusion', () => {
  for (const patch of [{ reliefSourceCapability: 'full' },
    { reliefSourceCapability: 'overview-v1' }, { reliefSourceCapability: 'point-pair-v3-v4' },
    { primaryWater: true }, { cloudTransport: true }]) {
    const p = { ...params, ...patch, pointSampleFusion: false, solarParentDirectionalBounds: false };
    const without = { ...p };
    delete without.pointParentElision;
    const builders = [
      ...['trace', 'atmosphere'].map(role => options => manifest.buildRayPassWGSL(ray, role, options)),
      ...['Direct', 'Glass', 'Specular'].map(role =>
        options => manifest['build' + role + 'TransportWGSL'](ray, options)),
    ];
    for (const build of builders) {
      const original = build(without);
      assert.deepEqual(build({ ...p, pointParentElision: false }), original);
      assert.deepEqual(build({ ...p, pointParentElision: true }), original);
      assert.throws(() => build({ ...p, pointSampleFusion: true }), /clear dry single-point/);
    }
  }
});

test('manifest rejects nonboolean parent-elision options even without fusion', () => {
  for (const pointParentElision of [null, 0, 1, '', 'false', {}, []]) {
    for (const pointSampleFusion of [false, true]) {
      const p = { ...params, pointSampleFusion, pointParentElision };
      for (const role of ['trace', 'atmosphere']) {
        assert.throws(() => manifest.buildRayPassWGSL(ray, role, p), /pointParentElision|parent.elision/i);
      }
      for (const role of ['Direct', 'Glass', 'Specular']) {
        assert.throws(() => manifest['build' + role + 'TransportWGSL'](ray, p),
          /pointParentElision|parent.elision/i);
      }
    }
  }
});

test('pure fusion defaults undefined options and rejects nonboolean parent-elision values', () => {
  const raw = manifest.buildRayPassWGSL(ray, 'trace', { ...params, pointSampleFusion: false });
  const expected = researchElide(legacyFusion(raw, range), range);
  for (const options of [undefined, {}, { parentElision: undefined }]) {
    assert.equal(fuse(raw, range, options), expected);
  }
  for (const parentElision of [null, 0, 1, '', 'false', {}, []]) {
    assert.throws(() => fuse(raw, range, { parentElision }), /parent.elision.*boolean/i);
  }
  assert.throws(() => fuse(raw, range, null), TypeError);
});

test('Naga validates actual affected final production modules when configured',
  { skip: !(process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE) }, t => {
    const exe = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE;
    let count = 0;
    for (const lineLighting of [false, true]) {
      for (const directional of [false, true]) {
        const p = { ...params, lineLighting, reliefDirectionalBounds: directional,
          solarParentDirectionalBounds: directional };
        delete p.pointParentElision;
        const modules = Object.fromEntries(['trace', 'atmosphere'].map(role =>
          [role, manifest.buildRayPassWGSL(ray, role, p)]));
        for (const role of ['Direct', 'Glass', 'Specular']) {
          for (const [file, code] of Object.entries(manifest['build' + role + 'TransportWGSL'](ray, p).files)) {
            modules[role + '/' + file] = code;
          }
        }
        for (const [file, code] of Object.entries(modules)) {
          if (!code.includes('pointParentElision:')) continue;
          const result = spawnSync(exe, [], { input: code, encoding: 'utf8',
            windowsHide: true, timeout: 30000 });
          assert.ifError(result.error);
          assert.equal(result.status, 0, file + ': ' + result.stdout + result.stderr);
          count++;
        }
      }
    }
    assert.ok(count >= 20, 'nonempty affected production matrix');
    t.diagnostic('Naga compiled ' + count + ' actual production modules; no GPU dispatch');
  });
