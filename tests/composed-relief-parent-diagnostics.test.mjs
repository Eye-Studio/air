import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';

const packet=()=>Float32Array.from([1,1,2,2,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0,0]);
const args={cameraPosition:[0,0,0],bodyCenter:[0,0,-6371000],bodyRadius:6371000,
  cameraHeight:0,origin:[0,0,0],direction:[1,0,0],t0:0,t1:100};
const reason='Parent coordinates unknown: Parent direction requires positive normal Z and fixed normal X/Y signs';
const plain={status:'unknown',reason,gpuCertified:false};

test('default and explicit opt-out preserve exact existing unknown shape',()=>{
  for(const options of [{},{parentDiagnostics:false}]){
    const result=buildComposedReliefEnvelope(packet(),options).querySegment(args);
    assert.deepEqual(result,plain);assert.ok(Object.isFrozen(result));
  }
  for(const parentDiagnostics of [null,0,1,'true',{},[]])
    assert.throws(()=>buildComposedReliefEnvelope(packet(),{parentDiagnostics}),/diagnostics policy/);
});

test('real coordinate failure exposes only deeply frozen finite bounded diagnostic snapshots',()=>{
  const model=buildComposedReliefEnvelope(packet(),{parentDiagnostics:true});
  const input=structuredClone(args),result=model.querySegment(input),d=result.parentDiagnostic;
  assert.deepEqual({...result,parentDiagnostic:undefined},{...plain,parentDiagnostic:undefined});
  assert.deepEqual(Object.keys(d).sort(),['directionBounds','failedAxes']);
  assert.equal(d.directionBounds.length,3);assert.ok(d.failedAxes.length>0&&d.failedAxes.length<=3);
  assert.ok(Object.isFrozen(d)&&Object.isFrozen(d.directionBounds)&&Object.isFrozen(d.failedAxes));
  for(const b of d.directionBounds){assert.ok(Object.isFrozen(b));assert.ok(Number.isFinite(b.min)&&Number.isFinite(b.max)&&b.min<=b.max);}
  const snapshot=JSON.stringify(result);input.direction.fill(0);model.querySegment(args);
  assert.equal(JSON.stringify(result),snapshot);
  assert.throws(()=>{d.directionBounds[0].min=Infinity;});
  assert.throws(()=>d.failedAxes.push('fixedX'));
});

// Substitute only the coordinate port to test malformed upstream diagnostics.
// All height/radial paths remain the actual modules; no GPU or sampler is used.
async function coordinatePort(){
  const url=new URL('../engine/world/composed-relief-envelope.mjs',import.meta.url);
  const port={calls:0,coordinates:null},key='__parentDiagnosticTestPort';
  globalThis[key]=port;
  let source=await readFile(url,'utf8');
  source=source.replace("import {boundParentRayCoordinates} from './parent-ray-coordinate-envelope.mjs';",
    `const port=globalThis.${key}; const boundParentRayCoordinates=()=>{port.calls++;return port.coordinates;};`);
  source=source.replace(/from '(\.\/[^']+)'/g,(_,path)=>`from '${new URL(path,url).href}'`);
  try{return {port,build:(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).buildComposedReliefEnvelope};}
  finally{delete globalThis[key];}
}

test('copies upstream fields once, rejects malformed diagnostics without changing unknown',async()=>{
  const {port,build}=await coordinatePort();
  const model=build(packet(),{parentDiagnostics:true});
  const valid={status:'unknown',reason:'source domain',directionBounds:[{min:-1,max:1},{min:0,max:0},{min:1,max:1}],failedAxes:['fixedX','fixedY']};
  port.coordinates=structuredClone(valid);
  const result=model.querySegment(args);assert.equal(port.calls,1);
  port.coordinates.directionBounds[0].min=-9;port.coordinates.failedAxes[0]='positiveZ';
  assert.deepEqual(result.parentDiagnostic.directionBounds[0],{min:-1,max:1});
  assert.deepEqual(result.parentDiagnostic.failedAxes,['fixedX','fixedY']);
  for(const change of [c=>{delete c.directionBounds;},c=>{delete c.failedAxes;},
    c=>{c.directionBounds[0].min=NaN;},c=>{c.directionBounds[0].max=Infinity;},
    c=>{c.directionBounds[0]={min:2,max:1};},c=>{c.directionBounds.length=2;},
    c=>{c.directionBounds.push({min:0,max:0});},c=>{delete c.directionBounds[1];},
    c=>{c.failedAxes=['fixedX','fixedY','positiveZ','fixedX'];},
    c=>{c.failedAxes=['bogus'];},c=>{c.failedAxes=['fixedX','fixedX'];}]){
    port.coordinates=structuredClone(valid);change(port.coordinates);
    const before=port.calls;
    assert.deepEqual(model.querySegment(args),{status:'unknown',reason:'Parent coordinates unknown: source domain',gpuCertified:false});
    assert.equal(port.calls,before+1);
  }
});

test('unknowns without coordinate diagnostics and parent-grid failures do not acquire diagnostics',()=>{
  const model=buildComposedReliefEnvelope(packet(),{parentDiagnostics:true});
  const early=model.querySegment({...args,direction:[0,0,0],bodyCenter:[0,0,0]});
  assert.equal(early.status,'unknown');assert.equal(early.parentDiagnostic,undefined);
  // Coordinate latitude admission and parent-grid polar admission are separate failures.
  const polar=model.querySegment({...args,bodyCenter:[-100000,-6000000,-100000],direction:[0,0,0],t1:0});
  assert.equal(polar.status,'unknown');assert.equal(polar.parentDiagnostic,undefined);
  assert.match(polar.reason,/Parent coordinates unknown: Parent latitude/);
  const grid=model.querySegment({...args,bodyCenter:[-1000000,-9000000,-2000000],direction:[0,0,0],t1:0});
  assert.equal(grid.status,'unknown');assert.equal(grid.parentDiagnostic,undefined);
  assert.match(grid.reason,/Parent polar branch/);
  const supported={...args,bodyCenter:[-3000000,-4000000,-8000000],direction:[0,0,0],t1:0};
  const ordinary=buildComposedReliefEnvelope(packet()).querySegment(supported);
  assert.equal(ordinary.status,'bounded');assert.deepEqual(model.querySegment(supported),ordinary);
});
