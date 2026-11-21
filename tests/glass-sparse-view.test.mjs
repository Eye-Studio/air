import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';
import {
  assertFloorFilmOpticSnapshot,
  createFloorFilmPublicationGpu,
  FLOOR_FILM_PACKET_BYTES,
  FLOOR_FILM_RENDER_STATUS_BYTES,
  FLOOR_FILM_STATUS_BYTES,
} from '../rhi/liquid-floor-film-publication-gpu.mjs';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import {createMassCapSideWGSL} from '../engine/water/mass-cap-side-source.mjs';
import { publishFloorFilmVolume, FLOOR_FILM_OWNER } from '../engine/water/floor-film-volume.mjs';

function capReaderSource(){
  return ['liquid-mass-cap','liquid-mass-cap-ray']
    .map(name=>readFileSync(new URL(`../shaders/compute/${name}.wgsl`,import.meta.url),'utf8')).join('\n')
    +'\n'+createMassCapSideWGSL()+'\n'+createComponentCapViewSource();
}

function floorFilmReaderSource(){
  return readFileSync(new URL('../shaders/compute/liquid-floor-film-ray.wgsl',import.meta.url),'utf8');
}

test('analytic optical reader carries authenticated origin normals through every scene call',()=>{
  const ray=loadChunks();
  const source=ray.createGlassLiquidViewWGSL({surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource:capReaderSource()});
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
  assert.doesNotMatch(source,/@binding\(4\)/);
  assert.doesNotMatch(source,/floorFilmRayIntersect/);
  assert.throws(()=>ray.createGlassLiquidViewWGSL({analyticCaps:true,capReaderSource:capReaderSource()}),/require sparse/);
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

test('floor-film optics default off stays byte-identical; QA embed reuses reader without probe',()=>{
  const ray=loadChunks();
  const caps=capReaderSource();
  const baseline=ray.createGlassLiquidViewWGSL({surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource:caps});
  const again=ray.createGlassLiquidViewWGSL({surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource:caps,floorFilmOptics:false});
  assert.equal(again,baseline);
  const film=ray.createGlassLiquidViewWGSL({
    surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource:caps,
    floorFilmOptics:true,floorFilmReaderSource:floorFilmReaderSource(),
  });
  assert.match(film,/@group\(0\) @binding\(4\) var<storage, read> floorFilmPacket/);
  assert.match(film,/fn floorFilmRayIntersect/);
  assert.match(film,/GLV_FILM_FEATURE/);
  assert.match(film,/GLV_DIAG_FILM_RACE/);
  assert.match(film,/waterBefore = before/);
  assert.match(film,/initialWater/);
  assert.doesNotMatch(film,/\bfloorFilmRayProbe\b/);
  assert.doesNotMatch(film,/\bfloorFilmRayIn\b/);
  assert.doesNotMatch(film,/Not refractive proof/);
  assert.match(film,/not claimed here/);
  assert.throws(()=>ray.createGlassLiquidViewWGSL({
    surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource:caps,floorFilmOptics:true,
  }),/reader source/);
  assert.throws(()=>ray.createGlassLiquidViewWGSL({
    surfaceModel:'sparse-geometric',floorFilmOptics:true,floorFilmReaderSource:floorFilmReaderSource(),
  }),/analytic caps/);
  const phys=ray.createGlassLiquidViewWGSL({
    surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource:caps,
    floorFilmOptics:true,floorFilmReaderSource:floorFilmReaderSource(),
    floorFilmPhysicalFirstHit:true,
  });
  assert.match(phys,/DIAGNOSTIC ONLY: physical first-hit/);
  assert.match(phys,/Not refractive proof/);
  assert.throws(()=>ray.createGlassLiquidViewWGSL({
    surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource:caps,
    floorFilmPhysicalFirstHit:true,
  }),/requires floorFilmOptics/);
});

const FILM_USAGE={STORAGE:128,UNIFORM:64,COPY_SRC:4,COPY_DST:8,MAP_READ:1};
const filmPose=Object.freeze({x:0,y:0,z:0,qx:0,qy:0,qz:0,qw:1});

function filmMockGpu(){
  const buffers=[],copies=[];
  const device={
    pushErrorScope(){},async popErrorScope(){return null;},
    createBuffer(d){
      const data=new ArrayBuffer(d.size);
      const b={
        ...d,data,words:new Uint32Array(data),destroyed:false,
        getMappedRange(offset=0,size=undefined){return data.slice(offset,offset+(size??(d.size-offset)));},
        unmap(){},destroy(){this.destroyed=true;},async mapAsync(){},
      };
      buffers.push(b);return b;
    },
    createCommandEncoder(){
      return {
        copyBufferToBuffer(src,srcOffset,dst,dstOffset,size){
          copies.push({src,dst,size});
          new Uint8Array(dst.data,dstOffset,size).set(new Uint8Array(src.data,srcOffset,size));
        },
        finish:()=>({}),
      };
    },
    queue:{
      submit(){},
      writeBuffer(buffer,offset,data){
        const bytes=data instanceof ArrayBuffer?new Uint8Array(data)
          :new Uint8Array(data.buffer,data.byteOffset??0,data.byteLength);
        new Uint8Array(buffer.data,offset,bytes.byteLength).set(bytes);
      },
      async onSubmittedWorkDone(){},
    },
  };
  return {device,buffers,copies};
}

function filmStorage(mock,size,word0=0){
  const buffer=mock.device.createBuffer({size,usage:FILM_USAGE.STORAGE|FILM_USAGE.COPY_SRC|FILM_USAGE.COPY_DST});
  if(word0)buffer.words[0]=word0>>>0;
  return buffer;
}

function seedJointRenderStatus(buffer,{revision,count=1}){
  const words=new Uint32Array(buffer.data);
  words[0]=0;words[5]=revision>>>0;words[6]=count>>>0;words[7]=1;
  return buffer;
}

function thicknessPub(){
  const cellSizeM=Math.fround(0.008);
  const result=publishFloorFilmVolume({
    cellSizeM,maxCells:16,floorY:0,
    samples:[{id:'c0',x:Math.fround(0.001),z:Math.fround(0.001),volumeM3:2e-9,owner:FLOOR_FILM_OWNER.COARSE}],
  });
  assert.equal(result.ok,true);
  return result.publication;
}

async function issueBrandedFilmSnapshot(mock,{revision=3,withRenderStatus=true}={}){
  const fieldBytes=1024;
  const capBytes=8194*16;
  const owner=await createFloorFilmPublicationGpu(mock.device,{
    fieldBytes,capBytes,bufferUsage:FILM_USAGE,
  });
  const id={
    revision,sceneId:'lab',pose:filmPose,indices:filmStorage(mock,64),
    statusIdentity:{count:3,revision,maskCount:0},
  };
  const filmStatus=filmStorage(mock,FLOOR_FILM_STATUS_BYTES);
  filmStatus.words[0]=0;filmStatus.words[1]=3;filmStatus.words[2]=revision;filmStatus.words[3]=0;
  const input={
    ...id,
    field:filmStorage(mock,fieldBytes),caps:filmStorage(mock,capBytes),
    fieldStatus:filmStorage(mock,FLOOR_FILM_STATUS_BYTES),
    capStatus:filmStorage(mock,FLOOR_FILM_STATUS_BYTES),
    filmStatus,
    publication:thicknessPub(),
  };
  if(withRenderStatus){
    input.renderStatus=seedJointRenderStatus(
      filmStorage(mock,FLOOR_FILM_RENDER_STATUS_BYTES),{revision},
    );
  }
  const tx=await owner.prepare(input);
  assert.equal(tx.ok,true,tx.reason);
  const snap=tx.commit();
  return {owner,snap};
}

test('qa floor film binds privately branded leased accepted snapshot only; default binder ABI unchanged',async()=>{
  const pub=filmMockGpu();
  const {owner,snap}=await issueBrandedFilmSnapshot(pub,{revision:3,withRenderStatus:true});
  const m=mockDevice();
  const view=await createGlassLiquidView(m.device,snap.field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status:snap.renderStatus,components:snap.caps,analyticCaps:true,
    qaFloorFilmSnapshot:snap,
  });
  assert.equal(m.layouts[0].entries.length,5);
  assert.equal(m.layouts[0].entries[4].binding,4);
  assert.equal(m.layouts[0].entries[4].buffer.minBindingSize,64);
  assert.equal(m.groups[0].entries[4].resource.buffer,snap.film);
  assert.equal(m.groups[0].entries[2].resource.buffer,snap.renderStatus);
  assert.equal(m.buffers[0].size,80);
  assert.ok(snap.film.size>=FLOOR_FILM_PACKET_BYTES||snap.film.size>=64);
  await view.dispose();

  const field={size:1024,usage:128},status={size:32,usage:128},components={size:8194*16,usage:128};
  const base=mockDevice();
  const plain=await createGlassLiquidView(base.device,field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status,components,analyticCaps:true,
  });
  assert.equal(base.layouts[0].entries.length,4);
  await plain.dispose();

  const fabricated={field:snap.field,caps:snap.caps,film:snap.film,revision:3,renderStatus:snap.renderStatus};
  await assert.rejects(createGlassLiquidView(mockDevice().device,snap.field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status:snap.renderStatus,components:snap.caps,analyticCaps:true,
    qaFloorFilmSnapshot:fabricated,
  }),/foreign, copied, stale, or revoked|privately branded/);
  assert.throws(()=>assertFloorFilmOpticSnapshot({...snap},{
    field:snap.field,components:snap.caps,status:snap.renderStatus,
  }),/foreign, copied, stale, or revoked/);

  const foreignPub=filmMockGpu();
  const foreign=await issueBrandedFilmSnapshot(foreignPub,{revision:3,withRenderStatus:true});
  await assert.rejects(createGlassLiquidView(mockDevice().device,snap.field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status:snap.renderStatus,components:snap.caps,analyticCaps:true,
    qaFloorFilmSnapshot:foreign.snap,
  }),/field must be the bound field|render status must be the bound/);
  await foreign.owner.dispose();

  const mismatched={size:FLOOR_FILM_RENDER_STATUS_BYTES,usage:128};
  await assert.rejects(createGlassLiquidView(mockDevice().device,snap.field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status:mismatched,components:snap.caps,analyticCaps:true,
    qaFloorFilmSnapshot:snap,
  }),/render status must be the bound/);

  const noStatusPub=filmMockGpu();
  const bare=await issueBrandedFilmSnapshot(noStatusPub,{revision:4,withRenderStatus:false});
  assert.equal(bare.snap.renderStatus,null);
  await assert.rejects(createGlassLiquidView(mockDevice().device,bare.snap.field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status:{size:32,usage:128},components:bare.snap.caps,analyticCaps:true,
    qaFloorFilmSnapshot:bare.snap,
  }),/joint render status|optics disabled/);
  await bare.owner.dispose();

  await owner.dispose();
  await assert.rejects(createGlassLiquidView(mockDevice().device,snap.field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status:snap.renderStatus,components:snap.caps,analyticCaps:true,
    qaFloorFilmSnapshot:snap,
  }),/stale, or revoked|disposed/);

  await assert.rejects(createGlassLiquidView(mockDevice().device,field,'','rgba8unorm',{
    surfaceModel:'sparse-geometric',status,film:{size:64,usage:128},analyticCaps:false,
    qaFloorFilmSnapshot:fabricated,
  }),/analytic caps/);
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

const validator = process.env.AIR_WGSL_VALIDATOR
  || (existsSync(fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url)))
    ? fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url))
    : null);

test('optional existing D/Naga validator for floor-film glass embed; not GPU/visual', {
  skip: validator ? false : 'existing AIR_WGSL_VALIDATOR / D validator absent',
}, () => {
  const ray = loadChunks();
  const source = ray.createGlassLiquidViewWGSL({
    surfaceModel: 'sparse-geometric',
    analyticCaps: true,
    capReaderSource: capReaderSource(),
    floorFilmOptics: true,
    floorFilmReaderSource: floorFilmReaderSource(),
  });
  const result = spawnSync(validator, [], {
    input: source,
    encoding: 'utf8',
    timeout: 120000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
