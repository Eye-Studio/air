import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planLiquidSurfaceBricks } from '../../engine/water/surface-bricks.mjs';

export function inspectLiquidSurfaceBricks(record, options) {
  if (!record || !Array.isArray(record.actual) || !record.actual.length
    || record.actual.length > 8192 * 8 || record.actual.length % 8
    || !Array.from(record.actual).every(Number.isFinite) || !Array.isArray(record.status)
    || record.status.length !== 4 || !Array.from(record.status).every(Number.isInteger)
    || record.status[0] !== 0 || record.status[3] !== 0) {
    throw new TypeError('sparse allocation requires a successful finite fluid snapshot');
  }
  const particleCount = record.actual.length / 8;
  const plan = planLiquidSurfaceBricks(new Float32Array(record.actual.slice(0, particleCount * 4)), options);
  return { name: record.name, particleCount, stepM: plan.stepM, influenceM: plan.influenceM,
    cellsPerBrick: plan.cellsPerBrick, brickCount: plan.brickCount,
    nodeCount: plan.nodeCount, candidateVisits: plan.candidates,
    scalarBytes: plan.nodeCount * 4, vec4Bytes: plan.nodeCount * 16,
    descriptorBytes: plan.descriptors.byteLength,
    // Allocation is not a volume, surface, shader or frame-time measurement.
    renderingChanged: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, influenceText = '.008'] = process.argv.slice(2);
  if (!input) throw new Error('inspect-liquid-surface-bricks <fluid-results.json> [influenceM]');
  const records = JSON.parse(fs.readFileSync(input, 'utf8'));
  if (!Array.isArray(records) || !records.length) throw new TypeError('nonempty fluid result batch required');
  console.log(JSON.stringify(inspectLiquidSurfaceBricks(records.at(-1), { influenceM: Number(influenceText) }), null, 2));
}
