const DEFAULT_BOUNDS = { lo: [-.348, -.787, 2.814], hi: [.352, .956, 3.198] };
const FIELDS = {
  Hit: 't:f32 normal:vec3f color:vec3f reflectivity:f32 roughness:f32 emission:f32 isGravityBody:f32 isCharacter:f32 isRing:f32 isWater:f32 uv:vec2f sphereId:f32',
  SpecularStageBase: 'applyReflection:f32 reflectionFade:f32 mixFactor:f32 useShaded:f32 camPos:vec3f rd:vec3f reflOrigin:vec3f reflDir:vec3f primaryHit:Hit baseColor:vec3f',
  SpecularContinuationLeaf: 'ro:vec3f rd:vec3f hit:Hit useShaded:f32 useApprox:f32 inWater:f32 waterPath:f32 status:f32 color:vec3f weight:f32',
  SpecularCompactPixel: 'isSpecular:f32 usePassThrough:f32 atmosphereDist:f32 pad:f32 base:SpecularStageBase leaf:SpecularContinuationLeaf',
};

function check(ok, message) {
  if (!ok) throw new TypeError(message);
}

function finite(value, name) {
  check(typeof value === 'number' && Number.isFinite(value) && Number.isFinite(Math.fround(value)), `${name} must be finite f32`);
  return value;
}

function options(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected options object');
  check(Object.keys(value).every(key => keys.includes(key)), 'Unknown option');
}

function recordOffsets(manifest) {
  check(manifest?.recordType === 'SpecularCompactPixel' && manifest.bytesPerPixel === 384, 'Expected 384-byte SpecularCompactPixel manifest');
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 }, vec3f: { size: 12, alignment: 16 } };
  const round = (n, a) => Math.ceil(n / a) * a;
  for (const [name, fields] of Object.entries(FIELDS)) {
    const actual = manifest.layouts?.[name], expected = fields.split(' ');
    check(actual && Array.isArray(actual.members) && actual.members.length === expected.length, `Invalid ${name} layout`);
    let end = 0, alignment = 1;
    expected.forEach((field, i) => {
      const [memberName, type] = field.split(':'), t = types[type], member = actual.members[i];
      const offset = round(end, t.alignment);
      check(member?.name === memberName && member.type === type && member.offset === offset
        && member.size === t.size && member.alignment === t.alignment, `Invalid ${name}.${memberName} layout/type`);
      end = offset + t.size;
      alignment = Math.max(alignment, t.alignment);
    });
    const size = round(end, alignment);
    check(actual.stride === size && actual.size === size && actual.alignment === alignment, `Invalid ${name} stride/alignment`);
    types[name] = { size, alignment };
  }
  const offsets = {};
  const walk = (type, prefix = '', start = 0) => {
    for (const member of manifest.layouts[type].members) {
      const path = prefix + member.name, offset = start + member.offset;
      if (FIELDS[member.type]) walk(member.type, path + '.', offset);
      else offsets[path] = offset;
    }
  };
  walk('SpecularCompactPixel');
  return offsets;
}

/** Pure CPU fixture: actual compact ABI, synthetic ground receivers, no world geometry. */
export function createSpecularCharacterShadowInputs(args = {}) {
  options(args, ['manifest', 'width', 'height', 'bounds']);
  const { manifest, width = 16, height = 16, bounds = DEFAULT_BOUNDS } = args;
  for (const [name, value] of Object.entries({ width, height })) {
    check(Number.isSafeInteger(value) && value > 0 && value <= 128, `${name} must be an integer 1..128`);
  }
  check(Number.isSafeInteger(width * height * 384), 'Receiver allocation too large');
  options(bounds, ['lo', 'hi']);
  for (const key of ['lo', 'hi']) {
    check((Array.isArray(bounds[key]) || ArrayBuffer.isView(bounds[key])) && bounds[key].length === 3, `Invalid bounds.${key}`);
    for (const value of bounds[key]) finite(value, `bounds.${key}`);
  }
  check(bounds.lo.every((v, i) => v < bounds.hi[i]), 'Bounds require lo < hi on each axis');
  const lo = Array.from(bounds.lo), hi = Array.from(bounds.hi);
  const center = lo.map((v, i) => v / 2 + hi[i] / 2), receiverY = lo[1] - .06;
  const offsets = recordOffsets(manifest), records = new Float32Array(width * height * 96);
  const set = (pixel, path, value) => {
    const at = pixel * 96 + offsets[path] / 4;
    if (Array.isArray(value)) records.set(value, at);
    else records[at] = value;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    const pos = [center[0] + ((x + .5) / width * 2 - 1) * 1.2, receiverY,
      center[2] + ((y + .5) / height * 2 - 1) * 1.2];
    for (const path of ['isSpecular', 'base.applyReflection', 'base.reflectionFade', 'base.mixFactor',
      'base.useShaded', 'leaf.useShaded', 'leaf.weight', 'leaf.hit.t']) set(p, path, 1);
    set(p, 'leaf.ro', [pos[0], pos[1] + 1, pos[2]]);
    set(p, 'leaf.rd', [0, -1, 0]);
    set(p, 'leaf.hit.normal', [0, 1, 0]);
    set(p, 'leaf.hit.color', [.6, .65, .7]);
  }
  const uniforms = new Float32Array(124);
  uniforms.set([width, height]);
  uniforms[7] = 60; uniforms[11] = 1;
  uniforms[13] = 1; uniforms[18] = 1; uniforms[21] = 1;
  uniforms.set([center[0], hi[1] + 1.5, center[2], 25], 32);
  uniforms.set([1, 1, 1], 36); uniforms.set([0, 1, 0], 40);
  uniforms.set([0, 0, 1], 72); uniforms.set([1, 0, 0], 76); uniforms.set([0, 1, 0], 80);
  uniforms[90] = 8; uniforms[91] = .12;
  uniforms.set([0, -1, 0, -.5], 92);
  const lineLights = new Float32Array(8 * 12);
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4, c = Math.cos(angle), s = Math.sin(angle);
    const x = center[0] + c, z = center[2] + s, y = hi[1] + 1 + i / 7;
    lineLights.set([x + .8 * s, y, z - .8 * c, .12,
      x - .8 * s, y, z + .8 * c, 10, .7, .8, 1, 0], i * 12);
  }
  check([records, uniforms, lineLights].every(a => a.every(Number.isFinite)), 'Fixture exceeds finite f32 range');
  return { records, uniforms, lineLights,
    metadata: { width, height, recordStride: 384, offsets, bounds: { lo, hi }, center,
      receiverY, receiverHalfExtent: 1.2, gridSampling: 'pixel-centers', worldGeometry: false } };
}

/** Return only a detached uniform snapshot; records and emitter geometry are immutable inputs. */
export function applyCharacterShadowState(inputs, args = {}) {
  options(args, ['mode', 'lineCount', 'headlampIntensity', 'posePacket', 'character']);
  check(inputs?.uniforms instanceof Float32Array && inputs.uniforms.length === 124
    && inputs.uniforms.every(Number.isFinite), 'Expected finite Float32Array(124) uniforms');
  const { mode = inputs.uniforms[14], lineCount = inputs.uniforms[90],
    headlampIntensity = inputs.uniforms[35], posePacket, character = true } = args;
  check(typeof character === 'boolean', 'character must be boolean');
  check(finite(mode, 'mode') >= 0, 'mode must be nonnegative');
  check(Number.isInteger(lineCount) && lineCount >= 0 && lineCount <= 8, 'lineCount must be integer 0..8');
  check(finite(headlampIntensity, 'headlampIntensity') >= 0, 'headlampIntensity must be nonnegative');
  const uniforms = new Float32Array(inputs.uniforms);
  uniforms[14] = mode; uniforms[90] = lineCount; uniforms[35] = headlampIntensity;
  if (posePacket !== undefined) {
    for (const key of ['nodeCount', 'triangleOffset']) {
      const value = posePacket?.[key];
      check(Number.isSafeInteger(value) && value > 0 && value <= 0xffffff, `Invalid posePacket.${key}`);
    }
    uniforms[98] = -posePacket.nodeCount; uniforms[99] = posePacket.triangleOffset;
  }
  if (!character) {
    uniforms[98] = 0; uniforms[99] = 0; uniforms[87] = 0; uniforms[88] = 0;
  }
  return uniforms;
}
