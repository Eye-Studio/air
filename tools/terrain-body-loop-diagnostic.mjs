import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTerrainMaskBodyFixture } from './terrain-mask-body-gpu-fixture.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Body diagnostic source drift: ' + before.slice(0, 80));
  return source.replace(before, after);
}
export async function createTerrainBodyLoopDiagnostic(atmosphere, leaves) {
  const data = await createTerrainMaskBodyFixture(atmosphere, leaves, { cost: true });
  const fixture = JSON.parse(data.files['fixture.json']);
  let code = fixture.code;
  code = replaceOnce(code, '  for (var i = 0; i < stepLimit; i = i + 1) {', '  for (var i = 0; i < stepLimit; i = i + 1) {\n    diagnosticRootSteps++;');
  code = replaceOnce(code, '    t = tNext;\n    f = fNext;\n    trace = nextTrace;', `    if (tNext == t && all(bitcast<vec4u>(trace) == bitcast<vec4u>(nextTrace))) { diagnosticFixedSteps++; }
    t = tNext;
    f = fNext;
    trace = nextTrace;`);
  code = replaceOnce(code, '  for (var step = 0; step < maxSteps; step = step + 1) {', '  for (var step = 0; step < maxSteps; step = step + 1) {\n    diagnosticDdaSteps++;');
  code = replaceOnce(code, 'fn globalReliefField(pos: vec3f) -> f32 {', 'fn globalReliefField(pos: vec3f) -> f32 {\n  diagnosticFieldCalls++;');
  code = replaceOnce(code, 'struct BodyProbeResult {hit:vec4f,extra:vec4f,stamp:vec4u}', 'struct BodyProbeResult {hit:vec4f,extra:vec4f,stamp:vec4u,counts:vec4u}');
  code = replaceOnce(code, 'fn prefixBodyMain(@builtin(global_invocation_id) id:vec3u){', `fn prefixBodyMain(@builtin(global_invocation_id) id:vec3u){
 diagnosticRootSteps=0u;diagnosticFixedSteps=0u;diagnosticDdaSteps=0u;diagnosticFieldCalls=0u;`);
  code = replaceOnce(code, 'tag,1414349361u));', 'tag,1414349361u),vec4u(diagnosticRootSteps,diagnosticFixedSteps,diagnosticDdaSteps,diagnosticFieldCalls));');
  fixture.code = code + '\nvar<private> diagnosticRootSteps:u32;\nvar<private> diagnosticFixedSteps:u32;\nvar<private> diagnosticDdaSteps:u32;\nvar<private> diagnosticFieldCalls:u32;\n';
  delete fixture.comparisonCode;
  fixture.buffers.find(buffer => buffer.id === 'result').size = data.reference.count * 64;
  fixture.outputBytes = data.reference.count * 64;
  fixture.completion.strideWords = 16;
  data.reference.scope = 'Instrumented iteration counts only: root iterations, fixed-state steps, local DDA steps, global field calls. No performance acceptance.';
  data.files['fixture.json'] = Buffer.from(JSON.stringify(fixture));
  data.files['reference.json'] = Buffer.from(JSON.stringify(data.reference, null, 2));
  return data;
}

export function summarizeTerrainBodyLoops(report, reference, stamp) {
  if (!Number.isSafeInteger(reference.count) || reference.count < 1 || !Number.isInteger(stamp) || stamp < 0 || stamp > 0xffffffff
    || report.status !== 'PASS' || report.errors?.length !== 0 || report.completionRecords !== reference.count
    || reference.rows?.length !== reference.count || report.words?.length !== reference.count * 16) throw Error('Body loop completion');
  const byKind = {}, fixedRows = [];
  const view = new DataView(new ArrayBuffer(4));
  const finite = word => { view.setUint32(0, word, true); return Number.isFinite(view.getFloat32(0, true)); };
  for (let i = 0; i < reference.count; i++) {
    const at = i * 16, words = report.words.slice(at, at + 16);
    if (words.some(w => !Number.isInteger(w) || w < 0 || w > 0xffffffff)
      || words[8] !== i || words[9] !== i || words[10] !== stamp || words[11] !== 0x544d4231
      || words.slice(0, 8).some(w => !finite(w)) || words[13] > words[12]
      || words.slice(12).some(w => w >= 2 ** 24)) throw Error('Body loop row');
    const kind = reference.rows[i].name;
    byKind[kind] ??= { count: 0, rootSteps: 0, fixedSteps: 0, ddaSteps: 0, fieldCalls: 0, maxRootSteps: 0 };
    const row = byKind[kind]; row.count++;
    ['rootSteps', 'fixedSteps', 'ddaSteps', 'fieldCalls'].forEach((key, j) => { row[key] += words[12 + j]; });
    row.maxRootSteps = Math.max(row.maxRootSteps, words[12]);
    if (words[13]) fixedRows.push({ row: i, kind, counts: words.slice(12) });
  }
  return { byKind, fixedRows, timingAccepted: false, scope: reference.scope };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, atmosphere, leaves, output, arg, ...extra] = process.argv.slice(2);
  if (!['generate', 'run', 'verify'].includes(mode) || !atmosphere || !leaves || !output || extra.length) throw Error('Expected mode atmosphere-dir leaves-dir output-dir [executor/report]');
  const data = await createTerrainBodyLoopDiagnostic(resolve(atmosphere), resolve(leaves));
  const directory = resolve(output);
  if (mode === 'generate') {
    await mkdir(directory, { recursive: true });
    for (const [name, bytes] of Object.entries(data.files)) await writeFile(join(directory, name), bytes);
    console.log(JSON.stringify({ count: data.reference.count }));
  } else if (mode === 'run') console.log(await executeGpuBufferFixture(directory, arg, data.files));
  else {
    const stamp = (data.files['uniforms.bin'].readUInt32LE(59 * 4) ^ data.files['terrain.bin'].readUInt32LE(0) ^ data.files['relief.bin'].readUInt32LE(0)) >>> 0;
    console.log(JSON.stringify(summarizeTerrainBodyLoops(await readExecutedGpuBufferFixture(directory, arg, data.files), data.reference, stamp)));
  }
}
