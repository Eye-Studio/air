export function validateLodImage(values, count) {
  if (!(values instanceof Float32Array) || !Number.isSafeInteger(count) || count < 1 || values.length !== count * 12) throw TypeError('Exact image record count required');
  for (let i = 0; i < count; i++) {
    const at = i * 12, status = values[at + 9];
    if (values[at + 3] !== 1 || values[at + 11] !== 1) throw Error(`Incomplete image pixel ${i}`);
    for (let c = 0; c < 12; c++) if (!Number.isFinite(values[at + c])) throw Error(`Nonfinite image pixel ${i}:${c}`);
    if (![0, 1, 2, 3].includes(status) || ![0, 1].includes(values[at + 7]) || ![0, 1].includes(values[at + 10])) throw Error(`Invalid image flags ${i}`);
    if (status === 1) {
      const length = Math.hypot(values[at + 4], values[at + 5], values[at + 6]);
      if (!(values[at + 8] >= 0) || Math.abs(length - 1) > .001) throw Error(`Invalid image hit ${i}`);
    } else if (!(values[at + 8] < 0)) throw Error(`Invalid image miss ${i}`);
  }
}

export function composeLodFallback(base, selected, count) {
  validateLodImage(base, count); validateLodImage(selected, count);
  const composed = selected.slice();
  for (let i = 0; i < count; i++) {
    const at = i * 12, status = selected[at + 9];
    if (status === 0 || status === 3) { composed.set(base.subarray(at, at + 12), at); composed[at + 10] = 1; }
  }
  return composed;
}

export function validateLodReshadeGeometry(selected, preserved, count) {
  validateLodImage(selected, count); validateLodImage(preserved, count);
  for (let i = 0; i < count; i++) {
    for (const c of [7, 8, 9, 10]) {
      if (selected[i * 12 + c] !== preserved[i * 12 + c]) throw Error(`Reshade geometry mismatch ${i}:${c}`);
    }
  }
}

export function compareLodImages(a, b, count, gates, rawSelected = b) {
  validateLodImage(a, count); validateLodImage(b, count);
  if (b.some((value, index) => index % 12 === 10 && value === 1)
      && (arguments.length < 5 || arguments[4] === undefined)) throw TypeError('Explicit raw selected image required for fallback');
  validateLodImage(rawSelected, count);
  for (const name of ['roiLinearRgbRmse', 'roiP95NormalDegrees', 'roiMaximumRgbDifference', 'hitMaskDifferences', 'minimumRoiSelectedCoverage']) {
    if (typeof gates?.[name] !== 'number' || !Number.isFinite(gates[name]) || gates[name] < 0) throw TypeError('Explicit image gates required');
  }
  if (gates.minimumRoiSelectedCoverage > 1) throw RangeError('Image coverage gate');
  let mask = 0, squared = 0, maximum = 0, roi = 0, fallbacks = 0, roiFallbacks = 0;
  let rawHitMaskDifferences = 0, rawRoiHitMaskDifferences = 0, rawRoiUnsupportedPixels = 0, rawRoiExhaustionPixels = 0;
  let roiCanonicalHitPixels = 0, roiSelectedHitPixels = 0;
  const angles = [], residual = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const at = i * 12, hitA = a[at + 9] === 1, hitB = b[at + 9] === 1;
    if (hitA !== hitB) mask++;
    if (b[at + 10] === 1) fallbacks++;
    const region = a[at + 7] > 0 || b[at + 7] > 0;
    const rawStatus = rawSelected[at + 9], rawHit = rawStatus === 1;
    if (hitA !== rawHit) rawHitMaskDifferences++;
    if (region || rawSelected[at + 7] > 0) {
      if (hitA !== rawHit) rawRoiHitMaskDifferences++;
      if (rawStatus === 0) rawRoiUnsupportedPixels++;
      if (rawStatus === 3) rawRoiExhaustionPixels++;
      if (hitA) {
        roiCanonicalHitPixels++;
        if (rawHit && rawSelected[at + 10] === 0) roiSelectedHitPixels++;
      }
    }
    for (let c = 0; c < 3; c++) {
      const d = b[at + c] - a[at + c]; residual[i * 3 + c] = d;
      if (region) { squared += d * d; maximum = Math.max(maximum, Math.abs(d)); }
    }
    if (region) {
      roi++; if (b[at + 10] === 1) roiFallbacks++;
      if (hitA && hitB) {
        let dot = 0; for (let c = 0; c < 3; c++) dot += a[at + 4 + c] * b[at + 4 + c];
        angles.push(Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI);
      }
    }
  }
  angles.sort((a, b) => a - b);
  const rmse = Math.sqrt(squared / Math.max(1, roi * 3)), p95 = angles[Math.floor(angles.length * .95)] ?? 0;
  const coverage = 1 - roiFallbacks / Math.max(1, roi);
  const roiHitSelectedCoverage = roiCanonicalHitPixels ? roiSelectedHitPixels / roiCanonicalHitPixels : 1;
  return Object.freeze({ metrics: Object.freeze({ roiPixels: roi, roiLinearRgbRmse: rmse, roiP95NormalDegrees: p95,
    roiMaximumRgbDifference: maximum, hitMaskDifferences: mask, fallbacks, roiFallbacks, roiSelectedCoverage: coverage,
    rawHitMaskDifferences, rawRoiHitMaskDifferences, rawRoiUnsupportedPixels, rawRoiExhaustionPixels,
    roiCanonicalHitPixels, roiSelectedHitPixels, roiHitSelectedCoverage,
    accepted: roi > 0 && coverage >= gates.minimumRoiSelectedCoverage && mask <= gates.hitMaskDifferences
      && roiHitSelectedCoverage >= gates.minimumRoiSelectedCoverage && rawRoiExhaustionPixels === 0
      && rmse <= gates.roiLinearRgbRmse && p95 <= gates.roiP95NormalDegrees && maximum <= gates.roiMaximumRgbDifference }), residual });
}
