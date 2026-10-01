import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const cwd of [root, path.join(root, 'native')]) {
  test(`Cargo target directory is portable from ${path.basename(cwd)}`, () => {
    // Explicit caller overrides remain supported; verify the repository default.
    const env = { ...process.env };
    delete env.CARGO_TARGET_DIR;
    const metadata = JSON.parse(execFileSync('cargo', [
      'metadata', '--offline', '--no-deps', '--format-version', '1',
      '--manifest-path', path.join(root, 'native', 'Cargo.toml'),
    ], { cwd, env, encoding: 'utf8' }));
    assert.equal(path.resolve(metadata.target_directory).toLowerCase(),
      path.join(root, 'native', 'target').toLowerCase());
  });
}
