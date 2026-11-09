import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndirectTechniqueDemand } from '../rhi/indirect-technique-demand.mjs';

const frame = (requested = true, eligible = true, real = true) => ({ real, requested, eligible });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function fixture(overrides = {}) {
  let resolve, reject;
  const job = new Promise((yes, no) => { resolve = yes; reject = no; });
  const events = [];
  const status = { prepared: false, published: false, ready: false };
  let demand = false;
  let closed = false;
  const controller = createIndirectTechniqueDemand({
    prepare() { events.push('prepare'); return job; },
    setDemand(value) { events.push(['demand', value]); demand = value; },
    publish() {
      events.push('publish');
      const changed = status.published !== demand;
      status.published = demand;
      status.ready = demand;
      return changed;
    },
    getRuntimeStatus: () => status,
    isClosed: () => closed,
    ...overrides,
  });
  return { controller, events, status, resolve() { status.prepared = true; resolve(); }, reject,
    externalClose() { closed = true; } };
}

test('construction, inspection, menu/generated and unrequested frames never prepare', () => {
  const f = fixture();
  assert.equal(f.controller.getStatus().ready, false);
  assert.equal(f.controller.needsRealFrame(), false);
  assert.deepEqual(f.events, []);
  for (const input of [frame(false), frame(true, false), frame(true, true, false)]) {
    assert.equal(f.controller.beginFrame(input), false);
  }
  assert.equal(f.events.includes('prepare'), false);
  const count = f.events.length;
  for (let i = 0; i < 20; i++) f.controller.beginFrame(frame(true, true, false));
  assert.equal(f.events.length, count);
  assert.equal(f.controller.needsRealFrame(), true);
});

test('one pending preparation; completion never publishes; ON/OFF/re-enable reuse', async () => {
  const f = fixture();
  for (let i = 0; i < 20; i++) assert.equal(f.controller.beginFrame(frame()), false);
  assert.equal(f.events.filter(e => e === 'prepare').length, 1);
  assert.equal(f.controller.getStatus().preparing, true);
  assert.equal(f.controller.needsRealFrame(), false);
  const count = f.events.length;
  f.resolve(); await flush();
  assert.equal(f.events.length, count);
  assert.equal(f.controller.getStatus().prepared, true);
  assert.equal(f.controller.getStatus().ready, false);
  assert.equal(f.controller.needsRealFrame(), true);
  assert.equal(f.controller.beginFrame(frame(true, true, false)), false);
  assert.equal(f.events.length, count);
  assert.equal(f.controller.beginFrame(frame()), true);
  assert.equal(f.controller.getStatus().ready, true);
  assert.equal(f.controller.needsRealFrame(), false);
  assert.equal(f.controller.beginFrame(frame(false, true, false)), false);
  assert.equal(f.controller.getStatus().ready, true);
  assert.equal(f.controller.needsRealFrame(), true);
  assert.equal(f.controller.beginFrame(frame(false)), true);
  assert.equal(f.controller.beginFrame(frame()), true);
  assert.equal(f.events.filter(e => e === 'prepare').length, 1);
  assert.equal(f.controller.beginFrame(frame(true, false)), true);
  assert.equal(f.controller.getStatus().ready, false);
});

for (const latest of [frame(false, true, false), frame(true, false, false)]) {
  test(`late preparation respects latest requested=${latest.requested} eligible=${latest.eligible}`, async () => {
    const f = fixture();
    f.controller.beginFrame(frame());
    f.controller.beginFrame(latest);
    f.resolve(); await flush();
    assert.equal(f.controller.beginFrame({ ...latest, real: true }), false);
    assert.deepEqual(f.events.at(-2), ['demand', false]);
    assert.equal(f.controller.getStatus().published, false);
  });
}

test('runtime status remains authoritative for bank mismatch and route change return', async () => {
  const f = fixture({ publish: () => false });
  f.controller.beginFrame(frame()); f.resolve(); await flush();
  f.status.published = true;
  f.status.ready = false;
  assert.equal(f.controller.beginFrame(frame()), false);
  assert.equal(f.controller.getStatus().prepared, true);
  assert.equal(f.controller.getStatus().published, true);
  assert.equal(f.controller.getStatus().ready, false);
  assert.equal(f.controller.needsRealFrame(), false, 'bank mismatch must not create a busy retry loop');
});

for (const synchronous of [false, true]) {
  test(`preparation failure latches without retry (sync=${synchronous})`, async () => {
    const reason = new Error('prepare failed');
    let calls = 0;
    const f = fixture(synchronous ? { prepare() { calls++; throw reason; } } : {});
    f.controller.beginFrame(frame());
    if (!synchronous) f.reject(reason);
    await flush();
    for (let i = 0; i < 10; i++) {
      f.controller.beginFrame(frame(false)); f.controller.beginFrame(frame());
    }
    assert.equal(synchronous ? calls : f.events.filter(e => e === 'prepare').length, 1);
    assert.equal(f.controller.getStatus().failed, true);
    assert.equal(f.controller.getStatus().error, reason.message);
    assert.equal(f.controller.getStatus().failureReason, reason);
    assert.equal(f.controller.getStatus().ready, false);
    assert.equal(f.controller.needsRealFrame(), false);
    await f.controller.close();
  });
}

test('publication failure latches, without inventing activity or retrying', async () => {
  let calls = 0;
  const reason = new Error('publish failed');
  const f = fixture({ publish() { calls++; throw reason; } });
  assert.equal(f.controller.beginFrame(frame()), false);
  f.resolve(); await flush();
  assert.equal(f.controller.beginFrame(frame()), false);
  assert.equal(calls, 1);
  assert.equal(f.controller.getStatus().failed, true);
  assert.equal(f.controller.getStatus().ready, false);
  assert.equal(f.controller.getStatus().published, false);
  assert.equal(f.controller.getStatus().error, reason.message);
  assert.equal(f.controller.getStatus().failureReason, reason);
});

test('close is idempotent and drains the same pending job without late publication', async () => {
  const f = fixture();
  f.controller.beginFrame(frame());
  const count = f.events.length;
  const drain = f.controller.close();
  assert.equal(f.controller.close(), drain);
  let drained = false;
  drain.then(() => { drained = true; });
  await flush(); assert.equal(drained, false);
  assert.equal(f.controller.beginFrame(frame()), false);
  f.resolve(); await drain;
  assert.equal(drained, true);
  assert.equal(f.events.length, count);
  assert.equal(f.controller.getStatus().closed, true);
  assert.equal(f.controller.needsRealFrame(), false);
});

test('rejected pending job drains on close; external close prevents work', async () => {
  const f = fixture();
  f.controller.beginFrame(frame());
  const drain = f.controller.close();
  f.reject(new Error('cancelled')); await drain;
  assert.equal(f.controller.getStatus().failed, true);
  const g = fixture(); g.externalClose();
  assert.equal(g.controller.beginFrame(frame()), false);
  assert.equal(g.controller.getStatus().closed, true);
  assert.deepEqual(g.events, []);
  await g.controller.close();
});

test('strict boolean request and synchronous publication contract', () => {
  const f = fixture();
  for (const requested of [0, 1, 'reconstructed', null, undefined]) {
    assert.throws(() => f.controller.beginFrame({ ...frame(), requested }), /boolean/);
  }
  assert.deepEqual(f.events, []);
  const g = fixture({ publish: () => undefined });
  assert.equal(g.controller.beginFrame(frame(false)), false);
  assert.equal(g.controller.getStatus().failed, true);
  assert.match(g.controller.getStatus().error, /synchronously/);
});

test('demand failure latches and does not conceal an existing real route', () => {
  let calls = 0;
  const reason = new Error('demand failed');
  const f = fixture({ setDemand() { calls++; throw reason; } });
  f.status.prepared = true;
  f.status.published = true;
  f.status.ready = true;
  assert.equal(f.controller.beginFrame(frame(false)), false);
  assert.equal(f.controller.beginFrame(frame()), false);
  assert.equal(calls, 1);
  assert.equal(f.controller.getStatus().failed, true);
  assert.equal(f.controller.getStatus().error, reason.message);
  assert.equal(f.controller.getStatus().failureReason, reason);
  assert.equal(f.controller.getStatus().ready, true);
  assert.equal(f.events.includes('publish'), false);
  assert.equal(f.events.includes('prepare'), false);
});

test('external closure during preparation suppresses late work and still drains', async () => {
  const f = fixture();
  f.controller.beginFrame(frame());
  const count = f.events.length;
  f.externalClose();
  f.resolve(); await f.controller.close();
  assert.equal(f.controller.beginFrame(frame()), false);
  assert.equal(f.controller.needsRealFrame(), false);
  assert.equal(f.events.length, count);
  assert.equal(f.controller.getStatus().ready, false);
});

test('missing runtime status cannot fabricate preparation or publication', async () => {
  const f = fixture({ getRuntimeStatus: () => null });
  f.controller.beginFrame(frame());
  f.resolve(); await flush();
  assert.equal(f.controller.beginFrame(frame()), false);
  assert.deepEqual(f.events.at(-2), ['demand', false]);
  const status = f.controller.getStatus();
  assert.equal(status.preparationComplete, true);
  assert.equal(status.prepared, false);
  assert.equal(status.published, false);
  assert.equal(status.ready, false);
  assert.equal(Object.isFrozen(status), true);
});

test('UI states follow closed/error/preparing/active/unrequested/prepared/waiting precedence', async () => {
  const f = fixture();
  assert.equal(f.controller.getStatus().state, 'unrequested');
  assert.equal(f.controller.getStatus().error, null);
  f.controller.beginFrame(frame(true, false, false));
  assert.equal(f.controller.getStatus().state, 'waiting');
  assert.equal(f.controller.getStatus().eligible, false);
  f.status.prepared = true;
  assert.equal(f.controller.getStatus().state, 'prepared');
  f.controller.beginFrame(frame(false, false, false));
  assert.equal(f.controller.getStatus().state, 'unrequested');
  f.status.ready = true;
  assert.equal(f.controller.getStatus().state, 'active');
  assert.equal(f.controller.getStatus().active, true, 'active does not depend on intent');
  f.controller.beginFrame(frame());
  f.status.ready = true;
  assert.equal(f.controller.getStatus().state, 'preparing');
  assert.equal(f.controller.getStatus().active, true);
  f.reject('compile failure'); await flush();
  assert.equal(f.controller.getStatus().state, 'error');
  assert.equal(f.controller.getStatus().error, 'compile failure');
  assert.equal(f.controller.getStatus().active, true);
  await f.controller.close();
  assert.equal(f.controller.getStatus().state, 'closed');
});

for (const reason of [undefined, null, false, 0, '']) {
  test(`falsey failure ${String(reason)} remains latched with string UI error`, async () => {
    const f = fixture();
    f.controller.beginFrame(frame()); f.reject(reason); await flush();
    const status = f.controller.getStatus();
    assert.equal(status.state, 'error');
    assert.equal(status.failed, true);
    assert.equal(status.error, String(reason));
    assert.equal(status.failureReason, reason);
    assert.equal(f.controller.needsRealFrame(), false);
  });
}

test('runtime source-bank changes request one real boundary without GPU work in queries', async () => {
  const f = fixture();
  f.controller.beginFrame(frame()); f.resolve(); await flush();
  f.controller.beginFrame(frame());
  assert.equal(f.controller.getStatus().state, 'active');
  f.status.ready = false;
  const count = f.events.length;
  assert.equal(f.controller.getStatus().active, false);
  assert.equal(f.controller.getStatus().state, 'prepared');
  assert.equal(f.controller.needsRealFrame(), true);
  assert.equal(f.controller.needsRealFrame(), true);
  f.controller.beginFrame(frame(true, true, false));
  assert.equal(f.events.length, count);
  f.controller.beginFrame(frame());
  assert.equal(f.controller.needsRealFrame(), false);
  f.status.prepared = false;
  f.status.published = false;
  f.status.ready = false;
  assert.equal(f.controller.needsRealFrame(), true);
  f.controller.beginFrame(frame());
  assert.equal(f.controller.needsRealFrame(), false);
  assert.equal(f.events.filter(e => e === 'prepare').length, 1);
});

for (const latest of [frame(false, true, false), frame(true, false, false)]) {
  test(`pending work cannot hide OFF/ineligible wake: ${JSON.stringify(latest)}`, async () => {
    const f = fixture();
    f.controller.beginFrame(frame());
    const count = f.events.length;
    f.controller.beginFrame(latest);
    assert.equal(f.controller.getStatus().requested, latest.requested);
    assert.equal(f.controller.getStatus().eligible, latest.eligible);
    assert.equal(f.controller.needsRealFrame(), true);
    assert.equal(f.events.length, count);
    f.controller.beginFrame({ ...latest, real: true });
    assert.equal(f.controller.needsRealFrame(), false);
    f.resolve(); await flush();
    assert.equal(f.controller.needsRealFrame(), false);
    assert.equal(f.events.filter(e => e === 'prepare').length, 1);
  });
}
