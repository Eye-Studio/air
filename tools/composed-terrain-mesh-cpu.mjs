import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { buildRocketPadProfileFixture } from './helpers/rocket-pad-profile-fixture.mjs';
import { createPointProfileFetch } from './helpers/point-profile-fetch.mjs';
import { withRocketNearGroundCamera } from './helpers/rocket-near-ground-fixture.mjs';
import { withRocketCameraRelief } from './helpers/rocket-camera-relief-fixture.mjs';
import { createRebasedStaticMeshQuery } from '../engine/render/rebased-static-mesh-query.mjs';
import { createStaticMeshDomain } from '../engine/render/static-mesh-domain.mjs';

export async function run([origin, output]) {
  await mkdir(output);
  let fixture = await buildRocketPadProfileFixture({ pointFetch: createPointProfileFetch(origin) });
  fixture = withRocketNearGroundCamera(fixture);
  fixture = await withRocketCameraRelief(fixture, origin);
  const { scene, metadata } = fixture;
  assert.equal(scene.relief[0], 4, 'Actual actor/camera composition required');
  const scope = vm.createContext({ window: {}, Math, Float64Array, Float32Array, Uint32Array, Uint16Array, Uint8Array,
    setTimeout, clearTimeout, performance, DOMException });
  vm.runInContext(await readFile(new URL('../engine/terrain/height-grid.js', import.meta.url), 'utf8'), scope);
  const T = scope.window.EngineTerrainHeightGrid, xyz = a => ({ x: a[0], y: a[1], z: a[2] });
  const geo = scene.world.worldToGeodetic(xyz(metadata.targetWorld), scene.body);
  const patch = await T.createGeographicPatchAsync({ world: scene.world, body: scene.body, lat: geo.lat, lon: geo.lon,
    halfExtent: 128, spacing: 4, verticalDatum: T.EGM2008_VERTICAL_DATUM,
    sampleHeight: (lat, lon) => scene.payload.relief.sampleHeight(lat, lon) });
  const vec = v => [v.x, v.y, v.z];
  const axes = [vec(patch.frame.east), vec(patch.frame.up), vec(patch.frame.north).map(v => -v)];
  const anchor = vec(patch.frame.origin), uvs = new Float32Array(patch.mesh.vertexCount * 2);
  for (let i = 0; i < patch.mesh.vertexCount; i++) {
    uvs[i * 2] = (patch.mesh.positions[i * 3] + 128) / 256;
    uvs[i * 2 + 1] = (patch.mesh.positions[i * 3 + 2] + 128) / 256;
  }
  const prepared = createRebasedStaticMeshQuery({ anchor, queryOrigin: anchor, axes, meshes: [{ ...patch.mesh, uvs, materialIndex: 0 }] });
  const domain = createStaticMeshDomain(prepared.meshes, prepared.frame.axes);
  const body0 = { ...scene.body, center: { x: 0, y: 0, z: 0 } };
  const frame0 = scene.world.geographicFrame({ lat: geo.lat, lon: geo.lon, height: patch.descriptor.anchorHeight }, body0);
  const residuals = [];
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const x = -119 + i * 32, z = -117 + j * 32, y = patch.sampleMeshHeight(x, z), point = {};
    for (const key of ['x', 'y', 'z']) point[key] = frame0.origin[key] + x * frame0.east[key] + y * frame0.up[key] - z * frame0.north[key];
    const location = scene.world.worldToGeodetic(point, body0);
    const sourceHeight = scene.payload.relief.sampleHeight(location.lat, location.lon);
    residuals.push({ x, z, meshRadialHeight: location.height, sourceHeight, residual: location.height - sourceHeight });
  }
  const save = (name, value) => writeFile(join(output, name), value, { flag: 'wx' });
  for (const key of ['positions', 'normals', 'uvs', 'indices']) {
    const array = prepared.meshes[0][key]; await save(key + '.bin', Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  }
  await save('geometry.bin', Buffer.from(prepared.packet.data.buffer));
  await save('normals-packet.bin', Buffer.from(prepared.packet.normals.buffer));
  const sourceBytes = Buffer.from(scene.relief.buffer, scene.relief.byteOffset, scene.relief.byteLength);
  const report = { sourceVersion: scene.relief[0], sourceBytes: sourceBytes.length,
    sourceSHA256: createHash('sha256').update(sourceBytes).digest('hex'), geographic: { lat: geo.lat, lon: geo.lon },
    halfExtent: 128, spacing: 4, vertices: patch.mesh.vertexCount, triangles: patch.mesh.triangleCount,
    frame: prepared.frame, domain, actorKey: scene.payload.relief.pointRegion?.key,
    residuals, maxSampledAbsoluteResidual: Math.max(...residuals.map(r => Math.abs(r.residual))),
    cameraResidency: metadata.cameraResidency, roundingMeters: prepared.maxObservedComponentRoundingMeters,
    scope: 'Actual CPU v4 sampler to existing height-grid and shared triangle packet. Diagnostic UVs only. Not GPU field equivalence, photo mapping, runtime integration or performance acceptance.' };
  await save('report.json', JSON.stringify(report, null, 2)); return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify({ sourceVersion: r.sourceVersion, sourceSHA256: r.sourceSHA256, vertices: r.vertices, triangles: r.triangles, roundingMeters: r.roundingMeters }))).catch(e => { console.error(e); process.exitCode = 1; });
