import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildCharacterShadowPackedRead as build} from '../shaders/webgpu/character-shadow-packed-read.mjs';

const h = await loadRayTransport('direct'), selector = h.window.EngineWgslModuleSelector;
const canonical = h.ray.createRayCharacterWGSL(), originalQuery = selector.functionRange(canonical, 'characterBvhQuery').text;
const scalarName = 'qaCharacterShadowPackedScalarQuery', readName = 'qaCharacterShadowPackedScalarRead';
const declaration = '@group(0) @binding(7) var<storage, read> characterTris: array<f32>;';
const options = {entryPoint: 'directMain', storageBytes: 16 * 1024 * 1024, selector, canonicalCharacterSource: () => canonical};
const params = wet => ({maxSpheres: 32, primaryWater: wet, worldGeometry: true, orbitalGeometry: false,
  cloudTransport: false, globalRelief: true, lineLighting: true, proPrimarySkyMiss: true,
  reliefDirectionalBounds: !wet, solarParentDirectionalBounds: !wet,
  reliefSourceCapability: wet ? 'full' : 'point-pair-v3-v4'});
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const fixtures = [];
for (const kind of ['direct', 'specular']) for (const wet of [false, true]) {
  const graph = h.manifest[`build${kind === 'direct' ? 'Direct' : 'Specular'}TransportWGSL`](ray, params(wet));
  fixtures.push({kind, wet, graph, source: graph.files[`${kind}-lighting.wgsl`], entryPoint: `${kind}Main`});
}
const first = fixtures[0].source;
const transform = (source = first, extra = {}) => build(source, {...options, ...extra});
const fn = (source, name) => selector.functionRange(source, name).text;
const scalarRestore = source => source.replace(`fn ${scalarName}(`, 'fn characterBvhQuery(')
  .replace(new RegExp(`${readName}\\(([^()]*)\\)`, 'g'), 'characterTris[$1]');
function globals(source) {
  const names = [...selector.maskStageComments(source).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  for (const name of names) { const range = selector.functionRange(source, name); source = source.slice(0, range.start) + source.slice(range.end); }
  return source.replace(/\s+/g, ' ').trim();
}
function restoreFast(query) {
  const old = originalQuery;
  query = query.replace(/  let qaCharacterShadowPackedLength[\s\S]*?(?=  var node = 0;)/, '');
  const oldNodes = old.slice(old.indexOf('    let lo ='), old.indexOf('    let parallel ='));
  query = query.replace(/    if \(b < 0[\s\S]*?(?=    let parallel =)/, oldNodes);
  query = query.replace('i32(qaCharacterShadowPackedNode0.w)', 'i32(characterTris[b + 3])')
    .replace('i32(qaCharacterShadowPackedNode1.w)', 'i32(characterTris[b + 7])');
  const oldTriangles = old.slice(old.indexOf('      let a ='), old.indexOf('      let hit ='));
  return query.replace(/      if \(t < 0[\s\S]*?(?=      let hit =)/, oldTriangles);
}

for (const f of fixtures) test(`${f.kind} wet=${f.wet}: actual combined local source, exact arithmetic/order/fallback and bindings`, () => {
  const snapshot = JSON.stringify(f.graph), output = transform(f.source, {entryPoint: f.entryPoint});
  assert.equal(scalarRestore(fn(output, scalarName)), originalQuery, 'complete original scalar traversal survives');
  const fast = fn(output, 'characterBvhQuery');
  assert.equal(restoreFast(fast), originalQuery, 'only load regions and fallback guards differ');
  assert.equal((fast.match(/= characterShadowWords4\[/g) || []).length, 5);
  assert.match(fast, /let a = qaCharacterShadowPackedTriangle0\.xyz;/);
  assert.match(fast, /let c = vec3f\(qaCharacterShadowPackedTriangle0\.w, qaCharacterShadowPackedTriangle1\.x, qaCharacterShadowPackedTriangle1\.y\);/);
  assert.match(fast, /let d = vec3f\(qaCharacterShadowPackedTriangle1\.z, qaCharacterShadowPackedTriangle1\.w, qaCharacterShadowPackedTriangle2\.x\);/);
  const restoredDeclaration = output.replace('@group(0) @binding(7) var<storage, read> characterShadowWords4: array<vec4f>;', declaration);
  assert.equal(globals(restoredDeclaration), globals(f.source));
  assert.equal(selector.selectStageModuleSource(output, f.entryPoint), output);
  assert.equal(JSON.stringify(f.graph), snapshot, 'input graph untouched');
  assert.ok(f.source.includes(declaration));
});

test('actual unsplit Direct/Specular dry/wet stage sources also assemble without automatic registration', () => {
  for (const kind of ['direct', 'specular']) for (const wet of [false, true]) {
    const source = h.manifest.buildRayPassWGSL(ray, kind, params(wet));
    const entryPoint = h.manifest.PASSES[kind].entryPoints.compute;
    const output = transform(source, {entryPoint});
    assert.match(output, /characterShadowWords4: array<vec4f>/);
    assert.equal(scalarRestore(fn(output, scalarName)), originalQuery);
  }
  assert.equal(h.ray.createRayCharacterWGSL(), canonical);
});

test('actual binding admission rejects short/tail/unsafe sizes before invoking any selector or factory', () => {
  const noCalls = {functionRange() {assert.fail('selector called before byte admission');}};
  for (const storageBytes of [undefined, null, 0, -16, 4, 8, 12, 15, 17, 20, 28, 31, 16.5, NaN, Infinity, '16', 2 ** 54, 2 ** 34])
    assert.throws(() => transform(first, {storageBytes, selector: noCalls, canonicalCharacterSource() {assert.fail('factory called');}}), /storageBytes/);
  for (const storageBytes of [16, 32, 64, 131264 * 4, 16 * 1024 * 1024])
    assert.ok(transform(first, {storageBytes}).includes('characterShadowWords4'));
});

test('configured prefix/captured base align, while misaligned bases reach scalar fallback before vector loads', () => {
  const scope = {window: {}};
  vm.runInNewContext(readFileSync(new URL('../engine/character/ray-lod.js', import.meta.url), 'utf8'), scope);
  const prefix = scope.window.EngineCharacterRayLod.MAX_TRIS * scope.window.EngineCharacterRayLod.FLOATS_PER_TRI + 24 * 8;
  assert.equal(prefix, 131264); assert.equal(prefix + 189599 * 8, 1648056);
  const query = fn(transform(), 'characterBvhQuery');
  const guard = query.match(/  if \((triBase < 0[^\n]+)\) \{/)[1];
  const useScalar = new Function('triBase', 'nodes', 'qaCharacterShadowPackedLength',
    'return ' + guard.replace(/u32\(triBase\)/g, '(triBase >>> 0)') + ';');
  for (const base of [8, 24, 1648056]) assert.equal(useScalar(base, base === 1648056 ? 189599 : 1, 4 * 1024 * 1024), false);
  for (const base of [9, 10, 11, 1648057, 1648058, 1648059, -1]) assert.equal(useScalar(base, 1, 4 * 1024 * 1024), true);
  assert.equal(useScalar(24, 4, 32), true, 'node table would start before buffer');
  assert.equal(useScalar(40, 1, 32), true, 'triangle base beyond binding');
  assert.ok(query.indexOf(`return ${scalarName}`) < query.indexOf('= characterShadowWords4['));
  assert.match(query, /qaCharacterShadowPackedLength < 8u/);
  assert.match(query, /qaCharacterShadowPackedLength < 16u/);
});

test('component adapter preserves capsule/UV scalar values, signed zero and negative/OOB zero; arrayLength stays scalar', () => {
  const source = first + `
fn qaPackedReadProbe() -> f32 {
  let b = -1;
  let index = i32(arrayLength(&characterTris));
  return characterTris[b] + characterTris[index];
}`;
  const output = transform(source, {entryPoint: 'qaPackedReadProbe'});
  assert.match(output, /i32\(\(arrayLength\(&characterShadowWords4\) \* 4u\)\)/);
  const adapter = fn(output, readName), body = adapter.slice(adapter.indexOf('{') + 1, -1)
    .replace(/arrayLength\(&characterShadowWords4\)/g, 'words.length').replace(/\bcharacterShadowWords4\b/g, 'words')
    .replace(/\bu32\(index\)/g, '(index >>> 0)').replace(/\b(\d+)u\b/g, '$1').replace(/word \/ 4/g, 'Math.floor(word / 4)');
  const read = new Function('words', 'index', body);
  const data = Float32Array.from({length: 64}, (_, i) => i / 8 - 2); data[3] = -0;
  const words = Array.from({length: data.length / 4}, (_, i) => Array.from(data.subarray(i * 4, i * 4 + 4)));
  for (let i = 0; i < data.length; i++) assert.ok(Object.is(read(words, i), data[i]), 'component ' + i);
  for (const i of [-2147483648, -2, -1, data.length, data.length + 1, 2147483647]) assert.equal(read(words, i), 0);
  const local = transform();
  for (const name of ['charCapsuleA', 'charCapsuleB', 'charCapsuleRadius']) {
    // These may be pruned from the local continuation; the full canonical body
    // is exercised below using itself as the selector entry point.
    const withReader = first + '\n' + fn(canonical, name);
    const count = (selector.maskStageComments(first).match(new RegExp(`\\bfn ${name}\\(`, 'g')) || []).length;
    const result = transform(count ? first : withReader, {entryPoint: name});
    assert.ok(fn(result, name).includes(readName));
  }
  const uv = fn(canonical, 'charTriUv'), uvSource = first.includes('fn charTriUv(') ? first : first + '\n' + uv;
  assert.match(fn(transform(uvSource, {entryPoint: 'charTriUv'}), 'charTriUv'), /tri \* 16 \+ 9 \+ slot \* 2/);
  assert.ok(local.includes('qaCharacterShadowPackedScalarQuery'));
});

test('declaration/body/canonical drift, unknown uses, writes, missing functions/entries and namespace collisions reject', () => {
  for (const source of [
    first.replace(declaration, declaration.replace('array<f32>', 'array<vec4f>')),
    first.replace(declaration, declaration.replace('binding(7)', 'binding(6)')),
    first.replace(declaration, declaration.replace('read>', 'read_write>')),
    first.replace('    let t0 = (lo - ro) / denominator;', '    let t0 = (lo - ro) * denominator;'),
    first.replace('if (stopOnHit) { return hit.x; }', 'if (stopOnHit) { return best; }'),
    first + '\nfn qaUnknown() -> f32 { return characterTris[index + 999]; }',
    first + '\nfn qaUnknown() -> f32 { return characterTris[other[b]]; }',
    first + '\nfn qaUnknown() -> f32 { return characterTris[foo()]; }',
    first + '\nfn qaUnknown() { characterTris[b] = 0.0; }',
    first + '\nfn qaUnknown() { let alias = &characterTris; }',
    first + '\nfn characterShadowWords4() {}',
    first + '\nfn qaCharacterShadowPackedCollision() {}',
    first + '\n@group(0) @binding(7) var<storage, read> duplicate: array<f32>;',
  ]) assert.throws(() => transform(source));
  assert.throws(() => transform(first, {canonicalCharacterSource: canonical.replace('var best = maxDist;', 'var best = 1.0;')}), /canonical query drift/);
  assert.throws(() => transform(first, {canonicalCharacterSource: null}), /canonical/);
  assert.throws(() => transform(first, {selector: {}}), /selector/);
  assert.throws(() => transform(first, {entryPoint: 'missing'}));
  assert.throws(() => transform('fn base() {}', {entryPoint: 'base'}), /characterBvhQuery/);
  assert.throws(() => transform(first + '\n' + originalQuery));
});

test('comments never authorize declaration/query edits or get replaced as scalar reads or insertion markers', () => {
  const comment = '// characterTris[unknown[nested]] arrayLength(&characterTris) characterShadowWords4 qaCharacterShadowPackedInsertion0\n';
  const output = transform(comment + first);
  assert.ok(output.includes(comment));
  const changed = first.replace(declaration, '/*' + declaration + '*/\n' + declaration.replace('array<f32>', 'array<f32, 4>'));
  assert.throws(() => transform(changed), /declaration drift/);
  const fake = '/*\n' + originalQuery + '\n*/\nfn base() {}';
  assert.throws(() => transform(fake, {entryPoint: 'base'}), /characterBvhQuery/);
});
