import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { exportApertureDirect } from '../native/tools/export-aperture-direct.mjs';

const host = await loadRayTransport('direct');
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, lineLighting: false };
const build = p => host.manifest.buildDirectTransportWGSL(host.ray, p);
const adapt = graph => host.window.EngineDirectTransportBuilder.createApertureDirectTransport(graph);
const fn = (code, name) => host.builder.functionRange(code, name).text;

test('optical Direct retains five small stages,16B scratch records and original graph bytes', () => {
  const graph = build(params), before = JSON.stringify(graph), result = adapt(graph);
  assert.equal(JSON.stringify(graph), before); assert.deepEqual(Object.keys(result.files), Object.keys(graph.files));
  assert.equal(result.manifest.bytesPerPixel, 16); assert.deepEqual(result.manifest.tileABI, graph.manifest.tileABI);
  assert.deepEqual(JSON.parse(JSON.stringify(result.manifest.apertureSampleABI)),
    { group: 3, binding: 0, bytes: 16, fields: ['lensX', 'lensY', 'enabled', 'reservedZero'] });
  assert.equal(result.manifest.apertureDemandABI.tileSize, 8);
  for (const [name, code] of Object.entries(result.files)) {
    assert.equal((code.match(/@compute/g) || []).length, 1, name);
    const main = fn(code, 'directMain');
    assert.ok(main.indexOf('apertureDirectSelected(gid)') < main.indexOf('loadPrimaryHit('));
    assert.ok(main.indexOf('apertureDirectSelected(gid)') < main.indexOf('directStageRecords'));
    assert.match(main, /let camPos = apertureDirectCameraPos\(\)/);
    assert.match(main, /proCameraRay\(baseUv, apertureSample\.xy, apertureDirectOpticalOn\(\)\)/);
    const guard = fn(code, 'apertureDirectSelected');
    assert.match(guard, /gid\.z != 0u/); assert.match(guard, /viewSize - glassTile\.origin/);
    assert.ok(guard.indexOf('textureDimensions(apertureDemand)') < guard.indexOf('textureLoad(apertureDemand'));
  }
});

test('sampled camera legs move while nominal precision anchors and authored lights stay unchanged', () => {
  const graph = build({ ...params, worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' });
  const result = adapt(graph);
  let cameraLegs = 0, anchors = 0;
  for (const [name, before] of Object.entries(graph.files)) {
    const after = result.files[name];
    for (const match of before.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      const body = fn(before, match[1]);
      if (!body.includes('uCamPos()')) continue;
      if (['integrateAtmosphereSegment', 'sunVisibilityFromCamera', 'sunVisibilityFromScene',
        'getSkyColorInternal', 'getPrimarySkyColorFromProMiss'].includes(match[1])) {
        assert.equal(fn(after, match[1]), body.replaceAll('uCamPos()', 'apertureDirectCameraPos()')); cameraLegs++;
      } else if (match[1] !== 'directMain') {
        assert.equal(fn(after, match[1]), body); anchors++;
      }
    }
    for (const functionName of ['shadeLocalInternal', 'shadeSolarInternal', 'shadeSolarVisibility'])
      if (before.includes(`fn ${functionName}(`)) assert.equal(fn(after, functionName), fn(before, functionName));
    assert.match(fn(after, 'apertureDirectOrigin'), /aperturePinholeCamPos\(\)/);
  }
  assert.ok(cameraLegs >= 4 && anchors >= 5);
});

test('unsupported topology, deferred sky and double specialization fail closed', () => {
  const graph = build(params);
  assert.throws(() => adapt(build({ ...params, primaryWater: true })), /nondeferred dry compact/);
  assert.throws(() => adapt(build({ ...params, worldGeometry: true, primarySkyDeferred: true })), /nondeferred dry compact/);
  assert.throws(() => adapt(adapt(graph)), /collision/);
  const changed = structuredClone(graph), name = Object.keys(changed.files)[0];
  changed.files[name] = changed.files[name].replace('getSkyColorInternal(rd:', 'unreviewedSky(rd:')
    .replaceAll('getSkyColorInternal(', 'unreviewedSky(');
  assert.throws(() => adapt(changed), /Unaudited camera-origin consumer: unreviewedSky/);
});

test('optional native export retains the same three dry profiles and five shader stages', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'air-aperture-direct-'));
  try {
    const output = join(temp, 'new'), result = await exportApertureDirect(output);
    assert.equal(result.records.length, 15); assert.equal(result.runtimeActivated, false);
    assert.equal(result.nagaValidated, false); assert.deepEqual(result.validations, []);
    for (const record of result.records) {
      const graph = adapt(build(record.params)), stage = record.file.split('/')[1];
      const code = await readFile(join(output, record.file), 'utf8');
      assert.equal(code, graph.files[stage]); assert.equal(Buffer.byteLength(code), record.bytes);
      assert.equal(createHash('sha256').update(code).digest('hex'), record.sha256);
    }
    await assert.rejects(exportApertureDirect(output), /EEXIST/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
