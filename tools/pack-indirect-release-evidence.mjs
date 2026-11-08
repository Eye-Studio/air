import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';

const sha=b=>createHash('sha256').update(b).digest('hex');
const namePattern=/^[a-zA-Z0-9_.-]+$/;

/** Preserve exact capture bytes and reuse identical already tracked evidence.
 * References are explicit flat receipt folders, never an arbitrary disk scan.
 */
export async function packIndirectReleaseEvidence({source,output,references=[],attachments={}}){
 const destination=resolve(output),evidenceRoot=resolve(destination,'..');
 assert.equal(relative(evidenceRoot,destination).split(/[\\/]/).length,1);
 const reportBytes=await readFile(join(source,'report.json')),report=JSON.parse(reportBytes);
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
 assert.equal(report.selectedSource?.cleanTracked,true);assert.match(report.selectedSource.revision,/^[a-f0-9]{40}$/);
 const reusable=new Map();
 for(const directory of references){
  const within=relative(evidenceRoot,resolve(directory));assert.ok(within&&!within.startsWith('..')&&!/^[A-Za-z]:/.test(within));
  for(const entry of await readdir(directory,{withFileTypes:true}))if(entry.isFile()){
   const file=join(directory,entry.name),bytes=await readFile(file),key=sha(bytes);
   if(!reusable.has(key))reusable.set(key,{file,bytes:bytes.length});
  }
 }
 const inputs=new Map();
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,namePattern);const bytes=await readFile(join(source,name));
  assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);inputs.set(name,bytes);
 }
 inputs.set('report.json',reportBytes);
 for(const [name,file]of Object.entries(attachments)){
  assert.match(name,namePattern);assert.ok(!inputs.has(name),'Duplicate attachment '+name);inputs.set(name,await readFile(file));
 }
 await mkdir(destination);
 const artifacts={};let copiedBytes=0,reusedBytes=0;
 for(const [name,bytes]of inputs){
  const hash=sha(bytes),existing=reusable.get(hash);let file;
  if(existing){assert.equal(existing.bytes,bytes.length);file=existing.file;reusedBytes+=bytes.length;}
  else{file=join(destination,name);await writeFile(file,bytes,{flag:'wx'});copiedBytes+=bytes.length;}
  const path=relative(evidenceRoot,resolve(file)).split('\\').join('/');assert.ok(!path.startsWith('..'));
  artifacts[name]={file:path,bytes:bytes.length,sha256:hash,reused:!!existing};
 }
 const index={schemaVersion:1,selectedRevision:report.selectedSource.revision,reportSha256:sha(reportBytes),
  artifacts,copiedBytes,reusedBytes,scope:'Authenticated selected-source GPU capture and explicit attachments; acceptance scope is retained in each receipt.'};
 await writeFile(join(destination,'index.json'),JSON.stringify(index,null,2),{flag:'wx'});return index;
}
