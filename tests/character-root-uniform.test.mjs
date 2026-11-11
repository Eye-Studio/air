import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildCharacterRootUniform as build} from '../shaders/webgpu/character-root-uniform.mjs';

const h = await loadRayTransport('direct'), selector = h.window.EngineWgslModuleSelector;
const canonical = h.ray.createRayCharacterWGSL();
const query = selector.functionRange(canonical, 'characterBvhQuery').text;
const storage = '@group(0) @binding(7) var<storage, read> characterTris: array<f32>;';
const declaration = `struct QaCharacterRootUniform {
  lo: vec4f,
  hi: vec4f,
}
@group(3) @binding(0) var<uniform> qaCharacterRootUniform: QaCharacterRootUniform;
`;
const options = {entryPoint: 'directMain', rootFloatBase: 131264, selector, canonicalCharacterSource: () => canonical};
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray), fixtures = [];
for (const kind of ['direct', 'specular']) for (const wet of [false, true]) {
  const params = {maxSpheres: 32, primaryWater: wet, worldGeometry: true, orbitalGeometry: false,
    cloudTransport: false, globalRelief: true, lineLighting: true, proPrimarySkyMiss: true,
    reliefDirectionalBounds: !wet, solarParentDirectionalBounds: !wet,
    reliefSourceCapability: wet ? 'full' : 'point-pair-v3-v4'};
  const graph = h.manifest[`build${kind === 'direct' ? 'Direct' : 'Specular'}TransportWGSL`](ray, params);
  fixtures.push({kind, wet, graph, source: graph.files[`${kind}-lighting.wgsl`], entryPoint: `${kind}Main`});
}
const first = fixtures[0].source;
const transform = (source = first, extra = {}) => build(source, {...options, ...extra});
const fn = source => selector.functionRange(source, 'characterBvhQuery').text;
function prefixOf(source) {
  const changed = fn(source), at = changed.indexOf('{') + 1;
  return changed.slice(at, changed.indexOf('\n  var node = 0;', at));
}

for (const f of fixtures) test(`${f.kind} wet=${f.wet}: actual local module preserves complete original source/body and exact slab`, () => {
  const snapshot = JSON.stringify(f.graph), output = transform(f.source, {entryPoint: f.entryPoint});
  const prefix = prefixOf(output), changed = fn(output);
  assert.equal(changed.replace(prefix, ''), query);
  assert.equal(output.replace(declaration, '').replace(prefix, ''), f.source, 'no other source bytes changed');
  const slab = query.slice(query.indexOf('    let parallel ='), query.indexOf('    if (!overlap || near > far) {'));
  assert.ok(prefix.includes(slab)); assert.match(prefix, /let best = maxDist;/);
  assert.match(prefix, /if \(!overlap \|\| near > far\) \{ return -1\.0; \}/);
  assert.doesNotMatch(prefix, /characterTris|intersectTriangle|stopOnHit|i32\(/);
  assert.ok(prefix.indexOf('nodes > 0') < prefix.indexOf('nodes * 8'));
  assert.equal(JSON.stringify(f.graph), snapshot);
  assert.ok(output.includes(storage)); assert.doesNotMatch(output, /characterShadowWords4/);
  selector.selectStageModuleSource(output, f.entryPoint);
});

test('uniform contract is exactly two vec4f/32B at group3 binding0; native/browser bases are only source constants', () => {
  for (const rootFloatBase of [0, 131264, 2147483647]) {
    const output = transform(first, {rootFloatBase});
    assert.ok(output.includes(declaration));
    assert.match(output, new RegExp(`triBase - nodes \\* 8 == ${rootFloatBase}`));
    const fields = output.match(/struct QaCharacterRootUniform \{([^}]*)\}/)[1].trim().split('\n').map(s => s.trim());
    assert.deepEqual(fields, ['lo: vec4f,', 'hi: vec4f,']); // vec4f size/alignment16: offsets0/16, struct32.
    assert.equal((selector.maskStageComments(output).match(/@group\(3\)/g) || []).length, 1);
  }
  assert.equal(131264 * 4, 525056); assert.equal(525056 % 256, 0);
});

test('safe metadata uses floating escape equality and falls through for absent/mismatched/unsafe inputs', () => {
  const prefix = prefixOf(transform());
  const conditions = [...prefix.matchAll(/if \(([^\n]+)\) \{/g)].slice(0, 2).map(m => m[1]);
  const outer = new Function('nodes', 'triBase', 'return ' + conditions[0].replace('triBase / 8', 'Math.trunc(triBase / 8)'));
  const inner = new Function('nodes', 'triBase', 'escape', 'return ' + conditions[1].replace('qaCharacterRootUniform.lo.w', 'escape').replace('f32(nodes)', 'Math.fround(nodes)'));
  const admit = (nodes, triBase, escape) => outer(nodes, triBase) && inner(nodes, triBase, escape);
  assert.equal(admit(189599, 1648056, 189599), true);
  for (const row of [[0,131264,0], [-1,131256,-1], [16777216,134349000,16777216],
    [268435456,2147483647,268435456], [2147483647,2147483647,2147483647],
    [1,-1,1], [2,8,2], [189599,1648057,189599], [189599,1648056,189598],
    [189599,1648056,NaN], [189599,1648056,Infinity], [189599,1648056,-Infinity]])
    assert.equal(admit(...row), false, String(row));
  assert.ok(fn(transform()).endsWith(query.slice(query.indexOf('{') + 1)), 'every fallthrough retains original traversal');
});

test('invalid or missing root base rejects before touching source/selector/factory', () => {
  for (const rootFloatBase of [undefined, null, -1, 1.5, NaN, Infinity, '0', 2147483648, Number.MAX_SAFE_INTEGER])
    assert.throws(() => transform(null, {rootFloatBase, selector: null, canonicalCharacterSource() {assert.fail('factory called');}}), /rootFloatBase/);
});

test('any group3 use, namespace collision, unknown group expression and declaration/body drift reject', () => {
  for (const extra of ['@group(3) @binding(1) var<uniform> unrelated: vec4f;',
    '@group(3u) @binding(0) var<uniform> unrelated: vec4f;',
    '@group(0x03) @binding(0) var<uniform> unrelated: vec4f;',
    'const groupAlias = 3; @group(groupAlias) @binding(0) var<uniform> unrelated: vec4f;',
    'fn qaCharacterRootCollision() {}', 'struct QaCharacterRootCollision { x: f32, }'])
    assert.throws(() => transform(first + '\n' + extra), /collision|group expression/);
  for (const [from, to] of [['near > far', 'near >= far'], ['1e-20', '1e-19'],
    ['(lo - ro) / denominator', '(lo - ro) * denominator'],
    ['if (stopOnHit) { return hit.x; }', 'if (stopOnHit) { return best; }']]) {
    const changedQuery = query.replace(from, to); assert.notEqual(changedQuery, query);
    const changed = first.replace(query, changedQuery);
    assert.throws(() => transform(changed), /query body drift/);
    assert.throws(() => transform(changed, {canonicalCharacterSource: canonical.replace(query, changedQuery)}), /canonical query drift/);
  }
  assert.throws(() => transform(first.replace(storage, storage.replace('array<f32>', 'array<vec4f>'))), /declaration drift/);
  assert.throws(() => transform(transform()), /query body drift|collision/);
});

test('missing/duplicate query, missing entry/canonical/selector reject; comments are inert and unchanged', () => {
  assert.throws(() => transform('fn base() {}', {entryPoint: 'base'}), /characterBvhQuery/);
  assert.throws(() => transform(first + '\n' + query));
  assert.throws(() => transform(first, {entryPoint: 'missing'}));
  assert.throws(() => transform(first, {entryPoint: 'bad()'}), /entry point/);
  assert.throws(() => transform(first, {canonicalCharacterSource: null}), /canonical/);
  assert.throws(() => transform(first, {selector: {}}), /selector/);
  const comment = '// @group(3) qaCharacterRootCollision QaCharacterRootUniform\n';
  const source = comment + first, output = transform(source);
  assert.ok(output.startsWith(comment));
  assert.equal(output.replace(declaration, '').replace(prefixOf(output), ''), source);
  assert.equal(h.ray.createRayCharacterWGSL(), canonical);
});
