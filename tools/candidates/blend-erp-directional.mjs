import { applyParentERPDirectionalSource, PARENT_ERP_CANDIDATE_REVISION } from './parent-erp-directional.mjs';

// Isolated real-arithmetic composition bound using the existing empirical
// point/ERP outward margins. NOT a portable f32/root-equivalence certificate.
// No signed-monotonic jump, new resource, changed field or ordinary admission.
// Parent component must be exterior (>0.05); interior/near-band blends retain
// the original scalar fallback. Never coerce its field to gain admission.
export const BLEND_ERP_CANDIDATE_REVISION = 'composition-v1';

const INSERT = `    // blendERP: both field components must share the same certified segment.
    if (globalRelief[0] == 3.0 && globalReliefParentVersion() == 1.0
      && frame.up.w > 0.0 && frame.up.w < 1e20
      && all(abs(frame.grid.zw) > vec2f(0.0)) && all(abs(frame.grid.zw) < vec2f(1e20))) {
      let blendERPLen = length(rd);
      if (blendERPLen > 1e-12 && blendERPLen < 1e20 && reach > safeDistance) {
        let blendERPBodyOrigin = normalize(uCamPos() - uBodyCenter())
          * (uGravityBodyRadius() + uCameraHeight()) + pos - uCamPos();
        let blendERPTangent = min(blendERPLen,
          length(cross(blendERPBodyOrigin, rd)) / (uGravityBodyRadius() + globalRelief[4]));
        let blendERPParentField = globalReliefRadialAltitude(pos) - parentHeight;
        // This numeric cap is POINT CELL reach, not point-entry distance.
        // We are already in the actor blend; an actor-entry lookup is invalid here.
        let blendERPParent = parentERPDirectionalTrace(pos, rd, ll, blendERPParentField,
          globalRelief[d + 3u], blendERPTangent, reach);
        let blendERPReach = min(reach, blendERPParent.y);
        if (blendERPParent.x > 0.0 && blendERPParent.x < 10000.0
          && blendERPReach > 1.0 && blendERPReach > safeDistance && blendERPReach < 1e20) {
          let blendERPDirection = globalReliefDirection(pos);
          let blendERPEast = normalize(cross(vec3f(0.0, 1.0, 0.0), blendERPDirection));
          let blendERPNorth = cross(blendERPDirection, blendERPEast);
          let blendERPEastSpeed = globalReliefIntervalProduct(
            vec2f(dot(rd, blendERPEast)) + vec2f(-1.0, 1.0) * span.x * blendERPLen,
            vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
          let blendERPNorthSpeed = globalReliefIntervalProduct(
            vec2f(dot(rd, blendERPNorth)) + vec2f(-1.0, 1.0) * (span.x + span.y) * blendERPLen,
            vec2f(1.0 / outer, 1.0 / radius));
          let blendERPLongitude = globalReliefIntervalProduct(dx * frame.grid.z, blendERPEastSpeed);
          let blendERPLatitude = globalReliefIntervalProduct(dy.yx * frame.grid.w, blendERPNorthSpeed);
          let blendERPRadial = vec2f(dot(rd, blendERPDirection))
            + vec2f(-1.0, 1.0) * (span.x + span.y) * blendERPLen;
          let blendERPDerivative = blendERPRadial - blendERPLongitude.yx - blendERPLatitude.yx;
          let blendERPPointBound = (max(abs(blendERPDerivative.x), abs(blendERPDerivative.y))
            * 1.001 + 0.0001 * blendERPLen) / blendERPLen;
          // Hparent' = radial' - Fparent'; all rates below are per metre.
          let blendERPParentHeightBound = max(abs(blendERPRadial.x), abs(blendERPRadial.y))
            / blendERPLen + blendERPParent.x;
          let blendERPDelta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight))
            + blendERPParentHeightBound * blendERPReach;
          // w=wx*wy with wx,wy in [0,1]; sum the active-axis rates, not their norm.
          let blendERPWeightRate = 1.5 / frame.up.w * (
            select(0.0, max(abs(blendERPEastSpeed.x), abs(blendERPEastSpeed.y)) * abs(frame.grid.z), blendAxes.x)
            + select(0.0, max(abs(blendERPNorthSpeed.x), abs(blendERPNorthSpeed.y)) * abs(frame.grid.w), blendAxes.y)) / blendERPLen;
          let blendERPBound = (max(blendERPParent.x, blendERPPointBound)
            + blendERPDelta * blendERPWeightRate) * 1.001 + 0.0001;
          // Compare against the old effective scalar rate without changing its
          // original fallthrough below. These duplicate scalar terms do no reads.
          let blendERPReferenceDelta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight))
            + parentSlope * outer * length(span);
          let blendERPReferenceFine = length(vec2f(max(abs(dx.x), abs(dx.y)) * frame.grid.z / cosMin,
            max(abs(dy.x), abs(dy.y)) * abs(frame.grid.w))) / radius;
          let blendERPReferenceBlend = 1.5 * blendERPReferenceDelta / (frame.up.w * radius)
            * length(select(vec2f(0.0), abs(frame.grid.zw) / vec2f(cosMin, 1.0), blendAxes));
          let blendERPReferenceSlope = max(parentSlope, blendERPReferenceFine) + blendERPReferenceBlend;
          let blendERPReferenceBound = min(globalRelief[6], sqrt(1.0 + blendERPReferenceSlope * blendERPReferenceSlope) * 1.001);
          let blendERPReferenceRate = min(blendERPReferenceBound,
            1.0 + sqrt(max(0.0, blendERPReferenceBound * blendERPReferenceBound - 1.0)) * blendERPTangent / blendERPLen);
          if (blendERPBound > 0.0 && blendERPBound < 10000.0 && blendERPBound < blendERPReferenceRate) {
            return vec3f(blendERPBound, blendERPReach, 1.0);
          }
        }
      }
    }
`;

function pinnedRange(source, name, expected, functionRange) {
  const range = functionRange(source, name);
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
    || range.start < 0 || range.end <= range.start || range.end > source.length
    || range.text !== source.slice(range.start, range.end)) throw Error('Blend ERP function range drift');
  const text = range.text.replace(/\r\n/g, '\n');
  let hash = 2166136261;
  for (const c of text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== expected) throw Error('Blend ERP dependency drift: ' + name);
  return { ...range, text };
}

/** Apply parent ERP first, then insert ONLY in the original point-blend branch.
 * Supports canonical Expand and plain (untraced) actual-relief replay source.
 */
export function applyBlendERPDirectionalSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || /\bblendERP/.test(source)) {
    throw Error('Unmodified blend ERP source and functionRange required');
  }
  if (PARENT_ERP_CANDIDATE_REVISION !== 'positive-grazing-v3') throw Error('Parent ERP revision drift');
  pinnedRange(source, 'globalReliefPointLocalTrace', 0x4a256062, functionRange);
  const parent = applyParentERPDirectionalSource(source, functionRange);
  pinnedRange(parent, 'parentERPDirectionalTrace', 0x20b975e0, functionRange);
  const local = pinnedRange(parent, 'globalReliefPointLocalTrace', 0x4a256062, functionRange);
  const anchor = '    let delta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight)) + parentSlope * outer * length(span);';
  if (local.text.split(anchor).length !== 2) throw Error('Point blend insertion anchor drift');
  return parent.slice(0, local.start) + local.text.replace(anchor, INSERT + anchor) + parent.slice(local.end);
}

export function applyBlendERPDirectionalGraph(graph, functionRange) {
  const file = 'specular-expand.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('SpecularExpand graph required');
  }
  return { ...graph, files: { ...graph.files, [file]: applyBlendERPDirectionalSource(graph.files[file], functionRange) } };
}
