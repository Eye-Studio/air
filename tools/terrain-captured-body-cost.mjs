import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTerrainMaskBodyFixture, verifyTerrainMaskBodyReport } from './terrain-mask-body-gpu-fixture.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';

export function selectCapturedBodyRows(data) {
  const { files, reference } = data;
  const count = reference.capturedExpandCount;
  if (!reference.cost || !Number.isSafeInteger(count) || count < 1 || count >= reference.count || reference.rows?.length !== reference.count
    || reference.rows.slice(0, count).some(row => row.name !== 'captured-expand')
    || reference.rows.slice(count).some(row => row.name === 'captured-expand')
    || files['rays.bin'].length !== reference.count * 48) throw Error('Captured body cohort drift');
  const fixture = JSON.parse(files['fixture.json']);
  fixture.buffers.find(buffer => buffer.id === 'result').size = count * 48;
  fixture.outputBytes = count * 48;
  fixture.dispatch = [Math.ceil(count / 32), 1, 1];
  reference.count = count;
  reference.rows = reference.rows.slice(0, count);
  reference.cohort = 'captured-expand';
  reference.scope = 'Uninstrumented CURRENT full body kernel on authentic captured Expand rays only; no reconstructed or synthetic rays. Exact-output gate; NOT full stage/frame cost or FPS.';
  files['rays.bin'] = files['rays.bin'].subarray(0, count * 48);
  files['fixture.json'] = Buffer.from(JSON.stringify(fixture));
  files['reference.json'] = Buffer.from(JSON.stringify(reference, null, 2));
  return data;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, atmosphere, leaves, output, arg, ...extra] = process.argv.slice(2);
  if (!['generate', 'run', 'verify'].includes(mode) || !atmosphere || !leaves || !output || extra.length) throw Error('Expected mode atmosphere-dir leaves-dir output-dir [executor/report]');
  const data = selectCapturedBodyRows(await createTerrainMaskBodyFixture(resolve(atmosphere), resolve(leaves), { cost: true }));
  const directory = resolve(output);
  if (mode === 'generate') {
    await mkdir(directory, { recursive: true });
    for (const [name, bytes] of Object.entries(data.files)) await writeFile(join(directory, name), bytes);
    console.log(JSON.stringify({ count: data.reference.count, scope: data.reference.scope }));
  } else if (mode === 'run') console.log(await executeGpuBufferFixture(directory, arg, data.files));
  else {
    const report = await readExecutedGpuBufferFixture(directory, arg, data.files);
    const stamp = (data.files['uniforms.bin'].readUInt32LE(59 * 4) ^ data.files['terrain.bin'].readUInt32LE(0) ^ data.files['relief.bin'].readUInt32LE(0)) >>> 0;
    const numeric = verifyTerrainMaskBodyReport(report, data.reference, { resourceStamp: stamp, requireMiss: false });
    console.log(JSON.stringify({ numeric, timing: report.timing, compileMillis: report.compileMillis, comparisonCompileMillis: report.comparisonCompileMillis }));
    if (numeric.status !== 'PASS') process.exitCode = 1;
  }
}
