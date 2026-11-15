import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const receipt = JSON.parse(readFileSync(new URL('../docs/evidence/rocket-live-startup-20261116.json', import.meta.url)));
const ready = JSON.parse(readFileSync(new URL('../docs/evidence/rocket-live-core-ready-20261116.json', import.meta.url)));
const lazy = JSON.parse(readFileSync(new URL('../docs/evidence/rocket-lazy-live-20261116.json', import.meta.url)));
const v4 = JSON.parse(readFileSync(new URL('../docs/evidence/rocket-lazy-v4-ready-20261116.json', import.meta.url)));

test('same lazy launch publishes pair v4 and drains preparation without starting Glass', () => {
  assert.equal(v4.renderer.reliefSource.current, 'point-pair-v3-v4');
  assert.equal(v4.renderer.reliefSource.state, 'ready');
  assert.equal(v4.framePerformance.context.viewReliefSchema, 4);
  assert.equal(v4.renderer.core.state, 'ready');
  assert.equal(v4.renderer.reflections.base, 'ready');
  const phases = v4.renderer.deviceSession.cache.compilationPhases.records;
  assert.equal(phases.some(p => p.status === 'pending'), false);
  assert.equal(phases.some(p => p.entryPoint === 'glassMain'), false);
  const local = phases.filter(p => p.stageId === 'directLighting').at(-1);
  assert.ok(Math.abs(local.durationMs - 141282.2) < 0.001);
  assert.equal(v4.renderer.deviceSession.cache.compilationPhases.dropped, 0);
});

test('live lazy Rocket reaches base-ready without requesting Glass in the recorded view', () => {
  assert.equal(lazy.renderer.core.state, 'ready');
  assert.equal(lazy.renderer.reflections.base, 'ready');
  const phases = lazy.renderer.deviceSession.cache.compilationPhases.records;
  assert.equal(phases.some(p => p.entryPoint === 'glassMain'), false);
  const local = phases.find(p => p.stageId === 'directLighting');
  assert.equal(local.sourceChars, 87397);
  assert.ok(Math.abs(local.durationMs - 72183.6) < 0.001);
  assert.ok(phases.some(p => p.stageId === 'transmissionFallback' && p.status === 'fulfilled'));
  assert.ok(phases.some(p => p.entryPoint === 'primaryGlassDemandMain' && p.status === 'fulfilled'));
  assert.ok(phases.some(p => p.stageId === 'trace' && p.status === 'pending'));
  assert.equal('uiControls' in lazy, false);
});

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
