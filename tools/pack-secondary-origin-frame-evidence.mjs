import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {assertSinglePointReliefPacket} from '../engine/terrain/relief-source-capability.mjs';
import {summarizePairedProfiles} from './helpers/paired-profile-evidence.mjs';
import {assertGpuBufferEqual} from './helpers/gpu-buffer-equality.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySecondaryOriginFrame(read){
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.width,512);assert.equal(report.height,320);assert.equal(report.sourceCapability,'single-point-v3');
  for(const [name,pin]of Object.entries(report.pins)){
    assert.match(name,/^[\w.-]+$/);const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const original='single-point-v3',candidate=original+'-secondary-origin';
  const logical=await read('probe/scene-18.bin');
  assertSinglePointReliefPacket(new Float32Array(logical.buffer,logical.byteOffset,logical.length/4));
  const params=JSON.parse(await read('probe/params.json'));assert.equal(params.primaryWater,false);assert.equal(params.pointSampleFusion,true);
  const h=await loadRayTransport('specular');
  const keys=Object.keys(report.pins).filter(name=>name.startsWith(original+'-')&&!name.startsWith(candidate+'-')&&name.endsWith('.wgsl'));
  assert.ok(keys.length>=10);
  for(const key of keys){
    const label=key.slice(original.length+1,-5),baseline=(await read('probe/'+key)).toString();let expected=baseline;
    if(label.startsWith('specular')){
      const transformed=useSecondarySkyOrigins(baseline,h.builder.functionRange);
      if(transformed!==baseline)expected=h.window.EngineWgslModuleSelector.selectStageModuleSource(transformed,'specularMain');
    }
    assert.equal(sha(Buffer.from(expected)),sha(await read('probe/'+candidate+'-'+label+'.wgsl')),label);
  }
  let selfEqualBuffers=0,crossEqualBuffers=0;const changes=[];
  for(const terrain of ['resident','relief-only']){
    for(const variant of [original,candidate])for(const binding of [0,1,2,3,4,5,9]){
      const first=await read(`probe/${terrain}-${variant}-0-${binding}.bin`);
      assert.equal(first.length,512*320*(binding===0?16:8));
      for(let at=0;at<first.length;at+=binding===0?4:2)
        assert.ok(Number.isFinite(binding===0?first.readFloatLE(at):decodeHalf(first.readUInt16LE(at))));
      for(const sample of [1,2]){assertGpuBufferEqual(await read(`probe/${terrain}-${variant}-${sample}-${binding}.bin`),first);selfEqualBuffers++;}
      assertGpuBufferEqual(await read(`probe/queued-final-${terrain}-${variant}-${binding}.bin`),first);selfEqualBuffers++;
      if(variant===candidate&&binding<=4){
        assertGpuBufferEqual(first,await read(`probe/${terrain}-${original}-0-${binding}.bin`));crossEqualBuffers++;
      }
    }
    const changed={terrain};
    for(const binding of [5,9]){
      const a=await read(`probe/${terrain}-${original}-0-${binding}.bin`),b=await read(`probe/${terrain}-${candidate}-0-${binding}.bin`);
      let words=0;for(let at=0;at<a.length;at+=2){
        if(at%8===6)assert.equal(a.readUInt16LE(at),b.readUInt16LE(at),'Optical-distance/opacity alpha must remain unchanged');
        else if(a.readUInt16LE(at)!==b.readUInt16LE(at))words++;
      }
      changed[binding]=words;
    }
    assert.ok(changed[9]>100);assert.ok(changed[5]>0);
    assert.equal(report.controls.find(c=>c.kind==='secondary-origin'&&c.terrain===terrain).changed,changed[9]);changes.push(changed);
  }
  const rows=JSON.parse(await read('probe/queued-profile.json'));
  const profiles=await summarizePairedProfiles(rows,file=>read('probe/'+file),{original,candidate});
  const costs=profiles[original].rows.map((baseline,i)=>({terrain:baseline.terrain,baselineMs:baseline.groupedMedianMs,
    candidateMs:profiles[candidate].rows[i].groupedMedianMs,ratio:profiles[candidate].rows[i].groupedMedianMs/baseline.groupedMedianMs}));
  return {scope:'Real v3 dry frozen core, corrected specular sky; not ordinary game FPS or complete glass/water acceptance',
    selfEqualBuffers,crossEqualBuffers,changes,profiles,costs,withinFivePercent:costs.every(c=>c.ratio<=1.05)};
}

async function pack(root,out){
  const read=name=>readFile(join(root,name)),summary=await verifySecondaryOriginFrame(read);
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
