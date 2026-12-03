import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const assemblerUrl = new URL('../native/tools/assemble-shaders.mjs', import.meta.url);
const assembler = fileURLToPath(assemblerUrl);
const source = readFileSync(assemblerUrl, 'utf8');
const admission = 'params.worldGeometry === true && params.cooperativeAtmosphere !== true';
const helper = 'getPrimarySkyColorFromProMiss';
const intervalDirectPrepareQa = new Set([
  'qa/global-positive-field-interval-direct-prepare-baseline.wgsl',
  'qa/global-positive-field-interval-direct-prepare-candidate.wgsl',
]);

test('native Direct admission requires explicit world and non-cooperative atmosphere', () => {
  const build = source.match(/function resolveContractParams\(contract, params = DEFAULT_PARAMS\) \{[\s\S]*?\n\}/);
  assert.ok(build, 'actual Direct contract builder');
  const resolve = vm.runInNewContext(`(${build[0]})`, {
    DEFAULT_PARAMS: { worldGeometry: true }, ray: {},
    glassTransportParams: params => params,
  });
  const invoke = params => resolve({ id: 'direct' }, params);
  assert.equal(invoke().proPrimarySkyMiss, true);
  for (const worldGeometry of [true, false, undefined, 1]) {
    for (const cooperativeAtmosphere of [true, false, undefined]) {
      const params = { worldGeometry, cooperativeAtmosphere, primaryWater: true };
      assert.equal(invoke(params).proPrimarySkyMiss,
        worldGeometry === true && cooperativeAtmosphere !== true);
      assert.equal(invoke(params).primaryWater, true);
    }
  }
});

function files(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(directory, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`]).sort();
}

test('actual native assembler admits only world Direct, retaining guarded small-body query and ABI', { timeout: 180000 }, () => {
  const temp = mkdtempSync(join(tmpdir(), 'air-native-primary-sky-'));
  const current = join(temp, 'current');
  const baseline = join(temp, 'baseline');
  const env = { ...process.env, AIR_GLASS_SKY_STAGE: '0' };
  function run(args, input) {
    const result = spawnSync(process.execPath, args, {
      encoding: 'utf8', windowsHide: true, timeout: 80000, env,
      ...(input !== undefined ? { input } : {}),
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
  try {
    run([assembler, '--out-dir', current]);
    assert.equal(source.split(admission).length, 2, 'one admission point');
    // Execute the same assembler with admission disabled, resolving its original imports.
    const baselineSource = source.replace(admission, 'false')
      .replace(/from '([^']+)'/g, (match, specifier) => specifier.startsWith('.')
        ? `from ${JSON.stringify(new URL(specifier, assemblerUrl).href)}` : match)
      .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(assembler).href));
    run(['--input-type=module', '-'],
      `process.argv = ${JSON.stringify([process.execPath, assembler, '--out-dir', baseline])};\n${baselineSource}`);
    const generated = files(current);
    assert.deepEqual(generated, files(baseline));
    const admitted = new Set([
      'ray-staged/direct-prepare.wgsl',
      'ray-profiles/world-dry/direct-prepare.wgsl',
      'ray-profiles/world-dry-relief/direct-prepare.wgsl',
      'ray-profiles/world-water/direct-prepare.wgsl',
      'ray-profiles/forest/direct-prepare.wgsl',
    ]);
    for (const file of generated) {
      const actual = readFileSync(join(current, file), 'utf8');
      const previous = readFileSync(join(baseline, file), 'utf8');
      if (file.endsWith('.json')) {
        const strip = text => JSON.parse(text, (key, value) => key === 'proPrimarySkyMiss' ? undefined : value);
        assert.deepEqual(strip(actual), strip(previous), `${file}: only declared primary-sky admission differs`);
        continue;
      }
      const worldDirect = /^(ray-staged|ray-profiles\/(?:world-(?:dry(?:-relief)?|water)|forest))\/direct-/.test(file);
      if (!worldDirect) {
        assert.equal(actual, previous, `${file}: lab/non-Direct/manifest remains byte-identical`);
        if (file.endsWith('.wgsl')) {
          if (intervalDirectPrepareQa.has(file)) {
            assert.ok(actual.includes(helper),
              `${file}: interval direct-prepare QA uses explicit proPrimarySkyMiss, not production admission`);
          } else {
            assert.ok(!actual.includes(helper), `${file}: no helper`);
          }
        }
        if (intervalDirectPrepareQa.has(file)) continue;
      }
      if (!admitted.has(file)) continue;
      assert.notEqual(actual, previous, `${file}: admission changes prepare`);
      assert.match(actual, /(?:preparedColor|color) = getPrimarySkyColorFromProMiss\(rd\)/);
      const body = actual.match(/fn getPrimarySkyColorFromProMiss\(rd: vec3f\) -> vec3f \{([\s\S]*?)\n\}/)?.[1];
      assert.ok(body, `${file}: emitted shared helper`);
      assert.match(body, /var bodyBlockRay = -1\.0;\s*if \(uGravityBodyRadius\(\) <= 1\.0\) \{\s*bodyBlockRay = intersectGravityBody\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS, rd\);\s*\}/);
      assert.equal((body.match(/intersectGravityBody\(/g) || []).length, 1);
      assert.doesNotMatch(body, /getSkyColorInternal\(|getPrimarySkyColor\(/);
      assert.match(body, /integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
