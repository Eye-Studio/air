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
  return { owner, options, textures, groups, events };
}

test('dense producer dispatch is quarter-density; resolve follows with separate read/write bindings', () => {
  const f = fixture(); assert.equal(f.textures.length, 0);
  f.owner.encode(f.options);
  assert.deepEqual(Array.from(f.textures[0].desc.size), [11, 6]);
  assert.equal(f.textures[0].desc.format, 'rgba32float');
  assert.deepEqual(f.events.filter(e => e[0] === 'begin').map(e => e[1]), ['aerial-field-produce', 'aerial-field-resolve']);
  assert.deepEqual(f.events.filter(e => e[0] === 'dispatch'), [['dispatch', 1, 1], ['dispatch', 2, 2]]);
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

function prepared(f){const o=f.options;return {encoder:o.encoder,sceneBindGroup:o.sceneBindGroup,
  hit0:o.views.gbufHit0View,hit2:o.views.gbufHit2View,sourceProducer:o.runtime.producer,sourceResolve:o.runtime.resolve,
  targetWidth:o.targetWidth,targetHeight:o.targetHeight,viewWidth:o.viewWidth,viewHeight:o.viewHeight,
  viewOffsetX:o.viewOffsetX,format:'rgba32float',view:{}};}

test('same-frame borrowed field skips only production, never owns or destroys the borrowed resource',()=>{
  const f=fixture(),field=prepared(f);
  f.owner.encode({...f.options,preparedField:field});
  assert.equal(f.textures.length,0);
  assert.deepEqual(f.events.filter(e=>e[0]==='begin').map(e=>e[1]),['aerial-field-resolve']);
  assert.equal(f.groups[0].desc.entries.at(-1).resource,field.view);
  f.owner.encode({...f.options,preparedField:field});assert.equal(f.groups.length,1);
  f.owner.encode(f.options);assert.equal(f.textures.length,1);
  assert.deepEqual(f.events.filter(e=>e[0]==='begin').slice(-2).map(e=>e[1]),['aerial-field-produce','aerial-field-resolve']);
  assert.notEqual(f.groups.at(-1).desc.entries.at(-1).resource,field.view);
  f.owner.dispose();assert.equal(f.textures[0].destroyed,1);
});

test('borrowed field rejects stale encoders, views, source pipelines, formats and rectangles before encoding',()=>{
  for(const key of ['encoder','sceneBindGroup','hit0','hit2','sourceProducer','sourceResolve','view',
    'targetWidth','targetHeight','viewWidth','viewHeight','viewOffsetX','format']){
    const f=fixture(),field=prepared(f);field[key]=key==='view'?null:{};
    assert.throws(()=>f.owner.encode({...f.options,preparedField:field}),/frame\/source\/view mismatch/);
    assert.equal(f.events.length,0);assert.equal(f.textures.length,0);
  }
});
