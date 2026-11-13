import assert from 'node:assert/strict';

function half(bits) {
  const sign = bits & 0x8000 ? -1 : 1, exponent = (bits >>> 10) & 31, fraction = bits & 1023;
  return exponent === 31 ? fraction ? NaN : sign * Infinity
    : exponent === 0 ? sign * fraction * 2 ** -24 : sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}
function view(bytes) { return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }

/** Offline classification of the ORIGINAL raw-depth 2x2 producer gate only.
 * CPU dot rounding is not assumed bit-identical to GPU dot; near-threshold
 * normals are explicitly ambiguous, never evidence of a changed shader rule.
 */
export function analyzeAerialEligibility({ metadata, hit0, hit2, field }) {
  const { width, height, fieldWidth, fieldHeight, bytesPerRow } = metadata;
  for (const n of [width, height, fieldWidth, fieldHeight]) assert.ok(Number.isSafeInteger(n) && n > 0);
  assert.equal(fieldWidth, 2 * Math.ceil(width / 2)); assert.equal(fieldHeight, Math.ceil(height / 2));
  for (const [name, bytes, w, h, stride] of [['hit0', hit0, width, height, 16],
    ['hit2', hit2, width, height, 8], ['field', field, fieldWidth, fieldHeight, 16]]) {
    assert.ok(ArrayBuffer.isView(bytes) && bytes.BYTES_PER_ELEMENT === 1);
    assert.ok(Number.isSafeInteger(bytesPerRow[name]) && bytesPerRow[name] % 256 === 0 && bytesPerRow[name] >= w * stride);
    assert.equal(bytes.byteLength, bytesPerRow[name] * h, name);
  }
  const g = view(hit0), flags = view(hit2), transfer = view(field);
  const counts = { total: 0, actualValid: 0, actualInvalid: 0, partial: 0,
    noSurface: 0, ring: 0, normal: 0, ambiguousNormal: 0, depth: 0, geometryAccepted: 0,
    geometryAcceptedButInvalid: 0, geometryRejectedButValid: 0, depthRelativeRejected: 0, depthCapOnly: 0 };
  const examples = {};
  for (let y = 0; y < fieldHeight; y++) for (let x = 0; x < Math.ceil(width / 2); x++) {
    counts.total++;
    const marker = transfer.getFloat32(y * bytesPerRow.field + x * 32 + 12, true);
    assert.ok(marker === -1 || marker === 1, `Unwritten/invalid RGB validity marker at ${x},${y}: ${marker}`);
    counts[marker === 1 ? 'actualValid' : 'actualInvalid']++;
    const baseX = x * 2, baseY = y * 2;
    let reason = null, witness = null;
    if (baseX + 1 >= width || baseY + 1 >= height) reason = 'partial';
    else {
      const offset = baseY * bytesPerRow.hit0 + baseX * 16;
      const leader = Array.from({ length: 4 }, (_, i) => g.getFloat32(offset + i * 4, true));
      const tolerance = Math.min(2, Math.fround(Math.max(leader[3], 1) * Math.fround(.01)));
      for (let dy = 0; dy < 2 && !reason; dy++) for (let dx = 0; dx < 2 && !reason; dx++) {
        const at = (baseY + dy) * bytesPerRow.hit0 + (baseX + dx) * 16;
        const hit = Array.from({ length: 4 }, (_, i) => g.getFloat32(at + i * 4, true));
        assert.ok(hit.every(Number.isFinite), 'Nonfinite G-buffer input');
        const packed = half(flags.getUint16((baseY + dy) * bytesPerRow.hit2 + (baseX + dx) * 8 + 4, true));
        assert.ok(Number.isFinite(packed));
        const ring = (Math.trunc(Math.fround(packed + Math.fround(.01))) & 4) !== 0;
        const dot = hit[0] * leader[0] + hit[1] * leader[1] + hit[2] * leader[2];
        const margin = 1e-6 * Math.max(1, Math.abs(hit[0] * leader[0]) + Math.abs(hit[1] * leader[1]) + Math.abs(hit[2] * leader[2]));
        const delta = Math.abs(Math.fround(hit[3] - leader[3]));
        if (!(hit[3] > 0)) reason = 'noSurface';
        else if (ring) reason = 'ring';
        else if (dot < Math.fround(.9999) - margin) reason = 'normal';
        else if (dot <= Math.fround(.9999) + margin) reason = 'ambiguousNormal';
        else if (!(delta <= tolerance)) reason = 'depth';
        if (reason) witness = { x: baseX + dx, y: baseY + dy, depth: hit[3], leaderDepth: leader[3], dot, delta, tolerance };
      }
    }
    counts[reason ?? 'geometryAccepted']++;
    if (reason === 'depth') {
      const leaderDepth = g.getFloat32(baseY * bytesPerRow.hit0 + baseX * 16 + 12, true);
      const limit = Math.fround(Math.max(leaderDepth, 1) * Math.fround(.01));
      let relativeRejected = false;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const depth = g.getFloat32((baseY + dy) * bytesPerRow.hit0 + (baseX + dx) * 16 + 12, true);
        if (!(Math.abs(Math.fround(depth - leaderDepth)) <= limit)) relativeRejected = true;
      }
      counts[relativeRejected ? 'depthRelativeRejected' : 'depthCapOnly']++;
    }
    if (reason && marker === 1 && reason !== 'ambiguousNormal') counts.geometryRejectedButValid++;
    if (!reason && marker === -1) counts.geometryAcceptedButInvalid++;
    if (reason && !examples[reason]) examples[reason] = witness ?? { x: baseX, y: baseY };
  }
  assert.equal(counts.geometryRejectedButValid, 0, 'Captured shader/geometry gate disagrees with the declared original policy');
  return { counts, examples, scope: 'One captured pre-resolve view, original raw-depth eligibility only; no per-class GPU cost attribution' };
}

/** Potential support only: these shapes have NOT been dispatched on the GPU. */
export function analyzeAerialPairSupport(input) {
  analyzeAerialEligibility(input);
  const { width, height, bytesPerRow } = input.metadata, g = view(input.hit0), flags = view(input.hit2);
  const results = [];
  for (const [shape, sx, sy] of [['quad', 2, 2], ['horizontal', 2, 1], ['vertical', 1, 2]]) {
    const counts = { total: 0, valid: 0, partial: 0, noSurface: 0, ring: 0, normal: 0, ambiguousNormal: 0, depth: 0 };
    for (let y = 0; y < height; y += sy) for (let x = 0; x < width; x += sx) {
      counts.total++; let reason = null;
      if (x + sx > width || y + sy > height) reason = 'partial';
      else {
        const read = (x, y) => Array.from({ length: 4 }, (_, i) => g.getFloat32(y * bytesPerRow.hit0 + x * 16 + i * 4, true));
        const leader = read(x, y), tolerance = Math.min(2, Math.fround(Math.max(leader[3], 1) * Math.fround(.01)));
        for (let dy = 0; dy < sy && !reason; dy++) for (let dx = 0; dx < sx && !reason; dx++) {
          const hit = read(x + dx, y + dy);
          const packed = half(flags.getUint16((y + dy) * bytesPerRow.hit2 + (x + dx) * 8 + 4, true));
          const terms = [0, 1, 2].map(i => hit[i] * leader[i]), dot = terms.reduce((a, b) => a + b, 0);
          const margin = 1e-6 * Math.max(1, terms.reduce((a, b) => a + Math.abs(b), 0));
          if (!(hit[3] > 0)) reason = 'noSurface';
          else if (Math.trunc(Math.fround(packed + Math.fround(.01))) & 4) reason = 'ring';
          else if (dot < Math.fround(.9999) - margin) reason = 'normal';
          else if (dot <= Math.fround(.9999) + margin) reason = 'ambiguousNormal';
          else if (!(Math.abs(Math.fround(hit[3] - leader[3])) <= tolerance)) reason = 'depth';
        }
      }
      counts[reason ?? 'valid']++;
    }
    results.push({ shape, ...counts, validPixels: counts.valid * sx * sy });
  }
  return { results, scope: 'Offline potential geometric support with original thresholds; not actual GPU admission, radiance quality or speed' };
}
