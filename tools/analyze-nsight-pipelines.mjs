import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBoundedCSV } from './bounded-csv.mjs';

export const MAX_BYTES = 4 * 1024 * 1024;
export const MAX_ROWS = 10000;
const PREFIX = ['Type', '', 'Name', 'Hash', 'Correlation', 'File Name',
  'Samples', '# Warp', '# Reg', 'Smem', 'CTA Dim'];

function numeric(value, label, integer = false) {
  if (value === '--') return null;
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  const n = Number(value);
  if (!Number.isFinite(n) || (integer && !Number.isSafeInteger(n))) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return n;
}

function workgroup(value) {
  if (value === '--') return null;
  const match = /^<([1-9]\d*),[ \t]*([1-9]\d*),[ \t]*([1-9]\d*)>$/.exec(value);
  if (!match) throw new Error(`Invalid CTA Dim: ${value}`);
  return match.slice(1).map(v => numeric(v, 'CTA Dim', true));
}

export function parseNsightPipelines(text) {
  const rows = parseBoundedCSV(text, { maxBytes: MAX_BYTES, maxRows: MAX_ROWS });
  const header = rows.shift();
  if (!header || PREFIX.some((name, i) => header[i] !== name)) {
    throw new Error('Unknown Nsight pipeline header layout');
  }
  const records = rows.map((row, index) => {
    const csvRow = index + 2;
    if (row.length < PREFIX.length) throw new Error(`CSV row ${csvRow} has incomplete prefix`);
    const sampleFraction = numeric(row[6], 'Samples');
    if (sampleFraction !== null && sampleFraction > 1) throw new Error('Samples must be in [0, 1]');
    const anomalies = [];
    if (header.length > PREFIX.length || row.length > PREFIX.length) {
      anomalies.push({ kind: 'unsupported-tail', prefixColumns: PREFIX.length });
    }
    if (row.length !== header.length) {
      anomalies.push({ kind: 'column-count-mismatch', headerCount: header.length, dataCount: row.length });
    }
    return {
      csvRow, type: row[0], name: row[2],
      stage: row[5], hash: row[3], correlation: row[4], sampleFraction,
      warpLimit: numeric(row[7], '# Warp', true),
      registersPerThread: numeric(row[8], '# Reg', true),
      sharedBytes: numeric(row[9], 'Smem', true), workgroup: workgroup(row[10]),
      headerCount: header.length, dataCount: row.length,
      rawTail: row.slice(PREFIX.length), unsupportedTailMapped: false, anomalies,
    };
  });
  return {
    scope: 'QA-only exported shader objects, not whole-scene FPS or a cost comparison',
    samplePolicy: 'Samples are normalized fractions of this recording, not wall-time shares',
    resourcePolicy: 'Reported static registers, warp limit and Smem; not measured occupancy, spills or a limiting-resource diagnosis',
    headerPrefix: header.slice(0, PREFIX.length), rawHeaderTail: header.slice(PREFIX.length),
    unsupportedTailMapped: false, records };
}

export async function readNsightPipelines(path) {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('CSV is not a file within the 4 MiB limit');
    // A fixed-size read also bounds files that grow after stat().
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > MAX_BYTES) throw new Error('CSV exceeds the 4 MiB limit');
    return parseNsightPipelines(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  } finally { await handle.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node tools/analyze-nsight-pipelines.mjs FILE');
    process.stdout.write(`${JSON.stringify(await readNsightPipelines(process.argv[2]), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
