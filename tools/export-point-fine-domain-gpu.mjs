// Explicit QA export; never imported by the renderer or ordinary asset build.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildPointFineDomainFixture } from './point-fine-domain-fixture.mjs';
import { applyPointFineTraceDomain, createPointFineTraceDomainWGSL } from '../shaders/webgpu/point-fine-trace-domain.mjs';

const directory = process.argv[2];
const flags = process.argv.slice(3);
const omitFirstWrite = flags.includes('--omit-first-write');
const omitOptimized = flags.includes('--omit-optimized-first-write');
const fused = flags.includes('--fused');
if (!directory || new Set(flags).size !== flags.length || omitFirstWrite && omitOptimized
    || flags.some(flag => !['--omit-first-write', '--omit-optimized-first-write', '--fused'].includes(flag))) {
  throw Error('Usage: node tools/export-point-fine-domain-gpu.mjs NEW_DIRECTORY [--fused] [--omit-first-write|--omit-optimized-first-write]');
}
const root = resolve(directory);
mkdirSync(root, { recursive: true });
const files = {};
function save(name, bytes) {
  writeFileSync(join(root, name), bytes, { flag: 'wx' });
  files[name] = createHash('sha256').update(bytes).digest('hex');
  return name;
}
function floats(array) {
  const words = new Uint32Array(array.buffer, array.byteOffset, array.length);
  const bytes = Buffer.alloc(array.byteLength);
  for (let i = 0; i < words.length; i++) bytes.writeUInt32LE(words[i], i * 4);
  return bytes;
}
const loaded = await loadRayTransport('specular');
const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, primaryWater: false, worldGeometry: true, globalRelief: true,
  ...(fused ? { reliefSourceCapability: 'single-point-v3', pointSampleFusion: true, cloudTransport: false } : {}),
});
let original = graph.files['specular-expand.wgsl'];
if (!original.includes('fn globalReliefPointTraceDistance(')) {
  // Fusion prunes this equivalent shared helper; the diagnostic calls it directly.
  original += '\n' + loaded.builder.functionRange(loaded.ray.createGlobalReliefWGSL(), 'globalReliefPointTraceDistance').text;
}
const probe = omit => `
struct DomainProbeRay { origin: vec4f, direction: vec4f, }
struct DomainProbeResult { domain: vec4f, trace: vec4f, root: vec4f, }
@group(0) @binding(19) var<storage, read> domainProbeRays: array<DomainProbeRay>;
@group(0) @binding(20) var<storage, read_write> domainProbeResults: array<DomainProbeResult>;
@compute @workgroup_size(64)
fn pointFineDomainProbe(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&domainProbeRays)) { return; }
  let q = domainProbeRays[i];
  let d = u32(globalRelief[15]);
  let distance = globalReliefPointTraceDistance(d, q.origin.xyz);
  let R = uGravityBodyRadius();
  let bodyOrigin = normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + q.origin.xyz - uCamPos();
  let tangentSpeed = min(length(q.direction.xyz), length(cross(bodyOrigin, q.direction.xyz)) / (R + globalRelief[4]));
  let domain = pointFineParentTraceDomain(q.origin.xyz, d, distance);
  let trace = globalReliefTraceSample(q.origin.xyz, q.direction.xyz, tangentSpeed);
  let t = intersectGlobalReliefDistance(q.origin.xyz, q.direction.xyz, 0.0, q.direction.w);
  var residual = 0.0;
  if (t >= 0.0) {
    let p = q.origin.xyz + q.direction.xyz * t;
    ${fused ? 'let frame = globalReliefPointFrameAt(d);\n    residual = pointFusionField(p, d, frame, pointHeightCoordinate(frame, p));' : 'residual = globalReliefField(p);'}
  }
  var result: DomainProbeResult;
  result.domain = domain;
  result.trace = trace;
  result.root = vec4f(t, residual, select(0.0, 1.0, globalReliefHeaderOk()), 12345.0);
  ${omit ? 'if (i == 0u) { return; }' : ''}
  domainProbeResults[i] = result;
}
`;
const select = loaded.window.EngineWgslModuleSelector.selectStageModuleSource;
const canonical = select(original + createPointFineTraceDomainWGSL() + probe(omitFirstWrite), 'pointFineDomainProbe');
const optimized = select(applyPointFineTraceDomain(original, loaded.builder.functionRange, { enabled: true }) + probe(omitFirstWrite || omitOptimized), 'pointFineDomainProbe');
save('canonical.wgsl', Buffer.from(canonical));
save('optimized.wgsl', Buffer.from(optimized));
const fixture = buildPointFineDomainFixture();
const cases = fixture.cases.filter(item => !fused || item.packet[0] === 3).map((item, index) => {
  const queries = new Float32Array(item.rays.flatMap(ray => [...ray.origin, 0, ...ray.direction, ray.maxT]));
  return { id: item.id, equivalentTo: item.equivalentTo,
    packet: save(`packet-${index}.bin`, floats(item.packet)),
    queries: save(`queries-${index}.bin`, floats(queries)),
    expected: item.rays.map(ray => ({ expectedRoot: ray.expectedRoot, rootTolerance: ray.rootTolerance,
      minimumDomainDistance: ray.minimumDomainDistance, expectedEligible: ray.expectedEligible })) };
});
const profile = fused ? 'single-point-v3-fused' : 'full';
save('fixture.json', Buffer.from(JSON.stringify({ schemaVersion: 1, profile, radius: fixture.radius,
  cameraHeight: fixture.cameraHeight, domainDistanceTolerance: 2, cases, files }, null, 2)));
console.log(JSON.stringify({ directory: root, profile, cases: cases.length, queries: cases.map(c => c.expected.length),
  shaderBytes: [canonical.length, optimized.length], files: Object.keys(files).length,
  negativeControl: omitFirstWrite ? 'omitted-first-result' : omitOptimized ? 'omitted-first-optimized-result' : null }));
