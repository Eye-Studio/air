import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_REPORT_BYTES = 4 * 1024 * 1024;
const banner = /^===-+===$/;
const title = /^(?:\.\.\.\s+)?Pass execution timing report(?:\s+\.\.\.)?$/;
const header = /^---User Time---\s+--System Time--\s+--User\+System--\s+---Wall Time---\s+--- Name ---$/;
const number = '[0-9]+(?:\\.[0-9]+)?';
const cell = `(${number})[ \\t]+\\([ \\t]*(${number})%\\)`;
const rowPattern = new RegExp(`^${Array(4).fill(cell).join('[ \\t]+')}[ \\t]+(\\S(?:.*\\S)?)$`);
const columns = ['user', 'system', 'userSystem', 'wall'];

/** Strict standalone DXC -ftime-report table; hash identifies log bytes, not HLSL. */
export function parseDxcTimeReport(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected UTF-8 bytes');
  if (bytes.byteLength > MAX_REPORT_BYTES) throw new Error('Report exceeds 4 MiB limit');
  const sourceSHA256 = createHash('sha256').update(bytes).digest('hex');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error('Invalid control character');
  const lines = text.split(/\r?\n/).map((line) => line.replace(/^[ \t]*; ?/, '').trim());
  const nonempty = lines.filter(Boolean);
  if (nonempty.filter((line) => title.test(line)).length !== 1) {
    throw new Error('Expected exactly one Pass execution timing report');
  }
  if (!banner.test(nonempty[0] ?? '') || !title.test(nonempty[1] ?? '')
      || !banner.test(nonempty[2] ?? '') || !header.test(nonempty[3] ?? '')) {
    throw new Error('Invalid or incomplete timing table header');
  }
  const rows = [];
  let total;
  for (let i = 4; i < nonempty.length; i++) {
    if (total) throw new Error('Total must be the final row of the only table');
    const match = rowPattern.exec(nonempty[i]);
    if (!match) throw new Error(`Invalid four-column timing row ${i - 3}`);
    const name = match[9];
    // A fifth numeric column must not masquerade as the pass name.
    if (/^[0-9+.-]/.test(name) || /^(?:N\/A|NaN|Infinity|unknown|\?)$/i.test(name)) {
      throw new Error(`Invalid pass name at row ${i - 3}`);
    }
    const row = { index: rows.length, name };
    for (const [j, column] of columns.entries()) {
      const seconds = Number(match[1 + j * 2]);
      const percent = Number(match[2 + j * 2]);
      if (!Number.isFinite(seconds) || !Number.isFinite(percent) || percent > 100) {
        throw new Error(`Invalid ${column} value at row ${i - 3}`);
      }
      row[column] = { seconds, percent };
    }
    if (name === 'Total') {
      if (!rows.length || columns.some((column) => row[column].percent !== 100)) {
        throw new Error('Invalid Total row');
      }
      total = row;
    } else {
      rows.push(row);
    }
  }
  if (!total) throw new Error('Incomplete timing table: missing final Total');
  return {
    sourceSHA256,
    evidence: 'CPU compiler pass timing; not GPU/frame timing or proof of source cause.',
    aggregation: 'Printed Total only; repeated names remain separate. Do not add parent and child timings or assert rounded row sums equal Total.',
    total,
    rows,
    topWallRows: [...rows].sort((a, b) => b.wall.seconds - a.wall.seconds || a.index - b.index).slice(0, 10),
  };
}

export async function analyzeDxcTimeReport(file) {
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Expected a regular report file');
    if (stat.size > MAX_REPORT_BYTES) throw new Error('Report exceeds 4 MiB limit');
    // Read at most cap+1 even if the file grows after stat().
    const bytes = Buffer.alloc(MAX_REPORT_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    return parseDxcTimeReport(bytes.subarray(0, length));
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node tools/analyze-dxc-time-report.mjs FILE');
    process.stdout.write(`${JSON.stringify(await analyzeDxcTimeReport(process.argv[2]))}\n`);
  } catch (error) {
    process.stderr.write(`DXC time report: ${error.message}\n`);
    process.exitCode = 1;
  }
}
