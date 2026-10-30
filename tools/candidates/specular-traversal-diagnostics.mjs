// Diagnostic RGB replaces radiance. Instrumented timings are NOT baseline timings.
const EXPAND = 'specular-expand.wgsl';
const COMPOSE = 'specular-compose.wgsl';
const MARKER = 'specularTraversalSteps';

function localRange(source, name) {
  const token = `fn ${name}(`, start = source.indexOf(token);
  if (start < 0 || source.indexOf(token, start + 1) >= 0) throw Error(`Traversal function: ${name}`);
  const open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth || open < 0) throw Error(`Traversal range: ${name}`);
  return { start, end, text: source.slice(start, end) };
}

function once(source, before, after) {
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + before.length) >= 0) throw Error(`Traversal anchor: ${before}`);
  return source.slice(0, at) + after + source.slice(at + before.length);
}

function pinned(source, name, pin, functionRange) {
  const found = functionRange(source, name);
  if (!found || source.slice(found.start, found.end) !== found.text) throw Error(`Traversal invalid range: ${name}`);
  let hash = 2166136261;
  for (const c of found.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== pin) throw Error(`Traversal canonical drift: ${name}`);
  return found.text;
}

/** Dry global Specular only. No mutation, IO, new resources, or default installation. */
export function instrumentSpecularTraversalGraph(graph, functionRange = localRange) {
  const files = graph?.files, layout = graph?.manifest;
  if (layout?.primaryWater !== false || layout.recordType !== 'SpecularCompactPixel'
    || layout.bytesPerPixel !== 384 || typeof files?.[EXPAND] !== 'string'
    || typeof files?.[COMPOSE] !== 'string' || files[EXPAND].includes(MARKER)) {
    throw Error('Traversal requires an uninstrumented dry global Specular graph');
  }
  const pad = layout.layouts?.SpecularCompactPixel?.members?.find(member => member.name === 'pad');
  if (pad?.type !== 'f32' || pad.offset !== 12 || pad.size !== 4) throw Error('Traversal pad ABI drift');
  const expand = files[EXPAND], compose = files[COMPOSE];
  const solver = pinned(expand, 'intersectGlobalReliefDistance', 0xb3525c92, functionRange);
  // These pins also fence the single-query route (counter <=1024), independent
  // patch priority, and the implicit zero-initialized prepare.pad for inactive pixels.
  pinned(expand, 'traceOpaqueSceneResult', 0x0c32a4b6, functionRange);
  pinned(expand, 'traceSceneResult', 0x8a7c2a74, functionRange);
  pinned(expand, 'traceScene', 0xb9e62eb3, functionRange);
  pinned(expand, 'intersectGlobalRelief', 0x5d980a84, functionRange);
  pinned(expand, 'intersectGravityBodyHit', 0x9c8eb68b, functionRange);
  pinned(files['specular-prepare.wgsl'], 'specularMain', 0x0d4d4ab7, functionRange);
  const expandMain = pinned(expand, 'specularMain', 0x77ca400d, functionRange);
  const composeMain = pinned(compose, 'specularMain', 0x8c5b7826, functionRange);
  if (!expand.includes('const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;')) throw Error('Traversal budget drift');
  let counted = once(solver, '  for (var i = 0; i < stepLimit; i = i + 1) {',
    '  for (var i = 0; i < stepLimit; i = i + 1) {\n    specularTraversalSteps += 1u;');
  counted = once(counted, '    trace = nextTrace;\n  }\n  return miss;',
    '    trace = nextTrace;\n  }\n  specularTraversalExhausted = 1u;\n  return miss;');
  const stored = once(expandMain, '  specularStageRecords[recordIndex].leaf = leaf;',
    `  specularStageRecords[recordIndex].leaf = leaf;
  specularStageRecords[recordIndex].pad = f32(specularTraversalSteps + 2048u * specularTraversalExhausted);`);
  let display = once(composeMain, '  var color = lit;', '  var color = vec3f(0.0);');
  display = once(display, '    color = specularCompactMix(specularStageRecords[recordIndex]);',
    `    if (specularStageRecords[recordIndex].base.applyReflection > 0.5) {
      let packed = u32(specularStageRecords[recordIndex].pad);
      let exhausted = packed / 2048u;
      let steps = packed - 2048u * exhausted;
      let reflected = specularStageRecords[recordIndex].leaf.hit;
      let eligibilityCode = select(1.0, 3.0, reflected.t > 0.0 && reflected.isGravityBody > 0.5);
      color = vec3f(f32(steps) / 1024.0, f32(exhausted), eligibilityCode);
    }`);
  display = once(display, '    color = textureLoad(fxScratch, pixel).rgb;\n', '');
  const expanded = once(once(expand, solver, counted), expandMain, stored);
  return { ...graph, files: { ...files,
    [EXPAND]: `var<private> specularTraversalSteps: u32 = 0u;\nvar<private> specularTraversalExhausted: u32 = 0u;\n${expanded}`,
    [COMPOSE]: once(compose, composeMain, display),
  } };
}

function half(bits) {
  const sign = bits & 0x8000 ? -1 : 1, exponent = bits >>> 10 & 31, mantissa = bits & 1023;
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return sign * (exponent ? (1 + mantissa / 1024) * 2 ** (exponent - 15) : mantissa * 2 ** -24);
}

/** Raw rgba16float capture. Bins/mean cover eligible pixels; total includes inactive.
 * Row pitch must be WebGPU's 256-byte aligned pitch; padding/alpha are ignored.
 */
export function summarizeSpecularTraversal(dataUint16, width, height, bytesPerRow) {
  if (!(dataUint16 instanceof Uint16Array) || ![width, height, bytesPerRow].every(Number.isSafeInteger)
    || width <= 0 || height <= 0 || bytesPerRow < width * 8 || bytesPerRow % 256 !== 0
    || bytesPerRow * height > 32 * 1024 * 1024 || dataUint16.byteLength !== bytesPerRow * height) {
    throw RangeError('Traversal rgba16float capture shape/pitch/32MiB limit');
  }
  const bins = { '0': 0, '1..7': 0, '8..31': 0, '32..127': 0, '128..511': 0, '512..1023': 0, '1024': 0 };
  const labels = ['0', '1..7', '8..31', '32..127', '128..511', '512..1023', '1024'];
  let eligible = 0, bodyHit = 0, exhausted = 0, steps = 0, max = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * (bytesPerRow / 2) + x * 4;
    const count = half(dataUint16[at]) * 1024;
    const ended = half(dataUint16[at + 1]), code = half(dataUint16[at + 2]);
    if (!Number.isInteger(count) || count < 0 || count > 1024 || ![0, 1].includes(ended)
      || ![0, 1, 3].includes(code) || code === 0 && (count !== 0 || ended !== 0)
      || ended === 1 && count !== 192 && count !== 1024) {
      throw RangeError(`Traversal invalid diagnostic pixel ${x},${y}`);
    }
    if (code === 0) continue;
    eligible++; bodyHit += Number(code === 3); exhausted += ended;
    steps += count; max = Math.max(max, count);
    const bin = count === 0 ? 0 : count <= 7 ? 1 : count <= 31 ? 2 : count <= 127 ? 3 : count <= 511 ? 4 : count <= 1023 ? 5 : 6;
    bins[labels[bin]]++;
  }
  return { total: width * height, eligible, bodyHit, exhausted, steps, max,
    mean: eligible ? steps / eligible : 0, bins };
}

/** Logical spatial lockstep models, NOT measured warp cycles or a portable
 * promise about subgroup lane order. Includes inactive and out-of-view lanes.
 */
export function summarizeSpecularSpatialTraversal(data, width, height, bytesPerRow) {
  const totals = summarizeSpecularTraversal(data, width, height, bytesPerRow);
  const models = {};
  for (const [name, blockWidth, blockHeight] of [['8x4', 8, 4], ['4x8', 4, 8], ['8x8', 8, 8]]) {
    let activeGroups = 0, maxStepSum = 0, exhaustedGroups = 0, tailLaneSteps = 0;
    for (let by = 0; by < height; by += blockHeight) for (let bx = 0; bx < width; bx += blockWidth) {
      let max = 0, active = false, ended = false;
      for (let y = by; y < Math.min(by + blockHeight, height); y++)
        for (let x = bx; x < Math.min(bx + blockWidth, width); x++) {
          const at = y * bytesPerRow / 2 + x * 4;
          if (half(data[at + 2]) === 0) continue;
          active = true;
          max = Math.max(max, half(data[at]) * 1024);
          ended ||= half(data[at + 1]) === 1;
        }
      if (!active) continue;
      activeGroups++;
      maxStepSum += max;
      exhaustedGroups += Number(ended);
      if (max >= 512) tailLaneSteps += max * blockWidth * blockHeight;
    }
    const laneSteps = maxStepSum * blockWidth * blockHeight;
    models[name] = { activeGroups, maxStepSum, laneSteps, exhaustedGroups, tailLaneSteps,
      usefulFraction: laneSteps ? totals.steps / laneSteps : 0 };
  }
  return { scope: 'Logical rectangular lockstep model; not GPU cycles/subgroup mapping', models };
}
