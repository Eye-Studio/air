import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createSpecularSignalExport,createSpecularNativeExport,packSpecularSignalExport} from '../shaders/webgpu/specular-signal-export.mjs';

const {manifest,ray}=await loadRayTransport('specular');
const graph=manifest.buildSpecularTransportWGSL(ray,{primaryWater:false,maxSpheres:32});
const exported=createSpecularSignalExport(graph.manifest);
const native=createSpecularNativeExport(graph.manifest);

test('full native bridge keeps original coarse source bytes and derives own-pixel fields',()=>{
  assert.equal(createHash('sha256').update(exported.code).digest('hex'),'ef2283a882e7913a2bd9619d1133e82c0a975c902a84208a0ad1e2f143819580');
  assert.equal(native.abi.storageTextureCount,8);
  assert.deepEqual(native.abi.nativeOffsets,{normal:112,distance:96,color:128,reflectivity:140,
    baseColor:192,mix:24,fade:20});
  assert.match(native.code,/var ownBaseWeight:texture_storage_2d<rgba32float,write>/);
  assert.match(native.code,/var primaryMaterial:texture_storage_2d<rgba32float,write>/);
  assert.doesNotMatch(native.code,/cellAdmission|traceScene|textureSample/);
  assert.match(native.code,/baseWeight\.a < 0\.0 \|\| baseWeight\.a > 1\.0/);
  assert.doesNotMatch(native.code,/0x7fc00000/);
  assert.match(native.code,/textureStore\(ownBaseWeight,full,vec4f\(0,0,0,2\)\)/);
  const drift=structuredClone(graph.manifest);
  drift.layouts.SpecularStageBase.members.find(m=>m.name==='baseColor').offset=380;
  assert.throws(()=>createSpecularNativeExport(drift));
});

test('signal offsets come from current real compact transport layout without mutation',()=>{
  const before=JSON.stringify(graph.manifest);
  assert.deepEqual(exported.abi,{recordBytes:384,uniformBytes:32,specularOffset:0,
    applyOffset:16,colorOffset:368,hitOffsets:{roughness:144,sphereId:176,emission:148,
      isCharacter:156,isGravityBody:152,isRing:160,isWater:164},entryPoint:'exportSpecularSignal',workgroupSize:[8,8,1]});
  assert.equal(JSON.stringify(graph.manifest),before);
  assert.match(exported.code,/records\[offset\+92u\]/);
  assert.match(exported.code,/record >= arrayLength\(&records\)\/96u/);
  assert.doesNotMatch(exported.code,/cellAdmission|traceScene|mixFactor|baseColor|textureSample/);
});

test('wet, untiled, wrong and drifted ABIs reject rather than reading wrong records',()=>{
  for(const patch of [{primaryWater:true},{recordType:'SpecularContinuationPixel'},
    {bytesPerPixel:1024},{tileABI:null},{layouts:{}}])
    assert.throws(()=>createSpecularSignalExport({...graph.manifest,...patch}));
  const drift=structuredClone(graph.manifest);
  drift.layouts.SpecularContinuationLeaf.members.find(m=>m.name==='color').offset=175;
  assert.throws(()=>createSpecularSignalExport(drift));
});

test('tile snapshots are local, immutable, little endian and bounded before packing',()=>{
  const options={tile:[3,1,4,2],viewSize:[7,3],nonce:0xfedcba98};
  const a=packSpecularSignalExport(options),b=packSpecularSignalExport(options);
  assert.notEqual(a.buffer,b.buffer);
  assert.deepEqual([...new Uint32Array(a.buffer)],[3,1,4,2,7,3,0xfedcba98,0]);
  for(const patch of [{tile:[0,0,0,1]},{tile:[5,0,3,1]},{tile:[0,0,,1]},
    {viewSize:[65536,1]},{viewSize:[1]},{nonce:0},{nonce:2**32},{nonce:1.5}])
    assert.throws(()=>packSpecularSignalExport({...options,...patch}));
});

test('actual Naga validates the small export shader',()=>{
  const exe=process.env.AIR_WGSL_VALIDATE||fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  for(const code of [exported.code,native.code]){
    const result=spawnSync(exe,[],{input:code,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr||result.stdout);
    assert.match(result.stdout,/PASS Naga/);
  }
});
