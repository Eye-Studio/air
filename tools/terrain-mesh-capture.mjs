import {createHash} from 'node:crypto';

export const TERRAIN_CAPTURE_MAX_BYTES=64*1024*1024;
const MAX_MANIFEST=4*1024*1024;
const FORMAT='air-terrain-mesh-capture-v1';
const streams=Object.freeze({positions:['f64',3,'mesh'],normals:['f32',3,'mesh'],uvs:['f32',2,'mesh'],
  indices:['u32',3,'mesh'],parameterCoordinates:['f64',2,'tile'],triangleErrorLimits:['f64',1,'tile']});
const types={f64:{ctor:Float64Array,size:8,get:'getFloat64',set:'setFloat64'},
  f32:{ctor:Float32Array,size:4,get:'getFloat32',set:'setFloat32'},u32:{ctor:Uint32Array,size:4,get:'getUint32',set:'setUint32'}};
const noClaims=['runtimeAdmitted','seamsAccepted','coverageAccepted','continuousAccepted','firstRootAccepted',
  'physicsAccepted','gpuCertified','fpsAccepted','ordinaryAccepted'];
const fail=message=>{throw RangeError('Terrain mesh capture: '+message);};
const require=(ok,message)=>{if(!ok)fail(message);};
export const terrainMeshSHA256=bytes=>createHash('sha256').update(bytes).digest('hex');
const shared=a=>typeof SharedArrayBuffer!=='undefined'&&a?.buffer instanceof SharedArrayBuffer;
const finiteVector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
function jsonCopy(value){
  let nodes=0,chars=0;
  function check(v,depth){
    require(++nodes<=200000&&depth<=32,'bounded JSON metadata');
    if(typeof v==='string'){chars+=v.length;require(v.length<=MAX_MANIFEST&&chars<=MAX_MANIFEST,'bounded metadata strings');return;}
    if(v===null||typeof v==='boolean')return;
    if(typeof v==='number'){require(Number.isFinite(v),'finite JSON number');return;}
    require(v&&typeof v==='object'&&(Array.isArray(v)||Object.getPrototypeOf(v)===Object.prototype
      ||Object.getPrototypeOf(v)===null),'plain JSON metadata');
    if(Array.isArray(v))require(Object.keys(v).length===v.length,'dense JSON arrays');
    for(const [key,x]of Object.entries(v)){
      chars+=key.length;require(key.length<=4096&&chars<=MAX_MANIFEST,'bounded metadata keys');check(x,depth+1);
    }
  }
  check(value,0);const text=JSON.stringify(value);require(Buffer.byteLength(text)<=MAX_MANIFEST,'metadata byte cap');
  return JSON.parse(text);
}
function frameValid(frame){
  require(finiteVector(frame?.anchor)&&Array.isArray(frame.axes)&&frame.axes.length===3
    &&frame.axes.every(finiteVector),'finite frame anchor/axes');
  const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)require(Math.abs(dot(frame.axes[i],frame.axes[j])-(i===j?1:0))<=1e-10,'orthonormal tile frame');
  const [a,b,c]=frame.axes,cross=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  require(dot(cross,c)>0,'right-handed tile frame');
}
function reportValid(report){
  require(report?.referenceOnly===true&&noClaims.every(k=>report[k]===false),'explicit false qualification flags');
  require(report.callAllocation==='remaining-equal'&&typeof report.allocation==='string'&&report.allocation.length>0,'pooled allocation identity');
  require(report.budget?.maxSampleCalls===250000&&report.budget.maxTriangles===32768
    &&report.perTileBudget?.maxTriangles===2048&&report.perTileBudget.maxRounds===8,'original global/per-tile budgets');
  require(Number.isSafeInteger(report.totalSampleCalls)&&report.totalSampleCalls>=0&&report.totalSampleCalls<=250000
    &&report.totalTriangleAllowanceCharged===32768,'global actual-call and reservation ledger');
  require(report.attempts===16&&report.partition?.columns===4&&report.partition.rows===4
    &&Array.isArray(report.rows)&&report.rows.length===16,'fixed partition receipt');
  require(typeof report.viewKey==='string'&&report.viewKey.length>0&&report.viewKey.length<=4096,'view identity');
  for(const k of ['archiveSHA256','packetSHA256','preparationFrameSHA256'])require(/^[0-9a-f]{64}$/.test(report[k]),k);
  require([3,4].includes(report.sourceVersion),'point source version');
  let calls=0,triangles=0,prepared=0;
  report.rows.forEach((row,index)=>{
    require(row.index===index&&row.row===Math.floor(index/4)&&row.column===index%4,'row identity');
    for(const axis of ['latitude','longitude'])require(Array.isArray(row[axis])&&row[axis].length===2
      &&row[axis].every(Number.isFinite)&&row[axis][0]<row[axis][1],'ordered geographic extent');
    require(Number.isSafeInteger(row.sampleCalls)&&row.sampleCalls>=0&&row.sampleCallAllowance===Math.floor((250000-calls)/(16-index))
      &&row.sourceCallsRemainingBefore===250000-calls&&row.sampleCalls<=row.sampleCallAllowance,'per-attempt call ledger');
    require(row.triangleAllowanceCharged===2048&&Number.isSafeInteger(row.outputTriangles)&&row.outputTriangles>=0&&row.outputTriangles<=2048,'triangle ledger');
    require(typeof row.successful==='boolean'&&(row.successful?row.outputTriangles>0:row.outputTriangles===0),'successful output ledger');
    calls+=row.sampleCalls;triangles+=row.outputTriangles;prepared+=Number(row.successful);
  });
  require(calls===report.totalSampleCalls&&triangles===report.outputTriangles&&prepared===report.preparedTiles,'receipt totals');
  require(triangles<=32768,'output triangle cap');
}

/** Schema/ownership checks, NOT source authenticity or current publication. */
export function validateTerrainMeshSet({tiles,report}){
  reportValid(report);
  require(Array.isArray(tiles)&&tiles.length<=16&&tiles.length===report.preparedTiles,'bounded tile set');
  const seen=new Set();let total=0;
  for(const entry of tiles){
    const {index,row,column,tile}=entry;
    require(Number.isInteger(index)&&index>=0&&index<16&&!seen.has(index)&&row===Math.floor(index/4)&&column===index%4,'unique tile identity');seen.add(index);
    const receipt=report.rows[index];require(receipt.successful&&entry.errorPolicyKey===report.viewKey,'prepared source/view receipt');
    require(tile&&tile.metadata?.referenceOnly===true&&tile.metadata.runtimeAdmitted===false
      &&(tile.metadata.gpuCertified===false||tile.metadata.gpuCertified===undefined)
      &&tile.metadata.interiorErrorCertified===false,'reference-only tile metadata');
    const n=tile.metadata.vertexCount,t=tile.metadata.triangleCount;
    require(Number.isSafeInteger(n)&&n>=3&&n<=65536&&Number.isSafeInteger(t)&&t>0&&t<=2048&&t===receipt.outputTriangles,'tile count limits');total+=t;
    frameValid(tile.frame);
    require(JSON.stringify(tile.frame)===JSON.stringify(receipt.tile?.frame)
      &&JSON.stringify(tile.metadata)===JSON.stringify(receipt.tile?.metadata),'captured frame/metadata agree with receipt');
    require(entry.validation?.aboveTarget===0&&entry.validation.samples===t*3
      &&JSON.stringify(entry.validation)===JSON.stringify(receipt.validation),'finite-sample validation receipt');
    for(const [name,[type,components,owner]]of Object.entries(streams)){
      const a=owner==='mesh'?tile.mesh?.[name]:tile[name],expected=(name==='indices'||name==='triangleErrorLimits'?t:n)*components;
      require(a instanceof types[type].ctor&&!shared(a)&&a.length===expected,'typed stream '+name);
      for(const v of a)require(Number.isFinite(v)&&(name!=='indices'||v<n),'finite/index stream '+name);
    }
    for(const v of tile.parameterCoordinates)require(v>=0&&v<=1,'unit parameter coordinate');
    for(const v of tile.triangleErrorLimits)require(v>=.05&&v<=1,'unchanged local error limits');
  }
  require(total===report.outputTriangles&&total<=32768,'captured triangle total');
}

export function encodeTerrainMeshes(input){
  validateTerrainMeshSet(input);
  const report=jsonCopy(input.report),descriptors=[];let size=0;
  for(const entry of input.tiles){
    const row=report.rows[entry.index],tile=entry.tile;
    const descriptor={index:entry.index,row:entry.row,column:entry.column,latitude:row.latitude,longitude:row.longitude,
      frame:jsonCopy(tile.frame),metadata:jsonCopy(tile.metadata),validation:jsonCopy(entry.validation),errorPolicyKey:entry.errorPolicyKey,streams:{}};
    for(const [name,[type,,owner]]of Object.entries(streams)){
      const a=owner==='mesh'?tile.mesh[name]:tile[name];size=Math.ceil(size/8)*8;
      const byteLength=a.length*types[type].size;
      descriptor.streams[name]={type,offset:size,length:a.length,byteLength};size+=byteLength;
      require(size<=TERRAIN_CAPTURE_MAX_BYTES,'geometry byte cap');
    }
    descriptors.push(descriptor);
  }
  const binary=new Uint8Array(size),view=new DataView(binary.buffer);
  descriptors.forEach((d,i)=>{
    for(const [name,s]of Object.entries(d.streams)){
      const a=streams[name][2]==='mesh'?input.tiles[i].tile.mesh[name]:input.tiles[i].tile[name],type=types[s.type];
      a.forEach((v,j)=>view[type.set](s.offset+j*type.size,v,true));
      s.sha256=terrainMeshSHA256(binary.subarray(s.offset,s.offset+s.byteLength));
    }
  });
  const manifest={format:FORMAT,byteOrder:'little-endian',binaryByteLength:size,binarySHA256:terrainMeshSHA256(binary),
    sourceAuthenticityProven:false,currentGenerationProven:false,report,tiles:descriptors};
  return {binary,manifest:freeze(jsonCopy(manifest))};
}

export function decodeTerrainMeshes(bytes,manifest){
  require(bytes instanceof Uint8Array&&!shared(bytes)&&bytes.byteLength<=TERRAIN_CAPTURE_MAX_BYTES,'bounded owned binary');
  const m=jsonCopy(manifest);
  require(m.format===FORMAT&&m.byteOrder==='little-endian'&&m.sourceAuthenticityProven===false
    &&m.currentGenerationProven===false,'format and provenance limits');
  require(m.binaryByteLength===bytes.byteLength&&m.binarySHA256===terrainMeshSHA256(bytes),'binary length/hash');
  require(Array.isArray(m.tiles)&&m.tiles.length<=16,'manifest tile cap');reportValid(m.report);
  const binary=Uint8Array.from(bytes),view=new DataView(binary.buffer),tiles=[];let cursor=0,totalTriangles=0;
  for(const d of m.tiles){
    require(Number.isInteger(d.metadata?.vertexCount)&&d.metadata.vertexCount>=3&&d.metadata.vertexCount<=65536
      &&Number.isInteger(d.metadata?.triangleCount)&&d.metadata.triangleCount>0&&d.metadata.triangleCount<=2048,'decoded counts');
    totalTriangles+=d.metadata.triangleCount;require(totalTriangles<=32768,'decoded total triangles');
    require(d&&d.streams&&Object.keys(d.streams).length===Object.keys(streams).length,'exact stream catalog');
    const tile={mesh:{},frame:d.frame,metadata:d.metadata};
    for(const [name,[expectedType,components,owner]]of Object.entries(streams)){
      const s=d.streams[name],type=types[expectedType],count=(name==='indices'||name==='triangleErrorLimits'?d.metadata.triangleCount:d.metadata.vertexCount)*components;
      const aligned=Math.ceil(cursor/8)*8;
      require(s&&s.type===expectedType&&Number.isSafeInteger(s.offset)&&s.offset===aligned&&s.length===count
        &&s.byteLength===count*type.size&&s.offset+s.byteLength<=binary.length,'offset/type/count/nonoverlap '+name);
      for(let i=cursor;i<aligned;i++)require(binary[i]===0,'zero alignment padding');
      require(s.sha256===terrainMeshSHA256(binary.subarray(s.offset,s.offset+s.byteLength)),'stream hash '+name);
      const a=new type.ctor(count);for(let i=0;i<count;i++)a[i]=view[type.get](s.offset+i*type.size,true);
      if(owner==='mesh')tile.mesh[name]=a;else tile[name]=a;cursor=s.offset+s.byteLength;
    }
    const row=m.report.rows[d.index];require(row&&JSON.stringify(d.latitude)===JSON.stringify(row.latitude)
      &&JSON.stringify(d.longitude)===JSON.stringify(row.longitude),'decoded extent/receipt');
    tiles.push({index:d.index,row:d.row,column:d.column,tile,validation:d.validation,errorPolicyKey:d.errorPolicyKey});
  }
  require(cursor===binary.byteLength,'no unclaimed trailing bytes');
  const output={tiles,report:m.report};validateTerrainMeshSet(output);
  freeze(m.report);tiles.forEach(entry=>{freeze(entry.tile.frame);freeze(entry.tile.metadata);freeze(entry.validation);Object.freeze(entry);});
  return {tiles:Object.freeze(tiles),report:m.report};
}
