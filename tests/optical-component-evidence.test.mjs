import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpticalEvidenceReader} from '../tools/helpers/optical-evidence-reader.mjs';
import {verifyOpticalLowSample} from '../tools/verify-optical-low-sample.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
import {createOpticalLayerSumWGSL} from '../shaders/webgpu/optical-layer-sum.mjs';
import {createSpecularPlanarSources} from '../shaders/webgpu/specular-planar-sources.mjs';
import {createGlossyOpticalEligibility} from '../shaders/webgpu/glossy-optical-eligibility.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {withCharacterBvhVisibility} from '../shaders/webgpu/character-bvh-visibility.mjs';
import {withApertureLensState} from '../shaders/webgpu/aperture-lens-state.mjs';

const roots=await Promise.all(['empirical','spatial'].map(name=>createOpticalEvidenceReader(
  new URL(`../docs/evidence/optical-component-${name}-20261108/downward/`,import.meta.url))));
const reports=await Promise.all(roots.map(async r=>JSON.parse(await r.readArtifact('report.json'))));
const prior=await createOpticalEvidenceReader(new URL('../docs/evidence/optical-low-sample-rejection-20261108/empirical-down/',import.meta.url));
const half=(b,p,c)=>decodeHalf(b.readUInt16LE(p*8+c*2));

test('all retained per-lens components independently reproduce their RGB moments, optical depths, normals and classes',async()=>{
  for(const r of roots)for(const layer of ['base','reflection']){
    const read=name=>{
      const sample=/^(n\d+)-(s\d+)-(rgb|hit0|hit2)\.bin$/.exec(name);
      if(sample){const [,n,s,kind]=sample;
        if(kind==='rgb')return r.readArtifact(`${n}-${s}-layer-${layer}.bin`);
        if(layer==='reflection')return r.readArtifact(`${n}-${s}-layer-reflection${kind==='hit0'?'Hit0':'Hit2'}.bin`);
      }
      const output=/^(n\d+)-(mean|m2|guide|coverage)\.bin$/.exec(name);
      return r.readArtifact(output?`${output[1]}-${layer}-${output[2]}.bin`:name);
    };
    const result=await verifyOpticalLowSample(read);
    assert.deepEqual(result.result.map(x=>[x.count,x.pixels]),[[4,48000],[8,48000]]);
  }
});

test('per-lens source partition preserves canonical physical transport and exposes real secondary geometry',async()=>{
  const r=roots[0],report=reports[0],n=report.width*report.height;let certified=0,maxDepthGap=0,reflectedCharacters=0,reflectedSpheres=0;
  for(const count of [4,8]){
    for(const name of ['mean','m2','guide','coverage','raw-hybrid'])
      assert.deepEqual(await r.readArtifact(`n${count}-${name}.bin`),await prior.readArtifact(`n${count}-${name}.bin`));
    for(let i=0;i<count;i++){
      const [rgb,base,reflection,h0,h2,status]=await Promise.all(['rgb','layer-base','layer-reflection','layer-reflectionHit0','layer-reflectionHit2','layer-status'].map(name=>r.readArtifact(`n${count}-s${i}-${name}.bin`)));
      for(let p=0;p<n;p++){
        const s=status.readFloatLE(p*16);assert.ok([-1,0,1,2,3].includes(s),'Canonical source mismatch must not be accepted');
        if(s===1){certified++;const primary=status.readFloatLE(p*16+4),virtual=status.readFloatLE(p*16+8);
          assert.equal(h0.readFloatLE(p*16+12),virtual);maxDepthGap=Math.max(maxDepthGap,Math.abs(virtual-primary));
          const normal=[0,1,2].map(c=>h0.readFloatLE(p*16+c*4));assert.ok(Math.abs(Math.hypot(...normal)-1)<.0001);
          reflectedCharacters+=Number((half(h2,p,2)&2)!==0);reflectedSpheres+=Number(half(h2,p,3)>=0);
        }
        for(let c=0;c<3;c++){
          const b=half(base,p,c),v=half(reflection,p,c),original=half(rgb,p,c);
          if(s===-1&&h0.readFloatLE(p*16+12)===0)continue; // Absent demand, not a physical sample.
          assert.ok(b>=0&&v>=0);assert.ok(Math.abs(b+v-original)<=.003+Math.abs(original)*.002);
          if(s!==1)assert.equal(v,0,'Unsupported radiance remains composed in base');
        }
      }
    }
  }
  // This downward close-up contains only eight sphere witnesses, not a broad
  // sphere-image acceptance. Character and plane guides dominate the capture.
  assert.ok(certified>10000&&maxDepthGap>10&&reflectedCharacters>10&&reflectedSpheres>0,
    JSON.stringify({certified,maxDepthGap,reflectedCharacters,reflectedSpheres}));
});

test('empirical/spatial variants have identical physical components; actual sum is additive with count validation, not alpha blending',async()=>{
  const [a,b]=roots;
  assert.equal((await a.readArtifact('layer-sum.wgsl')).toString(),createOpticalLayerSumWGSL());
  for(const count of [4,8])for(const layer of ['base','reflection'])for(const name of ['mean','m2','guide','coverage'])
    assert.deepEqual(await a.readArtifact(`n${count}-${layer}-${name}.bin`),await b.readArtifact(`n${count}-${layer}-${name}.bin`));
  for(const report of reports){assert.equal(report.representation,'planar');assert.equal(report.qualityAccepted,false);assert.equal(report.performanceAccepted,false);assert.deepEqual(report.errors,[]);}
  assert.match(createOpticalLayerSumWGSL(),/b\.rgb\+r\.rgb,b\.w/);assert.match(createOpticalLayerSumWGSL(),/b\.w!=r\.w/);
});

test('authentic sources/outputs remain available even though these new images fail the quality and cost gates',async()=>{
  for(let i=0;i<roots.length;i++){
    for(const name of Object.keys(roots[i].index.artifacts))await roots[i].readArtifact(name);
    const report=reports[i];assert.ok(report.records[0].filtered.max>40&&report.records[1].filtered.max>20);
    assert.ok(report.records[1].traceMomentsMs>20);
  }
});

test('current opt-in compact and Glossy factories reproduce the actual executed source, not merely valid WGSL',async()=>{
  const h=withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params={maxSpheres:32,worldGeometry:false,primaryWater:false,cloudTransport:false,primarySkyDeferred:false,lineLighting:true};
  const compact=createSpecularPlanarSources({h,params,includeSecondaryGuides:true}),glossy=createGlossyOpticalEligibility({h,params});
  for(const r of roots){
    assert.equal((await r.readArtifact('layer-compact.wgsl')).toString(),compact.code);
    assert.equal((await r.readArtifact('layer-glossy.wgsl')).toString(),glossy.code);
  }
});

test('new image error, source alpha and energy measurements reproduce from retained buffers',async()=>{
  for(let i=0;i<roots.length;i++){
    const r=roots[i],report=reports[i],reference=await r.readArtifact('reference.bin'),fallback=await r.readArtifact('fallback.bin'),n=report.width*report.height;
    for(const record of report.records){
      const count=record.count,filtered=await r.readArtifact(`n${count}-filtered-mean.bin`),mean=await r.readArtifact(`n${count}-mean.bin`),energy=[0,0,0],filteredEnergy=[0,0,0];
      for(let p=0;p<n;p++)for(let c=0;c<3;c++){energy[c]+=mean.readFloatLE(p*16+c*4);filteredEnergy[c]+=filtered.readFloatLE(p*16+c*4);}
      assert.deepEqual(energy,record.energy);assert.deepEqual(filteredEnergy,record.filteredEnergy);
      for(const name of ['raw','filtered']){
        const image=await r.readArtifact(`n${count}-${name}-hybrid.bin`);let square=0,max=0;
        for(let p=0;p<n;p++){
          assert.equal(image.readUInt16LE(p*8+6),fallback.readUInt16LE(p*8+6));
          for(let c=0;c<3;c++){const e=Math.abs(half(image,p,c)-reference.readFloatLE(p*16+c*4));square+=e*e;max=Math.max(max,e);}
        }
        assert.deepEqual({rmse:Math.sqrt(square/(n*3)),max},record[name]);
      }
    }
  }
});
