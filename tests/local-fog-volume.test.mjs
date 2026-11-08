import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalFogVolume,fogRayLocal,localFogDensity,localFogOpticalDepth,localFogTransmittance} from '../engine/world/local-fog-volume.mjs';
import {createLocalFogVolumeWGSL} from '../shaders/webgpu/local-fog-volume.mjs';
const near=(a,b,e=1e-10)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b}`);

test('local fog has a dense core and C1 smooth boundary, not a camera-wide opacity switch',()=>{
  near(localFogDensity(0,.7),1);near(localFogDensity(.49,.7),1);near(localFogDensity(1,.7),0);
  near(localFogDensity(2,.7),0);assert.ok(localFogDensity(.75,.7)>0&&localFogDensity(.75,.7)<1);
  const delta=1e-6;assert.ok(localFogDensity(1-delta,.7)/delta<.00002);
  const v=createLocalFogVolume({radii:[250,250,250]});near(localFogTransmittance(v,[0,0,0],[1,0,0],100),.01);
  near(localFogTransmittance(v,[300,0,0],[1,0,0],1000),1);
  assert.ok(localFogTransmittance(v,[249,0,0],[1,0,0],100)>.99);
  assert.ok(localFogTransmittance(v,[300,0,0],[-1,0,0],1000)<.01,'Outside camera still sees attenuation when looking through fog');
});

test('optical depth is reciprocal, additive along ray segments and monotonic with distance',()=>{
  const v=createLocalFogVolume({radii:[100,30,120]}),o=[-150,4,0],d=[1,0,0];
  const total=localFogOpticalDepth(v,o,d,300);
  near(total,localFogOpticalDepth(v,[150,4,0],[-1,0,0],300));
  near(total,localFogOpticalDepth(v,o,d,160)+localFogOpticalDepth(v,[10,4,0],d,140));
  let previous=0;for(let t=0;t<=300;t+=3){const value=localFogOpticalDepth(v,o,d,t);assert.ok(value+1e-12>=previous);previous=value;}
  near(localFogOpticalDepth(v,[0,30,0],d,100),0);
});

test('walking out of fog clears a fixed exterior target continuously but does not clear the forest behind',()=>{
  const volume=createLocalFogVolume({radii:[250,40,250]}),step=.25,target=600;
  let previous=localFogTransmittance(volume,[175,0,0],[1,0,0],target-175);
  assert.ok(previous<.5,'The start of the transition still obscures the exterior target');
  for(let x=175+step;x<=275;x+=step){
    const transmission=localFogTransmittance(volume,[x,0,0],[1,0,0],target-x);
    assert.ok(transmission>=previous-1e-12,'Visibility must improve toward the exterior');
    assert.ok(transmission-previous<=volume.extinction*step+1e-12,'No camera-boundary opacity jump');
    previous=transmission;
  }
  near(previous,1);
  const inward=localFogTransmittance(volume,[250,0,0],[-1,0,0],250);
  assert.ok(inward<.01,'Leaving the medium must not clear the inward view');
  for(const x of [250.001,251,260,300]){
    near(localFogTransmittance(volume,[x,0,0],[-1,0,0],x),inward);
  }
});

test('piecewise degree-six integration agrees with independent dense midpoint integration for oblique rays',()=>{
  const v=createLocalFogVolume({radii:[80,25,100],coreRadius:.6}),steps=20000;
  for(let i=0;i<24;i++){
    const o=[-120,i-12,25*Math.sin(i)],raw=[1,.1*Math.cos(i),.15*Math.sin(i)],norm=Math.hypot(...raw),d=raw.map(x=>x/norm),length=250;
    const local=fogRayLocal(v,o,d);let sum=0;
    for(let j=0;j<steps;j++){
      const p=local.origin.map((x,k)=>x+local.direction[k]*(j+.5)*length/steps),r2=p.reduce((s,x)=>s+x*x,0);
      // Independent piecewise Hermite basis, not the integration function.
      const u=(r2-.36)/.64;sum+=u<=0?1:u>=1?0:(1-u)*(1-u)*(1+2*u);
    }
    near(localFogOpticalDepth(v,o,d,length),sum*length/steps*v.extinction,2e-8);
  }
});

test('F64 centre subtraction preserves centimetre detail at planetary coordinates and rigid transforms preserve paths',()=>{
  const base=createLocalFogVolume({radii:[100,30,120]}),far=createLocalFogVolume({center:[1e9,6.4e6,-2e9],radii:[100,30,120]});
  const o=[-50,.01,3],world=o.map((x,i)=>x+far.center[i]);
  near(localFogOpticalDepth(base,o,[1,0,0],100),localFogOpticalDepth(far,world,[1,0,0],100),1e-9);
  const rotated=createLocalFogVolume({axes:[[0,0,1],[0,1,0],[-1,0,0]],radii:[100,30,120]});
  near(localFogOpticalDepth(base,[-50,4,3],[1,0,0],100),localFogOpticalDepth(rotated,[-3,4,-50],[0,0,1],100));
});

test('strict geometric inputs and pure WGSL factory have no render/scene coupling',()=>{
  for(const options of [{radii:[0,1,1]},{coreRadius:1},{coreRadius:.99999999},{center:[0,,0]},{radii:[1,,1]},
    {axes:[[1,0,0],,[0,0,1]]},{visibilityTransmission:0},{visibilityMeters:Infinity},{axes:[[1,0,0],[1,0,0],[0,0,1]]}])assert.throws(()=>createLocalFogVolume(options));
  const v=createLocalFogVolume();assert.throws(()=>localFogOpticalDepth(v,[0,0,0],[2,0,0],10));
  assert.throws(()=>localFogOpticalDepth(v,[0,0,0],[1,0,0],Infinity));
  const code=createLocalFogVolumeWGSL();assert.doesNotMatch(code,/@group|@binding|texture|@compute|uCam/);
  assert.match(code,/localFogCrossing/);assert.match(code,/array<f32,4>/);assert.match(code,/integral\*extinction/);
});
