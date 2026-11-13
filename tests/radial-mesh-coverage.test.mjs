import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { checkRadialMeshCoverage as check } from '../engine/render/radial-mesh-coverage.mjs';
import { buildPlanetOverviewMesh } from '../engine/world/planet-overview-mesh.mjs';
function octa() {
  const positions = new Float32Array([1,0,0,-1,0,0,0,1,0,0,-1,0,0,0,1,0,0,-1]);
  const faces = [];
  for (const a of [0,1]) for (const b of [2,3]) for (const c of [4,5]) {
    const v = [a,b,c].map(i => Array.from(positions.slice(i*3,i*3+3)));
    const det = v[0][0]*(v[1][1]*v[2][2]-v[1][2]*v[2][1]);
    faces.push(...(det > 0 ? [a,b,c] : [a,c,b]));
  }
  return { positions, indices: Uint32Array.from(faces) };
}
test('closed outward octahedron and exact seam duplicates certify without mutation', () => {
  const mesh = octa(), before = structuredClone(mesh), r = check(mesh);
  assert.equal(r.certified, true); assert.equal(r.counts.euler, 2); assert.equal(r.counts.checkedLinks, 6);
  assert.deepEqual(mesh, before); assert.ok(Object.isFrozen(r.counts));
  const duplicated = { positions: new Float32Array(24*3), indices: Uint32Array.from({length:24},(_,i)=>i) };
  for (let i=0;i<24;i++) duplicated.positions.set(mesh.positions.slice(mesh.indices[i]*3,mesh.indices[i]*3+3),i*3);
  duplicated.positions[1] = -0;
  assert.equal(check(duplicated).certified, true);
  assert.equal(check(duplicated).counts.referencedVertices, 6);
});
test('open, inverted, disconnected and degenerate geometry fail closed', () => {
  const open=octa(); open.indices=open.indices.slice(3); assert.equal(check(open).certified,false);
  const inverted=octa(); [inverted.indices[0],inverted.indices[1]]=[inverted.indices[1],inverted.indices[0]];
  assert.match(check(inverted).reason,/face/);
  const degenerate=octa(); degenerate.indices[1]=degenerate.indices[0];
  assert.match(check(degenerate).reason,/degenerate/);
  const a=octa(), b=octa();
  const disconnected={positions:Float32Array.from([...a.positions,...b.positions.map(x=>x*2)]),
    indices:Uint32Array.from([...a.indices,...b.indices.map(x=>x+6)])};
  assert.equal(check(disconnected).reason,'disconnected');
  const flat=octa(); flat.positions[0]=0;
  assert.equal(check(flat).certified,false);
});
test('small actual overview sphere welds poles/seam and certifies uploaded F32 geometry', () => {
  const scope={window:{}};
  vm.runInNewContext(readFileSync(new URL('../engine/world.js',import.meta.url),'utf8'),scope);
  const {mesh}=buildPlanetOverviewMesh({world:scope.window.EngineWorld,radius:6371000,
    longitudeSegments:12,latitudeSegments:6,sampleHeight:(lat,lon)=>100+lat+lon/10});
  const r=check({positions:Float32Array.from(mesh.positions),indices:mesh.indices});
  assert.equal(r.certified,true,JSON.stringify(r));
});
test('closed spherical topology with positive faces but two-turn radial links is refused', () => {
  const positions=[0,1,0,0,-1,0], indices=[];
  for(let i=0;i<6;i++) {
    const angle=i*2*Math.PI/3, radius=1+i/10;
    positions.push(radius*Math.sin(angle),0,radius*Math.cos(angle));
  }
  for(let i=0;i<6;i++) {
    const a=2+i,b=2+(i+1)%6;
    indices.push(0,a,b,1,b,a);
  }
  const r=check({positions:Float32Array.from(positions),indices:Uint32Array.from(indices)});
  assert.equal(r.counts.euler,2);
  assert.equal(r.reason,'radial-link-winding-not-one');
});
test('malformed arrays, budgets, shared storage and numeric domains throw', () => {
  assert.throws(()=>check({...octa(),positions:new Float64Array(18)}));
  assert.throws(()=>check({...octa(),indices:new Uint16Array(24)}));
  assert.throws(()=>check({...octa(),positions:new Float32Array(new SharedArrayBuffer(72))}));
  for(const value of [NaN,Infinity,65537]) {const m=octa();m.positions[0]=value;assert.throws(()=>check(m));}
  const m=octa();m.indices[0]=6;assert.throws(()=>check(m));
  assert.throws(()=>check({...octa(),indices:new Uint32Array(131073*3)}));
  assert.throws(()=>check({...octa(),positions:new Float32Array(393217*3)}));
});
