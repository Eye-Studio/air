import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
// Explicit tools-only assembly, not a production dependency.
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { specializePointPairReliefSource } from './candidates/point-pair-relief-source.mjs';
import { fusePointPairActorCoordinateReuse } from './candidates/point-pair-actor-coordinate-reuse.mjs';

const R = 6371000, RAD = Math.PI / 180, STAMP = 0x70707231;
const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180;
const position = (lat, lon, r) => [r * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  r * Math.sin(lat * RAD), r * Math.cos(lat * RAD) * Math.cos(lon * RAD)];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function littleEndian(values) {
  const bytes = new Uint8Array(values.length * 4), view = new DataView(bytes.buffer);
  values.forEach((value, i) => view.setFloat32(i * 4, value, true));
  return bytes;
}
function field(width, height, lon, elevation) {
  const step = width === 9 ? .002 : .0005;
  const samples = Array.from({ length: width * height }, (_, i) =>
    elevation + 8 * Math.sin(i % width * .2) + 6 * Math.cos(Math.floor(i / width) * .17));
  return createPointHeightField(littleEndian(samples), {
    width, height, origin: [lon - (width - 1) * step / 2, 23 + (height - 1) * step / 2],
    step: [step, -step], grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  }, { blendCells: width === 9 ? 2 : 6 });
}
const ENTRY = `
struct PointPairCase { origin:vec4f, direction:vec4f }
struct PointPairResult { a:vec4f, b:vec4f, c:vec4f, d:vec4u }
@group(0) @binding(0) var<storage,read> cases:array<PointPairCase>;
@group(0) @binding(1) var<storage,read_write> results:array<PointPairResult>;
@compute @workgroup_size(32)
fn pointPairNumericMain(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&cases)){return;}
  let pos=cases[id.x].origin.xyz;
  let rd=-normalize(pos-uBodyCenter());
  let bodyRayOrigin=normalize(uCamPos()-uBodyCenter())*(uGravityBodyRadius()+uCameraHeight())+pos-uCamPos();
  let tangentSpeed=min(length(rd),length(cross(bodyRayOrigin,rd))/(uGravityBodyRadius()+globalRelief[4]));
  let trace=globalReliefTraceSample(pos,rd,tangentSpeed);
  results[id.x]=PointPairResult(vec4f(globalReliefField(pos),trace.xyz),
    vec4f(trace.w,globalReliefNormal(pos)),intersectGlobalRelief(pos,rd,.01,40000.),
    vec4u(select(0u,1u,globalReliefHeaderOk()),id.x,0u,0x70707231u));
}`;

export async function stagePointPairNumeric(destination, { candidateMode = 'relief-source' } = {}) {
  if (typeof destination !== 'string' || !destination.trim()) throw TypeError('Fixture destination required');
  if (candidateMode !== 'relief-source' && candidateMode !== 'actor-coordinate-reuse') {
    throw TypeError('Point pair candidateMode must be relief-source or actor-coordinate-reuse');
  }
  const { ray, builder, window } = await loadRayTransport('specular');
  const { functionRange, selectStageModuleSource } = window.EngineWgslModuleSelector;
  if (functionRange !== builder.functionRange) throw Error('Canonical selector mismatch');
  const intersections = ray.createRayIntersectionsWGSL();
  const shell = functionRange(intersections, 'intersectGravityBodyShellRange').text;
  const original = `@group(0) @binding(2) var<uniform> camera: vec4f;
fn uGravityBodyRadius()->f32{return 6371000.;} fn uCameraHeight()->f32{return camera.w;}
fn uCamPos()->vec3f{return vec3f(0.);} fn uBodyCenter()->vec3f{return camera.xyz;}
${shell}\n${ray.createGlobalReliefWGSL()}`;
  const pairSource = specializePointPairReliefSource(original, functionRange);
  const reuseSource = candidateMode === 'actor-coordinate-reuse'
    ? fusePointPairActorCoordinateReuse(pairSource, functionRange) : null;
  const sources = Object.fromEntries(Object.entries(
    candidateMode === 'actor-coordinate-reuse'
      ? { original: pairSource, candidate: reuseSource }
      : { original, candidate: pairSource }).map(([arm, source]) =>
    [arm, selectStageModuleSource(source + ENTRY, 'pointPairNumericMain')]));
  const validator = process.env.AIR_WGSL_VALIDATOR;
  const nagaOutput = {};
  if (validator) for (const [arm, code] of Object.entries(sources)) {
    const check = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    const output = `${check.stdout ?? ''}${check.stderr ?? ''}`.trim();
    nagaOutput[arm] = output || (check.status === 0 ? 'ok' : '');
    if (check.error || check.status !== 0) throw Error(`Point pair Naga ${arm}: ${check.error ?? output}`);
  }
  const parent = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
  const actorField = field(9, 7, 0, 220), actor = createPointRelief(parent, actorField, { radius: R });
  const definitions = [
    { name: 'v3-actor', relief: actor, fields: [actorField] },
    ...[['v4-overlapping', .003], ['v4-separated', .08]].map(([name, lon]) => {
      const cameraField = field(65, 49, lon, 500);
      return { name, fields: [actorField, cameraField], relief: composePointReliefCamera(actor,
        createPointRelief(parent, cameraField, { radius: R }), { radius: R, moatCells: 2 }) };
    }),
  ];
  const dir = resolve(destination);
  await mkdir(dir, { recursive: true });
  const records = [];
  for (const { name, relief, fields } of definitions) {
    const eye = position(23, 0, R + 1000), labels = [], values = [];
    const add = (lat, lon, region) => {
      lon = wrap(lon);
      const height = relief.sampleHeight(lat, lon) + 50;
      const pos = position(lat, lon, R + height).map((v, i) => Math.fround(v - eye[i]));
      if (![...pos, height].every(Number.isFinite)) throw Error('Nonfinite synthetic ray');
      labels.push({ index: labels.length, lat, lon, height, region }); values.push(...pos, 1, 0, 0, 0, 0);
    };
    for (let f = 0; f < fields.length; f++) {
      const point = fields[f], fractions = [-.25, 0, .1, .25, .5, .75, .9, 1, 1.25];
      for (const y of fractions) for (const x of fractions) add(
        point.center[1] + (y - .5) * (point.height - 1) * point.step[1],
        point.center[0] + (x - .5) * (point.width - 1) * point.step[0], `point-${f}-core-edge-outside`);
    }
    // Explicit actor moat and beyond-moat witnesses along all four sides.
    for (const cells of [.5, 1, 1.5, 2, 3]) for (const sign of [-1, 1]) {
      add(23, sign * (4 + cells) * actorField.step[0], 'actor-moat-x');
      add(23 + sign * (3 + cells) * Math.abs(actorField.step[1]), 0, 'actor-moat-y');
    }
    for (const lat of [-90, -89.99, 0, 89.99, 90]) for (const lon of [-180, 0, 179.999]) add(lat, lon, 'global-seam-pole');
    const packet = relief.gpuPacket(R, { bodyCenter: [0, 0, 0], renderOrigin: eye });
    if (!packet.every(Number.isFinite) || packet[packet[15]] !== 1 || packet[packet[15] + 1] !== 0) {
      throw Error('Synthetic packet capability mismatch');
    }
    const padded = new Float32Array(packet.length + 16); padded.set(packet);
    const camera = littleEndian([...eye.map(v => -v), 1000]), cases = littleEndian(values);
    const files = { cases: `${name}-cases.bin`, camera: `${name}-camera.bin`, relief: `${name}-relief.bin` };
    await writeFile(join(dir, files.cases), cases); await writeFile(join(dir, files.camera), camera);
    await writeFile(join(dir, files.relief), littleEndian(padded));
    let controlFile = null, controlSHA256 = null;
    if (packet[0] === 4) {
      const control = padded.slice(), c = control[control[15] + 37], start = control[c + 2];
      control.fill(0, start, start + control[c + 11] * control[c + 15]);
      const controlBytes = littleEndian(control);
      controlSHA256 = sha(controlBytes);
      controlFile = `${name}-camera-zero.bin`; await writeFile(join(dir, controlFile), controlBytes);
    }
    const fixtures = {};
    for (const arm of controlFile ? ['original', 'candidate', 'camera-zero'] : ['original', 'candidate']) {
      const fixture = { schema: 1, entryPoint: 'pointPairNumericMain', code: sources[arm === 'original' ? 'original' : 'candidate'],
        buffers: [{ id: 'cases', path: files.cases, kind: 'storage' }, { id: 'result', size: labels.length * 64, kind: 'storage' },
          { id: 'camera', path: files.camera, kind: 'uniform' },
          { id: 'relief', path: arm === 'camera-zero' ? controlFile : files.relief, kind: 'storage' }],
        groups: [[{ binding: 0, buffer: 'cases' }, { binding: 1, buffer: 'result' },
          { binding: 2, buffer: 'camera' }, { binding: 18, buffer: 'relief' }]],
        dispatch: [Math.ceil(labels.length / 32), 1, 1], output: 'result', outputBytes: labels.length * 64,
        completion: { strideWords: 16, offsetWords: 15, value: STAMP } };
      fixtures[arm] = `${name}-${arm}.json`;
      await writeFile(join(dir, fixtures[arm]), JSON.stringify(fixture));
    }
    records.push({ name, count: labels.length, version: packet[0], parentVersion: packet[packet[15]],
      gridSizes: fields.map(f => [f.width, f.height]), packetFloats: packet.length, paddingBytes: 64,
      fixtures, files, controlFile, labels, inputSHA256: { cases: sha(cases), camera: sha(camera), relief: sha(littleEndian(padded)),
        ...(controlSHA256 ? { control: controlSHA256 } : {}) } });
  }
  const receipt = { schema: 1, count: records.reduce((n, r) => n + r.count, 0),
    fixtureCount: records.reduce((n, r) => n + Object.keys(r.fixtures).length, 0),
    codeSHA256: Object.fromEntries(Object.entries(sources).map(([arm, code]) => [arm, sha(code)])),
    nagaValidated: !!validator, ...(validator ? { nagaOutput } : {}), resultBytes: 64, completion: STAMP,
    candidateMode,
    scope: 'SYNTHETIC constant16x8 parent100 + actor9x7/camera65x49. Numeric field/trace/normal/root comparison only; not authentic captured rays, scene, FPS, admission or a runtime bank-switch test. Camera-zero control must differ in field; control roots need not be positive.',
    scenarios: records };
  await writeFile(join(dir, 'receipt.json'), JSON.stringify(receipt, null, 2));
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [destination, ...extra] = process.argv.slice(2);
  if (!destination || extra.length) throw Error('Usage: stage-point-pair-numeric.mjs <destination>');
  console.log(JSON.stringify(await stagePointPairNumeric(destination)));
}
