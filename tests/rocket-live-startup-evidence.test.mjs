import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const receipt = JSON.parse(readFileSync(new URL('../docs/evidence/rocket-live-startup-20261116.json', import.meta.url)));
const ready = JSON.parse(readFileSync(new URL('../docs/evidence/rocket-live-core-ready-20261116.json', import.meta.url)));

test('same launch eventually finishes core while transport still blocks relief', () => {
  assert.equal(ready.renderer.core.state, 'ready');
  assert.equal(ready.renderer.reliefSource.waitingFor, 'active-image');
  const phases = ready.renderer.deviceSession.cache.compilationPhases.records;
  const formerlyPending = phases.find(p => p.id === 28);
  assert.equal(formerlyPending.status, 'fulfilled');
  assert.ok(Math.abs(formerlyPending.durationMs - 71533.2) < 0.001);
  assert.ok(phases.some(p => p.entryPoint === 'glassMain' && p.durationMs > 60000));
  assert.equal('uiControls' in ready, false);
});

test('live startup evidence identifies unfinished pipeline rather than certifying steady FPS', () => {
  assert.equal(receipt.scene, 'rocket');
  assert.equal(receipt.renderer.core.state, 'compiling');
  assert.equal(receipt.renderer.reliefSource.state, 'queued');
  const phases = receipt.renderer.deviceSession.cache.compilationPhases.records;
  const pending = phases.filter(p => p.status === 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].entryPoint, 'directMain');
  assert.equal(pending[0].sourceChars, 87397);
  assert.equal(pending[0].durationMs, null);
  assert.equal(receipt.framePerformance.context.renderWidth, 788);
  assert.equal(receipt.framePerformance.gpuFrame.count, 106);
  assert.ok(receipt.framePerformance.rafInterval.median > receipt.framePerformance.gpuFrame.median);
  assert.equal('uiControls' in receipt, false);
  assert.equal('assets' in receipt, false);
});
