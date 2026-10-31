import test from 'node:test';
import assert from 'node:assert/strict';
import {createPointRootQualifier} from '../engine/terrain/point-root-qualification.mjs';

function fixture(){
  const radius=6371000,frame=new Float32Array(32),samples=new Float32Array(65**2).fill(100);
  frame.set([0,0,-110,radius]);frame.set([1,0,0,65],4);frame.set([0,1,0,65],8);frame.set([0,0,1,2],12);
  frame.set([32,32,180/Math.PI/.001,-180/Math.PI/.001],16);frame.set([0,1,100,100],20);frame.set([1,3855],28);
  return {frame,samples,radius,camera:{position:{x:0,y:0,z:0},up:{x:0,y:0,z:1},height:110}};
}
const ray={origin:{x:0,y:0,z:0},direction:{x:0,y:0,z:-1},tRange:[0,20],bracket:[5,15]};
test('whole-prefix flat point field yields a unique continuous-model root, including nonunit ray parameter',()=>{
  const owner=createPointRootQualifier(fixture()),a=owner.inspect(ray);
  assert.equal(a.status,'continuous-model-candidate');assert.ok(a.rateUpper<-.99999);assert.ok(Math.abs(a.distance-10)<1e-6);
  assert.ok(Math.abs(a.residual)<1e-6);assert.equal(a.witnesses.length,8);assert.ok(a.bracketFields[0]>0&&a.bracketFields[1]<0);
  const b=owner.inspect({...ray,direction:{x:0,y:0,z:-2},tRange:[0,10],bracket:[2,8]});
  assert.equal(b.status,'continuous-model-candidate');assert.ok(Math.abs(b.distance-5)<1e-6);assert.ok(b.rateUpper<-1.9999);
  assert.match(a.limitation,/no GPU f32/);
});
test('oblique flat segment and owned input snapshots preserve rationalized radial height',()=>{
  const input=fixture(),owner=createPointRootQualifier(input);input.samples.fill(NaN);input.frame.fill(0);input.camera.height=1e6;
  const a=owner.inspect({...ray,direction:{x:.2,y:.1,z:-1}});
  assert.equal(a.status,'continuous-model-candidate');assert.ok(a.distance>=10&&a.distance<10.001);assert.ok(Math.abs(a.residual)<1e-6);
});
test('opposing steep slopes, outside prefix, v4, absent bracket and work budget all fall back',()=>{
  const steep=fixture();for(let y=0;y<65;y++)for(let x=0;x<65;x++)steep.samples[y*65+x]=100-300*(x-32);
  assert.equal(createPointRootQualifier(steep).inspect({...ray,direction:{x:1,y:0,z:-1}}).reason,'prefix-not-strictly-decreasing');
  assert.equal(createPointRootQualifier(fixture()).inspect({...ray,origin:{x:4000,y:0,z:0}}).reason,'prefix-leaves-point-core');
  assert.equal(createPointRootQualifier({...fixture(),version:4}).inspect(ray).reason,'composed-field-not-qualified');
  assert.equal(createPointRootQualifier(fixture()).inspect({...ray,bracket:[1,2]}).reason,'no-outside-to-inside-bracket');
  assert.equal(createPointRootQualifier({...fixture(),maxSourceCells:1}).inspect(ray).reason,'source-cell-work-budget');
});
test('invalid rays, schemas and nonfinite source never produce an admission candidate',()=>{
  for(const mutate of [x=>x.samples[0]=NaN,x=>x.frame[29]=0,x=>x.frame[19]=0,x=>x.camera.up.z=2,
    x=>x.radius=0,x=>x.subdivisions=0,x=>x.maxSourceCells=0]){
    const input=fixture();mutate(input);assert.throws(()=>createPointRootQualifier(input));
  }
  const owner=createPointRootQualifier(fixture());
  for(const patch of [{direction:{x:0,y:0,z:0}},{tRange:[-1,5]},{bracket:[15,5]},{bracket:[5,25]},{origin:{x:NaN,y:0,z:0}}]){
    assert.throws(()=>owner.inspect({...ray,...patch}));
  }
});
