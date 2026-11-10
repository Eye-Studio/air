import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { RENDER_TICK_SOURCE_PINS, restorePreRenderTickSource, hasRenderTickSourceRevision,
  HISTORICAL_INDIRECT_TICK, restoreHistoricalIndirectTick } from './helpers/render-tick-source-revision.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {restorePreSkyIndirectHost} from './helpers/sky-indirect-host-revision.mjs';
import {restoreLegacyRocketRenderer} from './helpers/rocket-render-host-revision.mjs';
import {restorePreStellarRuntimeManifest} from './helpers/stellar-source-revision.mjs';
import {restoreSolarPacketSource} from './helpers/solar-packet-source-revision.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
for (const [path, pins] of Object.entries(RENDER_TICK_SOURCE_PINS)) {
  test(`historical source only: exact whole-file tick reversal and drift rejection: ${path}`, async () => {
    const raw = restoreSolarPacketSource(path, await readFile(new URL('../' + path, import.meta.url), 'utf8'));
    const current=path==='rhi/webgpu.js'?restorePreSkyIndirectHost(raw):
      path==='native/src/gfx/renderer.rs'?restoreLegacyRocketRenderer(raw):
      path==='shaders/webgpu/ray-pass-manifest.js'?restorePreStellarRuntimeManifest(raw):raw;
    if(path==='rhi/webgpu.js')assert.throws(()=>restorePreSkyIndirectHost(raw+'\n// drift\n'),/Unreviewed/);
    assert.equal(sha(current), pins.after);
    const previous = restorePreRenderTickSource(path, current);
    assert.equal(sha(previous), pins.before);
    assert.notEqual(previous, current);
    assert.equal(restorePreRenderTickSource(path, previous), previous);
    assert.equal(restorePreRenderTickSource(path, current.replaceAll('\n', '\r\n')), previous);
    for (const source of [current + '\n// unreviewed\n', previous + '\n// unreviewed\n', current.slice(1),
      current.replace(/stochasticSampleTick|stochastic_sample_tick|renderSampleTick/, 'unreviewedTick')]) {
      assert.notEqual(source, current);
      assert.throws(() => restorePreRenderTickSource(path, source), /Unreviewed render tick source/);
    }
    assert.throws(() => restorePreRenderTickSource(path, null), /source string/);
  });
}

test('unreviewed paths reject instead of silently exempting a source', () => {
  assert.equal(hasRenderTickSourceRevision('shaders/webgpu/ray-header.js'), false);
  assert.throws(() => restorePreRenderTickSource('shaders/webgpu/ray-header.js', ''), /Unreviewed render tick path/);
});

test('historical generated stanza reversal equals explicit opt-out; current indirect default stays enabled', async () => {
  const h = await loadRayTransport('glass');
  const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false };
  const current = h.manifest.buildRayPassWGSL(h.ray, 'indirect', params);
  const historical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { ...params, renderSampleTick: false });
  assert.ok(current.includes(HISTORICAL_INDIRECT_TICK.after));
  assert.notEqual(current, historical);
  assert.equal(restoreHistoricalIndirectTick(current), historical);
  assert.equal(restoreHistoricalIndirectTick(historical), historical);
  for (const mutated of [current.replace('tick = u32(u.prevCamUp.w) - 1u;', 'tick = 1u;'),
    current + HISTORICAL_INDIRECT_TICK.after, current + HISTORICAL_INDIRECT_TICK.before]) {
    assert.throws(() => restoreHistoricalIndirectTick(mutated));
  }
  const unrelated = 'fn unrelated() {}';
  assert.equal(restoreHistoricalIndirectTick(unrelated), unrelated);
  assert.throws(() => restoreHistoricalIndirectTick(unrelated + HISTORICAL_INDIRECT_TICK.after));
});
