import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraLocalForSunShadow, selectForestSunShadowReceiverBounds, createForestSunShadowFocusFrame } from '../engine/render/forest-sun-shadow-focus.mjs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';

const axes=[[1,0,0],[0,1,0],[0,0,1]],bounds={min:[-160,-1,-160],max:[160,40,160]};
const options={bounds,axes,worldSun:[.3,1,.2],cameraLocal:[0,2,0]};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,`${a} != ${b}`);

test('shared camera conversion subtracts F64 origins before adding 1cm offsets at 1e15 metres',()=>{
  const anchor={x:1e15,y:-1e15,z:1e15},view={renderOrigin:{...anchor},camPos:{x:.01,y:.02,z:-.03}};
  assert.deepEqual(cameraLocalForSunShadow({anchor,axes,view}),[.01,.02,-.03]);
  const result=cameraLocalForSunShadow({anchor,axes,view:{...view,renderOrigin:{x:1e15+.125,y:-1e15,z:1e15}}});
  close(result[0],.135);close(result[1],.02);close(result[2],-.03);
  const rotated=[[0,0,-1],[0,1,0],[1,0,0]];
  assert.deepEqual(cameraLocalForSunShadow({anchor,axes:rotated,view}),[.03,.02,.01]);
  const local=cameraLocalForSunShadow({anchor:new Float64Array([1e15,1e15,1e15]),axes,
    view:{renderOrigin:[1e15,1e15,1e15],camPos:new Float64Array([.01,2,.01])}});
  close(local[0],.01);assert.ok(createForestSunShadowFocusFrame({...options,cameraLocal:local}));
});

test('camera conversion rejects malformed/nonorthonormal vectors and overflow',()=>{
  const base={anchor:[0,0,0],axes,view:{renderOrigin:[0,0,0],camPos:[0,1,0]}};
  for(const patch of [{anchor:[0,0]},{anchor:[NaN,0,0]},{axes:[]},{axes:[[2,0,0],[0,1,0],[0,0,1]]},
    {axes:[[1,0,0],[1,0,0],[0,0,1]]},{view:{renderOrigin:[0,0,0]}},
    {view:{renderOrigin:[Infinity,0,0],camPos:[0,0,0]}},
    {anchor:[-1e308,0,0],view:{renderOrigin:[1e308,0,0],camPos:[0,0,0]}}])
    assert.throws(()=>cameraLocalForSunShadow({...base,...patch}));
  assert.throws(()=>cameraLocalForSunShadow());
});

test('default receiver window is 48m horizontal, 8m vertical; center clamps without shrinking at edges',()=>{
  assert.deepEqual(selectForestSunShadowReceiverBounds(options),{min:[-24,-1,-24],max:[24,7,24]});
  const a=selectForestSunShadowReceiverBounds({...options,cameraLocal:[159,39,-159]});
  assert.deepEqual(a,{min:[112,32,-160],max:[160,40,-112]});
  const b=selectForestSunShadowReceiverBounds({...options,cameraLocal:[158.99,38.99,-158.99]});
  assert.deepEqual(a,b);
  const small={min:[-2,0,-3],max:[2,2,3]};
  assert.deepEqual(selectForestSunShadowReceiverBounds({...options,bounds:small,cameraLocal:[0,1,0]}),small);
});

test('outside full forest returns null, including outside height, while boundary itself remains valid',()=>{
  for(const cameraLocal of [[160.01,2,0],[-160.01,2,0],[0,2,160.01],[0,2,-160.01],[0,40.01,0],[0,-1.01,0],
    [1e15,0,0],[-1e15,0,0],new Float64Array([0,1e15,0]),[0,0,Number.MAX_VALUE]]){
    assert.equal(selectForestSunShadowReceiverBounds({...options,cameraLocal}),null);
    assert.equal(createForestSunShadowFocusFrame({...options,cameraLocal}),null);
  }
  assert.ok(createForestSunShadowFocusFrame({...options,cameraLocal:[160,40,-160]}));
});

test('focus preserves full caster Z, PCF containment and stable world light-grid snapping',()=>{
  for(const worldSun of [[.3,1,.2],[0,1,0],[1,.0001,.2],[0,-1,0]]){
    const f=createForestSunShadowFocusFrame({...options,worldSun});
    const far=createStaticSunShadowFrame({...options,worldSun});
    for(const i of [2,6,10,14])assert.equal(f.matrix[i],far.matrix[i]);
    assert.equal(f.enabled,worldSun[1]>0);
    for(let n=0;n<8;n++){
      const p=f.receiverBounds.min.map((v,i)=>(n>>i)&1?f.receiverBounds.max[i]:v);
      for(let row=0;row<2;row++){
        const q=f.matrix[row]*p[0]+f.matrix[4+row]*p[1]+f.matrix[8+row]*p[2]+f.matrix[12+row];
        assert.ok((1-Math.abs(q))*f.resolution/2>=f.pcfBorderTexels);
      }
    }
  }
  const a=createForestSunShadowFocusFrame({...options,worldSun:[0,1,0]});
  const b=createForestSunShadowFocusFrame({...options,worldSun:[0,1,0],cameraLocal:[a.texelSizeMeters[0]*.2,2,0]});
  assert.deepEqual(a.matrix,b.matrix);
  const edge=createForestSunShadowFocusFrame({...options,cameraLocal:[159,39,-159]});
  assert.deepEqual(edge.matrix,createForestSunShadowFocusFrame({...options,cameraLocal:[158.99,38.99,-158.99]}).matrix);
});

test('huge unrelated world origins are never read and focus accepts only finite local doubles',()=>{
  const input={...options,get worldOrigin(){throw Error('Global origin must not be read');},get globalF32(){throw Error('No globalF32');}};
  assert.deepEqual(createForestSunShadowFocusFrame(input).matrix,createForestSunShadowFocusFrame(options).matrix);
  assert.deepEqual(createForestSunShadowFocusFrame({...options,cameraLocal:new Float64Array([0,2,0])}).matrix,
    createForestSunShadowFocusFrame(options).matrix);
  for(const patch of [{cameraLocal:new Float32Array([0,2,0])},{cameraLocal:new Float32Array([1e15,0,0])},
    {cameraLocal:[NaN,0,0]},{cameraLocal:[Infinity,0,0]},
    {cameraLocal:[0,0]},{radiusMeters:0},{radiusMeters:Infinity},{verticalRadiusMeters:-1},
    {bounds:{min:[1,0,0],max:[0,1,1]}},{bounds:{min:[-1e15,0,0],max:[1e15,1,1]}},
    {pcfBorderTexels:0},{resolution:2048},{worldSun:[0,0,0]}])
    assert.throws(()=>createForestSunShadowFocusFrame({...options,...patch}));
  assert.throws(()=>createForestSunShadowFocusFrame());
});
