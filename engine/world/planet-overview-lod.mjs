import { isOwnedGlobalRelief, globalReliefHeightRange } from '../terrain/global-relief.mjs';
import { buildPlanetOverviewMesh } from './planet-overview-mesh.mjs';
import { radialMeshEnvelope } from '../render/radial-mesh-envelope.mjs';
import { checkRadialMeshCoverage } from '../render/radial-mesh-coverage.mjs';
import * as f from './f64-reference-interval.mjs';

/** CPU-only base-field geometric certificate for this initial prepared snapshot.
 * Mutating mesh arrays invalidates it. GPU/source-model agreement is separate. */
export function preparePlanetOverviewLod({ world, relief, radius, longitudeSegments = 128,
  latitudeSegments = 64, metersPerUnit = 1000 } = {}) {
  if (!isOwnedGlobalRelief(relief)) throw TypeError('Owned immutable base relief required; composed fields unsupported');
  const overview = buildPlanetOverviewMesh({ world, radius, sampleHeight: relief.sampleHeight,
    longitudeSegments, latitudeSegments, metersPerUnit });
  const mesh = { positions: Float32Array.from(overview.mesh.positions), normals: overview.mesh.normals,
    uvs: overview.mesh.uvs, indices: overview.mesh.indices };
  const coverage = checkRadialMeshCoverage(mesh), envelope = radialMeshEnvelope(mesh, { metersPerUnit });
  const heights = globalReliefHeightRange(relief, { south: -90, north: 90, west: -180, longitudeSpan: 360, maxSupportCells: 1 });
  const source = f.add(f.interval(radius, radius), f.interval(heights.minimum, heights.maximum));
  const sourceLower = source.min, sourceUpper = source.max;
  if (!(sourceLower > 0)) throw RangeError('Positive source radial envelope required');
  const error = Math.max(f.sub(f.interval(sourceUpper, sourceUpper), f.interval(envelope.lowerRadiusMeters, envelope.lowerRadiusMeters)).max,
    f.sub(f.interval(envelope.upperRadiusMeters, envelope.upperRadiusMeters), f.interval(sourceLower, sourceLower)).max);
  const certified = coverage.certified === true && envelope.lowerRadiusMeters > 0;
  const level = Object.freeze({ id: 'planet-overview', errorCertified: certified,
    errorBoundMeters: certified ? error : null, sourceIdentity: relief,
    sourceModel: 'owned-global-relief-cpu-radial', scope: 'Initial prepared F32 mesh versus owned CPU base field, not GPU-v4 or lighting equivalence' });
  return { mesh, level, coverage, envelope, heights,
    boundingRadiusMeters: Math.max(sourceUpper, envelope.upperRadiusMeters),
    metadata: overview.metadata };
}
