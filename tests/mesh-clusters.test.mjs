import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMeshClusters,selectMeshClusterRanges as select} from '../engine/render/mesh-clusters.mjs';
const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const box=(min,max,firstIndex=0)=>({firstIndex,indexCount:3,bounds:{min,max}});
function mesh(count=5){return {positions:new Float32Array([-.5,-.5,.5,.5,-.5,.5,0,.5,.5,100,100,100]),
  indices:Uint32Array.from({length:count*3},(_,i)=>i%3)};}

test('clusters cover every triangle once and use indexed vertices only; inputs cannot mutate bounds',()=>{
  const m=mesh(),clusters=buildMeshClusters(m,{trianglesPerCluster:2});
  assert.deepEqual(clusters.map(c=>[c.firstIndex,c.indexCount]),[[0,6],[6,6],[12,3]]);
  assert.deepEqual(clusters[0].bounds,{min:[-.5,-.5,.5],max:[.5,.5,.5]});
  assert.ok(Object.isFrozen(clusters)&&Object.isFrozen(clusters[0].bounds.min));
  m.positions.fill(99);m.indices.fill(3);assert.equal(clusters[0].bounds.min[0],-.5);
});

test('size increases automatically to meet cluster budget without dropping indices',()=>{
  const clusters=buildMeshClusters(mesh(1000),{trianglesPerCluster:1,maxClusters:7});
  assert.equal(clusters.length,7);assert.equal(clusters.reduce((s,c)=>s+c.indexCount,0),3000);
  assert.equal(clusters.at(-1).firstIndex+clusters.at(-1).indexCount,3000);
});

test('mesh shapes, indices, shared buffers and allocation budgets reject',()=>{
  for(const m of [{...mesh(),positions:[0,0,0]}, {...mesh(),indices:new Uint16Array([0,1,2])},
    {...mesh(),indices:new Uint32Array([0,1,4])},{...mesh(),indices:new Uint32Array([0,1])},
    {...mesh(),positions:new Float32Array([0,0,0,1,0,0,0,NaN,0])},
    {...mesh(),indices:new Uint32Array(131073*3)},
    {...mesh(),positions:new Float32Array(new SharedArrayBuffer(36))}])assert.throws(()=>buildMeshClusters(m));
  for(const options of [{maxClusters:0},{maxClusters:257},{trianglesPerCluster:0},{trianglesPerCluster:1.5}])
    assert.throws(()=>buildMeshClusters(mesh(),options));
});

test('WebGPU identity depth, front/back and touching clip planes',()=>{
  const vp=identity(),model=identity();
  assert.equal(select([box([-.1,-.1,.1],[.1,.1,.9])],vp,model).length,1);
  for(const bounds of [[[2,0,.5],[3,1,.8]],[[0,0,-2],[.1,.1,-1]],[[0,0,2],[.1,.1,3]]])
    assert.deepEqual(select([box(...bounds)],vp,model),[]);
  for(const bounds of [[[1,0,.5],[2,1,.8]],[[0,0,0],[.1,.1,.1]],[[0,0,.9],[.1,.1,1]]])
    assert.equal(select([box(...bounds)],vp,model).length,1);
  assert.equal(select([box([-.1,-.1,-.1],[.1,.1,.1])],vp,model).length,1);
});

test('column-major rotated translated model and adjacent range merging',()=>{
  const model=new Float32Array([0,1,0,0,-1,0,0,0,0,0,1,0,.5,0,0,1]);
  const clusters=[box([0,0,.3],[.1,.1,.4]),box([0,0,.4],[.1,.1,.5],3),
    box([5,5,.3],[6,6,.4],6),box([0,0,.3],[.1,.1,.4],9)];
  assert.deepEqual(select(clusters,identity(),model),[{firstIndex:0,indexCount:6},{firstIndex:9,indexCount:3}]);
  model[12]=10;assert.deepEqual(select(clusters,identity(),model),[]);
});

test('perspective behind-camera rejection and uncertain arithmetic retain boxes',()=>{
  const projection=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,1,0,0,-1,0]);
  assert.equal(select([box([-.1,-.1,2],[.1,.1,3])],projection,identity()).length,1);
  assert.deepEqual(select([box([-.1,-.1,-3],[.1,.1,-2])],projection,identity()),[]);
  const huge=identity();huge[0]=3e38;
  assert.equal(select([box([1e308,0,.5],[1e308,0,.5])],huge,huge).length,1);
  assert.equal(select([box([1e308,20,.5],[1e308,21,.5])],huge,identity()).length,1);
  const touch=box([1+1e-7,0,.5],[1+2e-7,.1,.6]);assert.equal(select([touch],identity(),identity()).length,1);
});

test('invalid selection inputs reject; caller supplies already-rebased local coordinates',()=>{
  assert.deepEqual(select([],identity(),identity()),[]);
  for(const clusters of [[box([0,0,0],[-1,1,1])],[box([0,NaN,0],[1,1,1])],
    [box([0,0,0],[1,1,1],-3)],[box([0,0,0],[1,1,1]),box([0,0,0],[1,1,1])]])
    assert.throws(()=>select(clusters,identity(),identity()));
  assert.throws(()=>select([],Array(16).fill(0),identity()));
  const local=buildMeshClusters(mesh());assert.equal(select(local,identity(),identity()).length,1);
});
