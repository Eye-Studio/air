import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const USAGE = Object.freeze({
  STORAGE_BINDING: 8,
  TEXTURE_BINDING: 4,
  RENDER_ATTACHMENT: 16,
  COPY_SRC: 1,
  COPY_DST: 2,
});
const STORAGE_TEX = USAGE.STORAGE_BINDING | USAGE.TEXTURE_BINDING;

function loadTargets(options = {}) {
  const textures = [];
  const window = {};
  const device = {
    createTexture(descriptor) {
      const texture = {
        descriptor,
        destroyed: false,
        createView() { return { texture: this }; },
        destroy() { this.destroyed = true; },
      };
      textures.push(texture);
      return texture;
    },
    createBindGroup: (descriptor) => descriptor,
  };
  vm.runInNewContext(readFileSync('rhi/webgpu-frame-targets.js', 'utf8'), {
    window,
    GPUTextureUsage: { ...USAGE },
  });
  const targets = window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({
    ...options,
    device,
    sceneFormat: 'rgba16float',
    postBindGroupLayout: {},
    tileBindGroupLayout: {},
    blitBindGroupLayout: {},
    blitSampler: {},
    postUniformBuffers: [{}],
    blitUniformBuffer: {},
  });
  return { targets, textures };
}

function fakeEncoder() {
  const commands = [];
  return {
    commands,
    copyTextureToTexture(source, destination, size) {
      commands.push({
        type: 'copy',
        sourceTexture: source.texture,
        destTexture: destination.texture,
        sourceOrigin: Array.from(source.origin || [0, 0, 0]),
        destOrigin: Array.from(destination.origin || [0, 0, 0]),
        size: Array.from(size),
      });
    },
    beginComputePass({ label }) {
      const cmd = { type: 'compute', label, pipeline: null };
      commands.push(cmd);
      return {
        setPipeline(pipeline) { cmd.pipeline = pipeline; },
        setBindGroup(index, group) { (cmd.groups ||= {})[index] = group; },
        dispatchWorkgroups() {},
        end() {},
      };
    },
  };
}

test('primary readback usage is opt-in and resize advances its target generation',()=>{
 const ordinary=loadTargets();ordinary.targets.ensurePostTextures(17,3);
 assert.throws(()=>ordinary.targets.getPrimaryReadbackTextures(),/not enabled/);
 assert.equal(ordinary.targets.getProBufferViews().gbufHit2View.texture.descriptor.usage & USAGE.COPY_SRC,0);
 assert.equal(ordinary.targets.getProBufferViews().gbufHit1View.texture.descriptor.usage & USAGE.COPY_SRC,0);
 const diagnostic=loadTargets({primaryReadback:true});diagnostic.targets.ensurePostTextures(17,3);
 const first=diagnostic.targets.getPrimaryReadbackTextures();
 assert.equal(first.hit0.descriptor.usage & USAGE.COPY_SRC,USAGE.COPY_SRC);
 assert.equal(first.hit1.descriptor.usage & USAGE.COPY_SRC,USAGE.COPY_SRC);
 assert.equal(first.hit2.descriptor.usage & USAGE.COPY_SRC,USAGE.COPY_SRC);
 diagnostic.targets.ensurePostTextures(17,3);assert.equal(diagnostic.targets.state.generation,first.generation);
 diagnostic.targets.ensurePostTextures(18,3);
 const next=diagnostic.targets.getPrimaryReadbackTextures();
 assert.equal(next.generation,first.generation+1);assert.equal(next.width,18);
 assert.notEqual(next.hit0,first.hit0);assert.equal(first.hit0.destroyed,true);
 ordinary.targets.dispose();diagnostic.targets.dispose();
});

function fxPair(targets) {
  const views = targets.getProBufferViews();
  return { scratch: views.fxScratchView.texture, temp: views.fxTempView.texture };
}

test('FX readback is opt-in, has no texture-usage changes and rejects retired generations', () => {
  assert.throws(() => loadTargets({ fxTempReadback: 1 }), /must be boolean/);
  const ordinary = loadTargets(), diagnostic = loadTargets({ fxTempReadback: true });
  assert.throws(() => diagnostic.targets.getFxTempReadbackTexture(), /not enabled\/ready/);
  ordinary.targets.ensurePostTextures(17, 3); diagnostic.targets.ensurePostTextures(17, 3);
  assert.throws(() => ordinary.targets.getFxTempReadbackTexture(), /not enabled\/ready/);
  const first = diagnostic.targets.getFxTempReadbackTexture();
  assert.equal(first.texture, fxPair(diagnostic.targets).temp);
  assert.equal(first.width, 17); assert.equal(first.height, 3); assert.equal(first.format, 'rgba16float');
  assert.equal(JSON.stringify(diagnostic.textures.map(t => t.descriptor)), JSON.stringify(ordinary.textures.map(t => t.descriptor)));
  diagnostic.targets.ensurePostTextures(18, 3);
  const next = diagnostic.targets.getFxTempReadbackTexture();
  assert.equal(next.generation, first.generation + 1); assert.notEqual(next.texture, first.texture);
  assert.equal(first.texture.destroyed, true);
  diagnostic.targets.dispose(); ordinary.targets.dispose();
  assert.throws(() => diagnostic.targets.getFxTempReadbackTexture(), /not enabled\/ready/);
});

test('base and reflected atmosphere use distinct declared inputs without copies or double dispatch',()=>{
  const {targets}=loadTargets();targets.ensurePostTextures(20,12);
  const direct={},reflected={},output={};
  for(const input of ['litColor','fxTemp']){
    const encoder=fakeEncoder();
    const owner={pipelines:{atmosphere:{},output:{}},
      getDispatchPlan:()=>({passes:['atmosphere','output'],atmosphereInput:input}),
      getDispatchOrder(){throw Error('plan owns binding source');}};
    targets.dispatchProRender(encoder,owner,{}, {atmosphere:reflected,atmosphereDirect:direct,output});
    assert.deepEqual(encoder.commands.map(c=>c.label),['pro-atmosphere','pro-output']);
    assert.equal(encoder.commands[0].groups[1],input==='litColor'?direct:reflected);
    assert.equal(encoder.commands[1].groups[1],output);
    const only=fakeEncoder();targets.dispatchProRender(only,owner,{}, {output},{outputOnly:true});
    assert.deepEqual(only.commands.map(c=>c.label),['pro-output']);
  }
  targets.dispose();
});

test('late rigid output skips only redundant preliminary optics and finishes once',()=>{
  const {targets}=loadTargets();targets.ensurePostTextures(20,12);
  const pipelines={pipelines:{trace:{},output:{},outputDof:{}},getDispatchOrder:()=>['trace','outputDof']};
  const encoder=fakeEncoder();
  targets.dispatchProRender(encoder,pipelines,{}, {trace:{}},{deferOutput:true});
  assert.deepEqual(encoder.commands.map(c=>c.label),['pro-trace']);
  targets.dispatchProRender(encoder,pipelines,{}, {outputDof:{}},{outputOnly:true,outputPassId:'outputDof'});
  assert.deepEqual(encoder.commands.map(c=>c.label),['pro-trace','pro-outputDof']);
  assert.throws(()=>targets.dispatchProRender(encoder,pipelines,{}, {},{deferOutput:1}),/boolean/);
  assert.throws(()=>targets.dispatchProRender(encoder,pipelines,{}, {},{deferOutput:true,outputOnly:true}),/output-only/);
  targets.dispose();
});

test('rigid metric snapshot is demand-created, exact f32 format, reused and retired on resize',()=>{
  const {targets,textures}=loadTargets();targets.ensurePostTextures(20,12);const before=textures.length,encoder=fakeEncoder();
  const first=targets.copyMetricDepthForCharacter(encoder),second=targets.copyMetricDepthForCharacter(encoder);
  assert.equal(textures.length,before+1);assert.equal(first.texture,second.texture);
  assert.equal(first.texture.descriptor.format,'rgba32float');
  assert.equal(first.texture.descriptor.usage,USAGE.TEXTURE_BINDING|USAGE.COPY_DST);
  assert.equal(encoder.commands[0].sourceTexture,targets.getProBufferViews().gbufHit0View.texture);
  assert.deepEqual(encoder.commands[0].size,[20,12]);
  targets.ensurePostTextures(24,16);assert.equal(first.texture.destroyed,true);
  const resized=targets.copyMetricDepthForCharacter(encoder);assert.notEqual(resized.texture,first.texture);
  assert.deepEqual(encoder.commands.at(-1).size,[24,16]);targets.dispose();assert.equal(resized.texture.destroyed,true);
});

test('glossyCopy targets: usage, view copy, bounds, resize, outputOnly', () => {
  const { targets, textures } = loadTargets();
  targets.ensurePostTextures(19, 13);
  const { scratch, temp } = fxPair(targets);
  assert.ok(scratch && temp && scratch !== temp);
  assert.equal(scratch.descriptor.usage, STORAGE_TEX | USAGE.COPY_DST | USAGE.COPY_SRC);
  assert.equal(temp.descriptor.usage, STORAGE_TEX | USAGE.COPY_SRC | USAGE.COPY_DST);
  assert.equal(scratch.descriptor.format, 'rgba16float');
  assert.equal(temp.descriptor.format, 'rgba16float');
  for (const tex of textures) {
    if (tex === scratch || tex === temp) continue;
    const u = tex.descriptor.usage;
    if (u !== STORAGE_TEX && u !== (STORAGE_TEX | USAGE.RENDER_ATTACHMENT)) continue;
    assert.equal(u & (USAGE.COPY_SRC | USAGE.COPY_DST), 0);
  }

  let glossyAlloc = 0;
  const pipelines = {
    pipelines: { specular: 'spec', indirect: 'ind', output: 'out' },
    getDispatchOrder: () => ['specular', 'glossyCopy', 'indirect'],
    createGlossyTransportResources() { glossyAlloc += 1; return { encode() {}, dispose() {}, beginFrame() {} }; },
    createSpecularTransportResources() {
      return {
        encode(encoder) {
          encoder.beginComputePass({ label: 'pro-specular-transport' }).end();
        },
        dispose() {},
        beginFrame() {},
      };
    },
  };
  const encoder = fakeEncoder();
  targets.nextViewSlot(2);
  targets.dispatchProRender(encoder, pipelines, null, { specular: {}, indirect: {} }, {
    viewOffsetX: 7, viewWidth: 9, viewHeight: 11,
  });
  assert.equal(glossyAlloc, 0);
  assert.equal(encoder.commands.length, 3);
  assert.equal(encoder.commands[0].type, 'compute');
  assert.equal(encoder.commands[0].label, 'pro-specular-transport');
  assert.deepEqual(encoder.commands[1], {
    type: 'copy',
    sourceTexture: temp,
    destTexture: scratch,
    sourceOrigin: [7, 0, 0],
    destOrigin: [7, 0, 0],
    size: [9, 11],
  });
  assert.equal(encoder.commands[2].type, 'compute');
  assert.equal(encoder.commands[2].label, 'pro-indirect');
  assert.equal(encoder.commands[2].pipeline, 'ind');

  // Right-eye / odd width / partial edge; slot must not become pixel offset.
  const slot = targets.nextViewSlot(2);
  assert.equal(slot, 1);
  const right = fakeEncoder();
  targets.dispatchProRender(right, {
    ...pipelines,
    getDispatchOrder: () => ['glossyCopy'],
  }, null, {}, { viewOffsetX: 10, viewWidth: 9, viewHeight: 13 });
  assert.deepEqual(right.commands[0].sourceOrigin, [10, 0, 0]);
  assert.deepEqual(right.commands[0].size, [9, 13]);
  assert.equal(right.commands[0].sourceTexture, temp);

  // Repeat same view/slot: identity per command, same owned handles.
  const again = fakeEncoder();
  targets.dispatchProRender(again, {
    ...pipelines,
    getDispatchOrder: () => ['glossyCopy'],
  }, null, {}, { viewOffsetX: 10, viewWidth: 9, viewHeight: 13 });
  assert.equal(again.commands[0].sourceTexture, temp);
  assert.equal(again.commands[0].destTexture, scratch);
  assert.deepEqual(again.commands[0].sourceOrigin, [10, 0, 0]);

  // Invalid bounds / NaN fail before any encoding.
  for (const opts of [
    { viewOffsetX: 0, viewWidth: 0, viewHeight: 4 },
    { viewOffsetX: 0, viewWidth: 4, viewHeight: 0 },
    { viewOffsetX: Number.NaN, viewWidth: 4, viewHeight: 4 },
    { viewOffsetX: 1.5, viewWidth: 4, viewHeight: 4 },
    { viewOffsetX: -1, viewWidth: 4, viewHeight: 4 },
    { viewOffsetX: 16, viewWidth: 4, viewHeight: 4 },
    { viewOffsetX: 0, viewWidth: 20, viewHeight: 4 },
    { viewOffsetX: 0, viewWidth: 4, viewHeight: 14 },
  ]) {
    const bad = fakeEncoder();
    assert.throws(() => targets.dispatchProRender(bad, {
      ...pipelines,
      getDispatchOrder: () => ['specular', 'glossyCopy'],
    }, null, { specular: {} }, opts), /glossyCopy/);
    assert.equal(bad.commands.length, 0);
  }

  // outputOnly never schedules glossyCopy.
  const outOnly = fakeEncoder();
  targets.dispatchProRender(outOnly, {
    ...pipelines,
    getDispatchOrder() { throw new Error('getDispatchOrder must not run for outputOnly'); },
  }, null, { output: {} }, { outputOnly: true });
  assert.equal(outOnly.commands.length, 1);
  assert.equal(outOnly.commands[0].label, 'pro-output');
  assert.equal(glossyAlloc, 0);

  // Resize / dispose reallocates distinct handles with same usage contract.
  const oldScratch = scratch;
  const oldTemp = temp;
  targets.ensurePostTextures(8, 4);
  assert.ok(oldScratch.destroyed && oldTemp.destroyed);
  const next = fxPair(targets);
  assert.ok(next.scratch && next.temp);
  assert.notEqual(next.scratch, oldScratch);
  assert.notEqual(next.temp, oldTemp);
  assert.equal(next.scratch.descriptor.usage, STORAGE_TEX | USAGE.COPY_DST | USAGE.COPY_SRC);
  assert.equal(next.temp.descriptor.usage, STORAGE_TEX | USAGE.COPY_SRC | USAGE.COPY_DST);
  assert.deepEqual(Array.from(next.scratch.descriptor.size), [8, 4]);
  const resized = fakeEncoder();
  targets.dispatchProRender(resized, {
    ...pipelines,
    getDispatchOrder: () => ['glossyCopy'],
  }, null, {}, { viewOffsetX: 1, viewWidth: 5, viewHeight: 3 });
  assert.equal(resized.commands[0].sourceTexture, next.temp);
  assert.equal(resized.commands[0].destTexture, next.scratch);
  assert.deepEqual(resized.commands[0].size, [5, 3]);

  const reversed = fakeEncoder();
  targets.dispatchProRender(reversed, {
    ...pipelines, getDispatchOrder: () => ['indirectCopy'],
  }, null, {}, { viewOffsetX: 1, viewWidth: 5, viewHeight: 3 });
  assert.equal(reversed.commands[0].sourceTexture, next.scratch);
  assert.equal(reversed.commands[0].destTexture, next.temp);
  assert.deepEqual(reversed.commands[0].sourceOrigin, [1, 0, 0]);
  assert.deepEqual(reversed.commands[0].size, [5, 3]);

  const folded = fakeEncoder();
  targets.dispatchProRender(folded, {
    ...pipelines, getDispatchOrder: () => [],
  }, null, {}, { viewOffsetX: 1, viewWidth: 5, viewHeight: 3 });
  assert.equal(folded.commands.length, 0);

  targets.dispose();
  assert.ok(next.scratch.destroyed && next.temp.destroyed);
});
