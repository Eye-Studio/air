import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,dirname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {verifyWebRelease} from './verify-web-release.mjs';
import {replaceFile} from './replace-file.mjs';

/** Mirror only an exact, independently verified public release. Never removes
 * prior immutable assets; HTML and identity publish after their dependencies.
 */
export async function mirrorWebRelease({revision,evidenceDirectory}={}){
  if(typeof revision!=='string'||typeof evidenceDirectory!=='string'
    ||!/^[a-f0-9]{40}$/.test(revision)||!/^docs\/evidence\/[a-z0-9-]+$/.test(evidenceDirectory))
    throw TypeError('Exact revision and docs/evidence directory required');
  const root=fileURLToPath(new URL('../',import.meta.url)),origin='https://airengine.tech/',cache=new Map();
  async function fetcher(url,options){
    const key=String(url);
    if(!cache.has(key)){
      const response=await fetch(url,options);if(!response.ok)throw Error('Delivery fetch status '+response.status);
      const reader=response.body.getReader(),chunks=[];let size=0;
      try{for(;;){const {value,done}=await reader.read();if(done)break;
        size+=value.byteLength;if(size>32*1024*1024)throw Error('Delivery fetch budget');chunks.push(Buffer.from(value));}}
      finally{await reader.cancel();reader.releaseLock();}
      const headers=new Headers(response.headers);headers.delete('content-encoding');headers.set('content-length',String(size));
      cache.set(key,{bytes:Buffer.concat(chunks,size),headers});
    }
    const item=cache.get(key);return new Response(item.bytes,{headers:item.headers});
  }
  const publicReceipt=await verifyWebRelease(origin,revision,{fetcher});
  const files=[...publicReceipt.bundles.map(x=>[x.name,new URL(x.name,origin).href]),
    ...publicReceipt.assets.map(x=>[x.path,new URL(x.path,origin).href]),
    ['index.html',origin],['ground/index.html',origin+'ground/'],['build-info.json',origin+'build-info.json']];
  const out=resolve(root,evidenceDirectory);await mkdir(out,{recursive:true});
  await writeFile(out+'/public-delivery.json',JSON.stringify(publicReceipt,null,2)+'\n',{flag:'wx'});
  const dist=resolve(root,'dist'),copied=[];
  for(const [path,url]of files){
    const target=resolve(dist,path);if(!target.startsWith(dist+sep))throw Error('Delivery path outside dist');
    const bytes=cache.get(url)?.bytes;if(!bytes)throw Error('Unverified delivery bytes '+url);
    await mkdir(dirname(target),{recursive:true});const temporary=target+'.'+randomUUID()+'.tmp';
    await writeFile(temporary,bytes,{flag:'wx'});await replaceFile(temporary,target);
    copied.push({path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  await writeFile(out+'/copied-files.json',JSON.stringify({revision,files:copied},null,2)+'\n',{flag:'wx'});
  const localReceipt=await verifyWebRelease('https://192.168.2.80:4173/',revision);
  await writeFile(out+'/local-delivery.json',JSON.stringify(localReceipt,null,2)+'\n',{flag:'wx'});
  return{revision,files:copied.length,public:publicReceipt.address,local:localReceipt.address};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.length!==4)throw Error('Supply revision and evidence directory');
  console.log(JSON.stringify(await mirrorWebRelease({revision:process.argv[2],evidenceDirectory:process.argv[3]})));
}
