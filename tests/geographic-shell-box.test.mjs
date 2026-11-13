import test from 'node:test';
import assert from 'node:assert/strict';
import {geographicShellBox as build} from '../engine/world/geographic-shell-box.mjs';
import {solarProjectionAxes} from '../engine/world/solar-box-upper-grid.mjs';
const point=(lat,lon,r)=>{lat*=Math.PI/180;lon*=Math.PI/180;return [r*Math.cos(lat)*Math.sin(lon),r*Math.sin(lat),r*Math.cos(lat)*Math.cos(lon)];};
test('continuous shell cell covers sampled interiors including dateline and poles',()=>{
  for(const [latitude,longitude]of [[[20,21],[30,31]],[[-2,2],[179,181]],[[85,90],[-180,180]],[[-90,-85],[-30,50]],[[-90,90],[-180,180]]]){
    const b=build({latitude,longitude,height:[-500,9000],bodyRadius:6371000});
    for(let y=0;y<=40;y++)for(let x=0;x<=40;x++)for(const h of [-500,123,9000]){
      const p=point(latitude[0]+(latitude[1]-latitude[0])*y/40,longitude[0]+(longitude[1]-longitude[0])*x/40,6371000+h);
      for(let k=0;k<3;k++)assert.ok(p[k]>=b.min[k]&&p[k]<=b.max[k]);
    }
    assert.equal(b.sourceCoverageCertified,false);assert.equal(b.gpuCertified,false);
  }
});
test('planet curvature and F64 rebasing are retained instead of a flat patch',()=>{
  const origin=point(0,0,6371000),bodyCenter=[1e11,2e11,-3e11],renderOrigin=bodyCenter.map((v,i)=>v+origin[i]);
  const b=build({latitude:[-.5,.5],longitude:[-.5,.5],height:[0,0],bodyRadius:6371000,bodyCenter,renderOrigin});
  assert.ok(b.min[2]<-400);assert.ok(b.max[2]<.01);
  assert.ok(b.max[0]>55000);assert.ok(b.max[1]>55000);
});
test('unsupported and sparse geographic domains reject',()=>{
  const o={latitude:[0,1],longitude:[0,1],height:[0,100],bodyRadius:6371000};
  for(const edit of [{latitude:[91,92]},{longitude:[0,361]},{height:[100,0]},{latitude:new Array(2)},{bodyCenter:new Array(3)},{bodyRadius:NaN}])
    assert.throws(()=>build({...o,...edit}));
});

test('direct solar-axis extrema enclose sampled shell without world-AABB projection',()=>{
  for(const [latitude,longitude]of [[[22.5,23.5],[-.5,.5]],[[-90,90],[-180,180]],[[80,90],[179,181]]]){
    const projectionAxes=solarProjectionAxes([-.8783,.4695,.0904]);
    const b=build({latitude,longitude,height:[300,450],bodyRadius:6371000,projectionAxes});
    for(let y=0;y<=30;y++)for(let x=0;x<=30;x++)for(const h of [300,450]){
      const p=point(latitude[0]+(latitude[1]-latitude[0])*y/30,longitude[0]+(longitude[1]-longitude[0])*x/30,6371000+h);
      const projected=projectionAxes.map(axis=>p.reduce((s,v,i)=>s+v*axis[i],0));
      for(let k=0;k<3;k++)assert.ok(projected[k]>=b.min[k]&&projected[k]<=b.max[k]);
    }
  }
});
