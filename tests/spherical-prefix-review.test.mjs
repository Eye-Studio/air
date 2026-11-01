import test from 'node:test';
import assert from 'node:assert/strict';
import { createSphericalPrefixDiagnostic } from '../engine/terrain/spherical-prefix-diagnostic.mjs';

const RAD = Math.PI / 180;
const point = (radius, lat, lon) => ({
  x: radius * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  y: radius * Math.sin(lat * RAD),
  z: radius * Math.cos(lat * RAD) * Math.cos(lon * RAD),
});

test('whole-prefix latitude exclusion is invariant under finite nonunit ray reparameterization', () => {
  const diagnostic = createSphericalPrefixDiagnostic({ radius: 1000, generation: 'latitude-review',
    grid: { horizontalCrs: 4326, verticalCrs: 3855, grid: 'PixelIsPoint', width: 5, height: 13,
      samples: new Float64Array(65), origin: [-2, 44.992], step: [1, -.001] },
    rectangle: { x0: 0, y0: 0, x1: 4, y1: 12 } });
  const start = point(1000.3, 44.99, -1), end = point(999.7, 44.99, 1);
  const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, z: (start.z + end.z) / 2 };
  assert.ok(Math.atan2(midpoint.y, Math.hypot(midpoint.x, midpoint.z)) > 44.992 * RAD,
    'the actual segment leaves the latitude rectangle between inside endpoints');
  for (const scale of [1, 1e-200, 1e200]) {
    const direction = { x: (end.x - start.x) * scale, y: (end.y - start.y) * scale, z: (end.z - start.z) * scale };
    const result = diagnostic.assess({ origin: start, direction, tMax: 1 / scale });
    assert.equal(result.idealQualified, false, `out-of-domain prefix incorrectly qualifies at scale ${scale}: ${result.reason}`);
    assert.equal(result.reason, 'outside-latitude-prefix', `scale ${scale}`);
  }
});
