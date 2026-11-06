// Shared immutable framing for dry five-stage QA source experiments.
export function transformDryStageCapture(bytes, transform) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.subarray(0, 8).toString() !== 'AIRSPC01') throw Error('Capture framing');
  const size = bytes.readUInt32LE(8), payload = bytes.readUInt32LE(12);
  if (size > 16 * 1024 * 1024 || bytes.length !== 16 + size + payload) throw Error('Capture extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + size));
  const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
  if (!meta || meta.qaDiagnostic || meta.schemaVersion !== 1 || meta.kind !== 'single-frame-specular-capture'
      || meta.transport?.plan?.recordStride !== 384 || meta.transport.passGrouping !== 'grouped'
      || !Array.isArray(meta.manifest?.stages) || meta.manifest.stages.length !== 5
      || !meta.manifest.stages.every((s, i) => s?.id === ids[i] && s.entryPoint === 'specularMain')
      || !Array.isArray(meta.validationErrors) || meta.validationErrors.length) throw Error('Canonical dry capture required');
  if (typeof transform !== 'function') throw Error('Stage transform required');
  for (const stage of meta.manifest.stages) {
    const code = transform(stage.code, stage.id);
    if (typeof code !== 'string' || !code) throw Error('Transformed stage source required');
    stage.code = code;
  }
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, bytes.subarray(16 + size)]);
}

export function transformDryExpandCapture(bytes, transform) {
  if (typeof transform !== 'function') throw Error('Expand transform required');
  return transformDryStageCapture(bytes, (code, id) => {
    if (id !== 'specularExpand') return code;
    const transformed = transform(code);
    if (typeof transformed !== 'string' || !transformed) throw Error('Transformed Expand source required');
    return transformed;
  });
}
