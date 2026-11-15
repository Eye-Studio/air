import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {PNG} from 'pngjs';
import {buildViewLodRayFixture} from './helpers/view-lod-ray-fixture.mjs';
import {checkViewLodRaster} from './view-lod-raster-gpu.mjs';
const root=resolve(process.argv[2]),f=await buildViewLodRayFixture(),bytes=await readFile(join(root,'shift-0.bin'));
const frame=await readFile(join(root,'rays.bin'));if(!frame.equals(Buffer.from(f.input.buffer)))throw Error('Executed ray snapshot differs');
const {width,height}=f.metadata.view,stride=Math.ceil(width*16/256)*256,data=Buffer.alloc(width*height*4);let visible=0;
for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const p=y*stride+x*16,q=(y*width+x)*4,t=bytes.readFloatLE(p+12);data[q+3]=255;
  if(t>0){visible++;for(let k=0;k<3;k++)data[q+k]=Math.round((bytes.readFloatLE(p+k*4)*.5+.5)*220+20);}
  else{data[q]=15;data[q+1]=21;data[q+2]=28;}
}
await writeFile(join(root,'normal-coverage.png'),PNG.sync.write({width,height,data}),{flag:'wx'});
const report={...checkViewLodRaster(f,bytes,0),visiblePixels:visible,totalPixels:width*height,
  visualization:'Raw GPU normal/coverage false colour; not final lit scene or canonical image comparison.'};
await writeFile(join(root,'post-run-analysis.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report));
