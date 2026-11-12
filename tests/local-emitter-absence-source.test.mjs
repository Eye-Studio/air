import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildLocalEmitterAbsenceSource as build,validateLocalEmitterAbsenceUniforms as validate} from '../shaders/webgpu/local-emitter-absence-source.mjs';

const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,globalRelief:true,cloudTransport:false};
const ray=h.manifest.createRuntimeRaySourceProvider(h.ray);

test('all actual Direct/Specular/Glass/Glossy dry/wet lighting leaves retain enabled source exactly',()=>{
  let count=0;
  for(const kind of ['Direct','Specular','Glass','Glossy'])for(const primaryWater of [false,true]){
    const graph=h.manifest['build'+kind+'TransportWGSL'](ray,{...params,primaryWater});
    for(const source of Object.values(graph.files)){
      if(!/\bfn shade(?:Local)?Internal\(/.test(source))continue;
      count++;
      const entryPoint=graph.manifest.entryPoint;
      assert.equal(build(source,selector,{entryPoint,headlamp:true,lineLights:true}),source);
      for(const headlamp of [false,true])for(const lineLights of [false,true]){
        if(headlamp&&lineLights)continue;
        const result=build(source,selector,{entryPoint,headlamp,lineLights});
        const name=result.includes('fn shadeLocalInternal(')?'shadeLocalInternal':'shadeInternal';
        const before=selector.functionRange(source,name).text,after=selector.functionRange(result,name).text;
        assert.equal(after.includes('if (u.playerLightPosIntensity.w > 0.001)'),headlamp);
        assert.equal(after.includes('if (lineLightCount() > 0)'),lineLights);
        // Restore just the changed lighting body, then prune: every other live
        // function, arithmetic expression and global byte must remain exact.
        const r=selector.functionRange(result,name);
        const restored=result.slice(0,r.start)+before+result.slice(r.end);
        const originalPruned=selector.selectStageModuleSource(source,entryPoint);
        // Removed dependency functions are intentionally absent; compare every
        // surviving declaration against the original source independently.
        for(const m of restored.matchAll(/\bfn\s+(\w+)\s*\(/g))
          assert.equal(selector.functionRange(restored,m[1]).text,selector.functionRange(originalPruned,m[1]).text,m[1]);
        assert.equal(result.includes('fn headlampShadow('),headlamp);
        assert.equal(result.includes('fn shadeLineLights('),lineLights);
      }
    }
  }
  assert.ok(count>=8);
});

const source=h.manifest.buildDirectTransportWGSL(ray,{...params,primaryWater:false}).files['direct-lighting.wgsl'];
const options={entryPoint:'directMain'};
test('canonical blocks, duplicate declarations, missing lighting, collisions and forged selectors reject',()=>{
  for(const s of [source.replace('let pLight = pDiff','let pLight = 2.0 * pDiff'),
    source.replace('if (lineLightCount() > 0)','if (lineLightCount() > 1)'),
    source+'\n'+selector.functionRange(source,'shadeLocalInternal').text,
    source+'\nvar localEmitterAbsenceCollision:f32;',source+'\n/* open'])assert.throws(()=>build(s,selector,options));
  assert.throws(()=>build('fn directMain() {}',selector,options));
  assert.throws(()=>build(source,selector,{entryPoint:'absent'}));
  assert.throws(()=>build(source,{...selector,functionRange:()=>({start:0,end:1,text:'x'})},options));
  assert.throws(()=>build(source,{...selector,selectStageModuleSource:()=>source+'\n// forged'},options));
  assert.throws(()=>build(source,{...selector,selectStageModuleSource:(s,e)=>{
    const p=selector.selectStageModuleSource(s,e),r=selector.functionRange(p,'shadeLocalInternal');
    return p.slice(0,r.start)+p.slice(r.end);
  }},options));
  assert.throws(()=>build(build(source,selector,options),selector,options));
  const comment='/* nested /* fn shadeLocalInternal() {} */ ignored */\n';
  assert.equal(build(comment+source,selector,options),
    '// localEmitterAbsenceSource:v1\n'+comment+build(source,selector,options).slice('// localEmitterAbsenceSource:v1\n'.length));
});

test('uniform validator uses exact F32 predicate and uint32 count without mutating input',()=>{
  const threshold=Math.fround(.001),next=threshold+2**-33;
  const policy=Object.freeze({headlamp:false,lineLights:false});
  for(const intensity of [-5,0,threshold,threshold+2**-36])
    assert.equal(validate(policy,Object.freeze({playerLightIntensity:intensity,lineLightCount:0})),true);
  assert.throws(()=>validate(policy,{playerLightIntensity:next,lineLightCount:0}));
  assert.throws(()=>validate(policy,{playerLightIntensity:0,lineLightCount:1}));
  assert.equal(validate({headlamp:true,lineLights:true},{playerLightIntensity:100,lineLightCount:0xffffffff}),true);
  for(const playerLightIntensity of [NaN,Infinity,1e100,'0'])assert.throws(()=>validate(policy,{playerLightIntensity,lineLightCount:0}));
  for(const lineLightCount of [-1,.5,0x100000000,NaN])assert.throws(()=>validate(policy,{playerLightIntensity:0,lineLightCount}));
});

test('arguments fail closed and both-retained returns caller bytes unchanged',()=>{
  for(const o of [{},{entryPoint:''},{entryPoint:'directMain',headlamp:1},{entryPoint:'directMain',lineLights:null},{entryPoint:'directMain',extra:true}])
    assert.throws(()=>build(source,selector,o));
  assert.throws(()=>build(source,{},options));
  assert.throws(()=>validate({headlamp:1},{playerLightIntensity:0,lineLightCount:0}));
  const o=Object.freeze({entryPoint:'directMain',headlamp:true,lineLights:true});
  assert.equal(build(source,selector,o),source);
});
