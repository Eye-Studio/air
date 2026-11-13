import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

for(const suffix of ['', '-offset', '-grazing'])test('ray-plane GPU depth and viewport guards'+suffix,()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/terrain-primary-ray-plane'+suffix+'-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.executionPassed,true);
  assert.equal(report.coverageAccepted,true);
  assert.equal(report.depthAccepted,true);
  assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.cleanupErrors,[]);
  for(const [name,pin] of Object.entries(report.pins)){
    const bytes=files[name];assert.ok(bytes,name);
    assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  for(const r of report.records){
    assert.equal(r.depthGateMeters,.002);
    const viewport=r.viewport??{x:0,y:0};
    const raw=Buffer.from(files[r.name+'-hit.bin']);
    const oracle=JSON.parse(Buffer.from(files[r.name+'-oracle.json']));
    let hits=0,max=0;
    for(let y=0;y<(r.targetHeight??r.height);y++)for(let x=0;x<(r.targetWidth??r.width);x++){
      const depth=raw.readFloatLE(y*r.bytesPerRow+x*16+12);
      const vx=x-viewport.x,vy=y-viewport.y;
      if(vx<0||vy<0||vx>=r.width||vy>=r.height){assert.equal(depth,-1);continue;}
      const expected=oracle[vy*r.width+vx];
      const hit=expected?.triangle>=0&&expected.t>0;
      assert.equal(depth>0,hit,r.name+':'+vx+','+vy);
      if(hit){hits++;max=Math.max(max,Math.abs(depth-expected.t));}
    }
    assert.equal(hits,r.expectedHits);
    if(r.name.startsWith('tilted-'))assert.ok(hits>1000,'Nonvacuous inclined terrain control');
    if(hits){assert.ok(max<=.002);assert.equal(max,r.maxDepthErrorMeters);}
  }
});

test('actual owned pipeline matches qualified proxy raw outputs in all six views',()=>{
  const load=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
  const owned=load('terrain-primary-owned-ray-plane-20261113');
  const prior=load('terrain-primary-ray-plane-grazing-20261113');
  const report=JSON.parse(Buffer.from(owned['report.json']));
  assert.equal(report.depthMode,'owned-ray-plane');
  assert.equal(report.executionPassed,true);assert.equal(report.coverageAccepted,true);assert.equal(report.depthAccepted,true);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanupErrors,[]);
  for(const r of report.records)assert.deepEqual(owned[r.name+'-hit.bin'],prior[r.name+'-hit.bin'],r.name);
});
