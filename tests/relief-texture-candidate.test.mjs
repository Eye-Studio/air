import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { buildReliefTextureCandidate, RELIEF_TEXTURE_WIDTH } from '../tools/relief-texture-candidate.mjs';

// These are production-generated source/layout checks, not WGSL/GPU acceptance.
const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const originals = [buildBodyQueryStage(source, selector, groups, { readiness: true }),
  buildSkyQueryColorStage(source, selector, groups, { reference: true })];
const fn = (code, name) => selector.functionRange(code, name).text;
const declaration = '@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;';
function small(body = 'let value = globalRelief[0];') {
  return { id: 'small', entryPoint: 'main', code: declaration + '\n@compute @workgroup_size(1) fn main() {\n' + body + '\n}\n',
    bindGroups: [{ entries: [{ binding: 18, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } }] }],
    manifest: { retainedField: true } };
}
const build = stage => buildReliefTextureCandidate(stage, selector);

for (const stage of originals) {
  test(`${stage.id}: exact texture/count ABI and all unrelated stage fields/layouts survive`, () => {
    const snapshot = structuredClone(stage), result = build(stage);
    assert.deepEqual(stage, snapshot);
    for (const key of Object.keys(stage).filter(k => !['code', 'bindGroups', 'manifest'].includes(k))) assert.deepEqual(result[key], stage[key]);
    assert.equal(result.entryPoint, stage.entryPoint);
    assert.equal(result.manifest.width, 1024);
    assert.equal(RELIEF_TEXTURE_WIDTH, 1024);
    assert.equal(result.manifest.format, 'r32uint');
    assert.equal(result.manifest.metadataBytes, 16);
    assert.equal(result.manifest.filtering, false);
    assert.equal(result.manifest.performanceAccepted, false);
    assert.equal(result.manifest.fullSceneAccepted, false);
    assert.match(result.manifest.activation, /^QA candidate only/);
    const entries = result.bindGroups[0].entries;
    assert.deepEqual(entries.find(e => e.binding === 18), { binding: 18, visibility: 4,
      texture: { sampleType: 'uint', viewDimension: '2d', multisampled: false } });
    assert.deepEqual(entries.find(e => e.binding === 19), { binding: 19, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } });
    assert.deepEqual(entries.filter(e => e.binding !== 18 && e.binding !== 19), stage.bindGroups[0].entries.filter(e => e.binding !== 18));
    assert.deepEqual(result.bindGroups.slice(1), stage.bindGroups.slice(1));
    assert.doesNotMatch(selector.maskStageComments(result.code), /\bglobalRelief\b/);
    // Returned nested values are independently owned, including unrelated layouts.
    result.bindGroups[0].entries[0].visibility = 0;
    result.manifest.slotOrder?.push('foreign');
    assert.deepEqual(stage, snapshot);
  });

  test(`${stage.id}: balanced inversion proves every original function differs only at relief reads/lengths`, () => {
    const result = build(stage), helper = result.manifest.readFunction;
    // The inverse scans complete helper(u32(index)) expressions recursively;
    // no regex can accidentally truncate nested descriptors or function calls.
    function invert(text) {
      const marker = helper + '(u32(';
      let out = '', cursor = 0;
      for (;;) {
        const at = text.indexOf(marker, cursor);
        if (at < 0) return out + text.slice(cursor);
        const begin = at + marker.length;
        let end = begin, depth = 1;
        for (; end < text.length && depth; end++) {
          if (text[end] === '(') depth++;
          if (text[end] === ')') depth--;
        }
        assert.equal(depth, 0);
        assert.equal(text[end], ')');
        out += text.slice(cursor, at) + 'globalRelief[' + invert(text.slice(begin, end - 1)) + ']';
        cursor = end + 1;
      }
    }
    for (const [, name] of selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      const restored = invert(fn(result.code, name)).replaceAll(result.manifest.countName + '.count', 'arrayLength(&globalRelief)');
      assert.equal(restored, fn(stage.code, name), name);
    }
    assert.ok(result.manifest.readCount > 0);
    assert.ok(result.manifest.arrayLengthCount > 0);
  });
}

test('helper returns raw float bits with zero OOB before texture access, never clamp-last or sampling', () => {
  const result = build(small()), { readFunction, countName, textureName } = result.manifest;
  assert.equal(fn(result.code, readFunction), `fn ${readFunction}(index: u32) -> f32 {
  if (index >= ${countName}.count) { return 0.0; }
  let coordinate = vec2i(i32(index & 1023u), i32(index >> 10u));
  return bitcast<f32>(textureLoad(${textureName}, coordinate, 0).x);
}`);
  assert.doesNotMatch(result.code, /textureSample|sampler|\bclamp\(|\bmin\(/);
  assert.ok(result.code.includes(`struct QaReliefTextureCount { count: u32, pad0: u32, pad1: u32, pad2: u32, }`));
  // Execute the helper's actual OOB condition, including zero and u32 wrap.
  const condition = fn(result.code, readFunction).match(/if \(([^)]+)\)/)[1].replace(countName + '.count', 'count');
  const rejects = new Function('index', 'count', `return ${condition};`);
  for (const count of [0, 1, 1023, 1024, 1025, 0xffffffff]) {
    assert.equal(rejects(count, count), true);
    assert.equal(rejects(0xffffffff, count), true);
    if (count) assert.equal(rejects(count - 1, count), false);
  }
  const coordinate = fn(result.code, readFunction).match(/let coordinate = vec2i\(i32\(([^)]+)\), i32\(([^)]+)\)\);/);
  const xFor = new Function('index', `return ${coordinate[1].replaceAll('1023u', '1023')};`);
  // JavaScript >>> matches WGSL's unsigned right shift on a u32 input.
  const yFor = new Function('index', `return ${coordinate[2].replace('>>', '>>>').replace('10u', '10')};`);
  for (const index of [0, 1, 1023, 1024, 1025, 0x7fffffff, 0x80000000, 0xffffffff]) {
    assert.equal(xFor(index), index % 1024);
    assert.equal(yFor(index), Math.floor(index / 1024));
    assert.equal(yFor(index) * 1024 + xFor(index), index);
  }
});

test('nested reads preserve exact index expressions and comments never become syntax', () => {
  const input = small(`// globalRelief[9] and arrayLength(&globalRelief) are not syntax
  /* outer globalRelief[1] /* nested globalRelief[2] */ */
  let a = globalRelief[u32(globalRelief[u32(globalRelief[15]) + 37u]) + 4u];
  let b = globalRelief[ /* ] globalRelief[ignored] */ (1 + i32(2)) ];
  let n = arrayLength(/* comment */ & globalRelief /* more */);
  let eq = globalRelief[0] == 0.0;
  let ok = true && (globalRelief[1] > 0.0);`);
  const result = build(input), { readFunction: read, countName } = result.manifest;
  assert.ok(result.code.includes(`${read}(u32(u32(${read}(u32(u32(${read}(u32(15))) + 37u))) + 4u))`));
  assert.ok(result.code.includes(`${read}(u32( /* ] globalRelief[ignored] */ (1 + i32(2)) ))`));
  assert.ok(result.code.includes(`let n = ${countName}.count;`));
  assert.ok(result.code.includes('// globalRelief[9] and arrayLength(&globalRelief) are not syntax'));
  assert.ok(result.code.includes('/* outer globalRelief[1] /* nested globalRelief[2] */ */'));
  assert.equal(result.manifest.readCount, 6);
  assert.equal(result.manifest.arrayLengthCount, 1);
});

for (const body of ['globalRelief[0] = 1.0;', 'globalRelief[0] += 1.0;', 'globalRelief[0]++;',
  'let p = &globalRelief[0];', 'let p = &(globalRelief[0]);', 'let all = globalRelief;',
  '(globalRelief[0]) = 1.0;', 'let p = & ( ( globalRelief[0] ) );', 'let value = object.globalRelief[0];',
  'let n = arrayLength(&globalRelief[0]);', 'let v = globalRelief[];',
  'let v = globalRelief[(1];', 'let v = globalRelief[1;', 'fn wrong(globalRelief: f32) {}']) {
  test(`unsupported globalRelief use fails closed: ${body}`, () => assert.throws(() => build(small(body))));
}

test('binding and helper namespace collisions reject, including reversed binding attributes', () => {
  for (const extra of ['@group(0) @binding(19) var<uniform> foreign: vec4u;',
    '@binding(19) @group(0) var<uniform> foreign: vec4u;',
    '@group(0) @binding(18) var<storage, read> foreign: array<f32>;',
    'fn qaReliefTextureRead() {}', 'const qaReliefTexture = 1;', 'struct QaReliefTextureCount { x: u32, }',
    'const qaReliefTextureCount = 1;']) {
    const stage = small(); stage.code += extra;
    assert.throws(() => build(stage), /collision|duplicate/);
  }
  for (const text of [declaration.replace('storage, read', 'storage, read_write'),
    declaration.replace('array<f32>', 'array<u32>'), declaration.replace('binding(18)', 'binding(17)')]) {
    const stage = small(); stage.code = stage.code.replace(declaration, text);
    assert.throws(() => build(stage), /readonly/);
  }
});

test('unsupported binding layouts reject without mutating caller state', () => {
  for (const edit of [g => { g[0].entries = []; }, g => { g[0].entries.push(structuredClone(g[0].entries[0])); },
    g => { g[0].entries.push({ binding: 19, visibility: 4, buffer: { type: 'uniform' } }); },
    g => { g[0].entries[0].buffer.type = 'storage'; }, g => { g[0].entries[0].buffer.hasDynamicOffset = true; },
    g => { g[0].entries[0].buffer.minBindingSize = 3; }, g => { g[0].entries[0].sampler = {}; },
    g => { g[0].entries[0].buffer.extra = true; }, g => { g[0].entries[0].visibility = 0; }]) {
    const stage = small(); edit(stage.bindGroups);
    const before = structuredClone(stage);
    assert.throws(() => build(stage), /layout/);
    assert.deepEqual(stage, before);
  }
});

test('stage/selector validation and unsupported source fail rather than producing partial replacements', () => {
  for (const stage of [null, {}, { ...small(), entryPoint: 'missing' }, { ...small(), bindGroups: [] },
    { ...small(), code: small().code.replace('globalRelief[0]', '1.0') }]) assert.throws(() => build(stage));
  assert.throws(() => buildReliefTextureCandidate(small(), { ...selector, maskStageComments: () => '' }), /offsets/);
  assert.throws(() => buildReliefTextureCandidate(small(), null), /complete/);
});
