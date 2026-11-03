import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpecularBodyQueryTransportSwitch } from './helpers/specular-body-query-transport-switch.mjs';

function fixture() {
  const owners = [], calls = [];
  let failCreate = false;
  const five = Array.from({ length: 5 }, (_, id) => ({ id }));
  const six = Array.from({ length: 6 }, (_, id) => ({ id }));
  const borrowed = Object.freeze({ destroy() { throw Error('Borrowed resource destroyed'); } });
  const descriptor = { label: 'specular', stages: five, recordStride: 384, device: borrowed,
    layouts: borrowed, targetWidth: 259, targetHeight: 9, preferredTileEdge: 128 };
  Object.defineProperty(descriptor, 'hidden', { value: borrowed });
  const api = {
    other: () => borrowed,
    createWebGPUTransport(...args) {
      assert.equal(this, api);
      calls.push(args);
      if (failCreate && args[0].stages === six) throw Error('constructor failed');
      const owner = {
        args, frames: [], encodes: [], disposed: 0, failDispose: false, failFrame: false,
        beginFrame(...values) { assert.equal(this, owner); this.frames.push(values); if (this.failFrame) throw Error('frame failed'); return 'frame'; },
        encode(...values) { assert.equal(this, owner); this.encodes.push(values); return owner; },
        dispose() { assert.equal(this, owner); this.disposed++; if (this.failDispose) throw Error('dispose failed'); },
      };
      owners.push(owner);
      return owner;
    },
  };
  const symbol = Symbol('metadata');
  Object.defineProperty(api, symbol, { get: () => borrowed, enumerable: false });
  Object.freeze(api);
  const control = createSpecularBodyQueryTransportSwitch(api, six);
  return { control, owners, calls, descriptor, api, six, symbol, fail() { failCreate = true; } };
}

test('pairs lazily, forwards exact multi-view/resize calls, and allocates no later owners', () => {
  const f = fixture(), { control: c, owners } = f;
  const extra = {};
  const wrapper = c.api.createWebGPUTransport(f.descriptor, extra);
  assert.equal(owners.length, 1);
  const args = [{}, { pipelines: {} }, {}, {}, 259, 9, 0, { prepareIndirect() {} }];
  assert.equal(wrapper.encode(...args), owners[0]);
  c.setMode('candidate');
  assert.equal(owners.length, 1);
  c.prepare(); c.prepare();
  assert.equal(owners.length, 2);
  const candidateDescriptor = owners[1].args[0];
  for (const key of Reflect.ownKeys(f.descriptor)) {
    assert.deepEqual(Object.getOwnPropertyDescriptor(candidateDescriptor, key),
      key === 'stages' ? { ...Object.getOwnPropertyDescriptor(f.descriptor, key), value: f.six }
        : Object.getOwnPropertyDescriptor(f.descriptor, key));
  }
  assert.equal(owners[0].args[0], f.descriptor);
  assert.equal(owners[1].args[1], extra);
  for (const [width, height, slot] of [[259, 9, 0], [127, 7, 1], [200, 8, 0]]) {
    const values = [...args]; values.splice(4, 3, width, height, slot);
    assert.equal(wrapper.encode(...values), owners[1]);
    assert.deepEqual(owners[1].encodes.at(-1), values);
    values.forEach((value, index) => assert.equal(owners[1].encodes.at(-1)[index], value));
  }
  assert.equal(wrapper.beginFrame(extra), 'frame');
  assert.deepEqual(owners.map(owner => owner.frames), [[[extra]], [[extra]]]);
  c.setMode('full'); wrapper.encode(...args); wrapper.beginFrame();
  assert.equal(owners.length, 2);
  assert.deepEqual(c.getStatus(), { mode: 'full', disposed: false, original: 2, candidate: 3, created: 2, live: 2, readyCandidate: true });
  wrapper.dispose(); wrapper.dispose(); c.dispose(); c.dispose();
  assert.deepEqual(owners.map(owner => owner.disposed), [1, 1]);
  assert.equal(c.getStatus().live, 0);
});

test('preserves API descriptors/functions and leaves non-Specular owners unowned', () => {
  const f = fixture(), { control: c } = f;
  assert.equal(c.api.other, f.api.other);
  assert.deepEqual(Object.getOwnPropertyDescriptor(c.api, f.symbol), Object.getOwnPropertyDescriptor(f.api, f.symbol));
  const descriptor = { ...f.descriptor, label: 'glass' }, arg = {};
  const owner = c.api.createWebGPUTransport(descriptor, arg);
  assert.equal(owner, f.owners[0]);
  assert.deepEqual(f.calls[0], [descriptor, arg]);
  c.prepare(); c.dispose();
  assert.equal(owner.disposed, 0);
  assert.equal(c.getStatus().created, 0);
});

test('candidate mode admits late wrappers already paired; encode can lazily prepare existing wrappers', () => {
  const f = fixture(), { control: c } = f;
  const first = c.api.createWebGPUTransport(f.descriptor);
  c.setMode('candidate');
  const second = c.api.createWebGPUTransport(f.descriptor);
  assert.equal(f.owners.length, 3);
  second.encode('late');
  assert.equal(f.owners.length, 3);
  first.encode('existing'); first.encode('again');
  assert.equal(f.owners.length, 4);
  c.dispose();
  assert.deepEqual(f.owners.map(owner => owner.disposed), [1, 1, 1, 1]);
});

test('candidate constructor failure cleans unpublished baseline', () => {
  const f = fixture(), { control: c } = f;
  c.setMode('candidate'); f.fail();
  assert.throws(() => c.api.createWebGPUTransport(f.descriptor), /constructor failed/);
  assert.equal(f.owners.length, 1);
  assert.equal(f.owners[0].disposed, 1);
  assert.equal(c.getStatus().live, 0);
  assert.equal(c.getStatus().readyCandidate, false);
  assert.equal(c.getStatus().mode, 'full');
  c.dispose();
  assert.equal(f.owners[0].disposed, 1);
});

for (const phase of ['prepare', 'encode']) test(`candidate failure preserves published baseline during ${phase}`, () => {
  const f = fixture(), { control: c } = f;
  const wrapper = c.api.createWebGPUTransport(f.descriptor);
  c.setMode('candidate'); f.fail();
  assert.throws(() => phase === 'prepare' ? c.prepare() : wrapper.encode(), /constructor failed/);
  assert.equal(f.owners.length, 1);
  assert.equal(f.owners[0].disposed, 0);
  assert.equal(c.getStatus().live, 1);
  assert.equal(c.getStatus().created, 1);
  assert.equal(c.getStatus().readyCandidate, false);
  assert.equal(c.getStatus().mode, 'full');
  const attempts = f.calls.length;
  assert.equal(wrapper.beginFrame('recovered'), 'frame');
  assert.equal(wrapper.encode('baseline'), f.owners[0]);
  assert.equal(wrapper.encode('again'), f.owners[0]);
  assert.equal(f.calls.length, attempts, 'baseline frames must not retry candidate allocation');
  assert.equal(c.getStatus().original, 2);
  assert.equal(c.getStatus().candidate, 0);
  c.dispose();
  wrapper.dispose();
  assert.equal(f.owners[0].disposed, 1);
  assert.equal(c.getStatus().live, 0);
});

test('both owners receive beginFrame and cleanup even when one throws', () => {
  const f = fixture(), { control: c } = f;
  const wrapper = c.api.createWebGPUTransport(f.descriptor);
  c.prepare();
  f.owners[0].failFrame = true;
  assert.throws(() => wrapper.beginFrame('next'), /frame failed/);
  assert.equal(f.owners[1].frames.length, 1);
  f.owners[0].failDispose = true;
  assert.throws(() => c.dispose(), /dispose failed/);
  c.dispose(); wrapper.dispose();
  assert.deepEqual(f.owners.map(owner => owner.disposed), [1, 1]);
  assert.equal(c.getStatus().live, 0);
  assert.throws(() => wrapper.encode(), /disposed/);
  assert.throws(() => c.prepare(), /disposed/);
  assert.throws(() => c.api.createWebGPUTransport(f.descriptor), /disposed/);
});

test('rejects inexact modes and unsupported Specular descriptors without allocation', () => {
  const f = fixture(), { control: c } = f;
  for (const value of [undefined, null, 1, {}, new String('full'), 'Full', 'candidate ', 'fallback']) {
    assert.throws(() => c.setMode(value), /mode/);
  }
  assert.equal(c.getStatus().mode, 'full');
  for (const override of [{ recordStride: 512 }, { stages: f.six }]) {
    assert.throws(() => c.api.createWebGPUTransport({ ...f.descriptor, ...override }), /five-stage/);
  }
  assert.equal(f.owners.length, 0);
  assert.throws(() => createSpecularBodyQueryTransportSwitch(f.api, []), /Six/);
});
