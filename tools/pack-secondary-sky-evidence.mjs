import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySecondarySkyEvidence(read){
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)){
    assert.match(name,/^[\w.-]+$/);const bytes=await read('probe/'+name);
    assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const h=await loadRayTransport('specular'),range=h.builder.functionRange;
  const old=(await read('probe/camera.wgsl')).toString(),actual=(await read('probe/origin.wgsl')).toString();
  const canonical=value=>{
    const functions=[...value.matchAll(/\bfn ([A-Za-z_]\w*)\(/g)].map(match=>({name:match[1],...range(value,match[1])}));
    let declarations=value;
    for(const fn of [...functions].sort((a,b)=>b.start-a.start))
      declarations=declarations.slice(0,fn.start)+declarations.slice(fn.end);
    return {functions:functions.map(({name,text})=>[name,text]).sort((a,b)=>a[0].localeCompare(b[0])),
      declarations:declarations.replace(/\s+/g,'')};
  };
  // The probe appends its entry after transformation; every function body and
  // every nonfunction declaration still has to match, independent of ordering.
  assert.deepEqual(canonical(actual),canonical(useSecondarySkyOrigins(old,range)));
  const ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  assert.equal(range(old,'getSkyColorInternal').text,range(ray.createRaySkyWGSL(),'getSkyColorInternal').text);
  assert.equal(range(old,'integrateAtmosphereSegment').text,range(ray.createRayAtmosphereWGSL(),'integrateAtmosphereSegment').text);
  const cases=JSON.parse(await read('probe/cases.json'));
  assert.deepEqual(cases.map(c=>c.name),['ground-from-orbit','orbit-from-ground','origin-clear-camera-boxed',
    'lens-glare-excluded','vacuum-lens-glare-excluded']);
  const results=[];
  for(const c of cases){
    const frame=await read('probe/'+c.name+'-frame.bin');assert.equal(frame.length,96);
    const reference=Buffer.from(frame);
    for(let i=0;i<3;i++)reference.writeFloatLE(c.origin[i],48+i*4);reference.writeFloatLE(0,68);
    assert.deepEqual(await read('probe/'+c.name+'-reference-frame.bin'),reference);
    const original=await read('probe/'+c.name+'-old.bin'),current=await read('probe/'+c.name+'-actual.bin');
    assert.equal(current.length,64*32*16);assert.deepEqual(current,await read('probe/'+c.name+'-expected.bin'));
    let changed=0;
    for(let i=0;i<current.length;i+=4){
      assert.ok(Number.isFinite(current.readFloatLE(i)));
      if(current.readUInt32LE(i)!==original.readUInt32LE(i))changed++;
    }
    assert.ok(changed>0);results.push({name:c.name,maxRelative:0,changed});
  }
  assert.deepEqual(results,report.results);
  return {results,scope:report.scope};
}

async function pack(root,out){
  const read=name=>readFile(join(root,name)),summary=await verifySecondarySkyEvidence(read);
  const report=JSON.parse(await read('probe/report.json')),files={};
  for(const name of ['owner.json','probe/report.json',...Object.keys(report.pins).map(name=>'probe/'+name)])files[name]=await read(name);
  files['summary.json']=Buffer.from(JSON.stringify(summary));
  const bytes=Buffer.from(zipSync(files,{level:9}));await mkdir(out);
  await writeFile(join(out,'gpu.zip'),bytes,{flag:'wx'});
  await writeFile(join(out,'summary.json'),JSON.stringify({...summary,archiveBytes:bytes.length,archiveSha256:sha(bytes)},null,2),{flag:'wx'});
  console.log(JSON.stringify({...summary,archiveBytes:bytes.length,archiveSha256:sha(bytes)}));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,out]=process.argv.slice(2);assert.ok(root&&out);await pack(resolve(root),resolve(out));
}
