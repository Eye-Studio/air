import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  const textures = [], groups = [], events = [], context = { window: {}, GPUTextureUsage: { STORAGE_BINDING: 8 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-aerial-field.js', import.meta.url), 'utf8'), context);
  const device = {
    createTexture(desc) { const value = { desc, destroyed: 0, createView: () => ({}), destroy() { this.destroyed++; } }; textures.push(value); return value; },
    createBindGroup(desc) { const value = { desc }; groups.push(value); return value; },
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

test('horizontal producer dispatch is half-density; resolve follows with separate read/write bindings', () => {
  const f = fixture(); assert.equal(f.textures.length, 0);
  f.owner.encode(f.options);
  assert.deepEqual(Array.from(f.textures[0].desc.size), [22, 11]);
  assert.equal(f.textures[0].desc.format, 'rgba32float');
  assert.deepEqual(f.events.filter(e => e[0] === 'begin').map(e => e[1]), ['aerial-field-produce', 'aerial-field-resolve']);
  assert.deepEqual(f.events.filter(e => e[0] === 'dispatch'), [['dispatch', 1, 2], ['dispatch', 2, 2]]);
  assert.deepEqual(Array.from(f.groups[0].desc.entries, entry => entry.binding), [0, 2, 10]);
  assert.deepEqual(Array.from(f.groups[1].desc.entries, entry => entry.binding), [0, 1, 2, 3, 5, 9, 10]);
  assert.equal(f.groups[0].desc.entries.at(-1).resource, f.groups[1].desc.entries.at(-1).resource);
  assert.equal(f.groups[1].desc.entries.find(e => e.binding === 9).resource, f.options.views.litColorView);
});

test('same-sized stereo views reuse the field sequentially, and each color owner gets its own group', () => {
  const f = fixture(); f.owner.encode(f.options);
  const first = f.groups.length;
  f.owner.encode({ ...f.options, viewOffsetX: 12 });
  assert.equal(f.textures.length, 1); assert.equal(f.groups.length, first);
  for (const input of ['fxScratch', 'fxTemp']) f.owner.encode({ ...f.options, input });
  assert.equal(f.groups.length, 4);
  f.owner.encode({ ...f.options, input: 'fxTemp' }); assert.equal(f.groups.length, 4);
  f.owner.encode({ ...f.options, views: { ...f.options.views, gbufHit0View: {} } });
  assert.equal(f.groups.length, 6, 'generation changed without dimension change');
  f.owner.encode({ ...f.options, targetWidth: 40 });
  assert.equal(f.textures.length, 2); assert.equal(f.textures[0].destroyed, 1);
  f.owner.dispose(); f.owner.dispose(); assert.equal(f.textures[1].destroyed, 1);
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

test('failed field view creation destroys the candidate and allows an explicit retry', () => {
  const f = fixture(), original = f.device.createTexture;
  f.device.createTexture = desc => {
    const texture = original(desc);
    texture.createView = () => { throw Error('view failed'); };
    return texture;
  };
  assert.throws(() => f.owner.encode(f.options), /view failed/);
  assert.equal(f.textures[0].destroyed, 1); assert.equal(f.events.length, 0);
  f.device.createTexture = original; f.owner.encode(f.options);
  assert.deepEqual(Array.from(f.textures[1].desc.size), [22, 11]);
  f.owner.dispose(); assert.equal(f.textures[1].destroyed, 1);
});
