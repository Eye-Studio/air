// Retained-capture experiment. No ordinary renderer registration or world certificate.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { snapshotCapturedRelief } from './captured-height-hierarchies.mjs';
import { emptyDomainSource } from './relief-empty-domain.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const originalSha = '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596';
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Hierarchy source anchor drift');
  return source.replace(before, after);
}
function replaceFunction(source, range, name, body) {
  const fn = range(source, name);
  return source.slice(0, fn.start) + body + source.slice(fn.end);
}

export function hierarchyEmptyWGSL({ tableOffset, levelCount, descriptor, width, height }, { arithmeticMetadata = false } = {}) {
  if (![tableOffset, levelCount, descriptor, width, height].every(Number.isSafeInteger)
    || tableOffset < 16 || tableOffset > 16_000_000 || levelCount < 1 || levelCount > 16
    || descriptor < 16 || width < 3 || width > 1025 || height < 3 || height > 1025) throw Error('Hierarchy shader contract');
  if (typeof arithmeticMetadata !== 'boolean') throw Error('Boolean arithmetic metadata option required');
  let code = `
fn hierarchyEmptyTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32,
  frame: PointHeightFrame, coordinate: vec2f) -> vec3f {
  let invalid = vec3f(-1.0, 0.0, 0.0);
  let rdLen = length(rd);
  if (globalRelief[0] != 3.0 || d != ${descriptor}u || d != u32(globalRelief[15])
    || frame.east.w != ${width}.0 || frame.north.w != ${height}.0
    || !(uGravityBodyRadius() >= 1.0e6 && uGravityBodyRadius() <= 1.0e7)
    || !(abs(uCameraHeight()) <= 12000.0) || any(abs(pos - uCamPos()) >= vec3f(10000.0))
    || !(rdLen > 1.0e-12 && rdLen < 1.0e6)) { return invalid; }
  let altitude = globalReliefRadialAltitude(pos);
  let radialSpeed = dot(rd, globalReliefDirection(pos));
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
  let last = vec2f(frame.east.w, frame.north.w) - vec2f(1.0);
  let cosine = cos(abs(atan2(frame.projection.x, frame.projection.y)) + frame.grid.y / abs(frame.grid.w));
  for (var depth = ${levelCount - 1}; depth >= 0; depth--) {
    let info = ${tableOffset}u + u32(depth) * 4u;
    let grid = vec2u(u32(globalRelief[info]), u32(globalRelief[info + 1u]));
    let size = globalRelief[info + 2u];
    let node = floor(coordinate / size);
    if (any(node < vec2f(0.0)) || any(node >= vec2f(grid))) { continue; }
    let lower = node * size;
    let upper = min(lower + vec2f(size - 1.0), last);
    // Every interpolation corner must belong to this node and the pure actor core.
    if (any(lower < vec2f(frame.up.w)) || any(upper > last - vec2f(frame.up.w))) { continue; }
    let edge = min(coordinate - lower, upper - coordinate);
    if (any(edge <= vec2f(0.125))) { continue; }
    let span = (upper - lower) / abs(frame.grid.zw);
    if (!(radialSpeed - (span.x + span.y) * rdLen > 1.0e-4 * rdLen)) { continue; }
    let angularEdge = edge / abs(frame.grid.zw);
    let reach = radius * min(sin(angularEdge.y), cosine * sin(angularEdge.x)) - 2.0;
    if (!(reach > max(safeDistance, 1.0) && reach < 1.0e8)) { continue; }
    let at = u32(globalRelief[info + 3u]) + (u32(node.y) * grid.x + u32(node.x)) * 2u;
    let clearance = altitude - globalRelief[at + 1u] - 0.25;
    if (!(clearance > 0.0)) { continue; }
    // The global bound covers fallback over the LARGER domain; never reuse a local derivative there.
    return vec3f(globalRelief[6], reach, -clearance);
  }
  return invalid;
}
`;
  if (arithmeticMetadata) {
    code = once(code, '  let altitude = globalReliefRadialAltitude(pos);\n  let radialSpeed = dot(rd, globalReliefDirection(pos));',
      `  let radialSpeed = dot(rd, globalReliefDirection(pos));
  if (!(radialSpeed > 1.0e-4 * rdLen)) { return invalid; }
  let altitude = globalReliefRadialAltitude(pos);`);
    code = once(code,
      '    let grid = vec2u(u32(globalRelief[info]), u32(globalRelief[info + 1u]));\n    let size = globalRelief[info + 2u];',
      `    let sizeU = 8u << u32(depth);
    let grid = (vec2u(${width}u, ${height}u) + vec2u(sizeU - 1u)) / vec2u(sizeU);
    let size = f32(sizeU);`);
  }
  return code;
}

export function hierarchyReliefSource(source, range, contract, options) {
  // Reuse only the reviewed negative-tag root consumer, not the closed local skip.
  let out = emptyDomainSource(source, range);
  for (const name of ['globalReliefPointLocalTrace', 'pointFusionLocalTrace']) {
    let body = range(source, name).text;
    const anchor = name === 'pointFusionLocalTrace' ? '  let size = vec2u(u32(frame.east.w), u32(frame.north.w));'
      : '  let coordinate = pointHeightCoordinate(frame, pos);';
    body = once(body, anchor, anchor + `
  let hierarchical = hierarchyEmptyTrace(d, pos, rd, safeDistance, frame, coordinate);
  if (hierarchical.x > 0.0) { return hierarchical; }`);
    out = replaceFunction(out, range, name, body);
  }
  return out + hierarchyEmptyWGSL(contract, options);
}

export function hierarchyReliefCapture(bytes, range, options) {
  if (!Buffer.isBuffer(bytes) || createHash('sha256').update(bytes).digest('hex') !== originalSha) throw Error('Original217 hierarchy capture required');
  const { snapshot } = snapshotCapturedRelief(bytes);
  if (snapshot.version !== 3) throw Error('Single actor hierarchy source required');
  const actor = snapshot.sources.actor, packed = actor.hierarchy.exportPacked();
  if (packed.blockSize !== 8) throw Error('Dyadic eight-sample leaves required');
  const jsonSize = bytes.readUInt32LE(8), payload = bytes.subarray(16 + jsonSize);
  const meta = JSON.parse(bytes.subarray(16, 16 + jsonSize));
  const resource = meta.inputs.find(r => r.id === 'group0:18'), part = resource.parts[0];
  const tableOffset = resource.descriptor.size / 4, tableFloats = packed.levels.length * 4;
  const tail = Buffer.alloc((tableFloats + packed.nodes.length) * 4);
  for (const [i, level] of packed.levels.entries()) {
    [level.width, level.height, level.size, tableOffset + tableFloats + level.offset]
      .forEach((v, j) => tail.writeFloatLE(v, (i * 4 + j) * 4));
  }
  packed.nodes.forEach((v, i) => tail.writeFloatLE(v, (tableFloats + i) * 4));
  const insert = part.offset + part.byteLength;
  for (const r of [...meta.inputs, ...meta.output]) for (const p of r.parts) {
    if (p !== part && p.offset >= insert) p.offset += tail.length;
    else if (p !== part && p.offset + p.byteLength > insert) throw Error('Capture resource overlaps insertion');
  }
  resource.descriptor.size += tail.length;
  part.byteLength += tail.length;
  const contract = { tableOffset, levelCount: packed.levels.length, descriptor: actor.descriptorOffset,
    width: actor.width, height: actor.height };
  for (const stage of meta.manifest.stages) {
    if (['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(stage.id)) {
      stage.code = hierarchyReliefSource(stage.code, range, contract, options);
    }
  }
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  header.writeUInt32LE(payload.length + tail.length, 12);
  return { bytes: Buffer.concat([header, json, payload.subarray(0, insert), tail, payload.subarray(insert)]),
    contract: Object.freeze(contract), indexBytes: tail.length, sourceSha256: snapshot.logicalSha256 };
}

export function hierarchyReliefDiagnostic(bytes, range, options) {
  const candidate = hierarchyReliefCapture(bytes, range, options);
  const size = candidate.bytes.readUInt32LE(8), meta = JSON.parse(candidate.bytes.subarray(16, 16 + size));
  const expand = meta.manifest.stages[1], compose = meta.manifest.stages[4];
  let helper = range(expand.code, 'hierarchyEmptyTrace').text;
  helper = once(helper, '    return vec3f(globalRelief[6], reach, -clearance);',
    '    hierarchyCounts.y += 1u;\n    return vec3f(globalRelief[6], reach, -clearance);');
  expand.code = replaceFunction(expand.code, range, 'hierarchyEmptyTrace', helper);
  let root = range(expand.code, 'intersectGlobalReliefDistance').text;
  root = once(root, 'for (var i = 0; i < stepLimit; i = i + 1) {',
    'for (var i = 0; i < stepLimit; i = i + 1) {\n    hierarchyCounts.x += 1u;');
  root = once(root, '    let stepT = select(',
    '    if (emptyDomain) { hierarchyCounts.z += 1u; }\n    let stepT = select(');
  root = once(root, '    // Equal-sign endpoint exclusion balls',
    `    if (emptyDomain && trace.z / rdLen > min(abs(f) / rate * factor, trace.z / rdLen)) {
      hierarchyCounts.w += 1u;
    }
    // Equal-sign endpoint exclusion balls`);
  expand.code = replaceFunction(expand.code, range, 'intersectGlobalReliefDistance', root);
  let entry = range(expand.code, 'specularMain').text;
  entry = once(entry, '  let h2 = traceScene(base.reflOrigin, base.reflDir);',
    `  hierarchyCounts = vec4u(0u);
  let h2 = traceScene(base.reflOrigin, base.reflDir);
  specularStageRecords[recordIndex].pad = f32(hierarchyCounts.x | (hierarchyCounts.y << 11u));
  specularStageRecords[recordIndex].atmosphereDist = f32(hierarchyCounts.z | (hierarchyCounts.w << 11u));`);
  expand.code = replaceFunction(expand.code, range, 'specularMain', entry) + '\nvar<private> hierarchyCounts: vec4u;\n';
  compose.code = once(compose.code,
    '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
    `  let ab = u32(specularStageRecords[recordIndex].pad);
  let cd = select(0u, u32(specularStageRecords[recordIndex].atmosphereDist), ab != 0u);
  textureStore(fxTemp, pixel, vec4f(f32(ab & 2047u), f32(ab >> 11u), f32(cd & 2047u), f32(cd >> 11u)));`);
  meta.qaDiagnostic = { kind: 'dry-expand-hierarchy-counts-v1',
    channels: ['iterations', 'hierarchyAdmissions', 'skipAttempts', 'enlargedAcceptedSkips'],
    sourceSha256: originalSha, maxPerChannel: 1025 };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(candidate.bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return { ...candidate, bytes: Buffer.concat([header, json, candidate.bytes.subarray(16 + size)]) };
}

export function analyzeHierarchyCounts(bytes, width, height) {
  if (!Buffer.isBuffer(bytes) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || width * height > 16_777_216 || bytes.length !== width * height * 8) {
    throw Error('Bounded exact RGBA16F counter extent required');
  }
  const half = word => {
    const exponent = word >> 10 & 31, fraction = word & 1023;
    return (word & 32768 ? -1 : 1) * (exponent === 31 ? (fraction ? NaN : Infinity)
      : exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
  };
  const totals = [0, 0, 0, 0], maxima = [0, 0, 0, 0];
  let activePixels = 0;
  for (let offset = 0; offset < bytes.length; offset += 8) {
    const v = [0, 2, 4, 6].map(k => half(bytes.readUInt16LE(offset + k)));
    if (v.some(x => !Number.isInteger(x) || x < 0 || x > 1025) || v[0] > 1024
      || v[1] > v[0] + 1 || v[2] > v[1] || v[3] > v[2] || v[2] > v[0]) {
      throw Error(`Invalid hierarchy counter pixel ${offset / 8}`);
    }
    if (v.some(Boolean)) activePixels++;
    v.forEach((x, i) => { totals[i] += x; maxima[i] = Math.max(maxima[i], x); });
  }
  return { kind: 'dry-expand-hierarchy-counts-v1', width, height,
    channels: ['iterations', 'hierarchyAdmissions', 'skipAttempts', 'enlargedAcceptedSkips'],
    totals, maxima, activePixels, sha256: createHash('sha256').update(bytes).digest('hex'),
    limits: 'Instrumented dry Expand only; no timing, portable geometry or ordinary-image acceptance.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--analyze') {
    if (process.argv.length !== 6) throw Error('Usage: --analyze FILE.rgba16float WIDTH HEIGHT');
    console.log(JSON.stringify(analyzeHierarchyCounts(readFileSync(process.argv[3]), Number(process.argv[4]), Number(process.argv[5]))));
  } else {
    const flags = process.argv.slice(4);
    if (process.argv.length < 4 || flags.some(f => !['--counts', '--arithmetic'].includes(f)) || new Set(flags).size !== flags.length
      || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc [--counts] [--arithmetic]');
    const { builder } = await loadRayTransport('specular');
    const build = flags.includes('--counts') ? hierarchyReliefDiagnostic : hierarchyReliefCapture;
    const { bytes, ...info } = build(readFileSync(process.argv[2]), builder.functionRange,
      { arithmeticMetadata: flags.includes('--arithmetic') });
    writeFileSync(process.argv[3], bytes, { flag: 'wx' });
    console.log(JSON.stringify({ ...info, sha256: createHash('sha256').update(bytes).digest('hex') }));
  }
}
