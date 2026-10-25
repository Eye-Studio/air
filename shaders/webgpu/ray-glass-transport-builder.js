/** Pure WGSL continuation assembly. Hosts provide canonical glass source and own resources. */
(function () {
function functionRange(source, name) {
  // Comment text is not syntax; masking retains offsets into the original WGSL.
  const masked = maskStageComments(source);
  const matches = [...masked.matchAll(new RegExp(`\\bfn ${name}\\s*\\(`, 'g'))];
  if (matches.length !== 1) throw new Error(`Expected one ${name} function`);
  const start = matches[0].index;
  const open = masked.indexOf('{', start);
  if (open < 0) throw new Error(`Missing body ${name}`);
  let depth = 1;
  let end = open + 1;
  for (; end < source.length && depth; end++) {
    if (masked[end] === '{') depth++;
    if (masked[end] === '}') depth--;
  }
  if (depth) throw new Error(`Unclosed ${name}`);
  return { start, end, text: source.slice(start, end) };
}

function structFields(source, name) {
  const match = source.match(new RegExp(`struct ${name}\\s*\\{([\\s\\S]*?)\\}`));
  if (!match) throw new Error(`Missing ${name}`);
  const body = match[1].replace(/\/\/[^\r\n]*/g, '');
  const fields = [...body.matchAll(/(\w+)\s*:\s*(f32|vec[234]f)\s*,/g)].map(m => ({ name: m[1], type: m[2] }));
  if (body.replace(/\w+\s*:\s*(?:f32|vec[234]f)\s*,/g, '').trim()) throw new Error(`Unsupported ${name} ABI`);
  return fields;
}

// Masking preserves source offsets, including nested WGSL comments.
function maskStageComments(source) {
  let depth = 0;
  let line = false;
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (line) {
      if (c === '\n' || c === '\r') { line = false; out += c; }
      else out += ' ';
    } else if (depth) {
      if (c === '/' && next === '*') { depth++; out += '  '; i++; }
      else if (c === '*' && next === '/') { depth--; out += '  '; i++; }
      else out += c === '\n' || c === '\r' ? c : ' ';
    } else if (c === '/' && next === '/') { line = true; out += '  '; i++; }
    else if (c === '/' && next === '*') { depth = 1; out += '  '; i++; }
    else out += c;
  }
  if (depth) throw new Error('Unclosed stage helper comment');
  return out;
}

function stageHelperRanges(source) {
  const masked = maskStageComments(source);
  const ranges = [];
  const names = new Set();
  let pos = 0;
  while (pos < masked.length) {
    while (/\s/.test(masked[pos] || '') && pos < masked.length) pos++;
    if (pos === masked.length) break;
    const header = masked.slice(pos).match(/^fn\s+([A-Za-z_]\w*)\s*\(/);
    if (!header) throw new Error('Unexpected nonfunction stage helper content');
    const name = header[1];
    if (names.has(name)) throw new Error(`Duplicate stage helper: ${name}`);
    const open = masked.indexOf('{', pos);
    if (open < 0) throw new Error(`Missing stage helper body: ${name}`);
    let end = open + 1, depth = 1;
    for (; end < masked.length && depth; end++) {
      if (masked[end] === '{') depth++;
      if (masked[end] === '}') depth--;
    }
    if (depth) throw new Error(`Unclosed stage helper: ${name}`);
    names.add(name);
    ranges.push({ name, text: source.slice(pos, end) });
    pos = end;
  }
  return ranges;
}

const stageBuiltins = new Set(('if for while switch f32 i32 u32 bool '
  + 'vec2f vec3f vec4f vec2u vec3u vec4u vec2i vec3i vec4i '
  + 'select mix clamp min max abs length normalize dot cross sqrt inverseSqrt '
  + 'refract reflect pow exp exp2 log log2 sin cos tan atan atan2 acos asin '
  + 'floor ceil fract round trunc sign smoothstep step saturate '
  + 'textureLoad textureStore textureDimensions arrayLength bitcast').split(' '));

function removeStageWrappers(source, names) {
  let output = source;
  for (const name of names) {
    const range = functionRange(output, name);
    output = output.slice(0, range.start) + output.slice(range.end);
  }
  const masked = maskStageComments(output);
  for (const name of names) {
    if (new RegExp(`\\b${name}\\s*\\(`).test(masked)) {
      throw new Error(`Retained stage call to removed wrapper: ${name}`);
    }
  }
  return output;
}

function selectStageHelperSource(helperSource, entrySource, externalSource) {
  if ([helperSource, entrySource, externalSource].some(s => typeof s !== 'string')) {
    throw new Error('Stage helper selection requires source strings');
  }
  const ranges = stageHelperRanges(helperSource);
  const byName = new Map(ranges.map(r => [r.name, r]));
  const external = new Set([...maskStageComments(externalSource)
    .matchAll(/\b(?:fn|struct|alias)\s+([A-Za-z_]\w*)/g)].map(m => m[1]));
  for (const name of byName.keys()) {
    if (external.has(name)) throw new Error(`Stage helper collision: ${name}`);
  }
  const calls = text => {
    const found = new Set();
    const masked = maskStageComments(text);
    for (const match of masked.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
      if (masked[match.index - 1] === '@') continue;
      const name = match[1];
      if (byName.has(name)) found.add(name);
      else if (!external.has(name) && !stageBuiltins.has(name)) {
        throw new Error(`Unknown stage helper dependency: ${name}`);
      }
    }
    return found;
  };
  // Validate even unused helpers: a new unresolved call must not be hidden.
  for (const range of ranges) calls(range.text);
  const selected = new Set();
  const queue = [...calls(entrySource)];
  for (const match of maskStageComments(externalSource).matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
    if (byName.has(match[1])) queue.push(match[1]);
  }
  while (queue.length) {
    const name = queue.pop();
    if (selected.has(name)) continue;
    selected.add(name);
    queue.push(...calls(byName.get(name).text));
  }
  return ranges.filter(r => selected.has(r.name)).map(r => r.text).join('\n');
}

const moduleBuiltins = new Set([...stageBuiltins, ...('return const_assert '
  + 'vec2 vec3 vec4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 '
  + 'mat2x2f mat2x3f mat2x4f mat3x2f mat3x3f mat3x4f mat4x2f mat4x3f mat4x4f '
  + 'array atomic radians degrees distance faceForward all any fma ldexp '
  + 'textureSample textureSampleLevel textureSampleGrad textureGather textureSampleCompare '
  + 'dpdx dpdy modf workgroupBarrier storageBarrier textureBarrier').split(' ')]);

function selectStageModuleSource(source, entryPoint) {
  if (typeof source !== 'string' || !/^[A-Za-z_]\w*$/.test(entryPoint || '')) {
    throw new Error('Stage module selection requires source and entry point');
  }
  const masked = maskStageComments(source);
  const declarations = new Map();
  const functions = new Map();
  const globals = [];
  let pos = 0;
  const skip = () => { while (pos < masked.length && /\s/.test(masked[pos])) pos++; };
  const word = () => {
    const match = masked.slice(pos).match(/^[A-Za-z_]\w*/);
    if (!match) throw new Error(`Malformed stage module identifier at ${pos}`);
    pos += match[0].length;
    return match[0];
  };
  const balanced = () => {
    const pairs = { '(': ')', '[': ']', '{': '}' };
    const stack = [pairs[masked[pos++]]];
    while (pos < masked.length && stack.length) {
      const c = masked[pos++];
      if (pairs[c]) stack.push(pairs[c]);
      else if (')]}'.includes(c) && stack.pop() !== c) throw new Error('Malformed stage module delimiters');
    }
    if (stack.length) throw new Error('Unclosed stage module declaration');
  };
  const register = (name, kind) => {
    if (declarations.has(name) || moduleBuiltins.has(name)) throw new Error(`Stage module collision: ${name}`);
    declarations.set(name, kind);
  };
  while (pos < masked.length) {
    skip();
    if (pos === masked.length) break;
    const declarationStart = pos;
    const attributes = [];
    while (masked[pos] === '@') {
      pos++; attributes.push(word()); skip();
      if (masked[pos] === '(') balanced();
      skip();
    }
    const start = pos;
    const kind = word();
    skip();
    if (kind === 'fn') {
      if (attributes.some(name => !['compute', 'vertex', 'fragment', 'workgroup_size', 'must_use', 'diagnostic'].includes(name))) {
        throw new Error('Unsupported stage function attribute');
      }
      const name = word(); register(name, kind); skip();
      if (masked[pos] !== '(') throw new Error(`Malformed stage function signature: ${name}`);
      balanced(); skip();
      if (masked.slice(pos, pos + 2) === '->') {
        pos += 2;
        const resultStart = pos;
        while (pos < masked.length && masked[pos] !== '{') {
          if (/[;}]/.test(masked[pos])) throw new Error(`Malformed stage function result: ${name}`);
          if (masked[pos] === '(' || masked[pos] === '[') balanced();
          else pos++;
        }
        if (!masked.slice(resultStart, pos).trim()) throw new Error(`Missing stage function result: ${name}`);
      }
      skip();
      if (masked[pos] !== '{') throw new Error(`Missing stage function body: ${name}`);
      balanced();
      // Include parsed attributes in removal spans: no orphan @vertex/@compute, etc.
      const text = masked.slice(start, pos);
      if (/\bfn\b/.test(text.slice(2))) throw new Error(`Nested stage function declaration: ${name}`);
      functions.set(name, { start: declarationStart, end: pos, text });
    } else if (kind === 'struct') {
      register(word(), kind); skip();
      if (masked[pos] !== '{') throw new Error('Malformed stage struct');
      balanced(); skip();
      if (masked[pos] === ';') pos++;
      globals.push(masked.slice(declarationStart, pos));
    } else if (['alias', 'const', 'override', 'var', 'enable', 'requires', 'diagnostic', 'const_assert'].includes(kind)) {
      if (kind === 'var' && masked[pos] === '<') {
        const end = masked.indexOf('>', pos);
        if (end < 0 || /[;{}]/.test(masked.slice(pos, end))) throw new Error('Malformed stage variable qualifier');
        pos = end + 1; skip();
      }
      if (['alias', 'const', 'override', 'var'].includes(kind)) {
        register(word(), kind); skip();
        const allowed = kind === 'alias' ? '=' : kind === 'var' ? ':' : ':=';
        if (!allowed.includes(masked[pos]) || !masked[pos]) throw new Error('Malformed stage global definition');
      }
      while (pos < masked.length && masked[pos] !== ';') {
        if ('{}'.includes(masked[pos])) throw new Error('Malformed stage global declaration');
        if (masked[pos] === '(' || masked[pos] === '[') balanced();
        else if (')]'.includes(masked[pos])) throw new Error('Malformed stage global delimiter');
        else pos++;
      }
      if (masked[pos] !== ';') throw new Error('Unclosed stage global declaration');
      pos++;
      // Directives have no callable initializers (diagnostic(...) is not a call).
      if (!['enable', 'requires', 'diagnostic'].includes(kind)) globals.push(masked.slice(declarationStart, pos));
    } else {
      throw new Error(`Unexpected stage module declaration: ${kind}`);
    }
  }
  if (!functions.has(entryPoint)) throw new Error(`Missing stage module entry: ${entryPoint}`);
  const calls = text => {
    const found = new Set();
    for (const match of text.matchAll(/\b([A-Za-z_]\w*)/g)) {
      let before = match.index - 1;
      while (before >= 0 && /\s/.test(text[before])) before--;
      if (text[before] === '@') continue;
      let end = match.index + match[0].length;
      while (/\s/.test(text[end] || '') && end < text.length) end++;
      if (text[end] === '<') {
        // Template arguments can contain nested types and parenthesized expressions.
        let angle = 1, parens = 0, brackets = 0;
        for (end++; end < text.length && angle; end++) {
          const c = text[end];
          if (';{}'.includes(c)) break;
          if (c === '(') parens++;
          else if (c === ')') parens--;
          else if (c === '[') brackets++;
          else if (c === ']') brackets--;
          else if (!parens && !brackets && c === '<') angle++;
          else if (!parens && !brackets && c === '>') angle--;
        }
        if (angle) continue;
        while (/\s/.test(text[end] || '') && end < text.length) end++;
      }
      if (text[end] !== '(') continue;
      const name = match[1];
      if (functions.has(name)) found.add(name);
      else if (!moduleBuiltins.has(name) && !['struct', 'alias'].includes(declarations.get(name))) {
        throw new Error(`Unknown stage module dependency: ${name}`);
      }
    }
    return found;
  };
  const dependencies = new Map([...functions].map(([name, range]) => [name, calls(range.text)]));
  const queue = [entryPoint, ...calls(globals.join('\n'))];
  const selected = new Set();
  while (queue.length) {
    const name = queue.pop();
    if (selected.has(name)) continue;
    selected.add(name);
    queue.push(...dependencies.get(name));
  }
  let output = '', cursor = 0;
  for (const [name, range] of functions) {
    if (selected.has(name)) continue;
    output += source.slice(cursor, range.start);
    cursor = range.end;
  }
  return output + source.slice(cursor);
}

const round = (n, a) => Math.ceil(n / a) * a;
function layout(fields, types) {
  let offset = 0;
  let alignment = 1;
  const members = fields.map(({ name, type }) => {
    const t = types[type];
    if (!t) throw new Error(`Unsupported type ${type}`);
    alignment = Math.max(alignment, t.alignment);
    offset = round(offset, t.alignment);
    const member = { name, type, offset, size: t.size, alignment: t.alignment };
    offset += t.size;
    return member;
  });
  return { members, alignment, size: round(offset, alignment), stride: round(offset, alignment) };
}

const policyFields = ['pathDist', 'fullShade', 'useShaded', 'reflectPolicy', 'applyAtm', 'weight', 'scale'];
const legFields = [{ name: 'ro', type: 'vec3f' }, { name: 'rd', type: 'vec3f' }, { name: 'hit', type: 'Hit' }, ...policyFields.map(name => ({ name, type: 'f32' }))];
const pixelFields = [{ name: 'isGlass', type: 'f32' }, { name: 'legCount', type: 'f32' }, { name: 'behindDist', type: 'f32' }, { name: 'applyGlow', type: 'f32' }, { name: 'glint', type: 'vec3f' }, { name: 'glow', type: 'vec3f' }, { name: 'legs', type: 'array<GlassStageLeg, 3>' }];
const declaration = (name, fields) => `struct ${name} {\n${fields.map(f => `  ${f.name}: ${f.type},`).join('\n')}\n}\n`;

function splitOnce(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0 || text.indexOf(marker, i + marker.length) >= 0) throw new Error(`Production compose changed: ${marker}`);
  return [text.slice(0, i), text.slice(i + marker.length)];
}

function generateGlassStages(source) {
  if (typeof source !== 'string' || !source) throw new Error('Glass WGSL source is required');
  if (/@group\(2\)/.test(source) || /GlassStage/.test(source)) throw new Error('Stage ABI name/binding collision');
  const compose = functionRange(source, 'composeGlassColor');
  const entry = functionRange(source, 'glassMain');
  const hitFields = structFields(source, 'Hit');
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 }, vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
  const hitLayout = layout(hitFields, types);
  types.Hit = hitLayout;
  const legLayout = layout(legFields, types);
  types['array<GlassStageLeg, 3>'] = { size: legLayout.stride * 3, alignment: legLayout.alignment };
  const pixelLayout = layout(pixelFields, types);

  const body = compose.text.slice(compose.text.indexOf('{') + 1, -1);
  const [prefix, rest] = splitOnce(body, '  var color = vec3f(0.0);');
  const shadeLine = '    color = color + glassShadeLeg(legRo, legRd, legHit, pathDist, fullShade, useShaded, reflectPolicy, applyAtm) * weight * scale;';
  const [loop, tail] = splitOnce(rest, shadeLine);
  const expectedTail = `\n  }\n  color = color + glassSpecularGlint(rd, hit.normal, hit.roughness);\n  if (uUseLabMaterials() < 0.5) {\n    color = color + orbitalTubeHoopGlow(ro + rd * hit.t, ro, hit.normal);\n  }\n  return vec4f(color, prep.behindDist);\n`;
  if (tail.replace(/\r/g, '') !== expectedTail) throw new Error('Production additive order changed');
  const assignments = [['ro', 'legRo'], ['rd', 'legRd'], ['hit', 'legHit'], ...policyFields.map(n => [n, n])];
  const prepare = `fn glassStagePrepare(ro: vec3f, rd: vec3f, hit: Hit) -> GlassStagePixel {${prefix}
  var record: GlassStagePixel;
  record.isGlass = 1.0;
  record.legCount = f32(legCount);
  record.behindDist = prep.behindDist;${loop}
    var leg: GlassStageLeg;
${assignments.map(([a, b]) => `    leg.${a} = ${b};`).join('\n')}
    record.legs[u32(legIndex)] = leg;
  }
  record.glint = glassSpecularGlint(rd, hit.normal, hit.roughness);
  record.glow = vec3f(0.0);
  if (uUseLabMaterials() < 0.5) {
    record.applyGlow = 1.0;
    record.glow = orbitalTubeHoopGlow(ro + rd * hit.t, ro, hit.normal);
  }
  return record;
}
`;
  const shade = `fn glassStageShade(record: GlassStagePixel) -> vec4f {
  var color = vec3f(0.0);
  for (var legIndex = 0; legIndex < i32(record.legCount); legIndex = legIndex + 1) {
    let leg = record.legs[u32(legIndex)];
    color = color + glassShadeLeg(leg.ro, leg.rd, leg.hit, leg.pathDist, leg.fullShade, leg.useShaded, leg.reflectPolicy, leg.applyAtm) * leg.weight * leg.scale;
  }
  color = color + record.glint;
  if (record.applyGlow > 0.5) {
    color = color + record.glow;
  }
  return vec4f(color, record.behindDist);
}
`;
  // Nested callers retain the full algorithm, including reflected water and miss re-resolution.
  const wrapper = `fn composeGlassColor(ro: vec3f, rd: vec3f, hit: Hit) -> vec4f {
  return glassStageShade(glassStagePrepare(ro, rd, hit));
}`;
  const common = source.slice(0, compose.start) + wrapper + source.slice(compose.end);
  const updatedEntry = functionRange(common, 'glassMain');
  const guard = `
  let recordIndex = u32(pixel.y) * dims.x + u32(pixel.x);
  if (recordIndex >= arrayLength(&glassStageRecords)) { return; }`;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  splitOnce(entry.text, bounds);
  splitOnce(entry.text, '    let glass = composeGlassColor(camPos, rd, hit);');
  splitOnce(entry.text, 'if (hit.t >= 0.0 && hit.isRing > 0.5)');
  const preparationEntry = `fn glassMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
${bounds}${guard}
  var record: GlassStagePixel;
  let hit = loadPrimaryHit(pixel);
  if (hit.t >= 0.0 && hit.isRing > 0.5) {
    let baseUv = proScreenUv(pixel, dims);
    let camPos = uCamPos();
    let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
    record = glassStagePrepare(camPos, rd, hit);
  }
  glassStageRecords[recordIndex] = record;
}`;
  const shadingEntry = entry.text.replace(bounds, bounds + guard)
    .replace('if (hit.t >= 0.0 && hit.isRing > 0.5)', 'if (glassStageRecords[recordIndex].isGlass > 0.5)')
    .replace('composeGlassColor(camPos, rd, hit)', 'glassStageShade(glassStageRecords[recordIndex])');
  const records = declaration('GlassStageLeg', legFields) + declaration('GlassStagePixel', pixelFields);
  const stage = (access, main) => records + `@group(2) @binding(0) var<storage, ${access}> glassStageRecords: array<GlassStagePixel>;\n` + prepare + shade + common.slice(0, updatedEntry.start) + main + common.slice(updatedEntry.end);
  const manifest = {
    diagnosticOnly: true,
    entryPoint: 'glassMain', workgroupSize: [8, 8, 1], binding: { group: 2, binding: 0, preparation: 'read_write', shading: 'read' },
    stages: ['glass-prepare.wgsl', 'glass-shade.wgsl'],
    retainedResourceGroups: [0, 1], layouts: { Hit: hitLayout, GlassStageLeg: legLayout, GlassStagePixel: pixelLayout },
    bytesPerPixel: pixelLayout.stride,
    memoryExamples: [ [1920, 1080], [3840, 2160] ].map(([width, height]) => ({ width, height, bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576 })),
    execution: 'Preparation then shading, same frame uniforms/resources and proPixelCoord mapping; storage write/read ordering required. Capacity guard returns without output on undersized buffers.',
    limitations: ['Full-frame allocation includes non-glass pixels and may exceed device storage binding limits; tiling needed later, not a production resource choice.', 'No driver cache or native compile/GPU validation. Miss re-resolve and nested reflected water unchanged; compilation may still fail.'],
  };
  return { preparationWGSL: stage('read_write', preparationEntry), shadingWGSL: stage('read', shadingEntry), manifest };
}

function splitContinuationOnce(text, marker) {
  const index = text.indexOf(marker);
  if (index < 0 || text.indexOf(marker, index + marker.length) >= 0) throw new Error(`Continuation policy changed: ${marker}`);
  return [text.slice(0, index), text.slice(index + marker.length)];
}

const normalizePolicy = text => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').replace(/\s+/g, '');
const expectedGlassLeg = `fn glassShadeLeg(ro: vec3f, rd: vec3f, hit: Hit, pathDist: f32,
  fullShade: f32, useShaded: f32, reflectPolicy: f32, applyAtm: f32) -> vec3f {
  var resolved = hit;
  var dist = pathDist;
  if (reflectPolicy < 0.5 && fullShade > 0.5 && hit.t <= 0.0) {
    resolved = resolveSceneHit(ro, rd, 1.0);
    if (resolved.t < 0.0) { return getSkyColor(rd); }
    dist = resolved.t;
  }
  var col: vec3f;
  if (resolved.t < 0.0) { col = getSkyColor(rd); }
  else if (reflectPolicy > 0.5 && resolved.isWater > 0.5) { col = composeWaterColor(ro, rd, resolved).rgb; }
  else {
    col = glassOpaqueShade(ro, rd, resolved, fullShade, useShaded);
    if (reflectPolicy > 0.5 && resolved.isGravityBody < 0.5) { col = attenuatePrimaryWater(ro, resolved, col); }
  }
  if (applyAtm > 0.5) {
    if (!(reflectPolicy > 0.5 && resolved.t >= 0.0 && resolved.isGravityBody > 0.5)) { col = addPathAtmosphere(col, rd, dist); }
  }
  return col;
}`;

const expectedWaterSecondary = `fn waterSecondaryColor(interfacePos: vec3f, rd: vec3f, inWater: bool) -> vec3f {
  let expansion = traceWaterSecondaryGeometry(interfacePos, rd, inWater);
  var color = vec3f(0.0);
  for (var leafIndex = 0u; leafIndex < 2u; leafIndex++) {
    let leaf = expansion.leaves[leafIndex];
    var leafColor = vec3f(0.0);
    if (leaf.status == WATER_SEC_OPAQUE) {
      leafColor = shadeHit(leaf.ro, leaf.rd, leaf.hit);
    } else if (leaf.status == WATER_SEC_SKY) {
      leafColor = getSkyColor(leaf.rd);
    }
    leafColor *= waterAttenuation(leaf.waterPath);
    color += leaf.weight * leafColor;
  }
  return color;
}`;

const expectedWaterLoop = `for (var rayIndex = 0u; rayIndex < rayCount; rayIndex++) {
    let transmitted = rayIndex == 1u;
    let direction = select(reflectedDirection, transmittedDirection, transmitted);
    let inWater = select(exiting, !exiting, transmitted);
    let weight = select(fresnel, 1.0 - fresnel, transmitted);`;

function assertWaterSecondaryTransportPolicy(source, label) {
  const factory = window.EngineWaterSecondaryGeometry?.createWaterSecondaryGeometryWGSL;
  if (typeof factory !== 'function' || !normalizePolicy(source).includes(normalizePolicy(factory()))) {
    throw new Error(`${label} water secondary geometry policy changed or unavailable`);
  }
  if ((source.match(/\bfn traceWaterSecondaryGeometry\s*\(/g) || []).length !== 1) {
    throw new Error(`${label} water secondary geometry missing or duplicated`);
  }
  if ((source.match(/\bfn waterSecondaryDielectric\s*\(/g) || []).length !== 1) {
    throw new Error(`${label} water secondary dielectric missing or duplicated`);
  }
  if (normalizePolicy(functionRange(source, 'waterSecondaryColor').text) !== normalizePolicy(expectedWaterSecondary)) {
    throw new Error(`${label} water secondary policy changed`);
  }
  const secondary = functionRange(source, 'waterSecondaryColor').text;
  if (/composeWaterColor/.test(secondary)) throw new Error(`${label} water secondary recurses composeWaterColor`);
  if (/if\s*\(\s*inWater\s*\)\s*\{\s*color\s*\*=\s*waterAttenuation/.test(secondary)) {
    throw new Error(`${label} water secondary full-leg Beer policy changed`);
  }
}

function generateGlassContinuations(source, { primaryWater = true } = {}) {
  if (typeof primaryWater !== 'boolean') throw new TypeError('primaryWater must be boolean');
  if (typeof source !== 'string' || !source) throw new Error('Glass WGSL source is required');
  if (normalizePolicy(functionRange(source, 'glassShadeLeg').text) !== normalizePolicy(expectedGlassLeg)) throw new Error('Glass leg continuation policy changed');
  const base = generateGlassStages(source);
  const leafFields = [
    { name: 'ro', type: 'vec3f' }, { name: 'rd', type: 'vec3f' }, { name: 'hit', type: 'Hit' },
    ...['fullShade', 'useShaded', 'inWater', 'waterPath', 'status'].map(name => ({ name, type: 'f32' })),
    { name: 'color', type: 'vec3f' },
    { name: 'weight', type: 'f32' },
  ];
  const parentFields = [
    { name: 'resolved', type: 'Hit' },
    ...['pathDist', 'skipAtm', 'waterMode', 'exiting', 'fresnel', 'rayCount'].map(name => ({ name, type: 'f32' })),
    { name: 'leaves', type: 'array<GlassContinuationLeaf, 4>' },
  ];
  const pixelFields = [{ name: 'base', type: 'GlassStagePixel' }, { name: 'parents', type: 'array<GlassContinuationParent, 3>' }];
  const types = { f32: { size: 4, alignment: 4 }, vec3f: { size: 12, alignment: 16 }, Hit: base.manifest.layouts.Hit, GlassStagePixel: base.manifest.layouts.GlassStagePixel };
  const leafLayout = layout(leafFields, types);
  types['array<GlassContinuationLeaf, 4>'] = { size: leafLayout.stride * 4, alignment: leafLayout.alignment };
  const parentLayout = layout(parentFields, types);
  types['array<GlassContinuationParent, 3>'] = { size: parentLayout.stride * 3, alignment: parentLayout.alignment };
  const pixelLayout = layout(pixelFields, types);
  const records = declaration('GlassContinuationLeaf', leafFields) + declaration('GlassContinuationParent', parentFields) + declaration('GlassContinuationPixel', pixelFields);

  const water = functionRange(source, 'composeWaterColor').text;
  const waterBody = water.slice(water.indexOf('{') + 1, -1);
  const [waterPrefix, waterRest] = splitContinuationOnce(waterBody, '  var color = vec3f(0.0);');
  const [waterLoop, waterTail] = splitContinuationOnce(waterRest, '    color += weight * waterSecondaryColor(pos, direction, inWater);');
  if (normalizePolicy(waterLoop) !== normalizePolicy(expectedWaterLoop)) throw new Error('Glass water weighting policy changed');
  if (waterTail.replace(/\r/g, '') !== '\n  }\n  if (exiting) { color *= waterAttenuation(hit.t); }\n  return vec4f(color, hit.t);\n') throw new Error('Water composition changed');
  assertWaterSecondaryTransportPolicy(source, 'Glass');

  let helpers = `
fn continuationPackWaterLeaf(geo: WaterSecondaryLeaf, fullShade: f32, useShaded: f32) -> GlassContinuationLeaf {
  var leaf: GlassContinuationLeaf;
  leaf.ro = geo.ro;
  leaf.rd = geo.rd;
  leaf.hit = geo.hit;
  leaf.fullShade = fullShade;
  leaf.useShaded = useShaded;
  leaf.inWater = 0.0;
  leaf.waterPath = geo.waterPath;
  leaf.status = f32(geo.status);
  leaf.weight = geo.weight;
  return leaf;
}

fn continuationExpand(leg: GlassStageLeg) -> GlassContinuationParent {
  var parent: GlassContinuationParent;
  var resolved = leg.hit;
  var dist = leg.pathDist;
  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);
    if (resolved.t < 0.0) { parent.skipAtm = 1.0; }
    dist = resolved.t;
  }
  parent.resolved = resolved;
  parent.pathDist = dist;
  parent.rayCount = 1.0;
  if (!(resolved.t < 0.0) && leg.reflectPolicy > 0.5 && resolved.isWater > 0.5) {
    parent.waterMode = 1.0;
    let ro = leg.ro;
    let rd = leg.rd;
    let hit = resolved;${waterPrefix}
    parent.exiting = select(0.0, 1.0, exiting);
    parent.fresnel = fresnel;
    parent.rayCount = f32(rayCount);${waterLoop}
      let expansion = traceWaterSecondaryGeometry(pos, direction, inWater);
      parent.leaves[rayIndex * 2u + 0u] = continuationPackWaterLeaf(expansion.leaves[0], 1.0, 1.0);
      parent.leaves[rayIndex * 2u + 1u] = continuationPackWaterLeaf(expansion.leaves[1], 1.0, 1.0);
    }
  } else {
    var leaf: GlassContinuationLeaf;
    leaf.ro = leg.ro;
    leaf.rd = leg.rd;
    leaf.hit = resolved;
    leaf.fullShade = leg.fullShade;
    leaf.useShaded = leg.useShaded;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    parent.leaves[0] = leaf;
  }
  return parent;
}

fn continuationLight(leaf: GlassContinuationLeaf, waterMode: bool) -> vec3f {
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  }
  var color = glassOpaqueShade(leaf.ro, leaf.rd, leaf.hit, leaf.fullShade, leaf.useShaded);
  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }
  return color;
}

fn continuationComposeLeg(leg: GlassStageLeg, parent: GlassContinuationParent) -> vec3f {
  var color = parent.leaves[0].color;
  if (parent.waterMode > 0.5) {
    color = vec3f(0.0);
    for (var rayIndex = 0u; rayIndex < u32(parent.rayCount); rayIndex++) {
      let weight = select(parent.fresnel, 1.0 - parent.fresnel, rayIndex == 1u);
      for (var terminal = 0u; terminal < 2u; terminal++) {
        let leaf = parent.leaves[rayIndex * 2u + terminal];
        color += weight * leaf.weight * leaf.color;
      }
    }
    if (parent.exiting > 0.5) { color *= waterAttenuation(parent.resolved.t); }
  } else if (!(parent.resolved.t < 0.0) && leg.reflectPolicy > 0.5 && parent.resolved.isGravityBody < 0.5) {
    color = attenuatePrimaryWater(leg.ro, parent.resolved, color);
  }
  if (parent.skipAtm < 0.5 && leg.applyAtm > 0.5) {
    if (!(leg.reflectPolicy > 0.5 && parent.resolved.t >= 0.0 && parent.resolved.isGravityBody > 0.5)) {
      color = addPathAtmosphere(color, leg.rd, parent.pathDist);
    }
  }
  return color;
}

fn continuationCompose(record: GlassContinuationPixel) -> vec4f {
  var color = vec3f(0.0);
  for (var legIndex = 0u; legIndex < u32(record.base.legCount); legIndex++) {
    let leg = record.base.legs[legIndex];
    color = color + continuationComposeLeg(leg, record.parents[legIndex]) * leg.weight * leg.scale;
  }
  color = color + record.base.glint;
  if (record.base.applyGlow > 0.5) { color = color + record.base.glow; }
  return vec4f(color, record.base.behindDist);
}
`;
  // Keep composition algebra authored once; storage consumers avoid copying the
  // entire continuation tree into a dynamically indexed function-local value.
  const storedLeg = functionRange(helpers, 'continuationComposeLeg').text
    .replace('fn continuationComposeLeg(leg: GlassStageLeg, parent: GlassContinuationParent)',
      'fn continuationComposeStoredLeg(recordIndex: u32, legIndex: u32)')
    .replace(/\bparent\./g, 'glassStageRecords[recordIndex].parents[legIndex].')
    .replace(/\bleg\./g, 'glassStageRecords[recordIndex].base.legs[legIndex].');
  const storedCompose = functionRange(helpers, 'continuationCompose').text
    .replace('fn continuationCompose(record: GlassContinuationPixel)', 'fn continuationComposeStored(recordIndex: u32)')
    .replace('    let leg = record.base.legs[legIndex];\n', '')
    .replace('continuationComposeLeg(leg, record.parents[legIndex]) * leg.weight * leg.scale',
      'continuationComposeStoredLeg(recordIndex, legIndex) * record.base.legs[legIndex].weight * record.base.legs[legIndex].scale')
    .replace(/\brecord\./g, 'glassStageRecords[recordIndex].');
  helpers += '\n' + storedLeg + '\n' + storedCompose;
  const originalMain = functionRange(base.preparationWGSL, 'glassMain');
  const [entryPrefix] = splitContinuationOnce(originalMain.text, '  var record: GlassStagePixel;');
  // Inactive consumers inspect only isGlass. Active prepare still owns the
  // complete base, and expand overwrites each consumed parent before use.
  const activePrepare = '    record = glassStagePrepare(camPos, rd, hit);';
  const inactiveStore = '  }\n  glassStageRecords[recordIndex] = record;';
  splitContinuationOnce(originalMain.text, activePrepare);
  splitContinuationOnce(originalMain.text, inactiveStore);
  const prepareMain = originalMain.text
    .replace('  var record: GlassStagePixel;\n', '')
    .replace(activePrepare, '    let record = glassStagePrepare(camPos, rd, hit);\n    glassStageRecords[recordIndex].base = record;')
    .replace(inactiveStore, '  } else {\n    glassStageRecords[recordIndex].base.isGlass = 0.0;\n  }');
  const expandMain = `${entryPrefix}
  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }
  let base = glassStageRecords[recordIndex].base;
  for (var legIndex = 0u; legIndex < u32(base.legCount); legIndex++) {
    glassStageRecords[recordIndex].parents[legIndex] = continuationExpand(base.legs[legIndex]);
  }
}`;
  // Twelve disjoint color owners; do not share aggregate parent writes here.
  const lightMain = `${entryPrefix}
  if (gid.z >= 12u) { return; }
  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }
  let base = glassStageRecords[recordIndex].base;
  let legIndex = gid.z / 4u;
  let leafIndex = gid.z % 4u;
  if (legIndex >= u32(base.legCount)) { return; }
  let waterMode = glassStageRecords[recordIndex].parents[legIndex].waterMode > 0.5;
  let count = select(1u, u32(glassStageRecords[recordIndex].parents[legIndex].rayCount) * 2u, waterMode);
  if (leafIndex >= count) { return; }
  let leaf = glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex];
  glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex].color = continuationLight(leaf, waterMode);
}`;
  const composeMain = functionRange(base.shadingWGSL, 'glassMain').text
    .replace('glassStageRecords[recordIndex].isGlass', 'glassStageRecords[recordIndex].base.isGlass')
    .replace('glassStageShade(glassStageRecords[recordIndex])', 'continuationComposeStored(recordIndex)');
  const prefix = base.preparationWGSL.slice(0, originalMain.start);
  const suffix = base.preparationWGSL.slice(originalMain.end);
  const stage = (access, main) => prefix
    .replace('@group(2) @binding(0) var<storage, read_write> glassStageRecords: array<GlassStagePixel>;', `${records}@group(2) @binding(0) var<storage, ${access}> glassStageRecords: array<GlassContinuationPixel>;`)
    + main + suffix + helpers;
  const files = {
    'glass-prepare.wgsl': stage('read_write', prepareMain),
    'glass-expand.wgsl': stage('read_write', expandMain),
    'glass-lighting.wgsl': stage('read_write', lightMain),
    'glass-compose.wgsl': stage('read', composeMain),
  };
  const manifest = {
    ...base.manifest, primaryWater, stages: Object.keys(files),
    binding: { group: 2, binding: 0, prepare: 'read_write', expand: 'read_write', lighting: 'read_write', compose: 'read' },
    layouts: { ...base.manifest.layouts, GlassContinuationLeaf: leafLayout, GlassContinuationParent: parentLayout, GlassContinuationPixel: pixelLayout },
    bytesPerPixel: pixelLayout.stride,
    memoryExamples: [[128, 128], [1920, 1080]].map(([width, height]) => ({ width, height, bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576 })),
    execution: 'prepare -> expand -> lighting -> compose; identical scene/uniform snapshot, explicit storage dependencies. Compiler diagnostic, no production dispatch.',
    limitations: ['Full-frame storage is unsuitable; production requires bounded tiles or worklists.', 'No GPU image/equivalence or gameplay frame-time acceptance. Lighting retains all existing shadow and atmosphere algorithms.'],
  };
  return { files, manifest, helpersWGSL: helpers };
}

function compactOpaqueGlassTransport(graph) {
  const names = ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl',
    'glass-solar-lighting.wgsl', 'glass-compose.wgsl'];
  if (!graph?.files || Object.keys(graph.files).join() !== names.join()
    || graph.manifest?.entryPoint !== 'glassMain' || graph.manifest.bytesPerPixel !== 3024
    || graph.manifest.primaryWater !== false || !graph.manifest.tileABI) {
    throw new Error('Expected tiled five-stage water-free Glass graph');
  }
  const parentFields = [
    { name: 'pathDist', type: 'f32' },
    { name: 'skipAtm', type: 'f32' },
    { name: 'leaf', type: 'GlassContinuationLeaf' },
  ];
  const pixelFields = [
    { name: 'base', type: 'GlassStagePixel' },
    { name: 'parents', type: 'array<GlassCompactParent, 3>' },
  ];
  const types = {
    f32: { size: 4, alignment: 4 },
    Hit: graph.manifest.layouts.Hit,
    GlassContinuationLeaf: graph.manifest.layouts.GlassContinuationLeaf,
    GlassStagePixel: graph.manifest.layouts.GlassStagePixel,
  };
  const parentLayout = layout(parentFields, types);
  types.GlassCompactParent = parentLayout;
  types['array<GlassCompactParent, 3>'] = { size: parentLayout.stride * 3, alignment: parentLayout.alignment };
  const compactLayout = layout(pixelFields, types);
  const compact = declaration('GlassCompactParent', parentFields) + declaration('GlassCompactPixel', pixelFields);

  const expansionPolicy = functionRange(graph.files[names[1]], 'continuationExpand').text;
  const opaqueLeaf = `    var leaf: GlassContinuationLeaf;
    leaf.ro = leg.ro;
    leaf.rd = leg.rd;
    leaf.hit = resolved;
    leaf.fullShade = leg.fullShade;
    leaf.useShaded = leg.useShaded;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    parent.leaves[0] = leaf;`;
  splitContinuationOnce(expansionPolicy, opaqueLeaf);
  splitContinuationOnce(expansionPolicy,
    '  if (!(resolved.t < 0.0) && leg.reflectPolicy > 0.5 && resolved.isWater > 0.5) {');
  splitContinuationOnce(expansionPolicy,
    '  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {');
  splitContinuationOnce(expansionPolicy, '    if (resolved.t < 0.0) { parent.skipAtm = 1.0; }');

  const storedLeg = functionRange(graph.files[names[4]], 'continuationComposeStoredLeg').text;
  const colorLoad = '  var color = glassStageRecords[recordIndex].parents[legIndex].leaves[0].color;\n';
  const waterMode = '  if (glassStageRecords[recordIndex].parents[legIndex].waterMode > 0.5) {';
  const beer = `  } else if (!(glassStageRecords[recordIndex].parents[legIndex].resolved.t < 0.0) && glassStageRecords[recordIndex].base.legs[legIndex].reflectPolicy > 0.5 && glassStageRecords[recordIndex].parents[legIndex].resolved.isGravityBody < 0.5) {
    color = attenuatePrimaryWater(glassStageRecords[recordIndex].base.legs[legIndex].ro, glassStageRecords[recordIndex].parents[legIndex].resolved, color);
  }`;
  const [legPrefix, afterColor] = splitContinuationOnce(storedLeg, colorLoad);
  const [waterBlock, atmTail] = splitContinuationOnce(afterColor, beer);
  splitContinuationOnce(waterBlock, waterMode);
  const dryBeer = beer.replace('} else if (', 'if (');
  // Dry expansion puts the resolved hit in the sole leaf; retain one copy.
  const dryStoredLeg = `${legPrefix}  var color = glassStageRecords[recordIndex].parents[legIndex].leaf.color;\n${dryBeer}${atmTail}`
    .replaceAll('glassStageRecords[recordIndex].parents[legIndex].resolved',
      'glassStageRecords[recordIndex].parents[legIndex].leaf.hit');
  const dryStoredCompose = functionRange(graph.files[names[4]], 'continuationComposeStored').text;
  splitContinuationOnce(dryStoredCompose, 'continuationComposeStoredLeg(recordIndex, legIndex)');

  const expand = functionRange(graph.files[names[1]], 'glassMain').text;
  const eligibility = '  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }\n';
  const [prefix] = splitContinuationOnce(expand, eligibility);
  const [resolvePrefix] = splitContinuationOnce(expansionPolicy, '  parent.resolved = resolved;');
  splitContinuationOnce(expansionPolicy, '  parent.pathDist = dist;');
  splitContinuationOnce(resolvePrefix, '  var parent: GlassContinuationParent;');
  splitContinuationOnce(resolvePrefix, '  var dist = leg.pathDist;');
  const resolveSetup = resolvePrefix.slice(resolvePrefix.indexOf('{') + 1)
    .replace('  var parent: GlassContinuationParent;\n', '')
    .replace('  var dist = leg.pathDist;', '  var dist = leg.pathDist;\n  var skipAtm = 0.0;')
    .replace(/\bparent\.skipAtm/g, 'skipAtm');
  const opaqueLeafInit = opaqueLeaf.replace('    parent.leaves[0] = leaf;', '').replace(/^ {4}/gm, '    ');
  const expandMain = `${prefix}${eligibility}  let base = glassStageRecords[recordIndex].base;
  for (var legIndex = 0u; legIndex < u32(base.legCount); legIndex++) {
    let leg = base.legs[legIndex];
${resolveSetup}
${opaqueLeafInit}    glassStageRecords[recordIndex].parents[legIndex].pathDist = dist;
    glassStageRecords[recordIndex].parents[legIndex].skipAtm = skipAtm;
    glassStageRecords[recordIndex].parents[legIndex].leaf = leaf;
  }
}`;

  const lightMains = ['continuationLight', 'continuationSolarLight'].map(name => `${prefix}  if (gid.z >= 12u) { return; }
${eligibility}  let base = glassStageRecords[recordIndex].base;
  let legIndex = gid.z / 4u;
  let leafIndex = gid.z % 4u;
  if (legIndex >= u32(base.legCount)) { return; }
  if (leafIndex >= 1u) { return; }
  let leaf = glassStageRecords[recordIndex].parents[legIndex].leaf;
  glassStageRecords[recordIndex].parents[legIndex].leaf.color = ${name}(leaf, false);
}`);

  const mains = [
    functionRange(graph.files[names[0]], 'glassMain').text,
    expandMain,
    ...lightMains,
    functionRange(graph.files[names[4]], 'glassMain').text,
  ];
  const files = {};
  for (let i = 0; i < names.length; i++) {
    const source = graph.files[names[i]], main = functionRange(source, 'glassMain').text;
    const binding = `@group(2) @binding(0) var<storage, ${i === 4 ? 'read' : 'read_write'}> glassStageRecords: array<GlassContinuationPixel>;`;
    splitContinuationOnce(source, binding);
    let next = source.replace(binding, compact + binding.replace('GlassContinuationPixel', 'GlassCompactPixel'))
      .replace(main, mains[i]);
    if (i === 4) {
      next = next
        .replace(functionRange(next, 'continuationComposeStoredLeg').text, dryStoredLeg)
        .replace(functionRange(next, 'continuationComposeStored').text, dryStoredCompose);
    }
    files[names[i]] = next;
  }
  return { ...graph, files, manifest: { ...graph.manifest,
    recordType: 'GlassCompactPixel', bytesPerPixel: compactLayout.stride,
    layouts: { ...graph.manifest.layouts, GlassCompactParent: parentLayout, GlassCompactPixel: compactLayout },
    memoryExamples: graph.manifest.memoryExamples.map(({ width, height }) => ({ width, height,
      bytes: width * height * compactLayout.stride, MiB: width * height * compactLayout.stride / 1048576 })),
    execution: 'Water-free Glass: same five tiled stages/Z12, three opaque leaves, indexed stored compose, unchanged local/solar shade and Beer/atmosphere order.',
  } };
}

  window.EngineGlassTransportBuilder = Object.freeze({
    functionRange, removeStageWrappers, selectStageHelperSource, selectStageModuleSource, stageHelperRanges, structFields, layout, declaration, generateGlassStages, generateGlassContinuations,
    compactOpaqueGlassTransport,
    normalizePolicy, assertWaterSecondaryTransportPolicy, expectedWaterSecondary, expectedWaterLoop,
  });
})();
