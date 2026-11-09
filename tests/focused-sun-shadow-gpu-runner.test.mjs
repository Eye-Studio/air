import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { packRigidVertices } from '../rhi/rigid-surface-pass.mjs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { createCascadedSunShadowLookupWGSL } from '../shaders/webgpu/cascaded-sun-shadow.mjs';
import { createFixture, createOracles, triangleRay, boxRay, footprintOracle, project,
  groundAtClip, validateSamples, createDepthReadbackDevice, RECEIVER_WGSL,
  WATCHDOG_MS, runWithWatchdog, createRepeatedPassEncoder, aggregateTimestamps,
  MEASUREMENT_REPETITIONS } from '../tools/focused-sun-shadow-gpu.mjs';

const fixture=createFixture();
let oracle;
const getOracle=()=>oracle??=createOracles(fixture);

function referenceCaptures() {
  const o=getOracle(),captures={};
  for(const name of ['faronly','near+far','near-disabled','Sun-off','occluder-omission','subtexel','warm-0']){
    const samples=new Float32Array(fixture.tags.length*8);
    for(let i=0;i<fixture.tags.length;i++){
      const at=i*8,w=o[at+7],omit=name==='occluder-omission',sun=name!=='Sun-off';
      const far=omit?1:o[at+1],near=omit?1:o[at+2];
      const visibility=!sun?1:['faronly','near-disabled'].includes(name)?far:far*(1-w)+near*w;
      const direct=sun?2*visibility:0;
      samples.set([visibility,far,near,w,.23,.4,direct,.63+direct],at);
    }
    captures[name]=samples;
  }
  return captures;
}

test('runner imports without Dawn, GPU globals, process spawn or output side effects',()=>{
  assert.equal(globalThis.GPUDevice,undefined);
  assert.equal(globalThis.GPUTextureUsage,undefined);
  assert.ok(WATCHDOG_MS<=165000);
});

test('actual indexed fixture is full-bounds 32B ground and diagonal 4cm blocker at 8m',()=>{
  assert.deepEqual(fixture.bounds,{min:[-160,-1,-160],max:[160,30,160]});
  assert.equal(fixture.box.center[1],8);assert.equal(fixture.box.half[2]*2,.04);
  assert.equal(fixture.interest.max[0]-fixture.interest.min[0],16);
  assert.equal(fixture.interest.max[2]-fixture.interest.min[2],16);
  for(const mesh of [fixture.ground,fixture.blocker]){
    const packed=packRigidVertices(mesh);
    assert.equal(packed.vertices.byteLength,mesh.positions.length/3*32);
    assert.equal(packed.indices.byteLength,mesh.indices.length*4);
    for(let i=0;i<mesh.positions.length/3;i++)
      assert.deepEqual(packed.vertices.slice(i*8,i*8+3),mesh.positions.slice(i*3,i*3+3));
    for(let i=0;i<mesh.positions.length;i++){
      assert.ok(mesh.positions[i]>=fixture.bounds.min[i%3]&&mesh.positions[i]<=fixture.bounds.max[i%3]);
    }
  }
  assert.equal(fixture.blocker.indices.length/3,12);assert.equal(fixture.ground.indices.length/3,2);
});

test('reuses full depth Z, exact subtexel snapping and invertible ground-grid projection',()=>{
  const full=createStaticSunShadowFrame({bounds:fixture.bounds,axes:[[1,0,0],[0,1,0],[0,0,1]],worldSun:fixture.sun});
  for(const i of [2,6,10,14])assert.equal(fixture.near.matrix[i],full.matrix[i]);
  assert.deepEqual(fixture.shifted.matrix,fixture.near.matrix);
  assert.ok(Math.hypot(...fixture.delta)>0);
  for(const m of [fixture.far.matrix,fixture.near.matrix])for(const p of [[0,0,0],[3,0,-4],[-120,0,150]]){
    const xy=project(m,p),inverse=groundAtClip(m,xy);
    for(let i=0;i<3;i++)assert.ok(Math.abs(inverse[i]-p[i])<1e-9);
  }
});

test('independent triangle and oriented-box slab rays agree on all receiver samples',()=>{
  const o=getOracle();let blocked=0;
  for(let i=0;i<fixture.tags.length;i++){
    const p=Array.from(fixture.positions.subarray(i*4,i*4+3));
    const a=triangleRay(fixture.blocker,p,fixture.sun),b=boxRay(fixture.box,p,fixture.sun);
    assert.equal(Number.isFinite(a),Number.isFinite(b));
    if(Number.isFinite(a)){assert.ok(Math.abs(a-b)<1e-4);blocked++;}
    assert.equal(o[i*8],Number(!Number.isFinite(a)));
  }
  assert.ok(blocked>200);assert.equal(fixture.gridCount,257*65);
});

test('footprint uncertainties are saved per sample, map dependent and not binary truth substitutions',()=>{
  const o=getOracle();let uncertain=0,nearBand=0,farBand=0;
  for(let i=0;i<fixture.gridCount;i++){
    const row=o.subarray(i*8,i*8+8);
    assert.ok(row[1]>=0&&row[1]<=1&&row[2]>=0&&row[2]<=1);
    assert.ok([0,1].includes(row[3])&&[0,1].includes(row[4]));
    uncertain+=row[4];nearBand+=row[6];farBand+=row[5];assert.equal(row[7],1);
  }
  assert.ok(uncertain>0&&uncertain<fixture.gridCount/4);
  assert.ok(farBand>nearBand*5);
  const outside=footprintOracle(fixture,fixture.near,1024,[159,0,159]);
  assert.deepEqual(outside,{visibility:1,uncertain:false,bandMeters:0});
});

test('fixture preflight has recoverable thin-shadow contrast and lower error, not blur-only acceptance',()=>{
  // SYNTHETIC CPU references exercise harness acceptance only, never GPU evidence.
  const stats=validateSamples(fixture,getOracle(),referenceCaptures());
  assert.ok(stats.nearCoreDarkness>stats.farCoreDarkness+.15);
  assert.ok(stats.nearBinaryL1<stats.farBinaryL1*.85);
  assert.equal(stats.nearFilteredMaxError,0);assert.equal(stats.farFilteredMaxError,0);
  assert.ok(stats.blendWitnesses>=4&&stats.outsideWitnesses>=4);
});

test('acceptance rejects poisoned outputs, removed near detail, omitted negative control and ambient modulation',()=>{
  const mutate=fn=>{const captures=referenceCaptures();fn(captures);assert.throws(()=>validateSamples(fixture,getOracle(),captures));};
  mutate(c=>{c['near+far'][0]=NaN;});
  mutate(c=>{c['near+far'][4]=0;});
  mutate(c=>{c['Sun-off'][0]=0;});
  mutate(c=>{c['occluder-omission'][0]=0;});
  mutate(c=>{c['near-disabled'][0]=.5;});
  mutate(c=>{c.subtexel[2]=.5;});
  mutate(c=>{
    // A far-only replacement cannot pass by drawing a smoother generic edge.
    for(let i=0;i<fixture.tags.length;i++){
      const at=i*8,v=c['near+far'][at+1];
      c['near+far'][at]=v;c['near+far'][at+2]=v;
      c['near+far'][at+6]=2*v;c['near+far'][at+7]=.63+2*v;
    }
  });
});

test('depth readback capability is restricted to test-wrapper owned shadow textures',()=>{
  const descriptors=[],target={marker:17,method(){return this.marker;},createTexture(d){descriptors.push(d);return {descriptor:d};}};
  const shim=createDepthReadbackDevice(target,1),descriptor={label:'static-sun-shadow-depth',format:'depth32float',usage:20};
  shim.device.createTexture(descriptor);
  assert.equal(descriptor.usage,20);assert.equal(descriptors[0].usage,21);assert.equal(shim.textures.length,1);
  const other={label:'unrelated',format:'depth32float',usage:16};shim.device.createTexture(other);
  assert.equal(descriptors[1],other);assert.equal(shim.textures.length,1);assert.equal(shim.device.method(),17);
  assert.throws(()=>createDepthReadbackDevice(target,undefined));
  const source=readFileSync(new URL('../rhi/static-sun-shadow-pass.mjs',import.meta.url),'utf8');
  assert.match(source,/GPUTextureUsage.RENDER_ATTACHMENT \| GPUTextureUsage.TEXTURE_BINDING/);
  assert.doesNotMatch(source,/GPUTextureUsage.COPY_SRC/);
});

test('executed receiver WGSL embeds original cascade helper byte-for-byte and explicit diagnostics',()=>{
  assert.ok(RECEIVER_WGSL.startsWith(createCascadedSunShadowLookupWGSL()));
  assert.match(RECEIVER_WGSL,/cascadedSunShadowVisibility\(farMap,nearMap/);
  assert.match(RECEIVER_WGSL,/samples\[id.x\].visibility=vec4f\(visibility,farValue,nearValue,weight\)/);
  assert.match(RECEIVER_WGSL,/samples\[id.x\].lighting=vec4f\(0.23,0.4,direct/);
  const source=readFileSync(new URL('../tools/focused-sun-shadow-gpu.mjs',import.meta.url),'utf8');
  for(const pattern of [/createStaticSunShadowPass\(shim.device,\{resolution\}\)/,/for\(const resolution of \[2048,1024\]\)/,
    /frame:frames\[i\]/,/aspect:'depth-only'/,/fill\(NaN\)/,/resolveQuerySet\(query,0,6/,
    /producerInclusive:Number\(t\[5\]-t\[0\]\)/,/validateSamples\(fixture,oracles,captures\)/,
    /owner.discard\(encoder\)/,/await owner.dispose\(\)/,/device.popErrorScope\(\)/,/device.destroy\(\)/,
    /sha256:sha\(b\)/,/report.json/,/index.json/,/receiver-executed.wgsl/,/depth-executed.wgsl/])assert.match(source,pattern);
  assert.doesNotMatch(source,/https?:\/\/|fetch\(/);
});

function fakeChild(){const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{};return child;}

test('timing repeats full clear/draw/receiver passes with only first/last stage query writes',()=>{
  const passes=[],querySet={};
  const raw=Object.fromEntries(['beginRenderPass','beginComputePass'].map(kind=>[kind,descriptor=>{
    const commands=[];passes.push({kind,descriptor,commands});
    return Object.fromEntries(['setPipeline','setBindGroup','setVertexBuffer','setIndexBuffer','drawIndexed','dispatchWorkgroups','end']
      .map(method=>[method,(...args)=>commands.push([method,args])]));
  }]));
  const {encoder,counts}=createRepeatedPassEncoder(raw,{querySet,repetitions:3});
  const descriptor={depthStencilAttachment:{depthLoadOp:'clear',depthClearValue:1}};
  for(let i=0;i<2;i++){
    const p=encoder.beginRenderPass(descriptor);p.setPipeline('depth');p.drawIndexed(36);p.end();
    assert.throws(()=>p.drawIndexed(36));
  }
  const p=encoder.beginComputePass();p.setPipeline('receiver');p.dispatchWorkgroups(262);p.end();
  assert.deepEqual(counts,{renderStages:2,computeStages:1,renderPasses:6,computePasses:3});
  for(let stage=0;stage<3;stage++){
    const group=passes.slice(stage*3,stage*3+3);
    assert.deepEqual(group[0].descriptor.timestampWrites,{querySet,beginningOfPassWriteIndex:stage*2});
    assert.equal(group[1].descriptor.timestampWrites,undefined);
    assert.deepEqual(group[2].descriptor.timestampWrites,{querySet,endOfPassWriteIndex:stage*2+1});
    assert.deepEqual(group[0].commands,group[2].commands);
    if(stage<2)for(const pass of group)assert.equal(pass.descriptor.depthStencilAttachment.depthLoadOp,'clear');
  }
  assert.equal(MEASUREMENT_REPETITIONS,64);
  assert.throws(()=>createRepeatedPassEncoder(raw,{repetitions:0}));
});

test('aggregate timing subtracts BigInt before conversion, normalizes and rejects quantized zero',()=>{
  const bytes=Buffer.alloc(48),base=1794247940602920960n;
  const set=values=>values.forEach((v,i)=>bytes.writeBigUInt64LE(base+BigInt(v),i*8));
  set([0,6400000,6500000,9700000,9800000,16200000]);
  const timing=aggregateTimestamps(bytes,64);
  assert.equal(timing.far,.1);assert.equal(timing.near,.05);assert.equal(timing.receiver,.1);
  assert.equal(timing.producerInclusive,16.2/64);assert.equal(timing.aggregateMs.producerInclusive,16.2);
  set([0,0,0,0,0,0]);assert.throws(()=>aggregateTimestamps(bytes,64),/below timestamp resolution/);
  set([0,0,1000000,2000000,3000000,4000000]);assert.throws(()=>aggregateTimestamps(bytes,64),/below timestamp resolution/);
  set([0,2000000,1000000,3000000,4000000,5000000]);assert.throws(()=>aggregateTimestamps(bytes,64),/Ordered/);
});

test('parent watchdog spawns one hidden shell-free child, forwards args and collects diagnostics',async()=>{
  const child=fakeChild();let starts=0;
  const r=await runWithWatchdog(['C:/dawn.node','C:/evidence','vulkan'],{spawnProcess:(exe,args,options)=>{
    starts++;assert.equal(exe,process.execPath);assert.deepEqual(args.slice(-4),['--child','C:/dawn.node','C:/evidence','vulkan']);
    assert.equal(options.windowsHide,true);assert.equal(options.shell,false);
    process.nextTick(()=>{child.stdout.emit('data','receipt');child.stderr.emit('data','warning');child.emit('close',0,null);});return child;
  }});
  assert.equal(starts,1);assert.equal(r.stdout,'receipt');assert.equal(r.stderr,'warning');
});

test('parent watchdog kills a hung child and rejects nonzero exits without retry',async()=>{
  const hung=fakeChild();let killed=false;hung.kill=signal=>{assert.equal(signal,'SIGKILL');killed=true;};
  await assert.rejects(runWithWatchdog([],{spawnProcess:()=>hung,deadlineMs:10}),/watchdog exceeded/);assert.equal(killed,true);
  const failed=fakeChild();let starts=0;
  await assert.rejects(runWithWatchdog([],{spawnProcess:()=>{
    starts++;process.nextTick(()=>{failed.stderr.emit('data','GPU validation rejected');failed.emit('close',1,null);});return failed;
  }}),/GPU validation rejected/);assert.equal(starts,1);
  assert.throws(()=>runWithWatchdog([],{deadlineMs:165001}));
});
