import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {buildSolarBoxUpperGrid} from '../engine/world/solar-box-upper-grid.mjs';
import {packSolarUpperGrid} from '../engine/world/solar-upper-grid-packet.mjs';
import {createSolarUpperGridQueryWGSL} from '../shaders/webgpu/solar-upper-grid-query.mjs';
const grid=()=>buildSolarBoxUpperGrid({boxes:[{min:[-1,-1,-1],max:[1,1,1]}],sunDirection:[0,0,1],width:32,height:32,cellSize:1,minX:-16,minY:-16});
test('snapshot is detached and GPU upper depths round outward',()=>{
  const g=grid(),s=g.snapshot(),p=packSolarUpperGrid(s),depths=new Float32Array(p.cells.buffer);
  assert.equal(p.frame.byteLength,160);assert.equal(p.cells.byteLength,32*32*8);
  for(let i=0;i<s.upper.length;i++)if(s.upper[i]!==-Infinity){assert.ok(depths[i*2]>=s.upper[i]);assert.equal(p.cells[i*2+1],1);}
  s.upper.fill(1000);assert.equal(g.query([0,0,2]).status,'clear-for-supplied-boxes');
  assert.equal(p.gpuCertified,false);assert.equal(p.sourceCoverageCertified,false);
});
test('wrong grid shape, nonexact grid arithmetic and corrupt depths reject',()=>{
  const s=grid().snapshot();
  for(const edit of [{width:0},{cellSize:.1},{upper:new Float64Array(1)},{origin:new Array(3)}])assert.throws(()=>packSolarUpperGrid({...s,...edit}));
  const bad=s.upper.slice();bad[0]=NaN;assert.throws(()=>packSolarUpperGrid({...s,upper:bad}));
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('interval GPU query validates through Naga',{skip:!existsSync(validator)},()=>{
  const code=createSolarUpperGridQueryWGSL({group:1})+`
@group(0) @binding(0) var<storage,read_write> results:array<u32>;
@compute @workgroup_size(1) fn main(){results[0]=select(0u,1u,solarUpperDefinitelyClear(vec3f(0.0,0.0,2.0)));}
`;
  const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
