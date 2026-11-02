import { restoreMeshReliefSource } from './relief-mesh-source.mjs';
import { preparePlanetSectorHeightBounds } from './planet-sector-height-bounds.mjs';
import { prepareBlockedHeightRanges } from './blocked-height-ranges.mjs';
import { preparePolynomialReliefSource } from './polynomial-relief-source.mjs';
import { cubeSphereCellGeographicBounds } from '../geometry/cube-sphere-geographic.mjs';
import { boundCubeHeightInterpolation } from './cube-height-interpolation-error.mjs';

const preparedSources = new WeakSet();
export const isGeographicSectorHeightBounds = source => preparedSources.has(source);

/** CPU geographic SOURCE bounds only. Exact snapshot metadata owns support;
 * this is not a certificate for all GPU point projections or ray visibility.
 */
export function prepareGeographicSectorHeightBounds({ snapshot, generation, maxIndexBytes = 16 * 1024 * 1024,interpolationError=false } = {}) {
  if(typeof interpolationError!=='boolean')throw TypeError('Geographic interpolation capability');
  const relief = restoreMeshReliefSource(snapshot), radius = snapshot.radius;
  const kind = snapshot.source.kind;
  if (!['global', 'fine', 'point'].includes(kind)
    || kind === 'point' && !['global', 'fine'].includes(snapshot.source.parent.kind))
    throw RangeError('Geographic bounds unsupported source; retain canonical rendering');
  if (!Number.isSafeInteger(maxIndexBytes) || maxIndexBytes < 1 || maxIndexBytes > 64 * 1024 * 1024)
    throw RangeError('Geographic source index budget');
  const field = kind === 'point' ? relief.pointField : null, parent = field ? relief.parentRelief : relief;
  const base = preparePlanetSectorHeightBounds(parent.gpuPacket(radius), { radius, generation, maxIndexBytes });
  const point = field ? prepareBlockedHeightRanges(field.copySamples(), field.width, field.height,
    { blockSize: 4, maxBytes: maxIndexBytes - base.indexBytes }) : null;
  const metadata = field?.snapshotMeshSource().metadata;
  const west = metadata?.origin[0], north = metadata?.origin[1];
  const east = field ? west + metadata.step[0] * (field.width - 1) : null;
  const south = field ? north + metadata.step[1] * (field.height - 1) : null;
  const clamp = (n, hi) => Math.max(0, Math.min(hi, n));
  const header = relief.gpuPacket(radius);
  const innerOpaqueRadius = radius + header[4] - 256 * 2 ** -23 * Math.max(1, Math.abs(header[4]), Math.abs(header[5]));
  const polynomial = preparePolynomialReliefSource({ snapshot, generation, maxFragments: 64, maxKnots: 128 });
  function query(cell) {
    const bounds = base.query(cell), r = bounds.geographicBounds;
    let minimum = bounds.minimum, maximum = bounds.maximum, pointIncluded = false, pointVisitedNodes = 0;
    if (point && r.north >= south && r.south <= north) {
      const first = Math.ceil((r.west - east) / 360), last = Math.floor((r.east - west) / 360);
      if (last - first > 2) throw RangeError('Geographic source wrap budget');
      for (let cycle = first; cycle <= last; cycle++) {
        const x0 = clamp(Math.floor((Math.max(r.west, west + cycle * 360) - west - cycle * 360) / metadata.step[0]) - 1, field.width - 1);
        const x1 = clamp(Math.ceil((Math.min(r.east, east + cycle * 360) - west - cycle * 360) / metadata.step[0]) + 2, field.width);
        const y0 = clamp(Math.floor((Math.min(r.north, north) - north) / metadata.step[1]) - 1, field.height - 1);
        const y1 = clamp(Math.ceil((Math.max(r.south, south) - north) / metadata.step[1]) + 2, field.height);
        const selected = point.query({ minX: x0, maxX: x1, minY: y0, maxY: y1 });
        minimum = Math.min(minimum, selected.minimum); maximum = Math.max(maximum, selected.maximum);
        pointVisitedNodes += selected.visitedNodes; pointIncluded = true;
      }
    }
    let interpolationTightened = false;
    if (r.east - r.west <= 5 && r.north - r.south <= 5 && r.south >= -85 && r.north <= 85) {
      try {
        const range = polynomial.queryHeightRange({ west: r.west, east: r.east, south: r.south, north: r.north });
        const low = range.minimumHeight, high = range.maximumHeight;
        minimum = Math.max(minimum, low); maximum = Math.min(maximum, high); interpolationTightened = true;
        if (minimum > maximum) throw Error('Geographic source enclosures disagree');
      } catch (error) {
        // Large source-knot covers remain conservatively wide. Other failures
        // are not permission to publish a partially constructed source bound.
        if (!(error instanceof RangeError) || !/budget/.test(error.message)) throw error;
      }
    }
    const reserve = 32 * 2 ** -23 * Math.max(1, Math.abs(minimum), Math.abs(maximum));
    return Object.freeze({ ...bounds, minimum: minimum - reserve, maximum: maximum + reserve,
      pointIncluded, pointScope: field ? 'geographic-source-only' : 'none', pointVisitedNodes, interpolationTightened,
      arithmeticReserveMeters: bounds.arithmeticReserveMeters + reserve, gpuAdmitted: false });
  }
  function queryGridVariation(cell, cells) {
    cubeSphereCellGeographicBounds(cell);
    if (!Number.isInteger(cells) || cells < 2 || cells > 128 || (cells & (cells - 1))) throw RangeError('Geographic grid variation size');
    const level = cell.level + Math.log2(cells);
    if (level > 30) throw RangeError('Geographic grid variation level budget');
    let maximumVariation = 0;
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      const b = query({ face: cell.face, level, x: cell.x * cells + x, y: cell.y * cells + y });
      maximumVariation = Math.max(maximumVariation, b.maximum - b.minimum);
    }
    return Object.freeze({ generation, maximumVariation, queries: cells * cells });
  }
  function queryGridPositionError(cell,cells) {
    cubeSphereCellGeographicBounds(cell);
    if(!Number.isInteger(cells)||cells<2||cells>128||(cells&(cells-1)))throw RangeError('Geographic grid position size');
    const level=cell.level+Math.log2(cells);
    if(level>30)throw RangeError('Geographic grid position level budget');
    let maximumVariation=0,maximumPositionError=0,tight=true,tightenedQuads=0;
    for(let y=0;y<cells;y++)for(let x=0;x<cells;x++){
      const micro={face:cell.face,level,x:cell.x*cells+x,y:cell.y*cells+y};
      const b=query(micro),r=b.geographicBounds;
      maximumVariation=Math.max(maximumVariation,b.maximum-b.minimum);
      if(!tight)continue;
      if(r.east-r.west>5||r.north-r.south>5||r.south< -85||r.north>85){tight=false;continue;}
      try{
        const height=relief.sampleHeight(r.north,r.west);
        const plane={height,latitude:r.north,longitude:r.west,
          slopeLongitude:(relief.sampleHeight(r.north,r.east)-height)/(r.east-r.west),
          slopeLatitude:(relief.sampleHeight(r.south,r.west)-height)/(r.south-r.north)};
        const residual=polynomial.queryAffineResidual({west:r.west,east:r.east,south:r.south,north:r.north},plane);
        if(residual.generation!==generation)throw Error('Geographic interpolation generation');
        const bound=boundCubeHeightInterpolation({cell:micro,radius,minimumHeight:b.minimum,maximumHeight:b.maximum,
          residualMeters:residual.residualMeters,slopeLatitude:plane.slopeLatitude,slopeLongitude:plane.slopeLongitude});
        maximumPositionError=Math.max(maximumPositionError,bound.positionErrorMeters);tightenedQuads++;
      }catch(error){
        if(!(error instanceof RangeError)||!/budget/.test(error.message))throw error;
        tight=false;
      }
    }
    return Object.freeze({generation,maximumVariation,maximumPositionError:tight?maximumPositionError:null,
      queries:cells*cells,tightenedQuads,arithmeticCertified:false,gpuAdmitted:false});
  }
  const result = Object.freeze({ generation, radius, query, queryGridVariation,...(interpolationError?{queryGridPositionError}:{}), innerOpaqueRadius, verticalCrs: 3855, indexBytes: base.indexBytes + (point?.byteLength ?? 0),
    pointCount: field ? 1 : 0, sampleHeight: (lat, lon) => relief.sampleHeight(lat, lon),
    gpuAdmitted: false, visibilityCertified: false,
    scope: 'Owned CPU geographic scalar source bounds, not a GPU point-projection or ray/normal certificate' });
  preparedSources.add(result); return result;
}
