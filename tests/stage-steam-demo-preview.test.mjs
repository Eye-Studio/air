import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  assertSteamNumericId,
  collectDepotMappings,
  depotDestinationDirectory,
  escapeVdfString,
  resultingDepotRelativePath,
  stageSteamDemoPreview,
} from '../tools/stage-steam-demo-preview.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** Synthetic private ids for tests only; not real Steam App/Depot IDs. */
const SYNTHETIC_APP_ID = '480000001';
const SYNTHETIC_DEPOT_ID = '480000002';

function entry(relative, kind, contents) {
  const bytes = Buffer.from(contents);
  return { path: relative, kind, bytes: bytes.length, sha256: sha256(bytes), contents: bytes };
}

async function packageFixture(t, mutate) {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'air-steam-preview-'));
  t.after(async () => rm(temporaryRoot, { recursive: true, force: true }));
  const directory = path.join(temporaryRoot, 'package');
  await mkdir(directory);
  const files = [
    entry('GROUND.exe', 'executable', 'MZ-fixture-executable\n'),
    entry('assets/lab/wall_plaster.jpg', 'asset', 'asset-bytes\n'),
    entry('notices/assets/README.md', 'existing-provenance', 'notice\n'),
  ];
  const manifest = {
    schemaVersion: 1,
    kind: 'ground-windows-demo-staging',
    publicationReady: false,
    dependencyAudit: { publicationReady: false, dynamicLoadsInspected: false },
    stagingRevision: 'c'.repeat(40),
    sourceIdentity: 'Staging HEAD only; not embedded binary source attestation',
    cargoReportSha256: 'd'.repeat(64),
    sourceDirty: false,
    artifact: { target: 'gl-native', features: ['native-jolt'], profile: { opt_level: '3' } },
    openGates: ['Third-party and asset redistribution rights', 'Clean-machine install and sustained performance'],
    entries: files.map(({ path: id, kind, bytes, sha256: digest }) => (
      { path: id, kind, bytes, sha256: digest })),
  };
  if (mutate) mutate({ temporaryRoot, directory, files, manifest });
  for (const file of files) {
    const target = path.join(directory, ...file.path.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.contents);
  }
  await writeFile(path.join(directory, 'package-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n');
  return { temporaryRoot, directory, files, manifest };
}

async function snapshotPackage(directory) {
  const names = (await readdir(directory, { recursive: true }))
    .map(name => String(name).split(path.sep).join('/'))
    .sort();
  const files = {};
  for (const name of names) {
    const full = path.join(directory, ...name.split('/'));
    try {
      files[name] = sha256(await readFile(full));
    } catch {
      // Directories appear in recursive readdir on some Node versions; skip.
    }
  }
  return files;
}

test('numeric private ids and VDF escaping reject injection', () => {
  assert.equal(assertSteamNumericId(SYNTHETIC_APP_ID, 'AppID'), SYNTHETIC_APP_ID);
  assert.equal(assertSteamNumericId(Number(SYNTHETIC_DEPOT_ID), 'DepotID'), SYNTHETIC_DEPOT_ID);
  for (const bad of [0, -1, 1.5, '0', '01', '480000001a', '', null, 'REPLACE_WITH_DEMO_APP_ID']) {
    assert.throws(() => assertSteamNumericId(bad, 'AppID'));
  }
  assert.equal(escapeVdfString('a\\b"c'), 'a\\\\b\\"c');
  assert.throws(() => escapeVdfString('line\nbreak'));
  assert.throws(() => escapeVdfString('nul\0'));
  assert.throws(() => collectDepotMappings([
    { path: 'GROUND.exe', kind: 'executable' },
    { path: 'GROUND.exe', kind: 'executable' },
  ]), /Overlapping depot mapping/);
  assert.throws(() => collectDepotMappings([{ path: 'bad\\path', kind: 'asset' }]), /Invalid depot mapping/);
  assert.throws(() => collectDepotMappings([{ path: 'quote"path', kind: 'asset' }]), /Invalid depot mapping/);
  assert.equal(depotDestinationDirectory('GROUND.exe'), '.');
  assert.equal(depotDestinationDirectory('assets/lab/wall_plaster.jpg'), 'assets/lab/');
  assert.equal(resultingDepotRelativePath('GROUND.exe', '.'), 'GROUND.exe');
  assert.equal(
    resultingDepotRelativePath('assets/lab/wall_plaster.jpg', 'assets/lab/'),
    'assets/lab/wall_plaster.jpg',
  );
  assert.throws(() => resultingDepotRelativePath('GROUND.exe', 'GROUND.exe'), /trailing-separator/);
  assert.throws(
    () => resultingDepotRelativePath('assets/lab/wall_plaster.jpg', 'assets/'),
    /would not preserve relative path/,
  );
});

test('stages explicit one-file mappings and omits internal package manifest', async t => {
  const fixture = await packageFixture(t);
  const outputDirectory = path.join(fixture.temporaryRoot, 'preview-plan');
  const plan = await stageSteamDemoPreview({
    packageDirectory: fixture.directory,
    outputDirectory,
    appId: SYNTHETIC_APP_ID,
    depotId: SYNTHETIC_DEPOT_ID,
  });

  assert.equal(plan.preview, 1);
  assert.equal(plan.appId, SYNTHETIC_APP_ID);
  assert.equal(plan.depotId, SYNTHETIC_DEPOT_ID);
  assert.equal(plan.omittedInternalManifest, true);
  assert.equal(plan.includePackageManifest, false);
  assert.deepEqual(plan.mappings.map(entry => entry.localPath).sort(),
    fixture.files.map(file => file.path).sort());
  for (const mapping of plan.mappings) {
    const expectedDepot = depotDestinationDirectory(mapping.localPath);
    assert.equal(mapping.depotPath, expectedDepot);
    assert.equal(resultingDepotRelativePath(mapping.localPath, mapping.depotPath), mapping.localPath);
    const base = mapping.localPath.includes('/')
      ? mapping.localPath.slice(mapping.localPath.lastIndexOf('/') + 1)
      : mapping.localPath;
    assert.notEqual(mapping.depotPath, mapping.localPath);
    if (mapping.depotPath === '.') {
      assert.equal(base, mapping.localPath);
    } else {
      assert.ok(mapping.depotPath.endsWith('/'));
      assert.equal(`${mapping.depotPath}${base}`, mapping.localPath);
      assert.ok(!mapping.localPath.endsWith(`/${base}/${base}`));
    }
  }
  assert.equal(
    plan.mappings.find(entry => entry.localPath === 'GROUND.exe')?.depotPath,
    '.',
  );
  assert.equal(
    plan.mappings.find(entry => entry.localPath === 'assets/lab/wall_plaster.jpg')?.depotPath,
    'assets/lab/',
  );
  assert.ok(!plan.mappings.some(entry => entry.localPath === 'package-manifest.json'));
  assert.match(plan.scope, /not SteamCMD parse/i);
  assert.equal(plan.steampipeDocs, 'https://partner.steamgames.com/doc/sdk/uploading');

  const depot = await readFile(plan.depotBuildPath, 'utf8');
  const app = await readFile(plan.appBuildPath, 'utf8');
  assert.match(depot, /"DepotID" "480000002"/);
  assert.doesNotMatch(depot, /recursive/i);
  assert.doesNotMatch(depot, /"LocalPath" "\*"/);
  assert.doesNotMatch(depot, /package-manifest\.json/);
  for (const file of fixture.files) {
    const depotDir = depotDestinationDirectory(file.path).replaceAll('/', '\\/');
    assert.match(depot, new RegExp(`"LocalPath" "${file.path.replaceAll('/', '\\/')}"`));
    assert.match(depot, new RegExp(`"DepotPath" "${depotDir}"`));
    assert.doesNotMatch(depot, new RegExp(`"DepotPath" "${file.path.replaceAll('/', '\\/')}"`));
  }
  assert.match(depot, /"LocalPath" "GROUND\.exe"[\s\S]*?"DepotPath" "\."/);
  assert.match(depot, /"LocalPath" "assets\/lab\/wall_plaster\.jpg"[\s\S]*?"DepotPath" "assets\/lab\/"/);
  assert.match(app, /"Preview" "1"/);
  assert.doesNotMatch(app, /SetLive/i);
  assert.doesNotMatch(app, /"Local"/);
  assert.doesNotMatch(app, /password|login|credential/i);
  assert.match(app, /"AppID" "480000001"/);
  assert.equal(path.resolve(plan.contentRoot), path.resolve(fixture.directory));
  assert.equal(path.resolve(plan.buildOutput), path.join(path.resolve(outputDirectory), 'steam-build-output'));
  assert.equal(path.resolve(plan.outputDirectory).startsWith(path.resolve(fixture.directory) + path.sep), false);
});

test('rejects output overlap with content, existing output and desc injection', async t => {
  const fixture = await packageFixture(t);
  await assert.rejects(stageSteamDemoPreview({
    packageDirectory: fixture.directory,
    outputDirectory: path.join(fixture.directory, 'nested-plan'),
    appId: SYNTHETIC_APP_ID,
    depotId: SYNTHETIC_DEPOT_ID,
  }), /outside content root/);

  const first = path.join(fixture.temporaryRoot, 'taken');
  await mkdir(first);
  await assert.rejects(stageSteamDemoPreview({
    packageDirectory: fixture.directory,
    outputDirectory: first,
    appId: SYNTHETIC_APP_ID,
    depotId: SYNTHETIC_DEPOT_ID,
  }), /new directory/);

  await assert.rejects(stageSteamDemoPreview({
    packageDirectory: fixture.directory,
    outputDirectory: path.join(fixture.temporaryRoot, 'inject'),
    appId: SYNTHETIC_APP_ID,
    depotId: SYNTHETIC_DEPOT_ID,
    desc: 'bad\nDesc',
  }), /control characters/);
});

test('rejects extra package files via verifier and keeps source immutable', async t => {
  const fixture = await packageFixture(t);
  await writeFile(path.join(fixture.directory, 'extra.bin'), 'unexpected');
  await assert.rejects(stageSteamDemoPreview({
    packageDirectory: fixture.directory,
    outputDirectory: path.join(fixture.temporaryRoot, 'extra-plan'),
    appId: SYNTHETIC_APP_ID,
    depotId: SYNTHETIC_DEPOT_ID,
  }), /inventory mismatch/);

  const clean = await packageFixture(t);
  const before = await snapshotPackage(clean.directory);
  const plan = await stageSteamDemoPreview({
    packageDirectory: clean.directory,
    outputDirectory: path.join(clean.temporaryRoot, 'immutable-plan'),
    appId: SYNTHETIC_APP_ID,
    depotId: SYNTHETIC_DEPOT_ID,
  });
  assert.deepEqual(await snapshotPackage(clean.directory), before);
  assert.equal(plan.preview, 1);
  assert.match(plan.scope, /Preview=1/);
  assert.match(plan.scope, /not SteamCMD parse/i);
  assert.doesNotMatch(plan.scope, /\bSteamCMD parsed\b/i);
});

test('dry preview plan never claims SteamCMD execution and optional manifest opt-in is explicit', async t => {
  const fixture = await packageFixture(t);
  const withManifest = await stageSteamDemoPreview({
    packageDirectory: fixture.directory,
    outputDirectory: path.join(fixture.temporaryRoot, 'with-manifest'),
    appId: SYNTHETIC_APP_ID,
    depotId: SYNTHETIC_DEPOT_ID,
    includePackageManifest: true,
  });
  assert.equal(withManifest.omittedInternalManifest, false);
  const depot = await readFile(withManifest.depotBuildPath, 'utf8');
  assert.match(depot, /"LocalPath" "package-manifest\.json"/);
  assert.match(depot, /"LocalPath" "package-manifest\.json"[\s\S]*?"DepotPath" "\."/);
  const manifestMapping = withManifest.mappings.find(entry => entry.localPath === 'package-manifest.json');
  assert.equal(manifestMapping?.depotPath, '.');
  assert.equal(resultingDepotRelativePath('package-manifest.json', '.'), 'package-manifest.json');
  assert.match(withManifest.scope, /Valve SteamPipe preview emits logs\/file manifest/i);
});
