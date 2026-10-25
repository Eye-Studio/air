/**
 * Derive native scene buffer ABI constants from shared WGSL struct declarations.
 * Fail-closed: only FrameUniforms / Sphere / BoxPrim / LineLightPrim, only vec4f members.
 */

const REQUIRED_STRUCTS = Object.freeze([
  'FrameUniforms',
  'Sphere',
  'BoxPrim',
  'LineLightPrim',
]);

const STRUCT_MODULE = Object.freeze({
  FrameUniforms: 'frame_uniforms',
  Sphere: 'sphere',
  BoxPrim: 'box_prim',
  LineLightPrim: 'line_light_prim',
});

const VEC4F_BYTES = 16;
const FLOAT_BYTES = 4;
const SUPPORTED_TYPE = 'vec4f';

function stripComments(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    if (source[i] === '/' && source[i + 1] === '/') {
      out += ' ';
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (source[i] === '/' && source[i + 1] === '*') {
      out += ' ';
      i += 2;
      let depth = 1;
      while (i < source.length && depth > 0) {
        if (source[i] === '/' && source[i + 1] === '*') { depth++; i += 2; }
        else if (source[i] === '*' && source[i + 1] === '/') { depth--; i += 2; }
        else { i++; }
      }
      if (depth) throw new Error('Unterminated block comment in WGSL ABI source');
      continue;
    }
    out += source[i];
    i += 1;
  }
  return out;
}

function camelToUpperSnake(name) {
  return name
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toUpperCase();
}

function parseStructBody(body, structName) {
  const members = [];
  const seen = new Set();
  const parts = body.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z_][A-Za-z0-9_<>,\s]*)$/.exec(part);
    if (!match) {
      throw new Error(`Unsupported member syntax in ${structName}: ${part}`);
    }
    const name = match[1];
    const type = match[2].replace(/\s+/g, '');
    if (seen.has(name)) {
      throw new Error(`Duplicate member ${name} in struct ${structName}`);
    }
    seen.add(name);
    if (type !== SUPPORTED_TYPE) {
      throw new Error(`Unsupported member type ${type} in ${structName}.${name} (only vec4f permitted)`);
    }
    members.push({ name, type });
  }
  if (members.length === 0) {
    throw new Error(`Struct ${structName} has no members`);
  }
  return members;
}

function layoutMembers(rawMembers) {
  const members = [];
  let offsetBytes = 0;
  for (const { name, type } of rawMembers) {
    members.push({ name, type, offsetBytes });
    offsetBytes += VEC4F_BYTES;
  }
  return {
    sizeBytes: offsetBytes,
    strideBytes: offsetBytes,
    members,
  };
}

function findStructDeclarations(wgsl) {
  const cleaned = stripComments(String(wgsl ?? ''));
  const re = /\bstruct\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([^{}]*)\}/g;
  const found = new Map();
  let match;
  while ((match = re.exec(cleaned)) !== null) {
    const name = match[1];
    if (!REQUIRED_STRUCTS.includes(name)) continue;
    if (found.has(name)) {
      throw new Error(`Duplicate struct declaration: ${name}`);
    }
    found.set(name, match[2]);
  }
  return found;
}

/**
 * @param {string} wgsl
 * @returns {{ structs: Record<string, { sizeBytes: number, strideBytes: number, members: Array<{ name: string, type: string, offsetBytes: number }> }> }}
 */
export function deriveSceneAbi(wgsl) {
  if (typeof wgsl !== 'string' || !wgsl.trim()) throw new TypeError('WGSL ABI source must be a nonempty string');
  const found = findStructDeclarations(wgsl);
  const structs = {};
  for (const name of REQUIRED_STRUCTS) {
    if (!found.has(name)) {
      throw new Error(`Missing required struct declaration: ${name}`);
    }
    const rawMembers = parseStructBody(found.get(name), name);
    structs[name] = layoutMembers(rawMembers);
  }
  return { structs };
}

/**
 * @param {{ structs: Record<string, { sizeBytes: number, strideBytes: number, members: Array<{ name: string, type: string, offsetBytes: number }> }> }} abi
 * @returns {string}
 */
export function emitSceneAbiRust(abi) {
  if (!abi?.structs) throw new Error('emitSceneAbiRust requires deriveSceneAbi output');
  const lines = ['// Generated from shared WGSL.', ''];
  for (const name of REQUIRED_STRUCTS) {
    const layout = abi.structs[name];
    if (!layout) throw new Error(`Missing ABI struct: ${name}`);
    if (!Array.isArray(layout.members) || !layout.members.length
      || layout.sizeBytes !== layout.members.length * VEC4F_BYTES || layout.strideBytes !== layout.sizeBytes
      || layout.members.some((m, i) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(m.name)
        || m.type !== SUPPORTED_TYPE || m.offsetBytes !== i * VEC4F_BYTES)) {
      throw new Error(`Invalid derived ABI layout: ${name}`);
    }
    const symbols = layout.members.map(m => camelToUpperSnake(m.name));
    if (new Set(symbols).size !== symbols.length
      || symbols.some(symbol => ['SIZE_BYTES', 'STRIDE_BYTES', 'FLOATS'].includes(symbol))) {
      throw new Error(`ABI Rust symbol collision: ${name}`);
    }
    const mod = STRUCT_MODULE[name];
    lines.push(`pub mod ${mod} {`);
    lines.push(`    pub const SIZE_BYTES: usize = ${layout.sizeBytes};`);
    lines.push(`    pub const STRIDE_BYTES: usize = ${layout.strideBytes};`);
    lines.push(`    pub const FLOATS: usize = ${layout.sizeBytes / FLOAT_BYTES};`);
    for (const member of layout.members) {
      const constName = camelToUpperSnake(member.name);
      lines.push(`    pub const ${constName}: usize = ${member.offsetBytes / FLOAT_BYTES};`);
    }
    lines.push('}');
    lines.push('');
  }
  return `${lines.join('\n')}`;
}
