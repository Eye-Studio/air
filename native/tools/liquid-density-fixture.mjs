import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// Independent exhaustive mathematical oracle, diagnostic-only. The real WGSL
// must discover its own neighbors; no neighbor table is sent to the device.
export function densityOracle(positions, { h, mass, restDensity, epsilon }) {
  const n = positions.length / 4, rho = new Float64Array(n), lambda = new Float64Array(n);
  const c = new Float64Array(n), degenerate = new Float64Array(n);
  const gradient = (i, j) => {
    const delta = [0, 1, 2].map(k => positions[i * 4 + k] - positions[j * 4 + k]);
    const r = Math.hypot(...delta);
    if (r === 0 || r > h) return [0, 0, 0];
    const factor = -45 / Math.PI * (h - r) ** 2 / h ** 6 / r;
    return delta.map(d => d * factor * mass / restDensity);
  };
  for (let i = 0; i < n; i++) {
    const own = [0, 0, 0]; let denominator = epsilon;
    for (let j = 0; j < n; j++) {
      const r = Math.hypot(...[0, 1, 2].map(k => positions[i * 4 + k] - positions[j * 4 + k]));
      if (r > h) continue;
      rho[i] += mass * 315 / (64 * Math.PI * h ** 9) * (h * h - r * r) ** 3;
      if (i === j) continue;
      if (r <= 1e-12) degenerate[i] = 1;
      const g = gradient(i, j);
      denominator += g.reduce((sum, x) => sum + x * x, 0);
      for (let k = 0; k < 3; k++) own[k] += g[k];
    }
    denominator += own.reduce((sum, x) => sum + x * x, 0);
    c[i] = Math.max(rho[i] / restDensity - 1, 0);
    lambda[i] = c[i] === 0 ? 0 : -c[i] / denominator;
  }
  const diagnostics = [], corrected = [];
  for (let i = 0; i < n; i++) {
    diagnostics.push(rho[i], c[i], lambda[i], degenerate[i]);
    const p = positions.slice(i * 4, i * 4 + 3);
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const g = gradient(i, j);
      for (let k = 0; k < 3; k++) p[k] += (lambda[i] + lambda[j]) * g[k];
    }
    corrected.push(...p, positions[i * 4 + 3]);
  }
  return [...diagnostics, ...corrected];
}

export function makeDensityFixtures({ large = false } = {}) {
  function make(name, xyz, options = {}) {
    const params = { h: .024, mass: .003456, restDensity: 1000, epsilon: 1e-6,
      bucketCount: 127, maxVisits: 10000, ...options };
    for (const key of ['h', 'mass', 'restDensity', 'epsilon']) params[key] = Math.fround(params[key]);
    const positions = xyz.flatMap(p => [...p.map(Math.fround), 1]);
    return { name, positions, ...params, expected: params.expectFailure
      ? new Array(positions.length * 2).fill(0) : densityOracle(positions, params) };
  }
  const lattice = [];
  for (let y = 0; y < 3; y++) for (let z = -2; z <= 2; z++) for (let x = -2; x <= 2; x++) {
    lattice.push([x * .012 - .006, y * .012 + .007, z * .012 + .003]);
  }
  const aliases = [...lattice, [.9, -.9, .9], [-.7, .7, -.7]];
  const fixtures = [
    make('self-term-zero-epsilon', [[0, 0, 0]], { mass: .000001, epsilon: 0 }),
    make('compressed-pair', [[-.005, .001, 0], [.005, .001, 0]]),
    make('negative-cells-lattice', lattice),
    make('one-bucket-forced-aliases', aliases, { bucketCount: 1 }),
    make('seven-bucket-aliases', aliases, { bucketCount: 7 }),
    make('coincident-regularized', [[0, 0, 0], [0, 0, 0]]),
    make('chain-work-exhaustion', lattice, { bucketCount: 1, maxVisits: 1, expectFailure: true }),
    make('unrepresentable-cell', [[1e10, 0, 0]], { expectFailure: true }),
    make('singular-coincident-compression', [[0, 0, 0], [0, 0, 0]],
      { epsilon: 0, mass: .1, expectFailure: true }),
    make('mixed-valid-and-singular-lanes', [...lattice, [.5, .5, .5], [.5, .5, .5]],
      { epsilon: 0, mass: .1, expectFailure: true }),
  ];
  if (large) {
    const volume = [];
    for (let y = 0; y < 10; y++) for (let z = 0; z < 10; z++) for (let x = 0; x < 10; x++) {
      volume.push([(x - 4.5) * .012, (y + .5) * .012, (z - 4.5) * .012]);
    }
    fixtures.push(make('1000-particle-compressed-volume', volume, { bucketCount: 2048 }));
  }
  return fixtures;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const destination = process.argv[2];
  if (!destination) throw new Error('output JSON path required');
  fs.writeFileSync(destination, JSON.stringify(makeDensityFixtures({ large: process.argv.includes('--large') })));
}
