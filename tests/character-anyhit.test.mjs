import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, source } = await loadRayTransport('direct');
const fn = name => builder.functionRange(source, name).text;

test('boolean BVH query stops only at an existing qualifying triangle', () => {
  const query = fn('characterBvhQuery');
  assert.match(query, /if \(hit\.x > 0\.0 && hit\.x < best\) \{\s*if \(stopOnHit\) \{ return hit\.x; \}\s*best = hit\.x;\s*found = true;/);
  const slab=query.replace(/\/\/[^\n]*/g,'').replace(/\s+/g,'');
  assert.ok(slab.includes('letparallel=abs(rd)<vec3f(1e-20);letdenominator=select(rd,vec3f(1.0),parallel);lett0=(lo-ro)/denominator;lett1=(hi-ro)/denominator;'));
  assert.ok(slab.includes('letlower=select(min(t0,t1),vec3f(0.001),parallel);letupper=select(max(t0,t1),vec3f(best),parallel);letnear=max(0.001,max(lower.x,max(lower.y,lower.z)));letfar=min(best,min(upper.x,min(upper.y,upper.z)));letoverlap=!any(parallel&((ro<lo)|(ro>hi)));'));
  assert.doesNotMatch(query,/for\s*\(var axis|1\.0\s*\/\s*(?:rd|denominator)/);
  assert.match(query, /node = i32\(characterTris\[b \+ 3\]\);/);
  assert.match(query, /return select\(-1\.0, best, found\);/);
  const blocked = fn('characterShadowBlocked');
  assert.match(blocked, /if \(u\.labMaterialParams\.z < -0\.5\)/);
  assert.match(blocked, /characterBvhQuery\([^\n]+, true\) > 0\.0;/);
  assert.match(blocked, /return characterShadowHitDistance\(ro, rd, maxDist\) > 0\.0;/);
});

test('nearest-distance callers retain non-early traversal and original capsule fallback', () => {
  assert.match(fn('characterBvhHit'), /return characterBvhQuery\(ro, rd, maxDist, nodes, triBase, false\);/);
  const distance = fn('characterShadowHitDistance');
  assert.match(distance, /return characterBvhHit\(ro, rd, maxDist,/);
  assert.doesNotMatch(distance, /characterBvhQuery/);
  assert.match(distance, /t > 0\.0 && t < maxDist && \(best < 0\.0 \|\| t < best\)/);
  assert.match(distance, /if \(!useCharacterShadowFallback\(\)\)/);
  assert.match(source, /let tChar = characterShadowHitDistance\(ro, dir, distToLight - 0\.02\);/);
});

test('triangle predicate and packet strides keep the existing silhouette contract', () => {
  const query = fn('characterBvhQuery');
  assert.match(query, /triBase - nodes \* 8 \+ node \* 8/);
  assert.match(query, /let t = triBase \+ tri \* 16;/);
  assert.match(query, /let hit = intersectTriangle\(ro, rd, a, c, d\);/);
  const triangle = fn('intersectTriangle');
  assert.match(triangle, /abs\(det\) < 1e-7/);
  assert.match(triangle, /t <= 0\.001/);
  assert.match(triangle, /u < 0\.0 \|\| u > 1\.0/);
  assert.match(triangle, /v < 0\.0 \|\| u \+ v > 1\.0/);
});
