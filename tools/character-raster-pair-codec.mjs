const FORMAT = 'air-character-raster-pair-le-v1';
const MAX_LENGTH = 4 * 1024 * 1024;
const MAX_BYTES = 256 * 1024 * 1024;
const THRESHOLD = 1024;
const fail = message => { throw new Error(`Invalid character raster codec: ${message}`); };
const sequence = value => Array.isArray(value) || value instanceof Float32Array || value instanceof Uint32Array || value instanceof Uint16Array;

function length(value, max = MAX_LENGTH) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) fail('array length');
  return value;
}

function numbers(value, size, type) {
  if (!sequence(value) || value.length !== size) fail('array shape');
  for (const n of value) {
    if (!Number.isFinite(n)) fail('nonfinite number');
    if (type === 'u32' && (!Number.isInteger(n) || n < 0 || n > 0xffffffff)) fail('u32 value');
    if (type === 'f32' && !Object.is(Math.fround(n), n)) fail('non-f32 value');
  }
}

function base64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

function readBase64(text, size) {
  const padding = (3 - size % 3) % 3;
  if (typeof text !== 'string' || text.length !== 4 * Math.ceil(size / 3)
    || (padding && !text.endsWith('='.repeat(padding)))
    || /[^A-Za-z0-9+/]/.test(text.slice(0, text.length - padding))) fail('base64');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  if ((text.endsWith('==') && (alphabet.indexOf(text.at(-3)) & 15))
    || (text.endsWith('=') && !text.endsWith('==') && (alphabet.indexOf(text.at(-2)) & 3))) fail('base64 padding bits');
  const binary = atob(text);
  if (binary.length !== size) fail('base64 byte length');
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

function transform(input, decoding) {
  if (!input || (decoding && input.format !== FORMAT)) fail('format');
  const count = length(input.source?.skinData?.vertexCount, Math.floor(MAX_LENGTH / 4));
  const boneCount = length(input.source?.boneCount, 4096);
  const indexCount = length(input.mesh?.indexCount);
  if (input.mesh?.vertexCount !== count || input.mesh.staticUvs !== true || indexCount % 3) fail('mesh schema');
  if (!Array.isArray(input.cases) || input.cases.length < 1 || input.cases.length > 64) fail('cases');
  const totalBytes = ((18 + input.cases.length * 6) * count + indexCount) * 4
    + input.cases.length * (boneCount * 16 + 48) * 8;
  if (totalBytes > MAX_BYTES) fail('decoded size budget');
  const textures = input.textures;
  if (!textures || ['color', 'normal', 'metallic', 'roughness'].some(key => typeof textures[key] !== 'string'
    || !textures[key].length || textures[key].length > 4096) || typeof textures.flipY !== 'boolean') fail('textures');
  let used = 0;
  function reserve(size, bytes = 4) {
    length(size);
    used += size * bytes;
    if (used > MAX_BYTES) fail('decoded size budget');
  }
  function stream(value, size, type) {
    reserve(size);
    let values = value;
    if (decoding && size > THRESHOLD) {
      if (!value || value.type !== type || value.length !== size || value.endian !== 'little') fail('packed array schema');
      const bytes = readBase64(value.base64, size * 4);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      values = type === 'u32' ? new Uint32Array(size) : new Float32Array(size);
      for (let i = 0; i < size; i++) values[i] = type === 'u32' ? view.getUint32(i * 4, true) : view.getFloat32(i * 4, true);
    }
    numbers(values, size, type);
    if (decoding) return type === 'u32' ? Uint32Array.from(values) : Float32Array.from(values);
    if (size <= THRESHOLD) return Array.from(values);
    const bytes = new Uint8Array(size * 4), view = new DataView(bytes.buffer);
    for (let i = 0; i < size; i++) {
      if (type === 'u32') view.setUint32(i * 4, values[i], true);
      else view.setFloat32(i * 4, values[i], true);
    }
    return { type, length: size, endian: 'little', base64: base64(bytes) };
  }
  function matrix(value, size = 16) {
    reserve(size, 8);
    numbers(value, size);
    return Array.from(value);
  }
  const skinData = { vertexCount: count };
  for (const [key, components, type] of [['bindPositions', 3, 'f32'], ['bindNormals', 3, 'f32'],
    ['skinIndices', 4, 'u32'], ['skinWeights', 4, 'f32']]) {
    skinData[key] = stream(input.source.skinData[key], count * components, type);
  }
  const source = { boneCount, uvs: stream(input.source.uvs, count * 2, 'f32'), skinData };
  const mesh = { vertexCount: count, indexCount, indices: stream(input.mesh.indices, indexCount, 'u32'),
    uvs: stream(input.mesh.uvs, count * 2, 'f32'), staticUvs: true };
  const cases = input.cases.map((entry, i) => {
    if (!entry || typeof entry.name !== 'string' || !entry.name.length || entry.name.length > 256) fail('case name');
    const previousCase = Math.max(0, i - 1);
    if (decoding) {
      if (entry.previousCase !== previousCase || 'previousPositions' in entry || 'previousModelMatrix' in entry) fail('previous reference');
    } else {
      const previous = input.cases[previousCase];
      numbers(entry.previousPositions, count * 3, 'f32');
      numbers(entry.previousModelMatrix, 16);
      if (!entry.previousPositions.every((n, j) => n === previous.positions[j])
        || !entry.previousModelMatrix.every((n, j) => n === previous.modelMatrix[j])) fail('previous correspondence');
    }
    return { name: entry.name, positions: stream(entry.positions, count * 3, 'f32'),
      normals: stream(entry.normals, count * 3, 'f32'),
      pose: { boneMatrices: matrix(entry.pose?.boneMatrices, boneCount * 16),
        bindMatrixInverse: matrix(entry.pose?.bindMatrixInverse), matrixWorld: matrix(entry.pose?.matrixWorld) },
      modelMatrix: matrix(entry.modelMatrix), previousCase };
  });
  // Validate ranges on original streams when encoding, decoded streams otherwise.
  const checked = decoding ? { source, mesh } : input;
  if (!checked.source.skinData.skinIndices.every(n => n < boneCount)
    || !checked.mesh.indices.every(n => n < count)
    || !checked.mesh.uvs.every((n, i) => n === checked.source.uvs[i])) fail('index range/UV correspondence');
  if (decoding) {
    for (const entry of cases) {
      const previous = cases[entry.previousCase];
      entry.previousPositions = previous.positions;
      entry.previousModelMatrix = previous.modelMatrix;
      delete entry.previousCase;
    }
  }
  return { ...(decoding ? {} : { format: FORMAT }), source, mesh, cases,
    textures: { color: textures.color, normal: textures.normal, metallic: textures.metallic,
      roughness: textures.roughness, flipY: textures.flipY } };
}

export function encodeCharacterRasterPairFixture(fixture) {
  return transform(fixture, false);
}

export function decodeCharacterRasterPairFixture(packed) {
  return transform(packed, true);
}
