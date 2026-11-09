import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
/** Preserve raw identities while deduplicating the exact references shared by
 * the failed broad-domain and accepted sampled-daylight qualification runs.
 */
export async function packFrameSkyEvidence(inputs, output) {
  assert.ok(isAbsolute(output) && Array.isArray(inputs) && inputs.length === 4);
  assert.deepEqual(inputs.map(x => x.label), ['radiance-all','phase-all','phase-day','phase-day-rotated']);
  assert.ok(inputs.every(x => isAbsolute(x.directory)));
  await mkdir(output); await mkdir(join(output,'blobs'));
  const blobs = new Map(), summary = [];
  for (const {label,directory} of inputs) {
    const raw = await readFile(join(directory,'report.json')), report = JSON.parse(raw);
    assert.equal(report.executionPassed,true); assert.deepEqual(report.errors,[]);
    assert.equal(report.afterDispose.resources,0);
    assert.equal(report.afterDispose.allocations,report.afterDispose.retirements);
    assert.equal(report.domainAccepted,label === 'phase-day' || label === 'phase-day-rotated');
    const artifacts = {};
    async function store(name, bytes) {
      const hash = sha(bytes);
      if (!blobs.has(hash)) {
        const stored = gzipSync(bytes,{level:9}), file = '../blobs/'+hash+'.gz';
        await writeFile(join(output,'blobs',hash+'.gz'),stored,{flag:'wx'});
        blobs.set(hash,{file,bytes:bytes.length,sha256:hash,compressed:true,storedBytes:stored.length,storedSha256:sha(stored)});
      }
      artifacts[name] = blobs.get(hash);
    }
    for (const [name,pin] of Object.entries(report.pins)) {
      assert.match(name,/^[a-zA-Z0-9_.-]+$/); const bytes = await readFile(join(directory,name));
      assert.equal(bytes.length,pin.bytes,name); assert.equal(sha(bytes),pin.sha256,name); await store(name,bytes);
    }
    await store('report.json',raw); await mkdir(join(output,label));
    await writeFile(join(output,label,'index.json'),JSON.stringify({schemaVersion:1,scope:report.scope,
      storage:'Exact raw identities, gzip storage deduplicated across four explicit runs.',artifacts},null,2),{flag:'wx'});
    summary.push({label,reportSha256:sha(raw),artifacts:Object.keys(artifacts).length,domainAccepted:report.domainAccepted});
  }
  const index = {schemaVersion:1,cases:summary,blobs:blobs.size,storedBytes:[...blobs.values()].reduce((n,b)=>n+b.storedBytes,0)};
  await writeFile(join(output,'index.json'),JSON.stringify(index,null,2),{flag:'wx'}); return index;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [base,output]=process.argv.slice(2);
  console.log(JSON.stringify(await packFrameSkyEvidence([
    {label:'radiance-all',directory:join(base,'frameskydomain-1/gpu')},
    {label:'phase-all',directory:join(base,'frameskyphase-1/gpu')},
    {label:'phase-day',directory:join(base,'frameskyday-1/gpu')},
    {label:'phase-day-rotated',directory:join(base,'frameskyrotated-1/gpu')},
  ],output)));
}
