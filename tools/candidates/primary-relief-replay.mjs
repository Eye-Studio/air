import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

/** Reconstructed center/lens-zero camera queries, not recorded primary transport. */
export async function buildPrimaryReliefReplay(capture, { sourceTransform } = {}) {
  const { metadata, sections } = capture ?? {};
  const width = metadata?.viewWidth, height = metadata?.viewHeight;
  if (![width, height].every(n => Number.isSafeInteger(n) && n >= 1 && n <= 16384)
    || metadata.mono === false || (metadata.eyeIndex !== undefined && metadata.eyeIndex !== 0))
    throw Error('Primary replay requires bounded mono view dimensions');
  const owned = {};
  for (const [name, limit] of [['uniforms', 65536], ['relief', 80 * 1024 * 1024],
    ['prepare', 2 * 1024 * 1024], ['expand', 2 * 1024 * 1024]]) {
    const bytes = sections?.[name];
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit)
      throw Error('Primary replay section budget: ' + name);
    owned[name] = bytes.slice();
  }
  if (owned.uniforms.length < 496 || owned.uniforms.length % 16 || owned.relief.length < 64
    || owned.relief.length % 4) throw Error('Primary replay uniform/relief byte layout');
  const header = new DataView(owned.relief.buffer);
  if (Array.from({ length: 16 }, (_, i) => header.getFloat32(i * 4, true)).some(n => !Number.isFinite(n)))
    throw Error('Primary replay finite relief header');
  const u = new DataView(owned.uniforms.buffer);
  const f = i => u.getFloat32(i * 4, true);
  if (f(0) !== width || f(1) !== height || f(2) !== 0)
    throw Error('Primary replay uniform resolution/mono mismatch');
  const keys = [4, 5, 6, 7, 10, 11, 56, 57, 58, 59, 72, 73, 74, 76, 77, 78, 80, 81, 82, 89, 107, 119];
  if (keys.some(i => !Number.isFinite(f(i))) || !(f(7) > 0 && f(7) < 180)
    || !(f(89) > 0) || ![72, 76, 80].every(i => Math.hypot(f(i), f(i + 1), f(i + 2)) > 0)
    || !Number.isInteger(f(107)) || f(107) < 0 || f(107) > 4 || Math.abs(f(119)) !== 1)
    throw Error('Primary replay finite camera/field inputs');
  const decode = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let source = decode(owned.expand);
  const prepare = decode(owned.prepare);
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const selector = context.window.EngineWgslModuleSelector;
  const struct = text => {
    const matches = [...text.matchAll(/\bstruct FrameUniforms\s*\{[^}]*\}/g)];
    if (matches.length !== 1) throw Error('Primary replay FrameUniforms declaration');
    return matches[0][0];
  };
  const frame = struct(source);
  if (struct(prepare) !== frame) throw Error('Primary replay FrameUniforms mismatch');
  if (sourceTransform !== undefined) {
    if (typeof sourceTransform !== 'function') throw Error('Replay source transform function required');
    const original = source;
    source = sourceTransform(source, selector.functionRange);
    if (typeof source !== 'string' || source === original || source.length > 2 * 1024 * 1024)
      throw Error('Changed bounded replay source required');
    for (const name of ['globalReliefField', 'intersectGlobalReliefDistance']) {
      if (selector.functionRange(source, name).text !== selector.functionRange(original, name).text)
        throw Error('Candidate changed field or canonical solver: ' + name);
    }
    if (struct(source) !== frame) throw Error('Candidate changed FrameUniforms');
  }
  if (/capturedRelief|@group\s*\(\s*3\s*\)/.test(source)) throw Error('Replay identifier/binding collision');
  const prepareNames = new Set([...prepare.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]));
  const pending = ['proCameraRay', 'proScreenUv', 'coverageSampleFramebufferOffset'], seen = new Set();
  while (pending.length) {
    const name = pending.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const helper = selector.functionRange(prepare, name).text;
    if (new RegExp('\\bfn\\s+' + name + '\\s*\\(').test(source)) {
      if (selector.functionRange(source, name).text !== helper) throw Error('Captured helper mismatch: ' + name);
    } else source += '\n' + helper + '\n';
    for (const match of helper.matchAll(/\b(\w+)\s*\(/g))
      if (prepareNames.has(match[1]) && match[1] !== name) pending.push(match[1]);
  }
  const sample = selector.functionRange(source, 'globalReliefTraceSample');
  source = source.slice(0, sample.start) + sample.text.replace('{', '{ capturedReliefQueries++;') + source.slice(sample.end);
  const columns = Math.min(width, 128), rows = Math.min(height, 96), count = columns * rows;
  const rays = new Float32Array(count * 8), pixelIds = new Uint32Array(count * 2);
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const i = y * columns + x, px = Math.floor((x + 0.5) * width / columns), py = Math.floor((y + 0.5) * height / rows);
    rays[i * 8] = pixelIds[i * 2] = px;
    rays[i * 8 + 1] = pixelIds[i * 2 + 1] = py;
    rays[i * 8 + 3] = 1;
  }
  const entry = `
var<private> capturedReliefQueries:u32=0u;
struct CapturedReliefRay { origin:vec4f,direction:vec4f }
@group(3) @binding(0) var<storage,read> capturedReliefRays:array<CapturedReliefRay>;
@group(3) @binding(1) var<storage,read_write> capturedReliefResults:array<vec4f>;
@compute @workgroup_size(32) fn capturedReliefMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&capturedReliefRays)){return;}
 capturedReliefQueries=0u;
 let pixel=vec2i(capturedReliefRays[id.x].origin.xy);
 let rd=proCameraRay(proScreenUv(pixel,vec2u(uResolution())),vec2f(0.0),0.0);
 let distance=intersectGlobalReliefDistance(uCamPos(),rd,0.01,1.0e12);
 capturedReliefResults[id.x]=vec4f(distance,f32(capturedReliefQueries),0.0,1234.0);
}`;
  const replay = selector.selectStageModuleSource(source + entry, 'capturedReliefMain');
  if (!replay.includes('@group(0) @binding(18)') || !replay.includes('var<uniform> u: FrameUniforms')
    || struct(replay) !== frame) throw Error('Captured relief/uniform ABI drift');
  return { source: replay, entryPoint: 'capturedReliefMain', rays, pixelIds,
    counts: { records: count, active: count, inactive: 0, pixels: width * height, sampled: count, columns, rows },
    uniforms: owned.uniforms, relief: owned.relief,
    dispatchMapping: { mode: 'stratified-primary-pixels', workgroupSize: [32, 1, 1], columns, rows,
      limitation: 'Pixel coordinates are inputs; camera rays reconstructed on GPU, not captured primary lane execution' },
    scope: 'Reconstructed primary center/lens-zero queries with captured coverage offsets and authentic uniforms/relief; NOT logged emitted primary queries; excludes nearest-object masking, normals, full-frame transport and FPS' };
}
