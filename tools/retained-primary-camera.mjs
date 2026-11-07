// Controlled orientation only. Never changes position, radial height or terrain.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const check = (ok, message) => { if (!ok) throw Error(`Retained Primary camera: ${message}`); };
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const normalize = a => { const n = Math.hypot(...a); check(Number.isFinite(n) && n > 1e-12, 'degenerate axis'); return a.map(x => x/n); };
function freeze(x) {
  if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); }
  return x;
}
function offsets() {
  const header = readFileSync(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8');
  const body = header.match(/struct FrameUniforms \{([\s\S]*?)\n\};/);
  check(body, 'shared FrameUniforms missing');
  const clean = body[1].replace(/\/\/[^\n]*/g, '');
  const members = [...clean.matchAll(/\b(\w+)\s*:\s*(\w+)\s*,/g)];
  check(members.length === 31 && members.every(m => m[2] === 'vec4f')
    && clean.replace(/\b\w+\s*:\s*\w+\s*,/g, '').trim() === '', 'shared uniform ABI drift');
  const fields = Object.fromEntries(members.map((m, i) => [m[1], i * 16]));
  const expected = { resolutionEyeTime:0, camPosFov:16, camAnglesApertureFocus:32,
    bodyCenterRadius:224, renderOriginPad:240, cameraForward:288, cameraRight:304,
    cameraUp:320, characterParams:352, orbitalDetail:416 };
  for (const [name, offset] of Object.entries(expected)) check(fields[name] === offset, `offset drift: ${name}`);
  return fields;
}

export function buildRetainedPrimaryCamera(originalBytes) {
  check(originalBytes instanceof Uint8Array && originalBytes.byteLength === 496
    && !(typeof SharedArrayBuffer !== 'undefined' && originalBytes.buffer instanceof SharedArrayBuffer)
    && !originalBytes.buffer.resizable, 'owned-compatible nonshared 496B byte view required');
  const bytes = Uint8Array.from(originalBytes), original = bytes.slice();
  const view = new DataView(bytes.buffer), fields = offsets();
  const get = offset => view.getFloat32(offset, true);
  for (let i = 0; i < 496; i += 4) check(Number.isFinite(get(i)), 'nonfinite uniform input');
  const vector = name => [0, 4, 8].map(i => get(fields[name] + i));
  const oldAxes = { forward:vector('cameraForward'), right:vector('cameraRight'), up:vector('cameraUp') };
  const basisOk = axes => Object.values(axes).every(v => Math.abs(dot(v,v)-1) <= 1e-4)
    && Math.abs(dot(axes.forward,axes.right)) <= 1e-4 && Math.abs(dot(axes.forward,axes.up)) <= 1e-4
    && Math.abs(dot(axes.right,axes.up)) <= 1e-4 && dot(cross(axes.forward,axes.right),axes.up) >= 1-1e-4;
  check(basisOk(oldAxes), 'original camera basis invalid or mirrored');
  check(get(fields.resolutionEyeTime) > 0 && get(fields.resolutionEyeTime+4) > 0
    && get(fields.camPosFov+12) > 0 && get(fields.camPosFov+12) < 180, 'invalid view/FOV');
  const position = vector('camPosFov'), center = vector('bodyCenterRadius');
  const radius = get(fields.characterParams+4), cameraHeight = get(fields.bodyCenterRadius+12);
  check([...position,...center,cameraHeight].every(v => Math.abs(v) <= 1e9)
    && radius > 12000 && radius <= 1e9, 'unsupported world frame');
  const localUp = normalize(position.map((x,i) => x-center[i]));
  const project = a => { const vertical = dot(a,localUp); return a.map((x,i) => x-vertical*localUp[i]); };
  let forward = project(oldAxes.forward), headingSource = 'projected-forward';
  if (Math.hypot(...forward) <= 1e-8) {
    forward = cross(normalize(project(oldAxes.right)),localUp);
    headingSource = 'projected-right-fallback';
  }
  forward = normalize(forward);
  const right = normalize(cross(localUp,forward)), up = normalize(cross(forward,right));
  const newAxes = Object.fromEntries(Object.entries({forward,right,up})
    .map(([name,v]) => [name,v.map(x => Math.fround(x === 0 ? 0 : x))]));
  check(basisOk(newAxes), 'quantized camera basis invalid');
  for (const [name, field] of [['forward','cameraForward'],['right','cameraRight'],['up','cameraUp']]) {
    newAxes[name].forEach((x,i) => view.setFloat32(fields[field]+i*4,x,true));
  }
  const before = new DataView(original.buffer);
  const changedWords = Array.from({length:124},(_,i)=>i)
    .filter(i=>before.getUint32(i*4,true)!==view.getUint32(i*4,true));
  const sha = b => createHash('sha256').update(b).digest('hex');
  return { bytes, manifest:freeze({ fieldOffsets:fields, offsetUnits:'bytes',
    scalarOffsets:{ cameraHeight:fields.bodyCenterRadius+12, gravityBodyRadius:fields.characterParams+4,
      fov:fields.camPosFov+12, coverageSampleIndex:fields.orbitalDetail+12 }, changedWords,
    allowedChangedWords:[72,73,74,76,77,78,80,81,82], originalSHA256:sha(original), changedSHA256:sha(bytes),
    oldCameraAxes:oldAxes, newCameraAxes:newAxes, localUp, headingSource, cameraPosition:position,
    bodyCenter:center, radius, cameraHeight, pitchDegrees:0,
    convention:'forward cross right = up; F64 construction quantized to F32',
    scope:'Controlled horizon-facing orientation at unchanged retained camera position/height',
    limits:['No new low-camera position or terrain-clearance proof.',
      'Offsets derive from literal shared WGSL only; this does not certify a native uniform packer. No native repacking occurs.',
      'Previous-camera, angle metadata and history bytes unchanged; intended only for isolated Primary using explicit axes.',
      'F32 axes approximate orthonormality; input bytes alone do not authenticate capture provenance.'],
    ordinaryFrame:false, qualityAccepted:false, performanceAccepted:false }) };
}
