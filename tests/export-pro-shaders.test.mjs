import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { collectProShaders, writeProShaders } from '../tools/export-pro-shaders.mjs';

const root = process.env.AIR_SHADER_SOURCE_ROOT
  ? resolve(process.env.AIR_SHADER_SOURCE_ROOT) : fileURLToPath(new URL('../', import.meta.url));
const hash = value => createHash('sha256').update(value).digest('hex');

test('captures actual Pro factory modules and explicit entry points, not monolithic family aliases', async () => {
  const capture = await collectProShaders(root);
  const byLabel = new Map(capture.shaders.map(shader => [shader.label, shader]));
  assert.equal(byLabel.size, capture.shaders.length);
  for (const family of ['direct', 'glass', 'specular', 'glossy']) {
    assert.equal(byLabel.has(`pro-${family}`), false);
    for (const suffix of ['Prepare', 'Lighting', 'Compose']) {
      const shader = byLabel.get(`pro-${family}${suffix}`);
      assert.ok(shader, `${family}${suffix}`);
      assert.equal(shader.entryPoint, `${family}Main`);
      assert.ok(shader.code.includes(`fn ${shader.entryPoint}(`));
      assert.equal(shader.sha256, hash(shader.code));
    }
  }
  assert.ok(byLabel.has('pro-outputDof'));
  const compose = byLabel.get('pro-directCompose');
  assert.equal(compose.bindGroupLayouts.length, 3);
  const transport = compose.bindGroupLayouts[2].entries;
  assert.equal(transport[0].buffer.type, 'read-only-storage');
  assert.equal(transport[1].buffer.hasDynamicOffset, true);
  assert.equal(transport[1].buffer.minBindingSize, 16);
  assert.equal(capture.sources['rhi/webgpu-pro-pipelines.js'],
    hash(readFileSync(join(root, 'rhi/webgpu-pro-pipelines.js'))));
  assert.match(capture.scope, /no GPU/);
});

test('scene capability rejects glass rather than exporting a misleading inactive module', async () => {
  const capture = await collectProShaders(root, { primaryTransmission: false, worldGeometry: false });
  assert.ok(!capture.shaders.some(shader => shader.label.startsWith('pro-glass')));
  assert.ok(capture.shaders.some(shader => shader.label === 'pro-specularCompose'));
  assert.deepEqual(capture.capabilities, { primaryTransmission: false, worldGeometry: false, maxSpheres: 32 });
});

test('fresh output directory contains only hashed capture and refuses stale reuse', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'air-pro-export-'));
  const output = join(parent, 'modules');
  const capture = await collectProShaders(root, { primaryTransmission: false });
  assert.equal(writeProShaders(capture, output), capture.shaders.length);
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json')));
  for (const shader of manifest.shaders) {
    const code = readFileSync(join(output, shader.file));
    assert.equal(shader.sha256, hash(code));
    assert.equal(shader.bytes, code.length);
    assert.equal(shader.code, undefined);
  }
  assert.throws(() => writeProShaders(capture, output), /EEXIST/);
});

test('invalid roots and capabilities fail instead of falling back to coordinator sources', async () => {
  await assert.rejects(collectProShaders(resolve(root, 'missing-export-source')), /ENOENT/);
  await assert.rejects(collectProShaders(root, { worldGeometry: 'false' }), /boolean/);
  await assert.rejects(collectProShaders(root, { maxSpheres: 0 }), /maxSpheres/);
});
