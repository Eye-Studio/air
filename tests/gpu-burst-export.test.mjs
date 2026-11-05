import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const limitDeclaration = source.match(/const GPU_BURST_FRAME_LIMIT = (\d+);/);
assert.ok(limitDeclaration, 'production burst limit must remain explicit');
const limit = Number(limitDeclaration[1]);
assert.ok(Number.isSafeInteger(limit) && limit > 0 && limit <= 240, 'burst must remain finite and bounded');
const start = source.indexOf('  let gpuBurstSubmitted = false;', source.indexOf('function render(timeMs)'));
const end = source.indexOf('  const rafNow', start);
assert.ok(start > 0 && end > start, 'extract the production render scheduling branch');
const branch = new vm.Script(`(() => {\n${source.slice(start, end)}\ngpuBurstSubmitted = true;\n})()`);
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(frames = 0) {
  const appended = [], snapshots = [], errors = [], fences = [];
  const status = { textContent: '' }, run = { disabled: true };
  const raw = { samples: [{ frame: 9, cpuMs: 1.25 }, { frame: 10, cpuMs: 2.5 }],
    label: 'raw "samples"\n% & + # \u03bb', nested: { zero: 0, enabled: false, missing: null } };
  let rafs = 0, timers = 0;
  const document = {
    getElementById: id => id === 'gpuBurstStatus' ? status : id === 'gpuBurstRun' ? run : null,
    createElement: tagName => ({ tagName, style: {} }),
    body: { append: node => appended.push(node) },
  };
  const context = vm.createContext({
    gpuBurstQA: true, gpuBurstStopped: false, gpuBurstFrames: frames,
    GPU_BURST_FRAME_LIMIT: limit, sceneClosed: false, document,
    framePerf: { snapshot: (...args) => { snapshots.push(args); return raw; } },
    rhi: { waitForGpu: () => new Promise(resolve => fences.push(resolve)) },
    scheduleSceneFrame: () => rafs++, scheduleSceneRenderTimer: () => timers++,
    console: { error: error => errors.push(error) },
  });
  return { context, appended, snapshots, errors, fences, status, run, raw, document,
    render: () => branch.runInContext(context, { timeout: 1000 }),
    get rafs() { return rafs; }, get timers() { return timers; } };
}

test('real render branch exports raw JSON exactly once at the finite submitted-frame limit', async () => {
  const f = fixture();
  for (let frame = 1; frame <= limit; frame++) {
    f.render();
    await settle();
    assert.equal(f.fences.length, frame, 'one fence per submitted frame');
    assert.equal(f.context.gpuBurstFrames, frame - 1, 'count only retired submissions');
    assert.equal(f.appended.length, 0, 'no export before the final fence');
    f.fences[frame - 1]();
    await settle();
    assert.equal(f.context.gpuBurstFrames, frame);
    if (frame < limit) {
      assert.equal(f.snapshots.length, 0);
      assert.equal(f.appended.length, 0);
      assert.equal(f.run.disabled, true);
      assert.equal(f.timers, frame);
    }
  }
  assert.equal(f.context.gpuBurstStopped, true);
  assert.equal(f.run.disabled, false);
  assert.match(f.status.textContent, /COMPLETE.*not foreground\/browser FPS/);
  assert.equal(f.snapshots.length, 1);
  assert.equal(f.snapshots[0].length, 2);
  assert.equal(f.snapshots[0][0], f.document);
  assert.equal(f.snapshots[0][1], true, 'request chronological raw samples');
  assert.deepEqual(f.appended.map(node => [node.tagName, node.id]),
    [['pre', 'gpuBurstReport'], ['a', 'gpuBurstDownload']]);
  const [report, download] = f.appended;
  const expected = { scope: 'bounded submitted GPU frames, not foreground FPS', frames: limit, snapshot: f.raw };
  assert.equal(report.textContent, JSON.stringify(expected));
  assert.deepEqual(JSON.parse(report.textContent), expected);
  assert.equal(download.download, 'gpu-burst.json');
  const prefix = 'data:application/json;charset=utf-8,';
  assert.equal(download.href, prefix + encodeURIComponent(report.textContent));
  const decoded = decodeURIComponent(download.href.slice(prefix.length));
  assert.equal(decoded, report.textContent);
  assert.deepEqual(JSON.parse(decoded), expected);
  assert.equal(f.rafs, 1);
  assert.equal(f.timers, limit - 1);
  f.render();
  await settle();
  assert.equal(f.fences.length, limit, 'stopped burst cannot submit more diagnostic work');
  assert.equal(f.context.gpuBurstFrames, limit);
  assert.equal(f.snapshots.length, 1);
  assert.equal(f.appended.length, 2);
  assert.equal(f.rafs, 2, 'ordinary RAF scheduling resumes');
  assert.deepEqual(f.errors, []);
});

test('scene closure before the final fence resolves prevents raw export and completion work', async () => {
  const f = fixture(limit - 1);
  f.render();
  await settle();
  assert.equal(f.fences.length, 1);
  f.context.sceneClosed = true;
  f.fences[0]();
  await settle();
  assert.equal(f.context.gpuBurstFrames, limit - 1);
  assert.equal(f.snapshots.length, 0);
  assert.equal(f.appended.length, 0);
  assert.equal(f.status.textContent, '');
  assert.equal(f.run.disabled, true);
  assert.equal(f.rafs, 0);
  assert.equal(f.timers, 0);
  assert.deepEqual(f.errors, []);
});
