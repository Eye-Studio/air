import { createHash } from 'node:crypto';

export const REFERENCE_SHA256 = '8e2750ddba4fb9c9f2df5fcb79fbc7c154e5556bec4fd054cff0723a20cb561c';

function once(source, before, after = '') {
  if (source.split(before).length !== 2) throw Error('Character geometry candidate source drift');
  return source.replace(before, after);
}

// Build-time specialization only. The generic mutable-UV API remains canonical;
// generated geometry modules remove unused UV work without runtime source evaluation.
export function specializeShadowGeometrySource(input) {
  const source = input.replaceAll('\r\n', '\n');
  if (createHash('sha256').update(source).digest('hex') !== REFERENCE_SHA256) {
    throw Error('Character geometry candidate requires the pinned current refitter');
  }
  let out = once(source, '  let aliasedLeafBounds = null;\n');
  out = once(out, `      if (!(uvs instanceof Float32Array)) {
        throw new TypeError('uvs must be Float32Array');
      }
`);
  out = once(out, `      if (uvs.length < (maxIndex + 1) * 2 || uvs.length % 2 !== 0) {
        throw new RangeError('refit uvs length invalid');
      }
`);
  out = once(out, `      // UVs may mutate every refit; never cache by buffer identity.
      for (let i = 0; i < uvs.length; i++) {
        if (!Number.isFinite(uvs[i])) throw new RangeError('uvs contains non-finite values');
      }

      // Aliased UV reads must observe triangle writes, but not early leaf writes.
      const boundsOutput = uvs.buffer === data.buffer
        ? (aliasedLeafBounds ??= new Float32Array(nodeCount * 8))
        : data;
`, '      const boundsOutput = data;\n');
  out = once(out, `        const u0 = i0 * 2;
        const u1 = i1 * 2;
        const u2 = i2 * 2;
        data[o + 9] = uvs[u0]; data[o + 10] = uvs[u0 + 1];
        data[o + 11] = uvs[u1]; data[o + 12] = uvs[u1 + 1];
        data[o + 13] = uvs[u2]; data[o + 14] = uvs[u2 + 1];
`);
  out = once(out, `      if (boundsOutput !== data) {
        for (let t = 0; t < triCount; t++) {
          const b = triangleLeafOff[t];
          data[b] = boundsOutput[b];
          data[b + 1] = boundsOutput[b + 1];
          data[b + 2] = boundsOutput[b + 2];
          data[b + 4] = boundsOutput[b + 4];
          data[b + 5] = boundsOutput[b + 5];
          data[b + 6] = boundsOutput[b + 6];
        }
      }
`);
  out = once(out, 'refit(nextPositions, uvs, modelMatrix)', 'refit(nextPositions, unusedUvs, modelMatrix)');
  if (/\buvs\b|aliasedLeafBounds/.test(out)) throw Error('Geometry candidate retained UV dependency');
  return out;
}
