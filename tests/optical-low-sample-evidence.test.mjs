import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpticalEvidenceReader} from '../tools/helpers/optical-evidence-reader.mjs';
import {verifyOpticalLowSample} from '../tools/verify-optical-low-sample.mjs';
import {opticalSpatialVarianceAt} from './helpers/optical-spatial-variance-reference.mjs';
import {createOpticalSpatialVarianceWGSL} from '../shaders/webgpu/optical-spatial-variance.mjs';
import {createOpticalVarianceFilterWGSL} from '../shaders/webgpu/optical-variance-filter.mjs';
import {sampleApertureRadialStrata} from '../engine/render/aperture-radial-strata.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';

const roots=await Promise.all(['empirical-down','spatial-down'].map(name=>createOpticalEvidenceReader(
  new URL(`../docs/evidence/optical-low-sample-rejection-20261108/${name}/`,import.meta.url))));
const reports=await Promise.all(roots.map(async r=>JSON.parse(await r.readArtifact('report.json'))));
const f32=b=>new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));

test('retained actual 4/8 lens RGB and sampled geometry independently reproduce all four moment planes',async()=>{
  for(let i=0;i<roots.length;i++){
    const r=roots[i];for(const name of Object.keys(r.index.artifacts))await r.readArtifact(name);
    const result=await verifyOpticalLowSample(name=>r.readArtifact(name));
    assert.deepEqual(result.result.map(x=>[x.count,x.pixels]),[[4,48000],[8,48000]]);
    assert.deepEqual(reports[i].errors,[]);assert.equal(reports[i].qualityAccepted,false);
    assert.equal(reports[i].performanceAccepted,false);assert.equal(reports[i].ordinaryAccepted,false);
  }
});

test('bootstrap comparison uses identical physical samples, guides and raw image; actual recorded lenses match radial sampler',async()=>{
  const [a,b]=roots,w=reports[1].width,h=reports[1].height;
  for(const count of [4,8]){
    for(const name of ['mean','m2','guide','coverage','raw-hybrid'])
      assert.deepEqual(await a.readArtifact(`n${count}-${name}.bin`),await b.readArtifact(`n${count}-${name}.bin`));
    const means=f32(await b.readArtifact(`n${count}-mean.bin`));
    for(let i=0;i<count;i++){
      for(const name of ['rgb','hit0','hit2','hit3'])assert.deepEqual(await a.readArtifact(`n${count}-s${i}-${name}.bin`),await b.readArtifact(`n${count}-s${i}-${name}.bin`));
      const lens=await b.readArtifact(`n${count}-s${i}-hit3.bin`);
      for(let p=0;p<w*h;p+=257){if(means[p*4+3]!==count)continue;
        const expected=sampleApertureRadialStrata({pixel:[p%w,Math.floor(p/w)],sampleIndex:i,count,seed:0});
        for(let c=0;c<2;c++)assert.ok(Math.abs(decodeHalf(lens.readUInt16LE(p*8+4+c*2))-expected[c])<.001);
      }
    }
  }
});

test('real GPU spatial proxy matches independent F64 weighted-online variance and does not alter physical M2',async()=>{
  const r=roots[1],w=reports[1].width,h=reports[1].height,d=await r.readArtifact('demand.bin');
  const demand=new Uint32Array(d.buffer.slice(d.byteOffset,d.byteOffset+d.length));
  assert.equal((await r.readArtifact('spatial-variance.wgsl')).toString(),createOpticalSpatialVarianceWGSL());
  assert.equal((await r.readArtifact('filter.wgsl')).toString(),createOpticalVarianceFilterWGSL());
  for(const count of [4,8]){
    const [mean,m2,guide,coverage,proxy]=await Promise.all(['mean','m2','guide','coverage','uncertainty-proxy'].map(async k=>f32(await r.readArtifact(`n${count}-${k}.bin`))));
    let checked=0;
    for(let p=0;p<w*h;p+=127){
      const expected=opticalSpatialVarianceAt({size:[w,h],pixel:[p%w,Math.floor(p/w)],mean,m2,guide,coverage,demand,policy:[8,1,.02,.05]});
      for(let c=0;c<4;c++)assert.ok(Math.abs(proxy[p*4+c]-expected[c])<.0001+Math.abs(expected[c])*.0001,`${count}:${p}:${c}`);
      checked++;
    }
    assert.ok(checked>1000);
    for(let p=0;p<w*h;p++)for(let c=0;c<3;c++)assert.ok(Number.isFinite(proxy[p*4+c])&&proxy[p*4+c]>=m2[p*4+c]);
  }
});

test('execution success is explicitly not quality: reduced RMSE still loses radiance and leaves large HDR outliers',()=>{
  const [empirical,spatial]=reports;
  for(let i=0;i<2;i++){
    assert.ok(spatial.records[i].filtered.rmse<empirical.records[i].filtered.rmse);
    assert.ok(spatial.records[i].filtered.max>20);
  }
  const four=spatial.records[0];
  for(let c=0;c<3;c++)assert.ok(1-four.filteredEnergy[c]/four.energy[c]>.04);
  assert.match(spatial.scope,/not game FPS/);
});

test('moment verifier rejects empty/duplicate cohorts and forged physical count lanes',async()=>{
  const r=roots[1],report=reports[1];
  for(const records of [[],[report.records[0],report.records[0]]])
    await assert.rejects(verifyOpticalLowSample(name=>name==='report.json'?Buffer.from(JSON.stringify({...report,records})):r.readArtifact(name)));
  const mean=Buffer.from(await r.readArtifact('n4-mean.bin'));
  let offset=12;while(mean.readFloatLE(offset)!==4)offset+=16;
  for(const count of [0,NaN]){
    mean.writeFloatLE(count,offset);
    await assert.rejects(verifyOpticalLowSample(name=>name==='n4-mean.bin'?mean:r.readArtifact(name)),/Physical mean count/);
  }
});

test('reported image errors and radiance losses reproduce from retained HDR, not report flags',async()=>{
  for(let i=0;i<roots.length;i++){
    const r=roots[i],report=reports[i],reference=await r.readArtifact('reference.bin'),n=report.width*report.height;
    for(const record of report.records){
      const count=record.count,mean=f32(await r.readArtifact(`n${count}-mean.bin`)),filtered=f32(await r.readArtifact(`n${count}-filtered-mean.bin`));
      const energy=[0,0,0],filteredEnergy=[0,0,0];
      for(let p=0;p<n;p++)for(let c=0;c<3;c++){energy[c]+=mean[p*4+c];filteredEnergy[c]+=filtered[p*4+c];}
      assert.deepEqual(energy,record.energy);assert.deepEqual(filteredEnergy,record.filteredEnergy);
      for(const name of ['raw','filtered']){
        const image=await r.readArtifact(`n${count}-${name}-hybrid.bin`);let square=0,max=0;
        for(let p=0;p<n;p++)for(let c=0;c<3;c++){
          const e=Math.abs(decodeHalf(image.readUInt16LE(p*8+c*2))-reference.readFloatLE(p*16+c*4));square+=e*e;max=Math.max(max,e);
        }
        assert.deepEqual({rmse:Math.sqrt(square/(n*3)),max},record[name]);
      }
    }
  }
});
