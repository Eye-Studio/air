(function () {
  const REDUCTION = `  let data = u32(globalRelief[d + 2u]);
  var dx = vec2f(1e30, -1e30); var dy = vec2f(1e30, -1e30); var previous = vec4f(0.0);
  var heights = vec2f(1e30, -1e30);
  for (var y = 0u; y < 4u; y++) {
    let row = globalReliefPointVector(data + (first.y + y) * size.x + first.x);
    heights = vec2f(min(heights.x, min(min(row.x, row.y), min(row.z, row.w))), max(heights.y, max(max(row.x, row.y), max(row.z, row.w))));
    let deltaX = row.yzw - row.xyz;
    dx = vec2f(min(dx.x, min(min(deltaX.x, deltaX.y), deltaX.z)), max(dx.y, max(max(deltaX.x, deltaX.y), deltaX.z)));
    if (y > 0u) { let delta = row - previous; dy = vec2f(min(dy.x, min(min(delta.x, delta.y), min(delta.z, delta.w))), max(dy.y, max(max(delta.x, delta.y), max(delta.z, delta.w)))); }
    previous = row;
  }
`;
  function installPointTraceSummary(source) {
    const start = source.indexOf('  let data = u32(globalRelief[d + 2u]);\n  var dx =');
    const end = source.indexOf('  // Bilinear derivatives', start);
    if (start < 0 || end < 0 || source.indexOf('  let data = u32(globalRelief[d + 2u]);\n  var dx =', start + 1) >= 0
      || source.includes('point-trace-summary')) throw Error('Point trace summary canonical anchor');
    if (source.slice(start, end) !== REDUCTION) throw Error('Point trace summary reduction policy');
    return source.slice(0, start) + `  // point-trace-summary: exact generation-owned f32 reductions, no new ray bound.
  let raw = globalRelief[d + 34u];
  let tableCount = (size.x - 3u) * (size.y - 3u) * 6u;
  let available = arrayLength(&globalRelief);
  if (!(raw > 0.0 && raw == floor(raw) && raw <= f32(available))
      || globalRelief[d + 35u] != 6.0) { return vec3f(-1.0, 0.0, 0.0); }
  let offset = u32(raw);
  if (tableCount > available - offset) { return vec3f(-1.0, 0.0, 0.0); }
  let summary = offset + (first.y * (size.x - 3u) + first.x) * 6u;
  let heights = vec2f(globalRelief[summary], globalRelief[summary + 1u]);
  let dx = vec2f(globalRelief[summary + 2u], globalRelief[summary + 3u]);
  let dy = vec2f(globalRelief[summary + 4u], globalRelief[summary + 5u]);
` + source.slice(end);
  }
  const root = typeof window === 'undefined' ? globalThis : window;
  root.EnginePointTraceSummarySource = Object.freeze({ installPointTraceSummary });
})();
