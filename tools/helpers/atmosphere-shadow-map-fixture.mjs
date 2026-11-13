import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { registerSunlessAtmosphere } from '../../shaders/webgpu/sunless-atmosphere.mjs';
import { withAtmosphereShadowMap } from '../../shaders/webgpu/atmosphere-shadow-map.mjs';

/** Numerical transport fixture only. External owner uploads each role's depth
 * values to a real 2x2 depth32float texture and dispatches one invocation.
 * This does not certify a real caster domain or scene shadow-map completeness.
 */
export async function buildAtmosphereShadowMapFixture({runtimeInputs=false}={}) {
  if(typeof runtimeInputs!=='boolean')throw TypeError('Explicit runtime physical-input mode required');
  const scope = vm.createContext({ window: {} }), hashes = {};
  for (const file of ['wgsl-module-selector', 'ray-header', 'ray-atmosphere', 'ray-atmosphere-transport',
    'ray-pro-effects-atmos', 'ray-stars', 'ray-sky', 'ray-pass-manifest']) {
    const bytes = await readFile(new URL(`../../shaders/webgpu/${file}.js`, import.meta.url));
    hashes[`shaders/webgpu/${file}.js`] = createHash('sha256').update(bytes).digest('hex');
    vm.runInContext(bytes.toString('utf8'), scope, { filename: file + '.js', timeout: 1000 });
  }
  registerSunlessAtmosphere(scope.window);
  const selector = scope.window.EngineWgslModuleSelector, raw = scope.window.EngineShaderChunks.webgpuRay;
  const runtime = scope.window.EngineRayPassManifest.createRuntimeRaySourceProvider(raw);
  const atmosphere = runtime.createRayAtmosphereWGSL({ pointDiffuseSky: false });
  const effects = runtime.createRayProEffectsAtmosWGSL();
  const header = raw.createRayHeaderWGSL(32, true);
  const constants = header.slice(0, header.indexOf('struct FrameUniforms'));
  if (!atmosphere.includes('return AtmosphereTransport(scatter, transView);')
    || !atmosphere.includes('    var odSun = -1.0;')) throw Error('Runtime RGB atmosphere graph drift');
  const originalSegment = selector.functionRange(atmosphere, 'integrateAtmosphereSegment').text;
  const reference = originalSegment.replace('fn integrateAtmosphereSegment(', 'fn qaReferenceSegment(')
    .replace('odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);',
      'odSun = atmosphereMappedOpticalDepth(samplePos, sunDir, atmosphereRadius, scaleHeight);');
  if (reference === originalSegment || reference.includes('odSun = opticalDepthToSun(')) throw Error('Reference solar call drift');
  const stubs = `
struct QaAtmosphereUniforms {atmosphereParams:vec4f,atmosphereColor:vec4f,sunDirIntensity:vec4f,params0:vec4f,lightColor:vec4f,}
var<private> u:QaAtmosphereUniforms;
var<private> qaGeometryBlocked:bool;
fn uCamPos()->vec3f{return vec3f(0.0,6372000.0,0.0);}
fn uBodyCenter()->vec3f{return vec3f(0.0);}
fn uGravityBodyRadius()->f32{return 6371000.0;}
fn heightAboveGravityBody(pos:vec3f)->f32{return length(pos)-uGravityBodyRadius();}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{return select(-1.0,10.0,qaGeometryBlocked);}
fn intersectGravityBodyShellRange(ro:vec3f,rd:vec3f,radius:f32)->vec2f{
 let o=ro-uBodyCenter();let a=dot(rd,rd);let b=dot(o,rd);let c=dot(o,o)-radius*radius;
 let disc=b*b-a*c;if(disc<0.0){return vec2f(1.0,-1.0);}
 let root=sqrt(disc);return vec2f((-b-root)/a,(-b+root)/a);
}
struct Hit {t:f32,isRing:f32,emission:f32,normal:vec3f,color:vec3f,}
fn atmosphereVolumeToSurface(rd:vec3f,t:f32)->AtmosphereTransport{return integrateAtmosphereSegment(rd,t,true);}
fn integrateClouds(rd:vec3f,t:f32)->vec4f{return vec4f(0.0);}
`;
  const physicalDeclaration=runtimeInputs?`
struct QaPhysical {camera:vec4f,body:vec4f,rayDistance:vec4f,atmosphere:vec4f,sun:vec4f,}
@group(0) @binding(1) var<uniform> qaPhysical:QaPhysical;
`:'';
  const physicalStubs=runtimeInputs?stubs
    .replace('return vec3f(0.0,6372000.0,0.0);','return qaPhysical.camera.xyz;')
    .replace('return vec3f(0.0);','return qaPhysical.body.xyz;')
    .replace('return 6371000.0;','return qaPhysical.body.w;'):stubs;
  const canonical = constants + physicalDeclaration + physicalStubs + atmosphere + effects;
  const mapped = withAtmosphereShadowMap(canonical, selector, { group: 2 });
  let entry = `
struct QaAtmosphereCase {data:vec4u,}
@group(0) @binding(0) var<uniform> qaCase:QaAtmosphereCase;
@group(1) @binding(0) var<storage,read_write> qaResult:array<vec4u>;
@compute @workgroup_size(1) fn qaAtmosphereShadowMapMain(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid!=vec3u(0u))||arrayLength(&qaResult)<8u){return;}
 u.atmosphereParams=vec4f(0.0,0.0,1.0,1.0);u.atmosphereColor=vec4f(1.0);
 u.sunDirIntensity=vec4f(0.0,1.0,0.0,10.0);
 let rd=vec3f(1.0,0.0,0.0);
 qaGeometryBlocked=false;
 let reference=qaReferenceSegment(rd,1000.0,false);
 qaGeometryBlocked=qaCase.data.x!=0u;
 let canonical=integrateAtmosphereSegment(rd,1000.0,false);
 let mapped=integrateAtmosphereSegmentWithShadowMap(rd,1000.0,false);
 let probe=atmosphereMappedSunSample(uCamPos()+rd*500.0,vec3f(0.0,1.0,0.0),6471000.0,BODY_ATMOSPHERE_SCALE_HEIGHT);
 qaResult[0]=bitcast<vec4u>(vec4f(reference.scatter,0.0));
 qaResult[1]=bitcast<vec4u>(vec4f(reference.transmission,0.0));
 qaResult[2]=bitcast<vec4u>(vec4f(canonical.scatter,0.0));
 qaResult[3]=bitcast<vec4u>(vec4f(canonical.transmission,0.0));
 qaResult[4]=bitcast<vec4u>(vec4f(mapped.scatter,0.0));
 qaResult[5]=bitcast<vec4u>(vec4f(mapped.transmission,0.0));
 qaResult[6]=bitcast<vec4u>(vec4f(probe,0.0,1.0));
 qaResult[7]=vec4u(0x41534d46u,qaCase.data.y,0u,1u);
}
`;
  if(runtimeInputs)entry=entry
    .replace('u.atmosphereParams=vec4f(0.0,0.0,1.0,1.0);u.atmosphereColor=vec4f(1.0);',
      'u.atmosphereParams=vec4f(0.0,0.0,qaPhysical.atmosphere.y,qaPhysical.atmosphere.x);u.atmosphereColor=vec4f(qaPhysical.atmosphere.z);')
    .replace('u.sunDirIntensity=vec4f(0.0,1.0,0.0,10.0);','u.sunDirIntensity=qaPhysical.sun;')
    .replace('let rd=vec3f(1.0,0.0,0.0);','let rd=qaPhysical.rayDistance.xyz;')
    .replaceAll('(rd,1000.0,false)','(rd,qaPhysical.rayDistance.w,false)');
  const source = selector.selectStageModuleSource(mapped + '\n' + reference + entry, 'qaAtmosphereShadowMapMain');
  const definitions = [
    ['known-lit', true, true, false, [1,1,1,1], 1, false],
    ['known-half', true, true, false, [0,1,0,1], .5, false],
    ['known-blocked', false, true, false, [0,0,0,0], 0, false],
    ['unknown-disabled-blocked', true, false, false, [1,1,1,1], null, true],
    ['unknown-disabled-lit', false, false, false, [0,0,0,0], null, true],
    ['unknown-outside-lit', false, true, true, [0,0,0,0], null, true],
  ];
  const roles = [], inputs = [], expected = [];
  for (const [index, [name, blocked, complete, outside, depths, ratio, fallbackEqual]] of definitions.entries()) {
    const frame = new Float32Array(36);
    // Constant interior XY yields exact half weights over all four map texels.
    // Nonzero depth slope is required by the real covered-lookup contract.
    frame[6] = 1e-8; frame[12] = outside ? 4 : 0; frame[14] = .25; frame[15] = 1;
    for (let k = 0; k < 4; k++) frame[16 + k * 5] = 1;
    frame[32] = complete ? 1 : 0; frame[33] = 0;
    roles.push(name);
    inputs.push({ name, caseUniform: new Uint32Array([blocked ? 1 : 0,index,0,0]), shadowFrame: frame,
      shadowDepths: new Float32Array(depths),
      ...(runtimeInputs?{physicalUniform:new Float32Array([0,6372000,0,0,0,0,0,6371000,1,0,0,1000,1,1,1,0,0,1,0,10])}:{}) });
    expected.push({ name, referenceScatterPositive: true, transmissionBitExact: true,
      canonicalScatterZero: blocked, mappedScatterToReferenceRatio: ratio, fallbackEqual,
      probeVisibility: ratio === null ? 1 : ratio });
  }
  return { source, stageSource:canonical,entrySource:reference+entry,entryPoint: 'qaAtmosphereShadowMapMain', roles, inputs, expected,
    metadata: { runtimeInputs,resultBytes: 128, recordLayout: ['referenceScatter','referenceTransmission','canonicalScatter',
      'canonicalTransmission','mappedScatter','mappedTransmission','probeOpticalDepthVisibility','u32MagicRoleZeroOne'],
      groups: { 0: 'binding0 uniform16B', 1: 'binding0 storage read_write128B',
        2: 'binding0 shadow uniform144B; binding1 external depth32float2x2' },
      sourceHashes: hashes, runtimePolicy: 'RGB-v1 plus zero-source-v1; canonical 12x4 quadrature',
      scope: 'Synthetic deterministic geometry; actual runtime optical/extinction math. Not scene caster completeness, binary visibility equivalence, GPU qualification or performance.' } };
}
