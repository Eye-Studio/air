import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {zipSync,unzipSync,strToU8} from 'three/examples/jsm/libs/fflate.module.js';

const MAX=64*1024*1024,FORMAT='conforming-relief-raster-evidence-v1';
const required=['owner.json','stdout.log','stderr.log',...['fixture.json','report.json','gpu-query.bin','positions.bin','indices.bin',
  'packet.bin','rays.bin','uniforms.bin','shift-0-hit.bin','shift-1-hit.bin','raster.wgsl','triangle.wgsl'].map(n=>'probe/'+n)];
const sha=b=>createHash('sha256').update(b).digest('hex');
const require=(ok,message)=>{if(!ok)throw RangeError('Conforming raster evidence: '+message);};
const frozen=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(frozen);Object.freeze(v);}return v;};
const flags=Object.freeze({fullFrameAccepted:false,ordinaryRenderAccepted:false,canonicalScalarAccepted:false,
  continuousAccepted:false,physicsAccepted:false,nativeParityAccepted:false,fpsAccepted:false,runtimeActivated:false});
const json=b=>JSON.parse(Buffer.from(b).toString('utf8'));
function buffer(bytes,name){require(bytes instanceof Uint8Array&&bytes.byteLength<=MAX,'bounded bytes '+name);return Buffer.from(bytes);}
function f32(bytes){require(bytes.length%4===0,'F32 byte alignment');const a=new Float64Array(bytes.length/4);for(let i=0;i<a.length;i++){
  a[i]=bytes.readFloatLE(i*4);require(Number.isFinite(a[i]),'finite F32 input');}return a;}
function boundedFiles(files){
  require(files&&typeof files==='object'&&Object.keys(files).length<=66,'bounded file catalog');let total=0;
  for(const [name,bytes]of Object.entries(files)){
    require(/^(?:owner\.json|stdout\.log|stderr\.log|probe\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:json|bin|wgsl))$/.test(name),'safe raw filename');
    require(bytes instanceof Uint8Array&&bytes.byteLength<=MAX,'file byte cap');total+=bytes.byteLength;require(total<=MAX,'aggregate raw byte cap');
  }
  required.forEach(n=>require(Object.hasOwn(files,n),'required raw file '+n));
}

/** Independent plane/Gram-barycentric brute oracle over saved render vertices.
 * No producer oracle, BVH traversal, source field, geometry restore or GPU call.
 */
export function createConformingReliefRasterReplay(files){
  boundedFiles(files);
  const raw=Object.fromEntries(Object.entries(files).map(([n,b])=>[n,buffer(b,n)]));
  const owner=json(raw['owner.json']),fixture=json(raw['probe/fixture.json']),report=json(raw['probe/report.json']);
  require(owner.passed===true&&owner.code===0&&owner.signal===null&&owner.deadlineExpired===false&&owner.killError===null
    &&Number.isInteger(owner.pid)&&owner.pid>0&&Number.isFinite(owner.elapsedMs)&&owner.elapsedMs>0,'terminal successful owner');
  require(raw['stderr.log'].length===0,'empty retained stderr');assert.deepEqual(json(raw['stdout.log']),report,'stdout/report mismatch');
  require(fixture.geometry==='conforming'&&report.geometry==='conforming'&&report.ownerMode==='paired'
    &&report.depthMode==='ray-plane'&&report.predicate==='ray-aligned'&&report.accepted===true,'isolated paired ray-plane route');
  require(report.domain?.scalarReplacementCertified===false,'no scalar replacement certification');
  assert.deepEqual(fixture.metadata,report.source);assert.deepEqual(fixture.frame,fixture.metadata.frame);
  const restoration=fixture.metadata.restoration,target=fixture.metadata.queryTarget;
  require(restoration?.status==='restored-geometry-reference-only'&&restoration.restorationSourceQueries===0
    &&restoration.restorationSolves===0&&restoration.restorationPreparationRuns===0&&restoration.restorationCensusRuns===0
    &&restoration.currentGenerationProven===false&&restoration.gpuCertified===false,'zero-query restoration provenance');
  for(const h of [restoration.fieldGeometrySHA256,restoration.fullStreamSHA256,...Object.values(restoration.inputHashes)])require(/^[0-9a-f]{64}$/.test(h),'retained geometry/input hash');
  require(target?.tile===8&&target.parameter?.[0]===.9375&&target.parameter[1]===0
    &&target.formerNeighborPair?.[0]===4&&target.formerNeighborPair[1]===8,'former worst seam target');
  const size=fixture.size,pixels=size*size,p=fixture.packet;
  require(size===65&&pixels===4225&&p?.triCount===4666&&p.nodeCount===p.triCount*2-1
    &&p.triangleOffset===p.nodeCount*8&&restoration.vertices===2398&&restoration.triangles===p.triCount,'bounded executed cohort');
  const positions=f32(raw['probe/positions.bin']),packet=f32(raw['probe/packet.bin']),rays=f32(raw['probe/rays.bin']),uniforms=f32(raw['probe/uniforms.bin']);
  require(p.normals&&Object.keys(p.normals).length===p.triCount*12,'captured query-normal input ABI');
  for(let i=0;i<p.triCount*12;i++)require(Number.isFinite(p.normals[i])&&Math.abs(p.normals[i])<=1.001,'finite query-normal input');
  require(positions.length===2398*3&&packet.length===p.triangleOffset+p.triCount*16&&rays.length===pixels*8&&uniforms.length===104,'exact input ABIs');
  const indexBytes=raw['probe/indices.bin'];require(indexBytes.length===p.triCount*12,'index ABI');
  const indices=new Uint32Array(p.triCount*3);for(let i=0;i<indices.length;i++){indices[i]=indexBytes.readUInt32LE(i*4);require(indices[i]<2398,'index range');}
  const leafIds=new Set();
  for(let i=0;i<p.nodeCount;i++){
    const base=i*8,escape=packet[base+3],triangle=packet[base+7];
    require(Number.isInteger(escape)&&escape>i&&escape<=p.nodeCount&&Number.isInteger(triangle)&&triangle>=-1&&triangle<p.triCount,'node escape/leaf ABI');
    for(let k=0;k<3;k++)require(packet[base+k]<=packet[base+4+k],'ordered node bounds');
    if(triangle>=0){require(escape===i+1&&!leafIds.has(triangle),'unique leaf');leafIds.add(triangle);
      for(let k=0;k<3;k++)for(let v=0;v<3;v++){const x=packet[p.triangleOffset+triangle*16+v*3+k];require(x>=packet[base+k]&&x<=packet[base+4+k],'leaf encloses triangle');}
    }else{
      const left=i+1,right=packet[left*8+3];require(left<p.nodeCount&&right<escape&&packet[right*8+3]===escape,'binary child escapes');
      for(const child of [left,right])for(let k=0;k<3;k++)require(packet[child*8+k]>=packet[base+k]&&packet[child*8+4+k]<=packet[base+4+k],'parent encloses children');
    }
  }
  require(packet[3]===p.nodeCount&&leafIds.size===p.triCount,'complete BVH topology');
  const triangles=new Float64Array(p.triCount*18);
  for(let i=0;i<p.triCount;i++){
    const at=i*18,ids=indices.subarray(i*3,i*3+3),q=p.triangleOffset+i*16;
    for(let v=0;v<3;v++)for(let k=0;k<3;k++)require(packet[q+v*3+k]===positions[ids[v]*3+k],'raster/query exact geometry agreement');
    const x=positions[ids[0]*3],y=positions[ids[0]*3+1],z=positions[ids[0]*3+2];
    const ax=positions[ids[1]*3]-x,ay=positions[ids[1]*3+1]-y,az=positions[ids[1]*3+2]-z;
    const bx=positions[ids[2]*3]-x,by=positions[ids[2]*3+1]-y,bz=positions[ids[2]*3+2]-z;
    const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx,d00=ax*ax+ay*ay+az*az,d01=ax*bx+ay*by+az*bz,d11=bx*bx+by*by+bz*bz;
    const gram=d00*d11-d01*d01;require(gram>0&&Number.isFinite(gram),'nondegenerate brute triangles');
    triangles.set([x,y,z,ax,ay,az,bx,by,bz,nx,ny,nz,d00,d01,d11,gram,0,0],at);
  }
  const expected=new Float64Array(pixels);
  for(let pixel=0;pixel<pixels;pixel++){
    const r=pixel*8,ox=rays[r],oy=rays[r+1],oz=rays[r+2],minimum=rays[r+3],dx=rays[r+4],dy=rays[r+5],dz=rays[r+6],maximum=rays[r+7];
    require(minimum>=.001&&maximum>minimum&&maximum<=1e9&&Math.abs(dx*dx+dy*dy+dz*dz-1)<.002,'valid metre ray');
    for(let k=0;k<3;k++)require(rays[r+k]===Math.fround(-uniforms[28+k]),'uniform/ray eye agreement');
    let best=maximum,hit=false;
    for(let t=0;t<triangles.length;t+=18){
      const denominator=triangles[t+9]*dx+triangles[t+10]*dy+triangles[t+11]*dz;
      if(Math.abs(denominator)<1e-7)continue;
      const distance=(triangles[t+9]*(triangles[t]-ox)+triangles[t+10]*(triangles[t+1]-oy)+triangles[t+11]*(triangles[t+2]-oz))/denominator;
      if(!(distance>minimum&&distance>.001&&distance<best))continue;
      const x=ox+distance*dx-triangles[t],y=oy+distance*dy-triangles[t+1],z=oz+distance*dz-triangles[t+2];
      const d20=x*triangles[t+3]+y*triangles[t+4]+z*triangles[t+5],d21=x*triangles[t+6]+y*triangles[t+7]+z*triangles[t+8];
      const u=(triangles[t+14]*d20-triangles[t+13]*d21)/triangles[t+15],v=(triangles[t+12]*d21-triangles[t+13]*d20)/triangles[t+15];
      if(u>=0&&v>=0&&u+v<=1){best=distance;hit=true;}
    }
    require(hit,'independent brute viewport coverage '+pixel);expected[pixel]=best;
  }
  const stride=Math.ceil(size*16/256)*256;
  return Object.freeze({verify({query=raw['probe/gpu-query.bin'],baseline=raw['probe/shift-0-hit.bin'],control=raw['probe/shift-1-hit.bin']}={}){
    query=buffer(query,'query');baseline=buffer(baseline,'baseline');control=buffer(control,'control');
    require(query.length===(pixels+3)*64&&baseline.length===stride*size&&control.length===stride*size,'raw readback ABIs');
    let maxQueryError=0,maxNodeVisits=0;
    for(let i=0;i<pixels;i++){
      const offset=i*64;for(let k=0;k<12;k++)require(Number.isFinite(query.readFloatLE(offset+k*4)),'finite query output');
      require(query.readFloatLE(offset+44)===1&&query.readUInt32LE(offset+60)===1,'query hit/write witness');
      const triangle=query.readFloatLE(offset+12),distance=query.readFloatLE(offset),visits=query.readUInt32LE(offset+48),tests=query.readUInt32LE(offset+52);
      require(Number.isInteger(triangle)&&triangle>=0&&triangle<p.triCount&&distance>rays[i*8+3]
        &&visits>0&&visits<=1024&&tests>0&&tests<=p.triCount&&query.readUInt32LE(offset+56)===0,'query triangle/work ABI');
      maxNodeVisits=Math.max(maxNodeVisits,visits);maxQueryError=Math.max(maxQueryError,Math.abs(distance-expected[i]));
    }
    for(let offset=pixels*64;offset<query.length;offset+=4)require(query.readUInt32LE(offset)===0xdeadbeef,'three tail canaries');
    require(maxQueryError<.0002,'independent GPU query/oracle 0.2mm gate');
    const records=[];
    for(const [shift,bytes]of [[0,baseline],[1,control]]){
      let min=Infinity,max=0,maxRasterQuery=0;
      for(let i=0;i<pixels;i++){
        const offset=Math.floor(i/size)*stride+i%size*16;
        for(let k=0;k<4;k++)require(Number.isFinite(bytes.readFloatLE(offset+k*4)),'finite raster output');
        const distance=bytes.readFloatLE(offset+12);require(distance>0,'full raster coverage');
        const error=Math.abs(distance-expected[i]);min=Math.min(min,error);max=Math.max(max,error);
        maxRasterQuery=Math.max(maxRasterQuery,Math.abs(distance-query.readFloatLE(i*64)));
      }
      require(shift?min>.5:max<.002,'unchanged raster 2mm/control gate');
      if(!shift)require(maxRasterQuery<.002,'raster/GPU-query 2mm agreement');
      const recorded=report.records[shift];require(recorded?.shiftMeters===shift&&recorded.pixels===pixels&&recorded.gatePassed===true,'recorded cohort/gate');
      require(Math.abs(recorded.minErrorMeters-min)<1e-8&&Math.abs(recorded.maxErrorMeters-max)<1e-8
        &&recorded.maxRasterGpuQueryError===maxRasterQuery,'independent/reported stats agreement (not gate tolerance)');
      records.push({shiftMeters:shift,pixels,minErrorMeters:min,maxErrorMeters:max,maxRasterGpuQueryError:maxRasterQuery});
    }
    require(report.gpuQuery.hits===pixels&&report.gpuQuery.tailCanaries===3&&report.gpuQuery.maxNodeVisits===maxNodeVisits
      &&Math.abs(report.gpuQuery.maxGpuQueryOracleError-maxQueryError)<1e-8,'reported query/canary statistics');
    return frozen({status:'independent-raw-replay-passed',pixels,triangles:p.triCount,vertices:positions.length/3,
      backend:'D3D12',maxGpuQueryOracleError:maxQueryError,maxNodeVisits,tailCanaries:3,records,
      sourceQueries:0,restoreRuns:0,preparationRuns:0,gpuRuns:0,...flags,
      scope:'Single saved paired ray-plane fixture; no ordinary/full-frame/canonical scalar qualification'});
  }});
}

export function readConformingReliefRasterEvidence(bytes){
  require(bytes instanceof Uint8Array&&bytes.byteLength<=MAX&&bytes.byteLength>=22,'archive compressed cap');
  // This repository bundles the older unzipSync without a filter API. Check
  // classic ZIP central/local headers BEFORE it can allocate expanded files.
  const zip=Buffer.from(bytes);let end=zip.length-22;
  while(end>=0&&zip.length-end<=65558&&zip.readUInt32LE(end)!==0x06054b50)end--;
  require(end>=0&&zip.length-end<=65558&&end+22+zip.readUInt16LE(end+20)===zip.length,'classic ZIP end record');
  const count=zip.readUInt16LE(end+10),start=zip.readUInt32LE(end+16),centralBytes=zip.readUInt32LE(end+12);
  require(zip.readUInt16LE(end+4)===0&&zip.readUInt16LE(end+6)===0&&zip.readUInt16LE(end+8)===count
    &&count>0&&count<=68&&start+centralBytes===end,'bounded single-disk non-ZIP64 directory');
  let cursor=start,total=0;const seen=new Set(),ranges=[],sizes=new Map();
  for(let i=0;i<count;i++){
    require(cursor>=0&&cursor+46<=end&&zip.readUInt32LE(cursor)===0x02014b50,'central header');
    const flags=zip.readUInt16LE(cursor+8),method=zip.readUInt16LE(cursor+10),compressed=zip.readUInt32LE(cursor+20),expanded=zip.readUInt32LE(cursor+24),
      nameLength=zip.readUInt16LE(cursor+28),extra=zip.readUInt16LE(cursor+30),comment=zip.readUInt16LE(cursor+32),local=zip.readUInt32LE(cursor+42);
    require((flags&~0x808)===0&&(method===0||method===8)&&compressed<=MAX&&expanded<=MAX&&zip.readUInt16LE(cursor+34)===0,
      'supported bounded unencrypted ZIP member');
    require(nameLength>0&&nameLength<=256&&cursor+46+nameLength+extra+comment<=end,'bounded central member name');
    const nameBytes=zip.subarray(cursor+46,cursor+46+nameLength),name=nameBytes.toString('utf8');
    require(name==='manifest.json'||name==='replay.json'||/^(?:owner\.json|stdout\.log|stderr\.log|probe\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:json|bin|wgsl))$/.test(name),'safe archive member');
    require(!seen.has(name),'unique archive member');seen.add(name);sizes.set(name,expanded);
    total+=expanded;require(total<=MAX,'archive expanded cap');
    require(local+30<=start&&zip.readUInt32LE(local)===0x04034b50&&zip.readUInt16LE(local+6)===flags
      &&zip.readUInt16LE(local+8)===method&&zip.readUInt16LE(local+26)===nameLength,'matching local header');
    const body=local+30+nameLength+zip.readUInt16LE(local+28);
    require(body+compressed<=start&&zip.subarray(local+30,local+30+nameLength).equals(nameBytes),'matching local name/body');
    if(!(flags&8))require(zip.readUInt32LE(local+18)===compressed&&zip.readUInt32LE(local+22)===expanded,'matching local sizes');
    ranges.push([local,body+compressed]);cursor+=46+nameLength+extra+comment;
  }
  require(cursor===end,'exact central directory size');ranges.sort((a,b)=>a[0]-b[0]);
  for(let i=1;i<ranges.length;i++)require(ranges[i-1][1]<=ranges[i][0],'nonoverlapping local members');
  const unzipped=unzipSync(bytes);require(Object.keys(unzipped).length===count,'exact inflated catalog');
  for(const [name,size]of sizes)require(unzipped[name]?.byteLength===size,'exact inflated member size');
  const manifest=json(unzipped['manifest.json']);require(manifest.format===FORMAT&&manifest.maxUncompressedBytes===MAX,'archive schema');
  const names=Object.keys(unzipped).filter(n=>n!=='manifest.json');require(Object.keys(manifest.files).length===names.length,'exact hash catalog');
  for(const n of names){const expected=manifest.files[n];require(expected&&expected.bytes===unzipped[n].length&&expected.sha256===sha(unzipped[n]),'archive file hash '+n);}
  const raw=Object.fromEntries(names.filter(n=>n!=='replay.json').map(n=>[n,Buffer.from(unzipped[n])]));boundedFiles(raw);
  assert.deepEqual(manifest.qualification,flags);
  const replay=json(unzipped['replay.json']);require(replay.status==='independent-raw-replay-passed'
    &&['sourceQueries','restoreRuns','preparationRuns','gpuRuns'].every(k=>replay[k]===0)
    &&Object.keys(flags).every(k=>replay[k]===false),'replay schema/qualification scope');
  return {files:raw,manifest,replay};
}

export function packConformingReliefRasterEvidence(directory,output){
  require(typeof directory==='string'&&typeof output==='string'&&!existsSync(output)&&statSync(dirname(resolve(output))).isDirectory(),'explicit NEW archive output');
  const files={},names=['owner.json','stdout.log','stderr.log',...readdirSync(join(directory,'probe')).sort().map(n=>'probe/'+n)];
  require(names.length<=66,'source file-count cap');let total=0;
  for(const name of names){
    const path=join(directory,name),stat=lstatSync(path);require(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=MAX,'regular bounded file '+name);
    total+=stat.size;require(total<=MAX,'aggregate source byte cap before read');
    files[name]=readFileSync(path);
  }
  boundedFiles(files);const replay=createConformingReliefRasterReplay(files).verify();
  files['replay.json']=strToU8(JSON.stringify(replay,null,2));
  const manifest={format:FORMAT,maxUncompressedBytes:MAX,qualification:flags,
    files:Object.fromEntries(Object.entries(files).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}]))};
  files['manifest.json']=strToU8(JSON.stringify(manifest,null,2));
  require(Object.values(files).reduce((s,b)=>s+b.length,0)<=MAX,'final archive expanded cap');
  const archive=zipSync(files,{level:9,mtime:new Date('2026-11-16T00:00:00Z')});require(archive.length<=MAX,'compressed archive cap');
  readConformingReliefRasterEvidence(archive);writeFileSync(output,archive,{flag:'wx'});
  return {sha256:sha(archive),bytes:archive.length,files:Object.keys(files).length,replay};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  console.log(JSON.stringify(packConformingReliefRasterEvidence(process.argv[2],process.argv[3])));
}
