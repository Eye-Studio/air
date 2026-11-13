import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { buildParentLocalTrace } from '../shaders/webgpu/parent-local-trace.mjs';
import { buildCachedParentLocalTrace } from '../shaders/webgpu/parent-local-cached-grid.mjs';

export function parentCacheFixture(field) {
  assert.equal(field.length, 12886552);
  assert.equal(createHash('sha256').update(field).digest('hex'), '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945');
  const f = at => field.readFloatLE(at * 4), cases = [];
  for (const grid of [{ name: 'coarse', width: f(2), height: f(3), offset: 16 },
    { name: 'fine', width: 602, height: 602, offset: f(9) }]) {
    const seen = new Set();
    for (const [x, y] of [[0, 0], [grid.width - 4, 0], [0, grid.height - 4], [grid.width - 4, grid.height - 4]])
      { cases.push({ ...grid, x, y }); seen.add(`${x}/${y}`); }
    for (let i = 0; seen.size < 2052; i++) {
      assert.ok(i < (grid.width - 3) * (grid.height - 3), 'Grid sampling cycle exhausted');
      const index = (i * 104729) % ((grid.width - 3) * (grid.height - 3));
      const x = index % (grid.width - 3), y = Math.floor(index / (grid.width - 3));
      if (seen.has(`${x}/${y}`)) continue;
      seen.add(`${x}/${y}`); cases.push({ ...grid, x, y });
    }
  }
  const input = Buffer.alloc(cases.length * 16);
  cases.forEach((c, i) => [c.x, c.y, c.width, c.offset].forEach((v, k) => input.writeUInt32LE(v, i * 16 + k * 4)));
  return { cases, input };
}

export function parentCacheShader(canonical, selectorSource, count) {
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 1000000);
  const window = {}; vm.runInNewContext(selectorSource, { window });
  const selector = window.EngineWgslModuleSelector;
  const original = selector.functionRange(buildParentLocalTrace(canonical, selector.functionRange), 'parentLocalGrid').text;
  let source = buildCachedParentLocalTrace(canonical, selector.functionRange);
  source += '\n' + original.replace('fn parentLocalGrid(', 'fn qaOriginalParentGrid(') + `
struct QaGridOutput { originalA:vec4f, originalB:vec4f, cachedA:vec4f, cachedB:vec4f, }
@group(1) @binding(0) var<storage,read> qaGridCases:array<vec4u>;
@group(1) @binding(1) var<storage,read_write> qaGridOutputs:array<QaGridOutput>;
@compute @workgroup_size(64) fn qaParentCacheMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=${count}u || gid.y!=0u || gid.z!=0u){return;}
  let c=qaGridCases[gid.x];
  let original=qaOriginalParentGrid(vec2i(c.xy),i32(c.z),i32(c.w));
  let cached=parentLocalGrid(vec2i(c.xy),i32(c.z),i32(c.w));
  qaGridOutputs[gid.x]=QaGridOutput(vec4f(original.dx,original.dy),
    vec4f(original.heights,select(0.0,1.0,original.valid),f32(gid.x+1u)),
    vec4f(cached.dx,cached.dy),vec4f(cached.heights,select(0.0,1.0,cached.valid),f32(gid.x+1u)));
}
`;
  source = selector.selectStageModuleSource(source, 'qaParentCacheMain');
  for (const match of [...source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+(\w+)\s*:[^;]+;/g)]) {
    const rest = source.replace(match[0], '');
    if (!new RegExp(`\\b${match[3]}\\b`).test(selector.maskStageComments(rest))) source = rest;
  }
  return source;
}

export function checkParentCache(fixture, bytes) {
  assert.equal(bytes.length, fixture.cases.length * 64);
  const counts = { coarse: 0, fine: 0 }, unique = { coarse: new Set(), fine: new Set() };
  fixture.cases.forEach((c, i) => {
    const at = i * 64;
    const values = Array.from({ length: 16 }, (_, k) => bytes.readFloatLE(at + k * 4));
    assert.ok(values.every(Number.isFinite), `finite cache row ${i}`);
    assert.equal(values[6], 1); assert.equal(values[14], 1);
    assert.equal(values[7], i + 1); assert.equal(values[15], i + 1);
    assert.ok(bytes.subarray(at, at + 32).equals(bytes.subarray(at + 32, at + 64)), `cache bit mismatch row ${i}`);
    assert.ok(Object.hasOwn(counts, c.name)); counts[c.name]++;
    unique[c.name].add(`${c.x}/${c.y}`);
  });
  assert.ok(counts.coarse > 0 && counts.fine > 0);
  return { rows: fixture.cases.length, ...counts, uniqueCoarse: unique.coarse.size, uniqueFine: unique.fine.size,
    bitExact: true, runtimeAdmitted: false,
    scope: 'Observed cached/original 4x4 scan agreement; not roots, image, cost or universal numerical acceptance' };
}
