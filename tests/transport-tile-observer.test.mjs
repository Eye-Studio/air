import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture({ profile = false, sameOffset = false, fail } = {}) {
  const context = {
    window: {}, URLSearchParams, GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 },
    location: { search: profile ? '?framePerf=1&gpuPassPerf=1&gpuStagePerf=probe' : '' },
  };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js']) {
    vm.runInContext(readFileSync(new URL('../rhi/' + file, import.meta.url), 'utf8'), context);
  }
  const api = context.window.EngineGlassTransportPlan;
  const createPlan = api.createPlan;
  let snapshots = 0;
  api.createPlan = options => {
    snapshots++;
    const plan = createPlan(options);
    return sameOffset ? { ...plan, tiles: plan.tiles.map(tile => ({ ...tile, dynamicOffset: 0 })) } : plan;
  };
  const buffers = [], groups = [], calls = [], passes = [], dispatches = [];
  const device = {
    limits: {},
    createBuffer(descriptor) {
      const data = new ArrayBuffer(descriptor.mappedAtCreation ? descriptor.size : 0);
      const buffer = { descriptor, data, getMappedRange: () => data, unmap() {}, destroy() {} };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(descriptor) { groups.push(descriptor); return descriptor; },
  };
  const stages = [{ id: 'Prepare' }, { id: 'Solar', workgroupsZ: 4 }, { id: 'Compose' }];
  const transport = context.window.EngineWebGPUGlassTransport.createWebGPUTransport({
    device, layouts: { write: 'write', read: 'read' }, recordStride: 816,
    targetWidth: 257, targetHeight: 129, stages, label: 'probe',
  });
  const encoder = {
    beginComputePass({ label }) {
      assert.ok(passes.every(pass => pass.ended), 'no overlapping compute passes');
      if (fail === 'begin' && label.endsWith('tile-observer')) throw new Error('begin failure');
      const pass = {
        label, ended: false, pipeline: null, bindings: [], offset: undefined,
        setPipeline(pipeline) { this.pipeline = pipeline; calls.push(['pipeline', pipeline]); },
        setBindGroup(index, group, offsets) {
          this.bindings[index] = group;
          if (index === 2) this.offset = offsets?.[0];
          calls.push(['bind', index, group, offsets ? Array.from(offsets) : undefined]);
        },
        dispatchWorkgroups(...size) {
          if (fail === 'dispatch') throw new Error('dispatch failure');
          calls.push(['dispatch', ...size]);
          dispatches.push({ pass: this, pipeline: this.pipeline, bindings: [...this.bindings], offset: this.offset, size });
        },
        end() {
          assert.equal(this.ended, false, 'pass ends exactly once');
          this.ended = true;
          calls.push(['end']);
          if (fail === 'end' && label.endsWith('tile-observer')) throw new Error('end failure');
        },
      };
      calls.push(['begin', label]);
      passes.push(pass);
      return pass;
    },
  };
  return {
    buffers, groups, calls, passes, dispatches, stages, transport,
    get snapshots() { return snapshots; },
    encode(options) { transport.encode(encoder, { Prepare: 'Prepare', Solar: 'Solar', Compose: 'Compose' },
      'scene', 'effects', 257, 129, 7, options); },
    plan: createPlan({ viewWidth: 257, viewHeight: 129, targetWidth: 257, targetHeight: 129,
      recordStride: 816, limits: {} }),
    pack: api.packParameters,
  };
}

test('absent or undefined observer preserves exact baseline commands, allocations and parameter bytes', () => {
  const f = fixture();
  f.encode();
  const expected = [['begin', 'probe-tiled-light-transport']];
  for (const [index, tile] of f.plan.tiles.entries()) {
    for (const stage of f.stages) {
      expected.push(['pipeline', stage.id]);
      if (index === 0 && stage.id === 'Prepare') expected.push(['bind', 0, 'scene', undefined], ['bind', 1, 'effects', undefined]);
      if (stage.id === 'Prepare') expected.push(['bind', 2, f.groups[0], [tile.dynamicOffset]]);
      expected.push(['dispatch', tile.workgroupsX, tile.workgroupsY, stage.workgroupsZ ?? 1]);
    }
  }
  expected.push(['end']);
  assert.deepEqual(f.calls, expected);
  assert.equal(f.buffers.length, 2);
  assert.equal(f.groups.length, 2);
  assert.equal(f.buffers[0].descriptor.size, f.plan.scratchBytes);
  assert.equal(f.buffers[1].descriptor.size, f.plan.parameterBytes);
  assert.deepEqual(new Uint8Array(f.buffers[1].data), new Uint8Array(f.pack(f.plan)));
  f.calls.length = 0;
  f.encode({ afterTile: undefined });
  assert.deepEqual(f.calls, expected);
  assert.equal(f.buffers.length, 2);
});

for (const sameOffset of [false, true]) {
  test(`observer follows every tile and canonical stages restore all bindings (same offset: ${sameOffset})`, () => {
    const f = fixture({ sameOffset });
    const observed = [];
    f.encode({ afterTile(pass, info) {
      assert.equal(pass, f.passes[0]);
      assert.equal(f.dispatches.length, (observed.length + 1) * f.stages.length);
      assert.equal(f.dispatches.at(-1).pipeline, 'Compose');
      assert.equal(info.scratch, f.buffers[0]);
      assert.equal(info.tile, info.plan.tiles[observed.length]);
      assert.equal(info.slot, 7);
      assert.equal(info.label, 'probe');
      assert.equal(info.indirect, false);
      if (observed.length) assert.equal(info.plan, observed[0].plan);
      observed.push(info);
      pass.setPipeline('observer');
      for (let group = 0; group < 3; group++) pass.setBindGroup(group, 'observer-group', [999]);
    } });
    assert.equal(observed.length, f.plan.tiles.length);
    assert.equal(f.passes.length, 1);
    assert.ok(f.passes[0].ended);
    for (const dispatch of f.dispatches) {
      assert.deepEqual(dispatch.bindings, ['scene', 'effects', f.groups[0]]);
      assert.notEqual(dispatch.offset, 999);
    }
    assert.equal(f.calls.filter(call => call[0] === 'bind' && call[1] === 2 && call[2] === f.groups[0]).length,
      f.plan.tiles.length);
  });
}

test('profile split uses a separate ended observer pass after each tile', () => {
  const f = fixture({ profile: true });
  let count = 0;
  f.encode({ afterTile(pass) {
    assert.equal(pass.label, 'probe-tile-observer');
    assert.ok(f.passes.slice(0, -1).every(previous => previous.ended));
    assert.equal(f.dispatches.length, ++count * f.stages.length);
    pass.setPipeline('observer');
    pass.setBindGroup(0, 'observer');
  } });
  assert.equal(count, f.plan.tiles.length);
  assert.ok(f.passes.every(pass => pass.ended));
  assert.deepEqual(f.passes.map(pass => pass.label), Array.from(f.plan.tiles).flatMap(() =>
    ['probe-stage-Prepare', 'probe-stage-Solar', 'probe-stage-Compose', 'probe-tile-observer']));
  for (const dispatch of f.dispatches) assert.deepEqual(dispatch.bindings, ['scene', 'effects', f.groups[0]]);
});

test('indirect admission still observes every tile, including skipped dispatches, then finishes once', () => {
  const f = fixture();
  const events = [];
  let plan;
  f.encode({ indirectDepths: [1, 4], prepareIndirect(value) {
    plan = value;
    return {
      dispatch(pass, tileIndex, depth) { events.push(['indirect', tileIndex, depth]); },
      finish() { assert.ok(f.passes.every(pass => pass.ended)); events.push(['finish']); },
    };
  }, afterTile(pass, info) {
    assert.equal(info.plan, plan);
    assert.equal(info.indirect, true);
    events.push(['observe', plan.tiles.indexOf(info.tile)]);
  } });
  assert.deepEqual(events, Array.from(f.plan.tiles).flatMap((tile, index) =>
    [['indirect', index, 1], ['indirect', index, 4], ['indirect', index, 1], ['observe', index]]).concat([['finish']]));
  assert.equal(f.dispatches.length, 0, 'observer does not imply skipped producers wrote scratch');
});

test('observer reports direct fallback when requested indirect banks do not cover the schedule', () => {
  const f = fixture();
  let observed = 0;
  f.encode({ indirectDepths: [1], prepareIndirect() { assert.fail('uncovered depth must fall back'); },
    afterTile(pass, info) { observed++; assert.equal(info.indirect, false); } });
  assert.equal(observed, f.plan.tiles.length);
  assert.equal(f.dispatches.length, f.plan.tiles.length * f.stages.length);
});

test('invalid observer types fail before snapshots, allocations, preparation or commands', () => {
  for (const afterTile of [null, false, true, 0, 'callback', {}, []]) {
    const f = fixture();
    assert.throws(() => f.encode({ afterTile, prepareIndirect() { assert.fail('must not prepare'); } }),
      { name: 'TypeError', message: 'Transport tile observer must be a function' });
    assert.equal(f.snapshots, 0);
    assert.equal(f.buffers.length, 1, 'only constructor scratch exists');
    assert.equal(f.groups.length, 0);
    assert.equal(f.calls.length, 0);
  }
});

for (const profile of [false, true]) {
  for (const failure of ['observer', 'dispatch', ...(profile ? ['begin', 'end'] : [])]) {
    test(`${failure} exception closes passes and finishes admission once (profile: ${profile})`, () => {
      const f = fixture({ profile, fail: failure });
      const error = new Error('observer failure');
      let finished = 0, observed = 0;
      assert.throws(() => f.encode({ indirectDepths: [1, 4], prepareIndirect() {
        return {
          dispatch(pass) { pass.dispatchWorkgroups(1, 1, 1); },
          finish() { finished++; assert.ok(f.passes.every(pass => pass.ended)); },
        };
      }, afterTile() { observed++; if (failure === 'observer') throw error; } }),
      failure === 'observer' ? value => value === error : new RegExp(`${failure} failure`));
      assert.equal(finished, 1);
      assert.equal(observed, failure === 'dispatch' || failure === 'begin' ? 0 : 1);
      assert.ok(f.passes.every(pass => pass.ended));
      if (failure === 'observer') {
        f.encode();
        for (const dispatch of f.dispatches) assert.deepEqual(dispatch.bindings, ['scene', 'effects', f.groups[0]]);
      }
    });
  }
}
