import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';

const window = {};
vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), {window});
const {functionRange, maskStageComments} = window.EngineWgslModuleSelector;

/** OFF exact-endpoint simplification. Finite lo<=hi implies computed endpoint
 * maps are monotone, including zero/subnormal widening. Expand still validates
 * endpoints, steps, overflow and FTZ crossings. Not a relaxed interval model. */
export function compactIntervalEnclose(source) {
  // The endpoint proof is valid only for this dependency contract. Comments or
  // unrelated global substrings cannot stand in for the actual function bodies.
  for (const name of ['airIvEnclose', 'airIvComputed', 'airIvPoint', 'airIvFinite', 'airIvInvalid', 'airIvHull', 'airIvValid', 'airIvEndpoint', 'airIvExpand', 'airIvOrdered', 'airIvFromOrdered']) {
    assert.equal(maskStageComments(functionRange(source, name).text), maskStageComments(functionRange(f32IntervalCoreWgsl, name).text), 'Interval dependency drift: ' + name);
  }
  const anchor = 'return airIvExpand(airIvHull(lower, upper), steps);';
  assert.equal(source.split(anchor).length, 2, 'Unique enclosure anchor required');
  assert.ok(source.includes('if (!airIvFinite(lo) || !airIvFinite(hi) || lo > hi) { return airIvInvalid(); }'));
  assert.ok(source.includes('let lower = airIvComputed(lo);') && source.includes('let upper = airIvComputed(hi);'));
  return source.replace(anchor, 'return airIvExpand(vec2f(lower.x, upper.y), steps);');
}
