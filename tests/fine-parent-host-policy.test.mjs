import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { hasFineParentTraceHint } from '../engine/terrain/fine-parent-trace-admission.mjs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const start = app.indexOf('function shouldUseFineParentDomain(');
const end = app.indexOf('\nfunction createSceneScope()', start);
assert.ok(start > 0 && end > start);
const context = { URLSearchParams };
vm.runInNewContext(app.slice(start, end), context);
const choose = patch => context.shouldUseFineParentDomain({ globalRelief: true,
  hostname: 'localhost', search: '?framePerf=1&fineParentDomain=1', ...patch });

test('fine parent domain is a loopback-only explicit diagnostic opt-in', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) assert.equal(choose({ hostname }), true);
  for (const hostname of ['airengine.tech', '192.168.2.80', 'localhost.example']) assert.equal(choose({ hostname }), false);
  for (const search of ['', '?fineParentDomain=1', '?framePerf=1',
    '?framePerf=1&fineParentDomain=0', '?framePerf=1&fineParentDomain=1&fineParentDomain=1',
    '?framePerf=1&framePerf=0&fineParentDomain=1']) assert.equal(choose({ search }), false);
  assert.equal(choose({ globalRelief: false }), false);
});

test('initial, moving actor, camera and renderer share the immutable scene policy', () => {
  assert.match(app, /const fineParentDomain = shouldUseFineParentDomain/);
  for (const expression of [
    /EngineGlobalRelief\.createCameraStream\(\{[\s\S]*?fineParentDomain,/,
    /EngineGlobalRelief\.createStream\(\{[\s\S]*?fineParentDomain,/,
    /const payload = await window\.EngineGlobalRelief\.load\(\{\s*fineParentDomain,/,
    /window\.createRHI\(canvas, \{[\s\S]*?globalRelief: planetReliefPolicy\.global,\s*fineParentDomain,/,
    /EngineGlobalRelief\.load\(\{ radius: gravityBody\.radius, signal: sceneLifetime\.signal,\s*fineParentDomain \}/,
  ]) assert.match(app, expression);
});

test('actual RHI entrypoints reject domain hints before any data/bank mutation when disabled', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const methods = source.slice(source.indexOf('      uploadGlobalRelief('), source.indexOf('      needsReliefRealFrame()'));
  assert.ok(methods.startsWith('      uploadGlobalRelief('));
  for (const fineParentDomain of [false, true]) {
    let uploads = 0, allocations = 0, histories = 0;
    const context = { Float32Array, fineParentDomain, Object, Error, AggregateError,
      disposed: false, reliefSourcePolicy: 'adaptive', proSceneBindGroups: [], uniformBuffers: [],
      mutableRigidResources() {}, checkOpen() {},
      window: { EngineFineParentTraceBounds: { hasFineParentTraceHint } },
      proPipelines: { reliefSourceCapability: 'full', markReliefPublication() { histories++; } },
      sceneBuffers: { uploadGlobalRelief() { uploads++; }, prepareGlobalRelief() {
        allocations++; return { buffer: {}, dispose() {} };
      } },
    };
    vm.runInNewContext(`this.owner = ({${methods}});`, context);
    // A classification-only fixture: actual payload validation has separate RHI tests.
    const packet = new Float32Array(16); packet[0] = 1; packet[15] = 16;
    if (!fineParentDomain) {
      assert.throws(() => context.owner.uploadGlobalRelief(packet), /prepared matching consumer/);
      assert.throws(() => context.owner.prepareGlobalRelief(packet), /prepared matching consumer/);
      assert.deepEqual([uploads, allocations, histories], [0, 0, 0]);
    } else {
      context.owner.uploadGlobalRelief(packet);
      context.owner.prepareGlobalRelief(packet).dispose();
      assert.deepEqual([uploads, allocations, histories], [1, 1, 1]);
    }
  }
});
