import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { assessRetainedDofShape } from '../tools/dof-shape-assessment.mjs';

test('actual retained GPU frames fail the filled-aperture gate despite passing energy gates', async () => {
  const root = new URL('../docs/evidence/dof-binned-impulse-20261107/', import.meta.url);
  const current = await assessRetainedDofShape(fileURLToPath(root));
  const retained = JSON.parse(readFileSync(new URL('shape-assessment.json', root), 'utf8'));
  assert.deepEqual(current, retained);
  const scope = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-dof-binned-gather.js', import.meta.url), 'utf8'), scope);
  const source = scope.window.EngineShaderChunks.webgpuRay.createRayDofBinnedGatherWGSL();
  assert.equal(createHash('sha256').update(source).digest('hex'), current.sourceSha256);
  assert.equal(JSON.parse(readFileSync(new URL('assessment.json', root), 'utf8')).passed, true);
  assert.equal(current.passed, false);
  const large = current.results.filter(r => r.radius === 24);
  assert.equal(large.length, 6);
  for (const result of large) {
    assert.equal(result.passed, false);
    assert.ok(result.metrics.darkCoreFraction > .1);
    assert.deepEqual(result.limits, { normalizedL1: .25, darkCoreFraction: .05 });
  }
});
