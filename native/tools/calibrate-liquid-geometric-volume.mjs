import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { calibrateLiquidSurfaceVolume } from '../../engine/water/volume-calibration.mjs';

const MAX_BATCH = 128;
const MAX_QUERIES = 4096;
const MAX_PARTICLES = 8192;
const MAX_ACTUAL = MAX_QUERIES * 4 + 32;
const DEFAULT_RELATIVE_TOLERANCE = 0.02;
const DEFAULT_MAX_ITERATIONS = 32;
const DEFAULT_ORACLE = Object.freeze({
  maxRefinements: 1000000,
  maxFrontier: 1000000,
  maxDepth: 16,
});

function fail(message, ErrorType = TypeError) {
  throw new ErrorType(message);
}

function requireDenseArray(value, minLength, maxLength, label) {
  if (!Array.isArray(value)) fail(`${label} must be a dense array`);
  if (!Number.isInteger(value.length) || value.length < minLength || value.length > maxLength) {
    fail(`${label} length out of bounds`, RangeError);
  }
  for (let i = 0; i < value.length; i++) {
    if (!(i in value) || value[i] === null || value[i] === undefined) {
      fail(`${label} rejects holes/nulls`);
    }
  }
  return value;
}

function requireDenseFinite(value, minLength, maxLength, label) {
  requireDenseArray(value, minLength, maxLength, label);
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'number' || !Number.isFinite(value[i])) {
      fail(`${label} requires finite numbers`);
    }
  }
  return value;
}

function requireBatch(records, label) {
  requireDenseArray(records, 0, MAX_BATCH, label);
  for (let i = 0; i < records.length; i++) {
    if (typeof records[i] !== 'object' || records[i] === null) fail(`${label}[${i}] record required`);
  }
  return records;
}

function requireVec3(value, label, { integerDims = false, positive = false } = {}) {
  requireDenseArray(value, 3, 3, label);
  for (let i = 0; i < 3; i++) {
    const v = value[i];
    if (integerDims) {
      if (!Number.isInteger(v) || v < 2 || v > 64) fail(`${label} dimensions must be integers 2..64`, RangeError);
    } else if (typeof v !== 'number' || !Number.isFinite(v)) {
      fail(`${label} requires finite components`);
    } else if (positive && !(v > 0)) {
      fail(`${label} requires positive components`, RangeError);
    }
    if (!integerDims && Math.fround(v) !== v) fail(`${label} requires canonical f32 components`, RangeError);
  }
  return value;
}

function requireRelativeTolerance(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0 && value < 1)) {
    fail('relative tolerance must be finite and in (0, 1)', RangeError);
  }
  return value;
}

function resolveOracle(oracle) {
  if (oracle === undefined) return { ...DEFAULT_ORACLE };
  if (!oracle || typeof oracle !== 'object' || Array.isArray(oracle)) {
    fail('oracle work bounds object required');
  }
  const resolved = { ...DEFAULT_ORACLE };
  for (const key of Object.keys(oracle)) {
    if (!(key in DEFAULT_ORACLE)) fail('oracle accepts only maxRefinements/maxFrontier/maxDepth work bounds');
    resolved[key] = oracle[key];
  }
  for (const [value, max] of [
    [resolved.maxRefinements, 1000000],
    [resolved.maxFrontier, 1000000],
    [resolved.maxDepth, 32],
  ]) {
    if (!Number.isInteger(value) || value < 1 || value > max) {
      fail('oracle work bounds out of range', RangeError);
    }
  }
  return resolved;
}

function resolveMaxIterations(maxIterations) {
  const value = maxIterations === undefined ? DEFAULT_MAX_ITERATIONS : maxIterations;
  if (!Number.isInteger(value) || value < 1 || value > 64) {
    fail('maxIterations must be an integer in 1..64', RangeError);
  }
  return value;
}

function requireStatus(status, queryCount, particleCount) {
  requireDenseArray(status, 4, 4, 'status');
  for (let i = 0; i < 4; i++) {
    const v = status[i];
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) fail('status requires valid uint components');
  }
  if (status[0] !== 0 || status[3] !== 0) fail('successful geometric status flags required');
  if (status[1] !== queryCount) fail('status[1] must equal query count');
  if (status[2] !== queryCount * particleCount) fail('status[2] must equal queryCount*particleCount');
}

function validateVolumeGrid(grid) {
  if (!grid || typeof grid !== 'object' || Array.isArray(grid)) fail('volumeGrid object required');
  const min = requireVec3(grid.min, 'volumeGrid.min');
  const step = requireVec3(grid.step, 'volumeGrid.step', { positive: true });
  const dimensions = requireVec3(grid.dimensions, 'volumeGrid.dimensions', { integerDims: true });
  const targetVolumeM3 = grid.targetVolumeM3;
  if (typeof targetVolumeM3 !== 'number' || !Number.isFinite(targetVolumeM3) || !(targetVolumeM3 > 0)) {
    fail('volumeGrid.targetVolumeM3 must be finite and positive', RangeError);
  }
  const [nx, ny, nz] = dimensions;
  const queryCount = nx * ny * nz;
  if (!Number.isInteger(queryCount) || queryCount < 8 || queryCount > MAX_QUERIES) {
    fail('volumeGrid dimensions product must be an integer <= 4096', RangeError);
  }
  for (let axis = 0; axis < 3; axis++) {
    let previous = -Infinity;
    for (let i = 0; i < dimensions[axis]; i++) {
      const coord = Math.fround(min[axis] + Math.fround(step[axis] * i));
      if (!Number.isFinite(coord) || !(coord > previous)) {
        fail('volumeGrid lattice coordinates must be finite and strictly increasing', RangeError);
      }
      previous = coord;
    }
  }
  return { min, step, dimensions, targetVolumeM3, queryCount };
}

function requireQueryLattice(queries, grid) {
  const { min, step, dimensions, queryCount } = grid;
  requireDenseFinite(queries, queryCount * 4, queryCount * 4, 'queries');
  const [nx, ny, nz] = dimensions;
  let index = 0;
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const expected = [
          Math.fround(min[0] + Math.fround(step[0] * x)),
          Math.fround(min[1] + Math.fround(step[1] * y)),
          Math.fround(min[2] + Math.fround(step[2] * z)),
        ];
        const base = index * 4;
        if (!Object.is(queries[base], expected[0])
          || !Object.is(queries[base + 1], expected[1])
          || !Object.is(queries[base + 2], expected[2])) {
          fail('query positions must exactly match split-f32 min+f32(step*axisIndex)');
        }
        index++;
      }
    }
  }
}

function particleCountOf(fixture, queryCount) {
  if (!Array.isArray(fixture.uniformWords) || fixture.uniformWords.length < 2
    || fixture.uniformWords.length > 32) {
    fail('fixture.uniformWords required for particle/query counters');
  }
  for (let i = 0; i < 2; i++) {
    if (!(i in fixture.uniformWords) || fixture.uniformWords[i] === null
      || fixture.uniformWords[i] === undefined) {
      fail('fixture.uniformWords rejects holes/nulls');
    }
    if (!Number.isInteger(fixture.uniformWords[i]) || fixture.uniformWords[i] < 0) {
      fail('fixture.uniformWords counters must be non-negative integers');
    }
  }
  if (fixture.uniformWords[0] !== queryCount) fail('fixture.uniformWords[0] must equal dimensions product');
  const particleCount = fixture.uniformWords[1];
  if (particleCount > MAX_PARTICLES) fail('particle count exceeds bound', RangeError);
  return particleCount;
}

/** Build the dense 32-float header + active vec4 geometric field for one volume-grid case. */
export function makeGeometricVolumeField(fixture, result) {
  if (!fixture || typeof fixture !== 'object' || typeof fixture.name !== 'string' || !fixture.name) {
    fail('named geometric fixture required');
  }
  if (!result || typeof result !== 'object' || result.name !== fixture.name) {
    fail('result name must uniquely match fixture name');
  }
  const grid = validateVolumeGrid(fixture.volumeGrid);
  const particleCount = particleCountOf(fixture, grid.queryCount);
  requireQueryLattice(fixture.queries, grid);
  requireStatus(result.status, grid.queryCount, particleCount);
  requireDenseFinite(result.actual, grid.queryCount * 4, MAX_ACTUAL, 'actual');
  if (!result.actual.every(v => Math.fround(v) === v)) fail('actual requires canonical finite f32 values');
  const field = new Float32Array(32 + grid.queryCount * 4);
  field[0] = 1;
  field[1] = 1;
  field[2] = grid.dimensions[0];
  field[3] = grid.dimensions[1];
  field[4] = grid.dimensions[2];
  field[5] = 0;
  field[8] = grid.min[0];
  field[9] = grid.min[1];
  field[10] = grid.min[2];
  field[12] = grid.step[0];
  field[13] = grid.step[1];
  field[14] = grid.step[2];
  for (let i = 0; i < grid.queryCount * 4; i++) field[32 + i] = result.actual[i];
  return field;
}

/**
 * Calibrate only fixtures that carry volumeGrid metadata.
 * Non-volume GPU cases are skipped after the bounded batch check.
 * Does not claim scene, FPS, or local-component conservation acceptance.
 */
export function calibrateGeometricVolumeRecords(fixtures, results, {
  relativeTolerance = DEFAULT_RELATIVE_TOLERANCE,
  oracle,
  maxIterations,
} = {}) {
  requireBatch(fixtures, 'fixtures');
  requireBatch(results, 'results');
  const tolerance = requireRelativeTolerance(relativeTolerance);
  const resolvedOracle = resolveOracle(oracle);
  const iterations = resolveMaxIterations(maxIterations);
  const byName = new Map();
  for (const record of results) {
    if (typeof record.name !== 'string' || !record.name) fail('result records require unique names');
    if (byName.has(record.name)) fail(`duplicate result name: ${record.name}`);
    byName.set(record.name, record);
  }
  const reports = [];
  const fixtureNames = new Set();
  for (const fixture of fixtures) {
    if (!Object.prototype.hasOwnProperty.call(fixture, 'volumeGrid') || fixture.volumeGrid == null) {
      continue;
    }
    if (typeof fixture.name !== 'string' || !fixture.name) fail('volume fixture requires a name');
    if (fixtureNames.has(fixture.name)) fail(`duplicate volume fixture name: ${fixture.name}`);
    fixtureNames.add(fixture.name);
    const result = byName.get(fixture.name);
    if (!result) fail(`missing uniquely named result for ${fixture.name}`);
    const field = makeGeometricVolumeField(fixture, result);
    const targetVolumeM3 = fixture.volumeGrid.targetVolumeM3;
    const absoluteToleranceM3 = targetVolumeM3 * tolerance;
    const calibration = calibrateLiquidSurfaceVolume(field, {
      targetVolumeM3,
      absoluteToleranceM3,
      maxIterations: iterations,
      oracle: resolvedOracle,
    });
    reports.push({ name: fixture.name, ...calibration });
  }
  return reports;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [fixturePath, resultPath, relativeText] = process.argv.slice(2);
  if (!fixturePath || !resultPath) {
    throw new Error('Usage: calibrate-liquid-geometric-volume <fixtures.json> <results.json> [relativeTolerance=.02]');
  }
  const relativeTolerance = relativeText === undefined ? DEFAULT_RELATIVE_TOLERANCE : Number(relativeText);
  const report = calibrateGeometricVolumeRecords(
    JSON.parse(fs.readFileSync(fixturePath, 'utf8')),
    JSON.parse(fs.readFileSync(resultPath, 'utf8')),
    { relativeTolerance },
  );
  console.log(JSON.stringify(report));
}
