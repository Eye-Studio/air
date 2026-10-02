import { readFile, writeFile } from 'node:fs/promises';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { createLiquidSurfaceSpec, packLiquidSurfaceParameters, reconstructLiquidSurfaceReference } from '../../engine/water/surface-field.mjs';
import { fitLiquidSurfaceDomain } from '../../engine/water/surface-domain.mjs';
import { validateGlassSnapshot } from './glass-sequence-contract.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: liquid-surface-domain-fixture <actual glass sequence results> <fixtures>');
const scene = createGlassLiquidScene(), results = JSON.parse(await readFile(input, 'utf8'));
if (!Array.isArray(results) || !results.length) throw new Error('Empty sequence');
for (const r of results) validateGlassSnapshot(r, scene.count);

function make(name, positions, spec, vessel = null, failure = false) {
  let fitted;
  try { fitted = fitLiquidSurfaceDomain(positions, spec); }
  catch (error) { if (!failure) throw error; }
  if (failure && fitted) throw new Error('Negative geometry unexpectedly fits');
  const frozen = Array.from({ length: 32+spec.nodeCount*4 }, (_, i) => Math.fround(.125+i%17));
  const expected = failure ? frozen : Array.from(reconstructLiquidSurfaceReference(positions, fitted, { maxEvaluations: 15_000_000 }).packed);
  if (vessel && !failure) { expected[6] = 1; expected.splice(16,12,...vessel); }
  return { name, positions: Array.from(positions), uniformWords: Array.from(packLiquidSurfaceParameters(spec,positions.length/4,{withVessel:vessel!==null,fitDomain:true})),
    nodeCount:spec.nodeCount, bucketCount:spec.bucketCount, vessel:vessel??[], expected, frozen,
    initialPublished: frozen.map(n => -n-3), expectFailure:failure };
}

const frames = [...new Set([0,Math.min(31,results.length-1),Math.min(119,results.length-1),results.length-1])];
const fixtures = frames.map(i => make(`surface-fit-${results[i].name}`,
  new Float32Array(results[i].actual.slice(0,scene.count*4)), scene.surface,results[i].vesselActual));
const tight = createLiquidSurfaceSpec({min:[0,0,0],step:[.125,.125,.125],dimensions:[3,3,3],support:.125,particleVolume:.000512});
fixtures.push(make('surface-fit-exact-extent-unsnapped',new Float32Array([.0625,.0625,.0625,1]),tight));
const rounded = createLiquidSurfaceSpec({min:[0,0,0],step:[.125,.125,.125],dimensions:[5,5,5],support:Math.fround(.1250000149011612),particleVolume:.000512});
fixtures.push(make('surface-fit-outward-support',new Float32Array([1,1,1,1]),rounded));
fixtures.push(make('surface-fit-capacity-rollback',new Float32Array([0,0,0,1,10,0,0,1]),scene.surface,null,true));
const invalid = structuredClone(fixtures[4]);
invalid.name='surface-fit-invalid-mode-rollback'; invalid.expectFailure=true; invalid.expected=[...invalid.frozen];
const invalidWords = new Uint32Array(invalid.uniformWords); new Float32Array(invalidWords.buffer)[18]=2;
invalid.uniformWords=Array.from(invalidWords); fixtures.push(invalid);
for (let i = 0; i < 32; i++) {
  const spec = createLiquidSurfaceSpec({ min:[0,0,0], step:[.125,.125,.125], dimensions:[5,5,5],
    support:Math.fround(.125+(i%7-3)*2**-26), particleVolume:.000512 });
  const p = new Float32Array([-.75+(i%9)*.25, .5-(i%5)*.25, 1-(i%7)*.25, 1]);
  fixtures.push(make(`surface-fit-rounding-sweep-${i}`,p,spec));
}
await writeFile(output,JSON.stringify(fixtures));
console.log(`Prepared ${fixtures.length} fixed-pitch domain fixtures including actual evolving snapshots and rollback negatives`);
