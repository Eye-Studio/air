import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_BYTES = 16 * 1024 * 1024;
export const MAX_ROWS = 100000;
export const PC_SAMPLER_METRICS = Object.freeze([
  ...[
    'drain', 'imc_miss', 'barrier', 'membar', 'sleeping', 'branch_resolving',
    'wait', 'long_scoreboard_pipe_rtcore', 'long_scoreboard_pipe_l1tex',
    'short_scoreboard', 'no_instruction', 'math_pipe_throttle', 'tex_throttle',
    'mio_throttle_pipe_rtcore', 'lg_throttle', 'mio_throttle_pipe_mio',
    'dispatch_stall', 'selected', 'not_selected', 'misc',
  ].map(reason => `GPUTrace.PCSampler.tpc__warps_issue_stalled_${reason}.avg.per_cycle_elapsed`),
  'GPUTrace.PCSampler.tpc__warps_active_shader_compute.avg.per_cycle_elapsed',
]);
export const SELECTED_METRICS = Object.freeze([
  'GPUTrace.sm__throughput.avg.pct_of_peak_sustained_elapsed',
  'LTS.TriageSCG.lts__throughput.avg.pct_of_peak_sustained_elapsed',
  'FBSP.TriageSCG.dramc__throughput.avg.pct_of_peak_sustained_elapsed',
  'FE_A.TriageSCG.gr__compute_cycles_active_queue_sync.avg.pct_of_peak_sustained_elapsed',
  'FE_A.TriageSCG.gr__compute_cycles_active_queue_async.avg.pct_of_peak_sustained_elapsed',
  'TPC.TriageSCG.tpc__warps_active_shader_cs_realtime.avg.per_cycle_elapsed',
  'TPC.TriageSCG.tpc__warps_active_shader_cs_realtime.avg.pct_of_peak_sustained_elapsed',
  'smsp__thread_inst_executed_per_inst_executed.ratio',
  'smsp__thread_inst_executed_per_inst_executed.pct',
  ...PC_SAMPLER_METRICS,
]);

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export function parseNsightRegimes(text) {
  if (typeof text !== 'string') throw new TypeError('TSV input must be a string');
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new RangeError('TSV exceeds 16 MiB');
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  if (!lines.length || !lines[0]) throw new Error('Missing TSV header');
  if (lines.length - 1 > MAX_ROWS) throw new RangeError('TSV exceeds 100000 data rows');
  const headers = lines[0].split('\t');
  if (headers.some(h => !h.trim() || h.includes('\r'))) throw new Error('Empty or malformed header');
  if (new Set(headers).size !== headers.length) throw new Error('Duplicate metric/header');
  if (headers[0] !== 'flattened_event_name') throw new Error('Missing flattened_event_name first column');
  const indices = SELECTED_METRICS.map(id => headers.indexOf(id));
  const rows = lines.slice(1).map((line, index) => {
    const cells = line.split('\t');
    const lineNumber = index + 2;
    if (cells.length !== headers.length) throw new Error(`Line ${lineNumber}: expected ${headers.length} columns, got ${cells.length}`);
    if (!cells[0].trim() || cells[0].includes('\r')) throw new Error(`Line ${lineNumber}: empty or malformed label`);
    const metrics = Object.fromEntries(SELECTED_METRICS.map((id, i) => {
      if (indices[i] < 0) return [id, null];
      const value = cells[indices[i]].trim();
      if (value === '' || value === 'N/A') return [id, null];
      const number = Number(value);
      if (!DECIMAL.test(value) || !Number.isFinite(number)) throw new Error(`Line ${lineNumber}: invalid finite numeric metric ${id}`);
      return [id, number];
    }));
    return { label: cells[0], metrics };
  });
  return { headers, rows };
}

export function summarizeNsightRegimes(text) {
  const { headers, rows } = parseNsightRegimes(text);
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.label)) groups.set(row.label, []);
    groups.get(row.label).push(row);
  }
  return {
    schemaVersion: 1,
    scope: 'QA-only Nsight regime records; not whole-frame performance or FPS',
    meanPolicy: 'Unweighted arithmetic mean of available records; no duration weighting or event-time join',
    pcSamplerPolicy: 'Sampled warps per elapsed cycle, not percentages or additive shader-time shares; parent and child ranges must not be summed',
    columnCount: headers.length,
    recordCount: rows.length,
    selectedMetrics: SELECTED_METRICS.map(id => ({ id, available: headers.includes(id) })),
    labels: Array.from(groups, ([label, records]) => ({
      label,
      count: records.length,
      metrics: Object.fromEntries(SELECTED_METRICS.map(id => {
        let count = 0, min = Infinity, max = -Infinity, mean = 0;
        for (const record of records) {
          const value = record.metrics[id];
          if (value === null) continue;
          count++;
          min = Math.min(min, value);
          max = Math.max(max, value);
          // A convex update avoids overflow when finite inputs have opposite signs.
          mean = mean * ((count - 1) / count) + value / count;
        }
        return [id, {
          available: headers.includes(id),
          count,
          missingCount: records.length - count,
          min: count ? min : null,
          max: count ? max : null,
          unweightedArithmeticMean: count ? mean : null,
        }];
      })),
    })),
  };
}

async function main(args) {
  if (args.length !== 1) throw new Error('Usage: node tools/analyze-nsight-regimes.mjs <GPUTRACE_REGIMES.tsv-or-xls>');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of createReadStream(args[0])) {
    bytes += chunk.length;
    if (bytes > MAX_BYTES) throw new RangeError('TSV exceeds 16 MiB');
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  process.stdout.write(`${JSON.stringify(summarizeNsightRegimes(text), null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
