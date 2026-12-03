export function buildSpecularCooperativeQaPair(original, ray, selector) {
  const sky = ray.createSpecularCooperativeSkyPassWGSL(original, {
    worldGeometry: true, primaryWater: false, cloudTransport: false, bytesPerPixel: 384,
  });
  const site = 'let skyColor = getSkyColor(leaf.rd);';
  if (original.split(site).length !== 2) throw Error('Expected exactly one native Solar sky call');
  const remainder = selector.selectStageModuleSource(
    original.replace(site, 'let skyColor = leaf.color;'), 'specularMain',
  );
  if (/\bfn getSkyColor\b/.test(remainder)) throw Error('Unexpected atmospheric sky closure in remainder');
  return { sky, remainder };
}
