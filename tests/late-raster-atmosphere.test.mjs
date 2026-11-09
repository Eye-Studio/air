import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createLateRasterAtmosphereWGSL} from '../shaders/webgpu/late-raster-atmosphere.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
const dir=new URL('../docs/evidence/late-raster-atmosphere-20261109/',import.meta.url),read=n=>readFileSync(new URL(n,dir));
test('late raster uses exact canonical planetary integration, never tone/glow or local fog twice',async()=>{
 const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
 const source=h.manifest.buildRayPassWGSL(h.ray,'atmosphere',{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,lineLighting:false,globalRelief:false,cloudTransport:false,pruneStageFunctions:false,primarySkyDeferred:false});
 const code=createLateRasterAtmosphereWGSL(source,selector);
 for(const name of ['integrateAtmosphereSegment','integrateAtmosphereToResolvedSurface','atmosphereDensity','opticalDepthToSun'])assert.equal(selector.functionRange(code,name).text,selector.functionRange(source,name).text,name);
 assert.match(code,/if\(late<0.5\)\{return;\}/);assert.match(code,/vec4f\(color,staged.a\)/);
 assert.doesNotMatch(code,/fn (?:applyProEffectsAtmos|localFogScatter|lensFlare)\b/);
 assert.equal(code,read('executed.wgsl').toString());
 assert.throws(()=>createLateRasterAtmosphereWGSL(source+selector.functionRange(source,'atmosphereMain').text,selector));
});
test('actual D3D12 late-only pass preserves ordinary pixels, other eye, workgroup borders and alpha',()=>{
 const r=JSON.parse(read('report.json'));
 for(const [name,pin] of Object.entries(r.pins)){const b=read(name);assert.equal(b.length,pin.bytes);assert.equal(createHash('sha256').update(b).digest('hex'),pin.sha256,name);}
 assert.equal(r.executionPassed,true);assert.deepEqual(r.errors,[]);assert.deepEqual(JSON.parse(read('errors.json')),{errors:[],failure:null,cleanup:[]});
 assert.equal(r.ordinaryAccepted,false);assert.equal(r.performanceAccepted,false);
 const on=read('enabled.bin'),off=read('disabled.bin');assert.equal(on.length,r.width*r.height*8);assert.equal(off.length,on.length);
 let late=0,untouched=0,changed=0;
 for(let y=0;y<r.height;y++)for(let x=0;x<r.width;x++){
  const i=y*r.width+x,active=x>=r.eyeOffset&&x<r.eyeOffset+r.viewWidth&&y<r.viewHeight&&i%2===0;
  const baseline=[0x3000,0x3400,0x3800,0x4500];
  for(let c=0;c<4;c++){
   if(!active){assert.equal(on.readUInt16LE(i*8+c*2),0x7e00);assert.equal(off.readUInt16LE(i*8+c*2),0x7e00);}
   else {assert.equal(off.readUInt16LE(i*8+c*2),baseline[c]);assert.ok(Number.isFinite(decodeHalf(on.readUInt16LE(i*8+c*2))));if(c===3)assert.equal(on.readUInt16LE(i*8+c*2),baseline[c]);}
  }
  if(active){late++;if(!on.subarray(i*8,i*8+6).equals(off.subarray(i*8,i*8+6)))changed++;}else untouched++;
 }
 assert.equal(late,217);assert.equal(untouched,807);assert.equal(changed,late);assert.equal(r.late,late);assert.equal(r.untouched,untouched);assert.equal(r.changed,changed);
});
