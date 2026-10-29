import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildReliefFrameFixture() {
  const { ray, builder } = await loadRayTransport('glass');
  const common = `
struct Frame { sunDirIntensity:vec4f, atmosphereParams:vec4f, atmosphereColor:vec4f }
@group(0) @binding(0) var<uniform> u:Frame;
const SURFACE_RAY_BIAS=2.; const BODY_ATMOSPHERE_THICKNESS=100000.; const BODY_ATMOSPHERE_SCALE_HEIGHT=8500.;
fn uCamPos()->vec3f{return vec3f(0.,0.,6371010.);}
fn uBodyCenter()->vec3f{return vec3f(0.);}
fn uGravityBodyRadius()->f32{return 6371000.;}
fn uCameraHeight()->f32{return 10.;}
fn heightAboveGravityBody(p:vec3f)->f32{return 10.;}
fn sunVisibilityFromCamera(s:vec3f)->f32{return 1.;}
fn sunVisibilityFromScene(s:vec3f)->f32{return 1.;}
fn opticalDepthToSun(p:vec3f,s:vec3f,r:f32,h:f32)->f32{return 0.;}
`;
  const count = `
@group(1) @binding(1) var<storage,read_write> headerChecks:array<atomic<u32>>;
`;
  const instrument = source => {
    const marker = 'fn globalReliefHeaderOk() -> bool {';
    if (source.split(marker).length !== 2) throw Error('Canonical relief validator changed');
    return count + source.replace(marker, marker + '\n  atomicAdd(&headerChecks[0], 1u);');
  };
  const relief = ray.createGlobalReliefWGSL();
  const shell = builder.functionRange(ray.createRayIntersectionsWGSL(), 'intersectGravityBodyShellRange').text;
  const base = common + shell + relief;
  const producer = instrument(ray.createSkyFrameProducerWGSL(base, { reliefFrame: true }));
  const consumer = instrument(ray.createReliefFrameConsumerWGSL(base) + `
@group(1) @binding(0) var<storage,read_write> results:array<vec4u>;
@compute @workgroup_size(32) fn checkMain(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=32u){return;}
  var cached=0u;var reference=0u;
  for(var q=0u;q<8u;q++){
    if(globalReliefEnabled()){cached|=1u<<q;}
    if(globalReliefHeaderOk()){reference|=1u<<q;}
  }
  results[id.x]=vec4u(cached,reference,u32(skyFrameData.visibility.z),0x414952u);
}
`);
  return {
    producer, consumer: builder.selectStageModuleSource(consumer, 'checkMain'),
    scope: 'Actual certificate factory and canonical GPU validator on real v1-v4 packets; controlled external solar inputs, not physical sky or whole-frame performance',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = await buildReliefFrameFixture();
  if (process.argv.includes('--stage')) {
    await import('./stage-point-field-qa.mjs');
    const { mkdir, writeFile, copyFile } = await import('node:fs/promises');
    const target = new URL('../dist/tests/', import.meta.url);
    await mkdir(target, { recursive: true });
    await writeFile(new URL('relief-frame-fixture.json', target), JSON.stringify(fixture));
    await copyFile(new URL('../tests/relief-frame-gpu.html', import.meta.url), new URL('relief-frame-gpu.html', target));
    console.log('Staged relief certificate GPU gate; existing assets/server only, no GPU process started');
  } else process.stdout.write(JSON.stringify(fixture));
}
