// Decode diagnostic RGBA16F counters, not ordinary color or timing evidence.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const classes = ['notCalled', 'initialMiss', 'initialHit', 'toleranceHit',
  'bracketHit', 'intervalExit', 'budgetExhausted'];
function half(word) {
  const sign = word & 0x8000 ? -1 : 1, exponent = word >> 10 & 31, fraction = word & 1023;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * (exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
}
const quantile = (sorted, p) => sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] : null;

export function analyzeReliefCounters(bytes, width, height) {
  if (!Buffer.isBuffer(bytes) || !Number.isInteger(width) || !Number.isInteger(height)
      || width < 1 || height < 1 || width * height > 16_777_216 || bytes.length !== width * height * 8) {
    throw Error('Bounded exact RGBA16F counter extent required');
  }
  const totals = classes.map(name => ({ name, pixels: 0, steps: 0, retries: 0, rootFieldSamples: 0 }));
  const foreground = { pixels: 0, steps: 0, missedRays: 0, missedSteps: 0 };
  const steps = [], marched = [], tails = [128, 256, 512, 1024].map(minimum => ({ minimum, pixels: 0, steps: 0 }));
  for (let offset = 0; offset < bytes.length; offset += 8) {
    const [count, retries, kind, sentinel] = [0, 2, 4, 6].map(i => half(bytes.readUInt16LE(offset + i)));
    if (![count, retries, kind].every(Number.isInteger) || count < 0 || count > 1024
        || retries < 0 || retries > (kind === 6 ? Math.ceil(count / 2) : Math.floor(count / 2))
        || kind < 0 || kind >= classes.length
        || ![1, 2].includes(sentinel) || kind === 0 && sentinel !== 1
        || kind <= 2 && count !== 0 || kind >= 3 && count === 0
        || kind === 6 && ![192, 1024].includes(count)) throw Error(`Invalid counter pixel ${offset / 8}`);
    const total = totals[kind];
    if (sentinel === 2) {
      foreground.pixels++; foreground.steps += count;
      if ([1, 5, 6].includes(kind)) { foreground.missedRays++; foreground.missedSteps += count; }
    }
    total.pixels++; total.steps += count; total.retries += retries;
    total.rootFieldSamples += kind >= 2 ? count + 1 : 0;
    if (kind !== 0) steps.push(count);
    if (count) marched.push(count);
    for (const tail of tails) if (count >= tail.minimum) { tail.pixels++; tail.steps += count; }
  }
  steps.sort((a, b) => a - b); marched.sort((a, b) => a - b);
  const totalSteps = totals.reduce((n, c) => n + c.steps, 0);
  const summary = sorted => ({ rays: sorted.length, p50: quantile(sorted, .5),
    p90: quantile(sorted, .9), p95: quantile(sorted, .95), p99: quantile(sorted, .99), max: sorted.at(-1) ?? null });
  return { kind: 'dry-expand-relief-counts-v1', width, height,
    sha256: createHash('sha256').update(bytes).digest('hex'), totals, foreground,
    totalSteps, totalRetries: totals.reduce((n, c) => n + c.retries, 0),
    rootFieldSamples: totals.reduce((n, c) => n + c.rootFieldSamples, 0),
    rootCalls: summary(steps), marchedRays: summary(marched),
    tails: tails.map(t => ({ ...t, stepShare: totalSteps ? t.steps / totalSteps : 0 })),
    limits: 'Instrumented dry Expand only; root samples exclude normal reconstruction. No Solar, browser FPS or performance acceptance.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 5) throw Error('Usage: FILE.rgba16float WIDTH HEIGHT');
  console.log(JSON.stringify(analyzeReliefCounters(readFileSync(process.argv[2]), Number(process.argv[3]), Number(process.argv[4])), null, 2));
}
