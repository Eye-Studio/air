/** A linear radiance layer, not another opaque surface. Source-area gathers
 * already carry integrated RGB; normalizing by receiver coverage invents energy. */
export function createAdditiveDofCompositeWGSL({h}={}) {
  if(typeof h?.ray?.createRayDofCompositeWGSL!=='function')throw TypeError('Canonical DOF composite required');
  const source=h.ray.createRayDofCompositeWGSL();
  const first=source.indexOf('  var color = original.rgb;');
  const last=source.indexOf('  // Layer coverage must never replace');
  if(first<0||last<=first||source.indexOf('  var color = original.rgb;',first+1)!==-1)throw Error('Additive composite seam drift');
  return source.slice(0,first)+`  let nearLayer = textureSampleLevel(nearBlur, layerSampler, uv, 0.0);
  let farLayer = textureSampleLevel(farBlur, layerSampler, uv, 0.0);
  let color = original.rgb * (1.0 - coverage) + nearLayer.rgb + farLayer.rgb;
`+source.slice(last);
}
