import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  const textures = [], groups = [], events = [], context = { window: {}, GPUTextureUsage: { STORAGE_BINDING: 8 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-aerial-field.js', import.meta.url), 'utf8'), context);
  const device = {
    createTexture(desc) {
      if (device.failTextureLabel && desc.label === device.failTextureLabel) throw Error('texture oom');
      const value = { desc, destroyed: 0, createView: () => ({}), destroy() { this.destroyed++; } };
      textures.push(value); return value;
    },
    createBindGroup(desc) { const value = { desc }; groups.push(value); return value; },
    failTextureLabel: null,
  };
  const encoder = { beginComputePass({ label }) { events.push(['begin', label]); return {
    setPipeline(p) { events.push(['pipeline', p]); }, setBindGroup(i, g) { events.push(['group', i, g]); },
    dispatchWorkgroups(x, y) { events.push(['dispatch', x, y]); }, end() { events.push(['end']); },
  }; } };
  const runtime = { producer: {}, resolve: {}, producerLayout: {}, resolveLayout: {} };
  const views = Object.fromEntries(['gbufHit0View', 'gbufHit1View', 'gbufHit2View', 'gbufHit3View',
    'fxColorView', 'litColorView', 'fxTempView', 'fxScratchView'].map(key => [key, {}]));
  const owner = context.window.EngineWebGPUAerialField.create({ device });
  const options = { encoder, runtime, views, sceneBindGroup: {}, input: 'litColor', targetWidth: 22, targetHeight: 11,
    viewWidth: 9, viewHeight: 11, viewOffsetX: 3 };
  return { owner, options, textures, groups, events, device };
}

test('dense producer dispatch is quarter-density; resolve follows with separate read/write bindings', () => {
  const f = fixture(); assert.equal(f.textures.length, 0);
  f.owner.encode(f.options);
  assert.equal(f.textures.length, 2);
  for (const tex of f.textures) {
    assert.deepEqual(Array.from(tex.desc.size), [11, 6]);
    assert.equal(tex.desc.format, 'rgba32float');
    assert.equal(tex.desc.usage, 8);
  }
  assert.equal(f.textures[0].desc.label, 'aerial-field-scatter');
  assert.equal(f.textures[1].desc.label, 'aerial-field-transmission');
  const quarterBytes = 11 * 6 * 16;
  assert.equal(quarterBytes, 1056);
  assert.deepEqual(f.events.filter(e => e[0] === 'begin').map(e => e[1]), ['aerial-field-produce', 'aerial-field-resolve']);
  assert.deepEqual(f.events.filter(e => e[0] === 'dispatch'), [['dispatch', 1, 1], ['dispatch', 2, 2]]);
  assert.deepEqual(Array.from(f.groups[0].desc.entries, entry => entry.binding), [0, 2, 10, 11]);
  assert.deepEqual(Array.from(f.groups[1].desc.entries, entry => entry.binding), [0, 1, 2, 3, 5, 9, 10, 11]);
  const scatter = entry => f.groups[0].desc.entries.find(e => e.binding === entry).resource;
  assert.equal(scatter(10), f.groups[1].desc.entries.find(e => e.binding === 10).resource);
  assert.equal(scatter(11), f.groups[1].desc.entries.find(e => e.binding === 11).resource);
  assert.equal(f.groups[1].desc.entries.find(e => e.binding === 9).resource, f.options.views.litColorView);
});

test('same-sized stereo views reuse the field sequentially, and each color owner gets its own group', () => {
  const f = fixture(); f.owner.encode(f.options);
  const first = f.groups.length;
  f.owner.encode({ ...f.options, viewOffsetX: 12 });
  assert.equal(f.textures.length, 2); assert.equal(f.groups.length, first);
  for (const input of ['fxScratch', 'fxTemp']) f.owner.encode({ ...f.options, input });
  assert.equal(f.groups.length, 4);
  f.owner.encode({ ...f.options, input: 'fxTemp' }); assert.equal(f.groups.length, 4);
  f.owner.encode({ ...f.options, views: { ...f.options.views, gbufHit0View: {} } });
  assert.equal(f.groups.length, 6, 'generation changed without dimension change');
  f.owner.encode({ ...f.options, targetWidth: 40 });
  assert.equal(f.textures.length, 4);
  assert.equal(f.textures[0].destroyed, 1);
  assert.equal(f.textures[1].destroyed, 1);
  f.owner.dispose(); f.owner.dispose();
  assert.equal(f.textures[3].destroyed, 1);
  assert.equal(f.textures[2].destroyed, 1);
  assert.throws(() => f.owner.encode(f.options), /disposed/);
});

test('bad rectangles or missing contracts fail before allocation or encoder mutation', () => {
  const f = fixture();
  for (const patch of [{ viewWidth: 0 }, { viewWidth: 30 }, { viewOffsetX: -1 }, { targetHeight: NaN },
    { viewHeight: 12 }, { input: 'unknown' }, { views: {} }, { runtime: {} },
    { views: { ...f.options.views, litColorView: f.options.views.fxColorView } }]) {
    assert.throws(() => f.owner.encode({ ...f.options, ...patch }));
  }
  assert.equal(f.events.length, 0); assert.equal(f.textures.length, 0);
});

test('second plane allocation failure destroys the first plane and leaves no encoder work', () => {
  const f = fixture(); f.device.failTextureLabel = 'aerial-field-transmission';
  assert.throws(() => f.owner.encode(f.options), /texture oom/);
  assert.equal(f.textures.length, 1);
  assert.equal(f.textures[0].destroyed, 1);
  assert.equal(f.events.length, 0);
  f.device.failTextureLabel = null;
  f.owner.encode(f.options);
  assert.equal(f.textures.length, 3);
  assert.equal(f.textures[2].desc.label, 'aerial-field-transmission');
});
