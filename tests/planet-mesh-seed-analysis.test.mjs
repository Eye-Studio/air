import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzePlanetMeshSeedReport,hash} from '../tools/planet-mesh-seed-fixture.mjs';

function setup({sphere=false}={}){
  const radius=1e6,z=sphere?Math.sqrt(radius*radius-200):radius;
  const positions=new Float32Array([-10,-10,0,10,-10,0,-10,10,0,10,10,0]);
  const indices=new Uint32Array([0,1,2,1,3,2]);
  const mesh={positions,indices,anchor:{x:0,y:0,z}};
  const source={radius,latitude:0,longitude:0,packetSha256:'a'.repeat(64),pointSha256:'b'.repeat(64),packetVersion:3,verticalCrs:3855};
  const camera={position:{x:0,y:0,z:z+10},right:{x:1,y:0,z:0},up:{x:0,y:1,z:0},forward:{x:0,y:0,z:-1},fov:55};
  const cases=['near','far'].map(name=>({name,level:20,cells:2,clearance:10,maxRadialError:name==='near'?.02:.5,
    cell:{face:'pz',level:20,x:0,y:0},anchor:mesh.anchor,generation:source.packetSha256,generationMs:1,
    maxPackingErrorMeters:0,triangles:2,vertices:4,camera,
    positions:{file:name+'-positions.bin',bytes:positions.byteLength,sha256:hash(new Uint8Array(positions.buffer))},
    indices:{file:name+'-indices.bin',bytes:indices.byteLength,sha256:hash(new Uint8Array(indices.buffer))}}));
  const fixture={schema:1,source,width:512,height:384,shaderSha256:'c'.repeat(64),cases};
  const relief={sampleHeight:(lat,lon)=>sphere?0:z/(Math.cos(lat*Math.PI/180)*Math.cos(lon*Math.PI/180))-radius};
  const samples=[];
  for(let y=8;y<384;y+=16)for(let x=8;x<512;x+=16){
    const u=(x+.5-256)/384*Math.tan(55*Math.PI/360),v=-(y+.5-192)/384*Math.tan(55*Math.PI/360);
    samples.push([x,y,0,0,1,10*Math.hypot(u,v,1)]);
  }
  const report={schema:1,status:'GPU_COMPLETE',errors:[],source:structuredClone(source),width:512,height:384,
    shaderSha256:fixture.shaderSha256,pipelineCreationMs:1,
    controls:{omittedDrawRejected:true,omittedEncoderRejected:true,omittedDrawHits:0,omittedEncoderNonfinite:512*384},
    cases:cases.map(spec=>({spec:structuredClone(spec),uploadHostMs:0,totalHits:512*384,nonfinite:0,
      samples:structuredClone(samples),timingsMs:Array(32).fill(.1),encodeHostMs:Array(32).fill(0),fullReadbackSha256:'d'.repeat(64)}))};
  return {expected:{fixture,meshes:[mesh,mesh],relief},report};
}

test('independent plane and sphere-corner triangles: f64 depths, radial residual, no mutation',()=>{
  for(const sphere of [false,true]){
    const {report,expected}=setup({sphere}),before=structuredClone(report);
    const result=analyzePlanetMeshSeedReport(report,expected);
    assert.equal(result.status,'PASS');
    for(const row of result.results){
      assert.equal(row.oracle.length,5);assert.ok(row.maxDepthDifference<1e-10);
      assert.ok(row.maxRadialErrorMeters<.001);assert.equal(row.generation,expected.fixture.source.packetSha256);
      assert.deepEqual(row.positions,expected.fixture.cases.find(spec=>spec.name===row.name).positions);
    }
    assert.deepEqual(report,before);
  }
});

test('depth disagreement remains visible and does not waive radial rejection',()=>{
  const {report,expected}=setup({sphere:true});
  report.cases[1].samples[100][5]+=3;
  const result=analyzePlanetMeshSeedReport(report,expected);
  assert.equal(result.status,'REJECT');assert.equal(result.results[1].pass,false);
  assert.ok(result.results[1].maxDepthDifference>2.99);
  assert.ok(result.results[1].maxRadialErrorMeters>.5);
  assert.ok(result.results[1].oracle[0].triangleRadialResidualMeters<.001);
});

test('missing/error/forged provenance, dimensions and case identity fail closed',()=>{
  const mutations=[r=>delete r.errors,r=>r.errors.push('validation'),r=>r.status='PASS',r=>r.schema=2,
    r=>r.width=256,r=>r.height=383,r=>r.source.pointSha256='e'.repeat(64),r=>r.source.radius++,
    r=>r.shaderSha256='e'.repeat(64),r=>r.cases[1].spec.name='near',r=>r.cases.reverse(),
    r=>r.cases[0].spec.camera.fov=56,r=>r.cases[0].spec.anchor.z++,r=>r.cases[0].spec.cell.x++,
    r=>r.cases[0].spec.positions.sha256='e'.repeat(64),r=>r.cases[0].spec.indices.bytes++,
    r=>r.cases[0].spec.generation='e'.repeat(64),r=>r.cases[0].spec.maxRadialError=100,
    r=>r.cases[0].fullReadbackSha256=undefined,r=>r.pipelineCreationMs=0];
  for(const mutate of mutations){const {report,expected}=setup();mutate(report);assert.throws(()=>analyzePlanetMeshSeedReport(report,expected));}
});

test('all 768 exact grid coordinates, finite normals and defined clear values required',()=>{
  const mutations=[r=>r.cases[0].samples.pop(),r=>r.cases[0].samples[1]=r.cases[0].samples[0],
    r=>r.cases[0].samples[0][0]=9,r=>r.cases[0].samples[0][1]=7,r=>r.cases[0].samples[0][2]=NaN,
    r=>r.cases[0].samples[0][5]=Infinity,r=>r.cases[0].samples[0][5]=0,
    r=>r.cases[0].samples[0][5]=-2,r=>r.cases[0].samples[0]=[8,8,0,0,1,-1]];
  for(const mutate of mutations){const {report,expected}=setup();mutate(report);assert.throws(()=>analyzePlanetMeshSeedReport(report,expected));}
  for(const normal of [[0,0,0],[0,0,-1]]){
    const {report,expected}=setup();report.cases[0].samples[0].splice(2,3,...normal);
    assert.equal(analyzePlanetMeshSeedReport(report,expected).status,'REJECT');
  }
});

test('32 positive timestamps, counters and independent omission controls mandatory',()=>{
  const mutations=[r=>r.cases[0].timingsMs.pop(),r=>r.cases[0].timingsMs[0]=0,
    r=>r.cases[0].timingsMs[0]=NaN,r=>r.cases[0].timingsMs[0]=-1,
    r=>r.cases[0].totalHits=1023,r=>r.cases[0].totalHits=196609,r=>r.cases[0].totalHits=1024.5,
    r=>r.cases[0].nonfinite=1,r=>r.cases[0].encodeHostMs.pop(),r=>r.cases[0].uploadHostMs=NaN,
    r=>delete r.controls.omittedDrawHits,r=>r.controls.omittedDrawRejected=1,
    r=>r.controls.omittedEncoderNonfinite=0,r=>r.controls.omittedDrawHits=1];
  for(const mutate of mutations){const {report,expected}=setup();mutate(report);assert.throws(()=>analyzePlanetMeshSeedReport(report,expected));}
  const {report,expected}=setup();report.cases[0].timingsMs.fill(2.01);
  assert.equal(analyzePlanetMeshSeedReport(report,expected).status,'REJECT');
});

test('all-zero/empty output cannot pass, and nonexistent triangle hits reject',()=>{
  const {report,expected}=setup();
  report.cases[0].samples.forEach(row=>row.fill(0,2));
  assert.throws(()=>analyzePlanetMeshSeedReport(report,expected));
  const next=setup();next.expected.meshes[0]={...next.expected.meshes[0],positions:new Float32Array(12)};
  assert.throws(()=>analyzePlanetMeshSeedReport(next.report,next.expected),/no packed-triangle/);
});
