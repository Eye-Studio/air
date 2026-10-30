import { buildResumableReliefFixture } from './resumable-relief-fixture.mjs';
import { RELIEF_INTERVAL_WGSL } from './candidates/relief-interval-wgsl.mjs';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const RELIEF_RANGE_PROBE_HELPERS = `
struct ReliefRangePosition { x:vec2f, y:vec2f, z:vec2f }
fn reliefRangeDot(p:ReliefRangePosition,v:vec3f)->vec2f {
 return reliefRangeAdd(reliefRangeAdd(reliefRangeMul(p.x,reliefRangeScalar(v.x)),
  reliefRangeMul(p.y,reliefRangeScalar(v.y))),reliefRangeMul(p.z,reliefRangeScalar(v.z)));
}
fn reliefRangePosition(ro:vec3f,rd:vec3f,t:vec2f)->ReliefRangePosition {
 return ReliefRangePosition(reliefRangeAdd(reliefRangeScalar(ro.x),reliefRangeMul(reliefRangeScalar(rd.x),t)),
  reliefRangeAdd(reliefRangeScalar(ro.y),reliefRangeMul(reliefRangeScalar(rd.y),t)),
  reliefRangeAdd(reliefRangeScalar(ro.z),reliefRangeMul(reliefRangeScalar(rd.z),t)));
}
fn reliefRangeCoordinate(frame:PointHeightFrame,p:ReliefRangePosition)->vec4f {
 let q=ReliefRangePosition(reliefRangeSub(p.x,reliefRangeScalar(frame.anchor.x)),
  reliefRangeSub(p.y,reliefRangeScalar(frame.anchor.y)),reliefRangeSub(p.z,reliefRangeScalar(frame.anchor.z)));
 let x=reliefRangeDot(q,frame.east.xyz); let y=reliefRangeDot(q,frame.north.xyz);
 let z=reliefRangeAdd(reliefRangeScalar(frame.anchor.w),reliefRangeDot(q,frame.up.xyz));
 let h=reliefRangeSub(reliefRangeMul(reliefRangeScalar(frame.projection.y),z),
  reliefRangeMul(reliefRangeScalar(frame.projection.x),y));
 if(!reliefRangeValid(h)||h.x<=0.0){return vec4f(-1e30,1e30,-1e30,1e30);}
 let correction=reliefRangeDiv(reliefRangeSquare(x),reliefRangeAdd(reliefRangeSqrt(
  reliefRangeAdd(reliefRangeSquare(h),reliefRangeSquare(x))),h));
 let longitude=reliefRangeAtan2(x,h);
 let latitude=reliefRangeAtan2(reliefRangeSub(y,reliefRangeMul(reliefRangeScalar(frame.projection.x),correction)),
  reliefRangeAdd(z,reliefRangeMul(reliefRangeScalar(frame.projection.y),correction)));
 let a=reliefRangeAdd(reliefRangeScalar(frame.grid.x),reliefRangeMul(longitude,reliefRangeScalar(frame.grid.z)));
 let b=reliefRangeAdd(reliefRangeScalar(frame.grid.y),reliefRangeMul(latitude,reliefRangeScalar(frame.grid.w)));
 if(!reliefRangeValid(a)||!reliefRangeValid(b)){return vec4f(-1e30,1e30,-1e30,1e30);}
 return vec4f(a,b);
}
fn reliefRangeAltitude(p:ReliefRangePosition)->vec2f {
 let up=normalize(uCamPos()-uBodyCenter());
 // Diagnostic envelope only: normalization uncertainty is widened independently.
 let u0=ReliefRangePosition(reliefRangePad(up.x,up.x,128u),reliefRangePad(up.y,up.y,128u),reliefRangePad(up.z,up.z,128u));
 let d=ReliefRangePosition(reliefRangeSub(p.x,reliefRangeScalar(uCamPos().x)),
  reliefRangeSub(p.y,reliefRangeScalar(uCamPos().y)),reliefRangeSub(p.z,reliefRangeScalar(uCamPos().z)));
 let vertical=reliefRangeAdd(reliefRangeAdd(reliefRangeMul(d.x,u0.x),reliefRangeMul(d.y,u0.y)),reliefRangeMul(d.z,u0.z));
 let tangent=ReliefRangePosition(reliefRangeSub(d.x,reliefRangeMul(u0.x,vertical)),
  reliefRangeSub(d.y,reliefRangeMul(u0.y,vertical)),reliefRangeSub(d.z,reliefRangeMul(u0.z,vertical)));
 let camH=reliefRangeAdd(reliefRangeScalar(uCameraHeight()),vertical);
 let tt=reliefRangeAdd(reliefRangeAdd(reliefRangeSquare(tangent.x),reliefRangeSquare(tangent.y)),reliefRangeSquare(tangent.z));
 let R=reliefRangeScalar(uGravityBodyRadius());
 return reliefRangeDiv(reliefRangeAdd(reliefRangeMul(camH,reliefRangeAdd(reliefRangeMul(reliefRangeScalar(2.0),R),camH)),tt),
  reliefRangeAdd(reliefRangeSqrt(reliefRangeAdd(reliefRangeSquare(reliefRangeAdd(R,camH)),tt)),R));
}
fn reliefRangeField(frame:PointHeightFrame,coords:vec4f,altitude:vec2f)->vec2f {
 if(globalRelief[0]!=3.0||!reliefRangeValid(coords.xy)||!reliefRangeValid(coords.zw)||!reliefRangeValid(altitude)){return reliefRangeInvalid;}
 let lower=floor(vec2f(coords.x,coords.z)); let upper=lower+vec2f(3.0);
 let last=vec2f(frame.east.w,frame.north.w)-vec2f(1.0);
 // Strict weight-one core: neither coordinate nor blend boundaries may enter.
 if(any(lower<=vec2f(frame.up.w+0.125))||any(upper>=last-vec2f(frame.up.w+0.125))
  ||coords.y>=upper.x||coords.w>=upper.y){return reliefRangeInvalid;}
 let data=u32(globalRelief[u32(globalRelief[15])+2u]); let size=u32(frame.east.w);
 var lo=1e30;var hi=-1e30;
 for(var y=0u;y<4u;y++){for(var x=0u;x<4u;x++){
  let value=globalRelief[data+(u32(lower.y)+y)*size+u32(lower.x)+x];lo=min(lo,value);hi=max(hi,value);
 }}
 // Deliberately conservative empirical interpolation/weight-one mix allowance.
 let scale=max(abs(lo),abs(hi))+max(abs(globalRelief[4]),abs(globalRelief[5]));
 let error=scale*0.000004+1e-30;
 let field=reliefRangeSub(altitude,reliefRangePad(lo-error,hi+error,4u));
 return field;
}
`;

const entryPrefix = `fn reliefProbeFinite(v:vec4f)->bool {
 return all((bitcast<vec4u>(v)&vec4u(0x7f800000u))!=vec4u(0x7f800000u));
}
struct RayCase {origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<storage,read> cases:array<RayCase>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32) fn checkMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&cases)){return;}
 let out=id.x*3u;
 results[out]=vec4f(-1e30,1e30,-1e30,1e30);
 results[out+1u]=vec4f(-1e30,1e30,-1e30,1e30);
 results[out+2u]=vec4f(0.0,0.0,0.0,1234.0);
 if(globalRelief[0]!=3.0){return;}
 let ro=cases[id.x].origin.xyz; let rd=cases[id.x].direction.xyz;
 let segment=cases[id.x].origin.w;
 let frame=globalReliefPointFrame();
`;

const reference = `${entryPrefix}
 var coords=vec4f(1e30,-1e30,1e30,-1e30); var values=vec4f(1e30,-1e30,1e30,-1e30);
 for(var sample=0u;sample<17u;sample++){
  let pos=ro+rd*(segment*f32(sample)/16.0);
  let c=pointHeightCoordinate(frame,pos); let altitude=globalReliefRadialAltitude(pos); let field=globalReliefField(pos);
  if(!reliefProbeFinite(vec4f(c,altitude,field))){results[out+2u]=vec4f(1.0,f32(sample),1.0,1234.0);return;}
  coords=vec4f(min(coords.x,c.x),max(coords.y,c.x),min(coords.z,c.y),max(coords.w,c.y));
  values=vec4f(min(values.x,altitude),max(values.y,altitude),min(values.z,field),max(values.w,field));
 }
 results[out]=coords;results[out+1u]=values;results[out+2u]=vec4f(1.0,17.0,0.0,1234.0);
}`;

const candidate = `${entryPrefix}
 if(segment==0.0){ // Deliberately wrong, narrow-bound negative control.
  results[out]=vec4f(0.0);results[out+1u]=vec4f(0.0);results[out+2u]=vec4f(1.0,16.0,0.0,1234.0);return;
 }
 let p=reliefRangePosition(ro,rd,vec2f(0.0,segment));
 let coords=reliefRangeCoordinate(frame,p); let altitude=reliefRangeAltitude(p);
 let field=reliefRangeField(frame,coords,altitude);
 if(!reliefRangeValid(field)){return;}
 results[out]=coords;results[out+1u]=vec4f(altitude,field);results[out+2u]=vec4f(1.0,16.0,0.0,1234.0);
}`;

export async function buildReliefRangeProbeFixture({ realAssetRoot } = {}) {
  const base = await buildResumableReliefFixture({ realAssetRoot });
  const at = base.sources[0].indexOf('struct RayCase');
  if (at < 0) throw Error('Scalar fixture prefix changed');
  const prefix = base.sources[0].slice(0, at);
  const extra = [];
  for (const scenario of base.scenarios.filter(s => s.packet[0] === 3)) {
    const packet = scenario.packet, d = packet[15], anchor = packet.slice(d + 4, d + 7);
    const east = packet.slice(d + 8, d + 11), north = packet.slice(d + 12, d + 15), up = packet.slice(d + 16, d + 19);
    const radius = packet[d + 7], grid = packet.slice(d + 20, d + 24);
    const altitude = packet[d + 27] + 100;
    for (const [cx, cy] of [[1.25, 1.75], [-1.25, 1.75], [1.25, -1.75], [-1.25, -1.75]]) {
      const dx = cx * radius * packet[d + 25] / grid[2], dy = cy * radius / grid[3];
      const origin = anchor.map((v, i) => v + east[i] * dx + north[i] * dy + up[i] * altitude);
      for (const direction of [up.map(v => -v), east.map((v, i) => v + up[i] * .02), north.map((v, i) => v + up[i] * .02)]) {
        const length = Math.hypot(...direction);
        for (const segment of [1, 7, 32, 128]) extra.push([...origin, segment, ...direction.map(v => v / length), 0]);
      }
    }
  }
  return { schema: 1, sources: [prefix + reference, prefix + RELIEF_INTERVAL_WGSL + RELIEF_RANGE_PROBE_HELPERS + candidate], costReferenceSource: base.sources[0],
    costScenarioIndex: base.scenarios.findIndex(s => s.packet[0] === 3 && s.source?.sha256 === '7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a'),
    cases: [...base.cases, ...extra], originalCases: base.cases.length, scenarios: base.scenarios, samples: 17,
    scope: 'Empirical v3-only GPU interval containment at17samples/segment; UNKNOWN fallback; no traversal change, portable proof, FPS or quality admission' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), at = args.indexOf('--real-root'), stage = args.indexOf('--stage');
    const fixture = await buildReliefRangeProbeFixture({ realAssetRoot: at < 0 ? undefined : resolve(args[at + 1]) });
  if (stage < 0) process.stdout.write(JSON.stringify(fixture));
  else {
    const dist = resolve(args[stage + 1]);
    const info = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
    if (info.dirty !== false) throw Error('Clean served artifact required');
    await mkdir(join(dist, 'tests'), { recursive: true });
    await writeFile(join(dist, 'tests/relief-range-probe-fixture.json'), JSON.stringify(fixture));
    await copyFile(new URL('../tests/relief-range-probe-gpu.html', import.meta.url), join(dist, 'tests/relief-range-probe-gpu.html'));
    await copyFile(new URL('./candidates/relief-range-probe-report.mjs', import.meta.url), join(dist, 'tests/relief-range-probe-report.mjs'));
    await copyFile(new URL('./candidates/time-relief-query-pair.mjs', import.meta.url), join(dist, 'tests/time-relief-query-pair.mjs'));
    console.log(JSON.stringify({ staged: true, revision: info.revision, cases: fixture.cases.length, scenarios: fixture.scenarios.length }));
  }
}
