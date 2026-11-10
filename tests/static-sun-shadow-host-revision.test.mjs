import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { restorePreStaticSunShadowHost, STATIC_SUN_SHADOW_HOST_REVERSALS } from './helpers/static-sun-shadow-host-revision.mjs';
import { restorePrePointSkyHost } from './helpers/point-sky-host-revision.mjs';
import { restorePreSkyIndirectHost } from './helpers/sky-indirect-host-revision.mjs';
import { RENDER_TICK_SOURCE_PINS, restorePreRenderTickSource } from './helpers/render-tick-source-revision.mjs';
import {restorePreForestGrassHost} from './helpers/forest-grass-host-revision.mjs';
import {restoreBeforeSkyQueryHost} from './helpers/sky-query-host-revision.mjs';

const root = new URL('../', import.meta.url);
const normalize = source => source.toString().replaceAll('\r\n', '\n');
const current = restoreBeforeSkyQueryHost(normalize(readFileSync(new URL('rhi/webgpu.js', root))));
const sha = source => createHash('sha256').update(source).digest('hex');
const head = restorePreStaticSunShadowHost(current);
// Reviewed HEAD 1ffe2b98b host, before the uncommitted static sunlight wiring.
// Pin this NEW boundary rather than consulting a moving HEAD after integration.
const reviewedHeadHash = '6113c5c7964cb1e86ca92e3ffb1b08ec5872459ec1bbd6b23c409ebc31f44586';

test('reviewed shadow reversal restores reviewed HEAD exact normalized bytes', () => {
  assert.notEqual(current, head, 'Fixture requires the reviewed shadow integration');
  assert.equal(sha(head), reviewedHeadHash);
  assert.equal(restorePreStaticSunShadowHost(current), head);
  assert.equal(restorePreStaticSunShadowHost(Buffer.from(current)), head);
  assert.equal(restorePreStaticSunShadowHost(current.replaceAll('\n', '\r\n')), head);
  assert.equal(restorePreStaticSunShadowHost(head), head);
});

test('each reviewed shape is mandatory, unique and spelling-exact', () => {
  const reviewedCurrent=restorePreForestGrassHost(current);
  for (const [after] of STATIC_SUN_SHADOW_HOST_REVERSALS) {
    assert.equal(reviewedCurrent.split(after).length, 2);
    assert.throws(() => restorePreStaticSunShadowHost(reviewedCurrent.replace(after, '')), /Unreviewed static Sun shadow/);
    assert.throws(() => restorePreStaticSunShadowHost(reviewedCurrent + '\n' + after), /Unreviewed static Sun shadow/);
    assert.throws(() => restorePreStaticSunShadowHost(reviewedCurrent.replace(after, after.replace(/\S/, 'X'))), /Unreviewed static Sun shadow/);
  }
});

test('late-raster preparation and pre-fog draw reverse exactly without hiding new drift', () => {
  const preparation = STATIC_SUN_SHADOW_HOST_REVERSALS.filter(([after]) => after.includes('EngineLateRasterAtmosphere.create'));
  const draw = STATIC_SUN_SHADOW_HOST_REVERSALS.filter(([after]) => after.includes('copyLateRasterAtmosphereInput'));
  assert.equal(preparation.length, 1);
  assert.equal(draw.length, 1);
  assert.match(preparation[0][1], /EngineLocalFog.create\(device\)/);
  assert.equal(draw[0][1], '');
  assert.doesNotMatch(head, /EngineLateRasterAtmosphere|copyLateRasterAtmosphereInput|localFogPass\.atmosphere/);
  assert.equal(sha(head), reviewedHeadHash);
  for (const marker of ['EngineLateRasterAtmosphere', 'copyLateRasterAtmosphereInput']) {
    assert.throws(() => restorePreStaticSunShadowHost(current + `\n${marker};\n`), /remainder/);
  }
  assert.throws(() => restorePreStaticSunShadowHost(current.replace(
    'frame.enableAtmosphere>0.5', 'frame.enableAtmosphere>=0.5')), /Unreviewed static Sun shadow/);
});

test('only reviewed edits reverse; unrelated drift remains visible to historical authentication', () => {
  const drift = '\n// unrelated host drift\n';
  assert.equal(restorePreStaticSunShadowHost(current + drift), head + drift);
  assert.throws(() => restorePrePointSkyHost(current + drift), /Unreviewed/);
  assert.throws(() => restorePreStaticSunShadowHost(current + '\nstaticSunSnapshot;\n'), /remainder/);
  assert.throws(() => restorePreStaticSunShadowHost(null), /source string/);
});

test('existing migrations restore original point/sky/render-tick receipts without repinning', () => {
  assert.equal(restorePrePointSkyHost(current), restorePrePointSkyHost(head));
  const historical = restorePreSkyIndirectHost(current), pins = RENDER_TICK_SOURCE_PINS['rhi/webgpu.js'];
  assert.equal(sha(historical), pins.after);
  assert.equal(sha(restorePreRenderTickSource('rhi/webgpu.js', historical)), pins.before);
  assert.equal(historical, restorePreSkyIndirectHost(head));
});
