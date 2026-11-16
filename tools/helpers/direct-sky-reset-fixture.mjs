import assert from 'node:assert/strict';
import { optimizeDirectSkyQueryInitialization } from '../../shaders/webgpu/direct-sky-query-initialization.mjs';

export function buildMaskedSkyResetGraph(host, base) {
  const build = () => host.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(base);
  return optimizeDirectSkyQueryInitialization(build(), {
    canonicalGraph: build(), functionRange: host.builder.functionRange,
  });
}

export function skyResetPoison(size) {
  assert.ok(Number.isSafeInteger(size) && size > 0 && size % 464 === 0);
  const words = new Uint32Array(size / 4).fill(0x7fc01234);
  // Stale pending state must not let an uncounted lane consume NaN coordinates.
  for (let record = 0; record < words.length; record += 116)
    for (let lane = 0; lane < 13; lane++) words[record + 19 + lane * 8] = 1;
  return words;
}
