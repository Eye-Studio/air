import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import { createMassCapSideWGSL } from '../engine/water/mass-cap-side-source.mjs';
import { decodeGlassOpticalSnapshot } from '../engine/water/optical-snapshot.mjs';
import { createGlassOpticalTraceSource } from '../engine/water/optical-trace-source.mjs';

const SNAPSHOT = new URL(
  '../.air-agents/optical-snapshots/3d582c2cf6e2cbbfde05190b7a42db2dd5e226d42926c7182029b6b4ccd6d746.bin',
  import.meta.url,
);

function loadChunks() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.createContext(context);
  for (const name of ['ray-liquid.js', 'ray-liquid-sparse.js', 'glass-liquid-view.js']) {
    vm.runInContext(readFileSync(new URL(`../shaders/webgpu/${name}`, import.meta.url), 'utf8'), context);
  }
  return context.window.EngineShaderChunks.webgpuRay;
}

function analyticSource() {
  const capReaderSource = ['liquid-mass-cap', 'liquid-mass-cap-ray']
    .map((name) => readFileSync(new URL(`../shaders/compute/${name}.wgsl`, import.meta.url), 'utf8'))
    .join('\n') + '\n' + createMassCapSideWGSL() + '\n' + createComponentCapViewSource();
  return loadChunks().createGlassLiquidViewWGSL({
    surfaceModel: 'sparse-geometric', analyticCaps: true, capReaderSource,
  });
}

function sparseFn(source) {
  const start = source.indexOf('fn sparseLiquidFieldIntersectAfter(');
  const brace = source.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw Error('missing sparse function');
}

function snapshotShader() {
  if (!existsSync(SNAPSHOT)) return null;
  const bytes = new Uint8Array(readFileSync(SNAPSHOT));
  return decodeGlassOpticalSnapshot(bytes).header.shader;
}

test('optical trace preserves invalid-hit calls and layout bounds', () => {
  const source = analyticSource();
  const original = sparseFn(source);
  const invalids = original.split('return liquidInvalidHit();').length - 1;
  assert.ok(invalids > 0);
  assert.match(source, /medium:/);
  const { source: wgsl, sites, capSites } = createGlassOpticalTraceSource(source, {
    pixelIndex: 46369, width: 384, height: 384,
  });
  Object.freeze(wgsl);
  const sparse = sparseFn(wgsl);
  assert.equal(sparse.split('return liquidInvalidHit();').length - 1, 0);
  assert.equal(sparse.split('return glvTraceInvalid(').length - 1, invalids);
  assert.equal(sites.length, invalids);
  assert.ok(sites.every((site, id) => site.id === id && typeof site.anchor === 'string'));
  assert.ok(capSites.length > 0);
  assert.ok(capSites.every((site, id) => site.id === id && typeof site.anchor === 'string'));
  assert.match(wgsl, /fn glvTraceCapInvalid\(site:u32\)->MassCapRayInterval/);
  assert.match(wgsl, /glvTraceCapSite=0xffffffffu/);
  assert.match(wgsl, /trace\[1\]=vec4f\(f32\(glvTraceCapSite\),1.0,f32\(glvTraceCurrentEvent\),3.0\)/);
  assert.match(wgsl, /trace\[2\]=c;trace\[3\]=vec4f\(floor,rayMin,min\(\(\*best\).t,1.0e4\),f32\(feature\)\)/);
  // Instrument only the generic interval: own-boundary arithmetic is untouched.
  const boundary = wgsl.slice(wgsl.indexOf('fn massCapRayIntervalFromBoundary('),
    wgsl.indexOf('fn massCapRayIntervalFromBoundary(') + 400);
  assert.doesNotMatch(boundary, /glvTraceCapInvalid/);
  assert.match(wgsl, /fn glvTraceInvalid\(site: u32\) -> LiquidFieldHit/);
  assert.match(wgsl, /return liquidInvalidHit\(\);/);
  assert.match(wgsl, /@group\(0\) @binding\(4\) var<storage, read_write> trace: array<vec4f>;/);
  assert.match(wgsl, /var<private> glvTraceSelected: bool/);
  assert.match(wgsl, /var<private> glvTraceEventSlot: u32/);
  assert.match(wgsl, /all\(floor\(in\.pos\.xy\) == vec2f\(289\.0, 120\.0\)\)/);
  assert.match(wgsl, /glvTraceEventSlot < 63u/);
  assert.match(wgsl, /4u \+ 8u \* glvTraceN/);
  assert.match(wgsl, /min\(glvTraceEventSlot, 63u\)/);
  assert.match(wgsl, /trace\[0\].*select\(0.0,1.0,glvTraceTruncated\)/);
  assert.match(wgsl, /trace\[1\] = vec4f\(f32\(site\), 1\.0, f32\(glvTraceCurrentEvent\), select/);
  assert.match(wgsl, /if\(site!=\d+u && site!=\d+u\)\{\s*trace\[2\]=vec4f\(0.0\);trace\[3\]=vec4f\(0.0\)/);
  assert.match(wgsl, /trace\[3\]=vec4f\(span,tLo,tHi,tExit\)/);
  assert.match(wgsl, /trace\[508\]=vec4f\(vec3f\(vec3i\(ix,iy,iz\)\),f32\(tileIndex\)\)/);
  assert.match(wgsl, /if \(root < 0\.0\) \{\s*if \(glvTraceSelected\) \{\s*trace\[2\] = poly;/);
  assert.match(wgsl, /trace\[508\] = vec4f\(lo, 0\.0\);/);
  assert.match(wgsl, /trace\[511\] = vec4f\(dens\[4\], dens\[5\], dens\[6\], dens\[7\]\);/);
  assert.match(wgsl, /for \(var guard = 0u; guard < 64u;/);
  assert.match(wgsl, /f32\(path\.medium\)/);
  assert.match(wgsl, /glvBoundaryPoint\(path, hit, pose, dims\)/);
  const writes = [...wgsl.matchAll(/trace\[(\d+)\]/g)].map((m) => Number(m[1]));
  assert.equal(Math.max(...writes), 511);
  assert.ok(writes.every((n) => n < 512));
  assert.equal(4 + 8 * 63, 508);
  const frozen = snapshotShader();
  if (frozen) {
    const again = createGlassOpticalTraceSource(frozen, { pixelIndex: 46369, width: 384, height: 384 });
    assert.equal(again.sites.length, invalids);
    assert.match(again.source, /path\.medium/);
  }
});

test('optical trace diagnostic guards fail closed', () => {
  const source = analyticSource();
  const opts = { pixelIndex: 0, width: 96, height: 96 };
  assert.throws(() => createGlassOpticalTraceSource(source, { pixelIndex: -1, width: 96, height: 96 }), /invalid pixel/);
  assert.throws(() => createGlassOpticalTraceSource(source, { pixelIndex: 96 * 96, width: 96, height: 96 }), /invalid pixel/);
  assert.throws(() => createGlassOpticalTraceSource(source, { pixelIndex: 0, width: 385, height: 384 }), /invalid pixel/);
  assert.throws(() => createGlassOpticalTraceSource(source, { pixelIndex: 0.5, width: 96, height: 96 }), /invalid pixel/);
  assert.throws(() => createGlassOpticalTraceSource('', opts), /missing source/);
  const density = loadChunks().createGlassLiquidViewWGSL({ surfaceModel: 'density' });
  assert.throws(() => createGlassOpticalTraceSource(density, opts), /optical trace/);
  assert.throws(() => createGlassOpticalTraceSource(source.replace('fn fsMain(', 'fn fsMainAlt('), opts), /missing fsMain/);
  assert.throws(() => createGlassOpticalTraceSource(source + '\nfn fsMain() {}\n', opts), /duplicate fsMain/);
  const hooked = createGlassOpticalTraceSource(source, opts).source;
  assert.doesNotMatch(source, /@binding\(4\)/);
  assert.match(hooked, /@binding\(4\)/);
});
