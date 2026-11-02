import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { deriveSceneAbi } from '../native/tools/scene-abi.mjs';
import { screenHitCases } from './specular-screen-oracle.mjs';

export async function createSpecularScreenHitFixture() {
  const { ray, window: host, manifest } = await loadRayTransport('specular');
  const header = ray.createRayHeaderWGSL(32);
  const entry = `
struct ScreenQuery { origin: vec4f, direction: vec4f, probe: vec4f, };
@group(2) @binding(0) var<storage, read> queries: array<ScreenQuery>;
@group(2) @binding(1) var<storage, read_write> results: array<vec4f>;
fn traceScene(ro: vec3f, rd: vec3f) -> Hit {
  var hit = makeHit();
  hit.t = 777.0;
  return hit;
}
@compute @workgroup_size(32)
fn screenHitMain(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&queries)) { return; }
  let q = queries[i];
  let hit = trySpecularScreenHit(q.origin.xyz, q.direction.xyz);
  let wrapped = traceSpecularScreenOrWorld(q.origin.xyz, q.direction.xyz);
  let projected = specularScreenProject(q.probe.xyz);
  let depth = specularScreenDepth(q.origin.xyz);
  results[i*4u] = vec4f(hit.t, wrapped.t, projected.xy);
  results[i*4u+1u] = vec4f(hit.normal, projected.z);
  results[i*4u+2u] = vec4f(hit.color, f32(1001u+i));
  results[i*4u+3u] = vec4f(depth.delta, depth.depth, f32(depth.valid), f32(2001u+i));
}
`;
  const hash = host.EngineWgslModuleSelector.functionRange(ray.createRayIntersectionsWGSL(), 'hash').text;
  const source = host.EngineWgslModuleSelector.selectStageModuleSource(header + hash
    + ray.createRayProGBufferCommonWGSL() + ray.createRayProGBufferLoadWGSL()
    + ray.createRayProGBufferSpecularWGSL() + host.EngineSpecularScreenHit.createSpecularScreenHitWGSL() + entry, 'screenHitMain');
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    cloudTransport: false, lineLighting: false, reliefDirectionalBounds: true,
    solarParentDirectionalBounds: true, reliefSourceCapability: 'single-point-v3' };
  const production = [false, true].map(enabled => {
    const code = manifest.buildSpecularTransportWGSL(ray, { ...params, specularScreenHit: enabled }).files['specular-expand.wgsl'];
    return { id: enabled ? 'screenExpand' : 'canonicalExpand', source: code, bytes: Buffer.byteLength(code),
      sha256: createHash('sha256').update(code).digest('hex'), entryPoint: 'specularMain' };
  });
  return { schemaVersion: 1, scope: 'Controlled geometry plus complete Expand pipeline creation; no terrain/image/FPS proof',
    source, sha256: createHash('sha256').update(source).digest('hex'),
    abi: deriveSceneAbi(header).structs.FrameUniforms, cases: screenHitCases(), production };
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const directory = resolve(process.argv[2] ?? 'docs/evidence/specular-screen-hit-2026-11-02');
  await mkdir(directory, { recursive: true });
  const fixture = await createSpecularScreenHitFixture();
  const oracle = await readFile(new URL('./specular-screen-oracle.mjs', import.meta.url));
  fixture.oracleSha256 = createHash('sha256').update(oracle).digest('hex');
  fixture.oracleFile = 'oracle.' + fixture.oracleSha256.slice(0,12) + '.mjs';
  await writeFile(join(directory, fixture.oracleFile), oracle);
  await writeFile(join(directory, 'fixture.json'), JSON.stringify(fixture));
  console.log(JSON.stringify({ directory, bytes: fixture.source.length, sha256: fixture.sha256, cases: fixture.cases.length }));
}
