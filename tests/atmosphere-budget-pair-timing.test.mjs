import test from 'node:test';
import assert from 'node:assert/strict';
import {create} from '../tools/helpers/atmosphere-budget-pair-timing.mjs';

const constants={GPUBufferUsage:{QUERY_RESOLVE:512,COPY_SRC:4,COPY_DST:8,MAP_READ:1},GPUMapMode:{READ:1}};
function fixture(options={}) {
  const resources=[],passes=[],copies=[],listeners=new Map();
  const raw=Buffer.alloc(384);
  for(let i=0;i<48;i++)raw.writeBigUInt64LE(9007199254740993n+BigInt(i)*100n,i*8);
  const device={features:new Set(options.noFeature?[]:['timestamp-query']),
    queue:{writeBuffer(buffer,offset,data){assert.equal(offset,0);assert.equal(data.length,384);assert.ok(data.every(v=>v===255));}},
    limits:{maxTextureDimension2D:8192,maxComputeWorkgroupsPerDimension:65535},
    addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:key=>listeners.delete(key),
    createQuerySet(desc){const value={desc,destroyed:0,destroy(){this.destroyed++;}};resources.push(value);return value;},
    createBuffer(desc){
      if(options.allocationFailure&&resources.length===2)throw Error('allocation failed');
      const value={desc,mapState:'unmapped',destroyed:0,
        async mapAsync(mode){assert.equal(mode,1);this.mapState='pending';if(options.mapFailure)throw Error('mapping failed');this.mapState='mapped';},
        getMappedRange(){return raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);},
        unmap(){this.mapState='unmapped';},destroy(){this.destroyed++;}};
      resources.push(value);return value;
    },
    pushErrorScope(type){assert.equal(type,'validation');},
    async popErrorScope(){return options.validationFailure?{message:'bad bindings'}:null;},
  };
  const encoder={beginComputePass(desc){
    if(options.encodeFailure)throw Error('encode failed');
    const row={desc,groups:[],ended:0};passes.push(row);
    return {setPipeline(value){row.pipeline=value;},setBindGroup(index,value){row.groups.push([index,value]);},
      dispatchWorkgroups(...args){row.dispatch=args;row.dispatches=(row.dispatches??0)+1;},end(){row.ended++;}};
  },resolveQuerySet(...args){copies.push(['resolve',...args]);},copyBufferToBuffer(...args){copies.push(['copy',...args]);}};
  const args={encoder,canonicalPipeline:{name:'canonical'},candidatePipeline:{name:'candidate'},
    sceneBindGroup:{name:'scene'},canonicalBufferGroup:{name:'privateA'},candidateBufferGroup:{name:'privateB'},width:512,height:320};
  return {device,resources,passes,copies,listeners,args,raw,make:()=>create({device,constants})};
}

test('ABBAAB has 24 passes, 48 unique timestamp writes and 12 samples per role',async()=>{
  const f=fixture(),owner=f.make();owner.encode(f.args);
  assert.equal(f.passes.length,24);assert.equal(owner.getStatus().state,'encoded');
  assert.deepEqual(f.passes.map(p=>p.pipeline.name),['canonical','candidate','candidate','canonical','canonical','candidate'].flatMap(role=>Array(4).fill(role)));
  for(const [i,p] of f.passes.entries()){
    assert.equal(p.desc.timestampWrites.beginningOfPassWriteIndex,i*2);
    assert.equal(p.desc.timestampWrites.endOfPassWriteIndex,i*2+1);
    assert.deepEqual(p.dispatch,[64,40]);assert.equal(p.ended,1);
    assert.strictEqual(p.groups[0][1],f.args.sceneBindGroup);
    assert.strictEqual(p.groups[1][1],p.pipeline===f.args.canonicalPipeline?f.args.canonicalBufferGroup:f.args.candidateBufferGroup);
  }
  assert.equal(f.resources[0].desc.count,48);
  assert.deepEqual(f.resources.slice(1).map(r=>[r.desc.size,r.desc.usage]),[[384,516],[384,9]]);
  assert.equal(f.copies[0][3],48);assert.equal(f.copies[1].at(-1),384);
  const {report,rawTimestamps}=await owner.afterSubmit();
  assert.equal(report.passed,true);assert.equal(report.resourcesDestroyed,3);assert.equal(report.resourcesClosed,true);
  assert.equal(report.samples[0].beginNs,'9007199254740993');
  assert.deepEqual(report.canonicalNs,Array(12).fill(100));assert.deepEqual(report.candidateNs,Array(12).fill(100));
  assert.deepEqual(rawTimestamps,f.raw);
  assert.equal(f.listeners.size,0);await owner.dispose();assert.ok(f.resources.every(r=>r.destroyed===1));
  assert.throws(()=>owner.afterSubmit());assert.throws(()=>owner.encode(f.args));
});
test('timestamp feature and constants are required before allocation',()=>{
  const f=fixture({noFeature:true});assert.throws(()=>f.make(),/timestamp-query/);assert.equal(f.resources.length,0);
  const g=fixture();assert.throws(()=>create({device:g.device,constants:{}}));assert.equal(g.resources.length,0);
});
test('short sky intervals aggregate64 identical dispatches without weakening timestamp checks',async()=>{
  const f=fixture(),owner=f.make();owner.encode({...f.args,dispatchesPerPass:64});
  assert.ok(f.passes.every(p=>p.dispatches===64));
  const {report}=await owner.afterSubmit();assert.equal(report.dispatchesPerPass,64);
});
test('invalid dimensions and non-private groups reject before encoding',async()=>{
  for(const override of [{width:0},{width:1.5},{height:9000},{width:2000,height:2000},{candidatePipeline:null},{dispatchesPerPass:0},{dispatchesPerPass:65}]){
    const f=fixture(),owner=f.make();assert.throws(()=>owner.encode({...f.args,...override}));
    assert.equal(f.passes.length,0);await owner.dispose();assert.ok(f.resources.every(r=>r.destroyed===1));
  }
  const f=fixture(),owner=f.make();assert.throws(()=>owner.encode({...f.args,candidateBufferGroup:f.args.canonicalBufferGroup}),/private/);await owner.dispose();
});
test('unsubmitted references require explicit discard and forbid reuse',async()=>{
  const f=fixture(),owner=f.make();assert.throws(()=>owner.afterSubmit());owner.encode(f.args);
  await assert.rejects(owner.dispose(),/Discard/);assert.ok(f.resources.every(r=>!r.destroyed));
  await owner.dispose({discardUnsubmitted:true});assert.ok(f.resources.every(r=>r.destroyed===1));assert.throws(()=>owner.encode(f.args));
});
test('partial allocation and encode failures release only with safe ownership',async()=>{
  const allocation=fixture({allocationFailure:true});assert.throws(()=>allocation.make(),/allocation/);
  assert.ok(allocation.resources.every(r=>r.destroyed===1));assert.equal(allocation.listeners.size,0);
  const f=fixture({encodeFailure:true}),owner=f.make();assert.throws(()=>owner.encode(f.args),/encode failed/);
  await assert.rejects(owner.dispose(),/Discard/);await owner.dispose({discardUnsubmitted:true});assert.ok(f.resources.every(r=>r.destroyed===1));
});
for(const mode of ['mapFailure','validationFailure'])test(mode+' retains failed status and closes resources',async()=>{
  const f=fixture({[mode]:true}),owner=f.make();owner.encode(f.args);
  let capture;await assert.rejects(owner.afterSubmit(),error=>{capture=error.capture;return true;});assert.ok(f.resources.every(r=>r.destroyed===1));
  const {report,rawTimestamps}=capture;assert.equal(rawTimestamps,null);assert.equal(report.passed,false);assert.equal(report.resourcesClosed,true);assert.ok(report.errors.length);
  await owner.dispose();
});
test('reversed, zero, poisoned timestamps and uncaptured GPU errors are rejected',async()=>{
  for(const kind of ['reversed','zero','poison','gpu']){
    const f=fixture(),owner=f.make();owner.encode(f.args);
    if(kind==='reversed')f.raw.writeBigUInt64LE(0n,8);
    else if(kind==='zero')f.raw.fill(0);
    else if(kind==='poison')f.raw.fill(255);
    else f.listeners.get('uncapturederror')({error:{message:'GPU failure'}});
    await assert.rejects(owner.afterSubmit(),error=>{
      assert.equal(error.capture.report.passed,false);
      if(kind!=='gpu')assert.deepEqual(error.capture.rawTimestamps,f.raw);
      return true;
    });
    assert.ok(f.resources.every(r=>r.destroyed===1));
  }
});
test('concurrent dispose waits for the single submitted readback',async()=>{
  const f=fixture(),owner=f.make();owner.encode(f.args);
  const result=owner.afterSubmit();const disposed=owner.dispose();
  await Promise.all([result,disposed]);assert.ok(f.resources.every(r=>r.destroyed===1));assert.equal(f.listeners.size,0);
});
