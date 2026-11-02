import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createPlanetMeshSeedPass,packPlanetSeedFrame} from '../rhi/planet-mesh-seed-pass.mjs';
import {PLANET_MESH_SEED_WGSL,createPlanetMeshSeedWGSL} from '../shaders/webgpu/planet-mesh-seed.mjs';

const camera={position:{x:0,y:0,z:10},right:{x:1,y:0,z:0},up:{x:0,y:1,z:0},forward:{x:0,y:0,z:-1},fov:55};
const viewport={x:0,y:0,width:788,height:559};
const mesh={anchor:{x:0,y:0,z:0},generation:'test',positions:new Float32Array([-1,-1,0,1,-1,0,0,1,0]),indices:Uint32Array.of(0,1,2)};

test('body-split metric ray reconstruction subtracts the actual stereo viewport origin',()=>{
  const viewport={x:788,y:37,width:788,height:559};
  const data=packPlanetSeedFrame({anchor:mesh.anchor,camera,viewport,bodySplit:true});
  assert.equal(data[19],788);assert.equal(data[23],37);
  assert.match(createPlanetMeshSeedWGSL({bodySplit:true}),/input\.clip\.xy - viewportOrigin - frame\.projection\.xy/);
  for(const [x,y]of [[0,0],[400,200],[787,558]]) {
    const local=[x+.5,y+.5],shared=[viewport.x+x+.5,viewport.y+y+.5];
    assert.deepEqual(shared.map((n,i)=>(n-data[i===0?19:23]-data[16+i]*.5)/data[17]),
      local.map((n,i)=>(n-data[16+i]*.5)/data[17]));
  }
});
test('shared seed module validates with Naga, separately from GPU creation', {skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
  for(const input of [PLANET_MESH_SEED_WGSL,createPlanetMeshSeedWGSL({bodySplit:true})]) {
    const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
  }
});
function gpu(){
  const buffers=[],writes=[],passes=[],pipelines=[];
  const device={limits:{maxBufferSize:1e7},queue:{writeBuffer(buffer,offset,data){writes.push({buffer,offset,data:new data.constructor(data)});}},
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,
    createShaderModule:d=>({getCompilationInfo:async()=>({messages:[]}),...d}),
    createRenderPipelineAsync:async d=>{pipelines.push(d);return d;},
    createBuffer:d=>{const b={...d,destroyed:0,destroy(){this.destroyed++;}};buffers.push(b);return b;}};
  const encoder={beginRenderPass(descriptor){const calls=[];passes.push({descriptor,calls});return Object.fromEntries(
    ['setPipeline','setBindGroup','setViewport','setScissorRect','setVertexBuffer','setIndexBuffer','drawIndexed','end']
      .map(name=>[name,(...args)=>calls.push([name,...args])]))}};
  return {device,encoder,buffers,writes,passes,pipelines};
}

test('357 body-split chunks use one pass and uniform per eye without overwriting the first eye',async()=>{
  const g=gpu(),owner=await createPlanetMeshSeedPass(g.device,{bodySplit:true,maxMeshes:400,maxDraws:2,allowMirrored:true});
  const handles=Array.from({length:357},(_,i)=>owner.upload({...mesh,anchor:{x:i,y:0,z:0},
    bodyHigh:mesh.positions.slice(),bodyLow:new Float32Array(mesh.positions.length)}));
  const options={camera,viewport,hitView:{},depthView:{},timestampWrites:{querySet:{},beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}};
  owner.beginFrame();
  const before=g.writes.length;
  owner.encodeBatch(g.encoder,handles,options);
  owner.encodeBatch(g.encoder,handles,{...options,camera:{...camera,position:{x:.064,y:0,z:10}},viewport:{...viewport,x:788}});
  assert.equal(g.passes.length,2);assert.equal(g.writes.length-before,2);
  assert.notEqual(g.writes[before].buffer,g.writes[before+1].buffer);
  assert.notDeepEqual(g.writes[before].data,g.writes[before+1].data);
  for(const pass of g.passes){
    assert.equal(pass.calls.filter(c=>c[0]==='drawIndexed').length,357);
    assert.equal(pass.calls.filter(c=>c[0]==='setBindGroup').length,1);
    assert.equal(pass.calls.at(-1)[0],'end');
  }
  assert.equal(g.passes[0].descriptor.timestampWrites,options.timestampWrites);
  assert.throws(()=>owner.encodeBatch(g.encoder,handles,options),/budget/);
  owner.beginFrame();
  const writes=g.writes.length,passes=g.passes.length;
  assert.throws(()=>owner.encodeBatch(g.encoder,[handles[0],{}],options),/unknown mesh/);
  assert.throws(()=>owner.encodeBatch(g.encoder,[handles[0],,handles[1]],options),/unknown mesh/);
  assert.equal(g.writes.length,writes);assert.equal(g.passes.length,passes);
  owner.encodeBatch(g.encoder,handles,options);owner.dispose();
});

test('anchor-relative batches cannot silently share different mesh transforms',async()=>{
  const g=gpu(),owner=await createPlanetMeshSeedPass(g.device);
  const handle=owner.upload(mesh);owner.beginFrame();
  assert.throws(()=>owner.encodeBatch(g.encoder,[handle,handle],{camera,viewport,hitView:{},depthView:{}}),/body split/);
  assert.equal(g.passes.length,0);owner.dispose();
});

test('explicit mirrored cameras select the opposite winding without weakening the default basis guard',async()=>{
  const positive={...camera,forward:{x:0,y:0,z:1}};
  assert.throws(()=>packPlanetSeedFrame({anchor:mesh.anchor,camera:positive,viewport}),/handedness/);
  assert.doesNotThrow(()=>packPlanetSeedFrame({anchor:mesh.anchor,camera:positive,viewport,allowMirrored:true}));
  const g=gpu(),owner=await createPlanetMeshSeedPass(g.device,{allowMirrored:true});
  assert.deepEqual(g.pipelines.map(p=>p.primitive.frontFace),['ccw','cw']);
  const handle=owner.upload(mesh);owner.beginFrame();
  owner.encode(g.encoder,handle,{camera,viewport,hitView:{},depthView:{}});
  owner.encode(g.encoder,handle,{camera:positive,viewport,hitView:{},depthView:{}});
  assert.equal(g.passes[0].calls.find(c=>c[0]==='setPipeline')[1],g.pipelines[0]);
  assert.equal(g.passes[1].calls.find(c=>c[0]==='setPipeline')[1],g.pipelines[1]);owner.dispose();
});
test('f64 relative subtraction precedes f32 packing and matches Air pixel-center plus AA projection',()=>{
  const data=packPlanetSeedFrame({anchor:{x:1e12+.125,y:0,z:0},camera:{...camera,position:{x:1e12,y:0,z:10}},viewport});
  assert.equal(data[0],.125);assert.equal(data[2],-10);
  for(const sampleOffset of [{x:0,y:0},{x:-.25,y:-.25},{x:.25,y:.25}]) {
    const packed=packPlanetSeedFrame({anchor:mesh.anchor,camera,viewport,sampleOffset});
    const scale=Math.tan(camera.fov*Math.PI/360),w=viewport.width,h=viewport.height;
    for(const [px,py]of [[0,0],[394,279],[787,558]]) {
      const x=(px+.5-w/2+sampleOffset.x)/h*scale;
      const y=-(py+.5-h/2+sampleOffset.y)/h*scale;
      const ndcX=2*x/(packed[15]*w/h)-2*packed[7]/w;
      const ndcY=2*y/packed[15]+2*packed[11]/h;
      assert.ok(Math.abs((ndcX+1)*w/2-(px+.5))<.0001);
      assert.ok(Math.abs((1-ndcY)*h/2-(py+.5))<.0001);
    }
  }
});
test('strict camera, handedness, viewport and projection guards reject malformed packets',()=>{
  const pack=patch=>packPlanetSeedFrame({anchor:mesh.anchor,camera,viewport,...patch});
  for(const patch of [{camera:null},{anchor:{x:NaN,y:0,z:0}},{camera:{...camera,fov:0}},
    {camera:{...camera,forward:{x:0,y:0,z:1}}},{camera:{...camera,right:{x:2,y:0,z:0}}},
    {viewport:{...viewport,width:0}},{viewport:{...viewport,x:-1}},{viewport:{...viewport,width:16777217}},
    {near:0},{near:1e300},{sampleOffset:{x:.251,y:0}}])
    assert.throws(()=>pack(patch));
});
test('tiny raster seed is not a GBuffer/material owner; layout fits default attachment budget',async()=>{
  const g=gpu(),owner=await createPlanetMeshSeedPass(g.device);
  assert.equal(g.pipelines[0].fragment.targets.length,1);
  assert.equal(g.pipelines[0].fragment.targets[0].format,'rgba32float');
  assert.equal(g.pipelines[0].depthStencil.depthCompare,'greater');
  assert.equal(g.pipelines[0].primitive.frontFace,'ccw');
  assert.doesNotMatch(PLANET_MESH_SEED_WGSL,/traceScene|globalRelief|textureSample|packHitFlags/);
  assert.ok(PLANET_MESH_SEED_WGSL.length<2048);owner.dispose();
});
test('one uniform per draw, explicit unknown clears, viewport isolation, and borrowed targets survive disposal',async()=>{
  const g=gpu(),owner=await createPlanetMeshSeedPass(g.device,{maxDraws:2}),handle=owner.upload(mesh);
  const hitView={},depthView={},options={camera,viewport,hitView,depthView,clear:true};
  assert.throws(()=>owner.encode(g.encoder,handle,options),/beginFrame/);
  owner.beginFrame();owner.encode(g.encoder,handle,options);
  assert.throws(()=>owner.encode(g.encoder,handle,{...options,viewport:{...viewport,x:16384}}),/device viewport/);
  owner.encode(g.encoder,handle,{...options,clear:false,viewport:{...viewport,x:788}});
  assert.equal(g.passes[0].descriptor.colorAttachments[0].clearValue.a,-1);
  assert.equal(g.passes[1].descriptor.colorAttachments[0].loadOp,'load');
  assert.equal(g.passes[0].descriptor.depthStencilAttachment.depthClearValue,0);
  const uniforms=g.writes.filter(write=>write.data.length===20);assert.notEqual(uniforms[0].buffer,uniforms[1].buffer);
  assert.deepEqual(g.passes[1].calls.find(call=>call[0]==='setScissorRect'),['setScissorRect',788,0,788,559]);
  assert.equal(g.passes[0].calls.at(-1)[0],'end');
  assert.throws(()=>owner.encode(g.encoder,handle,options),/budget/);
  owner.dispose();owner.dispose();assert.ok(g.buffers.every(buffer=>buffer.destroyed===1));
  assert.deepEqual(hitView,{});assert.deepEqual(depthView,{});assert.throws(()=>owner.beginFrame(),/closed/);
});
test('partial upload failures retire only owned buffers; malformed meshes never allocate',async()=>{
  const g=gpu(),owner=await createPlanetMeshSeedPass(g.device);
  assert.throws(()=>owner.upload({...mesh,indices:Uint32Array.of(0,1,8)}),/payload/);
  assert.equal(g.buffers.length,0);
  assert.throws(()=>owner.upload({...mesh,indices:Uint32Array.of(0,0,1)}),/degenerate/);
  assert.throws(()=>owner.upload({...mesh,generation:undefined}),/generation/);
  assert.equal(g.buffers.length,0);
  const write=g.device.queue.writeBuffer;let calls=0;
  g.device.queue.writeBuffer=(...args)=>{if(++calls===2)throw Error('write failed');write(...args);};
  assert.throws(()=>owner.upload(mesh),/write failed/);assert.ok(g.buffers.every(buffer=>buffer.destroyed===1));
  owner.dispose();
});

test('bounded uploaded generations release explicitly and cannot encode after release',async()=>{
  const g=gpu(),owner=await createPlanetMeshSeedPass(g.device,{maxMeshes:1}),handle=owner.upload(mesh);
  const first=g.buffers.slice();
  assert.throws(()=>owner.upload(mesh),/resident mesh budget/);assert.equal(g.buffers.length,2);
  assert.equal(owner.releaseMesh({}),false);assert.equal(owner.releaseMesh(handle),true);
  assert.equal(owner.releaseMesh(handle),false);assert.ok(first.every(b=>b.destroyed===1));
  owner.beginFrame();assert.throws(()=>owner.encode(g.encoder,handle,{camera,viewport,hitView:{},depthView:{}}),/unknown mesh/);
  const next=owner.upload({...mesh,generation:'next'});assert.notEqual(next,handle);
  owner.dispose();assert.ok(g.buffers.every(b=>b.destroyed===1));
  assert.throws(()=>owner.releaseMesh(next),/closed/);
  for(const maxMeshes of [0,1.5,2049,Infinity])await assert.rejects(createPlanetMeshSeedPass(g.device,{maxMeshes}),/residency budget/);
});
