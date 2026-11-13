/** Encode prepared static meshes into borrowed primary material targets.
 * Caller owns beginFrame, uploads and fenced disposal; no submit or allocation here. */
export function encodePrimarySurfaceBatch(owner, draws, inputs) {
  if (typeof owner?.encode !== 'function' || !Array.isArray(draws)) {
    throw TypeError('Prepared primary owner and draw array required');
  }
  if (!draws.length) return;
  if (!inputs?.encoder || !inputs.sceneHitView || !inputs.depthView
      || !inputs.hitView || !inputs.albedoView || !inputs.materialView
      || inputs.sceneHitView === inputs.hitView) throw Error('Distinct borrowed primary targets required');
  for (const draw of draws) {
    if (!draw?.mesh || !(draw.frame instanceof Float32Array) || draw.frame.length !== 104
        || !draw.frame.every(Number.isFinite) || !draw.material) {
      throw TypeError('Prepared primary draw requires mesh, frame104 and material');
    }
  }
  for (let i = 0; i < draws.length; i++) {
    const draw = draws[i];
    owner.encode(inputs.encoder, draw.mesh, {
      frame: draw.frame, primaryMaterial: draw.material, viewport: inputs.viewport,
      hitView: inputs.hitView, albedoView: inputs.albedoView, materialView: inputs.materialView,
      sceneHitView: inputs.sceneHitView, depthView: inputs.depthView, clearDepth: i === 0,
    });
  }
}
