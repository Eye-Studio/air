import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'native/tools/assemble-shaders.mjs');
const source = readFileSync(script, 'utf8');
const ordinary = join(root, 'native/shaders/generated');
const validator = process.env.AIR_WGSL_VALIDATOR
  || join(root, 'native/target/debug', process.platform === 'win32' ? 'wgsl-validate.exe' : 'wgsl-validate');

function snapshot(directory, metadata = false) {
  if (!existsSync(directory)) return null;
  const files = {};
  function visit(dir) {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name), stat = statSync(path);
      if (stat.isDirectory()) visit(path);
      else files[relative(directory, path)] = {
        hash: createHash('sha256').update(readFileSync(path)).digest('hex'),
        ...(metadata ? { mtimeMs: stat.mtimeMs } : {}),
      };
    }
  }
  visit(directory);
  return files;
}

function run(args, sky, shadow) {
  const env = { ...process.env };
  delete env.AIR_PRIMARY_SKY_QUERIES;
  delete env.AIR_LOCAL_SHADOW_QUERIES;
  delete env.AIR_GLASS_SKY_STAGE;
  if (sky !== undefined) env.AIR_PRIMARY_SKY_QUERIES = sky;
  if (shadow !== undefined) env.AIR_LOCAL_SHADOW_QUERIES = shadow;
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 60000,
  });
}

test('strict sky flag rejects malformed values, ordinary output and combined query flags before writes', () => {
  const before = snapshot(ordinary, true);
  for (const value of ['', 'true', 'false', '01', '2', 'yes', ' 1']) {
    const result = run([], value);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Strict AIR_PRIMARY_SKY_QUERIES/);
  }
  for (const [args, shadow, error] of [
    [[], undefined, /requires isolated --out-dir/],
    [['--output-dir', 'unused'], undefined, /requires isolated --out-dir/],
    [['--out-dir', ordinary], undefined, /cannot replace the ordinary generated bank/],
    [[`--out-dir=${join(ordinary, '..', 'generated')}`], undefined, /cannot replace the ordinary generated bank/],
    [[], '1', /mutually exclusive/],
  ]) {
    const result = run(args, '1', shadow);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, error);
  }
  assert.deepEqual(snapshot(ordinary, true), before);
});

test('isolated export emits named clear-sky graphs while defaults and stock profile bytes stay unchanged', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'air-native-sky-query-'));
  const before = snapshot(ordinary, true);
  try {
    for (const [name, flag] of [['unset', undefined], ['zero', '0'], ['sky', '1']]) {
      const result = run(['--out-dir', join(temp, name)], flag);
      assert.equal(result.status, 0, result.stderr);
    }
    const baseline = snapshot(join(temp, 'unset'));
    const optIn = snapshot(join(temp, 'sky'));
    assert.deepEqual(snapshot(join(temp, 'zero')), baseline);
    const stock = JSON.parse(readFileSync(join(temp, 'unset/ray-native-profiles.json'), 'utf8'));
    const catalog = JSON.parse(readFileSync(join(temp, 'sky/ray-native-profiles.json'), 'utf8'));
    assert.deepEqual(catalog.profiles.slice(0, stock.profiles.length), stock.profiles);
    for (const [file, bytes] of Object.entries(baseline)) {
      if (['ray-native-profiles.json', 'ray-native-profiles.rs'].includes(file)) continue;
      assert.deepEqual(optIn[file], bytes, file);
    }
    const clearProfiles = catalog.profiles.slice(stock.profiles.length);
    assert.deepEqual(clearProfiles.map(p => p.id), [
      'world-dry-clear-sky', 'world-dry-lit-clear-sky', 'world-dry-relief-clear-sky', 'forest-clear-sky',
    ]);
    const shared = await loadRayTransport('direct');
    shared.ray = shared.manifest.createRuntimeRaySourceProvider(shared.ray);
    assert.equal(shared.ray.createRayCloudsWGSL(undefined), shared.ray.createRayCloudsWGSL(true));
    assert.notEqual(shared.ray.createRayCloudsWGSL(undefined), shared.ray.createRayCloudsWGSL(false));
    const rustLookup = readFileSync(join(temp, 'sky/ray-native-profiles.rs'), 'utf8');
    const emittedModules = [];
    for (const profile of catalog.profiles) {
      const direct = profile.graphs.find(graph => graph.id === 'direct');
      const eligible = direct.params.worldGeometry === true && direct.params.primaryWater === false
        && direct.params.cloudTransport === false && direct.params.cooperativeAtmosphere !== true
        && direct.params.proPrimarySkyMiss === true;
      assert.equal(Boolean(direct.manifest.skyQueries), eligible, profile.id);
      if (!eligible) continue;
      const original = stock.profiles.find(p => `${p.id}-clear-sky` === profile.id);
      assert.ok(original, profile.id);
      assert.deepEqual(profile.params, { ...original.params, cloudTransport: false, cooperativeAtmosphere: false });
      assert.equal(direct.bytesPerPixel, 464);
      assert.equal(direct.stages.length, 9);
      assert.equal(new Set(direct.stages.map(s => s.id)).size, 9);
      assert.equal(direct.stages.find(s => s.id === 'directSkySunBody').workgroupsZ, 13);
      const expected = shared.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(
        shared.manifest.buildDirectTransportWGSL(shared.ray, direct.params));
      assert.deepEqual(direct.manifest, JSON.parse(JSON.stringify(expected.manifest)));
      for (const stage of direct.stages) {
        const code = readFileSync(join(temp, 'sky', stage.file), 'utf8');
        assert.equal(code, expected.files[stage.file.split('/').at(-1)], stage.file);
        assert.ok(rustLookup.includes(`include_str!(${JSON.stringify(stage.file)})`), stage.file);
        emittedModules.push({ file: stage.file, code });
      }
    }
    assert.equal(emittedModules.length, 36);
    await t.test('Naga validates actual emitted clear-sky Direct modules without GPU execution', {
      skip: !existsSync(validator) ? 'Set AIR_WGSL_VALIDATOR to a built Naga stdin validator' : false,
    }, () => {
      for (const { file, code } of emittedModules) {
        const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 60000 });
        assert.ifError(result.error);
        assert.equal(result.status, 0, `${file}: ${result.stderr}${result.stdout}`);
        assert.match(result.stdout, /PASS Naga; no GPU/);
      }
    });
    assert.deepEqual(snapshot(ordinary, true), before);
  } finally {
    assert.match(relative(tmpdir(), temp), /^air-native-sky-query-[^/\\]+$/);
    rmSync(temp, { recursive: true, force: true });
  }
});

async function exporterContracts(flag = '1') {
  const shared = await loadRayTransport('direct');
  shared.ray = shared.manifest.createRuntimeRaySourceProvider(shared.ray);
  const context = { ctx: { window: shared.window }, manifest: shared.manifest, ray: shared.ray,
    primarySkyQueryExport: flag, localShadowQueryExport: undefined, primarySolarQueryExport: undefined,
    DEFAULT_PARAMS: { maxSpheres: 32, worldGeometry: true, primaryWater: true, lineLighting: true },
    glassTransportParams: params => params };
  vm.createContext(context);
  const contracts = source.slice(source.indexOf('const STAGE_CONTRACTS ='), source.indexOf('/** Atomic Pro passes'));
  const selection = source.slice(source.indexOf('const SAFE_STAGE_FILE ='), source.indexOf('function stageRecords('));
  vm.runInContext(`${contracts}\n${selection}\nglobalThis.api = { contracts: STAGE_CONTRACTS,
    resolveContractParams, resolveContractStages, safeFile: SAFE_STAGE_FILE };`, context);
  return { ...shared, api: context.api };
}

test('actual exporter eligibility preserves canonical Direct for every unsupported capability', async () => {
  const { api } = await exporterContracts();
  const contract = api.contracts.find(c => c.id === 'direct');
  const clear = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
    cloudTransport: false, cooperativeAtmosphere: false, lineLighting: false };
  assert.equal(api.resolveContractParams(contract, clear).primarySkyQueries, true);
  for (const change of [{ worldGeometry: false }, { worldGeometry: undefined },
    { primaryWater: true }, { primaryWater: undefined }, { cloudTransport: true },
    { cloudTransport: undefined }, { cooperativeAtmosphere: true }]) {
    const params = api.resolveContractParams(contract, { ...clear, ...change });
    assert.equal(params.primarySkyQueries, undefined, JSON.stringify(change));
    assert.equal(api.resolveContractStages(contract, params).length, 5);
    const graph = contract.build(params);
    assert.equal(graph.manifest.skyQueries, undefined);
  }
  for (const other of api.contracts.filter(c => c.id !== 'direct')) {
    assert.equal(api.resolveContractParams(other, clear).primarySkyQueries, undefined);
  }
  const off = await exporterContracts('0');
  assert.equal(off.api.resolveContractParams(off.api.contracts[0], clear).primarySkyQueries, undefined);
});

test('eligible Direct export uses exact shared nine-stage 464B factory metadata and Z13 catalog', async () => {
  const { api, window, manifest, ray } = await exporterContracts();
  const contract = api.contracts.find(c => c.id === 'direct');
  const params = api.resolveContractParams(contract, { maxSpheres: 32, worldGeometry: true,
    primaryWater: false, cloudTransport: false, lineLighting: false });
  assert.equal(params.proPrimarySkyMiss, true);
  const actual = contract.build(params);
  const expected = window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(
    manifest.buildDirectTransportWGSL(ray, params));
  assert.deepEqual(actual, expected);
  const catalog = api.resolveContractStages(contract, params);
  assert.deepEqual(JSON.parse(JSON.stringify(catalog)), JSON.parse(JSON.stringify(actual.manifest.stageCatalog)));
  assert.equal(catalog.length, 9);
  assert.equal(new Set(catalog.map(s => s.id)).size, 9);
  assert.equal(actual.manifest.bytesPerPixel, 464);
  assert.equal(actual.manifest.skyQueries.slots, 13);
  assert.equal(catalog.find(s => s.file === 'direct-sky-sun-body.wgsl').workgroupsZ, 13);
  for (const stage of catalog) {
    assert.ok(api.safeFile.test(stage.file), stage.file);
    assert.equal(typeof actual.files[stage.file], 'string');
  }
  for (const bad of ['direct-sky-other.wgsl', '../direct-sky-resolve.wgsl', 'direct-sky-resolve.wgsl.extra']) {
    assert.equal(api.safeFile.test(bad), false);
  }
  assert.deepEqual(Object.keys(actual.files), Array.from(catalog, s => s.file));
});
