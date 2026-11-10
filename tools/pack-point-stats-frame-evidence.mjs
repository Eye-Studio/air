import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeRegionalProfile} from './helpers/regional-profile.mjs';
import {appendPointLocalStatistics} from './research/point-local-statistics.mjs';
import {usePointLocalStatistics} from './research/point-local-statistics-source.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifyPointStatsFrame(read){
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.sourceCapability,'single-point-v3');assert.equal(report.width,512);assert.equal(report.height,320);
  for(const [name,pin]of Object.entries(report.pins)){
    const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const original='single-point-v3';
  const rows=JSON.parse(await read('probe/queued-profile.json'));assert.equal(rows.length,512);
  const variants=[...new Set(rows.map(row=>row.variant))];assert.equal(variants.length,2);assert.ok(variants.includes(original));
  const cached=variants.find(name=>name!==original);
  assert.ok([original+'-local-statistics',original+'-local-statistics-no-solar'].includes(cached));
  const preserveSolar=cached.endsWith('-no-solar');
  const h=await loadRayTransport('specular');
  const shaderKeys=Object.keys(report.pins).filter(key=>key.startsWith(original+'-')
    &&!key.startsWith(cached+'-')&&key.endsWith('.wgsl'));
  assert.ok(shaderKeys.length>=10);
  for(const key of shaderKeys){
    const label=key.slice((original+'-').length,-5);
    const baseline=(await read('probe/'+key)).toString();
    assert.equal((await read('probe/'+cached+'-'+label+'.wgsl')).toString(),
      preserveSolar&&label==='specularSolarLighting'?baseline:usePointLocalStatistics(baseline,h.builder.functionRange));
  }
  const bytes=await read('probe/scene-18.bin');
  const packet=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4),payload=appendPointLocalStatistics(packet);
  assert.deepEqual(JSON.parse(await read('probe/local-statistics-payload.json')),
    {logicalFloatCount:payload.logicalFloatCount,bytes:payload.bytes,gpuBytes:payload.gpuPacket.byteLength});
  let equalBuffers=0;
  for(const terrain of ['resident','relief-only'])for(const binding of [0,1,2,3,4,5,9]){
    const baseline=await read(`probe/${terrain}-${original}-0-${binding}.bin`);
    for(const variant of [original,cached]){
      for(let sample=0;sample<3;sample++){
        assert.deepEqual(await read(`probe/${terrain}-${variant}-${sample}-${binding}.bin`),baseline);equalBuffers++;
      }
      assert.deepEqual(await read(`probe/queued-final-${terrain}-${variant}-${binding}.bin`),baseline);equalBuffers++;
    }
  }
  const profiles={};
  for(const variant of [original,cached]){
    const selected=rows.filter(row=>row.variant===variant);assert.equal(selected.length,256);
    const names=new Map();
    const canonical=selected.map(row=>{
      const file=`queued-profile-${row.terrain}-${row.sample}-${row.profile?'stages':'grouped'}.bin`;
      assert.equal(row.file,`queued-profile-${row.terrain}-${row.sample}-${variant}-${row.profile?'stages':'grouped'}.bin`);
      assert.ok(!names.has(file));names.set(file,row.file);return {...row,file};
    });
    profiles[variant]=await summarizeRegionalProfile(canonical,file=>read('probe/'+names.get(file)),
      {samples:64,warmup:16,prefix:'queued-profile'});
  }
  const comparisons=profiles[original].rows.map((baseline,i)=>{
    const candidate=profiles[cached].rows[i];assert.equal(candidate.terrain,baseline.terrain);
    return {terrain:baseline.terrain,baselineMs:baseline.groupedMedianMs,candidateMs:candidate.groupedMedianMs,
      reduction:1-candidate.groupedMedianMs/baseline.groupedMedianMs};
  });
  return {scope:'Matched frozen original/cached core; not ordinary game FPS or runtime admission',
    equalBuffers,addedGpuBytes:payload.bytes-bytes.length,profiles,comparisons,
    usefulReduction:comparisons.every(row=>row.reduction>=.05)};
}

async function pack(root,destination){
  const read=name=>readFile(join(root,name)),summary=await verifyPointStatsFrame(read);
  const report=JSON.parse(await read('probe/report.json')),entries={},blobs={};
  for(const name of ['owner.json','probe/report.json',...Object.keys(report.pins).map(name=>'probe/'+name)]){
    const bytes=await read(name),hash=sha(bytes);entries[name]={bytes:bytes.length,sha256:hash};blobs['blobs/'+hash]=bytes;
  }
  for(const name of ['tools/research/point-local-statistics.mjs','tools/research/point-local-statistics-source.mjs']){
    const bytes=await readFile(new URL('../'+name,import.meta.url)),hash=sha(bytes);
    entries['verified-source/'+name]={bytes:bytes.length,sha256:hash};blobs['blobs/'+hash]=bytes;
  }
  blobs['index.json']=Buffer.from(JSON.stringify({entries}));blobs['summary.json']=Buffer.from(JSON.stringify(summary));
  const archive=Buffer.from(zipSync(blobs,{level:9}));await mkdir(destination);
  await writeFile(join(destination,'qualification.zip'),archive,{flag:'wx'});
  await writeFile(join(destination,'summary.json'),JSON.stringify({...summary,archiveBytes:archive.length,
    archiveSha256:sha(archive)},null,2),{flag:'wx'});
  console.log(JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)}));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,destination]=process.argv.slice(2);assert.ok(root&&destination);
  await pack(resolve(root),resolve(destination));
}
