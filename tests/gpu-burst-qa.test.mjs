import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');

test('GPU burst is explicit loopback precision QA only, never ordinary scene admission', () => {
  const expression = source.match(/const gpuBurstQA = ([^;]+);/)[1];
  const decide = new Function('precisionQA', 'framePerfEnabled', 'location', `return ${expression}`);
  for (const precision of [false, true]) for (const perf of [false, true])
    assert.equal(decide(precision, perf, { search: '?gpuBurst=1' }), precision && perf);
  assert.equal(decide(true, true, { search: '' }), false);
  assert.match(source, /if \(typeof rhi.waitForGpu !== 'function'\) throw Error/);
});

test('burst scheduler fences after submission, bounds work, and stops on scene closure', async () => {
  const start = source.indexOf('  if (gpuBurstQA && !gpuBurstStopped)'), end = source.indexOf('  const rafNow', start);
  const text = source.slice(start, end);
  const events = [], status = {};
  let retire;
  const context = { gpuBurstQA: true, gpuBurstStopped: false, gpuBurstFrames: 0, GPU_BURST_FRAME_LIMIT: 2,
    sceneClosed: false, framePerf: null, document: { getElementById: () => status }, performance: { now: () => 1 },
    rhi: { waitForGpu: () => { events.push('fence'); return new Promise(resolve => { retire = resolve; }); } },
    requestAnimationFrame: () => events.push('raf'), setTimeout: () => events.push('timer'), render() {}, console };
  const run = () => vm.runInNewContext(text, context);
  run(); events.push('submitted');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['submitted', 'fence']);
  retire(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['submitted', 'fence', 'timer']);
  run(); await new Promise(resolve => setImmediate(resolve)); retire();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.gpuBurstStopped, true); assert.equal(context.gpuBurstFrames, 2);
  assert.match(status.textContent, /COMPLETE.*not foreground\/browser FPS/);
  context.gpuBurstStopped = false; run(); await new Promise(resolve => setImmediate(resolve));
  const count = events.length; context.sceneClosed = true; retire(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.length, count);
});
