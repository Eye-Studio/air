import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { exportSurfaceContract } from '../native/tools/export-surface-contract.mjs';

const root = new URL('../', import.meta.url);
const exporter = fileURLToPath(new URL('native/tools/export-surface-contract.mjs', root));
const scalarNames = new Set([
  'VERSION', 'VERSION_2', 'HEADER_FLOATS', 'MAX_CELLS', 'MAX_PATCHES',
  'CAPACITY_BYTES', 'CAPACITY_FLOATS', 'MAX_BODIES',
  'DEFAULT_SURFACE_ITERATIONS', 'MAX_SURFACE_ITERATIONS', 'FLOATS',
]);

function actualApi(name) {
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(readFileSync(new URL(`engine/${name}/gpu-packet.js`, root), 'utf8'), sandbox);
  assert.equal('window' in sandbox, false);
  assert.equal('document' in sandbox, false);
  return sandbox.module.exports;
}

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'air-surface-contract-'));
  t.after(() => {
    assert.match(relative(tmpdir(),directory),/^air-surface-contract-[^/\\]+$/);
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function run(args, cwd) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 10000, windowsHide:true });
  assert.ifError(result.error);
  return result;
}

test('Rust modules match every selected actual public ABI constant and usize type', () => {
  const output = exportSurfaceContract();
  const modules = [...output.matchAll(/^pub mod (\w+) \{\n([\s\S]*?)^\}/gm)];
  assert.deepEqual(modules.map(match => match[1]), ['terrain', 'water']);
  for (const [, name, body] of modules) {
    const api = actualApi(name);
    const expected = Object.keys(api).filter(key =>
      key.startsWith('HDR_') || key.startsWith('DIR_') || scalarNames.has(key)).sort();
    const declarations = body.trim().split('\n').map(line => {
      const match = line.trim().match(/^pub const ([A-Z][A-Z0-9_]*): (usize) = (\d+);$/);
      assert.ok(match, `invalid Rust declaration: ${line}`);
      return match;
    });
    assert.deepEqual(declarations.map(match => match[1]), expected);
    for (const [, key, type, value] of declarations) {
      assert.equal(type, 'usize');
      assert.equal(typeof api[key], 'number');
      assert.ok(Number.isSafeInteger(api[key]) && api[key] >= 0);
      assert.equal(Number(value), api[key], `${name}.${key}`);
    }
    for (const key of Object.keys(api).filter(key => !expected.includes(key))) {
      assert.ok(!body.includes(`pub const ${key}:`), `${name}.${key} must not leak`);
    }
  }
  assert.equal(output, exportSurfaceContract());
  assert.ok(output.endsWith('\n'));
});

test('CLI requires exactly one output path and emits deterministic bytes from any cwd', t => {
  const directory = temporary(t);
  for (const args of [[], ['', 'extra'], [''], ['one', 'two']]) {
    const result = run([exporter, ...args], directory);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage:.*<output-path>/);
    assert.equal(result.stdout, '');
  }
  assert.deepEqual(readdirSync(directory), []);
  const output = join(directory, 'surface contract.rs');
  for (let i = 0; i < 2; i++) {
    const result = run([exporter, output], directory);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    assert.equal(readFileSync(output, 'utf8'), exportSurfaceContract());
  }
});

test('import neither executes CLI nor writes to argv output', t => {
  const directory = temporary(t);
  const output = join(directory, 'must-not-exist.rs');
  const isolatedExporter = join(directory, 'export-surface-contract.mjs');
  copyFileSync(exporter, isolatedExporter);
  // No packet sources exist here: import must not even evaluate the APIs.
  const code = `process.argv = [process.execPath, 'importer.mjs', ${JSON.stringify(output)}]; await import(${JSON.stringify(pathToFileURL(isolatedExporter).href)});`;
  const result = run(['--input-type=module', '-e', code], directory);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  assert.equal(existsSync(output), false);
  assert.deepEqual(readdirSync(directory), ['export-surface-contract.mjs']);
});

test('missing or malformed required constants fail before overwriting output', t => {
  const directory = temporary(t);
  const fixtureExporter = join(directory, 'native', 'tools', 'export-surface-contract.mjs');
  mkdirSync(dirname(fixtureExporter), { recursive: true });
  copyFileSync(exporter, fixtureExporter);
  const sources = {};
  for (const name of ['terrain', 'water']) {
    const path = join(directory, 'engine', name, 'gpu-packet.js');
    mkdirSync(dirname(path), { recursive: true });
    sources[name] = readFileSync(new URL(`engine/${name}/gpu-packet.js`, root), 'utf8');
    writeFileSync(path, sources[name]);
  }
  const output = join(directory, 'contract.rs');
  for (const [name, key] of [['terrain', 'DIR_OFFSET_BASE'], ['water', 'HDR_SURFACE_ITERATIONS']]) {
    const path = join(directory, 'engine', name, 'gpu-packet.js');
    for (const value of [null, '-1', '0.5', 'NaN', 'Infinity', '9007199254740992', '"1"', 'undefined']) {
      const mutation = value === null ? `delete module.exports.${key};` : `module.exports.${key} = ${value};`;
      writeFileSync(path, `${sources[name]}\n${mutation}\n`);
      writeFileSync(output, 'untouched');
      const result = run([fixtureExporter, output], directory);
      assert.equal(result.status, 1, `${name}.${key} = ${value}`);
      assert.ok(result.stderr.includes(`${name}.${key}:`), result.stderr);
      assert.equal(result.stdout, '');
      assert.equal(readFileSync(output, 'utf8'), 'untouched');
    }
    writeFileSync(path, sources[name]);
  }
});
