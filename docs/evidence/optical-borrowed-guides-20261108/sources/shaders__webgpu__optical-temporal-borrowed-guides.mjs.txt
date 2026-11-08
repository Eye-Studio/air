import { createOpticalTemporalResolveWGSL } from './optical-temporal-resolve.mjs';

/** Opt-in external guide/normal history. Keep the canonical accumulator and
 * rejection math byte-identical; only remove redundant history copy outputs.
 * Invalid samples still write zero mean/count and rejected reactive history. */
export function createOpticalTemporalBorrowedGuidesWGSL() {
  let source = createOpticalTemporalResolveWGSL();
  for (const fragment of [
    '@group(0) @binding(11) var nextGuide:texture_storage_2d<rgba32float,write>;\n',
    '@group(0) @binding(12) var nextNormal:texture_storage_2d<rgba16float,write>;\n',
    '    any(textureDimensions(nextGuide)!=dims)||any(textureDimensions(nextNormal)!=dims)||\n',
    '  textureStore(nextGuide,p,select(vec4f(0.0),g,good));\n',
    '  textureStore(nextNormal,p,select(vec4f(0.0),n,good));\n',
  ]) {
    if (source.split(fragment).length !== 2) throw Error('Borrowed optical guide source boundary drift');
    source = source.replace(fragment, '');
  }
  return source;
}
