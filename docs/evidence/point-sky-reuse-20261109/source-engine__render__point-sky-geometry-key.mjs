// Exact CPU identity only. This does not own GPU resources or certify their lifetime.
const programs = new WeakMap();
const identities = new WeakMap();
const fields = new Map([['camPosFov', 4], ['bodyCenterRadius', 56], ['characterParams', 88]]);
const sceneRoles = new Map([[0, ['scene', 'u', 'uniform', 'FrameUniforms']],
  [16, ['terrain', 'terrainPatch', 'storage,read', 'array<f32>']],
  [18, ['relief', 'globalRelief', 'storage,read', 'array<f32>']]]);
const fail = message => { throw TypeError(`Point sky geometry: ${message}`); };

function record(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    fail('plain data object required');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || !allowed.includes(key) || !('value' in descriptors[key]))
      fail('unknown property or accessor');
  }
  for (const key of required) if (!Object.hasOwn(descriptors, key)) fail(`missing ${key}`);
  return Object.fromEntries(Object.entries(descriptors).map(([key, d]) => [key, d.value]));
}

// Inspect descriptors, never property values through potentially user-defined getters.
function dataTree(value, frozen = false, seen = new Set()) {
  if (value === null || ['string', 'boolean', 'undefined'].includes(typeof value)) return;
  if (typeof value === 'number') { if (!Number.isFinite(value)) fail('nonfinite data'); return; }
  if (typeof value !== 'object' || seen.has(value)) fail('invalid or cyclic data');
  const array = Array.isArray(value);
  if (array && Object.getPrototypeOf(value) !== Array.prototype) fail('plain array required');
  if (!array && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('plain data required');
  if (frozen && !Object.isFrozen(value)) fail('immutable epoch required');
  const ds = Object.getOwnPropertyDescriptors(value);
  if (array) {
    const n = ds.length.value;
    if (Reflect.ownKeys(ds).length !== n + 1) fail('dense array required');
    for (let i = 0; i < n; i++) if (!Object.hasOwn(ds, i)) fail('dense array required');
  }
  seen.add(value);
  for (const key of Reflect.ownKeys(ds)) {
    if (typeof key !== 'string' || !('value' in ds[key])) fail('data properties required');
    dataTree(ds[key].value, frozen, seen);
  }
  seen.delete(value);
}

function maskComments(source) {
  let out = '', depth = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (line) {
      if (c === '\n' || c === '\r') { line = false; out += c; } else out += ' ';
    } else if (depth) {
      if (c === '/' && next === '*') { depth++; out += '  '; i++; }
      else if (c === '*' && next === '/') { depth--; out += '  '; i++; }
      else out += c === '\n' || c === '\r' ? c : ' ';
    } else if (c === '/' && next === '/') { line = true; out += '  '; i++; }
    else if (c === '/' && next === '*') { depth = 1; out += '  '; i++; }
    else out += c;
  }
  if (depth) fail('unclosed comment');
  return out;
}

function validateStage(input, id, masker) {
  dataTree(input);
  const s = record(input, ['id', 'code', 'entryPoint', 'resources', 'bindGroups', 'manifest'],
    ['id', 'code', 'entryPoint', 'resources', 'bindGroups']);
  if (s.id !== id || typeof s.code !== 'string' || !s.code.trim() || typeof s.entryPoint !== 'string'
    || !/^[A-Za-z_]\w*$/.test(s.entryPoint)) fail('actual named stage required');
  const masked = maskComments(s.code);
  if (masker(s.code) !== masked) fail('comment masker drift');
  if (!new RegExp(`\\bfn\\s+${s.entryPoint}\\s*\\(`).test(masked)) fail('entry point missing');
  const declarations = [...masked.matchAll(/@group\s*\(\s*(\d+)\s*\)\s*@binding\s*\(\s*(\d+)\s*\)\s*var(?:\s*<([^;{}]+)>)?\s+(\w+)\s*:\s*([^;{}]+);/g)];
  if (declarations.length !== (masked.match(/@group\b/g) || []).length
    || declarations.length !== (masked.match(/@binding\b/g) || []).length) fail('unsupported binding declaration');
  const roles = record(s.resources, Object.keys(s.resources));
  const bindings = new Set();
  let uses = masked;
  for (const d of [...declarations].reverse()) uses = uses.slice(0, d.index) + ' '.repeat(d[0].length) + uses.slice(d.index + d[0].length);
  for (const d of declarations) {
    const [, g, b, access = '', name, type] = d, key = `${Number(g)}:${Number(b)}`;
    if (bindings.has(key) || !Object.hasOwn(roles, key)) fail('resource mapping mismatch');
    bindings.add(key);
    if (Number(g) !== 0) continue;
    const expected = sceneRoles.get(Number(b));
    if (!expected || roles[key] !== expected[0] || name !== expected[1]
      || access.replace(/\s/g, '') !== expected[2] || type.replace(/\s/g, '') !== expected[3])
      fail('unsupported G0 mapping/read');
  }
  if (!bindings.has('0:0') || Object.keys(roles).some(key => !bindings.has(key))) fail('resource mapping mismatch');
  if (!Array.isArray(s.bindGroups) || s.bindGroups.length !== 4) fail('four bind groups required');
  const layoutKeys = new Set();
  s.bindGroups.forEach((group, g) => {
    const { entries } = record(group, ['entries']);
    if (!Array.isArray(entries)) fail('layout entries required');
    for (const entry of entries) {
      const key = `${g}:${entry.binding}`;
      if (!Number.isInteger(entry.binding) || layoutKeys.has(key) || !bindings.has(key)) fail('layout mapping mismatch');
      layoutKeys.add(key);
      if (g === 0 && entry.buffer?.type !== (entry.binding === 0 ? 'uniform' : 'read-only-storage'))
        fail('G0 read-only layout required');
    }
  });
  if (layoutKeys.size !== bindings.size) fail('layout mapping mismatch');
  // Canonical triangle helpers use a local barycentric `let u`. Its initializer
  // still sees the outer scope; shadowing begins only after that declaration.
  const tokens = [...uses.matchAll(/\b[A-Za-z_]\w*\b|[{};.]/g)];
  const scopes = [false];
  let pendingLocal = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i][0];
    if (token === '{') scopes.push(false);
    else if (token === '}') { if (scopes.length === 1) fail('unbalanced source'); scopes.pop(); }
    else if (token === ';' && pendingLocal) { scopes[scopes.length - 1] = true; pendingLocal = false; }
    else if (token === 'u') {
      if (['let', 'const'].includes(tokens[i - 1]?.[0])) { pendingLocal = true; continue; }
      if (scopes.some(Boolean)) continue;
      const field = /^\s*\.\s*([A-Za-z_]\w*)/.exec(uses.slice(tokens[i].index + 1));
      if (!field || !fields.has(field[1])) fail('unsupported uniform read or whole-u alias');
    }
  }
  if (scopes.length !== 1 || pendingLocal) fail('unbalanced source');
  const structs = [...masked.matchAll(/\bstruct\s+FrameUniforms\s*\{([^}]+)\}/g)];
  if (structs.length !== 1) fail('FrameUniforms layout required');
  const members = structs[0][1].split(',').map(x => x.trim()).filter(Boolean);
  if (members.some(x => !/^\w+\s*:\s*vec4f$/.test(x))) fail('unsupported frame layout');
  for (const [name, word] of fields) if (!new RegExp(`^${name}\\s*:`).test(members[word / 4] || ''))
    fail('frame field offset drift');
  return s.code;
}

/** Accept actual pruned graph stages, not canonical unpruned transport source.
 * The returned frozen empty token privately retains exact source strings.
 */
export function createPointSkyGeometryProgram(input) {
  const { firstGather, firstRoot, maskStageComments } = record(input,
    ['firstGather', 'firstRoot', 'maskStageComments']);
  if (typeof maskStageComments !== 'function') fail('comment masker required');
  const sources = Object.freeze([validateStage(firstGather, 'firstGather', maskStageComments),
    validateStage(firstRoot, 'firstRoot', maskStageComments)]);
  const token = Object.freeze(Object.create(null));
  programs.set(token, sources);
  return token;
}

const typedPrototype = Object.getPrototypeOf(Float32Array.prototype);
const typedGet = name => Object.getOwnPropertyDescriptor(typedPrototype, name).get;
const getLength = typedGet('length'), getBuffer = typedGet('buffer'), getOffset = typedGet('byteOffset');
const getTag = Object.getOwnPropertyDescriptor(typedPrototype, Symbol.toStringTag).get;
const getResizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get;
function snapshot(value, tag, length) {
  if (!ArrayBuffer.isView(value) || getTag.call(value) !== tag || getLength.call(value) !== length)
    fail(`${tag}${length} required`);
  const ds = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(ds).length !== length || Object.values(ds).some(d => !('value' in d)))
    fail('unadorned typed array required');
  const buffer = getBuffer.call(value);
  if (Object.getPrototypeOf(buffer) !== ArrayBuffer.prototype || (getResizable && getResizable.call(buffer)))
    fail('fixed nonshared buffer required');
  const bytes = tag === 'Float32Array' ? 4 : 8;
  const copy = new Uint8Array(length * bytes);
  copy.set(new Uint8Array(buffer, getOffset.call(value), copy.length));
  const floats = tag === 'Float32Array' ? new Float32Array(copy.buffer) : new Float64Array(copy.buffer);
  if (floats.some(x => !Number.isFinite(x))) fail('finite values required');
  return new Uint32Array(copy.buffer);
}

/** Units: render-relative metres, F64 world render origin, integer table size.
 * Mutable numeric inputs are snapshotted; epochs must be immutable host tokens.
 */
export function describePointSkyGeometry(input) {
  const { program, frame, config, renderOrigin, resolution, terrainEpoch, reliefEpoch } = record(input,
    ['program', 'frame', 'config', 'renderOrigin', 'resolution', 'terrainEpoch', 'reliefEpoch']);
  if (!programs.has(program)) fail('branded program required');
  for (const epoch of [terrainEpoch, reliefEpoch]) {
    if (!epoch || typeof epoch !== 'object' || Array.isArray(epoch)) fail('opaque epoch object required');
    dataTree(epoch, true);
  }
  dataTree(resolution);
  if (!Array.isArray(resolution) || resolution.length !== 2) fail('resolution pair required');
  const [w, h] = resolution;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 2 || w > 65536 || h > 65536
    || w * h > 65536) fail('bounded resolution required');
  const f = snapshot(frame, 'Float32Array', 128);
  const words = Object.freeze([...fields.values()].flatMap(start => Array.from(f.slice(start, start + 4)))
    .concat(Array.from(snapshot(config, 'Float32Array', 16)), Array.from(snapshot(renderOrigin, 'Float64Array', 3)), [w, h]));
  const token = Object.freeze(Object.create(null));
  identities.set(token, { program, terrainEpoch, reliefEpoch, words });
  return token;
}

/** Invalid/forged identities fail closed, including two identical forged objects. */
export function samePointSkyGeometry(a, b) {
  const x = identities.get(a), y = identities.get(b);
  return !!x && !!y && x.program === y.program && x.terrainEpoch === y.terrainEpoch
    && x.reliefEpoch === y.reliefEpoch && x.words.every((word, i) => word === y.words[i]);
}
