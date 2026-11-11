import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {verifyLocalShadowRhi} from './local-shadow-method-rhi-evidence.mjs';

const [input,output,matrix]=process.argv.slice(2),sha=b=>createHash('sha256').update(b).digest('hex');
if(!input||!output)throw Error('Usage: <capture directory> <evidence directory>');
const result=await verifyLocalShadowRhi(input);
const archive={parents:[],blobs:{},cases:{rhi:{files:{}}}};
for(const name of ['owner.json',...(await readdir(join(input,'probe'))).sort().map(n=>'probe/'+n)]) {
  const bytes=await readFile(join(input,name)),sha256=sha(bytes);
  archive.blobs[sha256]={bytes:bytes.length,base64:bytes.toString('base64')};
  archive.cases.rhi.files[name]={sha256,bytes:bytes.length};
}
if(matrix)for(const name of (await readdir(matrix)).sort()){
  const bytes=await readFile(join(matrix,name)),sha256=sha(bytes);
  archive.blobs[sha256]={bytes:bytes.length,base64:bytes.toString('base64')};
  archive.cases.rhi.files['naga/'+name]={sha256,bytes:bytes.length};
}
const bytes=gzipSync(JSON.stringify(archive),{level:9});
await mkdir(resolve(output),{recursive:true});
await writeFile(join(output,'capture.json.gz'),bytes,{flag:'wx'});
const manifest={sha256:sha(bytes),bytes:bytes.length,parents:[],result};
await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({sha256:manifest.sha256,bytes:manifest.bytes}));
