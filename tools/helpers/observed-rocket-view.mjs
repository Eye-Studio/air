import assert from 'node:assert/strict';

const xyz=a=>({x:a[0],y:a[1],z:a[2]});
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);

/** Replays available CPU-F32 camera/light data, not original JS precision,
 * dynamic geometry, browser RAF, streamed textures or a GPU input readback. */
export function withObservedRocketView(fixture,diagnostic){
  assert.ok(!fixture.metadata.cameraResidency,'Replay camera before residency');
  assert.equal(diagnostic.format,'air-scene-diagnostics');assert.equal(diagnostic.scene,'rocket');
  const encoded=diagnostic.encodedView;
  assert.equal(encoded.wordCount,124);assert.equal(encoded.words.length,124);
  assert.ok(encoded.words.every(v=>Number.isInteger(v)&&v>=0&&v<=0xffffffff));
  const words=new Float32Array(Uint32Array.from(encoded.words).buffer);
  assert.ok(words.every(Number.isFinite),'Finite observed frame required');
  const [width,height,eye]=words;
  assert.ok([width,height].every(n=>Number.isInteger(n)&&n>0&&n<=4096));assert.equal(eye,0);
  assert.ok(words[7]>1&&words[7]<179);
  assert.equal(words[107],0,'This observed replay supports the recorded unjittered phase only');
  assert.equal(words[119],-1,'Browser framebuffer orientation required');
  const origin=Array.from(words.slice(60,63)),cameraWorld=origin.map((x,i)=>x+words[4+i]);
  const body=origin.map((x,i)=>x+words[56+i]);
  assert.ok(Math.hypot(...body.map((v,i)=>v-fixture.scene.metadata.bodyCenter[i]))<2,'Compatible body frame required');
  const basis={forward:Array.from(words.slice(72,75)),right:Array.from(words.slice(76,79)),up:Array.from(words.slice(80,83))};
  for(const v of Object.values(basis))assert.ok(Math.abs(Math.hypot(...v)-1)<.0002,'Unit observed basis required');
  assert.ok(Math.abs(dot(basis.forward,basis.right))<.0002&&Math.abs(dot(basis.forward,basis.up))<.0002
    &&Math.abs(dot(basis.right,basis.up))<.0002,'Orthogonal observed basis required');
  const cross=[basis.right[1]*basis.up[2]-basis.right[2]*basis.up[1],
    basis.right[2]*basis.up[0]-basis.right[0]*basis.up[2],basis.right[0]*basis.up[1]-basis.right[1]*basis.up[0]];
  assert.ok(dot(cross,basis.forward)>.999,'Observed basis handedness required');
  const camera=cameraWorld.map((x,i)=>x-fixture.scene.metadata.origin[i]);
  const frame=fixture.frame.slice();frame.set(camera,4);frame[7]=words[7];frame[11]=words[11];frame[59]=words[59];
  frame.set(basis.forward,72);frame.set(basis.right,76);frame.set(basis.up,80);
  const settings={fov:words[7],aperture:words[10],focusDist:words[11],showCrosshair:words[12],enableShadows:words[13],
    shadowMethod:words[14],enableReflections:words[15],enableSmartReflections:words[16],reflectionBlurMethod:words[17],
    enableReflectionShadows:words[18],dofMode:words[19],ambientMethod:words[20],exposure:words[21],enableAA:words[22],
    reflectionMaxDist:words[24],lightIntensity:words[25],glowStrength:words[26],lightColor:{r:words[28],g:words[29],b:words[30]},
    sunDir:xyz(Array.from(words.slice(40,43))),sunIntensity:words[43],enableSun:words[44],sunAngularRadius:words[45],
    enableAtmosphere:words[46],atmosphereDensity:words[47],atmosphereThickness:words[48],
    atmosphereColor:{r:words[49],g:words[50],b:words[51]},proceduralMipFiltering:words[52],
    enableLensGhosts:words[54],enableLensStreak:words[55],autoExposure:false};
  return {...fixture,frame,metadata:{...fixture.metadata,width,height,fov:words[7],cameraWorld,camera,basis,cameraHeight:words[59],
    observedView:{sourceTimestamp:diagnostic.timestamp,words:encoded.words.slice(),settings,
      angles:{camYaw:words[8],camPitch:words[9],camRoll:words[53],coverageSampleIndex:words[107]},time:words[3],
      scope:'CPU-F32 camera and lighting replay with authored scene objects. F32 render-origin precision, original streaming, physics, motion/post history and browser RAF are not restored.'}}};
}

export function applyObservedRocketFrame(input,fixture){
  const observed=fixture.metadata.observedView;if(!observed)return input;
  Object.assign(input.frame,observed.settings);
  Object.assign(input.view,observed.angles);
  return input;
}

export function compareObservedRocketUniforms(observed,repacked){
  assert.equal(repacked.wordCount,124);assert.equal(repacked.words.length,124);
  const a=new Float32Array(Uint32Array.from(observed.words).buffer),b=new Float32Array(Uint32Array.from(repacked.words).buffer);
  assert.ok(b.every(Number.isFinite));assert.equal(a[0],b[0]);assert.equal(a[1],b[1]);
  assert.equal(a[107],b[107]);assert.equal(a[119],b[119]);
  const residual=base=>[0,1,2].map(i=>(b[base+i]+b[60+i])-(a[base+i]+a[60+i]));
  const cameraWorldResidual=residual(4),bodyWorldResidual=residual(56),cameraHeightResidual=b[59]-a[59];
  assert.ok(Math.hypot(...cameraWorldResidual)<.125,'Repacked F32 camera must stay within 12.5 cm of observed pose');
  assert.ok(Math.hypot(...bodyWorldResidual)<.125,'Repacked body frame must stay within 12.5 cm');
  assert.equal(cameraHeightResidual,0,'Recorded camera height must survive repacking');
  const ray=(w,x,y)=>{
    const uv=[(x+.5-w[0]*.5)/w[1],-(y+.5-w[1]*.5)/w[1]],scale=Math.tan(w[7]*Math.PI/360);
    const d=[0,1,2].map(i=>w[72+i]+uv[0]*scale*w[76+i]+uv[1]*scale*w[80+i]);
    const length=Math.hypot(...d);return d.map(v=>v/length);
  };
  let maxRayAngle=0;
  for(const [x,y]of [[0,0],[a[0]-1,0],[0,a[1]-1],[a[0]-1,a[1]-1],[(a[0]-1)/2,(a[1]-1)/2]]){
    const r=ray(a,x,y),s=ray(b,x,y),cross=[r[1]*s[2]-r[2]*s[1],r[2]*s[0]-r[0]*s[2],r[0]*s[1]-r[1]*s[0]];
    maxRayAngle=Math.max(maxRayAngle,Math.atan2(Math.hypot(...cross),dot(r,s)));
  }
  assert.ok(maxRayAngle<1e-5,'Repacked sampled rays must match observed orientation');
  return {repacked,maxRayAngle,cameraWorldResidual,bodyWorldResidual,cameraHeightResidual,changedWords:observed.words.flatMap((value,index)=>value===repacked.words[index]?[]:[index]),
    scope:'Five CPU ideal-ray comparisons from packed F32 inputs; not shader execution or recovery of original F64 origin/scene.'};
}
