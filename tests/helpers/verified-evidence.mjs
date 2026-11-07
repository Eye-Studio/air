import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

export function verifiedEvidence(root, maxOutputLength = 4 * 1024 * 1024) {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', root)));
  assert.equal(manifest.schemaVersion, 1);
  const get = name => {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);
    const entries = manifest.files.filter(x => x.file === name + '.gz'); assert.equal(entries.length, 1);
    const entry = entries[0]; assert.ok(entry.bytes >= 0 && entry.bytes <= maxOutputLength);
    const bytes = gunzipSync(readFileSync(new URL(entry.file, root)), { maxOutputLength });
    assert.equal(bytes.length, entry.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256); return bytes;
  };
  return { get, json: name => JSON.parse(get(name).toString().replace(/^\uFEFF/, '')) };
}
