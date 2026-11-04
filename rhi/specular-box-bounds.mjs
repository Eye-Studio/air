// Capture/replay experiment only. No ordinary renderer imports or GPU ownership.
const STRIDE = 24, SLOTS = 32, BYTES = STRIDE * SLOTS * 4;
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const check = (ok, message) => { if (!ok) throw Error(`Box bounds: ${message}`); };

function buffer(capture, id, size) {
  const matches = capture.inputs.filter(resource => resource.id === id);
  check(matches.length === 1, `unique ${id} required`);
  const resource = matches[0], descriptor = resource.descriptor;
  check(descriptor?.kind === 'buffer' && descriptor.offset === 0
    && Number.isSafeInteger(descriptor.size) && descriptor.size >= size
    && resource.parts?.length === 1, `${id} buffer shape`);
  const bytes = resource.parts[0].bytes;
  check(bytes instanceof Uint8Array && bytes.byteLength === descriptor.size, `${id} byte extent`);
  return { resource, bytes, view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
}

function radius(words) {
  const h = [words[3], words[7], words[11]];
  const axes = [words.slice(4, 7), words.slice(8, 11), words.slice(12, 15)];
  if (![...words.slice(0, 3), ...h, ...axes.flat()].every(Number.isFinite)
    || !h.every(v => v >= 1e-6 && v <= 1e5)
    || !axes.every(a => Math.abs(dot(a, a) - 1) <= 0.001)) return 0;
  const unit = axes.map(a => a.map(v => v / Math.sqrt(dot(a, a))));
  if ([dot(unit[0], unit[1]), dot(unit[0], unit[2]), dot(unit[1], unit[2])]
    .some(v => Math.abs(v) > 0.001)) return 0;
  // Gershgorin: sigma_min(normalized row axes) >= sqrt(1 - .002).
  // Twice ||h|| leaves ample room for normalized-axis and slab rounding below.
  return 2 * Math.hypot(...h) + 0.01;
}

/** Feed the returned capture to BOTH replay arms. Only box0 word 21 changes. */
export function prepareBoxBoundCapture(capture) {
  check(capture?.schemaVersion === 1 && capture.kind === 'single-frame-specular-capture'
    && Array.isArray(capture.inputs), 'decoded capture required');
  const boxes = buffer(capture, 'group0:6', BYTES);
  check(boxes.bytes.length === BYTES, '32 x 24-f32 box slots required');
  const uniforms = buffer(capture, 'group0:0', 128);
  const active = uniforms.view.getFloat32(124, true);
  check(Number.isInteger(active) && active >= 0 && active <= SLOTS, 'active box count');
  // Refuse an already annotated capture, including nonzero inactive padding.
  for (let i = 0; i < SLOTS; i++) {
    check(boxes.view.getUint32((i * STRIDE + 21) * 4, true) === 0, 'word 21 must be positive zero');
  }
  const bytes = new Uint8Array(boxes.bytes), view = new DataView(bytes.buffer);
  const rows = [];
  for (let i = 0; i < active; i++) {
    rows.push(Array.from({ length: STRIDE }, (_, j) => boxes.view.getFloat32((i * STRIDE + j) * 4, true)));
  }
  let groupRadius = 0, valid = active > 0;
  for (const row of rows) {
    const r = radius(row);
    const aligned = [4, 8, 12].every(offset => Math.hypot(...row.slice(offset, offset + 3)
      .map((v, j) => v - rows[0][offset + j])) <= 0.001);
    if (!r || !aligned) { valid = false; break; }
    const distance = Math.hypot(...row.slice(0, 3).map((v, j) => v - rows[0][j]));
    groupRadius = Math.max(groupRadius, distance + r);
  }
  // Cover centre translation/rounding as well as the per-box slab envelope.
  groupRadius = valid ? Math.fround(groupRadius * 1.01 + 0.01) : 0;
  if (!(groupRadius > 0 && groupRadius < 1e6)) groupRadius = 0;
  view.setFloat32(21 * 4, groupRadius, true);
  const certified = groupRadius > 0 ? active : 0;
  const resource = { ...boxes.resource, parts: [{ ...boxes.resource.parts[0], bytes }] };
  return { capture: { ...capture, inputs: capture.inputs.map(r => r === boxes.resource ? resource : r) },
    stats: { active, certified, fallback: active - certified, slots: SLOTS, groupRadius } };
}

const BOX_ENTRY = 'fn intersectBox(ro: vec3f, rd: vec3f, b: BoxPrim) -> Hit {\n';
const SCENE_ENTRY = 'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {\n';
const LOOP_ENTRY = '  for (var i = 0; i < boxCount(); i = i + 1) {\n';
const GUARD = `  // Diagnostic single spatial-group bound; uncertain rays keep the full loop.
  var boxBoundGroupMiss = false;
  if (boxCount() > 0) {
    let boxBoundFirst = boxes[0];
    let boxBoundRadius = boxBoundFirst.matTypePad.y;
    let boxBoundP = ro - boxBoundFirst.centerHalfX.xyz;
    let boxBoundDD = dot(rd, rd);
    if (boxBoundRadius > 0.0 && boxBoundRadius < 1.0e6
      && all(abs(ro) < vec3f(1.0e6)) && all(abs(boxBoundFirst.centerHalfX.xyz) < vec3f(1.0e6))
      && all(abs(boxBoundP) < vec3f(1.0e6))
      && boxBoundDD >= 0.25 && boxBoundDD <= 4.0) {
      let boxBoundRawD = vec3f(dot(rd, boxBoundFirst.axisXHalfY.xyz),
        dot(rd, boxBoundFirst.axisYHalfZ.xyz), dot(rd, boxBoundFirst.axisZReflectivity.xyz));
      // Alignment error <= .001*|rd|, so every box raw divisor exceeds .125.
      let boxBoundThreshold = 0.126 * max(1.0, sqrt(boxBoundDD));
      if (all(abs(boxBoundRawD) > vec3f(boxBoundThreshold))) {
        let boxBoundQ = boxBoundP - rd * (dot(boxBoundP, rd) / boxBoundDD);
        let boxBoundPad = 0.01 * length(boxBoundP) + 0.01;
        boxBoundGroupMiss = length(boxBoundQ) > boxBoundRadius + boxBoundPad;
      }
    }
  }
`;

function codeOnly(source) {
  let code = '', block = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const pair = source.slice(i, i + 2);
    if (!line && pair === '/*') { block++; code += '  '; i++; }
    else if (block && pair === '*/') { block--; code += '  '; i++; }
    else if (!block && !line && pair === '//') { line = true; code += '  '; i++; }
    else {
      code += block || line ? (source[i] === '\n' ? '\n' : ' ') : source[i];
      if (source[i] === '\n') line = false;
    }
  }
  check(block === 0, 'unterminated source comment');
  return code;
}

function functionRange(source, code, name, entry) {
  const declarations = [...code.matchAll(new RegExp(`\\bfn\\s+${name}\\s*\\(`, 'g'))];
  const start = declarations[0]?.index;
  check(declarations.length === 1 && source.startsWith(entry, start), `canonical ${name} entry required`);
  let nesting = 0;
  for (const c of code.slice(0, start)) {
    if (c === '{') nesting++;
    if (c === '}') nesting--;
    check(nesting >= 0, 'unbalanced source prefix');
  }
  check(nesting === 0, `${name} must be top level`);
  let end = start + entry.length, depth = 1;
  while (depth && end < source.length) {
    if (code[end] === '{') depth++;
    if (code[end] === '}') depth--;
    end++;
  }
  check(depth === 0, `unterminated ${name}`);
  return { start, end, text: source.slice(start, end) };
}

function pinned(text, length, expected) {
  let hash = 2166136261;
  for (const c of text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  check(text.length === length && hash === expected, 'canonical box function/loop drift');
}

/** Wrap only the complete canonical box loop. intersectBox remains byte-identical. */
export function boxBoundsExpand(source) {
  if (typeof source !== 'string') throw TypeError('Box bounds source must be a string');
  check(!source.includes('boxBound'), 'already transformed or local name collision');
  const code = codeOnly(source);
  pinned(functionRange(source, code, 'intersectBox', BOX_ENTRY).text, 1798, 0xef771c6d);
  const scene = functionRange(source, code, 'traceOpaqueSceneResult', SCENE_ENTRY);
  check(scene.text.split(LOOP_ENTRY).length === 2, 'unique canonical box loop required');
  const start = scene.start + scene.text.indexOf(LOOP_ENTRY);
  let end = start + LOOP_ENTRY.length, depth = 1;
  while (depth && end < scene.end) {
    if (code[end] === '{') depth++;
    if (code[end] === '}') depth--;
    end++;
  }
  check(depth === 0, 'unterminated box loop');
  const loop = source.slice(start, end);
  pinned(loop, 293, 0xaa7b9657);
  // Each admitted normalized divisor >.124 gives |t|<9*(|p_i|+|h_i|).
  // The prior bounded f32 reconstruction allowance <.002*(|p_i|+|h_i|)
  // is covered by 2*||h_i||, 1% group-radius inflation (centre offsets),
  // and the runtime 1% |p_0| pad. This is not GPU validation.
  return source.slice(0, start) + GUARD + '  if (!boxBoundGroupMiss) {\n'
    + loop + '\n  }' + source.slice(end);
}
