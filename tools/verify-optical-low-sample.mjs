import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {decodeHalf} from './dof-prefilter-gpu.mjs';

// Independent batch reductions of retained physical samples. No generated
// shader expressions or reconstructed/fallback colors enter the oracle.
export async function verifyOpticalLowSample(read) {
  const report=JSON.parse(await read('report.json'));
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.records.map(x=>x.count),[4,8],'Exactly one ordered 4/8 sample cohort required');
  const {width:w,height:h}=report,n=w*h,uniform=await read('uniform.bin');
  const aperture=uniform.readFloatLE(40),focus=uniform.readFloatLE(44),fov=Math.tan(uniform.readFloatLE(28)*Math.PI/360);
  const demand=await read('demand.bin');
  const selected=p=>(demand.readUInt32LE((Math.floor(p/w/8)*Math.ceil(w/8)+Math.floor(p%w/8))*4)&1)!==0;
  const half=(b,p,c)=>decodeHalf(b.readUInt16LE(p*8+c*2));
  const result=[];
  for(const {count} of report.records){
    const samples=await Promise.all(Array.from({length:count},async(_,i)=>({
      rgb:await read(`n${count}-s${i}-rgb.bin`),hit0:await read(`n${count}-s${i}-hit0.bin`),hit2:await read(`n${count}-s${i}-hit2.bin`),
    })));
    const outputs=await Promise.all(['mean','m2','guide','coverage'].map(k=>read(`n${count}-${k}.bin`)));
    for(const b of outputs)assert.equal(b.length,n*16);
    let pixels=0,maxGuideError=0,maxCoverageError=0,maxRadiusError=0;
    for(let p=0;p<n;p++){
      if(!selected(p)){for(const b of outputs)assert.ok(b.subarray(p*16,p*16+16).every(x=>x===0));continue;}
      assert.equal(outputs[0].readFloatLE(p*16+12),count,'Physical mean count');
      pixels++;const normals=[0,0,0],coverage=[0,0,0,0];let logDepth=0,radius=0;
      const x=p%w,y=Math.floor(p/w),u=(x+.5-w*.5)/h,v=(y+.5-h*.5)/h;
      const cosine=1/Math.sqrt(1+(u*u+v*v)*fov*fov);
      for(const s of samples){
        const t=s.hit0.readFloatLE(p*16+12),hit=t>0;
        if(hit){const normal=[0,1,2].map(c=>s.hit0.readFloatLE(p*16+c*4)),length=Math.hypot(...normal);
          assert.ok(length>0);for(let c=0;c<3;c++)normals[c]+=normal[c]/length;
        }
        logDepth+=Math.log2(1+(hit?t:1e6));
        radius+=aperture>.0001?Math.min(32,.5*aperture*(h/fov)*Math.abs(1/Math.max(hit?t:1e6,.1)-1/Math.max(focus,.1))/Math.max(cosine,.001)):0;
        const flags=half(s.hit2,p,2),sphere=half(s.hit2,p,3),emission=half(s.hit2,p,1);
        coverage[0]+=Number(hit&&(flags&2)!==0);coverage[1]+=Number(hit&&sphere>=0);
        coverage[2]+=Number(hit&&emission>.001);coverage[3]+=Number(!hit);
      }
      const expectedGuide=[...normals,logDepth].map(x=>x/count);
      for(let c=0;c<4;c++){
        const ge=Math.abs(outputs[2].readFloatLE(p*16+c*4)-expectedGuide[c]);maxGuideError=Math.max(maxGuideError,ge);assert.ok(ge<.00002,`guide ${p}:${c} ${ge}`);
        const ce=Math.abs(outputs[3].readFloatLE(p*16+c*4)-coverage[c]/count);maxCoverageError=Math.max(maxCoverageError,ce);assert.ok(ce<.000001);
      }
      const re=Math.abs(outputs[1].readFloatLE(p*16+12)-radius/count);maxRadiusError=Math.max(maxRadiusError,re);assert.ok(re<.0001,`radius ${p} ${re}`);
      for(let c=0;c<3;c++){
        const values=samples.map(s=>half(s.rgb,p,c)),mean=values.reduce((s,x)=>s+x,0)/count,m2=values.reduce((s,x)=>s+(x-mean)**2,0);
        assert.ok(Math.abs(outputs[0].readFloatLE(p*16+c*4)-mean)<.0002+Math.abs(mean)*5e-6);
        assert.ok(Math.abs(outputs[1].readFloatLE(p*16+c*4)-m2)<.002+Math.abs(m2)*1e-5);
      }
    }
    result.push({count,pixels,maxGuideError,maxCoverageError,maxRadiusError});
  }
  return {cameraCase:report.cameraCase,sampling:report.sampling,uncertainty:report.uncertainty??'empirical',result};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {createOpticalEvidenceReader}=await import('./helpers/optical-evidence-reader.mjs');
  assert.ok(process.argv[2],'Evidence directory required');
  const reader=await createOpticalEvidenceReader(resolve(process.argv[2]));
  console.log(JSON.stringify(await verifyOpticalLowSample(name=>reader.readArtifact(name)),null,2));
}
