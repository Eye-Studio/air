import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWaterSecondaryGeometryWGSL,
  selectWaterSecondarySurfaceEvent,
  WATER_SECONDARY_EVENT as E,
  WATER_SURFACE_QUERY_STATUS as QS,
} from '../shaders/webgpu/water-secondary-geometry.mjs';

test('known nearest hits: opaque, wave, radial under HIT/MISS', () => {
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.MISS, opaqueT: 2, radialT: 5 }),
    { kind: E.OPAQUE, t: 2 },
  );
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.HIT, waveT: 1.5, opaqueT: 4, radialT: 3 }),
    { kind: E.WAVE, t: 1.5 },
  );
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.HIT, waveT: 8, opaqueT: -1, radialT: 3 }),
    { kind: E.RADIAL, t: 3 },
  );
});

test('opaque exact-tie precedence over wave and radial', () => {
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.HIT, waveT: 2, opaqueT: 2, radialT: -1 }),
    { kind: E.OPAQUE, t: 2 },
  );
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.MISS, opaqueT: 3, radialT: 3 }),
    { kind: E.OPAQUE, t: 3 },
  );
});

test('empty air miss selects miss (no fabricated wave)', () => {
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.MISS, opaqueT: -1, radialT: -1 }),
    { kind: E.MISS, t: -1 },
  );
});

test('malformed checked payloads are invalid, never empty space', () => {
  for (const waveT of [-1, 0, NaN, Infinity]) {
    assert.deepEqual(selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.HIT, waveT }),
      { kind: E.INVALID, t: -1 });
  }
  for (const unresolvedLo of [-1, NaN, Infinity]) {
    assert.deepEqual(selectWaterSecondarySurfaceEvent({ surfaceStatus: QS.EXHAUSTED, unresolvedLo, opaqueT: 1 }),
      { kind: E.INVALID, t: -1 });
  }
});

test('exhaustion with no known event before unresolved lower', () => {
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({
      surfaceStatus: QS.EXHAUSTED, unresolvedLo: 1.0, opaqueT: -1, radialT: -1,
    }),
    { kind: E.EXHAUSTED, t: -1 },
  );
});

test('exhaustion: known event strictly before unresolved.x wins', () => {
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({
      surfaceStatus: QS.EXHAUSTED, unresolvedLo: 5, opaqueT: 2, radialT: 4,
    }),
    { kind: E.OPAQUE, t: 2 },
  );
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({
      surfaceStatus: QS.EXHAUSTED, unresolvedLo: 5, opaqueT: -1, radialT: 3,
    }),
    { kind: E.RADIAL, t: 3 },
  );
});

test('exhaustion: event equal or after unresolved.x does not win', () => {
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({
      surfaceStatus: QS.EXHAUSTED, unresolvedLo: 4, opaqueT: 4, radialT: -1,
    }),
    { kind: E.EXHAUSTED, t: -1 },
  );
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({
      surfaceStatus: QS.EXHAUSTED, unresolvedLo: 4, opaqueT: 6, radialT: 5,
    }),
    { kind: E.EXHAUSTED, t: -1 },
  );
});

test('invalid never collapses to miss/sky event', () => {
  assert.deepEqual(
    selectWaterSecondarySurfaceEvent({
      surfaceStatus: QS.INVALID, waveT: 1, opaqueT: 0.5, radialT: 2,
    }),
    { kind: E.INVALID, t: -1 },
  );
});

test('both production consumers route through checked query and shared selector', () => {
  const source = createWaterSecondaryGeometryWGSL();
  assert.equal((source.match(/let surface = queryWaterSurface\(ro, rd\)/g) || []).length, 2);
  assert.equal((source.match(/waterSecondarySelectSurfaceEvent\(/g) || []).length, 3);
  assert.match(source, /fn waterSecondarySelectSurfaceEvent\(/);
  assert.match(source, /fn waterSecondaryResolveChild\(/);
  assert.match(source, /fn traceWaterSecondaryGeometry\(/);
  const resolve = source.slice(source.indexOf('fn waterSecondaryResolveChild('));
  const resolveBody = resolve.slice(0, resolve.indexOf('\nfn traceWaterSecondaryGeometry('));
  const traceBody = source.slice(source.indexOf('fn traceWaterSecondaryGeometry('));
  assert.match(resolveBody, /queryWaterSurface\(ro, rd\)/);
  assert.match(resolveBody, /waterSecondarySelectSurfaceEvent\(/);
  assert.match(traceBody, /queryWaterSurface\(ro, rd\)/);
  assert.match(traceBody, /waterSecondarySelectSurfaceEvent\(/);
  assert.equal(source.includes('intersectWaterSurface(ro, rd)'), false);
  assert.match(resolveBody, /bestKind == 4u/);
  assert.match(resolveBody, /WATER_SEC_EXHAUSTED/);
  assert.match(resolveBody, /bestKind == 5u/);
  assert.match(resolveBody, /WATER_SEC_UNSUPPORTED/);
  assert.match(traceBody, /bestKind == 4u/);
  assert.match(traceBody, /WATER_SEC_EXHAUSTED/);
  assert.match(traceBody, /bestKind == 5u/);
  assert.match(traceBody, /WATER_SEC_UNSUPPORTED/);
});
