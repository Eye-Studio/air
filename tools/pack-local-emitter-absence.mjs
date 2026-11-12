import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
const [auditArg,compileArg,outArg]=process.argv.slice(2);
assert.ok(auditArg&&compileArg&&outArg,'Usage: <audit> <completed compile> <new output>');
const files={},blobs={},sha=b=>createHash('sha256').update(b).digest('hex');
async function collect(base,prefix,relative=''){
  for(const entry of await readdir(join(base,relative),{withFileTypes:true})){
    assert.ok(!entry.isSymbolicLink());const name=relative?relative+'/'+entry.name:entry.name;
    if(entry.isDirectory())await collect(base,prefix,name);
    else{assert.ok(entry.isFile());const b=await readFile(join(base,name)),key=sha(b);
      blobs[key]??={bytes:b.length,base64:b.toString('base64')};files[prefix+'/'+name]={sha256:key,bytes:b.length};}
  }
}
const audit=resolve(auditArg),compile=resolve(compileArg),out=resolve(outArg);
const owner=JSON.parse(await readFile(join(compile,'owner.json')));
assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
const inventory=JSON.parse(await readFile(join(audit,'report.json')));
const report=JSON.parse(await readFile(join(compile,'probe/report.json')));
assert.equal(report.passed,true);assert.equal(report.defaultActivated,false);assert.deepEqual(report.errors,[]);
assert.equal(inventory.records.length,8);assert.equal(report.records.length,3);
for(const row of inventory.records){
  assert.equal(row.nagaPassed,true);
  assert.equal(sha(await readFile(join(audit,row.name+'-original.wgsl'))),row.originalSha256);
  assert.equal(sha(await readFile(join(audit,row.name+'-absent.wgsl'))),row.absentSha256);
}
for(const row of report.records){
  assert.equal(sha(await readFile(join(compile,'probe',row.kind+'.wgsl'))),row.sha256);
  assert.ok(inventory.records.some(r=>!r.wet&&r.kind===row.kind&&r.absentSha256===row.sha256));
  assert.deepEqual(JSON.parse(await readFile(join(compile,'probe',row.kind+'-timing.json'))),row);
}
await collect(audit,'audit');await collect(compile,'compile');
const packed=gzipSync(Buffer.from(JSON.stringify({schema:1,parents:[],cases:{absence:{files}},blobs})),{level:9});
const manifest={schema:1,parents:[],sha256:sha(packed),bytes:packed.length,
  scope:'Eight Naga modules and three isolated pipeline API observations; no output, runtime activation, matched cold-start or FPS acceptance',
  defaultActivated:false,owner,records:report.records};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),packed,{flag:'wx'});
await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({bytes:packed.length,sha256:manifest.sha256}));
