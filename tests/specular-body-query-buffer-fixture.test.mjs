import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildSpecularBodyQueryBufferFixture } from '../tools/specular-body-query-buffer-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const fixture = await buildSpecularBodyQueryBufferFixture();
const { builder, manifest, ray } = await loadRayTransport('specular');
const options = { maxSpheres: 32, primaryWater: false, worldGeometry: true,
  globalRelief: true, cloudTransport: false };
const original = manifest.buildSpecularTransportWGSL(ray, options);
const candidate = manifest.buildSpecularTransportWGSL(ray, { ...options, specularBodyQuery: true });
const fn = (code, name) => builder.functionRange(code, name).text;
const floats = words => new Float32Array(Uint32Array.from(words).buffer);

test('fixture preserves actual original/producer/seeded entries and scene selection', () => {
  for (const [key, graph, file] of [
    ['baseline', original, 'specular-expand.wgsl'],
    ['bodyQuery', candidate, 'specular-body-query.wgsl'],
    ['expand', candidate, 'specular-expand.wgsl'],
  ]) {
    assert.equal(fn(fixture.shaders[key], 'specularMain'), fn(graph.files[file], 'specularMain')
      .replaceAll('textureDimensions(gbufHit0)', 'vec2u(7u,3u)'));
  }
  for (const [key, graph, names] of [
    ['baseline', original, ['traceOpaqueSceneResult', 'traceSceneResult', 'traceSceneEx', 'traceScene']],
    ['expand', candidate, ['specularTraceOpaqueSceneResultWithBody', 'specularTraceSceneResultWithBody']],
  ]) for (const name of names) {
    assert.equal(fn(fixture.shaders[key], name), fn(graph.files['specular-expand.wgsl'], name));
  }
  for (const name of ['Hit', 'GravityBodyHit', 'SceneTraceResult', 'SpecularCompactPixel',
    'SpecularContinuationLeaf', 'SpecularStageBase']) {
    const pattern = new RegExp(`struct ${name}\\s*\\{[^}]*\\}`);
    assert.equal(fixture.shaders.expand.match(pattern)[0], original.files['specular-expand.wgsl'].match(pattern)[0]);
  }
  assert.match(fixture.shaders.bodyQuery, /GravityBodyHit\(c.roots.x,c.flags.x,c.normalLine.xyz\)/);
  assert.match(fixture.shaders.expand, /GravityBodyHit\(temp.rd.x, temp.rd.y, temp.ro\)/);
});

test('four explicit common bindings, no textures, global cases and tile-local records', () => {
  assert.deepEqual(Object.keys(fixture.shaders), ['baseline', 'bodyQuery', 'expand']);
  for (const code of Object.values(fixture.shaders)) {
    assert.deepEqual([...code.matchAll(/@group\((\d+)\) @binding\((\d+)\)/g)].map(m => [+m[1], +m[2]]),
      [[0, 0], [0, 1], [0, 2], [0, 3]]);
    assert.doesNotMatch(code, /texture_|textureDimensions|textureLoad|textureStore|sampler/);
    assert.match(code, /return cases\[u32\(ro.x\)-1u\]/);
    assert.match(code, /return gid.y \* glassTile.extent.x \+ gid.x/);
    assert.match(code, /arrayLength\(&specularStageRecords\)/);
  }
  assert.equal(fixture.stride, 384);
  assert.equal(fixture.caseStride, 64);
  assert.ok(fixture.width % fixture.tileWidth);
  assert.ok(fixture.height % fixture.tileHeight);
  assert.match(fixture.scope, /NOT full-world/);
});

test('leaf history and control metadata use actual nested offsets, never padding', () => {
  const layouts = original.manifest.layouts;
  const byteOffset = (type, name) => layouts[type].members.find(member => member.name === name).offset;
  const leaf = byteOffset('SpecularCompactPixel', 'leaf');
  const hit = leaf + byteOffset('SpecularContinuationLeaf', 'hit');
  const expected = [];
  for (const [base, type, name, count] of [
    [leaf, 'SpecularContinuationLeaf', 'ro', 3],
    [leaf, 'SpecularContinuationLeaf', 'rd', 3],
    [hit, 'Hit', 't', 1], [hit, 'Hit', 'normal', 3],
    ...['isGravityBody', 'isCharacter', 'isRing', 'sphereId'].map(name => [hit, 'Hit', name, 1]),
  ]) {
    for (let component = 0; component < count; component++) {
      expected.push((base + byteOffset(type, name)) / 4 + component);
    }
  }
  assert.equal(fixture.leafOffsetBytes, leaf);
  assert.equal(fixture.leafOffsetBytes, 208);
  assert.deepEqual(fixture.meaningfulLeafWords, expected);
  assert.deepEqual(expected, [52, 53, 54, 56, 57, 58, 60, 64, 65, 66, 74, 75, 76, 80]);
  assert.equal(new Set(expected).size, expected.length);
  assert.ok(expected.every(word => word * 4 >= leaf && word * 4 < fixture.stride));
});

test('two whole-record frames preserve poison and cover selection/omission witnesses', () => {
  const coverage = new Set();
  for (const frame of fixture.frames) {
    const records = floats(frame.records), cases = floats(frame.cases);
    assert.equal(frame.records.length, fixture.width * fixture.height * 96);
    assert.equal(frame.cases.length, fixture.width * fixture.height * 16);
    let bodyWitnesses = 0;
    for (let i = 0; i < fixture.width * fixture.height; i++) {
      const r = records.subarray(i * 96, (i + 1) * 96);
      const c = cases.subarray(i * 16, (i + 1) * 16);
      assert.equal(r[16], i + 1, 'reflected origin selects global case');
      assert.ok([...r.subarray(52)].every(v => v < -800), 'entire leaf starts poisoned');
      const active = r[0] >= .5 && r[4] >= .5;
      assert.equal(frame.acceptedRows.includes(i), active);
      if (!active) { coverage.add('inactive'); continue; }
      const roots = [c[0], c[1], c[2], c[3], c[5], c[6], c[11]];
      const positive = roots.filter(v => v > 0);
      if (!positive.length) coverage.add('miss');
      for (const [name, slot] of [['sphere', 1], ['character', 2], ['ring', 3],
        ['hoop', 5], ['box', 6], ['line', 11]]) {
        if (c[slot] > 0 && c[slot] === Math.min(...positive)) coverage.add(name);
      }
      if (c[0] > 0 && c[0] === Math.min(...positive)) {
        coverage.add(c[4] > .5 ? 'terrain' : 'radial');
        // Omission reads this negative alias as t; reordered production replaces
        // the final ray with this non-ray normal. Both must differ on these rows.
        assert.notEqual(r[56], c[0]);
        assert.notDeepEqual([...r.subarray(16, 19)], [...c.subarray(8, 11)]);
        bodyWitnesses++;
      }
    }
    assert.ok(bodyWitnesses >= 2);
  }
  assert.deepEqual([...coverage].sort(), ['box', 'character', 'hoop', 'inactive', 'line', 'miss', 'radial', 'ring', 'sphere', 'terrain']);
  assert.notDeepEqual(fixture.frames[0].records, fixture.frames[1].records);
  assert.notDeepEqual(fixture.frames[0].cases, fixture.frames[1].cases);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('optional Naga validates three controlled-root modules, not GPU execution', {
  skip: !validator || !existsSync(validator),
}, () => {
  for (const [name, input] of Object.entries(fixture.shaders)) {
    const checked = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, `${name}: ${checked.stdout}${checked.stderr}`);
  }
});
