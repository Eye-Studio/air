import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {reliefActorDiagnosticShader} from '../tools/relief-actor-diagnostic-source.mjs';
import {reliefCoordinateDiagnosticShader as build,checkCoordinateDiagnostic as check} from '../tools/relief-coordinate-diagnostic-source.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const canonical=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
const strip=s=>s.replace(/\/\* COORDINATE_DIAG_BEGIN \*\/[\s\S]*?\/\* COORDINATE_DIAG_END \*\//g,'');

test('stripping ALL inserted captures/reasons/initialization restores exact coordinate body',()=>{
  const original=reliefActorDiagnosticShader(canonical,selector),source=build(canonical,selector);
  const before=range(original,'airPointCoordinateBounds').text,after=range(source,'airPointCoordinateBounds').text;
  assert.equal(strip(after),before);
  assert.ok(after.indexOf('diagnosticIndex<6u')<after.indexOf('let bad='));
  for(let i=0;i<6;i++)assert.ok(after.includes('airCoordinateDiagValues['+i+'u]='));
  for(let i=1;i<=3;i++)assert.ok(after.includes('airCoordinateDiagReason='+i+'u;'));
});

test('entry computations stay exact; only output assignment/tag changes',()=>{
  const original=reliefActorDiagnosticShader(canonical,selector),source=build(canonical,selector);
  const before=range(original,'qaReliefFieldMain').text,after=range(source,'qaReliefFieldMain').text;
  assert.equal(after.slice(0,after.indexOf('  outputs[')),before.slice(0,before.indexOf('  outputs[')));
  assert.match(after,/coordinate.x,coordinate.y,vec4u\(0x434f4f52u,airCoordinateDiagReason,0u,0u\)/);
  assert.doesNotMatch(after,/\.actual/);
  for(const name of ['airIvPointAtan','airPointGridBounds','airPointActorMaskBounds'])
    assert.equal(range(source,name).text,range(original,name).text);
});

test('source/function drift fails closed',()=>{
  assert.throws(()=>build(canonical.replace('let q = position - frame.anchor.xyz;','let q = position;'),selector));
  const altered=selector+'\n{const api=window.EngineWgslModuleSelector;window.EngineWgslModuleSelector={...api,selectStageModuleSource:(...a)=>api.selectStageModuleSource(...a).replace("let longitude=airIvPointAtan(x,h);", "let longitude =airIvPointAtan(x,h);")};}';
  assert.throws(()=>build(canonical,altered),/Coordinate function drift/);
});

function rows(){
  const bytes=Buffer.alloc(4*240);
  for(let row=0;row<4;row++){
    const at=row*240;for(let k=0;k<8;k++){bytes.writeFloatLE(1,at+k*8);bytes.writeFloatLE(-1,at+k*8+4);}
    bytes.writeUInt32LE(0x434f4f52,at+64);bytes.writeUInt32LE(row,at+68);
    for(let k=80;k<240;k+=4)bytes.writeUInt32LE(0x7fc00000,at+k);
    if(row===0)for(let k=0;k<8;k++){bytes.writeFloatLE(-1,at+k*8);bytes.writeFloatLE(2,at+k*8+4);}
    if(row===2){bytes.writeFloatLE(-1,at);bytes.writeFloatLE(1,at+4);}
  }
  return bytes;
}
test('checker accepts mixed success/early/final reasons and counts invalid/cross-zero intervals',()=>{
  const result=check(rows(),4);assert.deepEqual(result.reasons,{0:1,1:1,2:1,3:1});
  assert.equal(result.invalid.h,2);assert.equal(result.crossZero.h,2);
  assert.equal(result.invalid.coordinateX,3);assert.equal(result.crossZero.coordinateX,1);
});

test('checker rejects false valid unavailable values, tags, reason and tail corruption',()=>{
  for(const mutate of [b=>b.writeUInt32LE(0,64),b=>b.writeUInt32LE(4,68),b=>b.writeUInt32LE(0,80),
    b=>{b.writeFloatLE(0,240);b.writeFloatLE(0,244);},b=>b.writeFloatLE(NaN,0)]){
    const bytes=rows();mutate(bytes);assert.throws(()=>check(bytes,4));
  }
  assert.throws(()=>check(rows().subarray(1),4));
});

test('latitude-input variant duplicates operands before latitude without changing original graph',()=>{
  const original=reliefActorDiagnosticShader(canonical,selector);
  const ordinary=build(canonical,selector),explicitFalse=build(canonical,selector,{latitudeInputs:false});
  assert.equal(explicitFalse,ordinary);
  const source=build(canonical,selector,{latitudeInputs:true});
  const coordinate=range(source,'airPointCoordinateBounds').text;
  assert.equal(strip(coordinate),range(original,'airPointCoordinateBounds').text);
  assert.ok(coordinate.indexOf('airCoordinateDiagValues[4u]=airIvSub(y,airIvMul(s,correction));')<coordinate.indexOf('let latitude='));
  assert.ok(coordinate.indexOf('airCoordinateDiagValues[5u]=airIvAdd(z,airIvMul(c,correction));')<coordinate.indexOf('let latitude='));
  assert.match(coordinate,/let latitude=airIvPointAtan\(airIvSub\(y,airIvMul\(s,correction\)\),airIvAdd\(z,airIvMul\(c,correction\)\)\);/);
  assert.doesNotMatch(coordinate,/airCoordinateDiagValues\[4u\]=cx|airCoordinateDiagValues\[5u\]=cy/);
  const result=check(rows(),4,{latitudeInputs:true});
  assert.ok(Object.hasOwn(result.invalid,'latitudeNumerator'));assert.ok(Object.hasOwn(result.crossZero,'latitudeDenominator'));
  assert.equal(Object.hasOwn(result.invalid,'cx'),false);
  for(const latitudeInputs of [null,0,1,'true',{}]){
    assert.throws(()=>build(canonical,selector,{latitudeInputs}),/boolean/);
    assert.throws(()=>check(rows(),4,{latitudeInputs}),/boolean/);
  }
});
