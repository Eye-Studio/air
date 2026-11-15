import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
import {buildViewLodDenseFixture} from './helpers/view-lod-dense-fixture.mjs';
import {analyzeViewLodDense} from './helpers/view-lod-dense-analysis.mjs';
const root=resolve(process.argv[2]),f=await buildViewLodDenseFixture();
const out=resolve(process.argv[3]??root);await mkdir(out,{recursive:true});
const load=async(name,pin)=>{const b=await readFile(new URL('../docs/evidence/'+name,import.meta.url));assert.equal(createHash('sha256').update(b).digest('hex'),pin);return unzipSync(b);};
const r=await load('view-lod-raster-20261115.zip','9363148c15a6b63be3bea7ee2210b5053f855bb88cf1bf60135312cc19c86b2b');
const p=await load('view-lod-roots-20261115.zip','404b6cae8bcdbda97623b1e540042d45468b75db4857b67576ba1c54358a7ea3');
const bytes=await readFile(join(root,'actual.bin')),input=await readFile(join(root,'rays.bin'));
assert.ok(input.equals(Buffer.from(f.input.buffer)));assert.equal(await readFile(join(root,'source.wgsl'),'utf8'),f.source);
const raster=Buffer.from(r['probe/shift-0.bin']),report=analyzeViewLodDense(f,bytes,raster,Buffer.from(p['probe/actual.bin']));
await writeFile(join(out,'analysis.json'),JSON.stringify(report,null,2),{flag:'wx'});
const {width,height}=f.metadata.view,canonical=Buffer.alloc(f.count*4),difference=Buffer.alloc(f.count*4);
for(let i=0;i<f.count;i++){
  const at=i*32,q=i*4,status=bytes.readFloatLE(at+8),t=bytes.readFloatLE(at),r=raster.readFloatLE(i*16+12);
  canonical[q+3]=difference[q+3]=255;
  if(status===1)for(let k=0;k<3;k++)canonical[q+k]=Math.round((bytes.readFloatLE(at+16+k*4)*.5+.5)*220+20);
  else{canonical[q]=status===2?220:15;canonical[q+1]=21;canonical[q+2]=status===2?180:28;}
  if(status===1&&r>0){difference[q]=Math.min(255,Math.round(Math.abs(t-r)/3*255));difference[q+1]=30;}
  else if(r>0){difference[q]=255;difference[q+2]=255;}else difference[q+2]=status===1?80:10;
}
for(const[name,data]of [['canonical-normal',canonical],['depth-difference',difference]])
  await writeFile(join(out,name+'.png'),PNG.sync.write({width,height,data}),{flag:'wx'});
console.log(JSON.stringify(report));
