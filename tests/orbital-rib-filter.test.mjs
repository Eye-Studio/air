import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ window: {} });
for (const file of ['engine/ring.js', 'shaders/webgpu/ray-intersections.js']) {
  vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
}
const wgsl = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();

function bodyOf(name) {
  const header = new RegExp(`\\bfn ${name}\\([^)]*\\) -> \\w+\\s*\\{`).exec(wgsl);
  assert.ok(header, `production function ${name} must exist`);
  const start = header.index + header[0].length;
  let depth = 1;
  for (let i = start; i < wgsl.length; i++) {
    if (wgsl[i] === '{') depth++;
    if (wgsl[i] === '}' && --depth === 0) return wgsl.slice(start, i);
  }
  assert.fail(`unterminated production function ${name}`);
}

const periodMatch = /const ORBITAL_HOOP_SPACING:\s*f32\s*=\s*([\d.]+);/.exec(wgsl);
assert.ok(periodMatch, 'production period must be a scalar constant');
const period = Number(periodMatch[1]);
assert.equal(period, 100);
const stripeWidth = 0.30;
const mean = stripeWidth / period;
const widths = [0.001, 0.1, 1, 10, 50, 100, 250, 1000];

// Execute the actual scalar body, not a hand-transcribed filter. Fail closed
// if production starts using syntax outside this deliberately small subset.
const scalarBody = bodyOf('orbitalRibCoverage').replace(/\/\/[^\n]*/g, '');
const locals = [...scalarBody.matchAll(/\b(?:let|var)\s+(\w+)/g)].map(match => match[1]);
const allowed = new Set(['arc', 'footprint', 'ORBITAL_HOOP_SPACING', 'let', 'var',
  'if', 'return', 'f32', 'floor', 'min', 'max', 'clamp', ...locals]);
assert.match(scalarBody, /^[\w\s.+*/=<>!&|;:,(){}-]+$/);
for (const identifier of scalarBody.replace(/\b\d+(?:\.\d*)?(?:e[+-]?\d+)?\b/gi, '').match(/\b[A-Za-z_]\w*\b/g) ?? []) {
  assert.ok(allowed.has(identifier), `unsupported scalar WGSL token: ${identifier}`);
}
const jsBody = scalarBody.replace(/:\s*f32\b/g, '').replace(/\blet\b/g, 'const');
const scalarContext = vm.createContext({
  ORBITAL_HOOP_SPACING: period,
  floor: Math.floor, min: Math.min, max: Math.max,
  clamp: (value, lo, hi) => Math.min(hi, Math.max(lo, value)),
});
const coverage = vm.runInContext(`(function(arc, footprint) { ${jsBody} })`, scalarContext, { timeout: 1000 });

function overlapOracle(arc, width) {
  const lo = arc - width / 2;
  const hi = arc + width / 2;
  let overlap = 0;
  // Enumerate physical stripes and intersect intervals, with no periodic
  // antiderivative or phase reduction shared with the production algorithm.
  for (let n = Math.ceil((lo - stripeWidth / 2) / period);
    n <= Math.floor((hi + stripeWidth / 2) / period); n++) {
    overlap += Math.max(0, Math.min(hi, n * period + stripeWidth / 2)
      - Math.max(lo, n * period - stripeWidth / 2));
  }
  return overlap / width;
}

function close(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label}: actual ${actual}, expected ${expected}, tolerance ${tolerance}`);
}

test('production coverage matches explicit stripe overlaps at centers and boundaries', () => {
  for (const width of widths) {
    for (const center of [-10000, -300, -100, 0, 100, 300, 10000]) {
      for (const offset of [0, -0.15, 0.15, -0.150001, 0.150001, -0.149999, 0.149999,
        -width / 2 - 0.15, width / 2 + 0.15, -49.9, 49.9, -50, 50]) {
        const arc = center + offset;
        close(coverage(arc, width), overlapOracle(arc, width), 1e-8,
          `arc=${arc}, footprint=${width}`);
      }
    }
  }
});

test('production coverage stays nonnegative, bounded, periodic, and positive on ribs', () => {
  for (const width of [...widths, 1e8]) {
    assert.ok(coverage(0, width) > 0, `center must contribute at width ${width}`);
    for (let i = -600; i <= 600; i++) {
      const arc = i * 0.731;
      const value = coverage(arc, width);
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1,
        `bounded coverage at ${arc}, ${width}: ${value}`);
      for (const shift of [-10000, -100, 100, 10000]) {
        close(coverage(arc + shift, width), value, 1e-8, `periodicity at ${arc}, ${width}`);
      }
    }
  }
});

test('broadening preserves integrated brightness, including subpixel stripes', () => {
  for (const width of widths) {
    const knots = new Set([0, period]);
    // The box/stripe overlap is piecewise linear; integrate exactly between
    // all edge crossings instead of a sampling grid that can miss thin ribs.
    for (const edge of [-stripeWidth / 2, stripeWidth / 2]) {
      for (const side of [-width / 2, width / 2]) {
        knots.add(((edge + side) % period + period) % period);
      }
    }
    const sorted = [...knots].sort((a, b) => a - b);
    let area = 0;
    for (let i = 1; i < sorted.length; i++) {
      const lo = sorted[i - 1];
      const hi = sorted[i];
      area += (hi - lo) * (coverage(lo, width) + coverage(hi, width)) / 2;
    }
    close(area, stripeWidth, 1e-8, `no brightness gain/loss at footprint ${width}`);
  }
});

test('full-period footprints give the exact duty-cycle mean at every phase', () => {
  for (const width of [100, 200, 1000, 10000, 1000000]) {
    for (const arc of [-10000.15, -100, -99.85, -0.15, 0, 0.15, 31.25, 99.85, 100, 10000.15]) {
      close(coverage(arc, width), mean, 1e-12, `full-period mean ${arc}, ${width}`);
    }
  }
});

test('large footprints converge to mean within one stripe of area', () => {
  for (const width of [250, 1000, 100000001, 1e8]) {
    for (const arc of [-10000.15, -100, -0.15, 0, 0.15, 17, 50, 99.85, 10000.15]) {
      close(coverage(arc, width), mean, stripeWidth / width + 1e-12,
        `large-footprint mean ${arc}, ${width}`);
    }
  }
});

test('source routing uses local arc and uncapped cone coverage, not exponential broadening', () => {
  const glow = bodyOf('orbitalTubeHoopGlow');
  assert.match(glow, /let arc\s*=\s*u\.orbitalDetail\.x\s*\+\s*orbitalLocalArc\(p\)/);
  assert.match(glow, /let footprint\s*=\s*orbitalRibArcFootprint\(p,\s*orbitalLocalDirection\(ray\),\s*orbitalLocalDirection\(nor\),\s*viewDist,\s*pixelAngle\)/);
  assert.match(glow, /let rib\s*=\s*orbitalRibCoverage\(arc,\s*footprint\)/);
  assert.match(glow, /return[^;]*\*\s*rib\b/);
  for (const name of ['orbitalTubeHoopGlow', 'orbitalRibCoverage', 'orbitalRibArcFootprint']) {
    const body = bodyOf(name).replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(body, /\bexp2?\s*\(/, `${name}: no exponential stripe broadening`);
    assert.doesNotMatch(body, /\b14(?:\.0+)?\b/, `${name}: no old 14 m footprint cap`);
  }
});
