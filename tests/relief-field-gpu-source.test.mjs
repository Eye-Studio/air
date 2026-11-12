import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {reliefFieldGpuFixture,reliefFieldGpuShader,reliefFieldGpuLibrary} from '../tools/relief-field-gpu-probe.mjs';
import {reliefFieldBoundsWgsl} from '../shaders/webgpu/relief-field-bounds.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const original=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json'])),field=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']),canonical=p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
test('whole-field fixture keeps immutable original rays/controls and explicit matching four-sidecar bases',()=>{
  const fixture=reliefFieldGpuFixture(field,original),data=new Float32Array(fixture.input.buffer.slice(fixture.input.byteOffset,fixture.input.byteOffset+fixture.input.length)),bits=new Uint32Array(data.buffer),packet=new Uint32Array(fixture.packet.buffer.slice(fixture.packet.byteOffset,fixture.packet.byteOffset+fixture.packet.length));
  assert.equal(fixture.rows.length,2461);assert.equal(fixture.input.length,2461*96);
  let next=0;fixture.bases.forEach(base=>{assert.equal(base,next);assert.equal(packet[base],0x41484531);next+=packet[base+10];});assert.equal(next*4,fixture.packet.length);
  fixture.rows.forEach((c,i)=>{assert.deepEqual([...data.slice(i*24,i*24+3)],original[i].origin);assert.deepEqual([...data.slice(i*24+4,i*24+7)],original[i].direction);assert.deepEqual([...bits.slice(i*24+12,i*24+16)],fixture.bases);assert.ok(c.time.min<=c.t0&&c.t1<=c.time.max);});
  assert.deepEqual(fixture.rows.slice(-4).map(c=>c.name),['inside-control','outside-control','actor-blend','camera-correction']);
});
test('actual field evaluation uses both explicit transforms while bounds retain unknown and opaque/full policies',()=>{
  const shader=reliefFieldGpuShader(canonical,selector),window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
  assert.match(range(shader,'globalReliefField').text,/pointPairParentElision:exact-weight-one/);
  assert.match(range(shader,'pointHeightCoordinate').text,/pointHeightAngleFinite\(x, h\)/);
  assert.ok(range(shader,'airHeightPolynomialBounds'));assert.ok(range(shader,'airPointActorMaskBounds'));
  assert.match(reliefFieldBoundsWgsl,/all\(actor.weight==vec2f\(1.0\)\)&&all\(mask==vec2f\(0.0\)\)/);
  assert.match(reliefFieldBoundsWgsl,/if\(!airIvValid\(parent\)\)\{return airReliefUnknown\(\);\}/);
  assert.doesNotMatch(reliefFieldBoundsWgsl,/clamp\(/);assert.doesNotMatch(reliefFieldBoundsWgsl,/@group|@binding|@compute/);
});
test('bounds-only QA variant removes scalar reference callsites without changing the bound entry call',()=>{
  const shader=reliefFieldGpuShader(canonical,selector,{boundsOnly:true}),window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
  assert.ok(range(shader,'airReliefFieldBounds'));assert.throws(()=>range(shader,'globalReliefField'),/Expected one/);
  assert.doesNotMatch(range(shader,'qaReliefFieldMain').text,/\.actual|globalReliefField/);
  assert.match(range(shader,'qaReliefFieldMain').text,/airReliefFieldBounds\(c.ro.xyz,c.rd.xyz,c.time.xy,c.bases,512u\)/);
});

test('default and explicit false remain byte-exact against retained whole-field shader',()=>{
  const retained=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]);
  const originalShader=retained.blob(retained.archive.cases.field.files['probe/shader.wgsl']).toString();
  assert.equal(reliefFieldGpuShader(canonical,selector),originalShader);
  assert.equal(reliefFieldGpuShader(canonical,selector,{envelopeCover:false}),originalShader);
});

test('cover backend changes only two local range queries and prunes reachable DFS',()=>{
  const baseline=reliefFieldGpuShader(canonical,selector),cover=reliefFieldGpuShader(canonical,selector,{envelopeCover:true});
  const window={};vm.runInNewContext(selector,{window});const api=window.EngineWgslModuleSelector;
  assert.ok(api.functionRange(cover,'heightEnvelopeCover'));
  assert.throws(()=>api.functionRange(cover,'heightEnvelopeRect'),/Expected one/);
  for(const name of ['globalReliefField','airHeightPolynomialBounds','airReliefFieldBounds','qaReliefFieldMain'])
    assert.equal(api.functionRange(cover,name).text,api.functionRange(baseline,name).text,name);
  const library=reliefFieldGpuLibrary(canonical,selector,{envelopeCover:true});
  assert.equal((library.match(/heightEnvelopeCover\(base,rect\)\.xy/g)||[]).length,2);
  assert.doesNotMatch(library,/heightEnvelopeRect\(base,rect,budget\)\.xy/);
  assert.match(library,/@group\(1\) @binding\(0\) var<storage,read> heightEnvelopes/);
  const bounds=reliefFieldGpuShader(canonical,selector,{boundsOnly:true,envelopeCover:true});
  assert.throws(()=>api.functionRange(bounds,'heightEnvelopeRect'),/Expected one/);
});

test('malformed flags and mutated canonical source fail closed',()=>{
  for(const envelopeCover of [null,0,1,'true',[],{}]){
    assert.throws(()=>reliefFieldGpuLibrary(canonical,selector,{envelopeCover}),/boolean/);
    assert.throws(()=>reliefFieldGpuShader(canonical,selector,{envelopeCover}),/boolean/);
  }
  assert.throws(()=>reliefFieldGpuShader(canonical,selector,{boundsOnly:1,envelopeCover:true}),/boolean/);
  assert.throws(()=>reliefFieldGpuShader(canonical.replace('fn globalReliefField(','fn changedReliefField('),selector,{envelopeCover:true}));
});
