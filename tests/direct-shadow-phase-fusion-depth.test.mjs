import assert from 'node:assert/strict';
import test from 'node:test';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {fuseDirectShadowQueryPhases} from '../shaders/webgpu/direct-shadow-phase-fusion.mjs';
import {getDirectShadowPhaseFusionDepthRules,resolveDirectShadowPhaseFusionDepths,
  createDirectShadowPhaseFusionDepthResolver} from '../shaders/webgpu/direct-shadow-phase-fusion-depth.mjs';

const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
function create(lineLighting=true){
  const base=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,
    globalRelief:true,primaryWater:false,orbitalGeometry:false,lineLighting,cloudTransport:false});
  const lane=h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base);
  return {lane,fused:fuseDirectShadowQueryPhases(lane,selector)};
}
const {lane,fused}=create();
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

test('E1/E9 only fused query depths change, including F32 rounding at .5',()=>{
  for(const enabled of [false,true]){
    const g=create(enabled),rules=getDirectShadowPhaseFusionDepthRules(g.lane,g.fused,selector);
    const resolve=createDirectShadowPhaseFusionDepthResolver(g.lane,g.fused,selector);
    for(const mode of [-1,-0,0,.49,.5-2**-25,.5-2**-26,.5-2**-27,.5,.50000001,1.5,2,3,NaN,Infinity,-Infinity,1e100,undefined,'0']){
      const depths=resolve(mode);
      const hard=typeof mode==='number'&&Number.isFinite(Math.fround(mode))&&Math.fround(mode)<.5;
      assert.equal(depths.length,enabled?32:8);
      rules.stageIds.forEach((id,i)=>assert.equal(depths[i],id==='directShadowQuery'&&hard?1:rules.defaultDepths[i]));
      assert.ok(Object.isFrozen(depths));
    }
    assert.equal(Math.fround(.5-2**-27),.5);
    assert.equal(Math.fround(.5-2**-26),.5);
    assert.ok(Math.fround(.5-2**-25)<.5);
  }
});

test('admission and resolution retain no mutable graph inputs',()=>{
  const a=structuredClone(lane),b=structuredClone(fused),before=JSON.stringify([a,b]);
  const rules=getDirectShadowPhaseFusionDepthRules(freeze(a),freeze(b),selector);
  assert.equal(JSON.stringify([a,b]),before);
  assert.ok(Object.isFrozen(rules)&&Object.isFrozen(rules.stageIds)&&Object.isFrozen(rules.defaultDepths));
  assert.throws(()=>resolveDirectShadowPhaseFusionDepths({...rules},0));
  const mutable=structuredClone(fused);
  const resolver=createDirectShadowPhaseFusionDepthResolver(lane,mutable,selector);
  mutable.manifest.executionStageIds.length=0;
  assert.equal(resolver(0).length,32);
});

test('rejects nonfused, paired/composed ABI, schedule/catalog/layout/source drift',()=>{
  assert.throws(()=>getDirectShadowPhaseFusionDepthRules(lane,lane,selector));
  for(const mutate of [
    g=>{g.manifest.bytesPerPixel=480;g.manifest.recordsPerPixel=2;},
    g=>{g.manifest.bytesPerPixel=464;},
    g=>{g.manifest.shadowPhaseFusion.version=2;},
    g=>{g.manifest.executionStageIds.reverse();},
    g=>{g.manifest.stageCatalog[2].workgroupsZ=1;},
    g=>{g.manifest.stageCatalog.push({...g.manifest.stageCatalog[2]});},
    g=>{g.manifest.layouts.DirectCompactPixel.members[2].offset=20;},
    g=>{g.manifest.tileABI.group=3;},
    g=>{g.files['direct-shadow-prepare.wgsl']+='\n// drift';},
    g=>{g.files['direct-shadow-query.wgsl']+='\n// drift';},
  ]){
    const changed=structuredClone(fused);mutate(changed);
    assert.throws(()=>getDirectShadowPhaseFusionDepthRules(lane,changed,selector));
  }
  const producer=structuredClone(lane);
  producer.files['direct-shadow-prepare.wgsl']=producer.files['direct-shadow-prepare.wgsl'].replace('sampleCount = 1u','sampleCount = 2u');
  assert.throws(()=>getDirectShadowPhaseFusionDepthRules(producer,fused,selector));
  const wrongABI=structuredClone(lane);wrongABI.manifest.tileABI.group=3;
  const wrongFused=fuseDirectShadowQueryPhases(wrongABI,selector);
  assert.throws(()=>getDirectShadowPhaseFusionDepthRules(wrongABI,wrongFused,selector));
});
