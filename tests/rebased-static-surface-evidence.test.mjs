import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

test('actual paired owner preserves split raster and BVH payloads exactly', () => {
  const zip = readFileSync(new URL('../docs/evidence/rebased-static-surface-20261113/final.zip', import.meta.url));
  const sha = b => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zip), '0205c4113f1b0c01b4a96cda5c46386998b842255503cde5a25e3f26257fb26e');
  const files = unzipSync(zip);
  for (const [file, pin] of Object.entries({
    'gpu-query.bin': 'e85966559a7573ee7bdf7f7d0f29639fb4bb24842601bf9e3706e10b5d1fa6c0',
    'shift-0-hit.bin': 'ed85deb4ccd9a2ed83656b03e1f79e21471cda049584145bfac7235a97319c69',
    'shift-1-hit.bin': '06bd430a1a012e613b073a2222ada000b23957e9727092c5f2ddc79ebf08c7a0'
  })) assert.equal(sha(files[file]), pin);
  const normalize = x => x.toString().replaceAll('\r\n', '\n');
  assert.equal(normalize(Buffer.from(files['source-owner.mjs'])), normalize(readFileSync(new URL('../rhi/rebased-static-surface.mjs', import.meta.url))));
  const report = JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.ownerMode, 'paired'); assert.equal(report.accepted, false);
  assert.equal(report.gpuQuery.hits, 4225);
});
