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
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const realGenerated = join(root, 'native/shaders/generated');
const characterJs = join(root, 'shaders/webgpu/character.js');
const rayHeaderJs = join(root, 'shaders/webgpu/ray-header.js');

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

function sharedCharacterSurface() {
  const ctx = { window: { EngineShaderChunks: {} } };
  vm.createContext(ctx);
  for (const rel of ['shaders/webgpu/ray-header.js', 'shaders/webgpu/character.js']) {
    vm.runInContext(readFileSync(join(root, rel), 'utf8'), ctx, { filename: rel });
  }
  const surface = ctx.window.EngineCharacterShaders?.surface;
  assert.equal(typeof surface, 'string');
  assert.ok(surface.includes('fn vsMain'));
  assert.ok(surface.includes('fn fsMain'));
  assert.ok(surface.includes('fn fsPro'));
  return surface;
}

function assembleToTemp() {
  const outDir = mkdtempSync(join(tmpdir(), 'air-native-character-'));
  const before = snapshotGenerated();
  const characterBefore = createHash('sha256').update(readFileSync(characterJs)).digest('hex');
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
  });
  const after = snapshotGenerated();
  const characterAfter = createHash('sha256').update(readFileSync(characterJs)).digest('hex');
  return { outDir, before, after, result, characterBefore, characterAfter };
}

test('assembler source loads character.js after ray-header for coverage', () => {
  const source = readFileSync(assembleScript, 'utf8');
  const headerIdx = source.indexOf("'shaders/webgpu/ray-header.js'");
  const characterIdx = source.indexOf("load('shaders/webgpu/character.js')");
  assert.ok(headerIdx >= 0, 'ray-header load path');
  assert.ok(characterIdx >= 0, 'character.js load call');
  assert.ok(characterIdx > headerIdx, 'character.js must load after ray-header');
  assert.ok(existsSync(rayHeaderJs));
  assert.ok(existsSync(characterJs));
});

test('assemble --out-dir exports exact shared character surface without mutating generated/ or web shader', () => {
  const { outDir, before, after, result, characterBefore, characterAfter } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    assert.deepEqual(after, before, 'real native/shaders/generated must stay untouched');
    assert.equal(characterAfter, characterBefore, 'shaders/webgpu/character.js must not be rewritten');

    const exported = readFileSync(join(outDir, 'character.wgsl'), 'utf8');
    const expected = sharedCharacterSurface();
    assert.equal(exported, expected, 'character.wgsl must match EngineCharacterShaders.surface exactly');
    assert.match(exported, /@vertex\s+fn vsMain/);
    assert.match(exported, /@fragment\s+fn fsMain/);
    assert.match(exported, /@fragment\s+fn fsPro/);
    assert.match(exported, /struct Uniforms/);
    assert.match(exported, /@location\(3\) prevPosition/);
    assert.match(exported, /struct FragmentOutput/);
    assert.match(exported, /struct ProCharacterOut/);
    assert.match(exported, /coverageSampleFramebufferOffset/);
    assert.doesNotMatch(exported, /native: skip browser canvas Y flip/);

    // Existing generated contracts remain present under the explicit out dir.
    for (const name of ['ray.wgsl', 'post.wgsl', 'blit.wgsl', 'mipmap.wgsl', 'ray-staged-manifest.json']) {
      assert.ok(existsSync(join(outDir, name)), name);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('character-only vm load order without ray-header fails coverage dependency', () => {
  const ctx = { window: { EngineShaderChunks: {} } };
  vm.createContext(ctx);
  assert.throws(
    () => vm.runInContext(readFileSync(characterJs, 'utf8'), ctx, { filename: 'character.js' }),
    /ray-header\.js must load before character\.js/,
  );
});
