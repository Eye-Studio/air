import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTerrainMaskBodyFixture } from './terrain-mask-body-gpu-fixture.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';

// Diagnostic ablation, never an equivalent renderer candidate. Both body calls
// remain complete apart from the explicitly omitted resident terrain query.
export function omitLocalTerrainForAttribution(source) {
  const call = '  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);';
  if (source.split(call).length !== 3 || source.includes('prefixBodySkipped')) throw Error('Local attribution source drift');
  return source.replaceAll(call, '  let terrain = vec4f(-1.0);');
}

export async function createTerrainLocalCostAttribution(atmosphere, leaves) {
  const { files, reference } = await createTerrainMaskBodyFixture(atmosphere, leaves, { cost: true });
  const fixture = JSON.parse(files['fixture.json']);
  fixture.comparisonCode = omitLocalTerrainForAttribution(fixture.code);
  reference.scope = 'DIAGNOSTIC ABLATION: canonical full body versus resident-terrain query omitted. Geometry intentionally differs; not an optimization, scene frame time or FPS.';
  reference.ablation = 'omit-resident-terrain-only';
  files['fixture.json'] = Buffer.from(JSON.stringify(fixture));
  files['reference.json'] = Buffer.from(JSON.stringify(reference, null, 2));
  return { files, reference };
}

export function summarizeTerrainLocalCost(report, reference, resourceStamp) {
  const count = reference.count;
  if (reference.ablation !== 'omit-resident-terrain-only' || !Number.isSafeInteger(count) || count < 1
    || reference.rows?.length !== count || !Number.isInteger(resourceStamp) || resourceStamp < 0 || resourceStamp > 0xffffffff
    || report.status !== 'PASS' || report.errors?.length !== 0 || report.completionRecords !== count
    || report.words?.length !== count * 12 || report.comparisonWords?.length !== count * 12) throw Error('Attribution completion/shape');
  const view = new DataView(new ArrayBuffer(4));
  const float = word => { view.setUint32(0, word, true); return view.getFloat32(0, true); };
  let differences = 0, changedRows = 0;
  for (let i = 0; i < count; i++) {
    const at = i * 12;
    for (const words of [report.words, report.comparisonWords]) {
      if (words.slice(at, at + 12).some(w => !Number.isInteger(w) || w < 0 || w > 0xffffffff)
        || words[at + 8] !== i || words[at + 9] !== i || words[at + 10] !== resourceStamp || words[at + 11] !== 0x544d4231
        || words.slice(at, at + 8).some(w => !Number.isFinite(float(w))) || float(words[at + 7]) !== 0) throw Error('Attribution row/marker');
    }
    let changed = false;
    for (let j = 0; j < 7; j++) if (report.words[at + j] !== report.comparisonWords[at + j]) { differences++; changed = true; }
    if (changed) changedRows++;
  }
  if (!changedRows) throw Error('Nondiscriminating attribution');
  const timing = report.timing;
  if (timing?.batch !== 8 || timing.samples !== 16 || timing.warmup !== 4
    || timing.medianPerDispatchMs?.length !== 2 || timing.medianPerDispatchMs.some(t => !Number.isFinite(t) || t <= 0)
    || timing.rawMs?.length !== 2 || timing.rawMs.some(arm => arm.length !== 16 || arm.some(t => !Number.isFinite(t) || t <= 0))
    || timing.order?.length !== 16 || timing.order.some((pair, i) => pair.length !== 2 || pair[0] !== i % 2 || pair[1] !== 1 - i % 2)) throw Error('Attribution paired timing');
  const [canonicalMs, omittedLocalMs] = timing.medianPerDispatchMs;
  return { status: 'MEASURED_ABLATION', count, changedRows, differences, canonicalMs, omittedLocalMs,
    reductionFraction: 1 - omittedLocalMs / canonicalMs, geometryEquivalent: false, scenePerformanceAccepted: false, scope: reference.scope };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, atmosphere, leaves, output, arg, ...extra] = process.argv.slice(2);
  if (!['generate', 'run', 'verify'].includes(mode) || !atmosphere || !leaves || !output || extra.length) throw Error('Expected mode atmosphere-dir leaves-dir output-dir [executor/report]');
  const { files, reference } = await createTerrainLocalCostAttribution(resolve(atmosphere), resolve(leaves));
  const directory = resolve(output);
  if (mode === 'generate') {
    await mkdir(directory, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) await writeFile(join(directory, name), bytes);
    console.log(JSON.stringify({ count: reference.count, scope: reference.scope }));
  } else if (mode === 'run') console.log(await executeGpuBufferFixture(directory, arg, files));
  else {
    const stamp = (files['uniforms.bin'].readUInt32LE(59 * 4) ^ files['terrain.bin'].readUInt32LE(0) ^ files['relief.bin'].readUInt32LE(0)) >>> 0;
    console.log(JSON.stringify(summarizeTerrainLocalCost(await readExecutedGpuBufferFixture(directory, arg, files), reference, stamp)));
  }
}
