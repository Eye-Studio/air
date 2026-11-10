import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const h=await loadRayTransport('direct');
const base=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,globalRelief:true,
  primaryWater:false,orbitalGeometry:false,lineLighting:true,cloudTransport:false});
const api=h.window.EngineDirectShadowQueryBuilder;
const lanes=api.createShadowQueryDirectTransport(base),pixel=api.createShadowQueryDirectTransport(base,{queryDispatch:'pixel'});
test('pixel query option changes only query entry organization and matching Z dispatch',()=>{
  assert.equal(pixel.manifest.bytesPerPixel,240);
  assert.deepEqual(pixel.manifest.executionStageIds,lanes.manifest.executionStageIds);
  assert.ok(pixel.manifest.stageCatalog.every(s=>s.workgroupsZ===1));
  assert.equal(lanes.manifest.stageCatalog.filter(s=>s.workgroupsZ===5).length,2);
  for(const file of Object.keys(lanes.files)){
    if(!['direct-shadow-body.wgsl','direct-shadow-character.wgsl'].includes(file))assert.equal(pixel.files[file],lanes.files[file]);
    else {
      const name=file.includes('body')?'intersectGravityBody':'characterShadowBlocked';
      assert.equal(h.builder.functionRange(pixel.files[file],name).text,h.builder.functionRange(lanes.files[file],name).text);
      const main=h.builder.functionRange(pixel.files[file],'directMain').text;
      assert.match(main,/let count = min\(directStageRecords\[recordIndex\].sampleCount, 5u\)/);
      assert.match(main,/for \(var lane = 0u; lane < count; lane\+\+\)/);
      assert.match(main,/sample.state != [23]u\) \{ continue; \}/);
      assert.equal(main.split(name+'(').length,2);assert.doesNotMatch(main,/gid.z/);
    }
  }
  assert.throws(()=>api.createShadowQueryDirectTransport(base,{queryDispatch:'invalid'}));
  assert.throws(()=>api.getStageCatalog({queryDispatch:1}));
});
