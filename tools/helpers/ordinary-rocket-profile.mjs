function requireValue(ok, message) {
  if (!ok) throw new TypeError(`Ordinary Rocket profile: ${message}`);
}

function summary(value, name, expectedCount) {
  requireValue(value && Number.isInteger(value.count) && value.count >= 0
    && value.count <= 120, `${name} count`);
  if (expectedCount !== undefined) requireValue(value.count === expectedCount, `${name} needs 120 samples`);
  if (value.count === 0) {
    requireValue(value.median === null && value.p95 === null, `${name} empty summary`);
  } else {
    requireValue(Number.isFinite(value.median) && value.median >= 0
      && Number.isFinite(value.p95) && value.p95 >= value.median, `${name} finite summary`);
  }
}

export function summarizeOrdinaryRocketProfile(report) {
  requireValue(report?.format === 'air-scene-diagnostics' && report.version === 1, 'format/version');
  requireValue(report.scene === 'rocket' && report.rendererPending === false, 'actual Rocket renderer required');
  const f = report.framePerformance;
  const r = report.renderer;
  requireValue(report.visibility === 'visible' && report.focused === true
    && f?.visibilityState === 'visible' && f.documentFocused === true, 'visible focused window required');
  requireValue(f.gpuPassTruncated === false, 'truncated pass timings');
  summary(f.cpuTotal, 'CPU', 120);
  summary(f.gpuFrame, 'GPU', 120);
  summary(f.rafInterval, 'RAF', 120);
  // Validate optional CPU phase rings too, including intentionally empty rings.
  for (const [key, value] of Object.entries(f)) {
    if (value && typeof value === 'object' && Object.hasOwn(value, 'count')) summary(value, key);
    if (['cpuPresentPhases', 'cpuCharacterPresent', 'cpuWorldPhases', 'gpuPasses'].includes(key)) {
      requireValue(value && typeof value === 'object' && !Array.isArray(value), `${key} map`);
      for (const [label, ring] of Object.entries(value)) summary(ring, `${key}.${label}`);
    }
  }
  requireValue(f.gpuPasses && Object.keys(f.gpuPasses).length > 0, 'missing pass summaries');
  const c = f.context;
  requireValue(c?.scene === 'rocket', 'context scene');
  for (const key of ['reliefCurrent', 'reliefRequested', 'reliefState']) {
    requireValue(typeof c[key] === 'string' && c[key].length > 0, `context ${key}`);
  }
  requireValue(r?.core && r.reflections && r.reliefSource && r.gpuTiming
    && f.gpuCapability && typeof r.gpuTiming.requested === 'boolean'
    && typeof r.gpuTiming.available === 'boolean' && typeof f.gpuCapability.available === 'boolean', 'missing capability/readiness');
  requireValue(c.reliefCurrent === r.reliefSource.current
    && c.reliefRequested === r.reliefSource.requested && c.reliefState === r.reliefSource.state, 'source context mismatch');
  requireValue(Number.isInteger(c.renderWidth) && c.renderWidth > 0
    && Number.isInteger(c.renderHeight) && c.renderHeight > 0, 'render dimensions');
  const e = report.encodedView;
  requireValue(e?.format === 'cpu-f32-u32/v1' && e.wordCount === 124
    && (Array.isArray(e.words) || e.words instanceof Uint32Array) && e.words.length === 124
    && Array.from(e.words).every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff), '124 encoded u32 words required');
  const bytes = new ArrayBuffer(496);
  const view = new DataView(bytes);
  e.words.forEach((word, index) => view.setUint32(index * 4, word, true));
  requireValue(view.getFloat32(0, true) === c.renderWidth
    && view.getFloat32(4, true) === c.renderHeight && view.getFloat32(8, true) === 0, 'encoded dimensions/offset mismatch');
  const word=i=>view.getFloat32(i*4,true);
  const sun=[40,41,42].map(word),radial=[0,1,2].map(i=>word(4+i)-word(56+i));
  const norm=Math.hypot(...sun)*Math.hypot(...radial);
  const cosine=norm>0&&Number.isFinite(norm)&&[...sun,...radial].every(Number.isFinite)
    ?sun.reduce((sum,v,i)=>sum+v*radial[i],0)/norm:null;
  const reasons = [];
  if (c.backend !== 'webgpu' || c.solver !== 'ray') reasons.push('preview or nonordinary backend');
  if (!r.gpuTiming.requested || !r.gpuTiming.available || !f.gpuCapability.available) reasons.push('GPU timing unavailable');
  if (r.core.state !== 'ready' || r.core.error != null) reasons.push('core not ready');
  if (r.reflections.base !== 'ready' || r.reflections.baseError != null) reasons.push('base reflections not ready');
  if (r.reflections.atmosphereReady !== true) reasons.push('atmosphere not ready');
  if (r.reflections.clouds?.requested && r.reflections.clouds.state !== 'ready') reasons.push('requested clouds not ready');
  if (c.reliefCurrent !== c.reliefRequested || c.reliefState !== 'ready' || r.reliefSource.error != null) reasons.push('relief not ready');
  if (c.reliefCurrent === 'point-pair-v3-v4' && c.viewReliefSchema !== 4) reasons.push('point-pair packet schema not committed');
  return structuredClone({
    observationOnly: true, performanceAccepted: false,
    classification: reasons.length ? 'pending' : 'final-cohort',
    wholeGPU: f.gpuFrame, CPU: f.cpuTotal, RAF: f.rafInterval,
    passes: f.gpuPasses, context: c,
    solarGeometry:{cpuStaging:true,zenithCosine:cosine,
      horizonBudgetCondition:cosine===null?null:Math.abs(cosine)<.1,
      scope:'Condition from selected query-budget policy only; not proof policy is applied or GPU visibility'},
    readiness: { finalCohort: reasons.length === 0, reasons, core: r.core,
      reflections: r.reflections, reliefSource: r.reliefSource, gpuTiming: r.gpuTiming },
    scope: 'Ordinary Rocket observation only; no FPS acceptance or causal comparison. Current context and CPU staging do not prove cohort phase homogeneity or GPU completion.',
  });
}
