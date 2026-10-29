import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildSkyFrameFixture() {
  const { ray, manifest } = await loadRayTransport('direct');
  const actualBase = manifest.buildRayPassWGSL(ray, 'direct', {
    maxSpheres:32, worldGeometry:true, globalRelief:true, primaryWater:false,
    cloudTransport:false, pruneStageFunctions:false,
  });
  const production = ray.createSkyFrameProducerWGSL(actualBase);
  const common = `
struct Frame {sunDirIntensity:vec4f,atmosphereParams:vec4f,atmosphereColor:vec4f,controls:vec4f,environment:vec4f};
@group(0) @binding(0) var<uniform> u:Frame;
@group(0) @binding(1) var<storage,read> directions:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> queries:array<atomic<u32>>;
const SURFACE_RAY_BIAS=2.;const BODY_ATMOSPHERE_THICKNESS=100000.;const BODY_ATMOSPHERE_SCALE_HEIGHT=8500.;
fn uCamPos()->vec3f{return vec3f(0.,0.,10.);}
fn uBodyCenter()->vec3f{return vec3f(0.);}
fn uGravityBodyRadius()->f32{return 6371000.;}
fn uAperture()->f32{return u.environment.y;}
fn uGlowStrength()->f32{return u.environment.z;}
fn uSkyRotation()->f32{return 0.;}
fn heightAboveGravityBody(pos:vec3f)->f32{return u.environment.x;}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{return select(-1.,1.,rd.x<-.4);}
fn sunVisibilityFromCamera(sun:vec3f)->f32{atomicAdd(&queries[1],1u);return u.controls.x;}
fn sunVisibilityFromScene(sun:vec3f)->f32{atomicAdd(&queries[2],1u);return u.controls.y;}
fn opticalDepthToSun(pos:vec3f,sun:vec3f,r:f32,h:f32)->f32{atomicAdd(&queries[0],1u);return u.controls.z;}
fn rotateY(rd:vec3f,a:f32)->vec3f{return rd;}
fn getStarField(rd:vec3f)->vec3f{return vec3f(.02,.04,.08)*(.5+.5*abs(rd.x));}
fn sunInCameraFrame(sun:vec3f)->f32{return u.environment.w;}
fn orbitalRingSkyGlow(rd:vec3f,ro:vec3f)->vec3f{return vec3f(.001)*max(rd.z,0.);}
fn integrateAtmosphere(rd:vec3f,t:f32)->vec4f{return vec4f(abs(rd)*.01,.2);}
fn integrateAtmosphereSegment(rd:vec3f,t:f32,trace:bool)->vec4f{return integrateAtmosphere(rd,t);}
fn integrateClouds(rd:vec3f,t:f32)->vec4f{return vec4f(.02,.01,.003,.15);}
`;
  const numericProducer = ray.createSkyFrameProducerWGSL(common + ray.createRaySkyWGSL());
  let reference = ray.createRaySkyWGSL();
  for (const name of ['getSkyColorInternal','getPrimarySkyColor','getDiffuseSkyColor','getSkyColor','atmosphereVolumeToSurface'])
    reference = reference.replaceAll(new RegExp(`\\b${name}\\b`, 'g'), 'reference_' + name);
  const consumer = common + reference + ray.createSkyFrameConsumerWGSL() + `
@group(2) @binding(0) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(16) fn referenceMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&directions)){return;}
 results[id.x*2u]=vec4f(reference_getPrimarySkyColor(directions[id.x].xyz),f32(id.x+1u));
}
@compute @workgroup_size(16) fn cachedMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&directions)){return;}
 results[id.x*2u+1u]=vec4f(getPrimarySkyColor(directions[id.x].xyz),f32(id.x+1u));
}`;
  const cases = [];
  for (const enabled of [0,1]) for (const depth of [-1,0,8000])
    for (const camera of [0,.3,1]) for (const scene of [.25,1])
      cases.push([0,1,0,36, 1,.00465,enabled,1, 1,.62,1,0,
        camera,scene,depth,0, 10,.01,.5,1]);
  const directions = [[0,1,0],[0,-1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],
    [.01,1,0],[.1,1,0],[.4,1,.2],[-.4,1,.2],[1,.1,1],[-1,.1,1],
    [1,-.1,1],[-1,-.1,1],[.001,1,.001],[.03,1,.02]].map(v=>{
    const length=Math.hypot(...v);return [...v.map(c=>c/length),0];
  });
  return { production, numericProducer, consumer, cases, directions,
    scope:'Exact 32B cache/alias transition with controlled external sky/geometry inputs; not production frame integration, physical sky or FPS' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(await buildSkyFrameFixture()));
