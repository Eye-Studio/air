// Exact retained-source reuse experiment; not an ordinary transport ABI.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const originalSha = '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596';
const solarSha = 'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Sky context source anchor changed');
  return source.replace(before, after);
}
export function skyCameraContextSource(source, range) {
  if (typeof source !== 'string' || hash(source) !== solarSha) throw Error('Audited Solar context source required');
  const entry = range(source, 'specularMain');
  const precompute = source.slice(0, entry.start) + `fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid != vec3u(0u))) { return; }
  let index = arrayLength(&specularStageRecords) - 1u;
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  var od = 0.0;
  if (u.atmosphereParams.z > 0.5) {
    let thickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
    od = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir,
      uGravityBodyRadius() + thickness, BODY_ATMOSPHERE_SCALE_HEIGHT);
  }
  specularStageRecords[index].pad = od;
  specularStageRecords[index].leaf.color = vec3f(sunVisibilityFromCamera(sunDir),
    sunVisibilityFromScene(sunDir), sunInCameraFrame(sunDir));
}` + source.slice(entry.end);
  const sky = range(source, 'getSkyColorInternal');
  let body = once(sky.text, '  let sunDir = normalize(u.sunDirIntensity.xyz);',
    `  let sunDir = normalize(u.sunDirIntensity.xyz);
  let contextIndex = arrayLength(&specularStageRecords) - 1u;
  let contextVisibility = specularStageRecords[contextIndex].leaf.color;`);
  body = once(body, 'sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible',
    'contextVisibility.x * contextVisibility.y * skyVisible');
  body = once(body,
    'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)',
    'specularStageRecords[contextIndex].pad');
  body = once(body, 'let frameGlow = sunInCameraFrame(sunDir);', 'let frameGlow = contextVisibility.z;');
  return { precompute, consumer: source.slice(0, sky.start) + body + source.slice(sky.end) };
}

export function skyCameraContextCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || hash(bytes) !== originalSha) throw Error('Original217 sky context capture required');
  const size = bytes.readUInt32LE(8), meta = JSON.parse(bytes.subarray(16, 16 + size));
  const payload = bytes.subarray(16 + size), resource = meta.inputs.find(r => r.id === 'group2:0');
  const part = resource.parts[0], insert = part.offset + part.byteLength;
  if (meta.transport.plan.recordStride !== 384 || resource.descriptor.size !== 384 * meta.transport.plan.capacity) {
    throw Error('Exact scratch capacity required');
  }
  // A fresh poisoned record, never padding or a record ordinary tiles can write.
  const tail = Buffer.alloc(384);
  for (let at = 0; at < tail.length; at += 4) tail.writeUInt32LE(0x7fc01234, at);
  for (const r of [...meta.inputs, ...meta.output]) for (const p of r.parts) {
    if (p !== part && p.offset >= insert) p.offset += tail.length;
    else if (p !== part && p.offset + p.byteLength > insert) throw Error('Scratch insertion overlap');
  }
  part.byteLength += tail.length; resource.descriptor.size += tail.length;
  meta.transport.plan.capacity++;
  meta.transport.plan.scratchBytes += tail.length;
  const solar = meta.manifest.stages.find(s => s.id === 'specularSolarLighting');
  const { precompute, consumer } = skyCameraContextSource(solar.code, range);
  const stage = { ...structuredClone(solar), id: 'specularSkyCamera', file: 'specular-sky-camera.wgsl', code: precompute };
  solar.code = consumer;
  // Per-tile ordering provides the same storage visibility already used for leaves.
  meta.manifest.stages.splice(1, 0, stage);
  meta.transport.schedule.splice(1, 0, { id: stage.id, readonly: false, depth: 1 });
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length + tail.length, 12);
  return Buffer.concat([header, json, payload.subarray(0, insert), tail, payload.subarray(insert)]);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  const output = skyCameraContextCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(hash(output));
}
