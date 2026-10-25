import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Exact prior inline MIPMAP_WGSL bytes (leading newline preserved). */
const EXPECTED_MIPMAP_WGSL = `
struct VSOut {
  @builtin(position) position : vec4f,
  @location(0) uv : vec2f,
}

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex : u32) -> VSOut {
  var positions = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(-1.0, 3.0),
    vec2f(3.0, -1.0)
  );
  let pos = positions[vertexIndex];
  var out : VSOut;
  out.position = vec4f(pos, 0.0, 1.0);
  out.uv = vec2f(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
  return out;
}

@group(0) @binding(0) var srcTexture : texture_2d<f32>;
@group(0) @binding(1) var srcSampler : sampler;

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4f {
  return textureSample(srcTexture, srcSampler, input.uv);
}
`;

function loadCreateMipmapWGSL() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.runInNewContext(readFileSync(join(root, 'shaders/webgpu/mipmap.js'), 'utf8'), context);
  return context.window.EngineShaderChunks.webgpuMipmap.createMipmapWGSL;
}

test('factory export matches exact prior MIPMAP_WGSL bytes including leading newline', () => {
  const create = loadCreateMipmapWGSL();
  const wgsl = create();
  assert.equal(wgsl[0], '\n');
  assert.equal(wgsl, EXPECTED_MIPMAP_WGSL);
  assert.equal(create(), create());
});

test('browser texture consumer uses factory with no inline duplicate or fallback', () => {
  const source = readFileSync(join(root, 'rhi/webgpu-textures.js'), 'utf8');
  assert.equal(source.includes('MIPMAP_WGSL'), false);
  assert.equal(source.includes('struct VSOut'), false);
  assert.match(source, /window\.EngineShaderChunks\.webgpuMipmap\.createMipmapWGSL\(\)/);
  assert.equal(/createMipmapWGSL\(\)\s*\|\|/.test(source), false);
  assert.equal(/createMipmapWGSL\(\)\s*\?/.test(source), false);
});

test('index.html defer-loads mipmap factory before webgpu-textures consumer', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const mipTag = '<script src="shaders/webgpu/mipmap.js" defer></script>';
  const texTag = '<script src="rhi/webgpu-textures.js" defer></script>';
  const mipAt = html.indexOf(mipTag);
  const texAt = html.indexOf(texTag);
  assert.ok(mipAt >= 0, 'mipmap factory script missing');
  assert.ok(texAt >= 0, 'webgpu-textures script missing');
  assert.ok(mipAt < texAt, 'mipmap factory must precede texture consumer');
});

test('native assembler emits mipmap.wgsl equal to factory export', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'air-mipmap-assemble-'));
  try {
    const result = spawnSync(
      process.execPath,
      [join(root, 'native/tools/assemble-shaders.mjs'), '--out-dir', outDir],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    const emitted = readFileSync(join(outDir, 'mipmap.wgsl'), 'utf8');
    assert.equal(emitted, loadCreateMipmapWGSL()());
    assert.equal(emitted, EXPECTED_MIPMAP_WGSL);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
