import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {specializeRegionalDirect,specializeRegionalReliefSource,assertRegionalReliefPacket}
  from '../tools/research/regional-relief-source.mjs';
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const options={functionRange:h.builder.functionRange,selectStageModuleSource:selector.selectStageModuleSource};
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
  primaryWater:false,cloudTransport:false,lineLighting:false,proPrimarySkyMiss:true};
const get=(s,n)=>options.functionRange(s,n).text;
test('regional source retains primary fine sampling rather than disabling incompatible terrain',()=>{
  const before=h.manifest.buildDirectTransportWGSL(h.ray,params);
  const snapshot=JSON.stringify(before),after=specializeRegionalDirect(before,options);
  assert.equal(JSON.stringify(before),snapshot);
  assert.equal(after.manifest.bytesPerPixel,16);assert.deepEqual(after.manifest.stageOrder,before.manifest.stageOrder);
  assert.deepEqual(Object.keys(after.files),Object.keys(before.files));
  for(const file of ['direct-prepare.wgsl','direct-lighting.wgsl','direct-solar-visibility.wgsl','direct-solar-lighting.wgsl']){
    const a=before.files[file],b=after.files[file];
    assert.equal(get(b,'globalReliefSampleHeight'),
      'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return globalReliefPrimaryHeight(lat, lon);\n}');
    for(const name of ['globalReliefPrimaryHeight','globalReliefFineCoordinate','globalReliefFineWeight',
      'globalReliefCoarseHeight','globalReliefRadialAltitude']) assert.equal(get(b,name),get(a,name));
    assert.match(get(b,'globalReliefHeaderOk'),/return primaryOk;/);
    assert.doesNotMatch(b,/fn globalReliefPoint\w*\(/);
    assert.match(b,/regionalReliefSource:parent-v1-primary-fine-no-point/);
  }
  assert.equal(after.files['direct-compose.wgsl'],before.files['direct-compose.wgsl']);
});
test('primary source keeps fine normal footprint and removes only absent point/camera terms',()=>{
  const a=h.manifest.buildRayPassWGSL(h.ray,'trace',params);
  const b=specializeRegionalReliefSource(a,options.functionRange);
  const normal=get(b,'globalReliefNormal');
  assert.match(normal,/let gridHeight = select\(globalRelief\[3\], 10800\.0, fineWeight > 0\.0\);/);
  for(const name of ['globalReliefPrimaryHeight','globalReliefFineCoordinate','globalReliefFineWeight'])
    assert.equal(get(b,name),get(a,name));
  assert.doesNotMatch(normal,/globalReliefPoint|globalReliefCamera/);
});
const packet=(fine=false)=>{
  const p=new Float32Array(24+(fine?602*602:0));p.set([1,1,4,2,-100,100,2,0,0]);
  if(fine)p.set([24,602,35,12,.5,10800],9);
  return p;
};
test('regional admission permits exact parent-v1 with primary fine, not point or camera detail',()=>{
  for(const fine of [false,true]){
    const p=packet(fine),before=p.slice();
    assert.deepEqual(assertRegionalReliefPacket(p),{version:1,hasFine:fine,width:4,height:2});
    assert.deepEqual(p,before);
  }
  for(const [at,value]of [[0,3],[0,4],[0,2],[15,1],[9,25],[10,601],[11,72],[12,34],[13,1],[14,10799],[24,NaN],[24,101]]){
    const p=packet(true);p[at]=value;assert.throws(()=>assertRegionalReliefPacket(p),String(at));
  }
  const extra=new Float32Array(25);extra.set(packet());
  assert.throws(()=>assertRegionalReliefPacket(extra));
  assert.throws(()=>assertRegionalReliefPacket(packet(true).subarray(0,25)));
});
