import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

export const REGIONAL_REFERENCE_SHA = '3546ffdb4d0e6be137be24fcaa651de920e47a7456b70ead4bda58e44e22446f';
export async function loadRegionalReferenceCapture(path) {
  const bytes = await readFile(path);
  const sha = b => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(bytes), REGIONAL_REFERENCE_SHA, 'Immutable full GPU reference');
  const zip = unzipSync(bytes), index = JSON.parse(Buffer.from(zip['index.json']));
  const get = name => {
    const pin = index.entries[name]; assert.ok(pin, name);
    const b = Buffer.from(zip['blobs/' + pin.sha256]);
    assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); return b;
  };
  assert.equal(JSON.parse(get('owner.json')).passed, true);
  assert.equal(JSON.parse(get('probe/report.json')).passed, true);
  return { get: name => get('probe/' + name), receipt: { sha256: REGIONAL_REFERENCE_SHA,
    mode: 'frozen-full-reference', scope: 'Earlier root full GPU output; not current selected full execution or timing' } };
}
