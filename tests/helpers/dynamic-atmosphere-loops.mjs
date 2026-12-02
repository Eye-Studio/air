/** Compiler-shape candidate: same quadrature, uniform bounded loop counts. */
export function dynamicAtmosphereLoops(source) {
  const replacements = [
    [
      '  let stepLen = rayLen / 4.0;',
      '  let solarSampleCount = atmosphereSolarSampleCount();\n  let stepLen = rayLen / f32(solarSampleCount);',
    ],
    [
      '  for (var i = 0; i < 4; i = i + 1) {',
      '  for (var i = 0; i < solarSampleCount; i = i + 1) {',
    ],
    ['    let fi = (f32(i) + 0.5) / 4.0;', '    let fi = (f32(i) + 0.5) / f32(solarSampleCount);'],
    [
      '  let stepLen = path / 12.0;',
      '  let viewSampleCount = atmosphereViewSampleCount();\n  let stepLen = path / f32(viewSampleCount);',
    ],
    [
      '  for (var i = 0; i < 12; i = i + 1) {',
      '  for (var i = 0; i < viewSampleCount; i = i + 1) {',
    ],
    ['    let fi = (f32(i) + 0.5) / 12.0;', '    let fi = (f32(i) + 0.5) / f32(viewSampleCount);'],
  ];
  if (typeof source !== 'string' || source.includes('fn atmosphereViewSampleCount'))
    throw Error('Atmosphere policy changed');
  // Limit replacement to the actual two quadrature functions, not unrelated loops.
  const start = source.indexOf('fn opticalDepthToSun(');
  // The wrapper may be pruned when sky reuses an already resolved body root.
  const segment = source.indexOf('fn integrateAtmosphereSegment(', start);
  const closing = source.indexOf('\n}', segment);
  const end = closing + 2;
  if (start < 0 || segment < start || closing < segment) throw Error('Atmosphere quadrature functions missing');
  let body = source.slice(start, end);
  for (const [before, after] of replacements) {
    if (body.split(before).length !== 2)
      throw Error(`Atmosphere quadrature policy changed: ${before}`);
    body = body.replace(before, after);
  }
  return (
    source.slice(0, start) +
    `
fn atmosphereViewSampleCount() -> i32 {
  let value = u.transportSamples.x;
  if (value >= 1.0 && value <= 12.0 && value == floor(value)) { return i32(value); }
  return 12;
}
fn atmosphereSolarSampleCount() -> i32 {
  let value = u.transportSamples.y;
  if (value >= 1.0 && value <= 4.0 && value == floor(value)) { return i32(value); }
  return 4;
}
` +
    body +
    source.slice(end)
  );
}

export function dynamicAtmosphereFrame(source) {
  if (typeof source !== 'string' || source.includes('transportSamples:'))
    throw Error('Atmosphere frame policy changed');
  const pattern = /struct FrameUniforms \{[^{}]+\}/g;
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1 || !matches[0][0].includes('prevCamUp: vec4f,'))
    throw Error('Actual frame ABI missing');
  if (!matches[0][0].includes('eyeProjectionTangents: vec4f,'))
    throw Error('Atmosphere frame policy changed');
  return source.replace(
    matches[0][0],
    matches[0][0].slice(0, -1) + '  transportSamples: vec4f,\n}',
  );
}