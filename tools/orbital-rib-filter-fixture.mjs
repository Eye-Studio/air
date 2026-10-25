import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

// Normalizes the authored Gaussian GLOW marking, not rectangular rib geometry.
export function orbitalRibCoverageReference(arc, footprintSigma, sigma0, period) {
  const sigma = Math.hypot(sigma0, Math.max(footprintSigma, 0));
  const x = arc - Math.round(arc / period) * period;
  // Converge the full lattice, independently of production's fixed 3/5 terms.
  if (sigma < period) {
    const radius = Math.ceil(9 * sigma / period) + 1;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      sum += Math.exp(-(((x - k * period) / sigma) ** 2));
    }
    return sigma0 / sigma * sum;
  }
  let sum = 1;
  for (let k = 1; ; k++) {
    const amplitude = 2 * Math.exp(-((Math.PI * sigma * k / period) ** 2));
    if (amplitude < 1e-17) break;
    sum += amplitude * Math.cos(2 * Math.PI * k * x / period);
  }
  return Math.sqrt(Math.PI) * sigma0 / period * sum;
}

const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const normalized = v => v.map(x => x / Math.hypot(...v));

export function orbitalRibFootprintReference(p, direction, normal, radius, pixelSigma) {
  const d = normalized(direction), n = normalized(normal);
  const a = radius + p[0], q = a * a + p[2] * p[2];
  const g = [-radius * p[2] / q, 0, radius * a / q];
  const nd = dot(n, d);
  const denominator = (nd < 0 ? -1 : 1) * Math.max(Math.abs(nd), 1e-5);
  const along = dot(g, d) / denominator;
  return Math.max(pixelSigma, 0) * Math.hypot(...g.map((v, i) => v - n[i] * along));
}

export async function loadOrbitalRibFilterSource() {
  const { builder, source } = await loadRayTransport('glass');
  const names = ['ORBITAL_HOOP_WIDTH', 'ORBITAL_HOOP_SPACING'];
  const declarations = names.map(name => {
    const match = source.match(new RegExp(`const\\s+${name}\\s*:\\s*f32\\s*=\\s*([\\d.eE+-]+)\\s*;`));
    if (!match) throw new Error(`Missing numeric orbital constant: ${name}`);
    return match;
  });
  const helpers = ['orbitalRibPeriodicCoverage', 'orbitalRibArcFootprint']
    .map(name => builder.functionRange(source, name).text);
  return {
    source: [...declarations.map(m => m[0]), ...helpers].join('\n'),
    helpers,
    period: Number(declarations[1][1]),
    sigma0: Number(declarations[0][1]) * 0.18,
  };
}

export async function buildOrbitalRibFilterFixture() {
  const { source: helpers, sigma0, period } = await loadOrbitalRibFilterSource();
  const cases = [];
  const add = (arc, sigma, radius = 1000, pixel = 1, p = [0, 0, 0],
    d = [0, 1, 1], n = [0, 1, 0]) => {
    cases.push([arc, sigma, radius, pixel, ...p, 0, ...d, 0, ...n, 0].map(Math.fround));
  };
  const thresholds = [0.25, 1.5].map(r => Math.sqrt((period * r) ** 2 - sigma0 ** 2));
  const sigmas = [-1, 0, sigma0, 2, 14, ...thresholds.flatMap(s => [s * (1 - 1e-6), s, s * (1 + 1e-6)]),
    period, period * 10, period * 1000];
  for (const sigma of sigmas) {
    for (const arc of [-2 * period, -period / 2 - 1e-4, -period / 2, -period / 2 + 1e-4,
      -sigma0, 0, sigma0, period / 2 - 1e-4, period / 2, period / 2 + 1e-4, 3 * period + 0.125]) add(arc, sigma);
  }
  // start/count index cases (not words/channels); average GPU channel 0.
  // Multiplying that mean by period gives the integrated Gaussian glow area.
  const energyRanges = [];
  for (const sigma of [0, 1, 25, 100, 1000, 14, ...thresholds]) {
    const start = cases.length, count = 2048;
    for (let i = 0; i < count; i++) add((i + 0.5) * period / count, sigma);
    energyRanges.push({ start, count, meanExpected: Math.sqrt(Math.PI) * sigma0 / period });
  }
  for (const radius of [1000, 6371000, 1e8]) {
    for (const p of [[0, 0, 0], [123.25, -700, 456.5], [-0.75 * radius, 90, 0.5 * radius]]) {
      for (const nd of [-1, -0.1, -1e-4, -1e-6, 0, 1e-6, 1e-4, 0.1, 1]) {
        for (const pixel of [-2, 0, 0.54, 25]) {
          add(period * 0.125, 14, radius, pixel, p, [0.3, nd, 1], [0, 3, 0]);
        }
      }
    }
  }
  // Non-axis normals expose incorrect unsigned grazing denominators.
  for (const sign of [-1, 1]) {
    add(0.3, 2, 25000, 5, [77, -20, 900], [1, -1 + sign * 1e-6, 0.3], [1, 1, 0]);
  }
  const values = new Float32Array(cases.flat());
  const input = Array.from(new Uint32Array(values.buffer));
  const expected = cases.flatMap(c => {
    const footprint = orbitalRibFootprintReference(c.slice(4, 7), c.slice(8, 11), c.slice(12, 15), c[2], c[3]);
    return [orbitalRibCoverageReference(c[0], c[1], sigma0, period), footprint,
      orbitalRibCoverageReference(c[0], footprint, sigma0, period), 0];
  });
  const source = `${helpers}
struct Case {
  arcSigma: vec4f,
  point: vec4f,
  direction: vec4f,
  normal: vec4f,
}
@group(0) @binding(0) var<storage, read> cases: array<Case>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4f>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= ${cases.length}u) { return; }
  let c = cases[i];
  let footprint = orbitalRibArcFootprint(c.point.xyz, c.direction.xyz, c.normal.xyz, c.arcSigma.z, c.arcSigma.w);
  output[i] = vec4f(orbitalRibPeriodicCoverage(c.arcSigma.x, c.arcSigma.y), footprint,
    orbitalRibPeriodicCoverage(c.arcSigma.x, footprint), 0.0);
}
`;
  return { source, input, expected, count: cases.length, energyRanges };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/orbital-rib-filter-fixture.mjs')) {
  process.stdout.write(JSON.stringify(await buildOrbitalRibFilterFixture()));
}
