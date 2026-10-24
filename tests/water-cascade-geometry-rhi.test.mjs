import {test as nodeTest} from 'node:test';
import assert from 'node:assert/strict';
import {createWaterCascadeGeometry} from '../rhi/water-cascade-geometry.mjs';
import {rebaseSpectralSurfaceSeed} from '../engine/water/spectral-surface.mjs';
import {createSpectralCascadeChart,spectralCascadeCapHeight} from '../engine/water/spectral-cascade-chart.mjs';

const test=(name,run)=>nodeTest(name,{timeout:5000},run);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
// Minimal valid zero-spectrum fixtures, not a spectral or GPU correctness oracle.
const seedsFor=()=>[512,128,16].map(patchLength=>({size:256,patchLength,epoch:0,
  data:new Float32Array(4*256**2)}));
const events=(g,name)=>g.log.filter(e=>e[0]===name);
const alive=g=>assert.ok(g.buffers.every(b=>b.destroyCount===0));
const destroyed=g=>assert.ok(g.buffers.length>0&&g.buffers.every(b=>b.destroyCount===1));

// Records host calls only. Status words are injected; no compute shader executes.
function gpu(){
  const log=[],buffers=[],pipelines=[],groups=[],writes=[];
  const control={fence:()=>Promise.resolve(),validation:()=>Promise.resolve(null),
    pipeline:()=>Promise.resolve(),map:()=>Promise.resolve(),status:[0,0,0,0]};
  const device={features:new Set(),limits:{},
    createBuffer(descriptor){
      let memory;
      const buffer={descriptor,size:descriptor.size,destroyCount:0,
        getMappedRange(){return memory??=new ArrayBuffer(descriptor.size);},
        async mapAsync(mode){
          log.push(['map',buffer,mode]);await control.map(buffer);
          const words=new Uint32Array(buffer.getMappedRange(),0,8);
          words.set(control.status);
          const frame=writes.findLast(w=>w.buffer.descriptor.label==='cascade immutable frame');
          const counts=new Uint32Array(frame.bytes.buffer);
          words.set(control.bounds??[0x80000000,0x80000000],4);
          words.set(control.counts??[counts[3],counts[4]],6);
          if(control.visibilityRoot){
            new Uint32Array(buffer.getMappedRange(),32,8).set(control.visibilityRoot);
          }
          if(control.heightfieldWords){
            const offset=buffers.some(b=>b.descriptor.label==='cascade triangle visibility nodes')?64:32;
            new Uint32Array(buffer.getMappedRange(),offset,4).set(control.heightfieldWords);
          }
          if(control.timestampTicks)new BigUint64Array(buffer.getMappedRange(),control.timestampOffset??32,control.timestampTicks.length).set(control.timestampTicks);
        },
        unmap(){log.push(['unmap',buffer]);},
        destroy(){buffer.destroyCount++;log.push(['destroy',buffer]);}};
      buffers.push(buffer);return buffer;
    },
    createShaderModule:descriptor=>({descriptor}),
    createQuerySet(descriptor){return {descriptor,destroy(){log.push(['destroy-query']);}};},
    async createComputePipelineAsync(descriptor){
      pipelines.push(descriptor);await control.pipeline(descriptor);
      return {descriptor,getBindGroupLayout:index=>({index,entry:descriptor.compute.entryPoint})};
    },
    createBindGroup(descriptor){groups.push(descriptor);return {descriptor};},
    pushErrorScope(filter){log.push(['push',filter]);},
    popErrorScope(){log.push(['pop']);return control.validation();},
    queue:{
      writeBuffer(buffer,offset,data){
        const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
        writes.push({buffer,offset,bytes:bytes.slice()});log.push(['write',buffer]);
      },
      submit(commands){log.push(['submit',commands]);},
      onSubmittedWorkDone(){log.push(['fence']);return control.fence();},
    },
    createCommandEncoder(){
      log.push(['encoder']);return {
        clearBuffer(...args){log.push(['clear',...args]);},
        copyBufferToBuffer(...args){log.push(['copy',...args]);},
        resolveQuerySet(...args){log.push(['resolve',...args]);},
        beginComputePass(descriptor){
          log.push(['pass',descriptor]);let entry,group;
          return {setPipeline(p){entry=p.descriptor.compute.entryPoint;},
            setBindGroup(index,value){assert.equal(index,0);group=value.descriptor;},
            dispatchWorkgroups(...dimensions){log.push(['dispatch',entry,dimensions,group]);},
            end(){log.push(['end']);}};
        },
        finish(){return {};},
      };
    },
  };
  return {device,control,log,buffers,pipelines,groups,writes};
}
const create=g=>createWaterCascadeGeometry(g.device,{seeds:seedsFor()});

test('optional producer pass times are frozen per accepted geometry and independent of later readbacks',async()=>{
  const g=gpu();g.device.features.add('timestamp-query');
  const root=Float32Array.of(-257,-1,-257,0,257,1,257,0),words=new Uint32Array(root.buffer);
  words[3]=0x80000000;words[7]=21840;g.control.visibilityRoot=words;
  const ticks=scale=>Array.from({length:5},(_,i)=>[BigInt(i*10000000),BigInt(i*10000000+(i+1)*scale)]).flat();
  g.control.timestampOffset=64;g.control.timestampTicks=ticks(100000);
  const producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),timestamps:true,triangleVisibility:true});
  const first=await producer.produce({time:1});assert.equal(first.accepted,true);
  assert.deepEqual(first.token.gpuTiming,{scope:'producer-passes-only',spectrum:.1,inverseFFT:.2,composition:.3,admission:.4,visibilityRefit:.5});
  assert.ok(Object.isFrozen(first.token.gpuTiming));first.gpuTimes[0]=999;
  assert.equal(first.token.gpuTiming.spectrum,.1);
  g.control.timestampTicks=ticks(200000);
  const second=await producer.produce({time:2});assert.equal(second.token.gpuTiming.spectrum,.2);
  assert.equal(first.token.gpuTiming.spectrum,.1);assert.notEqual(first.token.gpuTiming,second.token.gpuTiming);
  assert.equal(first.token.serial+1,second.token.serial);
  await producer.release(first.token,Promise.resolve());await producer.release(second.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('production stop prevents new borrows/work but preserves old resources until consumer release',async()=>{
  const g=gpu(),producer=await create(g),frame=await producer.produce({time:1});
  assert.equal('gpuTiming' in frame.token,false);
  producer.stopProduction();assert.throws(()=>producer.produce({time:2}),/closed/);
  assert.throws(()=>producer.getBinding(frame.token),/closed/);
  await assert.rejects(producer.dispose(),/leases/);alive(g);
  await producer.release(frame.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('phase origin is reduced before upload and snapshotted before an epoch worker await',async()=>{
  const g=gpu(),gate=deferred();let first=true;
  const producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),rebaseSeed:async(seed,time)=>{
    if(first){first=false;await gate.promise;}return rebaseSpectralSurfaceSeed(seed,time);
  }});
  const origin=[1e9+.125,-1e9-.0625],pending=producer.produce({time:12,phaseOrigin:origin});origin[0]=0;
  gate.resolve();const frame=await pending;
  assert.deepEqual(frame.token.phaseOrigin,[1e9+.125,-1e9-.0625]);assert.deepEqual(frame.token.phaseOffset,[.125,511.9375]);
  const packed=g.writes.find(w=>w.buffer.descriptor.label==='cascade immutable frame');
  assert.equal(packed.bytes.byteLength,48);assert.deepEqual(Array.from(new Float32Array(packed.bytes.buffer).slice(6,8)),[.125,511.9375]);
  assert.deepEqual(Array.from(new Float32Array(packed.bytes.buffer).slice(8)),[0,0,1,0]);
  await producer.release(frame.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('curved geometry origin snapshots before workers and uses explicit 48-byte frame/readback',async()=>{
  const g=gpu(),gate=deferred(),radius=6371000;let first=true;
  const origin=[1e6,spectralCascadeCapHeight(1e6,2e5,radius)+.25,2e5],expected=origin.slice();
  const producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),radius,diagnostics:true,rebaseSeed:async(seed,time)=>{
    if(first){first=false;await gate.promise;}return rebaseSpectralSurfaceSeed(seed,time);
  }});
  const pending=producer.produce({time:12,geometryOrigin:origin});origin[0]=0;gate.resolve();
  const frame=await pending;assert.deepEqual(frame.token.geometryOrigin,expected);
  assert.deepEqual(frame.token.phaseOrigin,[expected[0],expected[2]]);
  assert.deepEqual(frame.token.capOrigin,createSpectralCascadeChart({origin:expected,radius}).cap);
  const packed=g.writes.find(w=>w.buffer.descriptor.label==='cascade immutable frame');
  assert.deepEqual(Array.from(new Float32Array(packed.bytes.buffer,32,4)),frame.token.capOrigin);
  const copy=events(g,'copy').find(e=>e[1].descriptor.label==='cascade immutable frame');
  assert.equal(copy[4],32+104);assert.equal(copy[5],48);assert.equal(copy[3].size,32+152);
  assert.equal(frame.debug.frameWords.length,12);
  await producer.release(frame.token,Promise.resolve());await producer.dispose();destroyed(g);
});

function travelingSeeds(){
  return seedsFor().map((seed,band)=>{
    seed.data.set([2+band,-.5,.75,0],4);
    seed.data[255*4+2]=.75;
    return seed;
  });
}

test('temporal rebase replaces seeds atomically while older geometry stays leased',async()=>{
  const g=gpu(),roots=travelingSeeds(),original=roots.map(s=>s.data.slice()),requests=[];
  const producer=await createWaterCascadeGeometry(g.device,{seeds:roots,rebaseSeed:async(seed,time)=>{
    requests.push({epoch:seed.epoch,data:seed.data.slice(),time});
    return rebaseSpectralSurfaceSeed(seed,time);
  }});
  const old=await producer.produce({time:1}),binding=producer.getBinding(old.token);
  const firstSeeds=g.buffers.find(b=>b.descriptor.label==='cascade immutable seeds');
  const center=[1,2],pending=producer.produce({time:1e9,meshCenter:center});center[0]=99;
  assert.throws(()=>producer.produce({time:1}),/busy/);
  const next=await pending;
  assert.equal(next.token.epoch,1e9);assert.equal(next.token.sampleTime,1e9);
  assert.deepEqual(next.token.meshCenter,[1,2]);assert.equal(requests.length,3);
  assert.equal(firstSeeds.destroyCount,1);
  assert.equal(producer.getBinding(old.token).vertices,binding.vertices);
  assert.equal(binding.vertices.destroyCount,0);assert.equal(binding.fields.destroyCount,0);
  await producer.release(next.token,Promise.resolve());
  const later=await producer.produce({time:1e9+9});
  assert.equal(later.token.epoch,1e9+9);assert.equal(requests.length,6);
  for(let i=0;i<requests.length;i++){
    assert.equal(requests[i].epoch,0);assert.deepEqual(requests[i].data,original[i%3]);
  }
  roots.forEach((s,i)=>assert.deepEqual(s.data,original[i]));
  await producer.release(old.token,Promise.resolve());await producer.release(later.token,Promise.resolve());
  await producer.dispose();destroyed(g);
});

test('same-amplitude wrong traveling phase rejects without changing accepted seeds or fields',async()=>{
  const g=gpu();let corrupt=true;
  const producer=await createWaterCascadeGeometry(g.device,{seeds:travelingSeeds(),rebaseSeed:async(seed,time)=>{
    const next=rebaseSpectralSurfaceSeed(seed,time);
    if(corrupt){next.data[4]*=-1;next.data[5]*=-1;}
    return next;
  }});
  const old=await producer.produce({time:1}),binding=producer.getBinding(old.token),writes=g.writes.length;
  await assert.rejects(producer.produce({time:10}),/traveling phase/);
  assert.equal(g.writes.length,writes);assert.equal(binding.vertices.destroyCount,0);
  assert.equal(g.buffers.find(b=>b.descriptor.label==='cascade immutable seeds').destroyCount,0);
  const unchanged=await producer.produce({time:2});assert.equal(unchanged.token.epoch,0);
  await producer.release(unchanged.token,Promise.resolve());corrupt=false;
  const retry=await producer.produce({time:10});assert.equal(retry.token.epoch,10);
  await producer.release(old.token,Promise.resolve());await producer.release(retry.token,Promise.resolve());
  await producer.dispose();destroyed(g);
});

test('worker rephase accepts Float32 subnormal tails without permitting new zero-mode energy',async()=>{
  const g=gpu(),seeds=travelingSeeds();let corrupt=false;
  for(const seed of seeds)seed.data.set([2**-149,0,.75,0],4);
  const producer=await createWaterCascadeGeometry(g.device,{seeds,
    rebaseSeed:async(seed,time)=>{
      const next=rebaseSpectralSurfaceSeed(seed,time);if(corrupt)next.data[8]=2**-149;return next;
    }});
  const frame=await producer.produce({time:12.5});assert.equal(frame.accepted,true);
  await producer.release(frame.token,Promise.resolve());corrupt=true;
  await assert.rejects(producer.produce({time:30}),/traveling phase/);
  await producer.dispose();destroyed(g);
});

test('rebase GPU validation failure retires only the unpublished candidate and remains retryable',async()=>{
  const g=gpu(),producer=await createWaterCascadeGeometry(g.device,{seeds:travelingSeeds(),
    rebaseSeed:async(seed,time)=>rebaseSpectralSurfaceSeed(seed,time)});
  const original=g.buffers.find(b=>b.descriptor.label==='cascade immutable seeds');
  g.control.validation=async()=>({message:'injected epoch allocation validation'});
  await assert.rejects(producer.produce({time:9}),/epoch allocation validation/);
  assert.equal(original.destroyCount,0);
  assert.equal(g.buffers.find(b=>b.descriptor.label==='cascade immutable rebased seeds').destroyCount,1);
  assert.equal(g.writes.length,0);
  g.control.validation=async()=>null;
  const frame=await producer.produce({time:1});assert.equal(frame.token.epoch,0);
  await producer.release(frame.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('dispose aborts an outstanding epoch provider and waits before destroying resources',async()=>{
  const g=gpu();let signal;
  const producer=await createWaterCascadeGeometry(g.device,{seeds:travelingSeeds(),rebaseSeed:(_seed,_time,options)=>{
    signal=options.signal;
    return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }});
  const pending=producer.produce({time:9}),rejection=assert.rejects(pending,/closed/);
  const closing=producer.dispose();assert.equal(signal.aborted,true);alive(g);
  await rejection;await closing;destroyed(g);
});

test('heightfield proof is opt-in, same-lease and cannot reject valid geometry when unsupported',async()=>{
  const g=gpu(),producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),heightfieldCertificate:true});
  assert.equal(g.pipelines.length,5);
  const unsupported=await producer.produce({time:1});assert.equal(unsupported.accepted,true);
  assert.equal(unsupported.token.heightfieldBounds,null);
  assert.equal(producer.getBinding(unsupported.token).heightfieldCertificate.size,16);
  await producer.release(unsupported.token,Promise.resolve());
  const values=Float32Array.of(.5,.75,0,0),words=new Uint32Array(values.buffer);words[3]=289024;
  g.control.heightfieldWords=words;
  const accepted=await producer.produce({time:2}),binding=producer.getBinding(accepted.token);
  assert.equal(accepted.accepted,true);assert.deepEqual(binding.heightfieldBounds,{displacement:.5,height:.75});
  assert.ok(Object.isFrozen(binding.heightfieldBounds));
  const dispatch=events(g,'dispatch').filter(e=>e[1]==='heightfieldCertificateMain').at(-1);
  assert.equal(dispatch[3].entries[0].resource.buffer,binding.vertices);
  assert.equal(dispatch[3].entries[1].resource.buffer,binding.indices);
  assert.equal(dispatch[3].entries[2].resource.buffer,binding.basePositions);
  assert.equal(dispatch[3].entries[3].resource.buffer,binding.heightfieldCertificate);
  assert.ok(events(g,'clear').some(e=>e[1]===binding.heightfieldCertificate));
  words[0]=new Uint32Array(Float32Array.of(1).buffer)[0];
  const unproven=await producer.produce({time:3});assert.equal(unproven.accepted,true);assert.equal(unproven.token.heightfieldBounds,null);
  assert.equal(producer.getBinding(accepted.token).heightfieldCertificate,binding.heightfieldCertificate);
  assert.deepEqual(binding.heightfieldBounds,{displacement:.5,height:.75});
  await producer.release(unproven.token,Promise.resolve());await producer.release(accepted.token,Promise.resolve());
  await producer.dispose();destroyed(g);
});

test('heightfield and tree readback prefixes coexist with diagnostic copies',async()=>{
  const g=gpu(),root=Float32Array.of(-257,-1,-257,0,257,1,257,0),rootWords=new Uint32Array(root.buffer);
  rootWords[3]=0x80000000;rootWords[7]=21840;g.control.visibilityRoot=rootWords;
  const certificate=Float32Array.of(.5,.75,0,0),words=new Uint32Array(certificate.buffer);words[3]=289024;
  g.control.heightfieldWords=words;
  const producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),triangleVisibility:true,heightfieldCertificate:true,diagnostics:true});
  assert.equal(g.pipelines.length,7);
  const result=await producer.produce({time:1});assert.equal(result.accepted,true);
  const binding=producer.getBinding(result.token);assert.ok(binding.visibilityNodes&&binding.heightfieldCertificate);
  assert.deepEqual(binding.heightfieldBounds,{displacement:.5,height:.75});
  const copy=events(g,'copy').find(e=>e[1]===binding.heightfieldCertificate);
  assert.equal(copy[4],64);assert.equal(copy[5],16);assert.equal(copy[3].size,80+152);
  await producer.release(result.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('opt-in triangle hierarchy shares geometry leases and rejects invalid root admission',async()=>{
  const g=gpu(),producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),triangleVisibility:true});
  assert.equal(g.pipelines.length,6);
  const rejected=await producer.produce({time:1});
  assert.equal(rejected.accepted,false);assert.equal(rejected.reason,'invalid-visibility');
  g.control.status=[39,0,110728,0];
  const folded=await producer.produce({time:1.5});
  assert.equal(folded.reason,'invalid-geometry');assert.deepEqual(folded.visibilityFailure.rootWords,Array(8).fill(0));
  g.control.status=[0,0,0,0];
  const root=Float32Array.of(-257,-1,-257,0,257,1,257,0);
  const words=new Uint32Array(root.buffer);words[3]=0x80000000;words[7]=21840;
  g.control.visibilityRoot=words;
  const accepted=await producer.produce({time:2});assert.equal(accepted.accepted,true);
  const binding=producer.getBinding(accepted.token);
  assert.equal(binding.visibilityNodes.size,699040);assert.equal(binding.visibilityPlan.root,21844);
  assert.equal(binding.visibilityInfo.size,16);
  const leaves=events(g,'dispatch').filter(e=>e[1]==='triangleVisibilityLeaves').at(-1);
  assert.equal(leaves[3].entries[1].resource.buffer,binding.vertices);
  assert.equal(leaves[3].entries[2].resource.buffer,binding.indices);
  assert.deepEqual(leaves[2],[256]);
  assert.deepEqual(events(g,'dispatch').filter(e=>e[1]==='triangleVisibilityParents').slice(-7).map(e=>e[2][0]),
    [64,16,4,1,1,1,1]);
  for(const mutate of [w=>{w[7]=123;},w=>{w[3]=0x40000000;},w=>{w[1]=0x7f800000;},
    w=>{new Float32Array(w.buffer)[1]=.25;}]){
    const bad=words.slice();mutate(bad);g.control.visibilityRoot=bad;
    assert.equal((await producer.produce({time:3})).reason,'invalid-visibility');
  }
  g.control.visibilityRoot=new Uint32Array(8);
  assert.equal((await producer.produce({time:3})).accepted,false);
  assert.equal(producer.getBinding(accepted.token).visibilityNodes,binding.visibilityNodes);
  await producer.release(accepted.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('folded admission tags its held geometry and diagnostic index copies are opt-in',async()=>{
  const g=gpu();
  const root=Float32Array.of(-257,-1,-257,0,257,1,257,0),words=new Uint32Array(root.buffer);
  words[3]=0x80000000;words[7]=21840;g.control.visibilityRoot=words;
  const producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),triangleVisibility:true,foldedSurface:true,diagnostics:true});
  const result=await producer.produce({time:1});assert.equal(result.accepted,true);assert.equal(result.token.foldedSurface,true);
  const binding=producer.getBinding(result.token);assert.equal(binding.foldedSurface,true);assert.ok(binding.indices.descriptor.usage&4);
  const source=g.pipelines.find(p=>p.compute.entryPoint==='cascadeValidateMain').compute.module.descriptor.code;
  assert.match(source,/cross\(b-a,c-a\)/);assert.doesNotMatch(source,/area>0\.0/);
  await producer.release(result.token,Promise.resolve());await producer.dispose();destroyed(g);
  await assert.rejects(createWaterCascadeGeometry(g.device,{seeds:seedsFor(),foldedSurface:true,heightfieldCertificate:true}),/configuration/);
});

test('height envelope comes from complete GPU visits, not zero status or a mean plane',async()=>{
  const g=gpu(),producer=await create(g),ordered=value=>{
    const bits=new Uint32Array(Float32Array.of(value).buffer)[0];
    return bits&0x80000000?(~bits)>>>0:(bits^0x80000000)>>>0;
  };
  g.control.bounds=[ordered(5.5),ordered(3.25)];
  const first=await producer.produce({time:1});assert.equal(first.accepted,true);
  assert.deepEqual(first.token.bounds,{minY:-3.25,maxY:5.5});
  assert.deepEqual(producer.getBinding(first.token).bounds,first.token.bounds);
  g.control.counts=[0,289024];
  const incomplete=await producer.produce({time:2});assert.equal(incomplete.accepted,false);
  assert.equal(incomplete.reason,'incomplete-admission');assert.deepEqual(incomplete.status,[0,0,0,0]);
  g.control.counts=undefined;g.control.bounds=[ordered(-5),ordered(0)];
  const reversed=await producer.produce({time:2});assert.equal(reversed.accepted,false);assert.equal(reversed.reason,'invalid-envelope');
  assert.ok(producer.getBinding(first.token).vertices);
  await producer.release(first.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('four pipelines compile before allocation and seeds snapshot before asynchronous readiness',async()=>{
  const g=gpu(),gate=deferred(),seeds=seedsFor();
  seeds[0].data[4]=7;g.control.pipeline=()=>gate.promise;
  const pending=createWaterCascadeGeometry(g.device,{seeds});
  assert.equal(g.pipelines.length,4);assert.equal(g.buffers.length,0);
  assert.deepEqual(g.pipelines.map(p=>p.compute.entryPoint),
    ['spectralSurfaceMain','inverseFFTMain','cascadeGeometryMain','cascadeValidateMain']);
  assert.equal(events(g,'push').length,events(g,'pop').length);
  seeds[0].data[4]=99;seeds[1].patchLength=999;seeds[2].epoch=99;
  gate.resolve();const producer=await pending;
  const buffer=g.buffers.find(b=>b.descriptor.label==='cascade immutable seeds');
  assert.equal(new Float32Array(buffer.getMappedRange())[4],7);
  seeds[0].data[4]=101;
  assert.equal(new Float32Array(buffer.getMappedRange())[4],7);
  const result=await producer.produce({time:1});assert.equal(result.accepted,true);
  await producer.release(result.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('Frame48B, vertex stride, two slots and 3+48+1+1 dispatch schedule use exact bindings',async()=>{
  const g=gpu(),producer=await createWaterCascadeGeometry(g.device,{seeds:seedsFor(),radius:6371000});
  const center=[12,-9],first=await producer.produce({time:2,meshCenter:center,choppiness:.5});
  center[0]=999;assert.deepEqual(first.token.meshCenter,[12,-9]);
  const a=producer.getBinding(first.token),dispatch=events(g,'dispatch');
  assert.equal(dispatch.length,53);
  const counts=Object.fromEntries(['spectralSurfaceMain','inverseFFTMain','cascadeGeometryMain','cascadeValidateMain']
    .map(name=>[name,dispatch.filter(d=>d[1]===name).length]));
  assert.deepEqual(Object.values(counts),[3,48,1,1]);
  assert.ok(dispatch.slice(0,3).every(d=>d[1]==='spectralSurfaceMain'));
  assert.ok(dispatch.slice(3,51).every(d=>d[1]==='inverseFFTMain'&&d[2][1]===3));
  assert.deepEqual(dispatch[51][2],[Math.ceil(a.vertexCount/64)]);
  assert.deepEqual(dispatch[52][2],[Math.ceil(a.indexCount/3/64)]);
  const geometry=dispatch[51][3].entries,validation=dispatch[52][3].entries;
  assert.deepEqual(geometry.map(e=>e.binding),[0,1,2,3,4]);
  assert.deepEqual(validation.map(e=>e.binding),[0,1,2,3]);
  assert.equal(geometry[0].resource.buffer,a.fields);assert.equal(geometry[2].resource.buffer,a.vertices);
  assert.equal(validation[0].resource.buffer,a.vertices);assert.equal(validation[1].resource.buffer,a.indices);
  assert.equal(validation[2].resource.buffer,geometry[4].resource.buffer);
  assert.equal(validation[3].resource.buffer,geometry[3].resource.buffer);
  assert.equal(a.vertices.size,a.vertexCount*32);assert.equal(a.fields.size,3*3*256**2*8);
  assert.equal(a.indices.size,a.indexCount*4);assert.ok(a.indices.descriptor.usage&16);
  const frame=g.writes.find(w=>w.buffer===geometry[3].resource.buffer).bytes;
  assert.equal(frame.byteLength,48);
  assert.deepEqual([...new Float32Array(frame.buffer,32,4)],[0,0,1,0]);
  assert.deepEqual([...new Float32Array(frame.buffer,0,3)],[12,-9,6371000]);
  assert.deepEqual([...new Uint32Array(frame.buffer,12,5)],[a.vertexCount,a.indexCount/3,0,0,0]);
  const clear=events(g,'clear')[0];assert.equal(clear[1],geometry[4].resource.buffer);assert.equal(clear[1].size,32);
  assert.ok(g.log.indexOf(clear)<g.log.indexOf(dispatch[0]));
  assert.equal(events(g,'copy')[0][5],32);
  const second=await producer.produce({time:3}),b=producer.getBinding(second.token);
  assert.notEqual(a.vertices,b.vertices);assert.notEqual(a.fields,b.fields);assert.equal(a.indices,b.indices);
  assert.equal(g.buffers.filter(v=>v.descriptor.label==='cascade immutable frame').length,2);
  const writes=g.writes.length;assert.throws(()=>producer.produce({time:4}),/leased/);assert.equal(g.writes.length,writes);
  await producer.release(first.token,Promise.resolve());await producer.release(second.token,Promise.resolve());
  await producer.dispose();destroyed(g);
});

for(const first of ['fence','validation'])test(`no publication until ${first}, other retirement gate and map complete`,async()=>{
  const g=gpu(),producer=await create(g),fence=deferred(),validation=deferred(),map=deferred();
  g.control.fence=()=>fence.promise;g.control.validation=()=>validation.promise;g.control.map=()=>map.promise;
  let settled=false;const pending=producer.produce({time:0}).then(r=>{settled=true;return r;});
  assert.throws(()=>producer.produce({time:1}),/busy/);assert.throws(()=>producer.getBinding({serial:1}),/foreign/);
  (first==='fence'?fence:validation).resolve(null);await tick();
  assert.equal(settled,false);assert.equal(events(g,'map').length,0);
  (first==='fence'?validation:fence).resolve(null);await tick();
  assert.equal(settled,false);assert.equal(events(g,'map').length,1);
  map.resolve();const result=await pending;assert.equal(result.accepted,true);
  g.control.fence=()=>Promise.resolve();g.control.validation=()=>Promise.resolve(null);
  await producer.release(result.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('invalid GPU status has no token and leaves an older held lease intact',async()=>{
  const g=gpu(),producer=await create(g),first=await producer.produce({time:0});
  const old=producer.getBinding(first.token);
  for(const status of [[1,0,12,0],[0,2,0,17]]){
    g.control.status=status;const failed=await producer.produce({time:1});
    assert.equal(failed.accepted,false);assert.equal(failed.token,undefined);assert.deepEqual(failed.status,status);
    assert.equal(producer.getBinding(first.token).vertices,old.vertices);alive(g);
  }
  g.control.status=[0,0,0,0];const next=await producer.produce({time:2});
  assert.equal(next.accepted,true);assert.notEqual(producer.getBinding(next.token).vertices,old.vertices);
  await producer.release(first.token,Promise.resolve());await producer.release(next.token,Promise.resolve());
  await producer.dispose();destroyed(g);
});

test('release requires a promise, failed retirement quarantines its slot and explicit retry recovers it',async()=>{
  const g=gpu(),producer=await create(g),a=await producer.produce({time:0}),b=await producer.produce({time:1});
  const original=producer.getBinding(a.token).vertices;
  for(const bad of [undefined,{},true])await assert.rejects(producer.release(a.token,bad),/promise/);
  assert.equal(producer.getBinding(a.token).vertices,original);
  await assert.rejects(producer.release(a.token,Promise.reject(Error('consumer failed'))),/consumer failed/);
  assert.throws(()=>producer.getBinding(a.token),/not leased/);
  assert.throws(()=>producer.produce({time:2}),/leased/);alive(g);
  const gate=deferred(),release=producer.release(a.token,gate.promise);
  await assert.rejects(producer.release(a.token,Promise.resolve()),/retirement state/);
  assert.throws(()=>producer.produce({time:2}),/leased/);
  gate.resolve();await release;
  const c=await producer.produce({time:2});assert.equal(producer.getBinding(c.token).vertices,original);
  assert.throws(()=>producer.getBinding(a.token),/not leased/);
  await assert.rejects(producer.release(a.token,Promise.resolve()),/retirement state/);
  await producer.release(b.token,Promise.resolve());await producer.release(c.token,Promise.resolve());
  await producer.dispose();destroyed(g);
});

test('foreign and cloned tokens cannot borrow or retire another producer slot',async()=>{
  const g=gpu(),producer=await create(g),otherGpu=gpu(),other=await create(otherGpu);
  const a=await producer.produce({time:0}),b=await other.produce({time:0});
  for(const token of [{}, {...a.token}, b.token]){
    assert.throws(()=>producer.getBinding(token),/foreign/);
    await assert.rejects(producer.release(token,Promise.resolve()),/foreign/);
  }
  await producer.release(a.token,Promise.resolve());await other.release(b.token,Promise.resolve());
  await producer.dispose();await other.dispose();destroyed(g);destroyed(otherGpu);
});

test('dispose refuses outstanding leases, allows release then retries without early destruction',async()=>{
  const g=gpu(),producer=await create(g),result=await producer.produce({time:0});
  await assert.rejects(producer.dispose(),/release.*leases/);alive(g);
  assert.throws(()=>producer.produce({time:1}),/closed/);
  await producer.release(result.token,Promise.resolve());await producer.dispose();await producer.dispose();destroyed(g);
});

test('dispose waits for pending production and its final queue fence',async()=>{
  const g=gpu(),producer=await create(g),production=deferred(),recovery=deferred(),finalFence=deferred();
  let calls=0;g.control.fence=()=>[production.promise,recovery.promise,finalFence.promise][calls++];
  const pending=producer.produce({time:0}),rejected=assert.rejects(pending,/closed/);
  let done=false;const disposal=producer.dispose().then(()=>{done=true;});
  await tick();assert.equal(done,false);alive(g);
  production.resolve();await tick();assert.equal(calls,2);assert.equal(done,false);alive(g);
  recovery.resolve();await rejected;await tick();assert.equal(calls,3);assert.equal(done,false);alive(g);
  finalFence.resolve();await disposal;destroyed(g);
});

test('dispose waits for consumer retirement and failed consumer retirement requires explicit retry',async()=>{
  const g=gpu(),producer=await create(g),result=await producer.produce({time:0}),gate=deferred();
  const release=producer.release(result.token,gate.promise),releaseRejected=assert.rejects(release,/consumer fence/);
  const disposal=producer.dispose(),disposeRejected=assert.rejects(disposal,/consumer fence/);
  await tick();alive(g);gate.reject(Error('consumer fence'));await releaseRejected;await disposeRejected;alive(g);
  await assert.rejects(producer.dispose(),/leases/);alive(g);
  await producer.release(result.token,Promise.resolve());await producer.dispose();destroyed(g);
});

test('failed producer fence quarantines work and disposal retries a fresh fence before destroying',async()=>{
  const g=gpu(),producer=await create(g);g.control.fence=()=>Promise.reject(Error('queue fence'));
  await assert.rejects(producer.produce({time:0}),/queue fence/);alive(g);
  assert.equal(events(g,'map').length,0);
  assert.throws(()=>producer.produce({time:1}),/queue fence/);
  await assert.rejects(producer.dispose(),/queue fence/);alive(g);
  const gate=deferred();g.control.fence=()=>gate.promise;
  let done=false;const disposal=producer.dispose().then(()=>{done=true;});
  await tick();assert.equal(done,false);alive(g);gate.resolve();await disposal;destroyed(g);
});

test('validation error and map rejection never publish and retain resources until disposal',async()=>{
  for(const failure of ['validation','map']){
    const g=gpu(),producer=await create(g);
    if(failure==='validation')g.control.validation=()=>Promise.resolve({message:'GPU validation failed'});
    else g.control.map=()=>Promise.reject(Error('map failed'));
    await assert.rejects(producer.produce({time:0}),/failed/);alive(g);
    assert.throws(()=>producer.getBinding({serial:1}),/foreign/);
    await producer.dispose();destroyed(g);
  }
});

test('bad frame input rejects before writes, encoding or dispatch',async()=>{
  const g=gpu(),producer=await create(g);
  for(const input of [{},{time:NaN},{time:Infinity},{time:'0'},{time:17},
    {time:0,choppiness:-1},{time:0,choppiness:NaN},{time:0,choppiness:1.1},
    {time:0,meshCenter:[0]},{time:0,meshCenter:[NaN,0]},
    {time:0,meshCenter:new Float32Array(2)},{time:0,meshCenter:[1e6,0]},
    {time:0,phaseOrigin:[NaN,0]},{time:0,phaseOrigin:[0]},{time:0,phaseOrigin:[2**41,0]},
    {time:0,geometryOrigin:[0,0]},{time:0,geometryOrigin:[0,5000,0]},{time:0,phaseOrigin:null}]){
    const writes=g.writes.length,commands=events(g,'encoder').length;
    assert.throws(()=>producer.produce(input));assert.equal(g.writes.length,writes);
    assert.equal(events(g,'encoder').length,commands);assert.equal(events(g,'dispatch').length,0);
  }
  await producer.dispose();destroyed(g);
});

test('bad seed domains, radius, timestamps and limits reject before GPU allocation',async()=>{
  for(const change of [o=>{o.seeds.pop();},o=>{o.seeds[1].patchLength=512;},
    o=>{o.seeds[2].epoch=1;},o=>{o.seeds[0].data[4]=NaN;},
    o=>{o.radius=-1;},o=>{o.radius=1;},o=>{o.radius=Infinity;},o=>{o.timestamps=true;},o=>{o.rebaseSeed=true;}]){
    const g=gpu(),options={seeds:seedsFor()};change(options);
    await assert.rejects(createWaterCascadeGeometry(g.device,options));
    assert.equal(g.buffers.length,0);assert.equal(g.writes.length,0);assert.equal(events(g,'dispatch').length,0);
  }
  const g=gpu();g.device.limits.maxBufferSize=1024;
  await assert.rejects(create(g),/limits/);assert.equal(g.buffers.length,0);
});
