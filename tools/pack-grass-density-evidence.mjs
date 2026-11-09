import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createHash} from 'node:crypto';
export async function run([before,after,output]){
 assert.ok([before,after,output].every(isAbsolute));const files={};let total=0;
 for(const [dir,path]of [['before',before],['after',after]]){
  const index=JSON.parse(await readFile(join(path,'index.json'),'utf8'));
  for(const entry of await readdir(path,{withFileTypes:true})){
   assert.ok(entry.isFile());const name=entry.name;
   if(!(/\.json$|\.csv$|-timestamps\.bin$/.test(name)||name.startsWith('source-')||['near-hit.bin','near-before.bin','near.png'].includes(name)))continue;
   const bytes=await readFile(join(path,name));total+=bytes.length;assert.ok(total<100*1024*1024);
   if(name!=='index.json'){const pin=index.pins[name];assert.ok(pin,name);assert.equal(bytes.length,pin.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256);}
   files[dir+'/'+name]=bytes;
  }
 }
 const bytes=zipSync(files,{level:9});await mkdir(output,{recursive:true});await writeFile(join(output,'gpu.zip'),bytes,{flag:'wx'});
 return {bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),scope:'Raw near HDR/hit pair and compact complete pass timings/source/telemetry, not all fifteen image controls.'};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)console.log(JSON.stringify(await run(process.argv.slice(2))));
