import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createDiffuseSkyFieldConsumerWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {packSkyRadianceFieldInput} from '../rhi/webgpu-sky-radiance-input.mjs';

const root=new URL('../docs/evidence/sky-radiance-consumer-20261109/',import.meta.url);
const read=name=>readFile(new URL(name,root)),sha=b=>createHash('sha256').update(b).digest('hex');
const reportBytes=await read('report.json'),report=JSON.parse(reportBytes);
assert.equal(sha(reportBytes),'8bf5b72ed8528ffa20018b5d18c9511e060c29895009f691aa66b99acc42992c');

test('historical time-tick consumer receipt authenticates fallback/wrapper; not serial GPU requalification',async()=>{
 assert.equal(report.executionPassed,true);assert.equal(report.mode,'consumer');
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);const bytes=await read(name);
  assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 const h=await loadRayTransport('glass'),canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{...report.params,renderSampleTick:false});
 assert.equal((await read('canonical.wgsl')).toString(),canonical);
 const select=h.window.EngineWgslModuleSelector,actual=(await read('executed.wgsl')).toString();
 const generated=createDiffuseSkyFieldConsumerWGSL({canonical:canonical+'\n'+(await read('probe.wgsl')).toString(),
  selectStageModuleSource:select.selectStageModuleSource,entryPoint:'houseSkyMain'});
 assert.equal(select.functionRange(actual,'getDiffuseSkyColorAt').text,select.functionRange(generated,'getDiffuseSkyColorAt').text);
 assert.equal(select.functionRange(actual,'getDiffuseSkyColorAtExact').text,
  select.functionRange(canonical,'getDiffuseSkyColorAt').text.replace('fn getDiffuseSkyColorAt(', 'fn getDiffuseSkyColorAtExact('));
 for(const name of ['intersectBox','intersectSphere','integrateAtmosphereSegmentAt'])
  assert.equal(select.functionRange(actual,name).text,select.functionRange(canonical,name).text);
});

test('all unavailable and outside-domain consumer queries are byte-identical to dense transport',async()=>{
 const reference=await read('reference-results.bin');assert.equal(reference.length,3088*32);
 assert.deepEqual(reference.subarray(0,3072*32),await readFile(new URL('../docs/evidence/earth-house-sky-20261109/results.bin',import.meta.url)));
 assert.deepEqual(await read('consumer-unready-results.bin'),reference);
 assert.deepEqual(await read('consumer-outside-results.bin'),reference);
 const active=await read('results.bin');
 assert.deepEqual(active.subarray(1024*32,3072*32),reference.subarray(1024*32,3072*32));
 let lowerWitnesses=0;
 for(let i=3072;i<3088;i++){
  assert.deepEqual(active.subarray(i*32,i*32+32),reference.subarray(i*32,i*32+32));
  if([0,1,2].some(c=>reference.readFloatLE(i*32+16+c*4)>1e-8))lowerWitnesses++;
 }
 assert.equal(lowerWitnesses,16);assert.equal(report.consumerChecks.nonzeroLowerWitnesses,lowerWitnesses);
});

test('consumer immutable packets use current F64 render origin and explicit readiness',async()=>{
 const fixture=JSON.parse(await read('fixture.json')),descriptor=JSON.parse(report.ownerChecks.statusBeforeDispose.key);
 for(const control of ['active','unready','outside','atmosphere-off']){
  const origin=control==='outside'?fixture.renderOrigin.map((v,i)=>v+fixture.up[i]*1000):fixture.renderOrigin;
  const key=control==='active'?'consumer-config.bin':`consumer-${control}-config.bin`;
  const expected=packSkyRadianceFieldInput(descriptor,origin,.001,control!=='unready');
  assert.deepEqual(await read(key),Buffer.from(expected.buffer));
 }
 const off=await read('consumer-off-frame.bin');assert.equal(off.readFloatLE(46*4),0);
 const rows=await read('consumer-atmosphere-off-results.bin');
 for(let i=0;i<3088;i++)for(const c of [0,1,2,4,5,6])assert.equal(rows.readFloatLE(i*32+c*4),0);
 assert.equal(report.consumerChecks.statusAfterDispose.closed,true);
 assert.equal(report.consumerChecks.statusAfterDispose.liveTickets,0);
 assert.deepEqual(report.consumerChecks.statusAfterDispose.errors,[]);
 assert.equal(report.ownerChecks.statusAfterDispose.textureAllocations,4);
 assert.equal(report.ownerChecks.statusAfterDispose.textureRetirements,4);
});

test('only admitted anchor queries use the approximation and retain selected mean energy budget',async()=>{
 const fixture=JSON.parse(await read('fixture.json')),reference=await read('reference-results.bin'),active=await read('results.bin');
 const exact=[0,0,0],cached=[0,0,0];let differences=0;
 for(let i=0;i<1024;i++)for(let c=0;c<3;c++){
  const a=reference.readFloatLE(i*32+c*4),b=active.readFloatLE(i*32+c*4),w=fixture.rays[i].weight;
  exact[c]+=a*w;cached[c]+=b*w;if(a!==b)differences++;
 }
 assert.ok(differences>100,'Cache branch must be exercised, not exact fallback everywhere');
 for(let c=0;c<3;c++)assert.ok(Math.abs(exact[c]-cached[c])/exact[c]<.02);
 assert.equal((await read('consumer-config.bin')).readFloatLE(17*4),Math.fround(.001),
  'This receipt does not qualify a general room-sized spatial reuse radius');
});
