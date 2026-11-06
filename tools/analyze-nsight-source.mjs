import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { parseBoundedCSV } from './bounded-csv.mjs';

export const MAX_BYTES = 16 * 1024 * 1024;
export const MAX_ROWS = 100000;
export const MAX_GZIP_BYTES = 8 * 1024 * 1024;
export const SOURCE_HEADER = Object.freeze([
  '#', 'Source', 'Samples', 'Top Stall #1 (Type)', 'Top Stall #1 (Samples)',
  'Top Stall #2 (Type)', 'Top Stall #2 (Samples)', 'Top Stall #3 (Type)',
  'Top Stall #3 (Samples)', 'Avg. Warp Latency', 'Instruction Mix',
  'Dependency-Attributed Samples', 'Live Registers',
]);
const id = '%[A-Za-z0-9_.$-]+';
const namePattern = new RegExp(`^OpName\\s+(${id})\\s+("(?:[^"\\\\]|\\\\.)*")$`);
const functionPattern = new RegExp(`^(${id})\\s*=\\s*OpFunction(?:\\s|$)`);
const linePattern = new RegExp(`^OpLine\\s+(${id})\\s+(\\d+)\\s+(\\d+)$`);
const opPattern = new RegExp(`^(?:${id}\\s*=\\s*)?(Op[A-Za-z0-9]+)(?:\\s|$)`);

function integer(value, label, positive = false) {
  if (!/^\d+$/.test(value)) throw new Error(`Invalid ${label}: ${value}`);
  const result = Number(value);
  if (!Number.isSafeInteger(result) || (positive && result === 0)) throw new Error(`Invalid ${label}: ${value}`);
  return result;
}
function sum(a, b) {
  const result = a + b;
  if (!Number.isSafeInteger(result)) throw new Error('Sample total exceeds safe integer range');
  return result;
}
function aggregate(records, keys) {
  const groups = new Map();
  for (const row of records) {
    if (!row.samples) continue;
    const identity = keys.map(key => row[key]);
    const key = JSON.stringify(identity);
    let group = groups.get(key);
    if (!group) {
      group = Object.fromEntries(keys.map((name, i) => [name, identity[i]]));
      group.samples = 0; group.sampleBearingRows = 0;
      groups.set(key, group);
    }
    group.samples = sum(group.samples, row.samples);
    group.sampleBearingRows++;
  }
  return [...groups.values()].sort((a, b) => b.samples - a.samples);
}

export function parseNsightSource(text) {
  const rows = parseBoundedCSV(text, { maxBytes: MAX_BYTES, maxRows: MAX_ROWS });
  const header = rows[0];
  if (!header || header.length !== SOURCE_HEADER.length || header.some((v, i) => v !== SOURCE_HEADER[i])) {
    throw new Error('Unknown Nsight source header layout');
  }
  const metadata = rows[1];
  // Nsight's section heading has fewer fields (10 in the tracked export).
  if (!metadata || metadata[0] !== '' || !metadata[1]?.trim()
    || metadata.length < 2 || metadata.length > SOURCE_HEADER.length
    || metadata.slice(2).some(value => value !== '')) {
    throw new Error('Exactly one shader metadata row without samples required');
  }
  const records = rows.slice(2).map((row, index) => {
    if (row[0] === '') throw new Error('Multiple shader sections are ambiguous');
    if (row.length !== SOURCE_HEADER.length) throw new Error(`Source CSV row ${index + 3} must have 13 fields`);
    return {
      csvRow: index + 3, sourceLine: integer(row[0], 'source line', true), sourceText: row[1],
      samples: row[2] === '' ? 0 : integer(row[2], 'Samples'),
    };
  });
  const names = new Map();
  for (const record of records) {
    const source = record.sourceText.trim(), match = namePattern.exec(source);
    if (!/^OpName(?:\s|$)/.test(source)) continue;
    if (!match) throw new Error(`Malformed OpName at source line ${record.sourceLine}`);
    let name;
    try { name = JSON.parse(match[2]); } catch { throw new Error('Malformed OpName string'); }
    if (!names.has(match[1])) names.set(match[1], new Set());
    names.get(match[1]).add(name);
  }
  let functionId = null, location = null, totalSamples = 0, sampleBearingRows = 0;
  for (const record of records) {
    const source = record.sourceText.trim();
    const op = opPattern.exec(source)?.[1] ?? null;
    if (op === 'OpFunction') {
      const match = functionPattern.exec(source);
      if (!match) throw new Error('Malformed OpFunction');
      functionId = match[1]; location = null;
    } else if (op === 'OpFunctionEnd') {
      functionId = null; location = null;
    } else if (op === 'OpNoLine') location = null;
    else if (op === 'OpLine') {
      const match = linePattern.exec(source);
      if (!match) throw new Error('Malformed OpLine');
      const line = integer(match[2], 'OpLine line', true), column = integer(match[3], 'OpLine column');
      location = functionId === null ? null : { fileId: match[1], line, column };
    }
    const candidates = [...(names.get(functionId) ?? [])];
    Object.assign(record, {
      functionId, functionName: candidates.length === 1 ? candidates[0] : null, op,
      wgslFileId: location?.fileId ?? null,
      assembledWGSLLine: location?.line ?? null, wgslColumn: location?.column ?? null,
    });
    totalSamples = sum(totalSamples, record.samples);
    if (record.samples) sampleBearingRows++;
  }
  const byFunction = aggregate(records, ['functionId', 'functionName']);
  const byOp = aggregate(records, ['op']);
  const byFunctionOp = aggregate(records, ['functionId', 'functionName', 'op']);
  return {
    scope: 'One exported shader; sampled instruction associations, not GPU time, causal cost or scene FPS',
    linePolicy: 'sourceLine is the SPIR-V listing row; assembledWGSLLine is the preceding OpLine within this function, not a JavaScript filename/line',
    associationPolicy: 'Assumes exported instruction order; not SPIR-V validation. Unknown-function and unknown-line totals may overlap',
    metadata: { shader: metadata[1], fieldCount: metadata.length },
    ambiguousNames: [...names].filter(([, values]) => values.size > 1)
      .map(([id, values]) => ({ id, names: [...values] })),
    totalRows: rows.length, sourceRows: records.length, sampleBearingRows, totalSamples,
    unassignedFunctionSamples: records.filter(r => r.functionName === null).reduce((n, r) => sum(n, r.samples), 0),
    unassignedLineSamples: records.filter(r => r.assembledWGSLLine === null).reduce((n, r) => sum(n, r.samples), 0),
    byFunction, byOp, byFunctionOp,
    topRows: records.filter(r => r.samples > 0).sort((a, b) => b.samples - a.samples || a.csvRow - b.csvRow).slice(0, 20),
    records,
  };
}

export async function readNsightSource(path) {
  const compressed = /\.gz$/i.test(String(path)), limit = compressed ? MAX_GZIP_BYTES : MAX_BYTES;
  const handle = await open(path, 'r');
  let bytes;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error(`Source CSV file exceeds ${limit} byte limit or is not a file`);
    const buffer = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > limit) throw new Error(`Source CSV file exceeds ${limit} byte limit`);
    bytes = buffer.subarray(0, size);
  } finally { await handle.close(); }
  if (compressed) bytes = gunzipSync(bytes, { maxOutputLength: MAX_BYTES });
  return parseNsightSource(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node tools/analyze-nsight-source.mjs FILE.csv[.gz]');
    const { records, ...summary } = await readNsightSource(process.argv[2]);
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
