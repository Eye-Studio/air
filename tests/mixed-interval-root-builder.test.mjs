import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import vm from 'node:vm';
import { decodeTransportWorkload } from '../tools/candidates/transport-workload-binary.mjs';
import { createMixedIntervalRoot } from '../tools/candidates/mixed-interval-root.mjs';

const context = { window: {} }; vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const { functionRange } = context.window.EngineWgslModuleSelector;
const evidence = process.env.AIR_RELIEF_EVIDENCE_DIR
  || fileURLToPath(new URL('../docs/evidence/planet-regression-isolation-2026-10-30/', import.meta.url));
let source;
try {
  const capture = await decodeTransportWorkload(await readFile(join(evidence, 'actual-specular-tile5-frame22.airray')));
  source = new TextDecoder().decode(capture.sections.expand);
} catch (error) { if (error.code !== 'ENOENT') throw error; }

test('isolated interval root leaves canonical source intact and preserves explicit repair/overlap policy', { skip: !source }, () => {
  const before = source, original = functionRange(source, 'intersectGlobalReliefDistance').text;
  const candidate = createMixedIntervalRoot(source, functionRange);
  assert.equal(source, before);
  assert.equal(functionRange(source, 'intersectGlobalReliefDistance').text, original);
  assert.match(candidate, /fn mixedIntervalDistance\(/);
  assert.doesNotMatch(candidate, /fn intersectGlobalReliefDistance\(/);
  assert.match(candidate, /i % 4 == 0/);
  assert.match(candidate, /t \+ 64\.0 \/ rdLen/);
  assert.match(candidate, /mixedSegmentBounds\([^;]*2\.0\)/);
  assert.match(candidate, /fNext < 1e20/);
  assert.match(candidate, /tNext = ordinaryNext/);
  assert.match(candidate, /if \(!intervalSkip && !retryConservative && GLOBAL_RELIEF_OVERRELAX/);
});

test('interval root fails closed on policy drift and namespace collision', { skip: !source }, () => {
  const root = functionRange(source, 'intersectGlobalReliefDistance');
  const changed = source.slice(0, root.start) + root.text.replace('let miss = -1.0;', 'let miss = -2.0;') + source.slice(root.end);
  assert.throws(() => createMixedIntervalRoot(changed, functionRange), /policy drift/);
  assert.throws(() => createMixedIntervalRoot(source + '\nvar<private> mixedIntervalAttempts:u32;', functionRange), /collision/);
});
