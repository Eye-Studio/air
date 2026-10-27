import { planetImageryTileAt } from './planet-imagery-grid.mjs';

/** Regional photographic source metadata; no network, projection runtime or GPU code. */
export const SWISSIMAGE_RECIPE = 'swissimage-lv95-static-wgs84-erp-linear-rgba-v1';
export const SWISSIMAGE_SOURCE = Object.freeze({
  id: 'swissimage',
  label: 'SWISSIMAGE',
  projection: 'EPSG:2056',
  sourceResolutionMeters: 0.1,
  acquisitionResolutionMeters: Object.freeze([0.1, 0.25]),
  attribution: 'Federal Office of Topography swisstopo',
  license: 'swisstopo-OGD',
  licenseUrl: 'https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices',
  productUrl: 'https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10',
  thirdPartyNotice:
    'Centers of 20 large lakes can include Planet material; preserve product-specific attribution.',
});

/** Same north-first 2:1 ERP grid as global imagery, with finer regional levels. */
export function swissimageOutputTileAt(latitude, longitude, zoom = 15) {
  if (![latitude, longitude, zoom].every(Number.isFinite))
    throw TypeError('Finite imagery coordinates/zoom required');
  if (latitude < -90 || latitude > 90 || !Number.isInteger(zoom) || zoom < 12 || zoom > 18) {
    throw RangeError('Regional imagery latitude/zoom range');
  }
  return planetImageryTileAt(latitude, longitude, zoom);
}
