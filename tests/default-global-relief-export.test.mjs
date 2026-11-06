import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportDefaultRelief } from '../native/tools/export-default-relief.mjs';
import { createEngineVmHost, loadEngineScripts } from '../native/tools/earth-terrain-assets.mjs';

test('native default relief cook uses the permanent source and shared authored radius', () => {
  const output = mkdtempSync(join(tmpdir(), 'air-default-relief-'));
  try {
    const manifest = exportDefaultRelief(output);
    const metadata = JSON.parse(readFileSync(new URL('../assets/world/terrain/global/relief-10min.json', import.meta.url)));
    const { context, window } = createEngineVmHost();
    loadEngineScripts(context, ['world.js', 'bodies.js']);
    assert.equal(manifest.bodyRadius, window.EngineBodies.createDefaultWorld().primaryContext.radius);
    assert.equal(manifest.sourceSha256, metadata.sha256);
    assert.equal(manifest.sourceBytes, metadata.bytes);
    assert.equal(manifest.width, metadata.width);
    assert.equal(manifest.height, metadata.height);
    assert.deepEqual(JSON.parse(readFileSync(join(output, 'global-relief-default.json'))), manifest);
    const payload = readFileSync(join(output, 'global-relief-default.bin'));
    assert.equal(payload.length, manifest.payloadBytes);
    assert.equal(createHash('sha256').update(payload).digest('hex'), manifest.payloadSha256);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test('native default relief cook requires an output directory', () => {
  for (const invalid of [undefined, null, '', ' ']) {
    assert.throws(() => exportDefaultRelief(invalid), /Usage/);
  }
});
