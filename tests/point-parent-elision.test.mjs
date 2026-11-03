import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { elideOpaquePointParent as elide } from '../tools/candidates/point-parent-elision.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const names = ['globalReliefField', 'pointFusionField'];
const markers = ['// pointSampleFusion:v3-single-invocation\n',
  '// singlePointReliefSource:v3-parent1-no-camera\n'];
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, reliefSourceCapability: 'single-point-v3',
  reliefDirectionalBounds: true, solarParentDirectionalBounds: true,
  lineLighting: false, cloudTransport: false, pointSampleFusion: true };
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

test('Naga validates every affected actual Specular module',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, t => {
    let count = 0;
    for (const graph of graphs) for (const [file, code] of Object.entries(graph.files)) {
      if (!present(code).length) continue;
      const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
        input: elide(code, range), encoding: 'utf8', windowsHide: true, timeout: 30000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${file}: ${result.stdout}${result.stderr}`);
      count++;
    }
    assert.ok(count >= 2);
    t.diagnostic(`Naga compiled ${count} actual affected modules; no GPU dispatch`);
  });
