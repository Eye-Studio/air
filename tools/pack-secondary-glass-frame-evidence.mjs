import {createHistoricalRadiometricV2Provider} from '../tests/helpers/historical-radiometric-provider.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withApertureLensState} from '../shaders/webgpu/aperture-lens-state.mjs';
import {createLensStateGlass} from '../shaders/webgpu/aperture-lens-glass.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {useSecondaryPathAtmosphere} from '../shaders/webgpu/secondary-path-atmosphere.mjs';
import {assertGpuBufferEqual} from './helpers/gpu-buffer-equality.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySecondaryGlassFrame(read){
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)){
    assert.match(name,/^[\w.-]+$/);const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const f=JSON.parse(await read('probe/fixture.json'));assert.equal(f.width,96);assert.equal(f.height,64);
  assert.equal(f.bodyRadius,6371000);assert.equal(f.qaAltitude,2000);assert.equal(f.params.primaryWater,false);
  const raw=await loadRayTransport('glass'),runtime=createHistoricalRadiometricV2Provider(raw.ray);
  const qaRay={...runtime,createRayIntersectionsWGSL(options){
    const source=runtime.createRayIntersectionsWGSL(options),fn=raw.builder.functionRange(source,'orbitalRingMajorRadius').text;
    return source.replace(fn,fn.replace('200000.0',f.qaAltitude+'.0'));
  }};
  const h=withApertureLensState({...raw,ray:qaRay}),graph=h.manifest.buildGlassTransportWGSL(h.ray,f.params);
  assert.equal(JSON.stringify(graph.manifest.layouts),JSON.stringify(f.layouts));
  const offset=(type,name)=>{const m=f.layouts[type].members.find(member=>member.name===name);assert.ok(m);return m.offset;};
  for(const name of ['original','corrected']){
    const result=createLensStateGlass({h,graph,params:f.params,sourceTransform:name==='corrected'
      ?source=>useSecondaryPathAtmosphere(useSecondarySkyOrigins(source,h.builder.functionRange),h.builder.functionRange):undefined});
    for(const [file,code]of Object.entries(result.files))assert.equal(sha(Buffer.from(code)),sha(await read('probe/'+name+'-'+file+'.wgsl')));
  }
  const primary=(await read('probe/primary.wgsl')).toString();
  const uniformLayout=h.builder.layout(h.builder.structFields(primary,'FrameUniforms'),{vec4f:{size:16,alignment:16}});
  const uniform=await read('probe/scene-uniform.bin');
  const at=name=>uniformLayout.members.find(m=>m.name===name).offset;
  assert.equal(uniform.readFloatLE(at('characterParams')+4),f.bodyRadius);
  const major=f.bodyRadius+f.qaAltitude;
  assert.equal(uniform.readFloatLE(at('bodyCenterRadius')+8),-major);
  assert.equal(uniform.readFloatLE(at('bodyCenterRadius')+12),Math.fround(Math.hypot(major,124.8)-f.bodyRadius));
  assert.equal(uniform.readFloatLE(at('atmosphereParams')+8),1);assert.equal(uniform.readFloatLE(at('atmosphereParams')+12),1);
  const records={},images={};
  for(const name of ['original','corrected']){
    records[name]=await read('probe/'+name+'-records.bin');images[name]=await read('probe/'+name+'-hdr.bin');
    assert.equal(records[name].length,96*64*graph.manifest.bytesPerPixel);assert.equal(images[name].length,96*64*8);
  }
  const witnesses={glassPixels:0,skyLegs:0,finiteLegs:0,changedRgb:0};
  for(let p=0;p<96*64;p++){
    const base=p*graph.manifest.bytesPerPixel,a=records.original,b=records.corrected;
    for(let c=0;c<4;c++){
      assert.ok(Number.isFinite(decodeHalf(images.corrected.readUInt16LE(p*8+c*2))));
      if(c<3&&images.original.readUInt16LE(p*8+c*2)!==images.corrected.readUInt16LE(p*8+c*2))witnesses.changedRgb++;
      if(c===3)assert.equal(images.original.readUInt16LE(p*8+6),images.corrected.readUInt16LE(p*8+6));
    }
    if(a.readFloatLE(base+offset('GlassStagePixel','isGlass'))<.5){
      assertGpuBufferEqual(images.original.subarray(p*8,p*8+8),images.corrected.subarray(p*8,p*8+8),'Non-glass pass through');continue;
    }
    witnesses.glassPixels++;
    assertGpuBufferEqual(a.subarray(base,base+f.layouts.GlassStagePixel.stride),b.subarray(base,base+f.layouts.GlassStagePixel.stride));
    const count=a.readFloatLE(base+offset('GlassStagePixel','legCount'));assert.ok(Number.isInteger(count)&&count>=1&&count<=3);
    for(let l=0;l<count;l++){
      const parent=base+offset('GlassCompactPixel','parents')+l*f.layouts.GlassCompactParent.stride;
      const leaf=parent+offset('GlassCompactParent','leaf');
      assertGpuBufferEqual(a.subarray(parent,parent+8),b.subarray(parent,parent+8));
      assertGpuBufferEqual(a.subarray(leaf,leaf+offset('GlassContinuationLeaf','color')),b.subarray(leaf,leaf+offset('GlassContinuationLeaf','color')));
      const weight=leaf+offset('GlassContinuationLeaf','weight');assert.equal(a.readUInt32LE(weight),b.readUInt32LE(weight));
      if(a.readFloatLE(leaf+offset('GlassContinuationLeaf','hit'))<0)witnesses.skyLegs++;else witnesses.finiteLegs++;
    }
  }
  assert.ok(witnesses.glassPixels>100&&witnesses.skyLegs>0&&witnesses.finiteLegs>0&&witnesses.changedRgb>100);
  assert.deepEqual(witnesses,JSON.parse(await read('probe/witnesses.json')));
  return {witnesses,scope:report.scope};
}
async function pack(root,out){
  const read=name=>readFile(join(root,name)),summary=await verifySecondaryGlassFrame(read);
  const report=JSON.parse(await read('probe/report.json')),entries={},blobs={};
  for(const name of ['owner.json','probe/report.json',...Object.keys(report.pins).map(name=>'probe/'+name)]){
    const bytes=await read(name),hash=sha(bytes);entries[name]={bytes:bytes.length,sha256:hash};blobs['blobs/'+hash]=bytes;
  }
  blobs['index.json']=Buffer.from(JSON.stringify({entries}));blobs['summary.json']=Buffer.from(JSON.stringify(summary));
  const archive=Buffer.from(zipSync(blobs,{level:9}));await mkdir(out);
  await writeFile(join(out,'gpu.zip'),archive,{flag:'wx'});
  await writeFile(join(out,'summary.json'),JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)},null,2),{flag:'wx'});
  console.log(JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)}));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,out]=process.argv.slice(2);assert.ok(root&&out);await pack(resolve(root),resolve(out));
}
