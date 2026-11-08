/**
 * Local upper-hemisphere sky RADIANCE, never irradiance or visibility.
 * Contract: size.x >= 1, size.y >= 2; finite unit directions and an orthonormal
 * east/up/north frame. Texels are nodes, not cell centers. All zenith texels
 * describe the same direction and must contain identical radiance.
 * Negative dot(direction, up) is outside the representation: sampling returns
 * zero, NOT a physical sky value. General-direction callers MUST branch to
 * their exact atmosphere fallback for that domain. No runtime activation here.
 */
export function createDiffuseSkyFieldWGSL() {
  return /* wgsl */ `
// Upper-hemisphere local sky radiance only; no irradiance/visibility encoding.
// Requires size >= vec2u(1u, 2u), unit directions and an orthonormal frame.
// The duplicated zenith nodes must contain identical radiance.
fn diffuseSkyFieldDirection(texel: vec2u, size: vec2u, east: vec3f, up: vec3f, north: vec3f) -> vec3f {
  let phi = 6.283185307179586 * f32(texel.x) / f32(size.x);
  let v = f32(texel.y) / f32(size.y - 1u);
  let mu = v * v;
  let radial = sqrt(max(0.0, 1.0 - mu * mu));
  return east * (cos(phi) * radial) + north * (sin(phi) * radial) + up * mu;
}

// mu < 0 returns a domain-rejection sentinel, not sky radiance. Callers that
// accept general directions MUST use their exact atmosphere fallback there.
fn diffuseSkyFieldSample(field: texture_2d<f32>, direction: vec3f, east: vec3f, up: vec3f, north: vec3f) -> vec3f {
  let mu = dot(direction, up);
  if (mu < 0.0) { return vec3f(0.0); }
  let size = textureDimensions(field, 0);
  let e = dot(direction, east);
  let n = dot(direction, north);
  var phi = 0.0;
  // Avoid undefined atan2(0, 0) at the pole; choose its canonical x=0 node.
  if (e != 0.0 || n != 0.0) { phi = atan2(n, e); }
  let turns = phi / 6.283185307179586;
  let x = fract(turns) * f32(size.x);
  let y = sqrt(clamp(mu, 0.0, 1.0)) * f32(size.y - 1u);
  let xFloor = floor(x);
  let x0 = u32(xFloor) % size.x;
  let x1 = (x0 + 1u) % size.x;
  let y0 = min(u32(floor(y)), size.y - 1u);
  let y1 = min(y0 + 1u, size.y - 1u);
  let a = textureLoad(field, vec2i(i32(x0), i32(y0)), 0).rgb;
  let b = textureLoad(field, vec2i(i32(x1), i32(y0)), 0).rgb;
  let c = textureLoad(field, vec2i(i32(x0), i32(y1)), 0).rgb;
  let d = textureLoad(field, vec2i(i32(x1), i32(y1)), 0).rgb;
  return mix(mix(a, b, x - xFloor), mix(c, d, x - xFloor), y - f32(y0));
}
`;
}

/** Select the canonical point-atmosphere bake; resource ownership stays with the host. */
export function createDiffuseSkyFieldBakeWGSL({ canonical, selectStageModuleSource } = {}) {
  if (typeof canonical !== 'string' || !canonical.trim()
    || typeof selectStageModuleSource !== 'function') {
    throw TypeError('Canonical WGSL and stage selector required');
  }
  const bake = `struct HouseSkyFieldConfig { origin:vec4f, east:vec4f, up:vec4f, north:vec4f }
@group(1) @binding(13) var<uniform> houseSkyFieldConfig:HouseSkyFieldConfig;
@group(1) @binding(12) var houseSkyFieldWrite:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8) fn bakeHouseSkyField(@builtin(global_invocation_id) id:vec3u){
 let size=textureDimensions(houseSkyFieldWrite);
 if(any(id.xy>=size)){return;}
 let rd=diffuseSkyFieldDirection(id.xy,size,houseSkyFieldConfig.east.xyz,houseSkyFieldConfig.up.xyz,houseSkyFieldConfig.north.xyz);
 textureStore(houseSkyFieldWrite,vec2i(id.xy),vec4f(getDiffuseSkyColorAt(houseSkyFieldConfig.origin.xyz,rd),1.0));
}`;
  let code = selectStageModuleSource(canonical + '\n' + createDiffuseSkyFieldWGSL() + '\n' + bake, 'bakeHouseSkyField');
  if (typeof code !== 'string' || !/fn bakeHouseSkyField\(/.test(code)) {
    throw Error('Bake stage selector returned no bake entry');
  }
  const knownMRT = new Set(['gbufHit0', 'gbufHit1', 'gbufHit2', 'gbufHit3', 'litColor', 'fxScratch', 'fxTemp']);
  for (const [declaration, name] of [...code.matchAll(/^@group\(1\) @binding\(\d+\) var (\w+): texture_storage_2d<[^;]+;\r?\n/gm)]) {
    if (name === 'houseSkyFieldWrite') continue;
    if (!knownMRT.has(name)) throw Error(`Unknown bake MRT: ${name}`);
    if ((code.match(new RegExp('\\b' + name + '\\b', 'g')) ?? []).length !== 1) {
      throw Error(`Referenced bake MRT: ${name}`);
    }
    code = code.replace(declaration, '');
  }
  // Formatting or resource-contract changes must not silently escape pruning.
  for (const match of code.matchAll(/@group\s*\(\s*1\s*\)\s*@binding\s*\(\s*(\d+)\s*\)\s*([^;]+);/g)) {
    const expected = match[1] === '12'
      ? 'var houseSkyFieldWrite:texture_storage_2d<rgba32float,write>'
      : match[1] === '13' ? 'var<uniform> houseSkyFieldConfig:HouseSkyFieldConfig' : null;
    if (match[2].trim() !== expected) throw Error(`Unexpected bake group1 binding: ${match[1]}`);
  }
  return code;
}

/** Explicit opt-in local-radiance consumer; every unsupported domain stays exact. */
export function createDiffuseSkyFieldConsumerWGSL({ canonical, selectStageModuleSource, entryPoint = 'indirectMain' } = {}) {
  if (typeof canonical !== 'string' || !canonical.trim()
    || typeof selectStageModuleSource !== 'function'
    || typeof entryPoint !== 'string' || !/^[A-Za-z_]\w*$/.test(entryPoint)) {
    throw TypeError('Canonical WGSL, stage selector and valid entry point required');
  }
  const signature = 'fn getDiffuseSkyColorAt(origin: vec3f, rd: vec3f) -> vec3f {';
  if ((canonical.match(/\bfn\s+getDiffuseSkyColorAt\s*\(/g) ?? []).length !== 1
    || canonical.split(signature).length !== 2) {
    throw Error('Unexpected canonical getDiffuseSkyColorAt signature');
  }
  if (/@group\s*\(\s*2\s*\)/.test(canonical)
    || /\b(?:getDiffuseSkyColorAtExact|DiffuseSkyFieldDomain|diffuseSkyFieldTexture|diffuseSkyFieldDomain|diffuseSkyFieldDirection|diffuseSkyFieldSample)\b/.test(canonical)) {
    throw Error('Unexpected canonical sky field resource ABI or reserved name');
  }
  const renamed = canonical.replace(signature, signature.replace('getDiffuseSkyColorAt(', 'getDiffuseSkyColorAtExact('));
  const consumer = `
struct DiffuseSkyFieldDomain { anchor:vec4f, east:vec4f, up:vec4f, north:vec4f, domain:vec4f }
@group(2) @binding(0) var diffuseSkyFieldTexture:texture_2d<f32>;
@group(2) @binding(1) var<uniform> diffuseSkyFieldDomain:DiffuseSkyFieldDomain;
fn getDiffuseSkyColorAt(origin: vec3f, rd: vec3f) -> vec3f {
  if (u.atmosphereParams.z < 0.5 || diffuseSkyFieldDomain.domain.x < 0.5
    || diffuseSkyFieldDomain.domain.y < 0.0
    || dot(rd, diffuseSkyFieldDomain.up.xyz) < 0.0
    || distance(origin, diffuseSkyFieldDomain.anchor.xyz) > diffuseSkyFieldDomain.domain.y) {
    return getDiffuseSkyColorAtExact(origin, rd);
  }
  return diffuseSkyFieldSample(diffuseSkyFieldTexture, rd, diffuseSkyFieldDomain.east.xyz,
    diffuseSkyFieldDomain.up.xyz, diffuseSkyFieldDomain.north.xyz);
}
`;
  const code = selectStageModuleSource(renamed + '\n' + createDiffuseSkyFieldWGSL() + '\n' + consumer, entryPoint);
  if (typeof code !== 'string' || !new RegExp('\\bfn\\s+' + entryPoint + '\\s*\\(').test(code)) {
    throw Error('Consumer selector returned no requested entry');
  }
  return code;
}

const TAU = 2 * Math.PI;
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

/** Independent double-precision node mapping; arguments obey the module contract. */
export function diffuseSkyFieldDirection(texel, size, east, up, north) {
  const phi = TAU * texel[0] / size[0];
  const mu = (texel[1] / (size[1] - 1)) ** 2;
  const radial = Math.sqrt(Math.max(0, 1 - mu * mu));
  return east.map((value, i) => value * Math.cos(phi) * radial
    + north[i] * Math.sin(phi) * radial + up[i] * mu);
}

/** Fractional node coordinates, or null for the explicitly unsupported hemisphere. */
export function diffuseSkyFieldCoordinates(direction, size, east, up, north) {
  const mu = dot(direction, up);
  if (mu < 0) return null;
  const e = dot(direction, east);
  const n = dot(direction, north);
  const turns = (e === 0 && n === 0 ? 0 : Math.atan2(n, e)) / TAU;
  return [(turns - Math.floor(turns)) * size[0],
    Math.sqrt(Math.min(1, Math.max(0, mu))) * (size[1] - 1)];
}

/** Manual bilinear reference. load(x, y) returns RGB; no load on domain rejection. */
export function diffuseSkyFieldSample(size, load, direction, east, up, north) {
  const coordinates = diffuseSkyFieldCoordinates(direction, size, east, up, north);
  if (coordinates === null) return [0, 0, 0];
  const [x, y] = coordinates;
  const xFloor = Math.floor(x);
  const x0 = xFloor % size[0];
  const x1 = (x0 + 1) % size[0];
  const y0 = Math.min(Math.floor(y), size[1] - 1);
  const y1 = Math.min(y0 + 1, size[1] - 1);
  const a = load(x0, y0), b = load(x1, y0);
  const c = load(x0, y1), d = load(x1, y1);
  const tx = x - xFloor, ty = y - y0;
  return a.map((value, i) => (value * (1 - tx) + b[i] * tx) * (1 - ty)
    + (c[i] * (1 - tx) + d[i] * tx) * ty);
}
