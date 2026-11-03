import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, lstat, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { stagePrimaryPointPort, parseArgs } from '../tools/stage-primary-point-port.mjs';

const names = ['app.0123456789.js', 'character.abcdef0123.js', 'styles.9876543210.css'];
const page = Buffer.from(`<head>\r\n<base href="/" /><link href="${names[2]}" rel="stylesheet"></head>\r\n<script src="${names[0]}"></script><script type="module" src="${names[1]}"></script>\r\n`);
async function fixture() {
  const temp = await mkdtemp(join(tmpdir(), 'point-port-'));
  const donor = join(temp, 'candidate', 'dist');
  const target = join(temp, 'served', 'dist');
  await mkdir(join(donor, 'ground'), { recursive: true });
  await mkdir(target, { recursive: true });
  await writeFile(join(donor, 'ground', 'index.html'), page);
  await writeFile(join(donor, 'build-info.json'), JSON.stringify({ revision: 'donor-revision', dirty: true }));
  for (const [i, name] of names.entries()) await writeFile(join(donor, name), Buffer.from([0, i, 255, 13, 10]));
  return { donor, target, options: { candidateDist: donor, targetRoot: target } };
}

test('stages exact bytes, hashes and dirty donor receipt; leaves shared and ordinary files untouched', async () => {
  const { donor, target, options } = await fixture();
  for (const path of ['index.html', 'ground/index.html', 'build-info.json', 'assets/example', 'geodata/example']) {
    await mkdir(join(target, path, '..'), { recursive: true });
    await writeFile(join(target, path), 'keep');
  }
  await mkdir(join(donor, 'assets'), { recursive: true });
  await writeFile(join(donor, 'assets', 'donor-only'), 'never copy');
  const receipt = await stagePrimaryPointPort(options);
  assert.equal(receipt.files.length, 4);
  for (const entry of receipt.files) {
    const bytes = await readFile(join(target, entry.path));
    const source = entry.path.endsWith('index.html') ? page : await readFile(join(donor, entry.path));
    assert.deepEqual(bytes, source);
    assert.equal(entry.sha256, createHash('sha256').update(source).digest('hex'));
  }
  assert.equal(receipt.donor.revision, 'donor-revision');
  assert.equal(receipt.donor.dirty, true);
  assert.equal(receipt.donor.buildInfoSha256, createHash('sha256').update(await readFile(join(donor, 'build-info.json'))).digest('hex'));
  assert.match(receipt.limitation, /assets\/geodata are NOT copied/);
  assert.deepEqual(await readdir(join(target, 'assets')), ['example']);
  for (const path of ['index.html', 'ground/index.html', 'build-info.json', 'assets/example', 'geodata/example']) assert.equal(await readFile(join(target, path), 'utf8'), 'keep');
});

test('equal destinations are preserved, including modification time', async () => {
  const { target, options } = await fixture();
  await stagePrimaryPointPort(options);
  await utimes(join(target, names[0]), new Date(100000), new Date(100000));
  const before = (await lstat(join(target, names[0]))).mtimeMs;
  const receipt = await stagePrimaryPointPort(options);
  assert.ok(receipt.files.every((entry) => entry.status === 'preserved'));
  assert.equal((await lstat(join(target, names[0]))).mtimeMs, before);
});

test('named immutable slots coexist and reject path escapes before writing', async () => {
  const { target, options } = await fixture();
  await stagePrimaryPointPort(options);
  const receipt = await stagePrimaryPointPort({ ...options, slot: 'primary-point-compare-20261103' });
  assert.equal(receipt.urlPath, '/tests/primary-point-compare-20261103/');
  assert.deepEqual(await readFile(join(target, 'tests/primary-point-port/index.html')), page);
  assert.deepEqual(await readFile(join(target, 'tests/primary-point-compare-20261103/index.html')), page);
  for (const slot of ['../escape', '/escape', 'has/slash', 'UPPER', '', 'a'.repeat(65)])
    await assert.rejects(stagePrimaryPointPort({ ...options, slot }), /immutable QA slot/);
});

for (const collision of [names[2], 'tests/primary-point-port/index.html']) {
  test(`collision preflight makes no other writes: ${collision}`, async () => {
    const { target, options } = await fixture();
    await mkdir(join(target, collision, '..'), { recursive: true });
    await writeFile(join(target, collision), 'foreign');
    await assert.rejects(stagePrimaryPointPort(options), /collision/);
    await assert.rejects(lstat(join(target, names[0])), { code: 'ENOENT' });
    assert.equal(await readFile(join(target, collision), 'utf8'), 'foreign');
  });
}

for (const bad of ['../app.0123456789.js', '/app.0123456789.js', 'assets/app.0123456789.js', 'https://host/app.0123456789.js', 'app.0123456789.js?x', 'app.nohash.js']) {
  test(`rejects non-flat bundle reference ${bad}`, async () => {
    const { donor, target, options } = await fixture();
    await writeFile(join(donor, 'ground/index.html'), page.toString().replace(names[0], bad));
    await assert.rejects(stagePrimaryPointPort(options), /flat hashed app/);
    assert.deepEqual(await readdir(target), []);
  });
}

test('missing bundle/build-info/HTML and invalid base fail before writes', async () => {
  for (const path of ['ground/index.html', 'build-info.json', names[1]]) {
    const { donor, target, options } = await fixture();
    const incomplete = join(donor, '..', `incomplete-${path.replaceAll('/', '-')}`);
    await mkdir(join(incomplete, 'ground'), { recursive: true });
    for (const input of ['ground/index.html', 'build-info.json', ...names].filter((input) => input !== path)) {
      await writeFile(join(incomplete, input), await readFile(join(donor, input)));
    }
    await assert.rejects(stagePrimaryPointPort({ ...options, candidateDist: incomplete }), { code: 'ENOENT' });
    assert.deepEqual(await readdir(target), []);
  }
  const { donor, target, options } = await fixture();
  await writeFile(join(donor, 'ground/index.html'), page.toString().replace('href="/"', 'href="/ground/"'));
  await assert.rejects(stagePrimaryPointPort(options), /base href/);
  assert.deepEqual(await readdir(target), []);
});

test('requires explicit absolute existing target, disjoint roots and strict CLI arguments', async () => {
  const { donor, target, options } = await fixture();
  for (const targetRoot of [undefined, 'dist', donor, join(donor, 'nested'), join(target, 'missing')]) {
    await assert.rejects(stagePrimaryPointPort({ ...options, targetRoot }));
  }
  for (const args of [['--target-root'], ['--unknown', target], ['constructor', target], ['--target-root', target, '--target-root', target]]) assert.throws(() => parseArgs(args), /Usage/);
  assert.deepEqual(parseArgs(['--target-root', target]), { targetRoot: target });
  assert.deepEqual(await readdir(target), []);
});

test('refuses junction/symlink output ancestors before writes', async () => {
  const { donor, target, options } = await fixture();
  await symlink(donor, join(target, 'tests'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(stagePrimaryPointPort(options), /Symlink path refused/);
  await assert.rejects(lstat(join(target, names[0])), { code: 'ENOENT' });
});

test('refuses linked donor directories', async () => {
  const { donor, target, options } = await fixture();
  const linked = join(donor, '..', 'linked-dist');
  await symlink(donor, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(stagePrimaryPointPort({ ...options, candidateDist: linked }), /Symlink path refused/);
  assert.deepEqual(await readdir(target), []);
});

test('invalid provenance and ambiguous bundle references fail closed', async () => {
  for (const info of [{ revision: 'abc' }, { revision: 'abc', dirty: 'true' }, { dirty: false }]) {
    const { donor, target, options } = await fixture();
    await writeFile(join(donor, 'build-info.json'), JSON.stringify(info));
    await assert.rejects(stagePrimaryPointPort(options), /revision and boolean dirty/);
    assert.deepEqual(await readdir(target), []);
  }
  for (const html of [page.toString() + `<script src="${names[0]}"></script>`, page.toString().replace('<base href="/" />', ''), page.toString() + '<base href="/" />']) {
    const { donor, target, options } = await fixture();
    await writeFile(join(donor, 'ground/index.html'), html);
    await assert.rejects(stagePrimaryPointPort(options), /flat hashed app|base href/);
    assert.deepEqual(await readdir(target), []);
  }
});
