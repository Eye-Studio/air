import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildSkyViewLutFixture() {
  const { ray } = await loadRayTransport('direct');
  const common = `
struct Frame { upHeight: vec4f, };
@group(0) @binding(0) var<uniform> frame: Frame;
fn uCamPos() -> vec3f { return frame.upHeight.xyz; }
fn uBodyCenter() -> vec3f { return vec3f(0.0); }
fn uCameraHeight() -> f32 { return frame.upHeight.w; }
fn uGravityBodyRadius() -> f32 { return 6371000.0; }
fn integrateAtmosphere(rd: vec3f, distance: f32) -> vec4f { return vec4f(rd * 0.25 + 0.5, 0.4); }
`;
  const producer = ray.createSkyViewLutProducerWGSL(common);
  const sky = `
fn skyValue(rd: vec3f) -> vec4f {
  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);
  return atmosphere;
}
fn otherSkyValue(rd: vec3f) -> vec4f {
  let atmosphere = integrateAtmosphere(rd, -1.0);
  return atmosphere;
}
`;
  const consumer = common + ray.createSkyViewLutConsumerWGSL(sky) + `
@group(0) @binding(1) var<storage, read> directions: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> results: array<vec4f>;
@compute @workgroup_size(64) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&directions)) { return; }
  let rd = directions[gid.x].xyz;
  results[gid.x * 2u] = skyValue(rd);
  results[gid.x * 2u + 1u] = vec4f(skyViewLutDirection(skyViewLutUv(rd)), 1.0);
}
`;
  const directions = [];
  for (let latitude = -85; latitude <= 85; latitude += 5) {
    for (let longitude = -180; longitude < 180; longitude += 15) {
      const lat = latitude * Math.PI / 180, lon = longitude * Math.PI / 180;
      directions.push([Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon), 0]);
    }
  }
  for (const rd of [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0]]) directions.push([...rd, 0]);
  const frames = [];
  for (const up of [[0, 1, 0], [0, -1, 0], [1, 0, 0], [0.6, 0.8, 0]])
    for (const h of [0, 348, 200000, 10000000]) frames.push([...up, h]);
  return { producer, consumer, directions, frames };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await buildSkyViewLutFixture()));
