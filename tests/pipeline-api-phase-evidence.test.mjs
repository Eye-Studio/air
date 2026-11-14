import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const capture = JSON.parse(await readFile(new URL('../docs/evidence/rocket-ui-recheck-20261114/current-source-api-phases-compiling.json', import.meta.url), 'utf8'));

test('actual intermediate export separates API receipt waits without accepting preview as ready', () => {
  assert.equal(capture.timestamp, '2026-11-14T12:48:19.276Z');
  assert.equal(capture.scene, 'rocket');
  const cache = capture.renderer.deviceSession.cache;
  assert.equal(cache.peakActiveBuilds, 1);
  assert.equal(cache.rejectedBuilds, 0);
  const phases = cache.compilationPhases;
  assert.equal(phases.dropped, 0);
  assert.equal(phases.records.length, 28);
  assert.equal(new Set(phases.records.map(r => r.id)).size, 28);
  const pipeline = phases.records.find(r => r.op === 'createComputePipelineAsync' && r.sourceChars === 73073);
  const diagnostics = phases.records.find(r => r.op === 'getCompilationInfo' && r.sourceChars === 73073);
  assert.equal(pipeline.entryPoint, 'directMain');
  assert.ok(Math.abs(pipeline.durationMs - 13914.2) < 0.001);
  assert.equal(diagnostics.durationMs, 186);
  const pending = phases.records.filter(r => r.status === 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].durationMs, null);
  assert.equal(capture.renderer.core.state, 'compiling');
  assert.equal(capture.renderer.reliefSource.state, 'queued');
  assert.equal(capture.framePerformance.context.viewReliefSchema, 3);
  assert.ok(capture.framePerformance.gpuPasses['pro-preview']);
});

test('same-session follow-up proves pending Direct completed while Glass continues', async () => {
  const next = JSON.parse(await readFile(new URL('../docs/evidence/rocket-ui-recheck-20261114/current-source-api-phases-core-ready.json', import.meta.url), 'utf8'));
  assert.equal(next.renderer.deviceSession.deviceId, capture.renderer.deviceSession.deviceId);
  const cache = next.renderer.deviceSession.cache;
  assert.equal(cache.peakActiveBuilds, 1);
  assert.equal(cache.rejectedBuilds, 0);
  const completed = cache.compilationPhases.records.find(r => r.id === 28);
  assert.equal(completed.status, 'fulfilled');
  assert.equal(completed.startedMs, capture.renderer.deviceSession.cache.compilationPhases.records.find(r => r.id === 28).startedMs);
  assert.equal(completed.durationMs, 81786.5);
  assert.equal(next.renderer.core.state, 'ready');
  assert.equal(next.renderer.reliefSource.waitingFor, 'active-image');
  const pending = cache.compilationPhases.records.filter(r => r.status === 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].entryPoint, 'glassMain');
  assert.equal(pending[0].sourceChars, 85466);
});
