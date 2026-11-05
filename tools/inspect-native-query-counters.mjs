import { readFile, open, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { summarizeSpecularQueries, SPECULAR_QUERY_CHANNELS } from '../rhi/specular-query-counters.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function inspectNativeQueryRecords(records, width, height) {
  if (!Array.isArray(records) || records.length !== 4) throw Error('Four query repeats required');
  const summaries = records.map((bytes, repeat) => {
    if (!(bytes instanceof Uint8Array)) throw Error('Raw query bytes required');
    try {
      const summary = summarizeSpecularQueries(bytes, width, height, [...SPECULAR_QUERY_CHANNELS]);
      if (repeat === 0 || repeat === 2) throw Error('Negative control unexpectedly completed');
      return { repeat, sha256: sha(bytes), summary };
    } catch (error) {
      if (![0, 2].includes(repeat) || error.code !== 'AIR_QUERY_COUNTER_COVERAGE') throw error;
      if (repeat === 0 && bytes.some(word => word !== 0)) throw Error('Reference counter buffer was not cleared');
      if (repeat === 2) {
        const repaired = Uint8Array.from(bytes);
        if (new DataView(repaired.buffer).getUint32(0, true) !== 0) throw Error('Wrong-marker control did not clear first marker');
        new DataView(repaired.buffer).setUint32(0, 0x41515259, true);
        summarizeSpecularQueries(repaired, width, height, [...SPECULAR_QUERY_CHANNELS]);
        if (sha(repaired) !== sha(records[1])) throw Error('Control changed more than the first marker');
      }
      return { repeat, sha256: sha(bytes), expectedCoverageFailure: true, code: error.code, message: error.message };
    }
  });
  if (sha(records[1]) !== sha(records[3])) throw Error('Counter recovery differs from initial measurement');
  return summaries;
}

export async function publishNativeQueryEvidence(output, summary, records) {
  const created = [];
  const create = async (filename, bytes) => {
    const handle = await open(filename, 'wx');
    created.push(filename);
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
  };
  try {
    const summaryHandle = await open(output, 'wx');
    created.push(output);
    try {
      for (const repeat of [1, 2]) await create(output + `.query-${repeat}.bin.gz`, gzipSync(records[repeat]));
      await summaryHandle.writeFile(JSON.stringify(summary, null, 2) + '\n');
    } finally { await summaryHandle.close(); }
  } catch (error) {
    for (const filename of created.reverse()) await unlink(filename);
    throw error;
  }
}

async function main() {
  const [directory, output] = process.argv.slice(2);
  if (!path.isAbsolute(directory ?? '') || !path.isAbsolute(output ?? '')) throw Error('Absolute input directory and NEW output JSON required');
  const records = [], reports = [];
  for (let repeat = 0; repeat < 4; repeat++) {
    records.push(await readFile(path.join(directory, `query-${repeat}.bin`)));
    reports.push(JSON.parse(await readFile(path.join(directory, `repeat-${repeat}.json`), 'utf8')));
  }
  if (reports.some(r => r.backend !== 'Vulkan' || r.actualOutputSha256 !== reports[0].actualOutputSha256
    || r.expectedOutputSha256 !== reports[0].expectedOutputSha256
    || r.queryCounterDiagnostic?.sameBackendExact !== true
    || r.queryCounterDiagnostic.baselineOutputSha256 !== reports[0].actualOutputSha256)) throw Error('Backend or output identity differs');
  const { mismatches, ...crossBackendDifferences } = reports[0].differences;
  const summary = { schemaVersion: 1, kind: 'native-expand-query-record-analysis',
    width: 788, height: 559, adapter: reports[0].adapter, backend: 'Vulkan',
    captureSha256: '1fa2dd96acfa8af2ab63c49033f46f88ab248b2e872045329b30b4a060e4909d',
    expectedOutputSha256: reports[0].expectedOutputSha256, actualOutputSha256: reports[0].actualOutputSha256,
    crossBackendDifferences: { ...crossBackendDifferences, detailRowsOmitted: mismatches?.length ?? 0 },
    sameBackendImages: reports.map(r => r.queryCounterDiagnostic),
    repeats: inspectNativeQueryRecords(records, 788, 559), performanceAccepted: false,
    limits: 'Actual Vulkan records, not Chrome execution or FPS. Instrumented timings are not optimization cost. Output hashes agree on this backend but differ from captured browser output.' };
  // Preserve independently inspectable raw records without committing four large duplicate banks.
  await publishNativeQueryEvidence(output, summary, records);
  console.log(JSON.stringify({ output, repeats: summary.repeats.map(r => ({ repeat: r.repeat,
    control: r.expectedCoverageFailure ?? false, channels: r.summary?.channels.map(({ name, total, nonzero, max }) => ({ name, total, nonzero, max })) })) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
