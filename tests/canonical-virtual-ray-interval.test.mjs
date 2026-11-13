import test from 'node:test';
import assert from 'node:assert/strict';
import * as f from '../engine/world/f32-coordinate-interval.mjs';
import {canonicalVirtualRayIntervals as bound,normalizeCoordinateIntervals} from '../engine/world/canonical-virtual-ray-interval.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {boundParentRayCoordinates} from '../engine/world/parent-ray-coordinate-envelope.mjs';
import {boundFiniteParentLongitude} from '../engine/world/parent-finite-longitude-envelope.mjs';
const p=v=>f.interval(v,v);
const input={cameraPosition:[0,0,0],bodyCenter:[0,-2489482,-5864852],bodyRadius:6371000,
  cameraHeight:Math.fround(406.3890686035156),origin:[10,20,30],direction:[Math.fround(-.8783020973),Math.fround(.4694715738),Math.fround(.0904536322)],t0:0,t1:12000};
test('extracted virtual ray preserves the previous coordinate operation graph exactly',()=>{
  const a=input,up=normalizeCoordinateIntervals(a.cameraPosition.map((v,i)=>f.sub(p(v),p(a.bodyCenter[i]))));
  const time=f.interval(a.t0,a.t1),rh=f.add(p(a.bodyRadius),p(a.cameraHeight));
  const position=a.origin.map((v,i)=>f.add(p(v),f.mul(p(a.direction[i]),time)));
  const d=position.map((v,i)=>f.sub(v,p(a.cameraPosition[i])));
  assert.deepEqual(bound(a),up.map((v,i)=>f.add(f.mul(v,rh),d[i])));
});
test('segment bounds enclose rounded construction at endpoints and interior times',()=>{
  const b=bound(input),r=Math.fround;
  const delta=input.cameraPosition.map((v,i)=>r(v-input.bodyCenter[i]));
  const length=r(Math.sqrt(delta.reduce((s,v)=>r(s+r(v*v)),0))),up=delta.map(v=>r(v/length));
  for(let j=0;j<=256;j++){
    const t=r(input.t1*j/256);
    for(let k=0;k<3;k++){
      const position=r(input.origin[k]+r(input.direction[k]*t));
      const value=r(r(up[k]*r(input.bodyRadius+input.cameraHeight))+r(position-input.cameraPosition[k]));
      assert.ok(value>=b[k].min&&value<=b[k].max);
    }
  }
});
test('unsupported source inputs fail rather than fabricate bounds',()=>{
  for(const extra of [{origin:[0,,1]},{direction:[NaN,0,1]},{t1:1e8},{t0:-1},{bodyRadius:1},
    {cameraPosition:input.bodyCenter}])assert.throws(()=>bound({...input,...extra}),RangeError);
});
test('all 2462 retained contexts match the authenticated pre-refactor implementation',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/virtual-ray-extraction-20261114/reference.zip',import.meta.url)));
  const source=Buffer.from(files['parent-before.mjs']).toString();
  assert.equal(createHash('sha256').update(source).digest('hex'),'d9aa272f0dc5a09b91a76fc980c3cd0ae0a984d46466e812c0a6dc32a1df8077');
  const baseline=new Function('f','boundFiniteParentLongitude',source.replace(/^import.*$/gm,'')
    .replace('export function','function')+';return boundParentRayCoordinates;')(f,boundFiniteParentLongitude);
  const e=loadRocketEvidence(new URL('../docs/evidence/parent-coordinate-20261111/',import.meta.url),[]);
  const contexts=JSON.parse(e.blob(e.archive.cases.parent.files['probe/contexts.json']));
  assert.equal(contexts.length,2462);
  for(const context of contexts)assert.deepEqual(boundParentRayCoordinates(context),baseline(context));
});
