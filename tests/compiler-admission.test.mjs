import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
const assignment = 'window.EngineWebGPUProPipelines = { createWebGPUProRenderPipelines, getProResourceContracts };';
assert.equal(source.split(assignment).length, 2, 'unique final production export anchor');
function load(inject = true) {
  const context = { window: { EngineRayPassManifest: {
    PRO_RENDER_CORE_ORDER: [], PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: [],
  } } };
  vm.createContext(context);
  vm.runInContext(inject ? source.replace(assignment,
    'window.EngineWebGPUProPipelines = { createWebGPUProRenderPipelines, getProResourceContracts, createCompilerAdmission };') : source, context);
  return context.window.EngineWebGPUProPipelines;
}
const create = load().createCompilerAdmission;
const deferred = () => { let resolve; const promise = new Promise(a => { resolve = a; }); return { promise, resolve }; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const outcome = promise => promise.then(value => ({ ok: true, value }), reason => ({ ok: false, reason }));
const options = (canStartBackground = () => true, assertOpen = () => {}) => ({ canStartBackground, assertOpen });
const background = { isBackground: () => true };

test('VM-only export injection leaves actual production API untouched', () => {
  assert.deepEqual(Object.keys(load(false)).sort(), ['createWebGPUProRenderPipelines', 'getProResourceContracts']);
  assert.equal(typeof create, 'function');
  assert.equal(source.includes('getProResourceContracts, createCompilerAdmission };'), false);
});

test('late foreground overtakes queued background, with no concurrent work', { timeout: 5000 }, async () => {
  const queue = create(options()), blocker = deferred(), entered = deferred(), calls = [];
  let active = 0, maximum = 0;
  const work = (name, wait) => async () => {
    active++; maximum = Math.max(maximum, active); calls.push(name);
    try { if (wait) { entered.resolve(); await wait; } return name; }
    finally { active--; }
  };
  const first = queue.enqueue(work('started', blocker.promise)); await entered.promise;
  const bg1 = queue.enqueue(work('bg1'), background), bg2 = queue.enqueue(work('bg2'), background);
  const foreground = queue.enqueue(work('late-foreground'));
  assert.equal(queue.snapshot().queued, 3);
  blocker.resolve();
  assert.equal(await first, 'started'); assert.equal(await foreground, 'late-foreground');
  await bg1; await bg2; await queue.whenIdle(); await settle();
  assert.deepEqual(calls, ['started', 'late-foreground', 'bg1', 'bg2']);
  assert.equal(maximum, 1); assert.equal(active, 0);
  assert.equal(queue.snapshot().running, false); assert.equal(queue.snapshot().queued, 0);
});

test('active-family gate holds background outside slot, permits foreground and progresses after notify', { timeout: 5000 }, async () => {
  let familyActive = true; const calls = [];
  const queue = create(options(() => !familyActive));
  const bg = queue.enqueue(() => calls.push('background'), background);
  await settle(); assert.equal(queue.snapshot().running, false); assert.equal(queue.snapshot().queued, 1);
  let idle = false; const drained = queue.whenIdle().then(() => { idle = true; });
  await queue.enqueue(() => calls.push('foreground')); await settle();
  assert.deepEqual(calls, ['foreground']); assert.equal(idle, false);
  familyActive = false; queue.notify(); await bg; await drained;
  assert.deepEqual(calls, ['foreground', 'background']);
});

test('classification is reevaluated at selection rather than fixed at enqueue', { timeout: 5000 }, async () => {
  let secondIsBackground = true, allowed = false; const calls = [];
  const queue = create(options(() => allowed));
  const first = queue.enqueue(() => calls.push('first'), background);
  const second = queue.enqueue(() => calls.push('second'), { isBackground: () => secondIsBackground });
  await settle(); assert.deepEqual(calls, []);
  secondIsBackground = false; queue.notify(); await second;
  assert.deepEqual(calls, ['second']); assert.equal(queue.snapshot().queued, 1);
  allowed = true; queue.notify(); await first; await queue.whenIdle();
  assert.deepEqual(calls, ['second', 'first']);
});

test('falsey synchronous and async failures preserve exact reasons and do not poison subsequent work', { timeout: 5000 }, async () => {
  const queue = create(options());
  for (const reason of [undefined, null, false, 0, '']) {
    const sync = outcome(queue.enqueue(() => { throw reason; }));
    const async = outcome(queue.enqueue(() => Promise.reject(reason)));
    const next = queue.enqueue(() => 17);
    assert.deepEqual(await sync, { ok: false, reason });
    assert.deepEqual(await async, { ok: false, reason });
    assert.equal(await next, 17);
  }
  await queue.whenIdle();
});

test('stop rejects gated queued work, drains waiters, is idempotent and forbids later enqueue', { timeout: 5000 }, async () => {
  const queue = create(options(() => false)); let executed = 0;
  const a = outcome(queue.enqueue(() => executed++, background));
  const b = outcome(queue.enqueue(() => executed++, background));
  await settle(); let idle = false;
  const drain = queue.whenIdle().then(() => { idle = true; });
  await settle(); assert.equal(idle, false);
  queue.stop(); queue.stop(); queue.notify();
  for (const result of [await a, await b]) { assert.equal(result.ok, false); assert.match(String(result.reason), /disposed/); }
  await drain; assert.equal(executed, 0); assert.equal(queue.snapshot().stopped, true);
  await assert.rejects(queue.enqueue(() => executed++), /disposed/);
  assert.equal(executed, 0);
});

test('stop rejects queued jobs but drains already-started work without cancelling it', { timeout: 5000 }, async () => {
  const queue = create(options()), entered = deferred(), work = deferred(); let executed = 0;
  const running = queue.enqueue(() => { executed++; entered.resolve(); return work.promise; });
  await entered.promise;
  const queued = outcome(queue.enqueue(() => assert.fail('queued job started after stop')));
  queue.stop(); assert.equal(queue.snapshot().running, true);
  assert.equal((await queued).ok, false);
  let drained = false; const idle = queue.whenIdle().then(() => { drained = true; });
  await settle(); assert.equal(drained, false);
  work.resolve('completed'); assert.equal(await running, 'completed'); await idle; await settle();
  assert.equal(executed, 1); assert.equal(queue.snapshot().running, false);
});

test('reserved but not executed work cannot start after stop', { timeout: 5000 }, async () => {
  const queue = create(options()); let executed = 0;
  const job = outcome(queue.enqueue(() => executed++));
  // pump reserves a job in one microtask; work executes in the next microtask.
  await Promise.resolve();
  assert.equal(queue.snapshot().running, true); assert.equal(executed, 0);
  queue.stop(); const result = await job; await queue.whenIdle();
  assert.equal(result.ok, false); assert.match(String(result.reason), /disposed/); assert.equal(executed, 0);
});

test('assertOpen and invalid/throwing callbacks reject safely without executing work or poisoning admission', { timeout: 5000 }, async () => {
  let open = false, executed = 0;
  const queue = create(options(() => true, () => { if (!open) throw Error('scene closed'); }));
  await assert.rejects(queue.enqueue(() => executed++), /scene closed/);
  assert.equal(executed, 0); open = true;
  assert.equal(await queue.enqueue(() => ++executed), 1);
  for (const bad of [null, false, 1, {}]) {
    assert.throws(() => queue.enqueue(bad), error => error.name === 'TypeError');
    assert.throws(() => queue.enqueue(() => {}, { isBackground: bad }), error => error.name === 'TypeError');
  }
  const classified = outcome(queue.enqueue(() => assert.fail('bad classifier work'), { isBackground() { throw Error('classification failed'); } }));
  const sibling = outcome(queue.enqueue(() => assert.fail('rejected batch sibling')));
  assert.match(String((await classified).reason), /classification failed/);
  assert.match(String((await sibling).reason), /classification failed/);
  assert.equal(await queue.enqueue(() => 23), 23); await queue.whenIdle();
  const invalidGate = create(options(null));
  const gated = await outcome(invalidGate.enqueue(() => assert.fail('invalid gate'), background));
  assert.equal(gated.ok, false); assert.equal(gated.reason.name, 'TypeError'); await invalidGate.whenIdle();
  const invalidOpen = create(options(() => true, null));
  const closed = await outcome(invalidOpen.enqueue(() => assert.fail('invalid assertOpen')));
  assert.equal(closed.ok, false); assert.equal(closed.reason.name, 'TypeError'); await invalidOpen.whenIdle();
});
