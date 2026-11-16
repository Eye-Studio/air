import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {analyzeConformingTerrainDepth,decodeDepthHalf,validConformingRasterSeed} from '../tools/analyze-conforming-terrain-depth.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const half=new Map([[0,0],[1,0x3c00],[-1,0xbc00],[.5,0x3800],[129,0x5808],[2,0x4000],[80,0x5500]]);
function fixture(){
  const width=4,height=2,files={},put=(n,v)=>{files[n]=Buffer.isBuffer(v)?v:Buffer.from(JSON.stringify(v));return n;};
  const vec=(x,y,z)=>({x,y,z}),v={camPos:vec(1,2,3),camForward:vec(0,0,-1),camRight:vec(1,0,0),camUp:vec(0,1,0),
    renderOrigin:vec(4,5,6),width,height,resolutionWidth:width,resolutionHeight:height};
  const words=Buffer.alloc(496),set=(k,x)=>words.writeFloatLE(x,k*4);
  for(const [k,p]of [[4,v.camPos],[72,v.camForward],[76,v.camRight],[80,v.camUp]])[p.x,p.y,p.z].forEach((x,i)=>set(k+i,x));
  set(7,70);set(56,-100);set(57,-200);set(58,-300);set(59,7);set(89,6371000);
  const mask=Buffer.alloc(496);for(const k of [4,5,6,56,57,58,59,89])words.copy(mask,k*4,k*4,k*4+4);
  const packet=Buffer.alloc(128*4);packet.writeFloatLE(4,0);packet.writeFloatLE(16,60);packet.writeFloatLE(64,(16+37)*4);
  const identity={status:'conforming-seed-identity-matched',packetSHA256:sha(packet),masked124FrameSHA256:sha(mask),
    pointFrameWordsSHA256:sha(Buffer.alloc(256)),archiveSHA256:'a'.repeat(64),renderOrigin:[4,5,6],inputView:v,
    preparationFrame:{cameraPosition:[1,2,3],bodyCenter:[-100,-200,-300],cameraHeight:7,bodyRadius:6371000},
    viewKey:createTerrainViewError({cameraPosition:[1,2,3],forward:[0,0,-1],right:[1,0,0],up:[0,1,0],width,height,fov:70,pixels:.25,minimumMeters:.05,maximumMeters:1}).viewKey};
  put('conforming-seed-identity.json',identity);put('global-relief.bin',packet);put('seeded-view-uniforms.bin',words);put('conforming-encoded-source-mask.bin',mask);
  put('fixture.json',{origin:[4,5,6]});put('input-settings.json',{frame:{fov:70},view:v});
  const report={conformingTerrainDepth:true,conformingTerrain:true,errors:[],diagnostics:[],target:{width,height},conformingSeedIdentity:identity,primary:[],seedTextures:[]};
  function streams(prefix,seed=false){
    const h=Buffer.alloc(512),a=Buffer.alloc(512),m=Buffer.alloc(512);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      [0,1,0,10].forEach((n,k)=>h.writeFloatLE(n,y*256+x*16+k*4));
      [1,1,1,0].forEach((n,k)=>a.writeUInt16LE(half.get(n),y*256+x*8+k*2));
      (seed?[0,.5,129,-1]:[.5,0,1,-1]).forEach((n,k)=>m.writeUInt16LE(half.get(n),y*256+x*8+k*2));
    }
    return {h,a,m,files:{hit0:put(prefix+'-hit0.bin',h),hit1:put(prefix+'-hit1.bin',a),hit2:put(prefix+'-hit2.bin',m)}};
  }
  const canonical=streams('canonical'),candidate=streams('candidate'),seed=streams('seed',true);
  for(const [i,role]of ['canonical','candidate'].entries()){
    const p={role,serial:i+1,generation:3,width,height,hit0BytesPerRow:256,hit1BytesPerRow:256,hit2BytesPerRow:256,
      formats:{hit0:'rgba32float',hit1:'rgba16float',hit2:'rgba16float'},files:[canonical,candidate][i].files,
      snapshot:{serial:i+1,generation:3,width,height}};report.primary.push(p);put('primary-'+role+'-layout.json',p);
  }
  for(const [i,name]of ['hit','albedo','material'].entries())report.seedTextures.push({name,format:i===0?'rgba32float':'rgba16float',width,height,
    bytesPerRow:256,bytes:512,serial:2,generation:3,file:seed.files[['hit0','hit1','hit2'][i]]});
  put('seed-texture-layout.json',report.seedTextures);
  return {report,files,canonical,candidate,seed,put};
}

test('validity includes exact material tags and every rasterSeedValid field, half decode is numeric',()=>{
  assert.equal(decodeDepthHalf(0x5808),129);assert.equal(decodeDepthHalf(0xbc00),-1);assert.ok(Number.isNaN(decodeDepthHalf(0x7e00)));
  const h=[0,1,0,10],a=[1,1,1,0],m=[0,.5,129,-1];assert.equal(validConformingRasterSeed(h,a,m),true);
  for(const [which,k,value]of [[0,3,0],[0,3,Infinity],[0,1,.5],[1,0,-1],[1,3,.5],[2,0,2],[2,1,2],[2,2,1],[2,3,0]]){
    const args=[h.slice(),a.slice(),m.slice()];args[which][k]=value;assert.equal(validConformingRasterSeed(...args),false);
  }
});

test('production seed reader and validator still match the CPU field mapping and predicate',()=>{
  const reader=readFileSync(new URL('../shaders/webgpu/raster-seed-dispatch.mjs',import.meta.url),'utf8');
  assert.match(reader,/if\(m.z!=129.0\|\|m.w != -1.0\)/);
  assert.match(reader,/return Hit\(h.w,h.xyz,a.xyz,m.y,m.x,a.w,1.0,0.0,0.0,0.0,vec2f\(0.0\),-1.0\)/);
  const source=readFileSync(new URL('../shaders/webgpu/raster-seeded-primary.mjs',import.meta.url),'utf8');
  const body=source.slice(source.indexOf('fn rasterSeedValid(seed:Hit)->bool{')).split('}')[0].replace(/\s/g,'');
  assert.equal(body,'fnrasterSeedValid(seed:Hit)->bool{returnrasterSeedFinite(seed.t)&&seed.t>0.001&&seed.t<=1.0e9'
    +'&&rasterSeedFinite3(seed.normal)&&abs(dot(seed.normal,seed.normal)-1.0)<0.001'
    +'&&rasterSeedFinite3(seed.color)&&all(seed.color>=vec3f(0.0))'
    +'&&rasterSeedFinite(seed.roughness)&&seed.roughness>=0.0&&seed.roughness<=1.0'
    +'&&rasterSeedFinite(seed.reflectivity)&&seed.reflectivity>=0.0&&seed.reflectivity<=1.0'
    +'&&rasterSeedFinite(seed.emission)&&seed.emission==0.0&&rasterSeedFinite(seed.uv.x)&&rasterSeedFinite(seed.uv.y)'
    +'&&seed.isGravityBody==1.0&&seed.isCharacter==0.0&&seed.isRing==0.0&&seed.isWater==0.0&&seed.sphereId==-1.0;');
});

test('synthetic replay separates coverage, object wins, negative sentinels, differences and all rows',()=>{
  const r=fixture();r.seed.m.writeUInt16LE(0,4); // no tags at pixel0
  r.canonical.h.writeFloatLE(-1,12); // sentinel -> nonnegative, not physical miss
  r.candidate.h.writeFloatLE(9,16+12);r.candidate.m.writeUInt16LE(half.get(2),8+4); // character wins at pixel1
  const result=analyzeConformingTerrainDepth(r);
  assert.equal(result.total.pixels,8);assert.equal(result.total.seedCovered,7);assert.equal(result.total.finalObjectWins,1);
  assert.equal(result.total.finalTerrain,6);assert.equal(result.seedUncovered.pixels,1);
  assert.equal(result.total.objectNotStrictlyBeforeSeed,0);
  assert.equal(result.total.statusTransitions['negative-sentinel -> nonnegative'],1);
  assert.equal(result.total.flagTransitions['1 -> 2'],1);assert.equal(result.total.distance.min,-1);
  assert.deepEqual(result.horizonRegionDiagnostic.rows,[0]);assert.equal(result.rows.length,2);
  for(const name of ['coverageAccepted','qualityAccepted','physicalMissProven','continuousAccepted','ordinaryAccepted','performanceAccepted'])assert.equal(result[name],false);
});

test('seed depth alone cannot establish coverage; invalid normals/material/emission remain uncovered',()=>{
  const r=fixture();r.seed.h.writeFloatLE(0,4);r.seed.a.writeUInt16LE(half.get(.5),8+6);r.seed.m.writeUInt16LE(0,16+4);
  assert.equal(analyzeConformingTerrainDepth(r).total.seedCovered,5);
});

test('source, actual frame, input view, origin and retained point-frame identity reject drift',()=>{
  for(const mutate of [r=>r.files['global-relief.bin'].writeFloatLE(1,4),r=>r.files['seeded-view-uniforms.bin'].writeFloatLE(4,16),
    r=>r.put('input-settings.json',{frame:{fov:70},view:{}}),r=>r.put('fixture.json',{origin:[0,0,0]}),
    r=>r.files['conforming-encoded-source-mask.bin'].fill(0)]){
    const r=fixture();mutate(r);assert.throws(()=>analyzeConformingTerrainDepth(r));
  }
});

test('strict byte layout, finite data, known half flags and serial/generation agreement',()=>{
  for(const mutate of [r=>r.files[r.report.primary[0].files.hit0]=Buffer.alloc(1),
    r=>r.candidate.h.writeFloatLE(NaN,0),r=>r.seed.a.writeUInt16LE(0x7c00,0),
    r=>r.candidate.m.writeUInt16LE(half.get(129),4),r=>r.report.primary[1].serial=1,
    r=>r.report.seedTextures[0].generation=4,r=>r.report.primary[0].hit0BytesPerRow=64]){
    const r=fixture();mutate(r);assert.throws(()=>analyzeConformingTerrainDepth(r));
  }
});

test('row padding excluded from pixels, finite zero depth is nonnegative and untouched input bytes stay owned',()=>{
  const r=fixture();r.canonical.h.writeFloatLE(0,12);r.candidate.h.writeFloatLE(0,12);
  r.seed.h.fill(255,64,256);const before=sha(r.seed.h),out=analyzeConformingTerrainDepth(r);
  assert.equal(out.total.pixels,8);assert.equal(out.total.statusTransitions['nonnegative -> nonnegative'],8);assert.equal(sha(r.seed.h),before);
});
