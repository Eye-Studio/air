import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'tools/stage-transport-comparison-qa.mjs');
const revision = 'c2ce0f55' + '0'.repeat(32);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function run(dist, base) {
  return execute(process.execPath, [cli, 'deferred-normal', dist, ...(base ? [base] : [])],
    { cwd: root, windowsHide: true, timeout: 15000, maxBuffer: 256 * 1024 });
}
async function temporary(action) {
  const temp = await mkdtemp(join(tmpdir(), 'air-transport-staging-'));
  try { await action(temp); }
  finally {
    // Only remove the exact directory allocated by this test, never caller paths.
    assert.equal(dirname(resolve(temp)), resolve(tmpdir()));
    assert.ok(temp.startsWith(join(tmpdir(), 'air-transport-staging-')));
    await rm(temp, { recursive: true, force: true });
  }
}
async function artifact(directory, info = { revision, dirty: false }) {
  await mkdir(join(directory, 'ground'), { recursive: true });
  await writeFile(join(directory, 'build-info.json'), JSON.stringify(info));
  const bundles = [];
  for (const [prefix, extension, text] of [
    ['app', 'js', 'window.fakeApplication = 1;\n'],
    ['modules', 'mjs', 'export const fakeModule = 2;\n'],
    ['style', 'css', 'body { color: white; }\n'],
  ]) {
    const bytes = Buffer.from(text), hash = sha(bytes);
    const name = `${prefix}.${hash.slice(0, 10)}.${extension}`;
    await writeFile(join(directory, name), bytes);
    bundles.push({ name, bytes, hash });
  }
  const html = `<!doctype html><html><head><link rel="stylesheet" href="/${bundles[2].name}"></head><body>`
    + `<script src="/${bundles[0].name}"></script><script type="module" src="${bundles[1].name}"></script></body></html>`;
  await writeFile(join(directory, 'ground/index.html'), html);
  return { bundles, html, info: JSON.stringify(info) };
}
async function config(dist) {
  return JSON.parse(await readFile(join(dist, 'ground/transport-comparison-config.json'), 'utf8'));
}
async function assertPrepared(dist, value) {
  assert.equal(value.id, 'deferred-normal');
  assert.equal(value.exportName, 'applyDeferredGlobalNormalGraph');
  assert.deepEqual(value.allowedFiles, ['specular-expand.wgsl']);
  assert.equal(value.files.length, 3);
  for (const item of value.files) {
    const bytes = await readFile(join(dist, 'ground', item.target));
    assert.equal(bytes.length, item.bytes);
    assert.equal(sha(bytes), item.sha256);
    if (item.target.endsWith('.mjs')) assert.ok(item.target.includes('.' + item.sha256.slice(0, 10) + '.'));
  }
  const candidate = value.files.find(item => item.target.startsWith('transport-candidate.'));
  assert.deepEqual(await readFile(join(dist, 'ground', candidate.target)),
    await readFile(join(root, 'tools/candidates/deferred-global-normal.mjs')));
}

test('staging CLI contracts (sequential bounded children)', async t => {
  await t.test('default route preserves ordinary HTML, bundles and build-info without frozen overrides', () => temporary(async temp => {
    const dist = join(temp, 'dist'), original = await artifact(dist);
    const result = await run(dist);
    const value = await config(dist);
    assert.deepEqual(JSON.parse(result.stdout), value);
    assert.equal(value.baseRevision, revision);
    assert.equal(value.gameHTML, undefined);
    assert.equal(value.bundleFiles, undefined);
    assert.equal(value.sceneResourceScope, undefined);
    await assertPrepared(dist, value);
    assert.equal(await readFile(join(dist, 'ground/index.html'), 'utf8'), original.html);
    assert.equal(await readFile(join(dist, 'build-info.json'), 'utf8'), original.info);
    assert.equal((await readdir(join(dist, 'ground'))).includes('transport-comparison-base.html'), false);
    for (const file of original.bundles) assert.deepEqual(await readFile(join(dist, file.name)), file.bytes);
  }));

  await t.test('explicit frozen base copies and hashes JS/MJS/CSS and retains destination ordinary route', () => temporary(async temp => {
    const base = join(temp, 'base'), dist = join(temp, 'dist');
    const original = await artifact(base);
    const destination = await artifact(dist, { revision: 'a'.repeat(40), dirty: false });
    await writeFile(join(dist, 'ground/index.html'), 'ordinary destination route');
    await run(dist, base);
    const value = await config(dist);
    await assertPrepared(dist, value);
    assert.equal(value.baseRevision, revision);
    assert.deepEqual(value.gameHTML, { path: './transport-comparison-base.html', sha256: sha(original.html) });
    assert.equal(await readFile(join(dist, 'ground/transport-comparison-base.html'), 'utf8'), original.html);
    assert.equal(value.bundleFiles.length, 3);
    for (const file of original.bundles) {
      assert.deepEqual(value.bundleFiles.find(item => item.path === '/' + file.name),
        { path: '/' + file.name, sha256: file.hash, bytes: file.bytes.length });
      assert.deepEqual(await readFile(join(dist, file.name)), file.bytes);
      assert.deepEqual(await readFile(join(base, file.name)), file.bytes);
    }
    assert.match(value.sceneResourceScope, /Not a frozen asset cohort/);
    assert.equal(await readFile(join(dist, 'ground/index.html'), 'utf8'), 'ordinary destination route');
    assert.equal(await readFile(join(dist, 'build-info.json'), 'utf8'), destination.info);
  }));

  await t.test('rejects bundle content/name mismatch without publishing config', () => temporary(async temp => {
    const base = join(temp, 'base'), dist = join(temp, 'dist');
    const original = await artifact(base);
    await mkdir(dist);
    await writeFile(join(base, original.bundles[0].name), 'tampered bundle');
    await assert.rejects(run(dist, base), /Bundle content\/name mismatch/);
    assert.equal((await readdir(join(dist, 'ground'))).includes('transport-comparison-config.json'), false);
  }));

  for (const [tag, missing] of [
    ['script', '<script src="/missing.0123456789.js"></script>'],
    ['stylesheet', '<link rel="stylesheet" href="/missing.0123456789.css">'],
  ]) {
    await t.test(`rejects missing HTML ${tag} dependency`, () => temporary(async temp => {
      const base = join(temp, 'base'), dist = join(temp, 'dist');
      const original = await artifact(base);
      await mkdir(dist);
      await writeFile(join(base, 'ground/index.html'), original.html.replace('</head>', missing + '</head>'));
      await assert.rejects(run(dist, base), /HTML dependency outside verified bundle cohort/);
      assert.equal((await readdir(join(dist, 'ground'))).includes('transport-comparison-config.json'), false);
    }));
  }

  for (const [name, info] of [
    ['dirty', { revision, dirty: true }],
    ['missing dirty certificate', { revision }],
    ['short revision', { revision: 'c2ce0f55', dirty: false }],
    ['nonhex revision', { revision: 'z'.repeat(40), dirty: false }],
  ]) {
    await t.test(`rejects ${name} base metadata`, () => temporary(async temp => {
      const base = join(temp, 'base'), dist = join(temp, 'dist');
      await artifact(base, info);
      await mkdir(dist);
      await assert.rejects(run(dist, base), /Clean local base artifact required/);
      assert.deepEqual(await readdir(dist), []);
    }));
  }
});
