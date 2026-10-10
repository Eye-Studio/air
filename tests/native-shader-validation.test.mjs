import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));

test('native validation list covers actual shared manifest and complete post modules', () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(join(root, 'shaders/webgpu/ray-pass-manifest.js'), 'utf8'), context);
  const output = mkdtempSync(join(tmpdir(), 'air-shader-validation-'));
  try {
    const run = spawnSync(process.execPath, [join(root, 'native/tools/assemble-shaders.mjs'), output],
      { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const names = readFileSync(join(output, 'validation-modules.txt'), 'utf8').trim().split('\n');
    assert.deepEqual(names, [
      'ray.wgsl', 'post.wgsl', 'blit.wgsl',
      ...Array.from(context.window.EngineRayPassManifest.PRO_RENDER_PASS_ORDER, id => `ray-${id}.wgsl`),
    ]);
    assert.equal(new Set(names).size, names.length);
    assert.ok(!names.includes('liquid-interface.wgsl'), 'incomplete helper is not a pipeline module');
    for (const name of names) {
      assert.match(readFileSync(join(output, name), 'utf8'), /@(vertex|fragment|compute)/);
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test('native build validates generated list before monolithic SPIR-V compilation', () => {
  const build = readFileSync(join(root, 'native/build.rs'), 'utf8');
  assert.match(build, /validate_generated_modules\(manifest\);\s*compile_ray_wgsl_to_spirv\(manifest\);/);
  assert.match(build, /for name in list\.lines\(\)/);
  assert.match(build, /naga::front::wgsl::parse_str\(&source\)/);
  assert.match(build, /ValidationFlags::all\(\)/);
  assert.match(build, /validate\(&module\)/);
});

if (process.env.AIR_NAGA_MODULE_VALIDATOR) {
  test('actual native validator accepts production and rejects a malformed Pro module', () => {
    const validator = process.env.AIR_NAGA_MODULE_VALIDATOR;
    const positive = spawnSync(validator, [join(root, 'native')], { encoding: 'utf8' });
    assert.equal(positive.status, 0, positive.stderr);
    const output = mkdtempSync(join(tmpdir(), 'air-shader-negative-'));
    try {
      const generated = join(output, 'shaders/generated');
      mkdirSync(generated, { recursive: true });
      writeFileSync(join(generated, 'validation-modules.txt'), 'ray-direct.wgsl\n');
      writeFileSync(join(generated, 'ray-direct.wgsl'),
        readFileSync(join(root, 'tests/fixtures/native-shader-invalid.wgsl')));
      const negative = spawnSync(validator, [output], { encoding: 'utf8' });
      assert.equal(negative.status, 101, negative.stderr);
      assert.match(negative.stderr, /parse ray-direct\.wgsl/);
      assert.match(negative.stderr, /expected to be `f32`/);
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });
}
