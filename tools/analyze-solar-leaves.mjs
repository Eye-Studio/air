import {readFile,writeFile,stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {decodeSolarLeafWorkload,summarizeSolarLeafWorkload} from './candidates/solar-leaf-workload.mjs';
const [input,output,...extra]=process.argv.slice(2);
if(!input||extra.length)throw Error('Expected Solar leaf packet and optional report path');
const path=resolve(input),info=await stat(path);
if(info.size>128*1024*1024)throw Error('Packet byte budget');
const stored=await readFile(path);
const bytes=new Uint8Array(path.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:128*1024*1024}):stored);
const packet=await decodeSolarLeafWorkload(bytes);
const summary=summarizeSolarLeafWorkload({...packet.sections,manifest:packet.metadata.manifest});
const counts=summary.counts;
const active=counts.sky+counts.unshaded+counts.emissive+counts.shadedSurface;
const layouts=packet.metadata.manifest.layouts;
const offset=(type,name)=>layouts[type].members.find(item=>item.name===name).offset;
const view=new DataView(packet.sections.scratch.buffer,packet.sections.scratch.byteOffset,packet.sections.scratch.byteLength);
const hit=offset('SpecularCompactPixel','leaf')+offset('SpecularContinuationLeaf','hit');
const surfaceOwners={gravity:0,character:0,other:0};
summary.categories.forEach((category,index)=>{
 if(category!=='shadedSurface')return;
 const base=index*384+hit;
 const owner=view.getFloat32(base+offset('Hit','isGravityBody'),true)>.5?'gravity':
  view.getFloat32(base+offset('Hit','isCharacter'),true)>.5?'character':'other';
 surfaceOwners[owner]++;
});
const sha=data=>createHash('sha256').update(data).digest('hex');
const report={schema:1,packetSHA256:sha(bytes),bytes:bytes.length,capturePoint:packet.capturePoint,
 sourceRevision:packet.metadata.buildInfo?.revision??null,
 frameSerial:packet.metadata.frameSerial,tileIndex:packet.metadata.tileIndex,
 view:[packet.metadata.viewWidth,packet.metadata.viewHeight],
 tile:Array.from({length:4},(_,i)=>new DataView(packet.sections.tile.buffer,packet.sections.tile.byteOffset,16).getUint32(i*4,true)),
 sourceSHA256:Object.fromEntries(['prepare','expand','lighting','solar'].map(name=>[name,sha(packet.sections[name])])),
 counts,surfaceOwners,active,skyFractionOfActive:active?counts.sky/active:0,
 scope:summary.scope,limitation:'One captured tile, not whole-frame distribution or individual query cost. Other scene resources absent; not standalone Solar replay.'};
if(output)await writeFile(resolve(output),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
