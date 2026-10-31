import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

test('archived QA document selection stays hash-bound and cannot leave ground directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'air-atmosphere-stage-'));
  const clean = async directory => {
    assert.ok(resolve(directory).startsWith(resolve(root) + sep) || resolve(directory) === resolve(root));
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await clean(path); else await rm(path);
    }
    await rmdir(directory);
  };
  try {
    const dist = join(root, 'dist'), ground = join(dist, 'ground'), frozen = join(root, 'frozen');
    await mkdir(ground, { recursive: true }); await mkdir(frozen);
    const html = '<!doctype html><html><head></head><body>CONTROLLED baseline</body></html>';
    const sha = createHash('sha256').update(html).digest('hex');
    await writeFile(join(ground, 'archived.html'), html);
    await writeFile(join(ground, 'relief-cohorts-runtime.html'), html.replace('baseline', 'newer'));
    await writeFile(join(frozen, 'build-info.json'), JSON.stringify({ revision: 'controlled', dirty: false }));
    const receipt = join(root, 'receipt.json');
    await writeFile(receipt, JSON.stringify({ revision: 'controlled', htmlSHA256: sha, files: [] }));
    const run = args => spawnSync(process.execPath, ['tools/stage-solar-leaf-qa.mjs', dist, receipt, frozen, ...args],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    const mismatch = run(['atmosphere']);
    assert.equal(mismatch.status, 1); assert.match(mismatch.stderr, /QA document provenance mismatch/);
    const valid = run(['atmosphere', 'archived.html']);
    assert.ifError(valid.error); assert.equal(valid.status, 0, valid.stdout + valid.stderr);
    const config = JSON.parse(valid.stdout);
    assert.equal(config.baseSHA256, sha);
    assert.equal(await readFile(join(ground, config.baseName), 'utf8'), html);
    assert.match(await readFile(join(ground, 'atmosphere-body-runtime.html'), 'utf8'), /captureTerrain:true/);
    const atmospherePage = await readFile(join(ground, 'atmosphere-body-runtime.html'), 'utf8');
    const compare = run(['compare', 'archived.html']);
    assert.ifError(compare.error); assert.equal(compare.status, 0, compare.stdout + compare.stderr);
    const comparison = JSON.parse(compare.stdout);
    assert.equal(comparison.comparison, true); assert.equal(comparison.baseSHA256, sha);
    assert.match(comparison.moduleName, /^sky-body-compare\.[a-f0-9]{12}\.mjs$/);
    assert.match(comparison.baseName, /^sky-body-compare-base\.[a-f0-9]{12}\.html$/);
    assert.match(comparison.scope, /canonical default/);
    const comparisonPage = await readFile(join(ground, 'sky-body-compare-runtime.html'), 'utf8');
    assert.match(comparisonPage, /captureTerrain:false/);
    assert.match(comparisonPage, /skyDirectionalGraph:\(graph\)=>a\.applySolarSkyBodyDirectionalGraph\(graph,window\.EngineWgslModuleSelector\.functionRange\)/);
    const comparisonModule = await readFile(join(ground, comparison.moduleName), 'utf8');
    assert.match(comparisonModule, /skyEnabled:\s*false/);
    assert.equal(createHash('sha256').update(comparisonModule).digest('hex'), comparison.moduleSHA256);
    assert.equal(await readFile(join(ground, 'atmosphere-body-runtime.html'), 'utf8'), atmospherePage);
    assert.equal(await readFile(join(ground, 'archived.html'), 'utf8'), html);
    assert.equal(await readFile(join(ground, 'relief-cohorts-runtime.html'), 'utf8'), html.replace('baseline', 'newer'));
    const ordinary = run(['solar', 'archived.html']);
    assert.ifError(ordinary.error); assert.equal(ordinary.status, 0, ordinary.stdout + ordinary.stderr);
    const ordinaryConfig = JSON.parse(ordinary.stdout);
    assert.equal(ordinaryConfig.comparison, false); assert.match(ordinaryConfig.moduleName, /^solar-leaf\./);
    assert.doesNotMatch(await readFile(join(ground, 'solar-leaf-runtime.html'), 'utf8'), /skyDirectionalGraph:/);
    assert.equal(await readFile(join(ground, 'sky-body-compare-runtime.html'), 'utf8'), comparisonPage);
    for (const name of ['../archived.html', '..\\archived.html', '/archived.html', 'C:archived.html']) {
      const rejected = run(['atmosphere', name]);
      assert.equal(rejected.status, 1); assert.match(rejected.stderr, /base HTML filename/);
    }
  } finally { await clean(root); }
});
