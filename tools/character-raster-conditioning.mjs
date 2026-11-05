const finite = values => values.every(Number.isFinite);
const normalize = v => { const n = Math.hypot(...v); return n > 0 ? v.map(x => x / n) : null; };
const edge = (a, b, x, y) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);

/** Continuous or explicitly quantized screen interpolation, not a hardware raster oracle. */
export function interpolateRasterTriangle(vertices, x, y, subpixelBits = null) {
  if (vertices?.length !== 3 || !Number.isFinite(x + y)
    || !(subpixelBits === null || Number.isInteger(subpixelBits) && subpixelBits >= 0 && subpixelBits <= 16)) {
    throw Error('Three finite projected vertices and valid quantization required');
  }
  const q = subpixelBits === null ? null : 2 ** subpixelBits;
  const v = vertices.map(p => {
    if (!finite([p.x,p.y,p.w,...p.world,...p.normal]) || p.w <= 0
      || p.world.length !== 3 || p.normal.length !== 3) throw Error('Invalid projected vertex');
    return { ...p, x: q ? Math.round(p.x * q) / q : p.x, y: q ? Math.round(p.y * q) / q : p.y };
  });
  const area = edge(v[0],v[1],v[2].x,v[2].y);
  if (area === 0) return null;
  const barycentric = [edge(v[1],v[2],x,y),edge(v[2],v[0],x,y),edge(v[0],v[1],x,y)].map(a => a / area);
  const divisor = barycentric.reduce((s,b,i) => s + b / v[i].w, 0);
  if (!(divisor > 0)) return null;
  const weights = barycentric.map((b,i) => b / v[i].w / divisor);
  const field = key => [0,1,2].map(k => weights.reduce((s,b,i) => s + b * v[i][key][k],0));
  const interpolatedNormal = field('normal'), normal = normalize(interpolatedNormal), world = field('world');
  if (!normal || !finite([...normal,...world])) return null;
  const longest = Math.max(...v.map((p,i) => Math.hypot(p.x-v[(i+1)%3].x,p.y-v[(i+1)%3].y)));
  return { barycentric, inside: barycentric.every(b => b >= 0), signedArea: area,
    minimumAltitudePixels: Math.abs(area)/longest, normal, normalMagnitude: Math.hypot(...interpolatedNormal), distance: Math.hypot(...world) };
}

export function projectCharacterVertices(positions, normals, model, { width, height, eye = 0, eyeCount = 1 }) {
  if (positions.length !== normals.length || positions.length % 3 || model.length !== 16
    || ![1,2].includes(eyeCount) || !Number.isInteger(eye) || eye < 0 || eye >= eyeCount
    || width <= 0 || height <= 0 || width % eyeCount) throw Error('Invalid projection inputs');
  const m = Float32Array.from(model), eyeWidth = width / eyeCount;
  m[12] -= eyeCount === 2 ? [-.032,.032][eye] : 0; m[13] -= .9;
  const transform = (values,i,w) => [0,1,2].map(k => m[k]*values[i]+m[4+k]*values[i+1]+m[8+k]*values[i+2]+m[12+k]*w);
  const f = Math.fround(1 / Math.tan(Math.PI / 6)), fx = Math.fround(f / (eyeWidth/height));
  return Array.from({length:positions.length/3},(_,index) => {
    const i=index*3,world=transform(positions,i,1),normal=normalize(transform(normals,i,0));
    if (!normal || !finite(world)) throw Error('Invalid source vertex');
    const w=-world[2];
    return { world,normal,w,x:eye*eyeWidth+(fx*world[0]/w*.5+.5)*eyeWidth,
      y:(f*world[1]/w*.5+.5)*height };
  });
}

function geometryBank(bank) {
  if (bank?.format !== 'rgba32float') throw Error('Raw geometry bank required');
  const bytes=Buffer.from(bank.base64,'base64');
  if(bytes.length !== 128*128*16) throw Error('Invalid geometry bank size');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  return p => Array.from({length:4},(_,k)=>view.getFloat32((p*4+k)*4,true));
}

/** Caller must first validate report/fixture integrity. No hardware ownership proof. */
export function diagnoseCharacterRasterConditioning(report, fixture) {
  if(report.width!==128||report.height!==128||report.vertices!==fixture.mesh.vertexCount) throw Error('Bound 128px authored report required');
  const rows=[];
  for(const row of report.rows.filter(r=>!r.control&&r.outputs?.length===3)) {
    const frame=fixture.cases.find(c=>c.name===row.name),readCpu=geometryBank(row.outputs[0][1]),readGpu=geometryBank(row.outputs[1][1]);
    if(!frame) throw Error('Missing authored pose');
    const bytes=Buffer.from(report.vertexBanks[row.vertexKey].base64,'base64');
    const words=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),count=fixture.mesh.vertexCount;
    const gpuPositions=Float32Array.from({length:count*3},(_,i)=>words.getFloat32(i*4,true));
    const gpuNormals=Float32Array.from({length:count*3},(_,i)=>words.getFloat32(count*12+i*4,true));
    const pixels=[];
    for(let p=0;p<128*128;p++) {
      const a=readCpu(p),b=readGpu(p);
      if(a[3]>0&&b[3]>0) {
        const normalError=Math.hypot(...a.slice(0,3).map((v,k)=>v-b[k])),distanceError=Math.abs(a[3]-b[3]);
        if(normalError>2e-4||distanceError>1e-4) pixels.push({x:p%128,y:Math.floor(p/128),cpu:a,gpu:b,normalError,distanceError,matches:[]});
      }
    }
    const eyeCount=row.layout==='stereo'?2:1;
    for(let eye=0;eye<eyeCount;eye++) {
      const selected=pixels.filter(p=>Math.floor(p.x/(128/eyeCount))===eye);
      if(!selected.length)continue;
      const cpu=projectCharacterVertices(frame.positions,frame.normals,frame.modelMatrix,{width:128,height:128,eyeCount,eye});
      const gpu=projectCharacterVertices(gpuPositions,gpuNormals,frame.modelMatrix,{width:128,height:128,eyeCount,eye});
      const indices=fixture.mesh.indices;
      for(let i=0;i<indices.length;i+=3) {
        const ids=[indices[i],indices[i+1],indices[i+2]],a=ids.map(j=>cpu[j]),b=ids.map(j=>gpu[j]);
        if(a.some(v=>v.w<=0))continue;
        const loX=Math.min(...a.map(v=>v.x),...b.map(v=>v.x))-.01,hiX=Math.max(...a.map(v=>v.x),...b.map(v=>v.x))+.01;
        const loY=Math.min(...a.map(v=>v.y),...b.map(v=>v.y))-.01,hiY=Math.max(...a.map(v=>v.y),...b.map(v=>v.y))+.01;
        for(const pixel of selected) {
          const x=pixel.x+.5,y=pixel.y+.5;
          if(x<loX||x>hiX||y<loY||y>hiY)continue;
          for(const bits of [null,8]) {
            const ca=interpolateRasterTriangle(a,x,y,bits),cb=interpolateRasterTriangle(b,x,y,bits);
            // Include edge-near alternatives; no culling/ownership claim is made.
            if(!ca||!cb||Math.min(...ca.barycentric,...cb.barycentric)<-.1)continue;
            const fit=(v,raw)=>({normal:Math.hypot(...v.normal.map((n,k)=>n-raw[k])),distance:Math.abs(v.distance-raw[3])});
            const cpuFit=fit(ca,pixel.cpu),gpuFit=fit(cb,pixel.gpu),score=cpuFit.normal+gpuFit.normal+cpuFit.distance+gpuFit.distance;
            pixel.matches.push({triangle:i/3,indices:ids,subpixelBits:bits,score,cpuFit,gpuFit,
              altitude:ca.minimumAltitudePixels,normalMagnitude:ca.normalMagnitude,insideCpu:ca.inside,insideGpu:cb.inside,
              predictedNormalDelta:Math.hypot(...ca.normal.map((n,k)=>n-cb.normal[k])),
              predictedDistanceDelta:Math.abs(ca.distance-cb.distance)});
          }
        }
      }
    }
    for(const pixel of pixels)pixel.matches.sort((a,b)=>a.score-b.score).splice(4);
    rows.push({layout:row.layout,name:row.name,pixels});
  }
  return {inputSha256:report.inputSha256,method:'Offline continuous / 8-bit screen-quantization hypothesis; not hardware primitive ownership',
    canonicalAccepted:false,performanceAccepted:false,rows};
}
