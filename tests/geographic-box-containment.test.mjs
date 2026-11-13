import test from 'node:test';
import assert from 'node:assert/strict';
import {geographicBoxContained as contains} from '../engine/world/geographic-box-containment.mjs';
import {planSolarCasterReach} from '../engine/world/solar-caster-reach.mjs';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {canonicalShellInterval} from '../engine/world/canonical-shell-interval.mjs';
import {canonicalVirtualRayIntervals} from '../engine/world/canonical-virtual-ray-interval.mjs';
const domain={latitude:[22.5,23.5],longitude:[-.5,.5]};
const r=6371400,center=[0,r*Math.sin(23*Math.PI/180),r*Math.cos(23*Math.PI/180)];
test('entire outward caster capsule fits regional chart, not just receiver',()=>{
  const reach=planSolarCasterReach({center,radius:20,bodyRadius:6371000,maximumHeight:6300,sunDirection:center});
  assert.equal(reach.admitted,true);
  const result=contains({...domain,min:center.map((v,k)=>v+reach.offsetBounds.min[k]),
    max:center.map((v,k)=>v+reach.offsetBounds.max[k])});
  assert.equal(result.contained,true);assert.equal(result.gpuCertified,false);
});
test('inside receiver does not authorize a long segment leaving the region',()=>{
  assert.equal(contains({...domain,min:center,max:center}).contained,true);
  assert.equal(contains({...domain,min:center,max:center.map((v,k)=>v+(k===1?100000:0))}).contained,false);
});
test('all sampled points of admitted boxes stay inside declared angular domain',()=>{
  for(let i=0;i<100;i++){
    const low=center.map((v,k)=>v-100-i*(k+1)),high=center.map((v,k)=>v+100+i*(k+1));
    const result=contains({...domain,min:low,max:high});assert.equal(result.contained,true);
    for(let j=0;j<=32;j++){
      const p=low.map((v,k)=>v+(high[k]-v)*((j*(k+3)%33)/32));
      const lat=Math.atan2(p[1],Math.hypot(p[0],p[2]))*180/Math.PI,lon=Math.atan2(p[0],p[2])*180/Math.PI;
      assert.ok(lat>domain.latitude[0]&&lat<domain.latitude[1]&&lon>domain.longitude[0]&&lon<domain.longitude[1]);
    }
  }
});
test('invalid, sparse, seam, pole and boundary ambiguity are unknown',()=>{
  for(const extra of [{min:[0,,1]},{max:[0,NaN,1]},{min:[-1,-1,-1],max:[1,1,1]},
    {longitude:[170,180]},{latitude:[80,90]},{min:[0,0,1],max:[0,0,1],latitude:[0,1]}])
    assert.equal(contains({...domain,min:center,max:center,...extra}).contained,false);
});

test('recorded clear rays have complete reference shell reach inside the prepared rectangle',()=>{
  const archive=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
  const a=archive('solar-exact-frame-20261113'),observed=archive('solar-history-observed-view-20261113');
  const uniforms=Buffer.from(a['uniforms.bin']),queries=Buffer.from(a['enabled-output.bin']);
  const field=Buffer.from(observed['global-relief.bin']),metadata=JSON.parse(Buffer.from(a['exact-frame.json']));
  const u=i=>uniforms.readFloatLE(i*4),camera=[u(4),u(5),u(6)],body=[u(56),u(57),u(58)],radius=u(89);
  const radial=camera.map((v,k)=>v-body[k]),radialLength=Math.hypot(...radial);
  const up=radial.map(v=>v/radialLength);let accepted=0;
  for(let i=0;i<175;i++){
    if(!queries.readUInt32LE(i*64+16))continue;
    const pos=[0,1,2].map(k=>queries.readFloatLE(i*64+k*4)),d=pos.map((v,k)=>v-body[k]),length=Math.hypot(...d);
    // Same canonical virtual frame; F64 reference with a 1m capsule reserve,
    // not a bound on every rounded WGSL normalize/intermediate operation.
    const center=pos.map((v,k)=>up[k]*(radius+u(59))+v+2*d[k]/length-camera[k]);
    const reach=planSolarCasterReach({center,radius:1,bodyRadius:radius,maximumHeight:field.readFloatLE(20),sunDirection:metadata.sunDirection});
    assert.equal(reach.admitted,true);
    const result=contains({...metadata.domain,min:center.map((v,k)=>v+reach.offsetBounds.min[k]),max:center.map((v,k)=>v+reach.offsetBounds.max[k])});
    assert.equal(result.contained,true);accepted++;
  }
  assert.equal(accepted,100);
});

test('modeled rounded optical origins use shell intervals without a fixed metre reserve',()=>{
  const archive=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
  const a=archive('solar-exact-frame-20261113'),observed=archive('solar-history-observed-view-20261113');
  const u=Buffer.from(a['uniforms.bin']),queries=Buffer.from(a['enabled-output.bin']);
  const metadata=JSON.parse(Buffer.from(a['exact-frame.json'])),r=Math.fround;
  const maximumHeight=Buffer.from(observed['global-relief.bin']).readFloatLE(20);
  const cameraPosition=[0,1,2].map(k=>u.readFloatLE((4+k)*4)),bodyCenter=metadata.geometry.bodyCenter;
  let accepted=0;
  for(let i=0;i<175;i++){
    if(!queries.readUInt32LE(i*64+16))continue;
    const pos=[0,1,2].map(k=>queries.readFloatLE(i*64+k*4)),d=pos.map((v,k)=>r(v-bodyCenter[k]));
    const length=r(Math.sqrt(d.reduce((sum,v)=>r(sum+r(v*v)),0)));
    const origin=pos.map((v,k)=>r(v+r(2*r(d[k]/length))));
    const frame={cameraPosition,bodyCenter,bodyRadius:metadata.geometry.bodyRadius,cameraHeight:u.readFloatLE(59*4),
      maximumHeight,origin,direction:metadata.sunDirection};
    const shell=canonicalShellInterval(frame);assert.equal(shell.status,'bounded');
    const volume=canonicalVirtualRayIntervals({...frame,t0:shell.t0,t1:shell.t1});
    assert.equal(contains({...metadata.domain,min:volume.map(v=>v.min),max:volume.map(v=>v.max)}).contained,true);
    accepted++;
  }
  assert.equal(accepted,100);
});
