import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const scope={window:{}};vm.runInNewContext(read('rhi/webgpu-uniforms.js'),scope);
const write=scope.window.EngineWebGPUUniforms.writeWebGPUUniforms;

function packet(enabled,geometry){
  const zero={x:0,y:0,z:0},white={r:1,g:1,b:1},data=new Float32Array(128).fill(42),writes=[];
  return {data,writes,options:{lineLightGeometry:enabled,uniformData:data,buffer:{},
    device:{queue:{writeBuffer(...args){writes.push(args);}}},terrainTileUniform:[0,0,0,0],
    frame:{lineLightDrawGeometry:geometry,time:1,sunDir:zero,playerLightPos:zero,playerLightColor:white,lightColor:white,atmosphereColor:white},
    view:{resolutionWidth:64,resolutionHeight:64,camPos:zero,bodyCenter:zero},
    viewCameraBasis:()=>({forward:zero,right:zero,up:zero})}};
}

test('geometry-free uniforms reject every truthy geometry packet before writes or staging changes',()=>{
  for(const geometry of [true,1,'false',{}]){
    const p=packet(false,geometry);assert.throws(()=>write(p.options),/geometry capability/);
    assert.equal(p.writes.length,0);assert.ok(p.data.every(v=>v===42));
  }
  for(const enabled of [0,1,null,'false']){
    const p=packet(enabled,false);assert.throws(()=>write(p.options),/boolean/);assert.equal(p.writes.length,0);
  }
});

test('geometry capability leaves compatible uniform packets and default behavior identical',()=>{
  const original=packet(undefined,false),candidate=packet(false,false);
  write(original.options);write(candidate.options);assert.deepEqual(candidate.data,original.data);
  assert.equal(candidate.writes.length,1);assert.equal(candidate.data[97],0);
  const enabled=packet(true,true);write(enabled.options);assert.equal(enabled.data[97],1);
  candidate.options.frame.lineLightDrawGeometry=true;
  assert.throws(()=>write(candidate.options),/geometry capability/);assert.equal(candidate.writes.length,1);
});

test('RHI validates geometry before frame allocation and forwards capability at uniform boundary',()=>{
  const source=read('rhi/webgpu.js'),start=source.indexOf('      beginFrame(nextFrame, nextScene) {');
  const guard=source.indexOf('if(!lineLightGeometry&&nextFrame.lineLightDrawGeometry)',start);
  assert.ok(guard>start&&guard<source.indexOf('frame = localEmitterDemand',start));
  assert.match(source,/writeWebGPUUniforms\(\{\s*device,\s*lineLightGeometry,/);
  assert.match(source,/lineLighting,\s*lineLightGeometry,/);
});
