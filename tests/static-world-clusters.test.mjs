import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaticWorldLayer} from '../engine/render/static-world-layer.mjs';
import {selectMeshClusterRanges} from '../engine/render/mesh-clusters.mjs';

const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const frame={renderWidth:64,renderHeight:64,fov:60,sunDir:{x:0,y:1,z:0},sunIntensity:1,enableSun:true};
const view=x=>({viewId:String(x),renderOrigin:{x:1e15,y:0,z:0},camPos:{x,y:0,z:0}});
const cluster=(start,x)=>({firstIndex:start,indexCount:3,bounds:{min:[x-.1,-.1,.2],max:[x+.1,.1,.8]}});

test('possible GPU F32 overflow retains a cluster even when CPU F64 projection remains finite',()=>{
  const projection=identity(),model=identity();projection[0]=1e30;model[0]=1e30;
  assert.deepEqual(selectMeshClusterRanges([cluster(0,3)],projection,model),[{firstIndex:0,indexCount:3}]);
});

test('static cluster selection uses actual per-view local matrices without culling ground or shadow mesh',()=>{
  const ground={},trees={},groups=[cluster(0,0),cluster(3,3)];
  const layer=createStaticWorldLayer({meshes:[ground,trees],meshClusters:[null,groups],anchor:[1e15,0,0],
    axes:[[1,0,0],[0,1,0],[0,0,1]],makeViewProjection:identity});
  groups[0].bounds.min[0]=100;
  const snapshot=layer.captureFrame(),left=snapshot.createForView(view(.01),frame),right=snapshot.createForView(view(3),frame);
  assert.equal(left[0].mesh,ground);assert.equal(left[0].indexRanges,undefined);
  assert.equal(left[1].mesh,trees);
  assert.deepEqual(left[1].indexRanges,[{firstIndex:0,indexCount:3}]);
  assert.deepEqual(right[1].indexRanges,[{firstIndex:3,indexCount:3}]);
  assert.equal(left[1].frame[28],Math.fround(-.01));
  assert.deepEqual(snapshot.createForView(view(100),frame)[1].indexRanges,[]);
  snapshot.commit();layer.dispose();
});

test('static cluster attachment must match mesh list; absent attachment retains full draws',()=>{
  const options={mesh:{},anchor:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],makeViewProjection:identity};
  for(const meshClusters of [[],[null,null],[{}]])assert.throws(()=>createStaticWorldLayer({...options,meshClusters}),/cluster list/);
  const layer=createStaticWorldLayer(options),snapshot=layer.captureFrame();
  assert.equal(snapshot.createForView(view(0),frame)[0].indexRanges,undefined);
  snapshot.discard();layer.dispose();
});
