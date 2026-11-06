const uniformName = 'qaReliefFrame';
const uniformType = 'QaReliefFrameUniform';
const frameFunction = 'globalReliefPointFrameAt';
const canonical = `fn globalReliefPointFrameAt(descriptor: u32) -> PointHeightFrame {
  let f = descriptor + 4u;
  return PointHeightFrame(globalReliefPointVector(f), globalReliefPointVector(f + 4u),
    globalReliefPointVector(f + 8u), globalReliefPointVector(f + 12u), globalReliefPointVector(f + 16u),
    globalReliefPointVector(f + 20u), globalReliefPointVector(f + 24u), globalReliefPointVector(f + 28u));
}`;
const fail = message => { throw Error(`Relief frame uniform candidate: ${message}`); };

/** QA-only immutable actor-frame transport; does not replace header validation. */
export function buildReliefFrameUniformCandidate(stage, selector) {
  if (!stage || typeof stage.code !== 'string' || stage.code.length > 16 * 1024 * 1024
    || typeof stage.entryPoint !== 'string' || !Array.isArray(stage.bindGroups) || !Array.isArray(stage.bindGroups[0]?.entries)
    || typeof selector?.maskStageComments !== 'function' || typeof selector?.functionRange !== 'function') {
    fail('complete generated stage and selector required');
  }
  selector.functionRange(stage.code, stage.entryPoint);
  const masked = selector.maskStageComments(stage.code);
  if (masked.length !== stage.code.length) fail('comment mask must preserve offsets');
  if (/\b(?:qaReliefFrame|QaReliefFrameUniform)\b/.test(masked)) fail('uniform namespace collision');
  for (const [attributes] of masked.matchAll(/(?:@\w+\s*\([^)]*\)\s*)+var\b/g)) {
    if (/@group\s*\(\s*0\s*\)/.test(attributes) && /@binding\s*\(\s*19\s*\)/.test(attributes)) {
      fail('group0 binding19 source collision');
    }
  }
  const entries = stage.bindGroups[0].entries;
  if (entries.some(e => e?.binding === 19)) fail('group0 binding19 layout collision');
  const field = entries.filter(e => e?.binding === 18);
  if (field.length !== 1 || field[0].buffer?.type !== 'read-only-storage'
    || (field[0].buffer.hasDynamicOffset !== undefined && field[0].buffer.hasDynamicOffset !== false)
    || field[0].texture || field[0].storageTexture
    || !Number.isInteger(field[0].visibility) || field[0].visibility <= 0 || !(field[0].visibility & 4) || field[0].visibility > 7) {
    fail('readonly binding18 compute layout required');
  }
  if (!/@group\(0\) @binding\(18\) var<storage, read> globalRelief: array<f32>;/.test(masked)) {
    fail('canonical readonly globalRelief declaration required');
  }
  const frame = masked.match(/\bstruct\s+PointHeightFrame\s*\{([^{}]*)\}/g);
  const expected = 'struct PointHeightFrame { anchor: vec4f, east: vec4f, north: vec4f, up: vec4f, grid: vec4f, projection: vec4f, gradient: vec4f, contract: vec4f, }';
  if (frame?.length !== 1 || frame[0].replace(/\s/g, '') !== expected.replace(/\s/g, '')) {
    fail('canonical 128-byte PointHeightFrame required');
  }
  const range = selector.functionRange(stage.code, frameFunction);
  if (range.text !== canonical || stage.code.slice(range.start, range.end) !== canonical) fail('canonical frame function changed');
  const open = canonical.indexOf('{') + 1;
  const prefix = `\n  if (descriptor == ${uniformName}.descriptor) { return ${uniformName}.frame; }`;
  const replacement = canonical.slice(0, open) + prefix + canonical.slice(open);
  const candidate = structuredClone(stage);
  candidate.code = stage.code.slice(0, range.start) + replacement + stage.code.slice(range.end) + `
struct ${uniformType} { descriptor: u32, pad0: u32, pad1: u32, pad2: u32, frame: PointHeightFrame, }
@group(0) @binding(19) var<uniform> ${uniformName}: ${uniformType};
`;
  candidate.bindGroups[0].entries.push({ binding: 19, visibility: field[0].visibility,
    buffer: { type: 'uniform', minBindingSize: 144 } });
  candidate.bindGroups[0].entries.sort((a, b) => a.binding - b.binding);
  candidate.manifest = { ...candidate.manifest, activation: 'QA candidate only; no ordinary factory or activation',
    uniformName, uniformType, frameFunction, uniformGroup: 0, uniformBinding: 19, uniformBytes: 144,
    descriptorWord: 15, frameWordOffset: 4, frameWords: 32, actorFrameOnly: true,
    retainsOriginalFallback: true, preservesHeaderValidation: true,
    requiresImmutableSnapshot: true, requiresMatchingFieldSnapshot: true,
    performanceAccepted: false, fullSceneAccepted: false };
  return candidate;
}

/** Copy exact little-endian actor frame words, including signed zeros/NaN bits. */
export function packReliefFrameUniform(fieldBytes) {
  if (!(fieldBytes instanceof Uint8Array) || fieldBytes.byteLength < 64
    || fieldBytes.byteLength > 32 * 1024 * 1024 || fieldBytes.byteLength % 4 !== 0
    || fieldBytes.buffer instanceof SharedArrayBuffer) fail('bounded nonshared f32 field bytes required');
  const bytes = Buffer.from(fieldBytes.buffer, fieldBytes.byteOffset, fieldBytes.byteLength);
  const version = bytes.readFloatLE(0), descriptor = bytes.readFloatLE(15 * 4);
  if (version !== 3 && version !== 4) fail('v3/v4 actor field required');
  if (!Number.isFinite(descriptor) || !Number.isInteger(descriptor) || descriptor < 16
    || descriptor + 40 > bytes.length / 4) fail('bounded complete actor descriptor required');
  const uniform = Buffer.alloc(144);
  uniform.writeUInt32LE(descriptor, 0);
  bytes.copy(uniform, 16, (descriptor + 4) * 4, (descriptor + 36) * 4);
  return uniform;
}
