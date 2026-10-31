import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { applyDeferredGlobalNormalSource } from './candidates/deferred-global-normal.mjs';

const HELPERS = `
struct GravityBodyHit { t: f32, isTerrain: f32, normal: vec3f }
struct BranchCase { a: vec4f, b: vec4f }
struct BranchResult { hit: vec4u, info: vec4u }
@group(0) @binding(0) var<storage, read> branchCases: array<BranchCase>;
@group(0) @binding(1) var<storage, read_write> branchResults: array<BranchResult>;
var<private> activeCase: BranchCase;
var<private> normalCalls: u32;
// Controlled diagnostic responses, NOT actual terrain or height evaluation.
fn uGravityBodyRadius() -> f32 { return activeCase.a.x; }
fn globalReliefEnabled() -> bool { return activeCase.a.y > 0.5; }
fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  return activeCase.a.w;
}
fn globalReliefNormal(p: vec3f) -> vec3f {
  normalCalls += 1u;
  let n = f32(normalCalls);
  return vec3f(select(11.0, 13.0, p.x < 0.0) + n,
    select(17.0, 19.0, p.y > 5.0) + n, select(23.0, 29.0, p.z > 10.0) + n);
}
fn gravityBodySphereRootMasked(ro: vec3f, rd: vec3f, t: f32) -> bool {
  return activeCase.a.z > 0.5;
}
fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {
  return activeCase.b.yz;
}
fn terrainExplicitRayMinT(ro: vec3f) -> f32 { return 0.001; }
fn intersectTerrainPatch(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> vec4f {
  return vec4f(activeCase.b.x, 101.0, -103.0, 107.0);
}
`;
const ENTRY = `
@compute @workgroup_size(32)
fn deferredNormalMain(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&branchCases) || id.x >= arrayLength(&branchResults)) { return; }
  activeCase = branchCases[id.x];
  normalCalls = 0u;
  let hit = intersectGravityBodyHit(vec3f(3.0, 4.0, 5.0), vec3f(-2.0, 0.5, 1.0));
  branchResults[id.x] = BranchResult(bitcast<vec4u>(vec4f(hit.t, hit.normal)),
    vec4u(bitcast<u32>(hit.isTerrain), normalCalls, id.x, 0xdef01234u));
}
`;
const bits = value => new Uint32Array(new Float32Array([value]).buffer)[0];

function expected(row, index, arm) {
  const [radius, enabled, masked, root, terrain, near, far] = row;
  let t = -1, isTerrain = 0, normal = [0, 1, 0], calls = 0;
  if (radius >= 0.5) {
    const accepted = enabled > 0.5 && root > Math.fround(0.01) && masked < 0.5;
    t = enabled > 0.5 ? (accepted ? root : -1)
      : masked > 0.5 ? -1 : near > Math.fround(0.01) ? near : far > Math.fround(0.01) ? far : -1;
    const explicit = terrain > Math.fround(0.001) && (t < 0 || terrain < t);
    isTerrain = enabled > 0.5 ? 1 : 0;
    normal = [0, 0, 0];
    const owns = accepted && !explicit;
    if (arm === 'reference') calls = Number(enabled > 0.5 && root >= 0);
    else if (arm !== 'omittedNormal') calls = Number(arm === 'wrongOwner' ? accepted : owns);
    if ((arm === 'wrongOwner' ? accepted : owns) && arm !== 'omittedNormal') {
      normal = [3 - 2 * root < 0 ? 14 : 12, 4 + 0.5 * root > 5 ? 20 : 18, 5 + root > 10 ? 30 : 24];
    }
    if (explicit) {
      t = terrain; isTerrain = 1;
      if (!(arm === 'wrongOwner' && accepted)) normal = [101, -103, 107];
    }
  }
  return [bits(t), ...normal.map(bits), bits(isTerrain), calls, index, 0xdef01234];
}

/** Fixed branch/control fixture. No IO, GPU execution, cost or scene claim. */
export async function buildDeferredGlobalNormalFixture() {
  const { manifest, ray, builder } = await loadRayTransport('specular');
  const graph = manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32,
    worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false });
  const source = graph.files['specular-expand.wgsl'];
  // This transform validates the original body AND its canonical called policies.
  const changed = applyDeferredGlobalNormalSource(source, builder.functionRange);
  const originalBody = builder.functionRange(source, 'intersectGravityBodyHit').text;
  const candidateBody = builder.functionRange(changed, 'intersectGravityBodyHit').text;
  const wrapper = builder.functionRange(source, 'intersectGlobalRelief').text;
  const normalStatement = 'if (deferredGlobalNormalOwner) { n = globalReliefNormal(ro + rd * sphereT); }';
  const ownerStatement = '    deferredGlobalNormalOwner = false;';
  if (candidateBody.split(normalStatement).length !== 2 || candidateBody.split(ownerStatement).length !== 2) {
    throw Error('Deferred fixture control anchor drift');
  }
  const bodies = {
    reference: originalBody, candidate: candidateBody,
    omittedNormal: candidateBody.replace(normalStatement, 'if (deferredGlobalNormalOwner) { n = vec3f(0.0); }'),
    wrongOwner: candidateBody.replace(ownerStatement, '    // Negative control: retain global ownership over explicit terrain.'),
  };
  const sources = Object.fromEntries(Object.entries(bodies).map(([name, body]) =>
    [name, HELPERS + '\n' + wrapper + '\n' + body + '\n' + ENTRY]));
  const rows = [], labels = [];
  for (const radius of [0, 6371000]) for (const enabled of [0, 1])
    for (const masked of [0, 1]) for (const root of [-1, -0, 0.005, 0.01, 0.010001, 2, 10])
      for (const terrain of [-1, 0, 0.001, 0.001001, 1, 2, 10, 20])
        for (const near of [-1, 0.005, 2]) {
          rows.push([radius, enabled, masked, root, terrain, near, 20, 0].map(Math.fround));
          labels.push({ radius, enabled: !!enabled, masked: !!masked, root, terrain, near });
        }
  const outputs = Object.fromEntries(Object.keys(bodies).map(name =>
    [name, rows.flatMap((row, index) => expected(row, index, name))]));
  return { schema: 1, sources, entryPoint: 'deferredNormalMain', cases: rows.flat(), labels,
    outputs, count: rows.length, dispatchWorkgroups: Math.ceil(rows.length / 32),
    layout: { caseStrideBytes: 32, resultStrideBytes: 32, group: 0, casesBinding: 0, resultsBinding: 1,
      words: ['tBits', 'normalXBits', 'normalYBits', 'normalZBits', 'isTerrainBits', 'normalCalls', 'index', 'completion'],
      completion: 0xdef01234, compareWords: [0, 1, 2, 3, 4], callCountIsSeparate: true },
    scope: 'Controlled external geometry/scalar-height stubs; actual old/transformed body and canonical relief wrapper. Branch/output diagnostic only, NOT real geometry, scene, performance or GPU acceptance.' };
}
