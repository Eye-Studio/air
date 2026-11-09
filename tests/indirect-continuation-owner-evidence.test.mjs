import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
const root=new URL('../docs/evidence/indirect-continuation-owner-20261109/',import.meta.url);
const json=async name=>JSON.parse(await readFile(new URL(name,root)));

test('actual tiled owner archive authenticates shaders/inputs and terminal process scope',async()=>{
  const index=await json('index.json'),report=await json('report.json');
  for(const [name,pin] of Object.entries(index.files)) {
    const bytes=await readFile(new URL(name,root));assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.compiles.length,16);
  assert.equal(report.before.busySlots,0);assert.equal(report.before.slots,2);
  assert.equal(report.after.slots,0);assert.equal(report.after.closed,true);
  const receipt=await json('process-receipt.json');assert.equal(receipt.childExitCode,0);assert.equal(receipt.gameDefaultEnabled,false);
  for(const id of ['classify','traceLane','hitGather','hitRoot','hitResolve','viewGather','volumeGather','resolve']) {
    assert.deepEqual(await readFile(new URL('baseline-'+id+'.wgsl',root)),await readFile(new URL('indirect-continuation-'+id+'.wgsl',root)));
  }
  const staticRoot=await json('baseline-hitRoot-request.json'),dynamicRoot=await json('indirect-continuation-hitRoot-request.json');
  assert.equal(staticRoot.bindGroups[3].entries.find(e=>e.binding===3).buffer.hasDynamicOffset,undefined);
  assert.equal(dynamicRoot.bindGroups[3].entries.find(e=>e.binding===3).buffer.hasDynamicOffset,true);
});

test('all used pixels are bit-exact across clipped tiles and stereo; untouched target gaps remain poisoned',async()=>{
  const report=await json('report.json');
  assert.equal(report.width,65);assert.equal(report.height,3);assert.equal(report.targetWidth,133);
  for(const record of report.cases) {
    const frames=await json(record.mode+'-frames.json'),baseline=await readFile(new URL(record.mode+'-baseline.bin',root)),
      actual=await readFile(new URL(record.mode+'-owner.bin',root));
    assert.equal(frames.length,record.frames);assert.ok(frames.every(f=>f.length===124&&f[0]===65&&f[1]===3));
    assert.equal(record.pending.busySlots,record.frames);assert.equal(record.pending.pendingEncoders,1);
    let positive=0,untouched=0;
    for(let y=0;y<report.height;y++)for(let x=0;x<report.targetWidth;x++) {
      const used=frames.some(f=>x>=f[2]&&x<f[2]+report.width);
      for(let c=0;c<4;c++) {
        const at=y*report.rowBytes+x*8+c*2,a=actual.readUInt16LE(at),b=baseline.readUInt16LE(at);
        if(used) {
          assert.equal(a,b);assert.ok(Number.isFinite(decodeHalf(a)));
          if(c===3)assert.equal(decodeHalf(a),7.25);
          else if(decodeHalf(a)>1e-5)positive++;
        }else {assert.ok(Number.isNaN(decodeHalf(a)));untouched++;}
      }
    }
    assert.equal(positive,record.positive);assert.equal(untouched,record.untouched);
    if(record.mode!=='no-gi')assert.ok(positive>0);
    if(record.mode==='stereo'){
      assert.deepEqual(frames.map(f=>f[2]),[0,68]);assert.notDeepEqual(frames[0].slice(40,43),frames[1].slice(40,43));
      assert.equal(record.pending.liveTickets,2);assert.equal(untouched,36);
    }
  }
});

test('expanded actual run verifies vertical seam and all out-of-view rows without changing shader math',async()=>{
  const base=new URL('../docs/evidence/indirect-continuation-owner-vertical-20261109/',import.meta.url);
  const load=async name=>JSON.parse(await readFile(new URL(name,base)));
  const index=await load('index.json'),report=await load('report.json');
  for(const [name,pin] of Object.entries(index.files)) {
    const bytes=await readFile(new URL(name,base));assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.targetHeight,65);
  assert.deepEqual(report.cases.map(c=>c.mode),['no-gi','active','vertical','stereo']);
  for(const record of report.cases) {
    const frames=await load(record.mode+'-frames.json'),expected=await readFile(new URL(record.mode+'-baseline.bin',base)),
      actual=await readFile(new URL(record.mode+'-owner.bin',base));
    assert.equal(frames.length,record.frames);assert.ok(frames.every(f=>f.length===124));
    if(record.mode==='vertical')assert.deepEqual(frames[0].slice(0,3),[3,65,2]);
    let positive=0,untouched=0;
    for(let y=0;y<report.targetHeight;y++)for(let x=0;x<report.targetWidth;x++) {
      const used=frames.some(f=>x>=f[2]&&x<f[2]+f[0]&&y<f[1]);
      for(let c=0;c<4;c++) {
        const at=y*report.rowBytes+x*8+c*2,a=actual.readUInt16LE(at),b=expected.readUInt16LE(at);
        if(used) {
          assert.equal(a,b);assert.ok(Number.isFinite(decodeHalf(a)));
          if(c===3)assert.equal(decodeHalf(a),7.25);
          else if(record.mode==='no-gi')assert.equal(decodeHalf(a),0);
          else if(decodeHalf(a)>1e-5)positive++;
        } else {assert.ok(Number.isNaN(decodeHalf(a)));untouched++;}
      }
    }
    assert.equal(positive,record.positive);assert.equal(untouched,record.untouched);
    if(record.mode!=='no-gi')assert.ok(positive>0);
  }
  assert.equal(report.after.slots,0);assert.equal(report.after.closed,true);
  assert.equal((await load('process-receipt.json')).gameDefaultEnabled,false);
});
