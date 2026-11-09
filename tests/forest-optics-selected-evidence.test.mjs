import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createFixture,validateCaptures} from '../tools/sun-lens-transmission-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
test('selected Sun optics and night fog GPU controls retain authenticated raw evidence',async()=>{
 const zip=readFileSync(new URL('../docs/evidence/forest-optics-selected-20261109/gpu.zip',import.meta.url));
 assert.equal(sha(zip),'5bfcf72e2ad0772a833e0c05b39c47fbd037964c8a78d9b35601995b27ef829f');
 const files=unzipSync(zip),read=(folder,name)=>{const b=files[folder+'/'+name];assert.ok(b,name);return Buffer.from(b);};
 for(const folder of ['sun-lens-selected-gpu-20261109','forest-night-selected-gpu-20261109']){
  const index=JSON.parse(read(folder,'index.json'));for(const [name,pin]of Object.entries(index.pins)){
   const b=read(folder,name);assert.equal(b.length,pin.bytes,name);assert.equal(sha(b),pin.sha256,name);
  }
  const report=JSON.parse(read(folder,'report.json'));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
  if(folder.startsWith('sun-')){
   const fixture=await createFixture();assert.equal(read(folder,'modified.wgsl').toString(),fixture.modified);
   const captures=fixture.cases.map(c=>({canonical:read(folder,c.name+'-canonical.bin'),modified:read(folder,c.name+'-modified.bin')}));
   assert.deepEqual(validateCaptures(fixture.cases,captures),report.cases);
   assert.equal(report.compiles[0].entryPoint,'outputMain');assert.equal(report.compiles[0].dispatch,false);
   assert.ok(report.cleanup.every(x=>x.ok));
  }else{
   for(const c of report.results){
    const b=read(folder,c.name+'.bin'),view=new DataView(b.buffer,b.byteOffset,b.byteLength);let maximum=0;
    assert.equal(b.length,8*8*8);
    for(let i=0;i<64;i++){for(let k=0;k<3;k++){const v=view.getFloat16(i*8+k*2,true);assert.ok(Number.isFinite(v)&&v>=0);maximum=Math.max(maximum,v);}
     assert.equal(view.getFloat16(i*8+6,true),-1);}
    assert.equal(maximum,c.maximum);
   }
   assert.ok(report.results[0].maximum>.05);assert.ok(report.results[1].maximum<1e-6);
   assert.equal(report.results[1].maximum,report.results[2].maximum);assert.equal(report.results[3].maximum,32);
  }
 }
});
