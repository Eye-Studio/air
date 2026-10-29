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

test('manual burst arms the existing render chain without scheduling a second chain', () => {
  const expression = source.match(/const gpuBurstManualQA = ([^;]+);/)[1];
  const decide = new Function('gpuBurstQA', 'location', `return ${expression}`);
  assert.equal(decide(false, { search: '?gpuBurstStart=manual' }), false);
  assert.equal(decide(true, { search: '?gpuBurstStart=manual' }), true);
  assert.equal(decide(true, { search: '' }), false);
  const start = source.indexOf("          const run = document.createElement('button');", source.indexOf('async function boot()'));
  const marker = '          document.body.append(run);';
  const text = source.slice(start, source.indexOf(marker, start) + marker.length);
  let click, button, removed = 0;
  const context = { gpuBurstStopped: true, gpuBurstFrames: 999, sceneClosed: false, status: {},
    document: { createElement: () => ({ style: {}, addEventListener: (_, fn) => { click = fn; } }),
      body: { append: value => { button = value; } }, getElementById: () => ({ remove: () => removed++ }) },
    requestAnimationFrame: () => assert.fail('manual arm created another RAF'),
    setTimeout: () => assert.fail('manual arm created another timer'), render: () => assert.fail('manual arm rendered synchronously') };
  vm.runInNewContext(text, context);
  click(); click();
  assert.equal(context.gpuBurstStopped, false);
  assert.equal(context.gpuBurstFrames, 0);
  assert.equal(button.disabled, true);
  assert.equal(removed, 1);
  context.sceneClosed = true; context.gpuBurstStopped = true; context.gpuBurstFrames = 123;
  click(); assert.equal(context.gpuBurstFrames, 123);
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
