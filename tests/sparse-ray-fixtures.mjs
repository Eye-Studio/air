import { intersectSparseLiquidRay } from '../engine/water/sparse-liquid-ray-reference.mjs';
import { decodeSparsePublication, sparseLatticeCoord } from '../engine/water/sparse-publication.mjs';

/** Synthetic committed v3 fields, shared by browser GPU and Node fixture checks. */
export function packSparseRayFixture(tiles, {pitch=1,tileCells=2}={}) {
  const perTile=(tileCells+1)**3, tileCapacity=Math.max(1,tiles.length);
  const nodeCount=perTile*tiles.length, nodeCapacity=Math.max(1,nodeCount);
  const words=new Uint32Array(32+tileCapacity*4+nodeCapacity*4);
  const floats=new Float32Array(words.buffer), signed=new Int32Array(words.buffer);
  words.set([3,tiles.length,nodeCount,tiles.length?1:0]);
  floats[4]=Math.fround(pitch);floats[5]=1;
  words[6]=tileCells;words[7]=nodeCapacity;floats[8]=.5;
  words[10]=tileCapacity;words[11]=2**Math.ceil(Math.log2(tileCapacity));
  words[12]=nodeCount;floats[23]=1;
  const base=32+tileCapacity*4,n=tileCells+1;
  tiles.forEach((tile,t)=>{
    signed.set(tile.xyz,32+t*4);words[35+t*4]=t*perTile;
    for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
      const p=[x,y,z].map((v,k)=>sparseLatticeCoord(floats[4],tile.xyz[k],tileCells,v));
      floats[base+(t*perTile+(z*n+y)*n+x)*4]=tile.phi(...p);
    }
  });
  const status=new Uint32Array([0,nodeCount,tiles.length,nodeCount]);
  decodeSparsePublication(words,status);
  return {words,status};
}

export function createSparseRayFixtures() {
  const ray=(origin,direction,extra={})=>({origin,direction,tMin:0,tMax:10,...extra});
  const tile=(xyz,phi)=>({xyz,phi});
  const specifications=[
    {name:'singleton-tile-endpoint',pitch:.008,tileCells:8,
      tiles:[tile([0,0,-1],(_x,y)=>y-.05)],rays:[
        ray([-.09592899680137634,-.0049087852239608765,.05283999443054199],
          [.730819582939148,.4553490877151489,-.50848788022995],{tMax:.13126221299171448}),
      ]},
    {name:'empty',tiles:[],rays:[ray([-1,.25,.25],[1,0,0])]},
    {name:'plane-entry-exit',tiles:[tile([0,0,0],x=>x-.5)],rays:[
      ray([-1,.25,.25],[1,0,0]),ray([1.5,.25,.25],[-1,0,0]),
      ray([-1,3,.25],[1,0,0]),ray([0,0,.25],[1,1,0]),
      ray([-1,.25,.25],[1,0,0],{tMax:1.2})]},
    {name:'shared-face',tiles:[tile([0,0,0],x=>x-2),tile([1,0,0],x=>x-2)],rays:[
      ray([.25,.25,.25],[1,0,0]),ray([2,-1,.25],[0,1,0])]},
    {name:'separated-tiles',tiles:[tile([0,0,0],x=>x-.5),tile([2,0,0],x=>x-4.5)],rays:[
      ray([2.5,.25,.25],[1,0,0],{tMax:1.4}),ray([3.5,.25,.25],[1,0,0])]},
    {name:'cubic-three-roots',tiles:[tile([0,0,0],(x,y,z)=>(x-.25)*(y-.5)*(z-.75))],rays:[
      ray([0,0,0],[1,1,1]),ray([0,0,0],[1,1,1],{tMin:.3}),ray([0,0,0],[1,1,1],{tMin:.6})]},
    {name:'regular-tangent',tiles:[tile([0,0,0],(x,y,z)=>(x-.5)*(y-.5)+(z-.5))],rays:[ray([0,0,.5],[1,1,0])]},
    {name:'positive-lift',tiles:[tile([0,0,0],(x,y,z)=>(x-.5)*(y-.5)+(z-.5)+.001)],rays:[ray([0,0,.5],[1,1,0])]},
    {name:'translated-local',tiles:[tile([3,0,0],x=>x-6.5)],rays:[ray([5,.25,.25],[1,0,0])]},
    {name:'positive-boundary-start',tiles:[tile([0,0,0],(x,y)=>x-1.5+y)],rays:[
      ray([1,.25,.25],[1,0,0]),ray([1,.25,.25],[-1,0,0])]},
    {name:'nearest-hit-budget',tiles:[tile([0,0,0],x=>x-.5)],rays:[
      ray([0,.25,.25],[1,0,0],{maxWork:2})]},
    {name:'near-hit-before-uncertainty',tiles:[tile([0,0,0],(x,y)=>
      (x>=1&&y>=1)?(x-1.5)*(y-1.5)+2**-22:(x===0&&y===0)?-(.25+2**-22):0)],
      rays:[ray([0,0,.25],[1,1,0])]},
    {name:'tiny-pitch-outside',pitch:2**-60,tiles:[tile([0,0,0],()=>-1)],rays:[
      ray([1,0,0],[1,0,0])]},
  ];
  return specifications.map(spec=>{
    const field=packSparseRayFixture(spec.tiles,spec);
    // GPU inputs are f32; compare the actual packed ray, not its JS spelling.
    const rays=spec.rays.map(r=>({...r,origin:r.origin.map(Math.fround),direction:r.direction.map(Math.fround),
      tMin:Math.fround(r.tMin),tMax:Math.fround(r.tMax)}));
    return {name:spec.name,...field,rays,expected:rays.map(r=>intersectSparseLiquidRay(field.words,{status:field.status,...r})),
      samples:rays.map(r=>sampleSparseFixture(field,r.origin))};
  });
}

export function sampleSparseFixture(field,point) {
  const pub=decodeSparsePublication(field.words,field.status);
  const {tiles,floats,tileCount,tileCells,pitch,nodeBase,nodesPerTile}=pub;
  const n=tileCells+1;
  for(let t=0;t<tileCount;t++) {
    const axes=[0,1,2].map(k=>Array.from({length:n},(_,i)=>sparseLatticeCoord(pitch,tiles[32+t*4+k],tileCells,i)));
    if(axes.some((a,k)=>point[k]<a[0]||point[k]>a[tileCells]))continue;
    const cell=axes.map((a,k)=>{
      for(let i=0;i<tileCells;i++)if(point[k]<=a[i+1])return i;
      return tileCells-1;
    });
    const u=axes.map((a,k)=>(point[k]-a[cell[k]])/(a[cell[k]+1]-a[cell[k]]));
    let value=0;
    for(let i=0;i<8;i++) {
      const p=cell.map((v,k)=>v+((i>>k)&1));
      let weight=1;for(let k=0;k<3;k++)weight*=((i>>k)&1)?u[k]:1-u[k];
      value+=weight*floats[nodeBase+(t*nodesPerTile+(p[2]*n+p[1])*n+p[0])*4];
    }
    return {inDomain:true,value};
  }
  return {inDomain:false,value:-floats[5]};
}

export function createSparseRayControls() {
  const ray={origin:[0,.25,.25],direction:[1,0,0],tMin:0,tMax:10,maxWork:1};
  const field=packSparseRayFixture([{xyz:[0,0,0],phi:x=>x-.5}]);
  const miss={valid:false,exhausted:true,hit:false};
  const exhausted={name:'exhaustion-not-miss',...field,rays:[ray],expected:[miss],
    samples:[sampleSparseFixture(field,ray.origin)]};
  const broken=field.words.slice();broken[0]=2;
  const malformed={name:'malformed-header',words:broken,rays:[{...ray,maxWork:65536}],
    expected:[{...miss,exhausted:false}],samples:[{valid:false}]};
  const directory=packSparseRayFixture(Array.from({length:8},(_,i)=>({xyz:[i,0,0],phi:()=>-1})));
  const signed=new Int32Array(directory.words.buffer);signed[32+2*4]=3;signed[32+3*4]=2;
  const ordering={name:'malformed-unvisited-directory',words:directory.words,
    rays:[{...ray,origin:[4.25,.25,.25],maxWork:65536}],
    expected:[{...miss,exhausted:false}],samples:[{valid:false}]};
  return [exhausted,malformed,ordering];
}
