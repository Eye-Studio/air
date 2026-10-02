import { readFile, writeFile } from 'node:fs/promises';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { packLiquidSurfaceParameters, reconstructLiquidSurfaceReference } from '../../engine/water/surface-field.mjs';
import { validateGlassSnapshot } from './glass-sequence-contract.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: glass-sequence-surface <actual GPU sequence results> <surface fixtures>');
const results = JSON.parse(await readFile(input, 'utf8')), scene = createGlassLiquidScene(), spec = scene.surface;
if (!Array.isArray(results) || !results.length) throw new Error('Empty sequence');
for (const result of results) validateGlassSnapshot(result, scene.count);
const frames = [...new Set([0, Math.min(31,results.length-1), Math.min(119,results.length-1), results.length-1])];
const fixtures = frames.map(i => {
  const result = results[i];
  const positions = new Float32Array(result.actual.slice(0,scene.count*4));
  const expected = Array.from(reconstructLiquidSurfaceReference(positions, spec, { maxEvaluations: 15_000_000 }).packed);
  expected[6] = 1; expected.splice(16,12,...result.vesselActual);
  const frozen = expected.map((_,k) => Math.fround(.125+k%17));
  return { name: `surface-${result.name}`, positions: Array.from(positions),
    uniformWords: Array.from(packLiquidSurfaceParameters(spec,scene.count,{withVessel:true})),
    nodeCount: spec.nodeCount, bucketCount: spec.bucketCount, vessel: result.vesselActual,
    expected, frozen, initialPublished: frozen.map(n => -n-3), expectFailure: false };
});
await writeFile(output,JSON.stringify(fixtures));
console.log(`Prepared ${fixtures.length} isolated fields from actual GPU snapshots; run sequence validation separately`);
