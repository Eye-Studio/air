const stages = ['prepare', 'expand', 'lighting', 'solar-lighting', 'compose'];
const capacity = 'if (recordIndex >= arrayLength(&specularStageRecords)) { return; }';
const mix = 'color = specularCompactMix(specularStageRecords[recordIndex]);';
const reflection = `fn specularCompactReflectionColor(pixel: SpecularCompactPixel) -> vec3f {
  let base = pixel.base;
  var color = pixel.leaf.color;
  color = attenuatePrimaryWater(base.reflOrigin, pixel.leaf.hit, color);
  return attenuatePrimaryWater(base.camPos, base.primaryHit, color);
}`;

function once(code, needle, replacement) {
  if (code.split(needle).length !== 2) throw TypeError('Specular ray budget source policy changed');
  return code.replace(needle, replacement);
}

function functionText(code, name) {
  const pattern = new RegExp(`\\bfn ${name}\\s*\\(`, 'g');
  const matches = [...code.matchAll(pattern)];
  if (matches.length !== 1) throw TypeError(`Expected unique ${name}`);
  const start = matches[0].index;
  let end = code.indexOf('{', start), depth = 1;
  if (end < 0) throw TypeError('Malformed Specular function');
  while (++end < code.length && depth) {
    if (code[end] === '{') depth++;
    if (code[end] === '}') depth--;
  }
  if (depth) throw TypeError('Malformed Specular function');
  return code.slice(start, end);
}

function validateABI(code, stage) {
  const types = { f32: [4, 4], vec2f: [8, 8], vec3f: [12, 16], vec4f: [16, 16] };
  const align = (n, a) => Math.ceil(n / a) * a;
  for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']) {
    const declarations = [...code.matchAll(new RegExp(`\\bstruct ${name}\\s*\\{([^}]*)\\}`, 'g'))];
    const body = declarations[0]?.[1].replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
    const field = /(\w+)\s*:\s*(\w+)\s*,/g;
    if (declarations.length !== 1 || body.replace(field, '').trim()) throw TypeError('Dry compact Specular ABI required');
    let size = 0, alignment = 1;
    const members = [...body.matchAll(field)].map(([, key, type]) => {
      if (!types[type]) throw TypeError('Unsupported Specular ABI member');
      const [bytes, a] = types[type];
      size = align(size, a);
      const member = [key, type, size];
      size += bytes;
      alignment = Math.max(alignment, a);
      return member;
    });
    types[name] = [align(size, alignment), alignment, members];
  }
  const expected = [['isSpecular', 'f32', 0], ['usePassThrough', 'f32', 4],
    ['atmosphereDist', 'f32', 8], ['pad', 'f32', 12],
    ['base', 'SpecularStageBase', 16], ['leaf', 'SpecularContinuationLeaf', 208]];
  if (types.Hit[0] !== 96 || types.SpecularStageBase[0] !== 192
      || types.SpecularContinuationLeaf[0] !== 176 || types.SpecularCompactPixel[0] !== 384
      || JSON.stringify(types.SpecularCompactPixel[2]) !== JSON.stringify(expected))
    throw TypeError('Dry 384B SpecularCompactPixel ABI required');
  for (const [type, key, memberType, offset] of [
    ['Hit', 'color', 'vec3f', 32],
    ['SpecularStageBase', 'applyReflection', 'f32', 0],
    ['SpecularContinuationLeaf', 'hit', 'Hit', 32],
    ['SpecularContinuationLeaf', 'color', 'vec3f', 160],
  ]) {
    const member = types[type][2].find(([name]) => name === key);
    if (!member || member[1] !== memberType || member[2] !== offset)
      throw TypeError('Specular ray budget member ABI changed');
  }
  const access = stage === 'compose' ? 'read' : 'read_write';
  once(code, `@group(2) @binding(0) var<storage, ${access}> specularStageRecords: array<SpecularCompactPixel>;`, '');
  once(code, 'struct GlassTileParams { origin: vec2u, extent: vec2u, }', '');
  once(code, '@group(2) @binding(1) var<uniform> glassTile: GlassTileParams;', '');
  const tile = functionText(code, 'glassTilePixel');
  if (!tile.includes('gid.xy + glassTile.origin') || !tile.includes('glassTile.extent'))
    throw TypeError('View-local tiled Specular source required');
}

/** Opt-in source extension only. The caller must attest a genuinely water-free
 * view: reused leaf.hit is not refreshed, so primary-water attenuation is unsafe.
 * Phase 1 prepare/trace share the same even, eligibility-zero pixel set. Export
 * must clear anchor tags before rejecting eligibility, and reconstruction must
 * use the full canonical primary G-buffer, not skipped scratch records. Phase 2
 * prepare always refreshes ALL primary/base records before repair and compose.
 * Phase 0 and unknown phases retain full reference preparation and tracing. */
export function createSpecularRayBudget({ code, stage, primaryWater } = {}) {
  if (primaryWater !== false || typeof code !== 'string' || !stages.includes(stage))
    throw TypeError('Explicit primaryWater=false, compact source and supported stage required');
  validateABI(code, stage);
  // Reserve bindings, but choose private names around existing source identifiers.
  for (const attributes of code.matchAll(/(?:@\w+\s*\([^)]*\)\s*)+/g)) {
    if (/@group\s*\(\s*0*3u?\s*\)/.test(attributes[0])
        && /@binding\s*\(\s*0*[012]u?\s*\)/.test(attributes[0]))
      throw TypeError('Specular ray budget group 3 binding collision');
  }
  let prefix = 'specularRayBudget';
  for (let i = 1; code.includes(prefix); i++) prefix = `specularRayBudget${i}_`;
  const phase = `${prefix}Phase`, repair = `${prefix}Repair`, reconstructed = `${prefix}Reconstructed`;
  const safe = `${prefix}CanReuse`, local = `${prefix}Local`, record = `${prefix}Record`;
  let main = functionText(code, 'specularMain');
  once(main, 'let pixel = glassTilePixel(gid);', '');
  once(main, capacity, '');
  const bounds = 'if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  once(main, bounds, '');
  once(main, 'let recordIndex = glassTileRecordIndex(gid);', '');
  if (main.indexOf(bounds) > main.indexOf(capacity))
    throw TypeError('Specular bounds must precede budget guard');
  {
    const guard = stage === 'compose'
      ? `\n  if (${phase}.x == 1u) { return; }`
      : `\n  let ${local} = gid.xy + glassTile.origin;
  if (${phase}.x == 1u) {
    if (any(${local} % 2u != vec2u(0u))) { return; }
    if (any(${local} >= textureDimensions(${repair}))) { return; }
    if (textureLoad(${repair}, vec2i(${local}), 0).x != 0u) { return; }
  }${stage === 'prepare' ? '' : `
  if (${phase}.x == 2u && ${safe}(${local})) { return; }`}`;
    const before = main.slice(0, main.indexOf(capacity));
    if (/textureLoad|traceScene|specularStageRecords\[|loadPrimaryHit/.test(before))
      throw TypeError('Specular entry loads before budget guard');
    main = once(main, capacity, capacity + guard);
  }
  if (stage === 'compose') {
    if (functionText(code, 'specularCompactReflectionColor') !== reflection)
      throw TypeError('Specular compact reflection policy changed');
    main = once(main, mix, `var ${record} = specularStageRecords[recordIndex];
    if (${phase}.x == 2u && ${record}.isSpecular > 0.5
        && ${record}.base.applyReflection > 0.5 && ${safe}(gid.xy + glassTile.origin)) {
      ${record}.leaf.color = textureLoad(${reconstructed}, vec2i(gid.xy + glassTile.origin), 0).rgb;
    }
    color = specularCompactMix(${record});`);
  }
  const header = `
@group(3) @binding(0) var<uniform> ${phase}: vec4u;
@group(3) @binding(1) var ${repair}: texture_2d<u32>;
@group(3) @binding(2) var ${reconstructed}: texture_2d<f32>;

fn ${safe}(local: vec2u) -> bool {
  if (any(local >= textureDimensions(${repair}))
      || any(local >= textureDimensions(${reconstructed}))) { return false; }
  if (textureLoad(${repair}, vec2i(local), 0).r != 0u) { return false; }
  let rad = textureLoad(${reconstructed}, vec2i(local), 0);
  return rad.a == 1.0 && all(abs(rad) < vec4f(1e20));
}
`;
  return Object.freeze({ code: header + once(code, functionText(code, 'specularMain'), main),
    abi: Object.freeze({ group: 3, phaseBinding: 0, repairBinding: 1, reconstructedBinding: 2,
      uniformBytes: 16, repairFormat: 'r32uint', reconstructedSampleType: 'unfilterable-float' }) });
}

/** Fresh, isolated little-endian upload bytes; no shared mutable parameter state. */
export function packSpecularRayBudgetPhase(phase) {
  if (!Number.isInteger(phase) || phase < 0 || phase > 2)
    throw RangeError('Specular ray budget phase must be 0, 1 or 2');
  const bytes = new Uint8Array(16);
  new DataView(bytes.buffer).setUint32(0, phase, true);
  return bytes;
}
