import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaticSunShadowFrame} from '../engine/render/static-sun-shadow-frame.mjs';
import {STATIC_SUN_SHADOW_DEPTH_WGSL,STATIC_SUN_SHADOW_VERTEX_LAYOUT,createStaticSunShadowLookupWGSL} from '../shaders/webgpu/static-sun-shadow.mjs';

const identity = [[1,0,0],[0,1,0],[0,0,1]];
const bounds = {min:[-120,-.2,-120],max:[120,46,120]};
const defaults = {bounds,axes:identity,worldSun:{x:.35,y:.82,z:.45}};
const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const near = (a,b,eps=1e-7) => assert.ok(Math.abs(a-b)<=eps,`${a} != ${b}`);
const project = (matrix,p,f32=false) => Array.from({length:4},(_,row)=>{
  const f=f32?Math.fround:x=>x;
  return f(f(f(f(matrix[row]*f(p[0]))+f(matrix[4+row]*f(p[1])))+f(matrix[8+row]*f(p[2])))+matrix[12+row]);
});
const corners = b => Array.from({length:8},(_,n)=>b.min.map((v,i)=>(n>>i)&1?b.max[i]:v));

test('all eight corners fit WebGPU clip bounds after finite exact 64B packing, including zero padding and vertical Sun', () => {
  for(const worldSun of [[.35,.82,.45],[0,1,0],[1e-10,1,-1e-10],[0,-1,0],[1,0,0]])for(const paddingMeters of [0,2,10]){
    const f=createStaticSunShadowFrame({...defaults,worldSun,paddingMeters});
    assert.equal(f.matrix.byteLength,64);assert.equal(f.matrix.length,16);assert.ok(f.matrix.every(Number.isFinite));
    assert.deepEqual(Array.from(new Float32Array(f.matrix.buffer)),Array.from(f.matrix));
    near(Math.hypot(...f.localSun),1,1e-14);near(f.depthScale,1/f.depthRangeMeters,2e-9);
    for(const p of corners(bounds)){
      const q=project(f.matrix,p,true);near(q[3],1,0);
      assert.ok(q[0]>=-1&&q[0]<=1);assert.ok(q[1]>=-1&&q[1]<=1);assert.ok(q[2]>=0&&q[2]<=1);
    }
    const [right,up,forward]=f.lightAxes;
    near(dot(cross(right,up),forward),1,1e-14);
    near(dot(right,up),0,1e-14);near(dot(right,forward),0,1e-14);near(dot(up,forward),0,1e-14);
    assert.equal(f.enabled,worldSun[1]>0);
  }
});

test('actual sunward blocker has smaller depth, same XY, and metre bias maps independently of fit scale', () => {
  for(const paddingMeters of [0,2,100]){
    const f=createStaticSunShadowFrame({...defaults,paddingMeters});
    const receiver=[0,5,0],blocker=receiver.map((v,i)=>v+f.localSun[i]*3);
    const a=project(f.matrix,receiver),b=project(f.matrix,blocker);
    near(a[0],b[0]);near(a[1],b[1]);assert.ok(b[2]<a[2]);
    near(a[2]-b[2],3*f.depthScale);
    assert.ok(a[2]-.01*f.depthScale>b[2],'small bias must not erase a three-metre blocker');
    near(project(f.matrix,receiver.map((v,i)=>v+f.localSun[i]*.01))[2],a[2]-.01*f.depthScale);
  }
});

test('world Sun projects into rotated forest axes without mirroring, and large F64 anchors never enter packing', () => {
  const lat=.54,lon=.82,axes=[[Math.cos(lon),0,-Math.sin(lon)],
    [Math.cos(lat)*Math.sin(lon),Math.sin(lat),Math.cos(lat)*Math.cos(lon)],
    [Math.sin(lat)*Math.sin(lon),-Math.cos(lat),Math.sin(lat)*Math.cos(lon)]];
  const local= [.2,.9,-.3], world=axes[0].map((_,i)=>axes.reduce((s,a,k)=>s+a[i]*local[k],0));
  const f=createStaticSunShadowFrame({...defaults,axes,worldSun:world});
  for(let i=0;i<3;i++)near(f.localSun[i],local[i]/Math.hypot(...local),1e-14);
  const tinyBounds={min:[.00001,-.00002,.00003],max:[.00011,.00009,.00017]};
  const a=createStaticSunShadowFrame({...defaults,bounds:tinyBounds,paddingMeters:.000001});
  const b=createStaticSunShadowFrame({...defaults,bounds:tinyBounds,paddingMeters:.000001,anchor:[1e12,-1e12,1e12]});
  assert.deepEqual(a.matrix,b.matrix);
  const p=[.00005,.00004,.00006],q=project(a.matrix,p),moved=project(b.matrix,p.map((v,i)=>v+(i===0?1e-8:0)));
  assert.ok(Math.hypot(...q.map((v,i)=>v-moved[i]))>1e-5,'tiny local offsets must remain visible to the projection');
  assert.notEqual(a.matrix.buffer,b.matrix.buffer);
});

test('CPU lookup contract: Y orientation, bounded bilinear PCF, metric bias and fully visible outside coverage', () => {
  // Independent CPU contract reference, not a claim that WGSL executed on a GPU.
  const f=createStaticSunShadowFrame({...defaults,bounds:{min:[-1,-1,-1],max:[1,1,1]},worldSun:[0,1,0],paddingMeters:0});
  const sample=(p,biasMeters=0)=>{
    const q=project(f.matrix,p);
    if(q[3]<=0||Math.abs(q[0])>q[3]||Math.abs(q[1])>q[3]||q[2]<0||q[2]>q[3])return 1;
    const pixel=[(q[0]/q[3]*.5+.5)*4-.5,(-q[1]/q[3]*.5+.5)*4-.5];
    const base=pixel.map(Math.floor),blend=pixel.map((v,i)=>v-base[i]);
    let visibility=0;
    for(let y=0;y<2;y++)for(let x=0;x<2;x++){
      const tx=base[0]+x,ty=base[1]+y,weight=(x?blend[0]:1-blend[0])*(y?blend[1]:1-blend[1]);
      const stored=ty<2?.25:1;
      const lit=tx<0||tx>=4||ty<0||ty>=4||q[2]/q[3]-Math.max(0,biasMeters)*f.depthScale<=stored;
      visibility+=Number(lit)*weight;
    }
    return visibility;
  };
  near(sample([0,0,.75]),0);near(sample([0,0,-.75]),1);near(sample([0,0,0]),.5);
  near(sample([0,0,.75],.6),1);near(sample([0,0,.75],-.6),0);
  for(const p of [[3,0,0],[-3,0,0],[0,0,3],[0,0,-3],[0,3,0],[0,-3,0]])assert.equal(sample(p),1);
});

test('invalid vectors, mirrored bases, global bounds, degenerate scales and F32 underflow reject', () => {
  for(const patch of [{worldSun:[0,0,0]},{worldSun:[1e-100,0,0]},{worldSun:[NaN,1,0]},
    {worldSun:[Infinity,1,0]},{axes:[[1,0,0],[0,2,0],[0,0,1]]},{axes:[[1,0,0],[0,1,0],[0,0,-1]]},
    {bounds:{min:[1,0,0],max:[0,1,1]}},{bounds:{min:[0,0,0],max:[1e12,1,1]}},
    {bounds:{min:[0,0,0],max:[1e-100,1e-100,1e-100]},paddingMeters:0},
    {worldSun:[1e-100,1,0]},{paddingMeters:-1},{paddingMeters:Infinity},{bounds:null}])
    assert.throws(()=>createStaticSunShadowFrame({...defaults,...patch}));
  const flat=createStaticSunShadowFrame({...defaults,bounds:{min:[0,0,0],max:[1,0,1]}});
  assert.ok(flat.matrix.every(Number.isFinite),'padding permits planar real geometry');
});

test('depth WGSL consumes actual 32B rigid positions; lookup is bounded 2x2 depth-only PCF with explicit Y and metre bias', () => {
  assert.equal(STATIC_SUN_SHADOW_VERTEX_LAYOUT.arrayStride,32);
  assert.deepEqual(STATIC_SUN_SHADOW_VERTEX_LAYOUT.attributes,[{shaderLocation:0,offset:0,format:'float32x3'}]);
  assert.match(STATIC_SUN_SHADOW_DEPTH_WGSL,/@vertex fn staticSunShadowVertex/);
  assert.match(STATIC_SUN_SHADOW_DEPTH_WGSL,/localToShadow\*vec4f\(position,1\.0\)/);
  assert.doesNotMatch(STATIC_SUN_SHADOW_DEPTH_WGSL,/@fragment|@location\(1\)|sphere|capsule/);
  const source=createStaticSunShadowLookupWGSL();
  assert.match(source,/texture_depth_2d/);assert.match(source,/vec2f\(0\.5,-0\.5\)/);
  assert.match(source,/y<2i/);assert.match(source,/x<2i/);
  assert.match(source,/all\(tap>=vec2i\(0i\)\)&&all\(tap<vec2i\(size\)\)/);
  assert.match(source,/receiver<=textureLoad\(shadowMap,tap,0\)/);
  assert.match(source,/biasMeters\)\*depthScale/);assert.match(source,/return 1\.0/);
  assert.doesNotMatch(source,/@group|textureSample|radiance|color\.rgb/);
});
