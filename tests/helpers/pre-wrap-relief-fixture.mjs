// Explicit pre-wrap test history, never a renderer/tool admission expansion.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { RELIEF_WRAP_FAST_PATH } from '../../tools/relief-wrap-capture.mjs';

const historicalExpandPins = new Set([
  '3d1e4e514089cc2e0c5b99b4e19dc226df65ff8a4c4087a3ab35cefa034b0f7d',
  '64281e0ce67bc4f64b09e70349df1d21eb2aa6a493ae7c09f2647d64732284b3',
  'eda82bedf48ee09b832915e79e70affe7a26bb2dfa9ca8219d93573dc6b80c7e',
]);

export function historicalPreWrapSource(source, range) {
  const anchor = 'fn globalReliefWrapX(cx: i32, width: i32) -> i32 {';
  assert.equal(source.split(anchor).length, 2, 'one exact wrap declaration');
  const wrap = range(source, 'globalReliefWrapX');
  const addedPrefix = anchor
    + '\n  // Most filtered neighbors are already in range or cross one longitude seam.'
    + RELIEF_WRAP_FAST_PATH;
  const originalTail = `  // Keep remainder operands nonnegative on every backend, including at ix=-1.
  // -1-cx also stays representable when cx is the minimum signed integer.
  if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
  return cx % width;
}`;
  assert.equal(wrap.text, addedPrefix + originalTail, 'only the admitted exact wrap addition');
  assert.equal(wrap.text.split(RELIEF_WRAP_FAST_PATH).length, 2, 'one exact guard in wrap function');
  const historical = anchor + '\n' + originalTail;
  return source.slice(0, wrap.start) + historical + source.slice(wrap.end);
}

export function historicalPreWrapGraph(current, range, expectedExpandSha) {
  assert.ok(historicalExpandPins.has(expectedExpandSha), 'original full/single/fused Expand pin required');
  const graph = { ...current, files: { ...current.files } };
  for (const file of ['specular-expand.wgsl', 'specular-lighting.wgsl', 'specular-solar-lighting.wgsl']) {
    graph.files[file] = historicalPreWrapSource(current.files[file], range);
  }
  assert.equal(createHash('sha256').update(graph.files['specular-expand.wgsl']).digest('hex'), expectedExpandSha,
    'required original pre-wrap audited SHA; unexpected drift is not normalized');
  return graph;
}
