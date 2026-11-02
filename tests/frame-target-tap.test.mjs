import test from 'node:test';
import assert from 'node:assert/strict';
import { installFrameTargetTap } from './helpers/frame-target-tap.mjs';

function fixture(initial) {
  let value = initial;
  const reads = [], writes = [];
  const host = {};
  Object.defineProperty(host, 'EngineWebGPUFrameTargets', {
    configurable: true, enumerable: true,
    get() { reads.push(this); return value; },
    set(next) { writes.push([this, next]); value = next; },
  });
  return { host, reads, writes };
}

function factory() {
  const calls = [], owners = [];
  const source = {
    createWebGPUFrameTargets(...args) {
      calls.push([this, args]);
      const owner = {
        calls: [], disposals: [],
        dispatchProRender(...values) {
          assert.equal(this, owner);
          this.calls.push(values);
          return values;
        },
        dispose(...values) {
          assert.equal(this, owner);
          this.disposals.push(values);
          return 'disposed';
        },
      };
      owners.push(owner);
      return owner;
    },
  };
  return { source, calls, owners };
}

test('chains existing accessor, wraps current/future assignments and caches identities', () => {
  const a = factory(), b = factory();
  const { host, reads, writes } = fixture(a.source);
  const registry = installFrameTargetTap(host);
  const wrappedA = host.EngineWebGPUFrameTargets;
  assert.notEqual(wrappedA, a.source);
  assert.equal(host.EngineWebGPUFrameTargets, wrappedA);
  assert.equal(wrappedA.createWebGPUFrameTargets, wrappedA.createWebGPUFrameTargets);
  const device = {}, options = { device }, extra = {};
  wrappedA.createWebGPUFrameTargets(options, extra);
  assert.deepEqual(a.calls, [[a.source, [options, extra]]]);
  assert.equal(registry.current(device).owner, a.owners[0]);
  host.EngineWebGPUFrameTargets = b.source;
  const wrappedB = host.EngineWebGPUFrameTargets;
  assert.notEqual(wrappedB, wrappedA);
  host.EngineWebGPUFrameTargets = a.source;
  assert.equal(host.EngineWebGPUFrameTargets, wrappedA);
  host.EngineWebGPUFrameTargets = wrappedA;
  assert.equal(host.EngineWebGPUFrameTargets, wrappedA);
  assert.deepEqual(writes, [[host, b.source], [host, a.source], [host, wrappedA]]);
  assert.ok(reads.every(receiver => receiver === host));
  const descriptor = Object.getOwnPropertyDescriptor(host, 'EngineWebGPUFrameTargets');
  assert.equal(descriptor.configurable, true);
  assert.equal(descriptor.enumerable, true);
});

test('does not retrofit existing owners and waits for future creation', () => {
  const { source } = factory();
  const device = {};
  const old = source.createWebGPUFrameTargets({ device });
  const { host } = fixture(source);
  const registry = installFrameTargetTap(host);
  assert.equal(registry.current(device), null);
  old.dispatchProRender('old');
  assert.equal(registry.current(device), null);
  host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device });
  assert.notEqual(registry.current(device).owner, old);
});

test('composes with an existing QA setter/getter that wraps reassigned factories', () => {
  const { source, owners } = factory(), host = {}, device = {};
  let stored, qaCalls = 0;
  Object.defineProperty(host, 'EngineWebGPUFrameTargets', {
    configurable: true,
    get() { assert.equal(this, host); return stored; },
    set(value) {
      assert.equal(this, host);
      stored = {
        createWebGPUFrameTargets(...args) {
          qaCalls++;
          return value.createWebGPUFrameTargets(...args);
        },
      };
    },
  });
  host.EngineWebGPUFrameTargets = source;
  const registry = installFrameTargetTap(host);
  const initial = host.EngineWebGPUFrameTargets;
  const first = initial.createWebGPUFrameTargets({ device });
  assert.equal(registry.current(device).owner, owners[0]);
  first.dispose();
  host.EngineWebGPUFrameTargets = initial;
  const second = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device });
  assert.equal(registry.current(device).owner, owners[1]);
  assert.equal(qaCalls, 3);
  second.dispose();
  assert.equal(owners[1].disposals.length, 1);
  assert.equal(registry.current(device), null);
});

test('separates devices and rejects absent or ambiguous live targets', () => {
  const { source } = factory();
  const { host } = fixture(source);
  const registry = installFrameTargetTap(host), a = {}, b = {};
  for (const device of [a, b, {}, null, undefined, 1, 'device']) {
    assert.equal(registry.current(device), null);
  }
  const first = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device: a });
  const tap = registry.current(a);
  const second = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device: a });
  const other = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device: b });
  assert.equal(registry.current(a), null);
  assert.ok(registry.current(b));
  second.dispose();
  assert.equal(registry.current(a), tap);
  first.dispose();
  assert.equal(registry.current(a), null);
  assert.ok(registry.current(b));
  other.dispose();
  assert.equal(registry.current(b), null);
});

test('dispatches handlers with one args array, supports invoke and propagates throws', () => {
  const { source, owners } = factory(), { host } = fixture(source), device = {};
  const registry = installFrameTargetTap(host);
  const target = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device });
  const tap = registry.current(device), object = {};
  assert.equal(tap.owner, owners[0]);
  assert.equal(tap.handler, null);
  assert.deepEqual(target.dispatchProRender(1, object), [1, object]);
  const sentinel = {};
  tap.handler = args => { assert.deepEqual(args, [2, object]); return sentinel; };
  assert.equal(target.dispatchProRender(2, object), sentinel);
  assert.equal(owners[0].calls.length, 1);
  tap.handler = args => tap.invoke(args);
  assert.deepEqual(target.dispatchProRender(3), [3]);
  const failure = new Error('handler');
  tap.handler = () => { throw failure; };
  assert.throws(() => target.dispatchProRender(), error => error === failure);
  assert.equal(owners[0].calls.length, 2);
  tap.handler = null;
  owners[0].dispatchProRender = function () { assert.equal(this, owners[0]); throw failure; };
  assert.throws(() => target.dispatchProRender(), error => error === failure);
  assert.throws(() => tap.invoke([]), error => error === failure);
});

test('disposal clears registration/handler before delegating exactly once, even on throw', () => {
  for (const throws of [false, true]) {
    const { source, owners } = factory(), { host } = fixture(source), device = {};
    const registry = installFrameTargetTap(host), failure = new Error('dispose');
    const create = source.createWebGPUFrameTargets;
    let count = 0, tap, target;
    source.createWebGPUFrameTargets = function (...args) {
      const owner = Reflect.apply(create, this, args);
      owner.dispose = function (...values) {
        assert.equal(this, owner);
        assert.deepEqual(values, ['reason']);
        assert.equal(tap.handler, null);
        assert.equal(registry.current(device), null);
        assert.equal(target.dispose(), undefined);
        count++;
        if (throws) throw failure;
        return 'done';
      };
      return owner;
    };
    target = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device });
    tap = registry.current(device);
    tap.handler = () => owners[0];
    if (throws) assert.throws(() => target.dispose('reason'), error => error === failure);
    else assert.equal(target.dispose('reason'), 'done');
    assert.equal(target.dispose('again'), undefined);
    assert.equal(count, 1);
    assert.equal(tap.handler, null);
    assert.equal(registry.current(device), null);
  }
});

test('preserves explicit factory receiver and propagates factory/accessor failures', () => {
  const { source, calls } = factory(), { host } = fixture(source);
  installFrameTargetTap(host);
  const receiver = {};
  host.EngineWebGPUFrameTargets.createWebGPUFrameTargets.call(receiver, { device: {} });
  assert.equal(calls[0][0], receiver);
  const failure = new Error('factory');
  source.createWebGPUFrameTargets = () => { throw failure; };
  assert.throws(() => host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({}),
    error => error === failure);
  Object.defineProperty(receiver, 'EngineWebGPUFrameTargets', {
    configurable: true,
    get() { throw failure; }, set() { throw failure; },
  });
  installFrameTargetTap(receiver);
  assert.throws(() => receiver.EngineWebGPUFrameTargets, error => error === failure);
  assert.throws(() => { receiver.EngineWebGPUFrameTargets = source; }, error => error === failure);
});

test('same owner is never registered or wrapped twice', () => {
  const { source } = factory();
  const owner = source.createWebGPUFrameTargets({});
  source.createWebGPUFrameTargets = () => owner;
  const { host } = fixture(source), device = {}, registry = installFrameTargetTap(host);
  const first = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device });
  const tap = registry.current(device);
  assert.equal(host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device }), first);
  assert.equal(registry.current(device), tap);
  source.createWebGPUFrameTargets = () => first;
  assert.equal(host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device }), first);
  first.dispose();
  assert.equal(owner.disposals.length, 1);
  assert.equal(registry.current(device), null);
});

test('persists registry and accessor identity across hot module imports', async () => {
  const { source } = factory(), { host } = fixture(source), device = {};
  const registry = installFrameTargetTap(host);
  const descriptor = Object.getOwnPropertyDescriptor(host, 'EngineWebGPUFrameTargets');
  const target = host.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device });
  const tap = registry.current(device);
  const hot = await import('./helpers/frame-target-tap.mjs?hot=1');
  assert.equal(hot.installFrameTargetTap(host), registry);
  assert.equal(host[Symbol.for('air.qa.frame-target-tap.v1')], registry);
  assert.deepEqual(Object.getOwnPropertyDescriptor(host, 'EngineWebGPUFrameTargets'), descriptor);
  assert.equal(registry.current(device), tap);
  target.dispose();
  assert.equal(registry.current(device), null);
});

test('preserves getter-only accessors, late factories and validates installation contract', () => {
  let value;
  const host = {};
  Object.defineProperty(host, 'EngineWebGPUFrameTargets', {
    configurable: true, get() { return value; },
  });
  installFrameTargetTap(host);
  assert.equal(host.EngineWebGPUFrameTargets, undefined);
  value = factory().source;
  assert.notEqual(host.EngineWebGPUFrameTargets, value);
  assert.equal(Object.getOwnPropertyDescriptor(host, 'EngineWebGPUFrameTargets').set, undefined);
  assert.throws(() => { host.EngineWebGPUFrameTargets = value; }, TypeError);
  assert.throws(() => installFrameTargetTap({}), TypeError);
  assert.throws(() => installFrameTargetTap({ EngineWebGPUFrameTargets: value }), TypeError);
  const fixed = {};
  Object.defineProperty(fixed, 'EngineWebGPUFrameTargets', { get() { return value; } });
  assert.throws(() => installFrameTargetTap(fixed), TypeError);
});
