import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture(split = false) {
  const context = { window: {}, URLSearchParams, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 },
    location: { search: split ? '?framePerf=1&gpuPassPerf=1&gpuStagePerf=observer' : '' } };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js']) {
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  }
  const buffers = [];
  const device = { limits: {}, createBuffer(descriptor) {
    const data = new ArrayBuffer(descriptor.mappedAtCreation ? descriptor.size : 0);
    const buffer = { descriptor, data, getMappedRange: () => data, unmap() {}, destroy() {} };
    buffers.push(buffer);
    return buffer;
  }, createBindGroup: descriptor => descriptor };
  const stages = [{ id: 'prepare' }, { id: 'lighting', workgroupsZ: 3 },
    { id: 'compose', readonly: true }];
  const transport = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({ device,
    layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'observer', preferredTileEdge: 128 });
  const events = [];
  let active = null;
  const encoder = { beginComputePass({ label }) {
    assert.equal(active, null, 'passes cannot overlap');
    const state = { label, groups: new Map(), pipeline: null };
    active = state;
    events.push(['begin', label]);
    const pass = {
      setPipeline(pipeline) { state.pipeline = pipeline; },
      setBindGroup(index, group, offsets) {
        assert.equal(active, state);
        state.groups.set(index, { group, offset: offsets?.[0] });
        events.push(['bind', index]);
      },
      dispatchWorkgroups(...size) {
        assert.equal(active, state);
        if (label !== 'tiny-observer') {
          assert.equal(state.groups.get(0)?.group, 'scene');
          assert.equal(state.groups.get(1)?.group, 'effects');
          assert.ok(state.groups.has(2), 'fresh passes must rebind group 2');
        }
        events.push(['dispatch', state.pipeline, state.groups.get(2)?.offset, ...size]);
      },
      end() {
        assert.equal(active, state, 'a pass must end exactly once');
        events.push(['end', label]);
        active = null;
      },
    };
    return pass;
  } };
  return { transport, encoder, events, buffers, stages, active: () => active,
    encode(options) { transport.encode(encoder, Object.fromEntries(stages.map(s => [s.id, s.id])),
      'scene', 'effects', 257, 129, 7, options); } };
}

for (const split of [false, true]) {
  test(`${split ? 'split' : 'grouped'} observer runs after every complete tile before scratch reuse`, () => {
    const f = fixture(split);
    const observed = [];
    f.encode({ observeTile(payload) {
      assert.equal(f.active(), null);
      assert.deepEqual(Object.keys(payload).sort(),
        ['encoder', 'scratch', 'parameters', 'parameterOffset', 'tile', 'slot', 'recordStride'].sort());
      assert.equal(payload.encoder, f.encoder);
      assert.equal(payload.scratch, f.buffers[0]);
      assert.equal(payload.parameters, f.buffers[1]);
      assert.equal(payload.parameterOffset, observed.length * 256);
      assert.equal(payload.parameterOffset, payload.tile.dynamicOffset);
      assert.equal(payload.slot, 7);
      assert.equal(payload.recordStride, 816);
      const dispatches = f.events.filter(e => e[0] === 'dispatch' && e[1] !== 'counter');
      assert.equal(dispatches.length, (observed.length + 1) * 3);
      const last = dispatches.slice(-3);
      assert.deepEqual(last.map(e => e[1]), ['prepare', 'lighting', 'compose']);
      for (const e of last) {
        assert.equal(e[2], payload.parameterOffset);
        assert.deepEqual(e.slice(3), [payload.tile.workgroupsX, payload.tile.workgroupsY,
          e[1] === 'lighting' ? 3 : 1]);
      }
      const data = new DataView(payload.parameters.data);
      assert.deepEqual([0, 4, 8, 12].map(n => data.getUint32(payload.parameterOffset + n, true)),
        [payload.tile.x, payload.tile.y, payload.tile.width, payload.tile.height]);
      observed.push(payload);
      const pass = payload.encoder.beginComputePass({ label: 'tiny-observer' });
      pass.setPipeline('counter');
      pass.dispatchWorkgroups(1, 1, 1);
      pass.end();
    } });
    assert.equal(observed.length, 6);
    assert.deepEqual(observed.map(p => [p.tile.width, p.tile.height]),
      [[128, 128], [128, 128], [1, 128], [128, 1], [128, 1], [1, 1]]);
    assert.equal(f.events.filter(e => e[0] === 'begin').length, split ? 24 : 12);
    assert.equal(f.events.filter(e => e[0] === 'bind' && e[1] === 0).length, split ? 18 : 6);
    assert.equal(f.active(), null);
    f.transport.dispose();
  });
}

test('absent observer preserves one grouped pass and cached bindings', () => {
  const f = fixture();
  f.encode();
  assert.equal(f.events.filter(e => e[0] === 'begin').length, 1);
  assert.equal(f.events.filter(e => e[0] === 'end').length, 1);
  assert.equal(f.events.filter(e => e[0] === 'dispatch').length, 18);
  for (const index of [0, 1]) assert.equal(f.events.filter(e => e[0] === 'bind' && e[1] === index).length, 1);
  assert.equal(f.events.filter(e => e[0] === 'bind' && e[1] === 2).length, 12);
});

test('invalid observer is rejected before acquiring indirect admission or encoding', () => {
  const f = fixture();
  for (const observeTile of [null, false, 1, 'observer', {}]) {
    assert.throws(() => f.encode({ observeTile, prepareIndirect() { assert.fail('admission acquired'); } }),
      /tile observer must be a function/);
  }
  assert.deepEqual(f.events, []);
});

for (const split of [false, true]) {
  for (const failure of ['none', 'observer', 'pipeline', 'bind', 'dispatch', 'begin', 'end']) {
    test(`${split ? 'split' : 'grouped'} indirect admission finishes once on ${failure}`, () => {
      const f = fixture(split);
      let finishes = 0, observations = 0;
      const depths = [];
      if (failure === 'begin') f.encoder.beginComputePass = () => { throw Error('injected begin'); };
      if (failure === 'pipeline' || failure === 'bind') {
        const begin = f.encoder.beginComputePass;
        f.encoder.beginComputePass = descriptor => {
          const pass = begin(descriptor);
          pass[failure === 'pipeline' ? 'setPipeline' : 'setBindGroup'] = () => {
            throw Error(`injected ${failure}`);
          };
          return pass;
        };
      }
      if (failure === 'end') {
        const begin = f.encoder.beginComputePass;
        f.encoder.beginComputePass = descriptor => {
          const pass = begin(descriptor);
          const end = pass.end;
          pass.end = () => { end(); throw Error('injected end'); };
          return pass;
        };
      }
      const options = { indirectDepths: [1, 3], prepareIndirect(plan) {
        assert.equal(plan.tiles.length, 6);
        return { dispatch(pass, tileIndex, depth) {
          depths.push([tileIndex, depth]);
          if (failure === 'dispatch') throw Error('injected dispatch');
          const tile = plan.tiles[tileIndex];
          pass.dispatchWorkgroups(tile.workgroupsX, tile.workgroupsY, depth);
        }, finish() { finishes++; } };
      }, observeTile() {
        observations++;
        assert.equal(f.active(), null);
        if (failure === 'observer') throw Error('injected observer');
      } };
      if (failure === 'none') f.encode(options);
      else assert.throws(() => f.encode(options), new RegExp(`injected ${failure}`));
      assert.equal(finishes, 1);
      assert.equal(observations, failure === 'none' ? 6 : failure === 'observer' ? 1 : 0);
      assert.equal(f.active(), null);
      if (failure === 'none') assert.deepEqual(depths,
        Array.from({ length: 6 }, (_, i) => [[i, 1], [i, 3], [i, 1]]).flat());
    });
  }
}

test('unprepared stage depths retain direct dispatch with observation', () => {
  const f = fixture();
  let observations = 0;
  f.encode({ indirectDepths: [1], prepareIndirect() { assert.fail('unsupported depth admitted'); },
    observeTile() { observations++; } });
  assert.equal(observations, 6);
  assert.equal(f.events.filter(e => e[0] === 'dispatch' && e[1] === 'lighting' && e[5] === 3).length, 6);
});

test('disposal prevents subsequent tile callbacks and later encodes', () => {
  const f = fixture();
  let observations = 0, finishes = 0;
  const observeTile = () => { observations++; f.transport.dispose(); };
  assert.throws(() => f.encode({ observeTile, indirectDepths: [1, 3], prepareIndirect() {
    return { dispatch() {}, finish() { finishes++; } };
  } }), /resources disposed/);
  assert.equal(observations, 1);
  assert.equal(finishes, 1);
  assert.throws(() => f.encode({ observeTile }), /resources disposed/);
  assert.equal(observations, 1);
  assert.equal(f.active(), null);
});

test('disposal during the last stage prevents even the first callback', () => {
  const f = fixture();
  let finishes = 0;
  assert.throws(() => f.encode({ indirectDepths: [1, 3], prepareIndirect() {
    let dispatches = 0;
    return { dispatch() {
      if (++dispatches === 3) f.transport.dispose();
    }, finish() { finishes++; } };
  }, observeTile() { assert.fail('callback after disposal'); } }), /resources disposed/);
  assert.equal(finishes, 1);
  assert.equal(f.active(), null);
});
