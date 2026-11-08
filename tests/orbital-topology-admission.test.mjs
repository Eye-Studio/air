import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const source=read('rhi/webgpu.js'),start=source.indexOf('      beginFrame(nextFrame) {'),end=source.indexOf('        frame = nextFrame;',start);
assert.ok(start>=0&&end>start);
const guards=source.slice(start+'      beginFrame(nextFrame) {'.length,end);
function admission(options={}){
  const context={disposed:false,encoder:null,primaryWater:false,cloudTransport:false,lazyCloudTransport:false,
    primaryTransmission:false,worldGeometry:true,orbitalGeometry:true,...options};
  return vm.runInNewContext('(nextFrame)=>{'+guards+'return nextFrame;}',context);
}
test('nonzero planet does not imply orbital glass when its actual shader capability is absent',()=>{
  const forest={gravityBodyRadius:6371000,orbitalGeometry:false,waterBodies:[]};
  assert.throws(()=>admission()(forest),/primary transmission/,'Legacy bank still contains implicit orbital geometry');
  assert.equal(admission({orbitalGeometry:false})(forest),forest);
  for(const value of [undefined,true,0,null])assert.throws(()=>admission({orbitalGeometry:false})({...forest,orbitalGeometry:value}),/orbital/);
  assert.throws(()=>admission({orbitalGeometry:false,primaryWater:true})({...forest,waterBodies:[{}]}),/primary transmission/);
  assert.throws(()=>admission({orbitalGeometry:false})({...forest,waterBodies:[{}]}),/primary water/);
  assert.throws(()=>admission({orbitalGeometry:false,worldGeometry:false})(forest),/world geometry/);
  assert.equal(admission()({gravityBodyRadius:0}).gravityBodyRadius,0,'Legacy lab callers retain admission');
});
test('ordinary app declares authored orbital presence to both bank and frame; every bank assembly forwards it',()=>{
  const app=read('env/browser/app.js'),bank=read('rhi/webgpu-pro-pipelines.js');
  assert.equal((app.match(/orbitalGeometry: Boolean\(orbitalRing\)/g)||[]).length,2);
  assert.match(source,/primaryTransmission = true, primaryWater = true, worldGeometry = true, orbitalGeometry = true/);
  assert.match(source,/typeof orbitalGeometry !== 'boolean'/);
  assert.match(source,/worldGeometry,\s*orbitalGeometry,\s*globalRelief/);
  assert.match(bank,/transports\[id\]\.build\(ray, \{ maxSpheres, worldGeometry, orbitalGeometry,/);
  assert.match(bank,/maxSpheres, worldGeometry, orbitalGeometry, primaryWater,/);
  assert.match(bank,/worldGeometry: true, orbitalGeometry,/);
});
