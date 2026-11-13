import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodePrimarySurfaceBatch } from '../rhi/primary-surface-batch.mjs';

test('mixed static and planetary primary meshes share depth once and reject foreign handles', () => {
  const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const start=source.indexOf('    const primaryMeshOwners=new WeakMap();');
  const end=source.indexOf('\n    }};',start)+'\n    }};'.length;
  assert.ok(start>0&&end>start);
  const {primaryMeshOwners,primaryMeshRouter}=new Function(source.slice(start,end)+
    ';return{primaryMeshOwners,primaryMeshRouter};')();
  const calls=[],staticMesh={},planetMesh={};
  for(const [mesh,name]of [[staticMesh,'static'],[planetMesh,'planet']])
    primaryMeshOwners.set(mesh,{encode(encoder,handle,options){calls.push({name,encoder,handle,options});}});
  const inputs={encoder:{},hitView:{},albedoView:{},materialView:{},sceneHitView:{},depthView:{},viewport:{x:0,y:0,width:10,height:10}};
  const draws=[staticMesh,planetMesh,staticMesh].map(mesh=>({mesh,frame:new Float32Array(104),material:{roughness:.82,reflectivity:0,emission:0}}));
  encodePrimarySurfaceBatch(primaryMeshRouter,draws,inputs);
  assert.deepEqual(calls.map(c=>c.name),['static','planet','static']);
  assert.deepEqual(calls.map(c=>c.options.clearDepth),[true,false,false]);
  assert.ok(calls.every(c=>c.options.sceneHitView===inputs.sceneHitView));
  assert.throws(()=>primaryMeshRouter.encode(inputs.encoder,{},{}),/another RHI/);
});
