import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const buildRs = join(root, 'native/build.rs');
// Normalized GPU A/B inputs from e9ba9df3a; no local fixture required.
const VALIDATED_SOLAR_HASHES = Object.freeze({
  glass: 'b922d65d0aeb6d54528b0af02006e63ab9707d268d820419ccc3cdd06200a26f',
  specular: '63f616a8122d05ceb83c9772549843dd4060ca0134c3122c01ddc5c0eb274ca1',
});
const RELIEF_PROFILE = 'world-dry-relief';
const SOLAR_FILES = Object.freeze([
  ['glass', 'glass-solar-lighting.wgsl'],
  ['specular', 'specular-solar-lighting.wgsl'],
]);

function wgslTokens(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function historicalSolarTokens(source) {
  const tokens = wgslTokens(source);
  // a3d118fbb added these declarations to the shared prelude after the GPU A/B.
  const names = /\b(?:OVERVIEW_PARENT_GRAZING_INCIDENCE_MIN|OVERVIEW_PARENT_GRAZING_FOOTPRINT_SCALE_MAX)\b/g;
  const delta = 'const OVERVIEW_PARENT_GRAZING_INCIDENCE_MIN: f32 = 0.04; '
    + 'const OVERVIEW_PARENT_GRAZING_FOOTPRINT_SCALE_MAX: f32 = 64.0; ';
  if (!tokens.match(names)) return tokens;
  assert.equal(tokens.split(delta).length, 2, 'expected exactly one reviewed overview prelude delta');
  const historical = tokens.replace(delta, '');
  assert.doesNotMatch(historical, names, 'overview constants must not be used by the solar stage');
  return historical;
}

function assembleToTemp(envExtra = {}) {
  const outDir = mkdtempSync(join(tmpdir(), 'air-native-directional-shadow-'));
  const env = { ...process.env, ...envExtra };
  if (!('AIR_NATIVE_DIRECTIONAL_SHADOW_QA' in envExtra)) delete env.AIR_NATIVE_DIRECTIONAL_SHADOW_QA;
  if (!('AIR_GLASS_SKY_STAGE' in envExtra)) delete env.AIR_GLASS_SKY_STAGE;
  if (!('AIR_NATIVE_RECONSTRUCTED_GLASS_QA' in envExtra)) delete env.AIR_NATIVE_RECONSTRUCTED_GLASS_QA;
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
    env,
  });
  return { outDir, result };
}

function profileGraph(catalog, contractId) {
  return catalog.profiles.find((p) => p.id === RELIEF_PROFILE).graphs.find((g) => g.id === contractId);
}

function builderFn(source) {
  const start = source.indexOf('fn directionalShadow(');
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end + 2);
}

test('build.rs reruns shader assembly when AIR_NATIVE_DIRECTIONAL_SHADOW_QA changes', () => {
  const build = readFileSync(buildRs, 'utf8');
  assert.match(build, /cargo:rerun-if-env-changed=AIR_NATIVE_DIRECTIONAL_SHADOW_QA/);
  const assemble = readFileSync(assembleScript, 'utf8');
  assert.match(assemble, /resolveDirectionalShadowQaOptIn/);
  assert.match(assemble, /EngineDirectionalShadowQa\.applyOrbitDirectionalShadowGraph/);
});

test('default export bytes unchanged; opt-in rewrites only relief Glass/Specular solar-lighting', async () => {
  const baseline = assembleToTemp({});
  const opted = assembleToTemp({ AIR_NATIVE_DIRECTIONAL_SHADOW_QA: '1' });
  const invalid = assembleToTemp({ AIR_NATIVE_DIRECTIONAL_SHADOW_QA: '2' });
  try {
    assert.equal(baseline.result.status, 0, baseline.result.stderr || baseline.result.stdout);
    assert.equal(opted.result.status, 0, opted.result.stderr || opted.result.stdout);
    assert.notEqual(invalid.result.status, 0, 'invalid env must fail closed');
    assert.match(
      `${invalid.result.stderr || ''}${invalid.result.stdout || ''}`,
      /Invalid AIR_NATIVE_DIRECTIONAL_SHADOW_QA/,
    );

    const baseCatalog = JSON.parse(readFileSync(join(baseline.outDir, 'ray-native-profiles.json'), 'utf8'));
    const optCatalog = JSON.parse(readFileSync(join(opted.outDir, 'ray-native-profiles.json'), 'utf8'));
    assert.deepEqual(
      baseCatalog.profiles.map((p) => p.id),
      optCatalog.profiles.map((p) => p.id),
    );
    for (const profile of baseCatalog.profiles) {
      assert.deepEqual(profile.graphs, optCatalog.profiles.find((p) => p.id === profile.id).graphs,
        `${profile.id} graph manifest must stay identical`);
      assert.deepEqual(profile.passes, optCatalog.profiles.find((p) => p.id === profile.id).passes,
        `${profile.id} pass manifest must stay identical`);
    }

    for (const [contract, file] of SOLAR_FILES) {
      const rel = `ray-profiles/${RELIEF_PROFILE}/${file}`;
      const baseSolar = readFileSync(join(baseline.outDir, rel), 'utf8');
      const optSolar = readFileSync(join(opted.outDir, rel), 'utf8');
      assert.notEqual(baseSolar, optSolar, `${file} must differ under opt-in`);
      assert.match(optSolar, /let boxThreshold = select\(0\.015, 0\.0, hardShadow\)/);
      const baseFn = builderFn(baseSolar);
      const optFn = builderFn(optSolar);
      assert.equal((optFn.match(/\bintersectGravityBody\b/g) || []).length,
        (baseFn.match(/\bintersectGravityBody\b/g) || []).length - 1,
        'directionalShadow merges gravity-body query sites');
    }

    const zero = assembleToTemp({ AIR_NATIVE_DIRECTIONAL_SHADOW_QA: '0' });
    try {
    assert.equal(zero.result.status, 0, zero.result.stderr || zero.result.stdout);
    for (const [, file] of SOLAR_FILES) {
      const rel = `ray-profiles/${RELIEF_PROFILE}/${file}`;
      assert.equal(
        readFileSync(join(zero.outDir, rel), 'utf8'),
        readFileSync(join(baseline.outDir, rel), 'utf8'),
        'AIR_NATIVE_DIRECTIONAL_SHADOW_QA=0 must match unset baseline',
      );
    }
  } finally {
    rmSync(zero.outDir, { recursive: true, force: true });
  }

    for (const profile of baseCatalog.profiles.filter((p) => p.id !== RELIEF_PROFILE)) {
      for (const graph of profile.graphs) {
        for (const stage of graph.stages) {
          assert.equal(
            readFileSync(join(baseline.outDir, stage.file), 'utf8'),
            readFileSync(join(opted.outDir, stage.file), 'utf8'),
            stage.file,
          );
        }
      }
    }
    for (const contract of ['glass', 'specular', 'direct', 'glossy']) {
      for (const stage of profileGraph(baseCatalog, contract).stages) {
        if (!stage.file.endsWith('-solar-lighting.wgsl')) {
          assert.equal(
            readFileSync(join(baseline.outDir, stage.file), 'utf8'),
            readFileSync(join(opted.outDir, stage.file), 'utf8'),
            stage.file,
          );
        }
      }
    }
  } finally {
    rmSync(baseline.outDir, { recursive: true, force: true });
    rmSync(opted.outDir, { recursive: true, force: true });
    if (existsSync(invalid.outDir)) rmSync(invalid.outDir, { recursive: true, force: true });
  }
});

test('incompatible native QA flags reject combination', () => {
  for (const [label, env] of [
    ['Glass Sky', { AIR_NATIVE_DIRECTIONAL_SHADOW_QA: '1', AIR_GLASS_SKY_STAGE: '1' }],
    ['reconstructed Glass', { AIR_NATIVE_DIRECTIONAL_SHADOW_QA: '1', AIR_NATIVE_RECONSTRUCTED_GLASS_QA: '1' }],
  ]) {
    const run = assembleToTemp(env);
    try {
      assert.notEqual(run.result.status, 0, `${label} must fail`);
      assert.match(`${run.result.stderr || ''}${run.result.stdout || ''}`, /cannot be combined/);
    } finally {
      if (existsSync(run.outDir)) rmSync(run.outDir, { recursive: true, force: true });
    }
  }
});

for (const [kind, file] of SOLAR_FILES) {
  test(`opt-in ${kind} solar-lighting matches validated WGSL tokens`, () => {
    const run = assembleToTemp({ AIR_NATIVE_DIRECTIONAL_SHADOW_QA: '1' });
    try {
      assert.equal(run.result.status, 0, run.result.stderr || run.result.stdout);
      const rel = `ray-profiles/${RELIEF_PROFILE}/${file}`;
      const generated = readFileSync(join(run.outDir, rel), 'utf8');
      assert.equal(
        createHash('sha256').update(historicalSolarTokens(generated)).digest('hex'),
        VALIDATED_SOLAR_HASHES[kind],
        'validated shader fingerprint',
      );
      const qaCopy = join(run.outDir, 'qa', `orbit-directional-shadow-${file}`);
      assert.ok(existsSync(qaCopy), 'qa export copy required');
      assert.equal(
        createHash('sha256').update(readFileSync(qaCopy, 'utf8')).digest('hex'),
        createHash('sha256').update(generated).digest('hex'),
        'qa copy must match profile export',
      );
    } finally {
      rmSync(run.outDir, { recursive: true, force: true });
    }
  });
}

test('shared transform fails closed on double apply', async () => {
  const { manifest, ray, builder, window } = await loadRayTransport('specular');
  window.EngineDirectionalShadowQaDigest = (text) => createHash('sha256').update(text).digest('hex');
  const params = {
    maxSpheres: 32,
    worldGeometry: true,
    globalRelief: true,
    primaryWater: false,
    lineLighting: false,
    reliefDirectionalBounds: true,
    solarParentDirectionalBounds: true,
    cloudTransport: false,
  };
  const graph = manifest.buildSpecularTransportWGSL(ray, params);
  const qa = window.EngineDirectionalShadowQa;
  const solar = graph.files['specular-solar-lighting.wgsl'];
  const once = qa.applyOrbitDirectionalShadowCandidate(solar, builder.functionRange);
  assert.throws(() => qa.applyOrbitDirectionalShadowCandidate(once, builder.functionRange), /policy changed/);
});
