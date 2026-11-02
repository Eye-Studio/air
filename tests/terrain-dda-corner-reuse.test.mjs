import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createTerrainDdaCornerReuseSource as transform } from '../shaders/webgpu/terrain-dda-corner-reuse.mjs';

const context = { window: {} };
vm.createContext(context);
for (const file of ['global-relief', 'ray-intersections', 'wgsl-module-selector'])
  vm.runInContext(readFileSync(new URL(`../shaders/webgpu/${file}.js`, import.meta.url), 'utf8'), context);
const { functionRange } = context.window.EngineWgslModuleSelector;
const generate = options => context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL(options);
const source = generate();
const name = 'intersectTerrainPatchLocalAt';
const before = functionRange(source, name);
const result = transform(source, functionRange);
const after = functionRange(result.source, name);
const loop = '  for (var step = 0; step < maxSteps; step = step + 1) {';
const topology = '    // Runtime topology: [a,c,b] then [b,c,d]';
const loads = text => text.slice(text.indexOf(loop) + loop.length, text.indexOf(topology));
const stateStart = after.text.indexOf('  // terrainDdaCornerReuse:');
const state = after.text.slice(stateStart, after.text.indexOf(loop));

test('actual shared generation: only corner setup changes, all other bytes remain exact', () => {
  assert.equal(result.originalFunction, before.text);
  assert.equal(result.replacementFunction, after.text);
  assert.ok(readFileSync(new URL('../shaders/webgpu/terrain-dda-corner-reuse.mjs', import.meta.url), 'utf8').split('\n').length <= 200);
  for (const globalRelief of [false, true]) {
    const original = generate({ globalRelief });
    const changed = transform(original, functionRange).source;
    const old = functionRange(original, name), current = functionRange(changed, name);
    assert.equal(changed.slice(0, current.start), original.slice(0, old.start));
    assert.equal(changed.slice(current.end), original.slice(old.end));
    for (const match of original.matchAll(/\bfn\s+(\w+)\s*\(/g))
      if (match[1] !== name) assert.equal(functionRange(changed, match[1]).text,
        functionRange(original, match[1]).text, match[1]);
    const restored = current.text.replace(state, '').replace(loads(current.text), loads(old.text));
    assert.equal(restored, old.text); // Includes triangle order, ties, math, step and exit guards.
  }
  assert.equal(result.cardinalCornerLoads, 2);
  assert.equal(result.diagonalCornerLoads, 4);
});

// Execute the actual extracted WGSL scalar assignments/branches (also valid JS),
// not a second handwritten implementation of the corner-reuse algorithm.
const execute = (text, setup, cells, corner) => new Function('terrainCornerLocalAt', 'cells', `
  const base=23, count=33, minX=-193.125, minZ=51.375, spacing=0.7;
  const vec3f=x=>[x,x,x];
  ${setup}
  const output=[];
  for (const [i,j] of cells) { ${loads(text)} output.push([a,b,c,d]); }
  return output;
`)(corner, cells);
const run = (cells, candidate) => {
  const calls = [];
  const corner = (base, i, j, count, minX, minZ, spacing) => {
    calls.push([i,j]);
    return [Math.fround(minX + Math.fround(i * spacing)),
      Math.fround(Math.sin(i * 19 + j * 7 + base) * 137),
      Math.fround(minZ + Math.fround(j * spacing)), count];
  };
  return { values: execute(candidate ? after.text : before.text, candidate ? state : '', cells, corner), calls };
};

for (const [di,dj] of [[1,0],[-1,0],[0,1],[0,-1]])
  test(`differential entering two corners: (${di},${dj})`, () => {
    const cells = Array.from({ length: 9 }, (_, k) => [12 + di*k, 12 + dj*k]);
    const fresh = run(cells, false), reused = run(cells, true);
    assert.deepEqual(reused.values, fresh.values);
    assert.equal(fresh.calls.length, 4*cells.length);
    assert.equal(reused.calls.length, 4 + 2*(cells.length-1));
    for (let k=1; k<cells.length; k++) {
      const old = new Set(fresh.calls.slice(4*(k-1),4*k).map(String));
      const entering = fresh.calls.slice(4*k,4*k+4).filter(p => !old.has(String(p)));
      assert.deepEqual(reused.calls.slice(4+2*(k-1),6+2*(k-1)), entering);
    }
  });

test('initial, diagonal, stationary and mixed turns agree with fresh loads', () => {
  const cells = [[12,12],[13,13],[12,14],[11,13],[12,12],[12,12],
    [13,12],[13,11],[12,11],[12,12]];
  assert.deepEqual(run(cells, true).values, run(cells, false).values);
  assert.equal(run(cells.slice(0,6), true).calls.length, 24);
});

test('strict rejection: source drift, anchors, reapplication, collisions and supplied range', () => {
  for (const invalid of [result.source, source + '\nvar ddaCornerI: i32;',
    source + '\n// terrainDdaCornerReuse:v1', source + '\n' + before.text,
    source.replace('let a = terrainCornerLocalAt', 'let a = otherCorner'),
    source.replace('bestT <= tCross', 'bestT < tCross'),
    source.replace('step < maxSteps', 'step <= maxSteps'),
    source.replace('clip.y + 1.0e-12', 'clip.y'),
    source.replace(topology, topology + '\n' + topology)])
    assert.throws(() => transform(invalid, functionRange));
  for (const range of [{ ...before, start: before.start+1 }, { ...before, end: source.length+1 },
    { ...before, text: before.text+' ' }, null])
    assert.throws(() => transform(source, () => range), /range drift/);
  assert.throws(() => transform(source, undefined), TypeError);
  assert.throws(() => transform(null, functionRange), TypeError);
  assert.throws(() => transform(source.slice(0,before.start)+source.slice(before.end), functionRange));
});
