// Only the literal old trace hash uses entry-v0; active exports use current WGSL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRayTransport, loadEntryNormalV0Transport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { exportApertureVisibility, profiles } from '../native/tools/export-aperture-visibility.mjs';
import { packApertureVisibilityFrame, APERTURE_VISIBILITY_FRAME_BYTES, APERTURE_VISIBILITY_TILE_SIZE }
  from '../engine/render/aperture-visibility-frame.mjs';

test('optical packet is immutable16B with f32 unit-disc admission and explicit Off', () => {
  assert.equal(APERTURE_VISIBILITY_FRAME_BYTES, 16); assert.equal(APERTURE_VISIBILITY_TILE_SIZE, 8);
  const lens = [.6, .8], packet = packApertureVisibilityFrame({ lens, enabled: true }); lens[0] = 0;
  const words = new Float32Array(packet.buffer);
  assert.equal(packet.length, 16); assert.ok(words[0] > .59);
  assert.ok(words[0] ** 2 + words[1] ** 2 <= 1); assert.deepEqual(Array.from(words.slice(2)), [1, 0]);
  assert.equal(new Float32Array(packApertureVisibilityFrame({ lens: [1, 0] }).buffer)[2], 0);
  assert.notEqual(packet.buffer, packApertureVisibilityFrame({ lens: [.6, .8], enabled: true }).buffer);
  for (const options of [undefined, { lens: [1, 1] }, { lens: [NaN, 0] }, { lens: [Infinity, 0] },
    { lens: Array(2) }, { lens: [0, 0], enabled: 1 }]) assert.throws(() => packApertureVisibilityFrame(options), RangeError);
});

test('current optical visibility uses canonical geometry and lens origin/direction after demand guards', async () => {
  const { ray, manifest, builder } = await loadRayTransport('glass');
  const code = manifest.buildRayPassWGSL(ray, 'apertureVisibility', profiles[1].params);
  const entry = builder.functionRange(code, 'apertureVisibilityMain').text;
  assert.equal((code.match(/@compute/g) || []).length, 1);
  assert.match(code, /@group\(2\) @binding\(0\) var<uniform> apertureSample: vec4f/);
  assert.match(code, /@group\(2\) @binding\(1\) var apertureDemand: texture_2d<u32>/);
  assert.ok(entry.indexOf('textureLoad(apertureDemand') < entry.indexOf('traceScene('));
  assert.ok(entry.indexOf('textureDimensions(apertureDemand)') < entry.indexOf('textureLoad(apertureDemand'));
  assert.match(entry, /gid\.z != 0u/); assert.match(entry, /apertureSample\.z != 1\.0/);
  assert.match(entry, /let opticalOn = select\(0\.0, 1\.0, any\(apertureSample\.xy != vec2f\(0\.0\)\)\)/);
  assert.match(entry, /proCameraPos\(baseUv, apertureSample\.xy, opticalOn\)/);
  assert.match(entry, /proCameraRay\(baseUv, apertureSample\.xy, opticalOn\)/);
  assert.match(entry, /storePrimaryHit\(pixel, traceScene\(origin, direction\)\)/);
  assert.doesNotMatch(code, /fn (shadeHit|finishOptics|pathIndirect|sunAtmosphereColor)\(/);
  assert.equal(Array.from(manifest.PRO_RENDER_PASS_ORDER).includes('apertureVisibility'), false);
  assert.equal(Array.from(manifest.PRO_RENDER_AUXILIARY_ORDER).includes('apertureVisibility'), false);
});

test('entry-v0 historical: ordinary current trace source is unchanged by optional producer registration', async () => {
  const { ray, manifest } = await loadEntryNormalV0Transport('glass');
  const code = manifest.buildRayPassWGSL(ray, 'trace', CURRENT_SPECULAR_PARAMS);
  assert.equal(createHash('sha256').update(code).digest('hex'), 'cfd6712d96424c3a52543adaab33dbb6ba498e6f17d781de07f30f1d02ee6b78');
});

test('all native optional exports equal the same current shared source and do not request runtime', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'air-aperture-export-'));
  try {
    const output = join(temp, 'new'), result = await exportApertureVisibility(output);
    assert.equal(result.runtimeActivated, false); assert.equal(result.radianceProduced, false);
    assert.equal(result.records.length, 5); assert.deepEqual(result.workgroupSize, [8, 8, 1]);
    const { ray, manifest } = await loadRayTransport('glass');
    for (const profile of result.records) {
      const code = await readFile(join(output, profile.file), 'utf8');
      assert.equal(code, manifest.buildRayPassWGSL(ray, 'apertureVisibility', profile.params));
      assert.equal(Buffer.byteLength(code), profile.bytes);
      assert.equal(createHash('sha256').update(code).digest('hex'), profile.sha256);
    }
    await assert.rejects(exportApertureVisibility(output), /EEXIST/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
