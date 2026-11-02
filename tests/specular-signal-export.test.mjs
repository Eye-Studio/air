import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createSpecularSignalExport,packSpecularSignalExport} from '../shaders/webgpu/specular-signal-export.mjs';

const {manifest,ray}=await loadRayTransport('specular');
const graph=manifest.buildSpecularTransportWGSL(ray,{primaryWater:false,maxSpheres:32});
const exported=createSpecularSignalExport(graph.manifest);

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
  const result=spawnSync(exe,[],{input:exported.code,encoding:'utf8',timeout:30000,windowsHide:true});
  assert.ifError(result.error);assert.equal(result.status,0,result.stderr||result.stdout);
  assert.match(result.stdout,/PASS Naga/);
});
