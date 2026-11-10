import {createHistoricalRadiometricV2Provider} from '../tests/helpers/historical-radiometric-provider.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {useSecondaryPathAtmosphere} from '../shaders/webgpu/secondary-path-atmosphere.mjs';
import {assertGpuBufferEqual} from './helpers/gpu-buffer-equality.mjs';
import {canonicalWgslCapture} from './helpers/wgsl-capture-functions.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySecondaryPathEvidence(read){
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)){
    assert.match(name,/^[\w.-]+$/);const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const h=await loadRayTransport('glass'),range=h.builder.functionRange;
  const original=(await read('probe/original.wgsl')).toString(),corrected=(await read('probe/corrected.wgsl')).toString();
  const fingerprint=value=>sha(Buffer.from(JSON.stringify(canonicalWgslCapture(value,range))));
  assert.equal(fingerprint(corrected),fingerprint(useSecondaryPathAtmosphere(original,range)));
  assert.equal(range(original,'addPathAtmosphere').text,(await read('probe/canonical-add-path.wgsl')).toString());
  const graph=h.manifest.buildGlassTransportWGSL(createHistoricalRadiometricV2Provider(h.ray),
    {maxSpheres:32,worldGeometry:true,orbitalGeometry:true,primaryWater:false,cloudTransport:false});
  assert.equal(range(original,'continuationComposeStoredLeg').text,
    range(graph.files['glass-compose.wgsl'],'continuationComposeStoredLeg').text);
  const reference=(await read('probe/reference.wgsl')).toString();
  assert.equal(reference,original.replace('var actual=continuationComposeStoredLeg(0u,0u);',
    'var actual=color;\n if(u.flags.x>=0.0){actual=continuationComposeStoredLeg(0u,0u);}'));
  const cases=JSON.parse(await read('probe/cases.json'));
  assert.deepEqual(cases.map(c=>c.name),['finite-ground-from-orbit','reflection-sky-miss','finite-orbit-from-ground',
    'short-path-bypass','medium-off','skip-atmosphere','apply-off','reflection-gravity-exception']);
  const results=[];
  for(const c of cases){
    const frame=new Float32Array([1,.00465,c.air??1,1,1,0,0,0,0,1,0,36,0,6371000+c.camera,0,c.gravity??0,
      c.t,c.skip??0,c.apply??1,c.reflect??0,0,6371000+c.origin,0,c.path]);
    assertGpuBufferEqual(await read('probe/'+c.name+'-frame.bin'),Buffer.from(frame.buffer),c.name);
    frame.set(frame.slice(20,23),12);
    assertGpuBufferEqual(await read('probe/'+c.name+'-reference-frame.bin'),Buffer.from(frame.buffer),c.name+' reference');
    const current=await read('probe/'+c.name+'-corrected.bin'),old=await read('probe/'+c.name+'-original.bin');
    assert.equal(current.length,32);assert.equal(old.length,32);
    assertGpuBufferEqual(current,await read('probe/'+c.name+'-reference.bin'));
    for(let at=0;at<32;at+=4)assert.ok(Number.isFinite(current.readFloatLE(at))&&current.readFloatLE(at)>=0);
    const changed=!current.equals(old);assert.equal(changed,c.changed??false);
    if(c.t<0)assertGpuBufferEqual(current.subarray(0,16),current.subarray(16));
    results.push({name:c.name,changed});
  }
  assert.deepEqual(results,report.results);return {results,scope:report.scope};
}

async function pack(root,out){
  const read=name=>readFile(join(root,name)),summary=await verifySecondaryPathEvidence(read);
  const report=JSON.parse(await read('probe/report.json')),files={};
  for(const name of ['owner.json','probe/report.json',...Object.keys(report.pins).map(name=>'probe/'+name)])files[name]=await read(name);
  files['summary.json']=Buffer.from(JSON.stringify(summary));const archive=Buffer.from(zipSync(files,{level:9}));await mkdir(out);
  await writeFile(join(out,'gpu.zip'),archive,{flag:'wx'});
  await writeFile(join(out,'summary.json'),JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)},null,2),{flag:'wx'});
  console.log(JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)}));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,out]=process.argv.slice(2);assert.ok(root&&out);await pack(resolve(root),resolve(out));
}
