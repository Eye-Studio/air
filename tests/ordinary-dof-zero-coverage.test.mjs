import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-finish-entry.js', import.meta.url), 'utf8'), context);
const source = context.window.EngineShaderChunks.webgpuRay.createRayFinishDofWGSL();

function functionText(name) {
  const start = source.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, `${name} exists in generated WGSL`);
  const open = source.indexOf('{', start);
  let depth = 1;
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`${name} has a closing brace`);
}

const gather = functionText('proGatherSample');
const smoothstep = (lo, hi, x) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
function coverage(centerDepth, sampleDepth, centerCoc, sampleCoc, offsetLen) {
  const maxCoc = Math.max(centerCoc, sampleCoc);
  const depthW = 1 - smoothstep(0, Math.max(maxCoc * 0.35, 0.5), Math.abs(sampleDepth - centerDepth) * 0.5);
  const diskW = 1 - smoothstep(maxCoc * 0.92, maxCoc + 0.01, offsetLen);
  return { depthW, diskW };
}
// Scalar radiance oracle: deliberately preserve the positive-weight arithmetic.
function gatherScalar(depthW, diskW, fetchRadiance) {
  const weight = depthW * diskW;
  if (weight <= 0) return [0, 0];
  return [fetchRadiance() * weight, weight];
}

test('generated ordinary DOF rejects zero coverage before its only radiance fetch', () => {
  assert.match(gather, /let\s+weight\s*=\s*depthW\s*\*\s*diskW\s*;/);
  assert.match(gather, /let\s+weight\s*=\s*depthW\s*\*\s*diskW\s*;\s*if\s*\(weight\s*<=\s*0\.0\)\s*\{\s*return\s+vec4f\(0\.0\);\s*\}\s*let\s+sampleFx\s*=\s*proOutputRadiance\(sp\);/);
  assert.equal((gather.match(/proOutputRadiance\s*\(/g) || []).length, 1);
  assert.match(gather, /return\s+vec4f\(sampleFx\s*\*\s*weight,\s*weight\);/);
  assert.match(gather, /let depthW = 1\.0 - smoothstep\(0\.0, max\(maxCoc \* 0\.35, 0\.5\), depthDiff \* 0\.5\);/);
  assert.match(gather, /let diskW = 1\.0 - smoothstep\(maxCoc \* 0\.92, maxCoc \+ 0\.01, offsetLen\);/);
});

test('Smooth, jittered and three-tap ordinary DOF all use the guarded helper', () => {
  const screen = functionText('proScreenDofColor');
  assert.match(screen, /if \(u\.flags1\.w > 2\.5\)[\s\S]*i < 16[\s\S]*proGatherSample\(/);
  assert.match(screen, /else if \(u\.flags1\.w > 1\.5\)\s*\{\s*let tap = proGatherSample\(/);
  assert.match(screen, /else\s*\{\s*for \(var s = 0; s < 3;[\s\S]*proGatherSample\(/);
  assert.equal((screen.match(/proGatherSample\(/g) || []).length, 3);
  assert.match(screen, /return acc \/ max\(wsum, 0\.001\);/);
});

test('zero disk or depth coverage returns exact zero without fetching finite or invalid radiance', () => {
  const outsideDisk = coverage(10, 10, 4, 4, 5);
  const outsideDepth = coverage(10, 100, 4, 4, 0);
  assert.deepEqual(outsideDisk, { depthW: 1, diskW: 0 });
  assert.deepEqual(outsideDepth, { depthW: 0, diskW: 1 });
  for (const { depthW, diskW } of [outsideDisk, outsideDepth, { depthW: 0, diskW: 0 }]) {
    for (const radiance of [0, -12, 65504, Infinity, -Infinity, NaN]) {
      let fetches = 0;
      assert.deepEqual(gatherScalar(depthW, diskW, () => { fetches++; return radiance; }), [0, 0]);
      assert.equal(fetches, 0);
    }
  }
});

test('positive coverage keeps finite radiance and normalization semantics unchanged', () => {
  const partial = coverage(10, 10.5, 4, 4, 3.9);
  assert.ok(partial.depthW > 0 && partial.depthW < 1);
  assert.ok(partial.diskW > 0 && partial.diskW < 1);
  for (const { depthW, diskW } of [partial, { depthW: 1, diskW: 1 }, { depthW: 1e-6, diskW: 0.5 }]) {
    for (const radiance of [0, -12, 0.001, 1, 65504]) {
      let fetches = 0;
      const tap = gatherScalar(depthW, diskW, () => { fetches++; return radiance; });
      const weight = depthW * diskW;
      assert.deepEqual(tap, [radiance * weight, weight]);
      assert.equal(fetches, 1);
      assert.ok(tap.every(Number.isFinite));
      const center = 3;
      assert.equal((center + tap[0]) / (1 + tap[1]), (center + radiance * weight) / (1 + weight));
    }
  }
});

test('positive coverage does not silently sanitize nonfinite radiance', () => {
  for (const radiance of [Infinity, -Infinity, NaN]) {
    let fetches = 0;
    const tap = gatherScalar(0.5, 0.25, () => { fetches++; return radiance; });
    assert.deepEqual(tap, [radiance * 0.125, 0.125]);
    assert.equal(fetches, 1);
  }
});
