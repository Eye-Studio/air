import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, openSync, closeSync, readSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { skyCameraContextSource, skyCameraContextCapture } from '../tools/sky-camera-context.mjs';

const hash = b => createHash('sha256').update(b).digest('hex');
const originalSha = '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596';
const capture = process.env.AIR_SPECULAR_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const { builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const fn = (s, n) => range(s, n).text;
const compact = s => s.replace(/\s+/g, '');
const decode = bytes => JSON.parse(bytes.subarray(16, 16 + bytes.readUInt32LE(8)));
let original;
if (existsSync(capture)) {
  const fd = openSync(capture, 'r');
  try {
    const h = Buffer.alloc(16);
    assert.equal(readSync(fd, h, 0, h.length, 0), h.length);
    assert.equal(h.subarray(0, 8).toString(), 'AIRSPC01');
    const b = Buffer.alloc(h.readUInt32LE(8));
    assert.equal(readSync(fd, b, 0, b.length, 16), b.length);
    original = JSON.parse(b);
  } finally { closeSync(fd); }
}
const solar = original?.manifest.stages.find(s => s.id === 'specularSolarLighting').code;
const contextLoad = '\n  let contextIndex = arrayLength(&specularStageRecords) - 1u;\n  let contextVisibility = specularStageRecords[contextIndex].leaf.color;';

test('context consumer replaces exactly four calls and preserves every other source byte', { skip: !solar }, () => {
  assert.equal(hash(solar), 'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f');
  const { precompute, consumer } = skyCameraContextSource(solar, range);
  const restored = consumer.replace(contextLoad, '')
    .replace('contextVisibility.x * contextVisibility.y * skyVisible',
      'sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir) * skyVisible')
    .replace('let sunViewOd = specularStageRecords[contextIndex].pad;',
      'let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);')
    .replace('let frameGlow = contextVisibility.z;', 'let frameGlow = sunInCameraFrame(sunDir);');
  assert.equal(restored, solar);
  const entry = range(precompute, 'specularMain'), oldEntry = range(solar, 'specularMain');
  assert.equal(precompute.slice(0, entry.start), solar.slice(0, oldEntry.start));
  assert.equal(precompute.slice(entry.end), solar.slice(oldEntry.end));
  const names = s => [...s.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  assert.deepEqual(names(precompute), names(solar));
  assert.deepEqual(names(consumer), names(solar));
  for (const name of names(solar)) {
    if (name !== 'specularMain') assert.equal(fn(precompute, name), fn(solar, name), `precompute ${name}`);
    if (name !== 'getSkyColorInternal') assert.equal(fn(consumer, name), fn(solar, name), `consumer ${name}`);
  }
  for (const bad of [null, '', solar + '\n', consumer, precompute]) {
    assert.throws(() => skyCameraContextSource(bad, range), /Audited Solar context source required/);
  }
});

test('precompute uses the same four helper arguments, atmosphere guard, and exact record fields', { skip: !solar }, () => {
  const { precompute, consumer } = skyCameraContextSource(solar, range);
  const main = fn(precompute, 'specularMain'), sky = fn(solar, 'getSkyColorInternal');
  assert.match(main, /if \(any\(gid != vec3u\(0u\)\)\) \{ return; \}/);
  assert.match(main, /let index = arrayLength\(&specularStageRecords\) - 1u;/);
  for (const line of ['let sunDir = normalize(u.sunDirIntensity.xyz);',
    'let localUp = normalize(uCamPos() - uBodyCenter());', 'if (u.atmosphereParams.z > 0.5) {']) {
    assert.ok(main.includes(line)); assert.ok(sky.includes(line));
  }
  const thickness = 'max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1)';
  assert.ok(main.includes(`let thickness = ${thickness};`));
  assert.ok(sky.includes(`let atmosphereThicknessForGlow = ${thickness};`));
  assert.ok(sky.includes('let atmosphereRadiusForSun = uGravityBodyRadius() + atmosphereThicknessForGlow;'));
  assert.ok(sky.includes('let scaleHeightForSun = BODY_ATMOSPHERE_SCALE_HEIGHT;'));
  assert.ok(compact(main).includes(compact('od = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, uGravityBodyRadius() + thickness, BODY_ATMOSPHERE_SCALE_HEIGHT);')));
  assert.match(main, /var od = 0\.0;/);
  assert.match(main, /specularStageRecords\[index\]\.pad = od;/);
  assert.ok(compact(main).includes(compact('specularStageRecords[index].leaf.color = vec3f(sunVisibilityFromCamera(sunDir), sunVisibilityFromScene(sunDir), sunInCameraFrame(sunDir));')));
  const writes = [...main.matchAll(/specularStageRecords\[index\]\.(\w+(?:\.\w+)?)\s*=/g)].map(m => m[1]);
  assert.deepEqual(writes, ['pad', 'leaf.color']);
  const newSky = fn(consumer, 'getSkyColorInternal');
  assert.match(newSky, /contextVisibility\.x \* contextVisibility\.y \* skyVisible/);
  assert.match(newSky, /if \(u\.atmosphereParams\.z > 0\.5\) \{\n    let sunViewOd = specularStageRecords\[contextIndex\]\.pad;/);
  assert.ok(newSky.includes('integrateAtmosphereSegment(rd, bodyBlockRay, false)'));
});

test('actual217 context capture reserves a fresh poisoned record and preserves all ordinary bytes', { skip: !original }, () => {
  const input = readFileSync(capture);
  assert.equal(hash(input), originalSha);
  const output = skyCameraContextCapture(input, range), actual = decode(output);
  assert.equal(hash(input), originalSha, 'input is immutable');
  const oldPayload = input.subarray(16 + input.readUInt32LE(8));
  const newPayload = output.subarray(16 + output.readUInt32LE(8));
  assert.equal(output.subarray(0, 8).toString(), 'AIRSPC01');
  assert.equal(output.readUInt32LE(12), input.readUInt32LE(12) + 384);
  assert.equal(output.length, 16 + output.readUInt32LE(8) + output.readUInt32LE(12));
  const resource = original.inputs.find(r => r.id === 'group2:0');
  const part = resource.parts[0], insert = part.offset + part.byteLength;
  assert.equal(part.byteLength, original.transport.plan.capacity * 384);
  assert.deepEqual(newPayload.subarray(0, insert), oldPayload.subarray(0, insert));
  assert.deepEqual(newPayload.subarray(insert + 384), oldPayload.subarray(insert));
  for (let at = insert; at < insert + 384; at += 4) assert.equal(newPayload.readUInt32LE(at), 0x7fc01234);
  const expected = structuredClone(original);
  const expectedResource = expected.inputs.find(r => r.id === 'group2:0'), expectedPart = expectedResource.parts[0];
  for (const r of [...expected.inputs, ...expected.output]) for (const p of r.parts) {
    if (p !== expectedPart && p.offset >= insert) p.offset += 384;
  }
  expectedPart.byteLength += 384; expectedResource.descriptor.size += 384;
  expected.transport.plan.capacity++; expected.transport.plan.scratchBytes += 384;
  const { precompute, consumer } = skyCameraContextSource(solar, range);
  const solarStage = expected.manifest.stages.find(s => s.id === 'specularSolarLighting');
  const preStage = { ...structuredClone(solarStage), id: 'specularSkyCamera', file: 'specular-sky-camera.wgsl', code: precompute };
  solarStage.code = consumer;
  expected.manifest.stages.splice(1, 0, preStage);
  expected.transport.schedule.splice(1, 0, { id: 'specularSkyCamera', readonly: false, depth: 1 });
  assert.deepEqual(actual, expected, 'only six-stage source/schedule and scratch/offset metadata change');
  assert.deepEqual(actual.transport.schedule.map(s => s.id), ['specularPrepare', 'specularSkyCamera',
    'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose']);
  assert.equal(actual.transport.passGrouping, 'grouped');
  assert.deepEqual(actual.transport.plan.tiles, original.transport.plan.tiles);
  const last = actual.transport.plan.capacity - 1;
  assert.equal(last, original.transport.plan.capacity);
  for (const tile of actual.transport.plan.tiles) {
    assert.ok(tile.width * tile.height <= last);
    assert.ok(tile.workgroupsX * 8 >= tile.width && tile.workgroupsY * 8 >= tile.height);
    assert.ok((tile.height - 1) * tile.width + tile.width - 1 < last);
  }
  for (const stage of actual.manifest.stages.filter(s => s.id !== 'specularSkyCamera')) {
    const main = fn(stage.code, 'specularMain');
    assert.ok(main.includes('let pixel = glassTilePixel(gid);'));
    assert.ok(main.indexOf('u32(pixel.x) >= dims.x') < main.indexOf('let recordIndex = glassTileRecordIndex(gid)'));
    assert.match(fn(stage.code, 'glassTilePixel'), /gid\.x >= glassTile\.extent\.x \|\| gid\.y >= glassTile\.extent\.y/);
  }
  assert.throws(() => skyCameraContextCapture(output, range), /Original217 sky context capture required/);
  assert.throws(() => skyCameraContextCapture(input.subarray(0, -1), range), /Original217 sky context capture required/);
  assert.throws(() => skyCameraContextCapture(new Uint8Array(input.subarray(0, 16)), range), /Original217 sky context capture required/);
});
