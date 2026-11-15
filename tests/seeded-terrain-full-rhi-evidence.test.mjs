import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
const zip=readFileSync(new URL('../docs/evidence/seeded-terrain-full-rhi-20261115.zip',import.meta.url));
const hash=b=>createHash('sha256').update(b).digest('hex');
assert.equal(hash(zip),'d84c6d9f1c47c5ffbb332b4c18ae2dfa403c0ea9c7dd4389c7ef79ccf6b7f921');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n)),report=json('probe/report.json');
test('actual full-RHI seeded owner completes ABBAAB with real inputs and no GPU errors',()=>{
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
  assert.deepEqual(report.sequence,[false,true,true,false,false,true]);assert.equal(report.cohorts.length,6);
  assert.equal(read('seeded-primary-rhi-capture.mjs').toString(),readFileSync(new URL('../tools/helpers/seeded-primary-rhi-capture.mjs',import.meta.url),'utf8'));
  assert.equal(read('probe/seeded-view-uniforms.bin').length,496);assert.equal(read('probe/seeded-raster-frame.bin').length,416);
  assert.equal(json('probe/seed-terrain-preparation.json').totalSampleCalls,99605);
  for(const c of report.cohorts){
    assert.equal(c.enabled,report.sequence[c.index]);assert.equal(c.gpu.length,16);assert.equal(c.cpu.length,16);assert.equal(c.counters.length,16);
    assert.ok(c.gpu.every(s=>Number.isFinite(s.gpuFrameMs)&&s.gpuFrameMs>0&&!s.gpuPassTruncated));
    assert.ok(c.counters.every(s=>s.buffers===0&&s.textures===0&&s.writeTextureCalls===0));
    assert.ok(c.counters.every(s=>s.writeBufferCalls===(c.enabled?9:7)&&s.writeBufferBytes===(c.enabled?7296:6656)));
  }
});
test('all six final images replay exactly within variant, with retained nonzero candidate differences',()=>{
  const hashes=new Map();
  for(const c of report.cohorts){
    const raw=read('probe/'+c.image.name+'.rgba'),png=PNG.sync.read(read('probe/'+c.image.name+'.png'));
    assert.equal(png.width,1024);assert.equal(png.height,640);assert.ok(png.data.equals(raw));assert.equal(hash(raw),c.image.sha256);
    if(hashes.has(c.enabled))assert.equal(c.image.sha256,hashes.get(c.enabled));else hashes.set(c.enabled,c.image.sha256);
  }
  const a=read('probe/seeded-cohort-0.rgba'),b=read('probe/seeded-cohort-1.rgba');let changed=0,total=0,max=0;
  for(let i=0;i<a.length;i+=4){let any=false;for(let k=0;k<3;k++){const d=Math.abs(a[i+k]-b[i+k]);total+=d;max=Math.max(max,d);any ||= d>0;}if(any)changed++;}
  assert.equal(changed,1309);assert.equal(max,37);assert.equal(total/(655360*3),.00522003173828125);
});
test('timing cohorts retain drift and do not claim a reliable performance win',()=>{
  const med=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const medians=report.cohorts.map(c=>med(c.gpu.map(s=>s.gpuFrameMs)));
  assert.deepEqual(medians,[10.027008,9.50272,9.50272,8.912896,8.912896,8.454144]);
  assert.equal(med(report.cohorts.filter(c=>!c.enabled).flatMap(c=>c.gpu.map(s=>s.gpuFrameMs))),8.912896);
  assert.equal(med(report.cohorts.filter(c=>c.enabled).flatMap(c=>c.gpu.map(s=>s.gpuFrameMs))),9.50272);
});
