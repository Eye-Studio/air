import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {orbitalCompensatedProfileWGSL} from '../shaders/webgpu/orbital-compensated-profile.mjs';
import {orbitalShellBoundaryWGSL} from '../shaders/webgpu/orbital-shell-boundary.mjs';

export function compensatedProfileCases(){
  const cases=[];
  for(const major of [10000,6571000,100000000])for(const radius of [8,125,125.08,2048]){
    if(major<=32*radius)continue;
    for(const z of [0,1000,3949,-4096])for(const angle of [0,.4,1.57,2.5])for(const offset of [-.00003,0,.00003]){
      const r=Math.fround(radius),delta=(r+offset)*Math.cos(angle),y=(r+offset)*Math.sin(angle);
      const root=Math.sqrt((major+delta)**2-z*z);
      const x=(delta*(2*major+delta)-z*z)/(root+major);
      const p=[x,y,z].map(Math.fround);
      if(p.some(v=>Math.abs(v)>4096))continue;
      const rho=Math.hypot(major+p[0],p[2]);
      const radial=(p[0]*(2*major+p[0])+p[2]*p[2])/(rho+major);
      const residual=Math.hypot(radial,p[1])-r;
      cases.push({name:`${major}/${r}/${z}/${angle}/${offset}`,p,major,radius:r,residual,supported:1});
    }
  }
  for(const invalid of [{p:[4097,0,0],major:6571000,radius:125},
    {p:[0,0,0],major:9999,radius:125},{p:[0,0,0],major:6571000,radius:7},
    {p:[0,0,0],major:10000,radius:2048}]){
    cases.push({...invalid,name:'unsupported/'+cases.length,residual:0,supported:0});
  }
  for(const [action,a,b]of [[1,2**-149,2**-149],[1,Math.fround(2**-126*(1+2**-23)),-(2**-126)],
    [2,2**-100,2**-30],[2,2**-149,1]]){
    cases.push({name:`underflow-fallback/${action}/${a}/${b}`,p:[a,b,0],major:0,radius:0,residual:0,supported:0,action});
  }
  return cases;
}

export function buildCompensatedProfileFixture({negative=false,batch=0}={}){
  if(!Number.isInteger(batch)||batch<0||batch>1)throw Error('Choose profile batch0 or1');
  const cases=compensatedProfileCases().slice(batch*480,(batch+1)*480),inputs=[],expected=[];
  for(const c of cases){
    const value=[Math.fround(c.residual*16),c.supported,1,1];
    const row=Array(88).fill(0);row.splice(0,12,...c.p,c.major,c.radius,c.action??0,0,0,...value);
    inputs.push(...row.map(Math.fround));expected.push(value);
  }
  const shader=`
struct Case {p:vec4f,params:vec4f,expected:vec4f,pad:array<vec4f,19>,}
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
${negative?orbitalShellBoundaryWGSL:''}
${orbitalCompensatedProfileWGSL}
@compute @workgroup_size(64) fn seed(){}
@compute @workgroup_size(64) fn expand(){}
@compute @workgroup_size(64) fn lighting(){}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}
  outputs[2u*id.x]=cases[id.x].expected;
}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}
  let c=cases[id.x];
  if(c.params.y>0.0){
    var result=orbitalDSAddScalar(c.p.x,c.p.y);
    if(c.params.y==2.0){result=orbitalDSProductScalar(c.p.x,c.p.y);}
    outputs[2u*id.x+1u]=vec4f(0.0,0.0,1.0,select(0.0,1.0,result.y==0.0));return;
  }
  var h=orbitalCompensatedProfile(c.p.xyz,c.p.w,c.params.x);
  ${negative?'if(h.z==1.0){let q=orbitalShellProfileLocal(c.p.xyz,c.p.w);h=vec4f(q.x,length(q)-c.params.x,1.0,0.0);}':''}
  var valid=1.0;
  // New profile-only 200nm witness; no existing transport bounds are changed.
  if(h.z==1.0&&abs(h.y-c.expected.x/16.0)>.0000002){valid=0.0;}
  outputs[2u*id.x+1u]=vec4f(h.y*16.0,h.z,1.0,valid);
}
`;
  return {format:'direct-continuation-probe-v2',input_stride:352,record_stride:816,
    shader,inputs,expected,names:cases.map(c=>c.name),negative,batch,
    sourceSha256:createHash('sha256').update(orbitalCompensatedProfileWGSL).digest('hex'),
    scope:'Stored local-point profile residual only, new200nm witness; not root/error certification, original-ray refinement, renderer integration or FPS.'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [output,...flags]=process.argv.slice(2);
  if(!output||new Set(flags).size!==flags.length||flags.some(f=>!['--batch=0','--batch=1','--ordinary-profile-negative'].includes(f))
      ||flags.includes('--batch=0')&&flags.includes('--batch=1'))throw Error('Usage: orbital-compensated-profile-fixture.mjs <fresh.json> [--batch=0|--batch=1] [--ordinary-profile-negative]');
  const f=buildCompensatedProfileFixture({negative:flags.includes('--ordinary-profile-negative'),batch:flags.includes('--batch=1')?1:0});
  writeFileSync(resolve(output),JSON.stringify(f),{flag:'wx'});
  console.log(JSON.stringify({rows:f.names.length,negative:f.negative,sourceSha256:f.sourceSha256}));
}
