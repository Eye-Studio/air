import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');
function fixture() {
  const window = {};
  const document = { visibilityState: 'visible', hasFocus: () => true };
  vm.runInNewContext(source, { window, document });
  return { api: window.EngineFramePerf, document };
}

test('raw timing export is opt-in, chronological after wrap and detached', () => {
  const { api, document } = fixture();
  const owner = api.createFramePerfSession({ capacity: 8 });
  for (let i = 1; i <= 12; i++) {
    owner.noteCpuFrame({ totalMs: i, shadowBvhMs: i / 2 }, i * 20, document);
    owner.noteGpuSample({ gpuFrameMs: i + 1, gpuPassMs: { direct: i + 2 } });
  }
  assert.equal(Object.hasOwn(owner.snapshot(document), 'samples'), false);
  const raw = owner.snapshot(document, true).samples;
  assert.deepEqual(Array.from(raw.cpuTotal), [5,6,7,8,9,10,11,12]);
  assert.deepEqual(Array.from(raw.gpuPasses.direct), [7,8,9,10,11,12,13,14]);
  raw.cpuTotal.fill(1000);
  assert.equal(owner.snapshot(document).cpuTotal.median, 8.5);
  assert.equal(owner.snapshot(document, true).samples.cpuTotal[0], 5);
  owner.resetPresentationSamples();
  assert.equal(owner.snapshot(document, true).samples.cpuTotal.length, 0);
  assert.deepEqual(Object.keys(owner.snapshot(document, true).samples.gpuPasses), []);
});

test('raw export preserves only accepted finite samples', () => {
  const { api, document } = fixture();
  const owner = api.createFramePerfSession();
  owner.noteCpuFrame({ totalMs: NaN, shadowBvhMs: -1 }, 20, document);
  owner.noteGpuSample({ gpuFrameMs: Infinity });
  const raw = owner.snapshot(document, true).samples;
  assert.equal(raw.cpuTotal.length, 0);
  assert.equal(raw.cpuShadowBvh.length, 0);
  assert.equal(raw.gpuFrame.length, 0);
});
