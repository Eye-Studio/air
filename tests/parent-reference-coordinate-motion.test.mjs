import test from 'node:test';
import assert from 'node:assert/strict';
import {boundParentReferenceCoordinateMotion as bound} from '../engine/world/parent-reference-coordinate-motion.mjs';

const base={cameraPosition:[0,0,6371100],bodyCenter:[0,0,0],bodyRadius:6371000,
  cameraHeight:100,origin:[100,200,6371100],direction:[1,.5,-1],t0:0,t1:10,width:4320,height:2160};
const contains=(range,value)=>assert.ok(range.min<=value&&value<=range.max,
  `${value} outside [${range.min},${range.max}]`);

test('parent angular and raw ERP rates enclose independent analytic controls',()=>{
  const result=bound(base);
  assert.equal(result.kind,'parent-reference-coordinate-motion');
  const degrees=Math.fround(57.295779513082322865);
  for(let i=0;i<=100;i++){
    const t=i/10,x=100+t,y=200+.5*t,z=6371100-t;
    const h2=x*x+z*z,h=Math.sqrt(h2),r2=h2+y*y;
    const lon=(z+x)/h2*degrees;
    const lat=(h*.5-y*(x-z)/h)/r2*degrees;
    contains(result.longitudeSpeed,lon);contains(result.latitudeSpeed,lat);
    contains(result.xSpeed,lon*4320/360);contains(result.rawYSpeed,-lat*2160/180);
  }
  assert.equal(result.gpuCertified,false);assert.equal(result.runtimeAdmitted,false);
});

test('smooth reference does not promote GPU zero-angle uncertainty',()=>{
  const result=bound({...base,origin:[0,0,6371100],direction:[1,0,0]});
  assert.equal(result.kind,'parent-reference-coordinate-motion');
  assert.equal(result.gpuCoordinateStatus,'unknown');
  assert.equal(result.referenceCoordinates.status,'bounded');
  assert.ok(result.referenceCoordinates.longitude.min<=0);
  contains(result.rawYSpeed,0);
});

test('parent motion rejects unsupported domains and invalid packed metadata',()=>{
  for(const change of [{width:0},{bodyRadius:6371000.1},{t0:-1},
    {cameraPosition:[0,0,0]},{origin:[0,6371100,0]},
    {origin:[0,0,-6371100]}]){
    assert.equal(bound({...base,...change}).kind,'fallback');
  }
});

test('zero ray velocity encloses zero rates without clamped-row admission',()=>{
  const result=bound({...base,direction:[0,0,0]});
  assert.equal(result.kind,'parent-reference-coordinate-motion');
  contains(result.xSpeed,0);contains(result.rawYSpeed,0);
  assert.equal('ySpeed' in result,false);
});
