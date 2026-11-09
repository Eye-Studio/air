import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createOpticalEvidenceReader} from '../tools/helpers/optical-evidence-reader.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const directory=new URL('../docs/evidence/native-forest-absence-20261108/',import.meta.url);
const archive=await createOpticalEvidenceReader(directory);
const load=name=>archive.readArtifact(name),sha=b=>createHash('sha256').update(b).digest('hex');
const raw=await load('report.json');
assert.equal(sha(raw),'e42db8e46356f8b331a4b72e7f509f663a98157b573d491e980b7e8d3d8ee880');
const report=JSON.parse(raw);

test('actual native forest executes reflections without a Glass owner and authenticates every artifact',async()=>{
 assert.equal(report.execution_passed,true);assert.equal(report.profile,'forest');
 assert.equal(report.backend,'Vulkan');assert.deepEqual(report.errors,[]);
 assert.equal(report.primary_transmission,false);assert.equal(report.glass_owner,false);
 assert.equal(report.width,640);assert.equal(report.height,400);
 assert.equal(report.ordinary_accepted,false);assert.equal(report.performance_accepted,false);
 assert.equal(report.total_graph_encodes,60);assert.equal(report.trunk_colliders,624);
 for(const [name,pin]of Object.entries(report.pins)){
  const data=await load(name);assert.equal(data.length,pin.bytes,name);assert.equal(sha(data),pin.sha256,name);
 }
 const source=await load('capture-source.rs.txt');
 const current=await readFile(new URL('../native/src/gfx/forest_capture_gpu_tests.rs',import.meta.url),'utf8');
 const barkUpload=`    let mut rigid=pollster::block_on(NativeRigid::from_rgba(&device,&queue,&forest.mesh,forest.palette_width,forest.palette_height,
        &forest.palette_rgba,[0.;3],if forest.palette_height > 1 { AtlasSampling::MipmappedRepeat }
        else { AtlasSampling::PaletteNearest })).unwrap();`;
 const paletteUpload=`    let mut rigid=pollster::block_on(NativeRigid::from_rgba(&device,&queue,&forest.mesh,8,1,
        &forest.palette_rgba,[0.;3],AtlasSampling::PaletteNearest)).unwrap();`;
 // Authenticate the old execution, not a new bark capture. No other drift allowed.
 const normalized=current.replaceAll('\r\n','\n');
 assert.equal(normalized.split(barkUpload).length,2,'Unreviewed native atlas upload');
 assert.equal(source.toString().replaceAll('\r\n','\n'),normalized.replace(barkUpload,paletteUpload));
});

test('all 21 actual frame, geometry and radiance artifacts retain exact pre-specialization bytes',async()=>{
 const oldRoot=new URL('../docs/evidence/native-forest-capture-20261108/',import.meta.url);
 const oldRaw=await readFile(new URL('report.json',oldRoot));
 assert.equal(sha(oldRaw),'54e803a837eb160bf0f2f7c7cf6c9b2a34e49c0d41d38786d897d05008803c5c');
 const old=JSON.parse(oldRaw);
 for(const key of ['width','height','backend','adapter','overrides','camera_world','body_center',
  'render_origin','settings_debug','jolt_settle_steps','trunk_colliders','ray_box_count'])
  assert.deepEqual(report[key],old[key],key);
 const names=Object.keys(old.pins).filter(n=>n.endsWith('.bin')&&!n.includes('timestamps'));
 assert.equal(names.length,21);
 for(const name of names){
  const before=await readFile(new URL(name,oldRoot));
  assert.equal(before.length,old.pins[name].bytes);assert.equal(sha(before),old.pins[name].sha256);
  assert.deepEqual(await load(name),before,name);
 }
});

test('executed trace, Direct, Specular and atomic shaders regenerate from shared absence factories',async()=>{
 const {ray,manifest}=await loadRayTransport('glass');
 const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,lineLighting:false};
 assert.equal((await load('trace.wgsl')).toString(),manifest.buildRayPassWGSL(ray,'trace',params));
 for(const [id,build,extra]of [['direct','buildDirectTransportWGSL',{proPrimarySkyMiss:true}],
  ['specular','buildSpecularTransportWGSL',{reliefDirectionalBounds:false,solarParentDirectionalBounds:false}]]){
  const graph=manifest[build](ray,{...params,...extra});
  for(const [name,code]of Object.entries(graph.files))assert.equal((await load(id+'-'+name)).toString(),code,name);
 }
 for(const id of ['atmosphere','output'])
  assert.equal((await load(id+'.wgsl')).toString(),manifest.buildRayPassWGSL(ray,id,params));
});

test('raw GPU timestamp cohorts are retained without claiming stationary cost or FPS',async()=>{
 for(const capture of report.captures){
  const timing=capture.gpu_timing,bytes=await load(timing.raw_timestamps_file);
  assert.equal(timing.sample_frames,16);assert.equal(timing.warmup_frames,4);assert.equal(bytes.length,256);
  const values=Array.from({length:16},(_,i)=>{
   const start=bytes.readBigUInt64LE(i*16),end=bytes.readBigUInt64LE(i*16+8);assert.ok(end>start);
   return Number(end-start)*timing.timestamp_period_ns/1e6;
  });
  assert.deepEqual(values,timing.gpu_ms);const sorted=values.toSorted((a,b)=>a-b);
  assert.equal(timing.median_ms,(sorted[7]+sorted[8])/2);assert.equal(timing.p95_ms,sorted[15]);
 }
});
