import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { AERIAL_LOOKUP_REASONS } from '../../shaders/webgpu/aerial-volume-diagnostic.mjs';

/** Integer branch receipts from an instrumented real resolve, not CPU emulation. */
export async function analyzeAerialVolumeSnapshot(metadata, load) {
  const resources = metadata.resources, data = {};
  for (const name of ['hit0', 'hit2', 'field', 'bounds', 'uniform', 'water', 'reasons']) {
    const row = resources?.[name]; assert.ok(row, `Missing ${name}`);
    const bytes = await load(name);
    assert.equal(bytes.byteLength, row.byteLength, name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), metadata.sha256[name], name);
    data[name] = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  assert.equal(resources.uniform.byteLength, 496); assert.equal(resources.water.byteLength, 16);
  const width = data.uniform.getFloat32(0, true), height = data.uniform.getFloat32(4, true), offset = data.uniform.getFloat32(8, true);
  for (const n of [width, height]) assert.ok(Number.isSafeInteger(n) && n > 0 && n <= 8192);
  assert.ok(Number.isSafeInteger(offset) && offset >= 0 && offset + width <= resources.hit0.width);
  assert.ok(height <= resources.hit0.height);
  const formats = { hit0: 'rgba32float', hit2: 'rgba16float', field: 'rgba32float', bounds: 'r32uint', reasons: 'rgba16float' };
  for (const [name, format] of Object.entries(formats)) {
    const r = resources[name], stride = format === 'rgba32float' ? 16 : format === 'rgba16float' ? 8 : 4;
    assert.equal(r.format, format);
    for (const n of [r.width, r.height, r.depth]) assert.ok(Number.isSafeInteger(n) && n > 0 && n <= 8192);
    assert.ok(Number.isSafeInteger(r.bytesPerRow) && r.bytesPerRow % 256 === 0 && r.bytesPerRow >= r.width * stride);
    assert.equal(r.rowsPerImage, r.height); assert.equal(r.byteLength, r.bytesPerRow * r.rowsPerImage * r.depth);
  }
  for (const name of ['hit0', 'hit2', 'reasons']) {
    assert.equal(resources[name].width, resources.hit0.width);
    assert.equal(resources[name].height, resources.hit0.height); assert.equal(resources[name].depth, 1);
  }
  const field = resources.field, bounds = resources.bounds;
  assert.equal(bounds.depth, 1); assert.equal(field.width, bounds.width * 2); assert.equal(field.height, bounds.height);
  const water = [data.water.getFloat32(0, true), data.water.getFloat32(4, true)];
  assert.ok(water.every(Number.isFinite));
  assert.equal(water[0] === 1 && water[1] > .5, false, 'This evidence protocol is the dry Rocket fixture');
  const reasons = Object.fromEntries(AERIAL_LOOKUP_REASONS.map(name => [name, 0]));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * resources.reasons.bytesPerRow + (x + offset) * 8;
    const bits = data.reasons.getUint16(at, true);
    let reason;
    // Integer values0..8 have exact binary16 representations.
    for (let n = 0; n <= 8; n++) {
      const encoded = n === 0 ? 0 : (15 + Math.floor(Math.log2(n))) * 1024 + (n / 2 ** Math.floor(Math.log2(n)) - 1) * 1024;
      if (bits === encoded) reason = n;
    }
    assert.ok(reason !== undefined, `Invalid/unwritten reason at ${x},${y}`);
    assert.equal(data.reasons.getUint16(at + 2, true), 0); assert.equal(data.reasons.getUint16(at + 4, true), 0);
    assert.equal(data.reasons.getUint16(at + 6, true), 0x3c00, 'Unwritten reason pixel');
    reasons[AERIAL_LOOKUP_REASONS[reason]]++;
  }
  let demanded = 0, valid = 0, invalidDemanded = 0, skipped = 0;
  for (let y = 0; y < bounds.height; y++) for (let x = 0; x < bounds.width; x++) {
    const required = data.bounds.getUint32(y * bounds.bytesPerRow + x * 4, true);
    assert.ok(required <= field.depth); demanded += required;
    for (let z = 0; z < field.depth; z++) {
      const at = (z * field.rowsPerImage + y) * field.bytesPerRow + x * 32;
      const marker = data.field.getFloat32(at + 12, true);
      assert.ok(marker === 0 || Number.isInteger(marker) && marker >= 1 && marker <= 4097, 'Invalid node marker');
      if (z >= required) { assert.equal(marker, 0, 'Skipped node retained stale validity'); skipped++; }
      else if (marker === 0) invalidDemanded++;
      else {
        if (marker === 4097) assert.equal(z, 0);
        for (let c = 0; c < 3; c++) {
          const s = data.field.getFloat32(at + c * 4, true), t = data.field.getFloat32(at + 16 + c * 4, true);
          assert.ok(Number.isFinite(s) && s >= 0); assert.ok(Number.isFinite(t) && t >= 0 && t <= 1);
        }
        valid++;
      }
    }
  }
  const pixels = width * height, eligible = pixels - reasons.outsidePrimaryScope;
  assert.equal(Object.values(reasons).reduce((a, b) => a + b, 0), pixels);
  assert.equal(valid + invalidDemanded, demanded);
  return { name: metadata.name, width, height, offset, pixels, eligible, reasons,
    reusedFractionOfEligible: eligible ? reasons.reused / eligible : null,
    nodes: { total: bounds.width * bounds.height * field.depth, demanded, valid, invalidDemanded, skipped },
    scope: 'Instrumented actual-frame branch/node counts only; not cost or uninstrumented floating-point identity' };
}
