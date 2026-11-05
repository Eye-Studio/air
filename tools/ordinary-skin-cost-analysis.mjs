const quantile = (values, fraction) => {
  const v = [...values].sort((a, b) => a - b), index = (v.length - 1) * fraction;
  const at = Math.floor(index); return v[at] + (v[Math.min(at + 1, v.length - 1)] - v[at]) * (index - at);
};
function metric(snapshot, path, count = 120) {
  const get = object => path.reduce((value, key) => value?.[key], object);
  const raw = get(snapshot.samples), summary = get(snapshot);
  if (!Array.isArray(raw) || raw.length !== count || summary?.count !== count
      || raw.some(v => !Number.isFinite(v) || v < 0)) throw Error('Complete finite raw metric required: ' + path.join('.'));
  const median = count ? quantile(raw, .5) : null, p95 = count ? quantile(raw, .95) : null;
  if (count && (!Number.isFinite(summary.median) || !Number.isFinite(summary.p95)
      || Math.abs(median - summary.median) > 1e-8 || Math.abs(p95 - summary.p95) > 1e-8)) throw Error('Raw summary mismatch: ' + path.join('.'));
  return { median, p95, count };
}

/** Scoped same-owner CPU/GPU cost gate. Never image/default/FPS acceptance. */
export function analyzeOrdinarySkinCost(reports) {
  if (!Array.isArray(reports) || reports.length !== 3) throw Error('CPU1/GPU/CPU2 reports required');
  const common = ['pro-trace', 'direct-tiled-light-transport', 'specular-tiled-light-transport',
    'aerial-field-produce', 'aerial-field-resolve', 'pro-output', 'post-pass-0'];
  const arms = reports.map((report, index) => {
    const s = report?.snapshot, gpu = index === 1;
    if (report?.frames !== 240 || s?.visibilityState !== 'visible' || s.documentFocused !== true
        || s.gpuCapability?.available !== true || s.gpuPassTruncated !== false
        || ['fgSkipCount', 'throttledCount', 'backgroundSkipCount', 'uploadBusyCount'].some(key => s[key] !== 0)
        || !Number.isSafeInteger(s.sceneFrameCount) || s.sceneFrameCount < 240
        || !Number.isSafeInteger(s.characterRasterViews) || s.characterRasterViews < 120) throw Error('Incomplete ordinary actor run');
    for (const name of common) metric(s, ['gpuPasses', name]);
    // Presenter raw export retains core CPU/GPU/interval/BVH arrays, not every
    // nested upload phase. Upload is an execution witness from its summary.
    const upload = s.cpuCharacterPresent?.upload;
    if (upload?.count !== 120 || !Number.isFinite(upload.median) || !Number.isFinite(upload.p95)
        || upload.median < 0 || upload.p95 < upload.median) throw Error('Complete raster upload witness required');
    metric(s, ['cpuShadowBvh'], gpu ? 0 : 120);
    if (gpu) {
      metric(s, ['gpuPasses', 'character skin']); metric(s, ['gpuPasses', 'character-shadow-refit']);
      if (upload.median !== 0 || upload.p95 !== 0) throw Error('GPU pose still uploading raster pose');
    } else if (!(upload.median > 0)) throw Error('CPU raster control is vacuous');
    return { arm: ['cpu1', 'gpu', 'cpu2'][index], cpu: metric(s, ['cpuTotal']), gpu: metric(s, ['gpuFrame']),
      interval: metric(s, ['sceneInterval']), upload, shadow: metric(s, ['cpuShadowBvh'], gpu ? 0 : 120) };
  });
  const candidate = arms[1], controls = [arms[0], arms[2]];
  const gates = {
    cpuMedian: controls.every(c => candidate.cpu.median <= c.cpu.median * .90),
    gpuMedian: controls.every(c => candidate.gpu.median <= c.gpu.median * 1.02),
    gpuP95: controls.every(c => candidate.gpu.p95 <= c.gpu.p95 * 1.05),
    intervalMedian: controls.every(c => candidate.interval.median <= c.interval.median * 1.05),
    intervalP95: controls.every(c => candidate.interval.p95 <= c.interval.p95 * 1.05),
  };
  return { costGatePassed: Object.values(gates).every(Boolean), gates, arms,
    movingImageAccepted: false, stereoAccepted: false, fallbackImageAccepted: false,
    defaultAccepted: false, foregroundFpsAccepted: false };
}
