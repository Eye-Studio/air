import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const realGenerated = join(root, 'native/shaders/generated');

const DRY_PROFILE = 'world-dry';
const WET_PROFILE = 'world-water';
const SKY_FILE = 'glass-sky-lighting.wgsl';
const DRY_SIX_IDS = Object.freeze([
  'glassPrepare',
  'glassExpand',
  'glassLighting',
  'glassSkyLighting',
  'glassSolarLighting',
  'glassCompose',
]);
const FIVE_ORDER = Object.freeze([
  'prepare', 'expand', 'lighting', 'solarLighting', 'compose',
]);
const SIX_ORDER = Object.freeze([
  'prepare', 'expand', 'lighting', 'skyLighting', 'solarLighting', 'compose',
]);

function snapshotGenerated() {
  if (!existsSync(realGenerated)) return null;
  const snapshot = {};
  function visit(directory, prefix = '') {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const key = prefix + name;
      const st = statSync(path);
      snapshot[key] = st.isDirectory()
        ? { dir: true, mtimeMs: st.mtimeMs }
        : {
          size: st.size,
          mtimeMs: st.mtimeMs,
          sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
        };
      if (st.isDirectory()) visit(path, `${key}/`);
    }
  }
  visit(realGenerated);
  return snapshot;
}

function assembleToTemp(envExtra = {}) {
  const outDir = mkdtempSync(join(tmpdir(), 'air-native-glass-sky-'));
  const before = snapshotGenerated();
  const env = { ...process.env, ...envExtra };
  if (!('AIR_GLASS_SKY_STAGE' in envExtra)) delete env.AIR_GLASS_SKY_STAGE;
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
    env,
  });
  const after = snapshotGenerated();
  return { outDir, before, after, result };
}

function profileGlass(catalog, id) {
  return catalog.profiles.find((p) => p.id === id).graphs.find((g) => g.id === 'glass');
}

function hashTree(directory) {
  const files = {};
  function visit(dir, prefix = '') {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const key = prefix + name;
      if (statSync(path).isDirectory()) visit(path, `${key}/`);
      else files[key] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  }
  visit(directory);
  return files;
}

test('AIR_GLASS_SKY_STAGE opt-in exports dry six-stage Glass; wet five exact vs baseline', async () => {
  const { manifest } = await loadRayTransport('glass');
  assert.equal(typeof manifest.getGlassTransportStages, 'function', 'shared getter required');
  assert.equal(typeof manifest.buildGlassTransportWGSL, 'function');

  const expectedSix = Array.from(
    manifest.getGlassTransportStages({ primaryWater: false, glassSkyStage: true }),
  );
  assert.deepEqual(expectedSix.map((s) => s.id), [...DRY_SIX_IDS]);
  const sky = expectedSix.find((s) => s.id === 'glassSkyLighting');
  assert.equal(sky.file, SKY_FILE);
  assert.equal(sky.workgroupsZ, 12);

  const baseline = assembleToTemp({});
  const opted = assembleToTemp({ AIR_GLASS_SKY_STAGE: '1' });
  const invalid = assembleToTemp({ AIR_GLASS_SKY_STAGE: '2' });
  try {
    assert.equal(baseline.result.status, 0, baseline.result.stderr || baseline.result.stdout);
    assert.equal(opted.result.status, 0, opted.result.stderr || opted.result.stdout);
    assert.notEqual(invalid.result.status, 0, 'invalid AIR_GLASS_SKY_STAGE must fail');
    assert.match(
      `${invalid.result.stderr || ''}${invalid.result.stdout || ''}`,
      /Invalid AIR_GLASS_SKY_STAGE/,
    );
    assert.deepEqual(baseline.after, baseline.before, 'baseline must not touch real generated');
    assert.deepEqual(opted.after, opted.before, 'opt-in must not touch real generated');

    const baseCatalog = JSON.parse(
      readFileSync(join(baseline.outDir, 'ray-native-profiles.json'), 'utf8'),
    );
    const optCatalog = JSON.parse(
      readFileSync(join(opted.outDir, 'ray-native-profiles.json'), 'utf8'),
    );
    const baseSources = readFileSync(join(baseline.outDir, 'ray-native-profiles.rs'), 'utf8');
    const optSources = readFileSync(join(opted.outDir, 'ray-native-profiles.rs'), 'utf8');

    const dry = profileGlass(optCatalog, DRY_PROFILE);
    assert.equal(dry.bytesPerPixel, 1104);
    assert.deepEqual(dry.stageOrder, [...SIX_ORDER]);
    assert.deepEqual(dry.stages.map((s) => s.id), [...DRY_SIX_IDS]);
    const drySky = dry.stages.find((s) => s.id === 'glassSkyLighting');
    assert.equal(drySky.file, `ray-profiles/${DRY_PROFILE}/${SKY_FILE}`);
    assert.equal(drySky.workgroupsZ, 12);
    for (const stage of dry.stages) {
      const body = readFileSync(join(opted.outDir, stage.file), 'utf8');
      assert.ok(body.length > 0, stage.file);
    }
    assert.ok(existsSync(join(opted.outDir, `ray-profiles/${DRY_PROFILE}/${SKY_FILE}`)));

    const wetBase = profileGlass(baseCatalog, WET_PROFILE);
    const wetOpt = profileGlass(optCatalog, WET_PROFILE);
    assert.equal(wetOpt.bytesPerPixel, 3024);
    assert.deepEqual(wetOpt.stageOrder, [...FIVE_ORDER]);
    assert.deepEqual(wetOpt.stages.map((s) => s.id), wetBase.stages.map((s) => s.id));
    assert.deepEqual(wetOpt.stages, wetBase.stages);
    assert.deepEqual(wetOpt.manifest, wetBase.manifest);
    for (const stage of wetOpt.stages) {
      assert.equal(
        readFileSync(join(opted.outDir, stage.file), 'utf8'),
        readFileSync(join(baseline.outDir, stage.file), 'utf8'),
        stage.file,
      );
    }

    const stagedOpt = JSON.parse(
      readFileSync(join(opted.outDir, 'ray-staged-manifest.json'), 'utf8'),
    );
    const stagedGlass = stagedOpt.graphs.find((g) => g.id === 'glass');
    assert.deepEqual(stagedGlass.stageOrder, [...FIVE_ORDER]);
    assert.equal(stagedGlass.stages.length, 5);

    const labOpt = profileGlass(optCatalog, 'lab');
    assert.deepEqual(labOpt.stageOrder, [...SIX_ORDER]);
    assert.equal(labOpt.stages.length, 6);

    const dryProfiles = optCatalog.profiles.filter(p => p.params.primaryWater === false);
    const skyMentions = optSources.split('\n').filter(line => line.includes(SKY_FILE));
    assert.equal(skyMentions.length, dryProfiles.length, 'one tuple per dry profile in source index');
    for (const profile of dryProfiles) {
      assert.equal(skyMentions.filter(line => line.includes(`ray-profiles/${profile.id}/${SKY_FILE}`)).length,1);
    }
    assert.ok(optSources.includes(`ray-profiles/${DRY_PROFILE}/${SKY_FILE}`));
    assert.equal(baseSources.includes(SKY_FILE), false);

    const zero = assembleToTemp({ AIR_GLASS_SKY_STAGE: '0' });
    try {
      assert.equal(zero.result.status, 0, zero.result.stderr || zero.result.stdout);
      assert.deepEqual(
        hashTree(join(zero.outDir, 'ray-profiles')),
        hashTree(join(baseline.outDir, 'ray-profiles')),
        'AIR_GLASS_SKY_STAGE=0 must match unset baseline bytes',
      );
    } finally {
      rmSync(zero.outDir, { recursive: true, force: true });
    }
  } finally {
    // All prior readFileSync handles are closed before cleanup.
    rmSync(baseline.outDir, { recursive: true, force: true });
    rmSync(opted.outDir, { recursive: true, force: true });
    if (existsSync(invalid.outDir)) rmSync(invalid.outDir, { recursive: true, force: true });
  }
});
