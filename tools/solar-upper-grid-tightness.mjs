import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createReliefGeographicBoxProducer} from '../engine/world/relief-geographic-boxes.mjs';
import {buildSolarBoxUpperGrid,solarProjectionAxes} from '../engine/world/solar-box-upper-grid.mjs';
import {buildAdaptiveSolarReliefBoxes} from '../engine/world/adaptive-solar-relief-boxes.mjs';
export function measureSolarUpperGridTightness(input,{geometry:requestedGeometry,sunDirection:requestedSun}={}){
if(!(input instanceof Uint8Array)||input.byteLength%4!==0)throw TypeError('F32 field bytes required');
const bytes=Uint8Array.from(input),packet=new Float32Array(bytes.buffer);
const geometry=requestedGeometry??{bodyRadius:6371000,bodyCenter:[0,-6371000,0],renderOrigin:[0,-3881517.9815081526,5864852.102939712]};
const sunDirection=requestedSun??[-.8783020973,.4694715738,.0904536322],axes=solarProjectionAxes(sunDirection),receivers=[];
for(const height of [350,375,400,450,600,1000])for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++){
  const lat=(23+y*.001)*Math.PI/180,lon=x*.001*Math.PI/180,r=geometry.bodyRadius+height;
  receivers.push({height,position:[r*Math.cos(lat)*Math.sin(lon),r*Math.sin(lat),r*Math.cos(lat)*Math.cos(lon)]
    .map((v,i)=>v+geometry.bodyCenter[i]-geometry.renderOrigin[i])});
}
const projected=receivers.map(r=>axes.map(axis=>r.position.reduce((s,v,i)=>s+v*axis[i],0)));
const receiverBounds=[0,1,2].map(i=>[Math.min(...projected.map(p=>p[i])),Math.max(...projected.map(p=>p[i]))]);
const domain={latitude:[22.5,23.5],longitude:[-.5,.5]},gridOptions={sunDirection,coordinateOrigin:geometry.renderOrigin,width:1024,height:1024,cellSize:8,minX:-4096,minY:-4096};
const variants=[];
for(const mode of ['world-boxes','projected-boxes','adaptive-projected']){
  const t=performance.now(),owner=createReliefGeographicBoxProducer(packet,{...geometry,...(mode==='world-boxes'?{}:{projectionAxes:axes})});
  const preparedMs=performance.now()-t,start=performance.now();
  const result=mode==='adaptive-projected'?buildAdaptiveSolarReliefBoxes(owner,{...domain,receiverBounds})
    :owner.build({...domain,rows:64,columns:64});
  const boxMs=performance.now()-start,gridStart=performance.now(),grid=buildSolarBoxUpperGrid({...gridOptions,boxes:result.boxes});
  const gridMs=performance.now()-gridStart,queries=receivers.map(r=>grid.query(r.position));
  variants.push({mode,preparedMs,boxMs,gridMs,boxes:result.boxes.length,visits:grid.visits,queries,
    counts:[350,375,400,450,600,1000].map(height=>({height,total:25,clear:queries.filter((q,i)=>receivers[i].height===height&&q.status==='clear-for-supplied-boxes').length}))});
}
return {geometry,sunDirection,domain,gridOptions,receiverBounds,receivers,variants,
  field:{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')},sourceCoverageCertified:false,gpuCertified:false,
  scope:'CPU prototype tightness only. Receivers are prescribed geographic samples, not actual GBuffer paths; no GPU performance or whole-world visibility proof.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [field,out]=process.argv.slice(2);await mkdir(out);
  const result=measureSolarUpperGridTightness(await readFile(field));
  await writeFile(join(out,'result.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result.variants.map(({queries,...row})=>row)));
}
