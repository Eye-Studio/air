import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'native/tools/assemble-shaders.mjs');
const ordinary = join(root, 'native/shaders/generated');
const flags = ['AIR_PRIMARY_SKY_QUERIES', 'AIR_PRIMARY_SOLAR_QUERIES', 'AIR_LOCAL_SHADOW_QUERIES'];
const validator = process.env.AIR_WGSL_VALIDATOR
  || join(root, 'native/target/debug', process.platform === 'win32' ? 'wgsl-validate.exe' : 'wgsl-validate');
const plain = value => JSON.parse(JSON.stringify(value));
const json = path => JSON.parse(readFileSync(path, 'utf8'));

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

function run(args, values = []) {
  const env = { ...process.env };
  for (const flag of [...flags, 'AIR_GLASS_SKY_STAGE']) delete env[flag];
  values.forEach((value, index) => { if (value !== undefined) env[flags[index]] = value; });
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 60000,
  });
}

test('native composed exporter strictly rejects invalid flags and non-isolated output before writes', () => {
  const before = snapshot(ordinary, true);
  for (const [index, flag] of flags.entries()) {
    for (const invalid of ['', 'true', 'false', '01', '2', 'yes', ' 1', '1 ']) {
      const values = [];
      values[index] = invalid;
      const result = run([], values);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, new RegExp(`Strict ${flag}`));
    }
  }
  for (const sky of [undefined, '0']) {
    const result = run([], [sky, '1', '0']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires AIR_PRIMARY_SKY_QUERIES=1/);
  }
  for (const solar of [undefined, '0']) {
    const result = run([], ['1', solar, '1']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unless AIR_PRIMARY_SOLAR_QUERIES=1 is explicit/);
  }
  for (const args of [[], ['--output-dir', 'unused'], ['--out-dir', ordinary],
    [`--out-dir=${join(ordinary, '..', 'generated')}`]]) {
    const result = run(args, ['1', '1', '1']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires isolated --out-dir|cannot replace the ordinary generated bank/);
  }
  assert.deepEqual(snapshot(ordinary, true), before);
});

test('actual isolated exports preserve stock bytes and exactly share the composed catalog and repeated schedules', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'air-native-local-composer-'));
  const before = snapshot(ordinary, true);
  try {
    for (const [name, values] of [
      ['unset', []], ['zero', ['0', '0', '0']],
      ['solar', ['1', '1', '0']], ['local', ['1', '1', '1']],
    ]) {
      const result = run(['--out-dir', join(temp, name)], values);
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    }
    const baseline = snapshot(join(temp, 'unset'));
    assert.deepEqual(snapshot(join(temp, 'zero')), baseline, 'all flags zero preserve default bytes');
    const stock = json(join(temp, 'unset/ray-native-profiles.json'));
    const shared = await loadRayTransport('direct');
    shared.ray = shared.manifest.createRuntimeRaySourceProvider(shared.ray);
    const composer = shared.window.EngineDirectQueryComposer;
    const emitted = [];
    for (const name of ['solar', 'local']) {
      const directory = join(temp, name);
      const files = snapshot(directory);
      const exported = json(join(directory, 'ray-native-profiles.json'));
      assert.deepEqual(exported.profiles.slice(0, stock.profiles.length), stock.profiles,
        `${name}: undefined clouds remain enabled in stock profiles`);
      for (const [file, bytes] of Object.entries(baseline)) {
        if (['ray-native-profiles.json', 'ray-native-profiles.rs'].includes(file)) continue;
        assert.deepEqual(files[file], bytes, `${name}/${file}`);
      }
      const candidates = exported.profiles.slice(stock.profiles.length);
      assert.deepEqual(candidates.map(profile => profile.id), [
        'world-dry-clear-sky', 'world-dry-lit-clear-sky',
        'world-dry-relief-clear-sky', 'forest-clear-sky',
      ]);
      const lookup = readFileSync(join(directory, 'ray-native-profiles.rs'), 'utf8');
      for (const profile of candidates) {
        const original = stock.profiles.find(p => `${p.id}-clear-sky` === profile.id);
        assert.deepEqual(profile.params, { ...original.params, cloudTransport: false, cooperativeAtmosphere: false });
        const direct = profile.graphs.find(graph => graph.id === 'direct');
        assert.equal(direct.params.primarySkyQueries, true);
        assert.equal(direct.params.primarySolarQueries, true);
        assert.equal(direct.params.localShadowQueries, name === 'local' ? true : undefined);
        const base = shared.manifest.buildDirectTransportWGSL(shared.ray, direct.params);
        const expected = name === 'local' ? composer.composeOptimizedClearDirectTransport(base)
          : composer.composeSkySolarTransport(base);
        const catalog = name === 'local' ? composer.getClearStageCatalog() : composer.getStageCatalog();
        assert.deepEqual(direct.manifest, plain(expected.manifest));
        assert.deepEqual(direct.stageOrder, plain(expected.manifest.stageOrder));
        assert.equal(direct.bytesPerPixel, 464);
        assert.equal(direct.stages.length, name === 'local' ? 18 : 11);
        assert.equal(new Set(direct.stages.map(stage => stage.id)).size, direct.stages.length);
        assert.deepEqual(direct.stages, plain(catalog.map(stage => ({
          id: stage.id, file: `ray-profiles/${profile.id}/${stage.file}`,
          entryPoint: expected.manifest.entryPoint, readonly: !!stage.readonly,
          ...(stage.workgroupsZ != null ? { workgroupsZ: stage.workgroupsZ } : {}),
        }))));
        if (name === 'local') {
          assert.deepEqual(direct.queryDispatchRules, plain(composer.getQueryDispatchRules(expected.manifest)));
          assert.deepEqual(direct.queryDemandRules, plain(composer.getQueryDemandRules(expected.manifest)));
          const schedule = shared.window.EngineDirectShadowQueryBuilder.executionStages(expected);
          assert.deepEqual(direct.manifest.executionStageIds, plain(schedule.map(stage => stage.id)));
          assert.equal(schedule.length, profile.params.lineLighting ? 59 : 19);
          assert.equal(direct.stages.find(stage => stage.id === 'directSkySunBody').workgroupsZ, 13);
          for (const id of ['directShadowBody', 'directShadowCharacter'])
            assert.equal(direct.stages.find(stage => stage.id === id).workgroupsZ, 5);
          for (const id of ['directSunShadowBody', 'directSunShadowCharacter'])
            assert.equal(direct.stages.find(stage => stage.id === id).workgroupsZ, 10);
          const reduceAt = schedule.findIndex(stage => stage.id === 'directSolarVisibility');
          assert.ok(reduceAt >= 3);
          assert.deepEqual(plain(schedule.slice(reduceAt - 3, reduceAt).map(stage => stage.id)),
            ['directSunShadowPrepare', 'directSunShadowBody', 'directSunShadowCharacter']);
        } else {
          assert.equal(direct.queryDispatchRules,undefined);
          assert.equal(direct.queryDemandRules,undefined);
          assert.equal(direct.manifest.executionStageIds.length, 11);
          assert.ok(direct.stages.every(stage => !stage.id.startsWith('directSunShadow')));
        }
        for (const stage of direct.stages) {
          const code = readFileSync(join(directory, stage.file), 'utf8');
          assert.equal(code, expected.files[stage.file.split('/').at(-1)], `${name}/${stage.file}`);
          assert.ok(lookup.includes(`include_str!(${JSON.stringify(stage.file)})`), stage.file);
          if (name === 'local') emitted.push({ file: stage.file, code });
        }
      }
    }
    assert.equal(emitted.length, 72, 'all 18 actual modules for each of four candidates');
    await t.test('Naga validates all 72 actual candidate modules across four clear profiles, without GPU execution', {
      skip: !existsSync(validator) ? 'Existing Naga executable unavailable; no Cargo build requested' : false,
    }, () => {
      for (const { file, code } of emitted) {
        const result = spawnSync(validator, [], {
          input: code, encoding: 'utf8', windowsHide: true, timeout: 30000,
        });
        assert.ifError(result.error);
        assert.equal(result.status, 0, `${file}: ${result.stderr}${result.stdout}`);
        assert.match(result.stdout, /PASS Naga; no GPU/);
      }
    });
  } finally {
    assert.deepEqual(snapshot(ordinary, true), before, 'ordinary generated bank unchanged, including mtimes');
    assert.match(relative(tmpdir(), temp), /^air-native-local-composer-[^/\\]+$/);
    rmSync(temp, { recursive: true, force: true });
  }
});
