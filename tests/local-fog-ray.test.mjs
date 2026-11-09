import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalFogRayWGSL} from '../shaders/webgpu/local-fog-ray.mjs';
import {createLocalFogVolumeWGSL} from '../shaders/webgpu/local-fog-volume.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';

const source=createLocalFogRayWGSL();
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const profile=(r2,core)=>{const u=clamp((r2-core*core)/(1-core*core),0,1);return 1-u*u*(3-2*u);};
let crossings=0,segments=0;
function crossing(o,d,r){
 crossings++;
 const a=dot(d,d);if(!(a>0))return {x:0,y:0};
 const middle=-dot(o,d)/a,p=o.map((x,i)=>x+d[i]*middle),inside=r*r-dot(p,p);
 if(!(inside>0))return {x:0,y:0};
 const half=Math.sqrt(inside/a);return {x:middle-half,y:middle+half};
}
function segment(o,d,a,b,c){
 segments++;
 if(!(b>a))return 0;
 const nodes=[-.8611363115940526,-.3399810435848563,.3399810435848563,.8611363115940526];
 const weights=[.3478548451374538,.6521451548625461,.6521451548625461,.3478548451374538];
 const half=(b-a)*.5,middle=a+half;
 return half*nodes.reduce((sum,n,i)=>{const p=o.map((x,k)=>x+d[k]*(middle+half*n));return sum+weights[i]*profile(dot(p,p),c);},0);
}

// Execute the generated scalar control flow in JS, with explicit vector leaf
// adapters. This is NOT a WGSL compiler, f32 emulator, or GPU validation.
function executable(wgsl,names='prepareLocalFogRay,localFogPreparedDepth,localFogPreparedTotal'){
 let js=wgsl.replace(/struct LocalFogRay \{[^}]+\};/,'');
 js=js.replace(/fn (\w+)\(([^)]*)\)->\w+\{/g,(_,name,args)=>
  `function ${name}(${args.replace(/:\w+/g,'')}){`);
 js=js.replace(/var ray:LocalFogRay;/g,'let ray={o:[0,0,0],d:[0,0,0],outer:{x:0,y:0},interval:{x:0,y:0},inner:{x:0,y:0},core:0,extinction:0,total:0};');
 js=js.replace(/all\(abs\(([od])\)<vec3f\(([^)]+)\)\)/g,'$1.every(x=>Math.abs(x)<$2)');
 return Function('localFogCrossing','localFogSegment','min','max','clamp','vec2f',
  js+`;return {${names}};`)
 (crossing,segment,Math.min,Math.max,clamp,(x,y)=>({x,y}));
}
const {prepareLocalFogRay:prepare,localFogPreparedDepth:depth,localFogPreparedTotal:total}=executable(source);
const baselineSource=createLocalFogVolumeWGSL();
const {localFogOpticalDepth:baseline}=executable(baselineSource.slice(baselineSource.indexOf('fn localFogOpticalDepth')),'localFogOpticalDepth');

// Independent reference: geometric projection, sorted cuts and composite
// Simpson integration. No prepared state, crossing adapter or Gauss nodes.
function reference(o,d,distance,core,extinction){
 const speed=Math.hypot(...d);if(!(speed>0)||distance===0)return 0;
 const unit=d.map(x=>x/speed),along=dot(o,unit),perp=o.map((x,i)=>x-along*unit[i]);
 const impact=dot(perp,perp),cuts=[0,distance];
 for(const radius of [1,core]){
  if(radius*radius>impact){const half=Math.sqrt(radius*radius-impact);
   for(const t of [(-along-half)/speed,(-along+half)/speed])if(t>0&&t<distance)cuts.push(t);
  }
 }
 cuts.sort((a,b)=>a-b);let sum=0;
 for(let j=1;j<cuts.length;j++){
  const a=cuts[j-1],b=cuts[j],mid=(a+b)/2;
  if(impact+(along+speed*mid)**2>=1)continue;
  const n=256,h=(b-a)/n;
  const f=t=>profile(impact+(along+speed*t)**2,core);
  let s=f(a)+f(b);for(let i=1;i<n;i++)s+=(i%2?4:2)*f(a+h*i);
  sum+=h*s/3;
 }
 return Math.max(0,sum*extinction);
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<=2e-8*Math.max(1,Math.abs(b)),`${a} != ${b}`);

test('opt-in generator is resource-free and preserves baseline factories',()=>{
 const baseline=createLocalFogVolumeWGSL(),compose=createLocalFogComposeWGSL();
 assert.equal(createLocalFogRayWGSL(),source);
 assert.doesNotMatch(source,/@group|@binding|texture|@compute|frame\.|uCam|staticSun|localFogOpticalDepth/);
 assert.equal((source.match(/localFogCrossing\(/g)||[]).length,2);
 assert.equal((source.match(/localFogSegment\(/g)||[]).length,3);
 assert.match(source,/ray\.total=localFogPreparedDepth\(ray,distance\)/);
 assert.doesNotMatch(source.split('fn localFogPreparedTotal')[1],/localFogSegment|localFogCrossing|localFogPreparedDepth/);
 assert.equal(createLocalFogVolumeWGSL(),baseline);assert.equal(createLocalFogComposeWGSL(),compose);
 assert.doesNotMatch(compose,/LocalFogRay|localFogPrepared/);
});

test('cached intervals preserve misses, tangent core, core zero and partial depths',()=>{
 const cases=[
  [[-2,0,0],[1,0,0],4,.7],[[0,0,0],[1,0,0],4,.7],
  [[-.2,.1,0],[1,0,0],.3,.7],[[-2,.8,0],[1,0,0],4,.7],
  [[-2,.7,0],[1,0,0],4,.7],[[-2,1,0],[1,0,0],4,.7],
  [[-2,0,0],[1,0,0],4,0],[[2,0,0],[1,0,0],4,.7],
  [[1,0,0],[-1,0,0],2,.999],[[0,0,0],[0,0,0],4,.7],
  [[0,0,0],[1e-9,0,0],1e9,.7],[[0,0,0],[999999,0,0],1e-6,.7],
  [[-2,0,0],[1,0,0],1,.7],[[0,0,0],[1,0,0],0,.7],
 ];
 for(const [o,d,limit,core] of cases)for(const extinction of [0,.03,1e6]){
  const ray=prepare(o,d,limit,core,extinction);
  near(total(ray),reference(o,d,limit,core,extinction));
  for(const fraction of [0,.001,.25,.5,.75,1,2]){
   const t=limit*fraction;near(depth(ray,t),t>1e9?0:reference(o,d,Math.min(t,limit),core,extinction));
  }
 }
});

test('randomized cumulative depths agree with independent integration',()=>{
 let seed=0x91af32;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
 for(let i=0;i<400;i++){
  const o=Array.from({length:3},()=>random()*3-1.5),d=Array.from({length:3},()=>random()*2-1);
  const scale=10**(random()*8-5);for(let k=0;k<3;k++)d[k]*=scale;
  const limit=(random()*5)/scale,core=i%7===0?0:random()*.999,extinction=10**(random()*5-4);
  const ray=prepare(o,d,limit,core,extinction);near(total(ray),reference(o,d,limit,core,extinction));
  assert.equal(total(ray),baseline(o,d,limit,core,extinction));
  for(let j=0;j<=8;j++){
   const t=limit*j/8;
   near(depth(ray,t),reference(o,d,t,core,extinction));
   assert.equal(depth(ray,t),baseline(o,d,t,core,extinction));
  }
 }
});

test('baseline validation rejects invalid preparation and query inputs',()=>{
 const valid=[[0,0,0],[.01,0,0],100,.7,.03];
 for(const [index,values] of [[2,[-1,1e9+1,NaN,Infinity]],[3,[-1,1,NaN,Infinity]],[4,[-1,1e6+1,NaN,Infinity]]]){
  for(const value of values){const args=structuredClone(valid);args[index]=value;near(total(prepare(...args)),0);}
 }
 for(const index of [0,1])for(const value of [NaN,Infinity,-Infinity,index===0?1e12:1e6]){
  const args=structuredClone(valid);args[index][1]=value;const ray=prepare(...args);
  near(total(ray),0);near(depth(ray,50),0);
 }
 const ray=prepare(...valid);assert.ok(total(ray)>0);
 for(const value of [-1,1e9+1,NaN,Infinity])assert.equal(depth(ray,value),0);
});

test('queries and cached total perform no further crossings; total no quadrature',()=>{
 crossings=0;segments=0;
 const ray=prepare([-2,0,0],[.01,0,0],400,.7,.03);
 assert.equal(crossings,2);assert.equal(segments,3);
 for(let i=1;i<=8;i++)depth(ray,50*i);
 assert.equal(crossings,2);assert.equal(segments,21);
 for(let i=0;i<10;i++)total(ray);
 assert.equal(segments,21);
});

test('outer retains the original crossing while interval clips preparation',()=>{
 const ray=prepare([0,0,0],[.01,0,0],20,.7,.03);
 assert.deepEqual(ray.outer,{x:-100,y:100});
 assert.deepEqual(ray.interval,{x:0,y:20});
 near(depth(ray,100),total(ray));
 const beforeEntry=prepare([-2,0,0],[.01,0,0],20,.7,.03);
 assert.deepEqual(beforeEntry.outer,{x:100,y:300});
 assert.equal(total(beforeEntry),0);
});

test('analytic homogeneous core removes only core quadrature and agrees with baseline rays',()=>{
 const candidate=createLocalFogRayWGSL({analyticCore:true});
 assert.equal((candidate.match(/localFogSegment\(/g)||[]).length,2);
 const prepared=executable(candidate);
 const volumeSource=createLocalFogVolumeWGSL({analyticCore:true});
 const analytic=executable(volumeSource.slice(volumeSource.indexOf('fn localFogOpticalDepth')),'localFogOpticalDepth').localFogOpticalDepth;
 let seed=0x7ac441;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
 for(let i=0;i<600;i++){
  const o=Array.from({length:3},()=>3*random()-1.5),d=Array.from({length:3},()=>.03*(random()-.5));
  const core=i%5===0?0:i%7===0?.999:random()*.99,limit=400*random(),extinction=.2*random();
  const ray=prepared.prepareLocalFogRay(o,d,limit,core,extinction);
  for(let j=0;j<=8;j++){
   const distance=limit*j/8,expected=baseline(o,d,distance,core,extinction);
   assert.ok(Math.abs(analytic(o,d,distance,core,extinction)-expected)<1e-11*Math.max(1,expected));
   assert.ok(Math.abs(prepared.localFogPreparedDepth(ray,distance)-expected)<1e-11*Math.max(1,expected));
  }
 }
 assert.throws(()=>createLocalFogRayWGSL({analyticCore:1}),/capability/);
 assert.throws(()=>createLocalFogVolumeWGSL({analyticCore:1}),/capability/);
});
