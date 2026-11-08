import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join,relative} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createOpticalEvidenceReader} from './helpers/optical-evidence-reader.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

/** Preserve raw capture identities, repack gzip and deduplicate prior authenticated
 * artifacts. Original capture storage hashes remain provenance, not archive pins. */
export async function pack([authored,downward,output]) {
  assert.ok([authored,downward,output].every(isAbsolute));await mkdir(output);await mkdir(join(output,'blobs'));
  const known=new Map(),baseRoot=fileURLToPath(new URL('../docs/evidence/',import.meta.url));
  for(const name of['optical-transport-aov-20261108','optical-hybrid-geometry-20261108/authored','optical-hybrid-geometry-20261108/downward']) {
    const root=join(baseRoot,name),reader=await createOpticalEvidenceReader(root);
    for(const [logical,pin]of Object.entries(reader.index.artifacts))if(!known.has(pin.sha256))known.set(pin.sha256,{reader,logical,pin,root});
  }
  const blobs=new Map(),reports=[];
  for(const [label,input]of[['authored',authored],['downward',downward]]) {
    const root=join(output,label);await mkdir(root);const rawReport=await readFile(join(input,'report.json')),report=JSON.parse(rawReport);
    assert.equal(report.executionPassed,true);assert.equal(report.cameraCase,label);assert.deepEqual(report.errors,[]);
    const artifacts={};let reused=0;
    async function store(name,raw) {
      const hash=sha(raw),existing=known.get(hash);
      if(existing) {
        assert.deepEqual(await existing.reader.readArtifact(existing.logical),raw);
        artifacts[name]={...existing.pin,file:relative(root,join(existing.root,existing.pin.file)).replaceAll('\\','/')};reused++;return;
      }
      if(!blobs.has(hash)) {
        const stored=gzipSync(raw,{level:9}),file=`../blobs/${hash}.gz`;
        await writeFile(join(root,file),stored,{flag:'wx'});blobs.set(hash,{file,compressed:true,bytes:raw.length,sha256:hash,storedBytes:stored.length,storedSha256:sha(stored)});
      }
      artifacts[name]=blobs.get(hash);
    }
    for(const [name,pin]of Object.entries(report.pins)) {
      assert.match(pin.file,/^[a-zA-Z0-9_.-]+$/);const stored=await readFile(join(input,pin.file));
      assert.equal(stored.length,pin.storedBytes);assert.equal(sha(stored),pin.storedSha256);
      const raw=pin.compressed?gunzipSync(stored,{maxOutputLength:64*1024**2}):stored;
      assert.equal(raw.length,pin.bytes);assert.equal(sha(raw),pin.sha256);await store(name,raw);
    }
    await store('report.json',rawReport);
    await writeFile(join(root,'index.json'),JSON.stringify({schemaVersion:1,scope:report.scope,storage:'Raw identities retained; original capture gzip storage repacked/deduplicated.',artifacts},null,2),{flag:'wx'});
    reports.push({label,artifacts:Object.keys(artifacts).length,reused});
  }
  return {reports,uniqueBlobs:blobs.size,storedBytes:[...blobs.values()].reduce((sum,p)=>sum+p.storedBytes,0)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await pack(process.argv.slice(2))));
