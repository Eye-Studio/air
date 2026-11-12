import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {verifyHeightEnvelopeCover} from './height-envelope-cover-evidence.mjs';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
const [input,failed,output,...extra]=process.argv.slice(2);assert.ok(input&&failed&&output&&!extra.length,'Expected SUCCESS FAILURE OUTPUT directories');
const files={},sha=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const [prefix,directory]of [['',input],['failed/',failed]]){
  const root=resolve(directory);
  for(const name of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])
    files[prefix+name]=await readFile(join(root,name));
}
const parent=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const field=parent.blob(parent.archive.cases.attribution.files['probe/global-relief.bin']);
const result=verifyHeightEnvelopeCover(name=>files[name],{field});
const failure=JSON.parse(files['failed/probe/report.json']);assert.equal(failure.passed,false);
assert.ok(JSON.parse(files['failed/probe/diagnostics.json']).some(m=>m.type==='error'&&m.message.includes('meta')));
for(const path of ['tools/height-envelope-cover-evidence.mjs','tools/pack-height-envelope-cover.mjs'])
  files['verifier/'+path]=await readFile(new URL('../'+path,import.meta.url));
const archive={parents:[],blobs:{},cases:{cover:{files:{}}}};
for(const [name,bytes]of Object.entries(files)){
  const hash=sha(bytes);archive.blobs[hash]={bytes:bytes.length,base64:bytes.toString('base64')};
  archive.cases.cover.files[name]={bytes:bytes.length,sha256:hash};
}
const bytes=gzipSync(JSON.stringify(archive),{level:9});
const manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],fieldArchiveSha256:parent.manifest.sha256,result};
const out=resolve(output);await mkdir(out);
await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});
await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
