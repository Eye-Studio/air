import test from 'node:test';
import assert from 'node:assert/strict';
import { createPermanentDataJobs, createSharedPermanentDataJobs } from '../tools/permanent-data-jobs.mjs';

function memoryPorts(options = {}) {
  const store = new Map(options.seed || []);
  let prepares = 0;
  let claims = 0;
  let active = 0;
  let maximum = 0;
  const hooks = options.hooks || {};
  return {
    store,
    counters: () => ({ prepares, claims, active, maximum }),
    readPrepared: async key => (store.has(key) ? store.get(key) : null),
    prepare: async (key, signal) => {
      if (hooks.prepare) return hooks.prepare(key, signal, store, () => { prepares++; });
      prepares++;
      active++;
      maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, options.prepareMs ?? 10));
      if (signal?.aborted) throw signal.reason || Error('aborted');
      store.set(key, { key, ok: true });
      active--;
    },
    admission: {
      claim: async () => {
        claims++;
        if (hooks.claim) return hooks.claim();
        return { allowed: true };
      },
    },
  };
}

test('imagery and terrain share one active cook, one total queue capacity and correctly routed admission', async () => {
  const shared = createSharedPermanentDataJobs({ maxJobs: 2 }), entries = new Map(), claims = [];
  let active = 0, maximum = 0;
  const register = name => shared.register(name, {
    readPrepared: async key => entries.get(key) || null,
    prepare: async key => { active++; maximum = Math.max(maximum, active);
      await new Promise(r => setTimeout(r, 5)); entries.set(key, { key }); active--; },
    admission: { claim: async key => { claims.push([name, key]); return { allowed: true }; } },
  });
  const imagery = register('imagery'), terrain = register('terrain');
  await imagery.request('imagery/first'); await terrain.request('terrain/second');
  assert.equal((await terrain.request('terrain/third')).status, 'busy');
  await settled(shared);
  assert.equal(maximum, 1); assert.deepEqual(claims, [['imagery', 'imagery/first'], ['terrain', 'terrain/second']]);
  assert.equal((await terrain.request('terrain/second')).status, 'ready');
  assert.equal(await terrain.asset('terrain/unprepared'), null);
  assert.equal(claims.length, 2); assert.throws(() => register('terrain'), /domain/);
  shared.dispose(); await assert.rejects(imagery.request('imagery/later'), /disposed/);
});

async function settled(jobs) {
  for (let i = 0; i < 200 && jobs.stats().running; i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(jobs.stats().running, false);
}

test('providers with the same public imagery key cannot read or deduplicate each other', async () => {
  const key = 'imagery/15/34497/7918', shared = createSharedPermanentDataJobs();
  const global = memoryPorts({ seed: [[key, { key, source: 'global' }]] });
  const regional = memoryPorts({ seed: [[key, { key, source: 'regional' }]] });
  const images = shared.register('imagery', global), swiss = shared.register('swissimage', regional);
  assert.equal((await images.asset(key)).source, 'global');
  assert.equal((await swiss.asset(key)).source, 'regional');
  const values = await Promise.all([images.request(key), swiss.request(key)]);
  assert.equal(values[0].key, key); assert.equal(values[1].key, key);
  assert.equal(values[0].entry.source, 'global'); assert.equal(values[1].entry.source, 'regional');
  assert.equal(shared.stats().jobs, 2);
  assert.equal(global.counters().claims, 0); assert.equal(regional.counters().claims, 0);
  shared.dispose();
});

test('cold duplicate geographic keys cook independently but retain the one-worker global budget', async () => {
  const shared = createSharedPermanentDataJobs();
  const entries = new Map(), claims = []; let active = 0, maximum = 0;
  const domain = name => shared.register(name, {
    readPrepared: async key => entries.get(name + '/' + key) ?? null,
    prepare: async key => { active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      entries.set(name + '/' + key, { key, source: name }); active--; },
    admission: { claim: async key => { claims.push([name, key]); return { allowed: true }; } },
  });
  const images = domain('imagery'), swiss = domain('swissimage'), key = 'imagery/same';
  await images.request(key); await swiss.request(key); await settled(shared);
  assert.equal(maximum, 1); assert.deepEqual(claims, [['imagery', key], ['swissimage', key]]);
  assert.equal((await images.request(key)).entry.source, 'imagery');
  assert.equal((await swiss.request(key)).entry.source, 'swissimage');
  shared.dispose();
});

test('rejects invalid ports, budgets and keys', () => {
  assert.throws(() => createPermanentDataJobs({}), TypeError);
  assert.throws(() => createPermanentDataJobs({
    readPrepared: async () => null, prepare: async () => {}, admission: {},
  }), TypeError);
  const ok = {
    readPrepared: async () => null,
    prepare: async () => {},
    admission: { claim: async () => ({ allowed: true }) },
  };
  assert.throws(() => createPermanentDataJobs({ ...ok, maxJobs: 0 }), RangeError);
  assert.throws(() => createPermanentDataJobs({ ...ok, maxJobs: 65 }), RangeError);
  assert.throws(() => createPermanentDataJobs({ ...ok, deadlineMs: 0 }), RangeError);
  assert.throws(() => createPermanentDataJobs({ ...ok, deadlineMs: 240001 }), RangeError);
  const jobs = createPermanentDataJobs(ok);
  assert.throws(() => { void jobs.request(7); }, TypeError);
  assert.throws(() => { void jobs.request(''); }, RangeError);
  assert.throws(() => { void jobs.request('x'.repeat(161)); }, RangeError);
  jobs.dispose();
});

test('warm disk reuse skips admission and prepare; asset never enqueues', async () => {
  const ports = memoryPorts({ seed: [['warm', { key: 'warm', ok: true }]] });
  const jobs = createPermanentDataJobs({
    readPrepared: ports.readPrepared,
    prepare: ports.prepare,
    admission: ports.admission,
  });
  const ready = await jobs.request('warm');
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.entry, { key: 'warm', ok: true });
  assert.equal(ports.counters().claims, 0);
  assert.equal(ports.counters().prepares, 0);
  assert.deepEqual(await jobs.asset('warm'), { key: 'warm', ok: true });
  assert.equal(await jobs.asset('missing'), null);
  assert.equal(ports.counters().prepares, 0);
  jobs.dispose();
});

test('opt-in failed refresh discovers verified external publication without recooking', async () => {
  let entry = null, reads = 0, prepares = 0, claims = 0, release;
  const jobs = createPermanentDataJobs({
    readPrepared: async () => null,
    prepare: async () => { prepares++; throw Error('provider timeout'); },
    admission: { claim: async () => { claims++; return { allowed: true }; } },
    refreshFailed: async () => { reads++; await new Promise(resolve => { release = resolve; }); return entry; },
  });
  await jobs.request('tile'); await settled(jobs);
  const first = jobs.request('tile'), duplicate = jobs.request('tile');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1, 'concurrent refreshes coalesce');
  release(); assert.equal((await first).status, 'failed'); assert.equal((await duplicate).status, 'failed');
  entry = { key: 'tile', sha256: 'verified' };
  const next = jobs.request('tile'); await new Promise(resolve => setImmediate(resolve)); release();
  assert.deepEqual((await next).entry, entry);
  assert.equal((await jobs.request('tile')).status, 'ready');
  assert.equal(prepares, 1); assert.equal(claims, 1); assert.equal(reads, 2);
  jobs.dispose();
});

test('failed refresh rejects corrupt publication and cannot publish after disposal', async () => {
  let release;
  const jobs = createPermanentDataJobs({ readPrepared: async () => null,
    prepare: async () => { throw Error('offline'); }, admission: { claim: async () => ({ allowed: true }) },
    refreshFailed: async () => { throw Error('integrity'); } });
  await jobs.request('bad'); await settled(jobs);
  assert.match((await jobs.request('bad')).error, /integrity/); jobs.dispose();
  const late = createPermanentDataJobs({ readPrepared: async () => null,
    prepare: async () => { throw Error('offline'); }, admission: { claim: async () => ({ allowed: true }) },
    refreshFailed: () => new Promise(resolve => { release = resolve; }) });
  await late.request('late'); await settled(late);
  const pending = late.request('late'); await new Promise(resolve => setImmediate(resolve));
  late.dispose(); release({ key: 'late' }); await assert.rejects(pending, /disposed/);
  assert.equal(late.stats().states[0].status, 'failed');
});

test('shared domains route failed refresh only to the opting-in provider', async () => {
  const shared = createSharedPermanentDataJobs();
  let ready = false, reads = 0;
  const ports = { readPrepared: async () => null, prepare: async () => { throw Error('offline'); },
    admission: { claim: async () => ({ allowed: true }) } };
  const images = shared.register('imagery', { ...ports,
    refreshFailed: async key => { reads++; return ready ? { key } : null; } });
  const terrain = shared.register('terrain', ports);
  await images.request('imagery/one'); await terrain.request('terrain/one'); await settled(shared);
  ready = true;
  assert.equal((await images.request('imagery/one')).status, 'ready');
  assert.equal((await terrain.request('terrain/one')).status, 'failed');
  assert.equal(reads, 1); shared.dispose();
});

test('a deadline during verification cannot publish ready, nor can an asset finish after disposal', async () => {
  let prepared = false;
  const jobs = createPermanentDataJobs({ deadlineMs: 5,
    readPrepared: async () => { if (!prepared) return null; await new Promise(r => setTimeout(r, 15)); return { ok: true }; },
    prepare: async () => { prepared = true; }, admission: { claim: async () => ({ allowed: true }) } });
  await jobs.request('late-verification'); await settled(jobs);
  assert.equal((await jobs.request('late-verification')).status, 'failed'); jobs.dispose();
  let release;
  const assetJobs = createPermanentDataJobs({ readPrepared: () => new Promise(r => { release = r; }),
    prepare: async () => {}, admission: { claim: async () => ({ allowed: true }) } });
  const asset = assetJobs.asset('late'); assetJobs.dispose(); release({ ok: true });
  await assert.rejects(asset, /disposed/);
});

test('deduplicates concurrent demand and serializes preparation', async () => {
  const ports = memoryPorts();
  const jobs = createPermanentDataJobs({
    readPrepared: ports.readPrepared,
    prepare: ports.prepare,
    admission: ports.admission,
  });
  const first = await Promise.all(Array.from({ length: 6 }, () => jobs.request('a')));
  assert.ok(first.every(x => ['queued', 'preparing'].includes(x.status)));
  await jobs.request('b');
  await settled(jobs);
  assert.equal(ports.counters().prepares, 2);
  assert.equal(ports.counters().maximum, 1);
  assert.equal(ports.counters().claims, 2);
  assert.equal((await jobs.request('a')).status, 'ready');
  jobs.dispose();
});

test('queue saturation returns busy; failed retention has no auto-retry', async () => {
  let release;
  let started;
  const cooking = new Promise(resolve => { started = resolve; });
  let prepares = 0;
  const jobs = createPermanentDataJobs({
    maxJobs: 1,
    readPrepared: async () => null,
    prepare: async (_key, signal) => {
      prepares++;
      started();
      await new Promise((resolve, reject) => {
        release = () => reject(Error('provider absent'));
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
    admission: { claim: async () => ({ allowed: true }) },
  });
  await jobs.request('one');
  assert.equal((await jobs.request('two')).status, 'busy');
  await cooking;
  release();
  await settled(jobs);
  assert.equal((await jobs.request('one')).status, 'failed');
  assert.equal((await jobs.request('one')).status, 'failed');
  assert.equal(prepares, 1);
  jobs.dispose();
});

test('completed/failed eviction frees capacity for a new key', async () => {
  const ports = memoryPorts({ prepareMs: 1 });
  const jobs = createPermanentDataJobs({
    maxJobs: 1,
    readPrepared: ports.readPrepared,
    prepare: ports.prepare,
    admission: ports.admission,
  });
  await jobs.request('old');
  await settled(jobs);
  assert.equal((await jobs.request('old')).status, 'ready');
  const next = await jobs.request('new');
  assert.ok(['queued', 'preparing', 'ready'].includes(next.status));
  await settled(jobs);
  assert.equal((await jobs.request('new')).status, 'ready');
  assert.equal(ports.counters().prepares, 2);
  jobs.dispose();
});

test('deadline aborts active prepare without retry', async () => {
  const jobs = createPermanentDataJobs({
    deadlineMs: 15,
    readPrepared: async () => null,
    prepare: async (_key, signal) => {
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
    admission: { claim: async () => ({ allowed: true }) },
  });
  await jobs.request('slow');
  await settled(jobs);
  const again = await jobs.request('slow');
  assert.equal(again.status, 'failed');
  assert.match(again.error, /deadline/);
  jobs.dispose();
});

test('dispose aborts active work, stops pending and rejects future request/asset', async () => {
  let releasePrepare;
  const hold = new Promise(resolve => { releasePrepare = resolve; });
  const jobs = createPermanentDataJobs({
    maxJobs: 4,
    readPrepared: async () => null,
    prepare: async (_key, signal) => {
      await Promise.race([
        hold,
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason || Error('aborted')), { once: true });
        }),
      ]);
    },
    admission: { claim: async () => ({ allowed: true }) },
  });
  const first = jobs.request('active');
  await new Promise(resolve => setTimeout(resolve, 20));
  const pending = jobs.request('queued');
  await first;
  await pending;
  jobs.dispose();
  releasePrepare();
  await settled(jobs);
  await assert.rejects(jobs.request('later'), /disposed/);
  await assert.rejects(jobs.asset('later'), /disposed/);
  const states = jobs.stats().states;
  assert.ok(states.every(s => s.status === 'failed' || s.status === 'ready'));
  assert.equal(jobs.stats().disposed, true);
});

test('admission refusal skips prepare; late completion after dispose stays failed', async () => {
  let claims = 0;
  let prepares = 0;
  const jobs = createPermanentDataJobs({
    readPrepared: async () => null,
    prepare: async () => { prepares++; },
    admission: { claim: async () => { claims++; return { allowed: false, reason: 'storage' }; } },
  });
  await jobs.request('denied');
  await settled(jobs);
  assert.match((await jobs.request('denied')).error, /admission: storage/);
  assert.equal(prepares, 0);
  assert.equal(claims, 1);
  jobs.dispose();

  let finishPrepare;
  const late = createPermanentDataJobs({
    readPrepared: async () => null,
    prepare: async (key, signal) => {
      await new Promise(resolve => { finishPrepare = resolve; });
      if (signal.aborted) throw signal.reason;
      return key;
    },
    admission: { claim: async () => ({ allowed: true }) },
  });
  const req = late.request('late');
  await new Promise(resolve => setTimeout(resolve, 15));
  late.dispose();
  finishPrepare();
  await settled(late);
  const snap = await req.catch(() => null);
  assert.ok(snap === null || snap.status === 'failed' || ['queued', 'preparing', 'checking'].includes(snap.status));
  assert.equal(late.stats().disposed, true);
  assert.ok(late.stats().states.every(s => s.status === 'failed'));
});
