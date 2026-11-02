import { encodeGlobalRelief, decodeGlobalRelief } from '../../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../../engine/terrain/point-relief.mjs';
import { snapshotMeshReliefSource } from '../../engine/terrain/relief-mesh-source.mjs';

export function createPointPolynomialFixture({ blendCells = 2.5, step = .02, origin = [179.9, 40], heightScale = 1 } = {}) {
  const radius = 6371000;
  const global = decodeGlobalRelief(encodeGlobalRelief(12, 6, Float32Array.from({ length: 72 }, (_, i) => heightScale * (i * 2 - 40))));
  const bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 81; i++) view.setFloat32(i * 4, heightScale * (100 + i * 3 + 20 * Math.sin(i)), true);
  const metadata = { width: 9, height: 9, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin, step: [step, -step] };
  const field = createPointHeightField(bytes, metadata, { blendCells });
  const relief = createPointRelief(global, field, { radius });
  return { relief, field, metadata, snapshot: snapshotMeshReliefSource(relief, { radius }) };
}
