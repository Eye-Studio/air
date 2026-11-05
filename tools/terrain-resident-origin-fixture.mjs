import { createTerrainDepthClipFixture, analyzeTerrainDepthClip } from './terrain-depth-clip-fixture.mjs';
import { createTerrainCanonicalCamera } from './terrain-canonical-camera.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { packTerrainResidentView } from '../rhi/terrain-resident-view.mjs';

export async function createTerrainResidentOriginFixture() {
  const base = await createTerrainDepthClipFixture(), camera = await createTerrainCanonicalCamera();
  const reference = base.specs.get('ground-reverse');
  const triangle = base.groups[0].plan.wgsl.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)[0];
  const wgsl = createTerrainAnalyticCoverageWGSL(triangle, camera.wgsl, { clipDepth: true, residentOrigin: true });
  const worldOrigin = [6371000, -2000000, 3000000], initialOffset = [64, 32, -16];
  const specs = new Map();
  function variant(id, { move = false, rebase = false, negative = false } = {}) {
    const shift = rebase ? [32, -16, 8] : [0, 0, 0];
    const cameraPosition = worldOrigin.map((v, i) => v + initialOffset[i] + (move && i === 0 ? 1 : 0));
    const packed = packTerrainResidentView({ renderOrigin: worldOrigin.map((v, i) => v + shift[i]),
      camera: { position: cameraPosition, right: reference.right, up: reference.up, forward: reference.forward },
      fovDegrees: 60, view: { width: 16, height: 24, eyeOffsetX: 16, framebufferWidth: 32, framebufferHeight: 24 },
      coverageOffset: base.phases[2], rayYSign: -1, near: .1, far: Infinity, depthMode: 'reverse' });
    const mesh = { positions: reference.mesh.positions.map((v, i) => Math.fround(v + initialOffset[i % 3] - shift[i % 3])),
      indices: [...reference.mesh.indices], uniforms: Array.from(packed.uniforms),
      camera_uniforms: [...reference.mesh.camera_uniforms] };
    // Independent oracle stays camera-relative, with no GPU offset implementation.
    const oracleMesh = { positions: reference.mesh.positions.map((v, i) => v - (move && i % 3 === 0 ? 1 : 0)),
      indices: [...reference.mesh.indices] };
    specs.set(id, { ...reference, id, mesh: oracleMesh, negative });
    return { id, meshes: [mesh] };
  }
  const plan = variants => ({ schema: 1, width: 32, height: 24, analytic_coverage: true,
    clip_depth: true, reverse_depth: true, resident_origin: true, wgsl, variants });
  const positive = plan([variant('origin-base'), variant('origin-moved', { move: true }),
    variant('origin-rebased', { rebase: true }), variant('origin-restored')]);
  const negative = plan([variant('offset-omitted', { negative: true })]);
  negative.wgsl = negative.wgsl.replaceAll(' - terrainView.cameraOffset.xyz', '');
  return { width: 32, height: 24, phases: base.phases, specs,
    restorePairs: [['origin-base', 'origin-restored'], ['origin-base', 'origin-rebased']],
    groups: [{ name: 'resident-origin', negative: false, plan: positive },
      { name: 'offset-omitted', negative: true, plan: negative }] };
}

export function analyzeTerrainResidentOrigin(reports, fixture) {
  const result = analyzeTerrainDepthClip(reports, fixture);
  const variants = reports[0].variants;
  const movedChangesImage = variants[0].sha256 !== variants[1].sha256;
  const meshes = fixture.groups[0].plan.variants.map(v => v.meshes[0]);
  const movedKeepsGeometry = JSON.stringify(meshes[0].positions) === JSON.stringify(meshes[1].positions)
    && JSON.stringify(meshes[0].indices) === JSON.stringify(meshes[1].indices);
  return { ...result, residentOriginPass: result.clipDepthGeometryPass && movedChangesImage && movedKeepsGeometry,
    movedChangesImage, movedKeepsGeometry, allocationReuseAccepted: false };
}
