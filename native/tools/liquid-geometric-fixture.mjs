import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createLiquidGeometricSpec, packLiquidGeometricParameters,
  reconstructLiquidGeometricReference } from '../../engine/water/geometric-field.mjs';
import { encloseLiquidVisibleVolume } from './liquid-visible-volume.mjs';

const pack = points => new Float32Array(points.flatMap(p => [...p, 1]));

export function makeLiquidGeometricFixtures(pourRecord) {
  const cases = [];
  const add = (name, queries, particles, options = {}, change, rejected = false) => {
    const spec = createLiquidGeometricSpec(options);
    const words = packLiquidGeometricParameters(queries.length / 4, particles.length / 4, spec);
    const frozen = new Float32Array(queries.length + 12);
    for (let i = 0; i < frozen.length; i++) frozen[i] = Math.fround(-.125 - i / 1000);
    const expected = new Float32Array(frozen);
    if (!rejected) expected.set(reconstructLiquidGeometricReference(queries, particles, spec));
    change?.(words, queries, particles);
    cases.push({ name, queries: [...queries], particles: [...particles], uniformWords: [...words],
      frozen: [...frozen], initialPublished: new Array(frozen.length).fill(.25),
      expected: [...expected], rejected });
  };
  const line = pack(Array.from({ length: 31 }, (_, i) => [(i - 15) * .0006, 0, 0]));
  add('isolated-volume-radius', line, pack([[0, 0, 0]]));
  add('empty-geometric-field', line, pack([]));
  add('symmetric-pair', line, pack([[-.003, 0, 0], [.003, 0, 0]]));
  add('asymmetric-neighborhood', line, pack([[-.001, .002, 0], [.004, -.001, .001], [.006, .003, -.002]]));
  add('duplicate-known-volume-defect', line, pack([[0, 0, 0], [0, 0, 0]]));
  add('maximum-coincident-particle-accumulation', line, pack(new Array(8192).fill([0, 0, 0])));
  const translated = pack([[2.415, -.005, -1.7]]);
  const queries = pack(Array.from({ length: 31 }, (_, i) => [translated[0] + (i - 15) * .0006, translated[1], translated[2]]));
  add('translated-drop', queries, translated);
  for (const scale of [.01, 10]) {
    add(`scale-${scale}`, new Float32Array(line.map((v, i) => i % 4 === 3 ? v : v * scale)),
      pack([[0, 0, 0]]), { influenceM: .008 * scale, particleVolumeM3: (.008 * scale) ** 3 });
  }
  add('rollback-budget', line, pack([[0, 0, 0], [.003, 0, 0]]), { maxVisits: 1 }, undefined, true);
  add('rollback-invalid-query', line.slice(), pack([[0, 0, 0]]), {}, (_w, q) => { q[20] = 1e20; }, true);
  add('rollback-invalid-particle', line.slice(), pack([[0, 0, 0], [.003, 0, 0]]), {}, (_w, _q, p) => { p[4] = 1e20; }, true);
  add('rollback-invalid-metric', line.slice(), pack([[0, 0, 0]]), {}, w => { w[4] = 0x7fc00000; }, true);
  add('rollback-reserved-word', line.slice(), pack([[0, 0, 0]]), {}, w => { w[3] = 1; }, true);
  add('rollback-short-queries', line.slice(), pack([[0, 0, 0]]), {}, w => { w[0] = 32; }, true);
  add('rollback-malformed-active-capacity', line.slice(), pack([[0, 0, 0]]), {}, w => { w[0] = 35; }, true);
  add('cutoff-rounding-witness', pack([[0, 0, 0]]), pack([[.000002736000169534236, .007999999448657036, 0]]));
  add('tiny-normal-metric', pack([[0, 0, 0]]), pack([[5e-26, 0, 0]]),
    { influenceM: 1e-25, particleVolumeM3: 1e-75 });
  add('subtraction-cutoff-low-word', pack([[2 ** -26, 0, 0]]), pack([[1, 0, 0]]),
    { influenceM: 1, particleVolumeM3: 1 });
  add('rebased-unequal-tiny-weights', pack([[4095, 0, 0]]),
    pack([[4095, 3.0000000340435383e-19, 0], [4095, -3.1234498748679935e-16, 0]]),
    { influenceM: 1e-15, particleVolumeM3: 1e-45 });
  cases.push({ name: 'observe-short-rollback-storage', queries: [...pack([[0, 0, 0]])],
    particles: [...pack([[0, 0, 0]])], uniformWords: [...packLiquidGeometricParameters(1, 1, createLiquidGeometricSpec())],
    frozen: [-.125, -.125, -.125, -.125], initialPublished: new Array(16).fill(.25),
    expected: new Array(16).fill(.25), rejected: true, observeOnly: true });
  const gridQueries = [];
  const step = Math.fround(.001), min = Math.fround(-7 * step);
  for (let z = 0; z < 15; z++) for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) {
    gridQueries.push([x, y, z].map(i => Math.fround(min + Math.fround(step * i))));
  }
  for (const count of [1, 2]) {
    add(`volume-grid-${count}-coincident`, pack(gridQueries), pack(new Array(count).fill([0, 0, 0])));
    cases.at(-1).volumeGrid = { min: [min, min, min], step: [step, step, step], dimensions: [15, 15, 15],
      targetVolumeM3: count * .008 ** 3 };
  }
  if (pourRecord) {
    if (!Array.isArray(pourRecord.actual) || !pourRecord.actual.length || pourRecord.actual.length % 8
      || pourRecord.actual.length > 8192 * 8 || !Array.from(pourRecord.actual).every(Number.isFinite)
      || !Array.isArray(pourRecord.status) || pourRecord.status[0] !== 0 || pourRecord.status[3] !== 0) {
      throw new TypeError('successful bounded pour snapshot required');
    }
    const particles = new Float32Array(pourRecord.actual.slice(0, pourRecord.actual.length / 2));
    const sample = [];
    for (let i = 0; i < particles.length; i += 4) {
      sample.push([particles[i], particles[i + 1], particles[i + 2]]);
      sample.push([particles[i] + .002, particles[i + 1], particles[i + 2]]);
    }
    add('actual-pour-483-geometric-samples', pack(sample), particles);
  }
  return cases;
}

export function inspectLiquidGeometricResults(cases, results) {
  if (!Array.isArray(results) || results.length !== cases.length) throw new Error('geometric result batch mismatch');
  let maxErrorM = 0;
  const volumes = [];
  for (let n = 0; n < cases.length; n++) {
    const c = cases[n], r = results[n];
    if (r.name !== c.name || !Array.isArray(r.actual) || r.actual.length !== c.expected.length
      || !Array.from(r.actual).every(Number.isFinite) || !Array.isArray(r.status) || r.status.length !== 4
      || !Array.from(r.status).every(v => Number.isInteger(v) && v >= 0)
      || (r.status[0] !== 0) !== c.rejected) throw new Error(`invalid geometric publication: ${c.name}`);
    if (!c.rejected && (r.status[1] !== c.uniformWords[0]
      || r.status[2] !== c.uniformWords[0] * c.uniformWords[1] || r.status[3] !== 0)) {
      throw new Error(`incomplete geometric reconstruction: ${c.name}`);
    }
    for (let i = 0; i < r.actual.length; i++) {
      const exact = c.rejected || i >= c.uniformWords[0] * 4 || i % 4 !== 0;
      const error = Math.abs(r.actual[i] - c.expected[i]);
      const tolerance = exact ? 0 : new Float32Array(new Uint32Array(c.uniformWords).buffer)[4] * 2e-5;
      if (error > tolerance) throw new Error(`${c.name} word${i}: geometric error ${error}m`);
      maxErrorM = Math.max(maxErrorM, error);
    }
    if (c.volumeGrid) {
      const grid = c.volumeGrid, field = new Float32Array(32 + c.uniformWords[0] * 4);
      field.set([1, 1, ...grid.dimensions.slice(0, 2), grid.dimensions[2], 0]);
      field.set(grid.min, 8); field.set(grid.step, 12);
      field.set(r.actual.slice(0, c.uniformWords[0] * 4), 32);
      const v = encloseLiquidVisibleVolume(field, { absoluteToleranceM3: 2e-9, maxFrontier: 1000000 });
      volumes.push({ name: c.name, ...v, targetVolumeM3: grid.targetVolumeM3,
        volumeFractionLower: v.lowerVolumeM3 / grid.targetVolumeM3,
        volumeFractionUpper: v.upperVolumeM3 / grid.targetVolumeM3 });
    }
  }
  return { cases: cases.length, maxErrorM, volumes, runtimeAccepted: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [fixturePath, resultPath, pourPath] = process.argv.slice(2);
  if (!fixturePath) throw new Error('liquid-geometric-fixture <fixtures.json> [results.json|-] [pour-results.json]');
  const pour = pourPath ? JSON.parse(fs.readFileSync(pourPath, 'utf8')).at(-1) : undefined;
  const cases = makeLiquidGeometricFixtures(pour);
  fs.writeFileSync(fixturePath, JSON.stringify(cases));
  if (resultPath && resultPath !== '-') console.log(JSON.stringify(inspectLiquidGeometricResults(cases,
    JSON.parse(fs.readFileSync(resultPath, 'utf8'))), null, 2));
  else console.log(JSON.stringify({ cases: cases.length, fixturePath }));
}
