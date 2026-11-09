const tilePixels = '(indirectSkyTile.size.x * indirectSkyTile.size.y)';
const laneBound = 'indirectSkyTile.size.x * indirectSkyTile.size.y * 4u';
const pixelLookup = 'indirectSkyState.pixels[lane / 4u]';
const pixelLookupOrdered = `indirectSkyState.pixels[lane % ${tilePixels}]`;

function once(source, from, to = from) {
  if (source.split(from).length !== 2) {
    throw Error('Indirect lane order source drift or already specialized: ' + from);
  }
  return source.replace(from, to);
}

/** Four-sample-only permutation. No sample, reduction order, query-slot,
 * allocation, dispatch, binding or ownership changes. Apply to the whole graph,
 * never only classify or resolve. Root compile requests retain exact identity. */
export function specializeIndirectLaneOrder(request) {
  if (!request || typeof request.code !== 'string' || typeof request.entryPoint !== 'string') {
    throw TypeError('Indirect lane order compile request required');
  }
  const { entryPoint } = request;
  const classify = entryPoint === 'indirectSkyClassifyMain';
  const resolve = entryPoint === 'indirectSkyResolveMain';
  const associated = ['indirectSkyTraceLaneMain', 'indirectSkyHitGatherMain',
    'indirectSkyHitResolveMain'].includes(entryPoint);
  const laneOnly = ['indirectSkyViewGatherMain', 'indirectSkyVolumeGatherMain'].includes(entryPoint);
  if (!classify && !resolve && !associated && !laneOnly) return request;
  let code = request.code;
  if (/\bbudgetStratum\b|\bBUDGET_SAMPLE_COUNT\b/.test(code) ||
      code.includes(pixelLookupOrdered) || code.includes(`* ${tilePixels} + index;`)) {
    throw Error('Indirect lane order requires unspecialized four-sample modules');
  }
  if (classify) {
    once(code, 'for (var i = 0; i < 4; i = i + 1)');
    once(code, 'pathCosineSample(pixel, tick, u32(i))');
    code = once(code, 'let lane = index * 4u + u32(i);',
      `let lane = u32(i) * ${tilePixels} + index;`);
  } else if (resolve) {
    once(code, 'for (var i = 0u; i < 4u; i = i + 1u)');
    once(code, 'color = color + p.diffuse.rgb * indirect * 0.25;');
    code = once(code, 'let lane = index * 4u + i;',
      `let lane = i * ${tilePixels} + index;`);
  } else {
    once(code, laneBound);
    if (associated) code = once(code, pixelLookup, pixelLookupOrdered);
  }
  return code === request.code ? request : { ...request, code };
}
