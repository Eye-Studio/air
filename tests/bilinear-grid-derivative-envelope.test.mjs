import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundBilinearGridDerivatives as bound} from '../engine/world/bilinear-grid-derivative-envelope.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildPlanetHeightEnvelopes} from '../engine/world/planet-height-envelope.mjs';

test('signed per-texel derivatives enclose bilinear interiors and both cell-edge limits',()=>{
  const data=new Float32Array([0,2,1,4,8,3,2,-1,5]);
  const grid=buildHeightEnvelope({data,width:3,height:3});
  const r=bound({grid,texels:{x0:0,y0:0,x1:3,y1:3}});
  assert.equal(r.status,'bounded');assert.equal(r.cells,4);assert.equal(r.pointQueries,9);
  for(let y=0;y<2;y++)for(let x=0;x<2;x++)for(let i=0;i<=10;i++)for(let j=0;j<=10;j++){
    const a=data[y*3+x],b=data[y*3+x+1],c=data[(y+1)*3+x],d=data[(y+1)*3+x+1];
    const dx=(b-a)*(1-j/10)+(d-c)*j/10,dy=(c-a)*(1-i/10)+(d-b)*i/10;
    assert.ok(r.dx.min<=dx&&dx<=r.dx.max);assert.ok(r.dy.min<=dy&&dy<=r.dy.max);
  }
  data.fill(999);assert.deepEqual(bound({grid,texels:{x0:0,y0:0,x1:3,y1:3}}),r);
  assert.equal(r.runtimeAdmitted,false);assert.equal(r.gpuCertified,false);
});

test('periodic seam and clamped edge extension follow the same immutable grid policy',()=>{
  const data=new Float32Array([1,4,1,4]);
  const periodic=buildHeightEnvelope({data,width:2,height:2,periodicX:true});
  const seam=bound({grid:periodic,texels:{x0:1,y0:0,x1:3,y1:2}});
  assert.ok(seam.dx.min<=-3&&seam.dx.max>=-3);assert.deepEqual(seam.dy,{min:0,max:0});
  const clamped=buildHeightEnvelope({data,width:2,height:2});
  const edge=bound({grid:clamped,texels:{x0:1,y0:-2,x1:3,y1:0}});
  assert.deepEqual(edge.dx,{min:0,max:0});assert.deepEqual(edge.dy,{min:0,max:0});
});

test('incomplete footprints and exhausted budgets never produce a derivative bound',()=>{
  const grid=buildHeightEnvelope({data:new Float32Array(4),width:2,height:2});
  assert.equal(bound({grid,texels:{x0:0,y0:0,x1:100,y1:100}}).status,'unknown');
  assert.throws(()=>bound({grid,texels:{x0:0,y0:0,x1:1,y1:2}}),RangeError);
  assert.throws(()=>bound({grid,texels:{x0:0,y0:0,x1:2,y1:2},maxCells:0}),RangeError);
});

test('a thin ridge cannot be erased by equal endpoint heights',()=>{
  const grid=buildHeightEnvelope({data:new Float32Array([0,100,0,0,100,0]),width:3,height:2});
  const r=bound({grid,texels:{x0:0,y0:0,x1:3,y1:2}});
  assert.ok(r.dx.min<=-100&&r.dx.max>=100);
  assert.deepEqual(r.dy,{min:0,max:0});
});

test('captured planetary component snapshots supply actual local grid derivatives',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const bytes=e.blob(e.archive.cases.attribution.files['probe/global-relief.bin']);
  const packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const model=buildPlanetHeightEnvelopes(packet),d=packet[15];
  const offsets={parent:16,fine:packet[9],actor:d+40,camera:packet[d+37]+40};
  let components=0;
  for(const [name,offset]of Object.entries(offsets)){
    if(!model.components[name])continue;
    const grid=model.getGrid(name),x=Math.floor(grid.width/2),y=Math.floor(grid.height/2);
    const args={grid,texels:{x0:x,y0:y,x1:x+2,y1:y+2}},r=bound(args);
    const a=packet[offset+y*grid.width+x],b=packet[offset+y*grid.width+x+1];
    const c=packet[offset+(y+1)*grid.width+x],next=packet[offset+(y+1)*grid.width+x+1];
    for(const v of [b-a,next-c])assert.ok(r.dx.min<=v&&v<=r.dx.max);
    for(const v of [c-a,next-b])assert.ok(r.dy.min<=v&&v<=r.dy.max);
    packet.fill(999,offset,offset+grid.width*grid.height);
    assert.deepEqual(bound(args),r);components++;
  }
  assert.equal(components,4);
});
