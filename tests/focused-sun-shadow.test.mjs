import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { createFocusedSunShadowFrame } from '../engine/render/focused-sun-shadow-frame.mjs';
import { createCascadedSunShadowLookupWGSL, focusedSunShadowWeight } from '../shaders/webgpu/cascaded-sun-shadow.mjs';

const axes = [[1,0,0],[0,1,0],[0,0,1]];
const bounds = { min: [-500,-100,-500], max: [500,200,500] };
const receiverBounds = { min: [-32,-1,-32], max: [32,5,32] };
const options = { bounds, axes, worldSun: [.35,.82,.45], receiverBounds };
const corners = b => Array.from({length:8}, (_,n) => b.min.map((v,i) => (n>>i)&1 ? b.max[i] : v));
const project = (m,p) => [0,1,2].map(r => Math.fround(Math.fround(Math.fround(Math.fround(m[r]*Math.fround(p[0]))
  + Math.fround(m[4+r]*Math.fround(p[1]))) + Math.fround(m[8+r]*Math.fround(p[2]))) + m[12+r]));
const close = (a,b,e=1e-6) => assert.ok(Math.abs(a-b)<=e, `${a} != ${b}`);
const depthRow = m => [m[2],m[6],m[10],m[14]];

test('receiver corners retain full PCF border for oblique, vertical and grazing Sun and snap phases', () => {
  for (const worldSun of [[.35,.82,.45],[0,1,0],[1,1e-7,.2],[.1,.01,-1]]) {
    for (const offset of [0,.001,.03,.5,1.1]) {
      const interest = { min: receiverBounds.min.map((v,i)=>v+(i===0?offset:0)),
        max: receiverBounds.max.map((v,i)=>v+(i===0?offset:0)) };
      const f = createFocusedSunShadowFrame({...options,worldSun,receiverBounds:interest});
      assert.equal(f.matrix.byteLength,64); assert.equal(f.depthBytes,4*1024*1024);
      for (const p of corners(interest)) {
        const q = project(f.matrix,p);
        assert.ok(q[2]>=0&&q[2]<=1);
        for (let i=0;i<2;i++) assert.ok((1-Math.abs(q[i]))*f.resolution/2>=f.pcfBorderTexels,
          `receiver escaped footprint at ${worldSun}/${offset}`);
      }
    }
  }
});

test('Z is bit-identical to full fit and distant sunward casters are not depth culled', () => {
  for (const worldSun of [[.3,.8,.4],[1,.001,.1],[0,1,0]]) {
    const f = createFocusedSunShadowFrame({...options,worldSun});
    const far = createStaticSunShadowFrame({...options,worldSun});
    assert.deepEqual(depthRow(f.matrix),depthRow(far.matrix));
    assert.equal(f.depthRangeMeters,far.depthRangeMeters); assert.equal(f.depthScale,far.depthScale);
    assert.deepEqual(f.lightAxes,far.lightAxes);
    for (const p of corners(bounds)) close(project(f.matrix,p)[2],project(far.matrix,p)[2],0);
    const receiver = [0,0,0], blocker = f.localSun.map(v=>v*150);
    const a=project(f.matrix,receiver),b=project(f.matrix,blocker);
    assert.ok(blocker.some((v,i)=>v<receiverBounds.min[i]||v>receiverBounds.max[i]));
    close(a[0],b[0]); close(a[1],b[1]); assert.ok(b[2]>=0&&b[2]<a[2]);
  }
});

test('fixed world light-grid snapping preserves scale, matrix under subtexel travel and integral boundary moves', () => {
  const base = {...options,worldSun:[0,1,0]};
  const a = createFocusedSunShadowFrame(base);
  const shifted = dx => createFocusedSunShadowFrame({...base,receiverBounds:{
    min:receiverBounds.min.map((v,i)=>v+(i===0?dx:0)), max:receiverBounds.max.map((v,i)=>v+(i===0?dx:0)) }});
  const b=shifted(a.texelSizeMeters[0]*.2),c=shifted(a.texelSizeMeters[0]*.8);
  assert.deepEqual(a.matrix,b.matrix); assert.deepEqual(a.texelSizeMeters,c.texelSizeMeters);
  close(Math.abs(c.matrix[12]-a.matrix[12]),2/a.resolution,1e-9);
  for(const f of [a,b,c]) for(let i=0;i<2;i++) close(f.lightCenterMeters[i]/f.texelSizeMeters[i],
    Math.round(f.lightCenterMeters[i]/f.texelSizeMeters[i]),1e-10);
  for(const worldSun of [[0,1,0],[.35,.82,.45],[1,.001,.2]]) {
    const interest={min:[-32,-3,-32],max:[32,3,32]};
    const initial=createFocusedSunShadowFrame({...options,worldSun,receiverBounds:interest});
    for(const direction of [-1,1]) {
      const delta=initial.lightAxes[0].map(v=>v*initial.texelSizeMeters[0]*.2*direction);
      const moved=createFocusedSunShadowFrame({...options,worldSun,receiverBounds:{
        min:interest.min.map((v,i)=>v+delta[i]),max:interest.max.map((v,i)=>v+delta[i]) }});
      assert.deepEqual(initial.matrix,moved.matrix);
      for(let i=0;i<2;i++)close(initial.texelSizeMeters[i],moved.texelSizeMeters[i],1e-14);
    }
  }
});

test('huge world anchors never enter local matrix, and rotated world axes preserve local fit', () => {
  const a=createFocusedSunShadowFrame(options);
  for(const worldOrigin of [[1e12,-1e12,1e12],[1e20,1e20,-1e20]]) {
    const b=createFocusedSunShadowFrame({...options,worldOrigin});
    assert.deepEqual(a.matrix,b.matrix); assert.deepEqual(a.texelSizeMeters,b.texelSizeMeters);
  }
  const rotated=[[0,0,-1],[0,1,0],[1,0,0]], s=options.worldSun;
  const b=createFocusedSunShadowFrame({...options,axes:rotated,worldSun:[s[2],s[1],-s[0]]});
  assert.deepEqual(a.matrix,b.matrix);
  assert.throws(()=>createFocusedSunShadowFrame({...options,receiverBounds:{min:[1e12,0,0],max:[1e12+1,1,1]}}));
});

test('64/96 metre near interest improves texel density over unchanged 2048 whole-forest map', () => {
  const far=createStaticSunShadowFrame(options);
  for(const width of [64,96]) {
    const near=createFocusedSunShadowFrame({...options,receiverBounds:{min:[-width/2,-1,-width/2],max:[width/2,5,width/2]}});
    for(let row=0;row<2;row++) {
      const globalTexel=2/Math.hypot(far.matrix[row],far.matrix[4+row],far.matrix[8+row])/2048;
      assert.ok(globalTexel/near.texelSizeMeters[row]>4, `insufficient gain at ${width}m`);
    }
  }
});

test('radius interest, explicit border, off/horizon and invalid inputs', () => {
  const {receiverBounds:unused,...base}=options;
  const f=createFocusedSunShadowFrame({...base,receiverCenter:[0,2,0],radiusMeters:32,pcfBorderTexels:2});
  assert.equal(f.pcfBorderTexels,2);
  for(const worldSun of [[1,0,0],[0,-1,0]]) assert.equal(createFocusedSunShadowFrame({...options,worldSun}).enabled,false);
  for(const patch of [{resolution:2048},{resolution:0},{resolution:64.5},{pcfBorderTexels:0},
    {pcfBorderTexels:Infinity},{receiverCenter:[0,0,0],radiusMeters:2},
    {receiverBounds:{min:[0,0,0],max:[0,-1,0]}},{receiverBounds:{min:[-501,0,0],max:[0,1,1]}}])
    assert.throws(()=>createFocusedSunShadowFrame({...options,...patch}));
  for(const radiusMeters of [0,-1,Infinity,NaN])
    assert.throws(()=>createFocusedSunShadowFrame({...base,receiverCenter:[0,0,0],radiusMeters}));
  assert.throws(()=>createFocusedSunShadowFrame(base));
});

test('blend is footprint-safe, continuous, bounded and far-only outside XY/Z coverage', () => {
  const size=[1024,1024], qAtEdge=e=>[1-e/512,0,.5];
  for(const q of [[1,0,.5],[-1.1,0,.5],[0,1.1,.5],[0,0,-.001],[0,0,1.001],[NaN,0,.5]])
    assert.equal(focusedSunShadowWeight(q,size),0);
  assert.equal(focusedSunShadowWeight(qAtEdge(1),size),0);
  close(focusedSunShadowWeight(qAtEdge(5),size),.5);
  assert.equal(focusedSunShadowWeight(qAtEdge(9),size),1);
  for(let edge=0;edge<=12;edge+=.125) {
    const w=focusedSunShadowWeight(qAtEdge(edge),size);
    assert.ok(w>=0&&w<=1);
    if(w>0) {
      const uv=[1-edge/1024,.5],base=uv.map(v=>Math.floor(v*1024-.5));
      for(const x of [0,1])for(const y of [0,1])assert.ok(base[0]+x>=0&&base[0]+x<1024&&base[1]+y>=0&&base[1]+y<1024);
    }
    const visibility=(1-w)*.25+w*.75; assert.ok(visibility>=.25&&visibility<=.75);
  }
  const h=1e-4;
  for(const edge of [1,9]) close(focusedSunShadowWeight(qAtEdge(edge+h),size),focusedSunShadowWeight(qAtEdge(edge-h),size),1e-8);
});

test('actual generic WGSL retains four-tap contact filter, metric biases, direct-only visibility and no bindings', () => {
  const source=createCascadedSunShadowLookupWGSL();
  assert.equal((source.match(/fn staticSunShadowVisibility/g)||[]).length,1);
  for(const pattern of [/farMap:texture_depth_2d,nearMap:texture_depth_2d/,/farMatrix:mat4x4f,nearMatrix:mat4x4f/,
    /if\(!sunEnabled\)\{return 1\.0;/,/if\(!nearEnabled\)\{return farVisibility;/,
    /if\(!\(weight>0\.0\)\)\{return farVisibility;/,/mix\(farVisibility,nearVisibility,weight\)/,
    /smoothstep\(/,/biasMeters.x/,/biasMeters.y/,/y<2i/,/x<2i/,/max\(0.0,biasMeters\)\*depthScale/]) assert.match(source,pattern);
  assert.doesNotMatch(source,/@group|@binding|textureSample|radiance|ambient|color\.rgb/);
  assert.doesNotMatch(createCascadedSunShadowLookupWGSL({includeStaticLookup:false}),/fn staticSunShadowVisibility/);
  assert.throws(()=>createCascadedSunShadowLookupWGSL({includeStaticLookup:1}));
  // A zero-bias blocker arbitrarily near the receiver remains blocked at both
  // cascade endpoints: no distance-dependent kernel or visibility floor.
  for(const gap of [1e-4,.01,3]) {
    const f=createFocusedSunShadowFrame(options),p=[0,0,0],b=f.localSun.map(v=>v*gap);
    assert.ok(project(f.matrix,b)[2]<project(f.matrix,p)[2]);
  }
});

test('CPU four-tap/contact oracle preserves hard contact and direct-only composition through blend', () => {
  const f=createFocusedSunShadowFrame(options), far=createStaticSunShadowFrame(options);
  const receiver=[0,0,0],blocker=f.localSun.map(v=>v*.01);
  const lookup=(frame,stored,biasMeters=0)=>{
    const q=project(frame.matrix,receiver);
    const depth=q[2]-Math.max(0,biasMeters)*frame.depthScale;
    // Center sample has equal bilinear weights in this centered fixture.
    return stored.reduce((sum,d)=>sum+Number(depth<=d)*.25,0);
  };
  const nearDepth=project(f.matrix,blocker)[2],farDepth=project(far.matrix,blocker)[2];
  for(const weight of [0,.25,.5,.75,1]) {
    const n=lookup(f,Array(4).fill(nearDepth)),g=lookup(far,Array(4).fill(farDepth));
    const visibility=g*(1-weight)+n*weight;
    assert.equal(visibility,0,'1cm contact must not develop a blend seam/light floor');
    const ambient=.23,headlamp=.4,directSun=2;
    assert.equal(ambient+headlamp+directSun*visibility,ambient+headlamp);
  }
  close(lookup(f,[nearDepth,nearDepth,1,1]),.5);
  assert.equal(lookup(f,Array(4).fill(nearDepth),-.1),0);
  assert.equal(lookup(f,Array(4).fill(nearDepth),.02),1);
});
