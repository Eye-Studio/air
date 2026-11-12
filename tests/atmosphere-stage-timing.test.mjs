import test from 'node:test';
import assert from 'node:assert/strict';
import {createAtmosphereStageTiming as create} from '../tools/helpers/atmosphere-stage-timing.mjs';

function fixture(values=[100n,1100n,1200n,4200n],options={}){
  const log=[],resources=[];let resolveFence;
  const fence=options.delayed?new Promise(resolve=>{resolveFence=resolve;}):Promise.resolve();
  const constants={GPUBufferUsage:{QUERY_RESOLVE:1,COPY_SRC:2,COPY_DST:4,MAP_READ:8},GPUMapMode:{READ:1}};
  const device={features:new Set(['timestamp-query']),queue:{writeBuffer(){},onSubmittedWorkDone(){log.push('fence');return fence;}},
    pushErrorScope(){log.push('push');},popErrorScope(){log.push('pop');return Promise.resolve(options.validation??null);},
    createQuerySet(desc){const x={desc,destroy(){log.push('destroy-query');}};resources.push(x);return x;},
    createBuffer(desc){const bytes=new ArrayBuffer(32);values.forEach((x,i)=>new DataView(bytes).setBigUint64(i*8,x,true));
      const x={desc,mapState:'unmapped',async mapAsync(){if(options.mapError)throw Error('map failure');this.mapState='mapped';},
        getMappedRange(){return bytes;},unmap(){this.mapState='unmapped';log.push('unmap');},destroy(){log.push('destroy-buffer');}};
      resources.push(x);return x;}}
  const encoder={beginComputePass(desc){log.push(desc);return {end(){log.push('end');}};},
    resolveQuerySet(...args){log.push(['resolve',...args]);},copyBufferToBuffer(...args){log.push(['copy',...args]);}};
  const owner=create({device,constants});
  const encode=()=>{owner.beginValidation();const desc=owner.canonicalDescriptor({label:'actual-canonical'});encoder.beginComputePass(desc).end();
    owner.beginCandidate(encoder);log.push('candidate-work');owner.endCandidate(encoder);owner.encodeReadback(encoder);return desc;};
  return {owner,log,resources,encoder,device,encode,release:()=>resolveFence?.()};
}

test('four ordered queries preserve descriptor and convert ns to ms',async()=>{
  const f=fixture(),desc=f.encode();assert.equal(desc.label,'actual-canonical');
  assert.equal(desc.timestampWrites.beginningOfPassWriteIndex,0);assert.equal(desc.timestampWrites.endOfPassWriteIndex,1);
  const boundaries=f.log.filter(x=>x?.label?.startsWith('qa-atmosphere-stage-boundary'));
  assert.equal(boundaries[0].timestampWrites.beginningOfPassWriteIndex,2);
  assert.equal(boundaries[1].timestampWrites.endOfPassWriteIndex,3);
  const result=await f.owner.afterSubmit();assert.equal(result.report.canonicalMs,.001);assert.equal(result.report.candidateMs,.003);
  assert.equal(result.rawTimestamps.length,32);assert.ok(f.log.includes('unmap'));
  assert.ok(!f.log.includes('destroy-query'));await f.owner.dispose();assert.equal(f.owner.getStatus().state,'disposed');
  assert.equal(f.log.filter(x=>x==='destroy-buffer').length,2);
});

test('lifecycle rejects existing timestamps, wrong encoder and unsafe disposal',async()=>{
  const f=fixture();assert.throws(()=>f.owner.afterSubmit());
  f.owner.beginValidation();
  assert.throws(()=>f.owner.canonicalDescriptor({timestampWrites:{}}));
  const input={label:'canonical'};f.owner.canonicalDescriptor(input);assert.deepEqual(input,{label:'canonical'});
  f.owner.beginCandidate(f.encoder);assert.throws(()=>f.owner.endCandidate({}));
  await assert.rejects(f.owner.dispose(),/Discard/);
  await f.owner.dispose({discardUnsubmitted:true});
});

test('outer timing scope nests correctly around comparison scope and closes on discard',async()=>{
  const f=fixture();f.owner.beginValidation();f.device.pushErrorScope('validation');
  f.owner.canonicalDescriptor({label:'canonical'});f.owner.beginCandidate(f.encoder);f.owner.endCandidate(f.encoder);
  await f.device.popErrorScope();f.owner.encodeReadback(f.encoder);
  assert.deepEqual(f.log.filter(item=>item==='push'||item==='pop'),['push','push','pop','pop']);
  await f.owner.dispose({discardUnsubmitted:true});
  const aborted=fixture();aborted.owner.beginValidation();aborted.owner.discardEncoding();
  assert.deepEqual(aborted.log.filter(item=>item==='push'||item==='pop'),['push','pop']);
  await aborted.owner.dispose({discardUnsubmitted:true});
});

test('boundary failure leaves inner comparison scope to unwind before timing discard',async()=>{
  const f=fixture();f.owner.beginValidation();f.device.pushErrorScope('validation');
  f.owner.canonicalDescriptor({});f.encoder.beginComputePass=()=>{throw Error('boundary failure');};
  assert.throws(()=>f.owner.beginCandidate(f.encoder),/boundary failure/);
  assert.deepEqual(f.log.filter(item=>item==='push'||item==='pop'),['push','push']);
  await f.device.popErrorScope();f.owner.discardEncoding();
  assert.deepEqual(f.log.filter(item=>item==='push'||item==='pop'),['push','push','pop','pop']);
  await f.owner.dispose({discardUnsubmitted:true});
});

test('rejects poison, reversed, cross-boundary and quantized zero intervals; always unmaps',async()=>{
  for(const values of [[1n,1n,2n,3n],[2n,1n,3n,4n],[1n,3n,2n,4n],[1n,2n,3n,3n],
    [1n,2n,3n,0xffffffffffffffffn],[0n,9007199254740992n,9007199254740992n,9007199254740993n]]){
    const f=fixture(values);f.encode();await assert.rejects(f.owner.afterSubmit());assert.ok(f.log.includes('unmap'));
    await f.owner.dispose();
  }
});

test('dispose waits for submitted fence and mapping; validation errors retain capture',async()=>{
  const f=fixture(undefined,{delayed:true});f.encode();const pending=f.owner.afterSubmit();
  const disposing=f.owner.dispose(),disposingAgain=f.owner.dispose();await Promise.resolve();assert.ok(!f.log.includes('destroy-query'));
  f.release();await pending;await disposing;await disposingAgain;assert.equal(f.log.filter(x=>x==='destroy-query').length,1);
  const bad=fixture(undefined,{validation:{message:'invalid encoder'}});bad.encode();
  await assert.rejects(bad.owner.afterSubmit(),error=>error.capture.report.passed===false);
  assert.ok(bad.log.includes('unmap'));await bad.owner.dispose();
});

test('mapping failure rejects and cleanup remains explicit and fenced',async()=>{
  const f=fixture(undefined,{mapError:true});f.encode();await assert.rejects(f.owner.afterSubmit(),/map failure/);
  await f.owner.dispose();assert.equal(f.owner.getStatus().state,'disposed');
});
