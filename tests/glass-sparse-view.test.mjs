import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import {createMassCapSideWGSL} from '../engine/water/mass-cap-side-source.mjs';

test('analytic optical reader carries authenticated origin normals through every scene call',()=>{
  const ray=loadChunks(),capReaderSource=['liquid-mass-cap','liquid-mass-cap-ray']
    .map(name=>readFileSync(new URL(`../shaders/compute/${name}.wgsl`,import.meta.url),'utf8')).join('\n')
    +'\n'+createMassCapSideWGSL()+'\n'+createComponentCapViewSource();
  const source=ray.createGlassLiquidViewWGSL({surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource});
  assert.match(source,/@binding\(3\) var<storage,read> liquidComponents/);
  assert.match(source,/glvNearestCaps\(ro,rd,rayMin,originFeature,originNormal,pose,dims,&best,diag\)/);
  assert.match(source,/false, vec3f\(0\.0\), &diag\)/);
  assert.match(source,/false, vec3f\(0\.0\), &diag2\)/);
  assert.match(source,/massCapRayIntervalFromBoundary\(vec3f\(0.0\),floor-c.y,c.w,local,rd,originNormal\)/);
  assert.match(source,/return glvCapBoundaryPoint\(p,hit.feature,hit.normal\)/);
  assert.match(source,/let capSide=massCapPointSide\(c.xyz,floor,c.w,p,rd\)/);
  assert.match(source,/return GlvMedia\(path.medium,path.medium,glvBeer\(path.medium,hit.t\)\)/);
  assert.match(source,/if\(entering\)\{return GlvMedia\(path.medium,GLV_MED_GLASS,glvBeer\(path.medium,hit.t\)\);\}/);
  assert.match(source,/reflDir, w \* wr, pose, dims,path.medium/);
  assert.match(source,/tranDir, w \* wt, pose, dims,media.after/);
  assert.match(source,/if\(media.before!=path.medium\)\{\s*\*diag=14u/);
  assert.match(source,/all\(normal==vec3f\(0.0,-1.0,0.0\)\)&&floor>c.y-c.w\)\{continue;\}/);
  assert.throws(()=>ray.createGlassLiquidViewWGSL({analyticCaps:true,capReaderSource}),/require sparse/);
});

test('analytic view binds only distinct admitted cap storage and retains camera ABI',async()=>{
  const m=mockDevice(),field={size:1024,usage:128},status={size:32,usage:128},components={size:8194*16,usage:128};
  const view=await createGlassLiquidView(m.device,field,'','rgba8unorm',
    {surfaceModel:'sparse-geometric',status,components,analyticCaps:true});
  assert.equal(m.layouts[0].entries.length,4);
  assert.equal(m.layouts[0].entries[3].buffer.minBindingSize,8194*16);
  assert.equal(m.groups[0].entries[3].resource.buffer,components);
  assert.equal(m.buffers[0].size,80);await view.dispose();
  for(const bad of [field,status,{size:16,usage:128},{size:8194*16,usage:0}]){
    await assert.rejects(createGlassLiquidView(mockDevice().device,field,'','rgba8unorm',
      {surfaceModel:'sparse-geometric',status,components:bad,analyticCaps:true}));
  }
});

function loadChunks() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.createContext(context);
  for (const name of ['ray-liquid.js', 'ray-liquid-sparse.js', 'glass-liquid-view.js']) {
    vm.runInContext(
      readFileSync(new URL(`../shaders/webgpu/${name}`, import.meta.url), 'utf8'),
      context,
    );
  }
  return context.window.EngineShaderChunks.webgpuRay;
}

function mockDevice() {
  const layouts = [];
  const groups = [];
  const buffers = [];
  const lost = new Promise(() => {});
  const device = {
    lost,
    features: { has: () => false },
    pushErrorScope() {},
    async popErrorScope() { return null; },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createShaderModule: () => ({}),
    createPipelineLayout: () => ({}),
    async createRenderPipelineAsync() { return {}; },
    createBuffer(desc) { const buf = { ...desc, destroy() {} }; buffers.push(buf); return buf; },
    createBindGroup(desc) { groups.push(desc); return desc; },
    createCommandEncoder() {
      return {
        beginRenderPass() { return { setPipeline() {}, setBindGroup() {}, draw() {}, end() {} }; },
        finish() { return {}; },
      };
    },
    queue: {
      writeBuffer() {},
      submit() {},
      async onSubmittedWorkDone() {},
    },
  };
  return { device, layouts, groups, buffers };
}

test('range pruning requires producer admission and retains an exact full-scan baseline',()=>{
  const ray=loadChunks();
  assert.doesNotMatch(ray.createRayLiquidSparseWGSL(),/fn sparseRayTileRange/);
  assert.doesNotMatch(ray.createRayLiquidSparseWGSL({rangePruning:true}),/fn sparseRayTileRange/);
  const fast=ray.createGlassLiquidViewWGSL({surfaceModel:'sparse-geometric'});
  const baseline=ray.createGlassLiquidViewWGSL({surfaceModel:'sparse-geometric',sparseRangePruning:false});
  assert.match(fast,/fn sparseRayTileRange/);
  assert.match(fast,/magnitude >= 0x00800000u/);
  assert.match(fast,/abs\(rd\[axis\]\) < 1\.0e-20/);
  assert.ok(fast.indexOf('tMax > 1.0e6')<fast.indexOf('let z0 = ro.z + rd.z * tMin'));
  assert.match(fast,/padding < SPARSE_MIN_NORMAL\) \{ return full; \}/);
  assert.match(fast,/let tileRange = sparseRayTileRange\(hdr, ro, rd, tMin, tMax\)/);
  assert.match(baseline,/let tileRange = vec2u\(0u, hdr.tileCount\)/);
  assert.doesNotMatch(baseline,/fn sparseRayTileRange/);
  assert.throws(()=>ray.createGlassLiquidViewWGSL({sparseRangePruning:1}),/must be boolean/);
});

test('default glass view WGSL stays dense density ABI without status or sparse reader', () => {
  const ray = loadChunks();
  const wgsl = ray.createGlassLiquidViewWGSL({ floorY: -0.01 });
  assert.match(wgsl, /@group\(0\) @binding\(1\) var<storage, read> liquidField: array<vec4f>;/);
  assert.doesNotMatch(wgsl, /@group\(0\) @binding\(2\)/);
  assert.doesNotMatch(wgsl, /liquidStatus/);
  assert.doesNotMatch(wgsl, /sparsePublicationAdmitted/);
  assert.doesNotMatch(wgsl, /sparseLiquidSample/);
  assert.doesNotMatch(wgsl, /sparse-geometric/);
  assert.match(wgsl, /liquidFieldIntersectAfter\(/);
  assert.match(wgsl, /liquidSideOnIso\(/);
  assert.match(wgsl, /liquidReadHeader\(/);
  assert.match(wgsl, /hdr1\.z == 1/);
  assert.match(wgsl, /h0\.x != 1\.0 && h0\.x != 2\.0/);
  assert.equal(typeof ray.createRayLiquidSparseWGSL, 'function');
});

test('explicit sparse-geometric view concatenates guarded v3 reader and routes optics taps', () => {
  const ray = loadChunks();
  const wgsl = ray.createGlassLiquidViewWGSL({ floorY: -0.01, surfaceModel: 'sparse-geometric' });
  assert.match(wgsl, /@group\(0\) @binding\(2\) var<storage, read> liquidStatus: array<u32>;/);
  assert.match(wgsl, /fn sparsePublicationAdmitted\(\) -> bool/);
  assert.match(wgsl, /bitcast<vec4u>\(liquidField\[0\]\)/);
  assert.match(wgsl, /liquidStatus\[0\] != 0u/);
  assert.match(wgsl, /liquidStatus\[1\] == h0\.z && liquidStatus\[2\] == h0\.y && liquidStatus\[3\] == h3\.x/);
  assert.match(wgsl, /h0\.x != 3u/);
  assert.match(wgsl, /fn sparseLiquidSample\(/);
  assert.match(wgsl, /fn sparseLiquidFieldIntersectAfter\(/);
  assert.match(wgsl, /fn sparseLiquidSideOnIso\(/);
  assert.match(wgsl, /sparseLiquidFieldIntersectAfter\(/);
  assert.match(wgsl, /sparseLiquidSideOnIso\(/);
  assert.match(wgsl, /sparseReadHeader\(/);
  assert.match(wgsl, /sparseLiquidSample\(/);
  assert.match(wgsl, /fn glvReadPose\(\) -> GlvPose \{[\s\S]*?let hdr = sparseReadHeader\(\);/);
  assert.doesNotMatch(wgsl, /fn glvReadPose\(\) -> GlvPose \{[\s\S]*?h1\.z == 1/);
  assert.doesNotMatch(wgsl, /hdr1\.z == 1/);
  assert.match(wgsl, /GLV_DIAG_LIQUID_INVALID/);
  assert.match(wgsl, /GLV_DIAG_LIQUID_EXHAUST/);
  assert.match(wgsl, /if \(!sparsePublicationAdmitted\(\) \|\| hdr\.ok == 0u \|\| false\)/);
  assert.match(wgsl, /if \(!sparsePublicationAdmitted\(\)\) \{ return liquidInvalidHit\(\); \}/);
  assert.match(wgsl, /if \(!sparsePublicationAdmitted\(\)\) \{ return -1; \}/);
  assert.doesNotMatch(wgsl, /for \(var tileIndex = 0u; tileIndex < hdr\.tileCount; tileIndex\+\+\) \{\s+if \(!sparseValidateTile/);
  assert.throws(
    () => ray.createGlassLiquidViewWGSL({ surfaceModel: 'geometric' }),
    /density or sparse-geometric/,
  );
});

test('generic sparse factory default keeps standalone directory scan; guard is opt-in only', () => {
  const ray = loadChunks();
  const def = ray.createRayLiquidSparseWGSL();
  const guarded = ray.createRayLiquidSparseWGSL({ publicationGuard: true });
  assert.match(def, /Standalone witness has no external admission certificate/);
  assert.match(def, /for \(var tileIndex = 0u; tileIndex < hdr\.tileCount; tileIndex\+\+\)/);
  assert.match(def, /if \(!sparseValidateTile\(hdr, tileIndex\)\) \{ return vec2f\(0\.0, 0\.0\); \}/);
  assert.doesNotMatch(def, /sparsePublicationAdmitted/);
  assert.match(def, /fn sparseLiquidSideOnIso\(/);
  assert.match(guarded, /if \(!sparsePublicationAdmitted\(\)\) \{ return vec2f\(0\.0, 0\.0\); \}/);
  assert.match(guarded, /Guarded immutable publication skips full-directory revalidation/);
  assert.doesNotMatch(guarded, /Standalone witness has no external admission certificate/);
  assert.doesNotMatch(guarded, /for \(var tileIndex = 0u; tileIndex < hdr\.tileCount; tileIndex\+\+\) \{\s+if \(!sparseValidateTile\(hdr, tileIndex\)\) \{ return vec2f/);
});

test('sparse glass view adapter binds STORAGE status at 2 and keeps 80B camera ABI', async () => {
  const m = mockDevice();
  const field = { size: 1024, usage: 128 };
  const status = { size: 16, usage: 128 };
  const view = await createGlassLiquidView(
    m.device, field, '', 'rgba8unorm', { surfaceModel: 'sparse-geometric', status },
  );
  assert.equal(m.layouts[0].entries.length, 3);
  assert.equal(m.layouts[0].entries[2].binding, 2);
  assert.equal(m.layouts[0].entries[2].buffer.type, 'read-only-storage');
  assert.equal(m.layouts[0].entries[2].buffer.minBindingSize, 16);
  assert.equal(m.groups[0].entries.length, 3);
  assert.equal(m.groups[0].entries[2].resource.buffer, status);
  assert.notEqual(m.groups[0].entries[1].resource.buffer, status);
  assert.equal(m.buffers[0].size, 80);
  const cam = new Float32Array(20);
  view.draw({}, cam);
  await view.dispose();
});

test('default glass view adapter rejects sparse status leakage and preserves two bindings', async () => {
  const m = mockDevice();
  await assert.rejects(
    createGlassLiquidView(m.device, {}, '', 'rgba8unorm', { status: { size: 16, usage: 128 } }),
    /status binds only for sparse-geometric/,
  );
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm');
  assert.equal(m.layouts.at(-1).entries.length, 2);
  assert.equal(m.buffers.at(-1).size, 80);
  await view.dispose();
});

test('sparse adapter requires correctly sized distinct STORAGE status', async () => {
  const m = mockDevice();
  const field = { size: 64, usage: 128 };
  await assert.rejects(
    createGlassLiquidView(m.device, field, '', 'rgba8unorm', { surfaceModel: 'sparse-geometric' }),
    /distinct STORAGE status/,
  );
  await assert.rejects(
    createGlassLiquidView(m.device, field, '', 'rgba8unorm', { surfaceModel: 'sparse-geometric', status: field }),
    /distinct STORAGE status/,
  );
  await assert.rejects(
    createGlassLiquidView(m.device, field, '', 'rgba8unorm', {
      surfaceModel: 'sparse-geometric', status: { size: 8, usage: 128 },
    }),
    /at least 16 STORAGE bytes/,
  );
  await assert.rejects(
    createGlassLiquidView(m.device, field, '', 'rgba8unorm', {
      surfaceModel: 'sparse-geometric', status: { size: 16, usage: 64 },
    }),
    /must be STORAGE/,
  );
  await assert.rejects(
    createGlassLiquidView(m.device, field, '', 'rgba8unorm', { surfaceModel: 'density-from-header-3' }),
    /density or sparse-geometric/,
  );
});
