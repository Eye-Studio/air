import test from 'node:test';
import assert from 'node:assert/strict';
import {
  admitForestNearCascadeCaster,
  cameraLocalForSunShadow,
  compressForestNearCascadeCasterRuns,
  createForestSunShadowFocusFrame,
  forestNearCascadeClipGuard,
  planForestNearCascadeCasterAdmission,
  selectForestNearCascadeGeometry,
  selectForestSunShadowReceiverBounds,
} from '../engine/render/forest-sun-shadow-focus.mjs';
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

test('near light-XY admission rejects only boxes entirely outside one guarded clip side',()=>{
  const frame=createForestSunShadowFocusFrame(options);
  const treeBounds={min:[-2,0,-2],max:[2,8,2]};
  assert.equal(admitForestNearCascadeCaster({matrix:frame.matrix,treeBounds,offset:[0,0,0],
    resolution:frame.resolution,pcfBorderTexels:frame.pcfBorderTexels}).admitted,true);
  const farAway=admitForestNearCascadeCaster({matrix:frame.matrix,treeBounds,offset:[5000,0,0],
    resolution:frame.resolution,pcfBorderTexels:frame.pcfBorderTexels});
  assert.equal(farAway.admitted,false);
  assert.match(farAway.reason,/outside/);
  assert.equal(admitForestNearCascadeCaster({matrix:new Float32Array(15),treeBounds,offset:[0,0,0]}).reason,'fail-open-matrix');
  assert.equal(admitForestNearCascadeCaster({matrix:frame.matrix,treeBounds:{min:[1,0,0],max:[0,1,1]},offset:[0,0,0]}).reason,'fail-open-bounds');
  assert.ok(forestNearCascadeClipGuard({resolution:1024,pcfBorderTexels:1,clipMargin:0.01})>=0.01);
});

test('near admission plans contiguous firstInstance runs and fail-opens unknowns',()=>{
  const frame=createForestSunShadowFocusFrame(options);
  const treeBounds={min:[-2,0,-2],max:[2,8,2]};
  const offsets=new Float32Array([0,0,0, 5000,0,0, 8,0,0, 6000,0,0]);
  const plan=planForestNearCascadeCasterAdmission({
    matrix:frame.matrix,treeBounds,offsets,
    resolution:frame.resolution,pcfBorderTexels:frame.pcfBorderTexels,
  });
  assert.equal(plan.mode,'subset');
  assert.deepEqual(plan.mask,[true,false,true,false]);
  assert.deepEqual(plan.runs,[{firstInstance:0,instanceCount:1},{firstInstance:2,instanceCount:1}]);
  assert.deepEqual(compressForestNearCascadeCasterRuns([1,1,0,1,1]),[
    {firstInstance:0,instanceCount:2},{firstInstance:3,instanceCount:2},
  ]);
  const bad=planForestNearCascadeCasterAdmission({matrix:frame.matrix,treeBounds,offsets:null});
  assert.equal(bad.mode,'all');
  assert.equal(bad.reason,'fail-open-offsets');
});

test('selectForestNearCascadeGeometry is opt-in and leaves unmarked lists untouched',()=>{
  const frame=createForestSunShadowFocusFrame(options);
  const treeBounds={min:[-2,0,-2],max:[2,8,2]};
  const offsets=new Float32Array([0,0,0,5000,0,0]);
  const plain=[{indexCount:6,instanceCount:2,instanceOffsets:offsets,treeBounds}];
  assert.equal(selectForestNearCascadeGeometry(plain,frame),plain);
  const opted=[{...plain[0],nearCasterAdmission:true}];
  const near=selectForestNearCascadeGeometry(opted,frame);
  assert.notEqual(near,opted);
  assert.deepEqual(near[0].instanceRuns,[{firstInstance:0,instanceCount:1}]);
  assert.equal(selectForestNearCascadeGeometry(opted,null),opted);
  assert.equal(selectForestNearCascadeGeometry(opted,{...frame,enabled:false}),opted);
});
test('near caster admission retains a large-coordinate F32 clip boundary',()=>{
 const matrix=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,-999999,0,0,1]);
 const point=[1000000,0,.5],treeBounds={min:point,max:point};
 const offset=[.02,0,0];
 assert.equal(Math.fround(Math.fround(point[0]+Math.fround(offset[0]))+matrix[12]),1);
 assert.equal(admitForestNearCascadeCaster({matrix,treeBounds,offset}).admitted,true);
 assert.equal(admitForestNearCascadeCaster({matrix,treeBounds,offset:[3,0,0]}).admitted,false);
});
