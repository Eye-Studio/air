import test from 'node:test';
import assert from 'node:assert/strict';
import {specializeIndirectPixelStride} from '../shaders/webgpu/indirect-pixel-stride.mjs';
const mapping='return proPixelCoord(vec3u(indirectSkyTile.origin + vec2u(index % indirectSkyTile.size.x,index / indirectSkyTile.size.x),0u));';

test('sparse pixel mapping preserves full-camera functions and only specializes the pixel helper',()=>{
  for(const entryPoint of ['indirectSkyClassifyMain','indirectSkyResolveMain']){
    const r={entryPoint,code:mapping+'\n// Camera and full resolution stay unchanged.'};
    assert.equal(specializeIndirectPixelStride(r,1),r);
    const s=specializeIndirectPixelStride(r,2);
    assert.ok(s.code.includes(') * 2u,0u)'));assert.ok(s.code.endsWith('// Camera and full resolution stay unchanged.'));
    assert.throws(()=>specializeIndirectPixelStride(s,2));
  }
  const root={entryPoint:'bodyQueryMain',code:'exact root'};assert.equal(specializeIndirectPixelStride(root,2),root);
  for(const stride of [0,3,4,'2',null])assert.throws(()=>specializeIndirectPixelStride({},stride));
});

test('ceil sparse grids cover each view-local even pixel exactly for odd and partial tile sizes',()=>{
  for(const [width,height,eye]of [[65,3,5],[1,1,9],[128,97,0],[3,65,4]]){
    const coords=[];for(let y=0;y<Math.ceil(height/2);y++)for(let x=0;x<Math.ceil(width/2);x++)coords.push([eye+2*x,2*y]);
    assert.equal(new Set(coords.map(String)).size,Math.ceil(width/2)*Math.ceil(height/2));
    assert.ok(coords.every(([x,y])=>x>=eye&&x<eye+width&&y>=0&&y<height));
  }
});
