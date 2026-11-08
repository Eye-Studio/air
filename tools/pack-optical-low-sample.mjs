import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute,relative} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createOpticalEvidenceReader} from './helpers/optical-evidence-reader.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function packOpticalLowSample(output,inputs){
  assert.ok(isAbsolute(output));await mkdir(output);await mkdir(join(output,'blobs'));
  const known=new Map(),blobs=new Map(),reports=[];
  let inputBytes=0,rawBytes=0,storedBytes=0,artifactCount=0;
  for(const path of ['planar-layer-images-qualified-20261108/authored','planar-layer-images-qualified-20261108/downward',
    'optical-low-sample-rejection-20261108/empirical-down','optical-low-sample-rejection-20261108/spatial-down']){
    const root=fileURLToPath(new URL(`../docs/evidence/${path}/`,import.meta.url));
    const reader=await createOpticalEvidenceReader(root);
    for(const [name,pin]of Object.entries(reader.index.artifacts))known.set(pin.sha256,{reader,name,pin,root});
  }
  for(const [label,input]of Object.entries(inputs)){
    assert.match(label,/^[a-z0-9-]+$/);assert.ok(isAbsolute(input));const root=join(output,label);await mkdir(root);
    const rawReport=await readFile(join(input,'report.json')),report=JSON.parse(rawReport),artifacts={};
    assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
    const store=async(name,raw)=>{
      const hash=sha(raw),prior=known.get(hash);
      if(prior){assert.deepEqual(await prior.reader.readArtifact(prior.name),raw);artifacts[name]={...prior.pin,file:relative(root,join(prior.root,prior.pin.file)).replaceAll('\\','/')};return;}
      if(!blobs.has(hash)){
        const stored=gzipSync(raw,{level:9}),file=`../blobs/${hash}.gz`;
        storedBytes+=stored.length;assert.ok(storedBytes<=128*1024**2,'Stored archive budget 128MiB');
        await writeFile(join(root,file),stored,{flag:'wx'});
        blobs.set(hash,{file,compressed:true,bytes:raw.length,sha256:hash,storedBytes:stored.length,storedSha256:sha(stored)});
      }
      artifacts[name]=blobs.get(hash);
    };
    for(const [name,pin]of Object.entries(report.pins)){
      artifactCount++;assert.ok(artifactCount<=2048,'Artifact count budget');
      assert.ok(Number.isSafeInteger(pin.storedBytes)&&pin.storedBytes>=0&&Number.isSafeInteger(pin.bytes)&&pin.bytes>=0);
      inputBytes+=pin.storedBytes;rawBytes+=pin.bytes;
      assert.ok(inputBytes<=256*1024**2&&rawBytes<=512*1024**2,'Capture input/raw retention budgets');
      assert.match(pin.file,/^[a-zA-Z0-9_.-]+$/);const stored=await readFile(join(input,pin.file));
      assert.equal(stored.length,pin.storedBytes);assert.equal(sha(stored),pin.storedSha256);
      const raw=pin.compressed?gunzipSync(stored,{maxOutputLength:64*1024**2}):stored;
      assert.equal(raw.length,pin.bytes);assert.equal(sha(raw),pin.sha256);await store(name,raw);
    }
    await store('report.json',rawReport);
    await writeFile(join(root,'index.json'),JSON.stringify({schemaVersion:1,scope:report.scope,
      storage:'Capture raw identities retained; original gzip storage pins are provenance, not repacked archive pins.',artifacts},null,2),{flag:'wx'});
    reports.push({label,artifacts:Object.keys(artifacts).length});
  }
  return {reports,uniqueBlobs:blobs.size,storedBytes:[...blobs.values()].reduce((s,x)=>s+x.storedBytes,0)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [output,...pairs]=process.argv.slice(2);const inputs=Object.fromEntries(pairs.map(pair=>{
    const split=pair.indexOf('=');assert.ok(split>0);return [pair.slice(0,split),pair.slice(split+1)];
  }));console.log(JSON.stringify(await packOpticalLowSample(output,inputs)));
}
