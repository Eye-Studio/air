import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,stat} from 'node:fs/promises';
import {resolve,join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const finite=Number.isFinite,f=Math.fround,MAX=64*1024*1024;
const hash=s=>assert.match(s,/^[a-f0-9]{64}$/);
export function decodeDepthHalf(bits){
  const sign=bits&0x8000?-1:1,e=(bits>>>10)&31,m=bits&1023;
  return e===31?(m?NaN:sign*Infinity):e===0?sign*m*2**-24:sign*(1024+m)*2**(e-25);
}

// Same fields and tests as rasterTerrainSeedAt -> rasterSeedValid. dot is
// modeled with ordered F32 multiply/add; this CPU diagnostic is not GPU proof.
export function validConformingRasterSeed(h,a,m){
  assert.ok([h,a,m].every(v=>Array.isArray(v)&&v.length===4));
  const norm=f(f(f(h[0]*h[0])+f(h[1]*h[1]))+f(h[2]*h[2]));
  return m[2]===129&&m[3]===-1&&h.every(finite)&&a.every(finite)&&m.every(finite)
    &&h[3]>f(.001)&&h[3]<=f(1e9)&&Math.abs(f(norm-1))<f(.001)
    &&a.slice(0,3).every(x=>x>=0)&&m[1]>=0&&m[1]<=1&&m[0]>=0&&m[0]<=1&&a[3]===0;
}

function meter(){return {count:0,min:null,max:null,maxAbsolute:0,sum:0,sumSquares:0};}
function add(s,x){s.count++;s.min=s.min===null?x:Math.min(s.min,x);s.max=s.max===null?x:Math.max(s.max,x);s.maxAbsolute=Math.max(s.maxAbsolute,Math.abs(x));s.sum+=x;s.sumSquares+=x*x;}
function finish(s){const {sum,sumSquares,...rest}=s;return {...rest,mean:s.count?sum/s.count:null,rms:s.count?Math.sqrt(sumSquares/s.count):null};}
function group(){return {pixels:0,seedCovered:0,seedUncovered:0,finalObjectWins:0,finalTerrain:0,objectNotStrictlyBeforeSeed:0,
  statusTransitions:{},flagTransitions:{},distance:meter(),normalVectorDifference:meter(),seedToFinalDistance:meter()};}
function record(g,c,b,s,covered){
  g.pixels++;g[covered?'seedCovered':'seedUncovered']++;
  const key=(c.h[3]<0?'negative-sentinel':'nonnegative')+' -> '+(b.h[3]<0?'negative-sentinel':'nonnegative');
  g.statusTransitions[key]=(g.statusTransitions[key]??0)+1;
  const flags=c.m[2]+' -> '+b.m[2];g.flagTransitions[flags]=(g.flagTransitions[flags]??0)+1;
  if(c.h[3]>=0&&b.h[3]>=0){add(g.distance,b.h[3]-c.h[3]);add(g.normalVectorDifference,Math.hypot(...b.h.slice(0,3).map((n,k)=>n-c.h[k])));}
  if(covered&&b.h[3]>=0){
    if(b.m[2]===1&&b.m[3]===-1)g.finalTerrain++;
    else {g.finalObjectWins++;if(!(b.h[3]<s.h[3]))g.objectNotStrictlyBeforeSeed++;}
    add(g.seedToFinalDistance,b.h[3]-s.h[3]);
  }
}
function done(g){return {...g,distance:finish(g.distance),normalVectorDifference:finish(g.normalVectorDifference),seedToFinalDistance:finish(g.seedToFinalDistance)};}

/** Pure CPU replay of supplied captured bytes, not authenticity/current-owner proof. */
export function analyzeConformingTerrainDepth({report,files}={}){
  assert.equal(report?.conformingTerrainDepth,true);assert.equal(report.conformingTerrain,true);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  const {width,height}=report.target;
  assert.ok([width,height].every(n=>Number.isInteger(n)&&n>0&&n<=4096));
  const row0=Math.ceil(width*16/256)*256,row2=Math.ceil(width*8/256)*256;
  assert.ok(3*(row0+2*row2)*height<=MAX,'Bounded raw analysis bytes');
  const used=new Set(),hashes={};
  function bytes(name,length){
    assert.equal(typeof name,'string');assert.equal(basename(name),name,'Flat capture filename');assert.ok(!used.has(name),'Unique capture file');used.add(name);
    const b=files?.[name];assert.ok(Buffer.isBuffer(b),'Capture bytes required: '+name);
    if(length!==undefined)assert.equal(b.length,length,'Exact bytes: '+name);assert.ok(b.length<=MAX);
    hashes[name]=sha(b);return b;
  }
  function json(name){return JSON.parse(bytes(name).toString('utf8'));}
  const identity=json('conforming-seed-identity.json');assert.deepEqual(identity,report.conformingSeedIdentity);
  assert.equal(identity.status,'conforming-seed-identity-matched');
  for(const key of ['packetSHA256','masked124FrameSHA256','pointFrameWordsSHA256','archiveSHA256'])hash(identity[key]);
  const packet=bytes('global-relief.bin');assert.ok(packet.length>=64&&packet.length%4===0);assert.equal(sha(packet),identity.packetSHA256);
  for(let at=0;at<packet.length;at+=4)assert.ok(finite(packet.readFloatLE(at)),'Finite source packet');
  assert.equal(packet.readFloatLE(0),4,'Composed v4 packet');
  const words=bytes('seeded-view-uniforms.bin',496),mask=Buffer.alloc(496);
  for(let k=0;k<124;k++)assert.ok(finite(words.readFloatLE(k*4)),'Finite actual frame');
  for(const k of [4,5,6,56,57,58,59,89])words.copy(mask,k*4,k*4,k*4+4);
  assert.equal(sha(mask),identity.masked124FrameSHA256);
  assert.ok(bytes('conforming-encoded-source-mask.bin',496).equals(mask));
  const at=k=>words.readFloatLE(k*4);
  assert.deepEqual(identity.preparationFrame,{cameraPosition:[at(4),at(5),at(6)],bodyCenter:[at(56),at(57),at(58)],cameraHeight:at(59),bodyRadius:at(89)});
  const d=packet.readFloatLE(60);assert.ok(Number.isInteger(d)&&d>=16&&(d+40)*4<=packet.length);
  const camera=packet.readFloatLE((d+37)*4);assert.ok(Number.isInteger(camera)&&camera>d&&(camera+40)*4<=packet.length);
  const point=Buffer.concat([packet.subarray((d+4)*4,(d+36)*4),packet.subarray((camera+4)*4,(camera+36)*4)]);
  assert.equal(sha(point),identity.pointFrameWordsSHA256);
  const input=json('input-settings.json'),fixture=json('fixture.json'),v=input.view;
  assert.deepEqual(v,identity.inputView);assert.deepEqual(fixture.origin,identity.renderOrigin);
  assert.deepEqual([v.renderOrigin.x,v.renderOrigin.y,v.renderOrigin.z],identity.renderOrigin);
  const xyz=p=>[p.x,p.y,p.z];
  assert.equal(v.width,width);assert.equal(v.height,height);assert.equal(v.resolutionWidth,width);assert.equal(v.resolutionHeight,height);
  assert.equal(createTerrainViewError({cameraPosition:xyz(v.camPos),forward:xyz(v.camForward),right:xyz(v.camRight),up:xyz(v.camUp),width,height,
    fov:input.frame.fov,pixels:.25,minimumMeters:.05,maximumMeters:1}).viewKey,identity.viewKey);
  assert.equal(at(7),f(input.frame.fov));assert.equal(at(10),0);assert.equal(at(107),0);
  for(const [offset,name]of [[4,'camPos'],[72,'camForward'],[76,'camRight'],[80,'camUp']])
    assert.deepEqual([at(offset),at(offset+1),at(offset+2)],xyz(v[name]).map(f));
  assert.ok(Array.isArray(report.primary)&&report.primary.length===2);
  const streams=[];
  for(const [i,role]of ['canonical','candidate'].entries()){
    const p=report.primary[i];assert.equal(p.role,role);assert.equal(p.width,width);assert.equal(p.height,height);
    assert.ok(Number.isSafeInteger(p.serial)&&p.serial>0&&Number.isSafeInteger(p.generation)&&p.generation>=0);
    assert.equal(p.hit0BytesPerRow,row0);assert.equal(p.hit1BytesPerRow,row2);assert.equal(p.hit2BytesPerRow,row2);
    assert.deepEqual(p.formats,{hit0:'rgba32float',hit1:'rgba16float',hit2:'rgba16float'});
    assert.deepEqual(json('primary-'+role+'-layout.json'),p);
    for(const key of ['serial','generation','width','height'])assert.equal(p.snapshot[key],p[key]);
    streams.push({h:bytes(p.files.hit0,row0*height),a:bytes(p.files.hit1,row2*height),m:bytes(p.files.hit2,row2*height)});
  }
  assert.ok(report.primary[1].serial>report.primary[0].serial);assert.equal(report.primary[0].generation,report.primary[1].generation);
  assert.deepEqual(json('seed-texture-layout.json'),report.seedTextures);assert.equal(report.seedTextures.length,3);
  const seed={};
  for(const [i,name]of ['hit','albedo','material'].entries()){
    const s=report.seedTextures[i],stride=i===0?row0:row2;
    assert.equal(s.name,name);assert.equal(s.format,i===0?'rgba32float':'rgba16float');assert.equal(s.width,width);assert.equal(s.height,height);
    assert.equal(s.bytesPerRow,stride);assert.equal(s.bytes,stride*height);
    assert.equal(s.serial,report.primary[1].serial);assert.equal(s.generation,report.primary[1].generation);
    seed[['h','a','m'][i]]=bytes(s.file,stride*height);
  }
  function pixel(stream,x,y){
    const h=Array.from({length:4},(_,k)=>stream.h.readFloatLE(y*row0+x*16+k*4));
    const half=b=>Array.from({length:4},(_,k)=>decodeDepthHalf(b.readUInt16LE(y*row2+x*8+k*2)));
    const a=half(stream.a),m=half(stream.m);assert.ok([...h,...a,...m].every(finite),'Finite pixel inputs');return {h,a,m};
  }
  const total=group(),coveredGroup=group(),fallbackGroup=group(),rows=[],negativeBoundaryRows=[];
  for(let y=0;y<height;y++){
    const row=group();let previous=null,boundary=false;
    for(let x=0;x<width;x++){
      const c=pixel(streams[0],x,y),b=pixel(streams[1],x,y),s=pixel(seed,x,y);
      for(const p of [c,b])assert.ok(Number.isInteger(p.m[2])&&p.m[2]>=0&&(p.m[2]&~95)===0,'Known primary half flags');
      const covered=validConformingRasterSeed(s.h,s.a,s.m);
      for(const g of [total,row,covered?coveredGroup:fallbackGroup])record(g,c,b,s,covered);
      const negative=c.h[3]<0;if(previous!==null&&previous!==negative)boundary=true;previous=negative;
    }
    if(boundary||row.statusTransitions['negative-sentinel -> negative-sentinel']||row.statusTransitions['negative-sentinel -> nonnegative'])negativeBoundaryRows.push(y);
    rows.push({y,...done(row)});
  }
  return {schema:1,status:'depth-diagnostics-only',width,height,identity,fileSHA256:hashes,total:done(total),
    seedCovered:done(coveredGroup),seedUncovered:done(fallbackGroup),rows,
    horizonRegionDiagnostic:{definition:'All rows containing canonical negative sentinels or horizontal sign transitions; not a geometric horizon or exclusion.',rows:negativeBoundaryRows},
    seedPredicateArithmetic:'Ordered F32 normal self-dot; CPU model, not universal compiler-equivalence proof.',
    coverageAccepted:false,qualityAccepted:false,physicalMissProven:false,continuousAccepted:false,ordinaryAccepted:false,performanceAccepted:false};
}

export async function analyzeConformingTerrainDepthDirectory(directory){
  const root=resolve(directory),files={},load=async name=>{
    assert.equal(basename(name),name);const info=await stat(join(root,name));assert.ok(info.isFile()&&info.size<=MAX);
    files[name]=await readFile(join(root,name));return files[name];
  };
  const report=JSON.parse(await load('report.json'));
  const names=['conforming-seed-identity.json','global-relief.bin','seeded-view-uniforms.bin','conforming-encoded-source-mask.bin',
    'input-settings.json','fixture.json','primary-canonical-layout.json','primary-candidate-layout.json','seed-texture-layout.json'];
  assert.ok(report.primary?.length===2&&report.seedTextures?.length===3);
  for(const p of report.primary)names.push(...Object.values(p.files));for(const p of report.seedTextures)names.push(p.file);
  for(const name of names)await load(name);
  return analyzeConformingTerrainDepth({report,files});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.ok(process.argv[2],'Probe directory required');const result=await analyzeConformingTerrainDepthDirectory(process.argv[2]);
  if(process.argv[3])await writeFile(resolve(process.argv[3]),JSON.stringify(result,null,2),{flag:'wx'});
  else console.log(JSON.stringify(result,null,2));
}
