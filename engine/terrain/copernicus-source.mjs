// Source geometry/radiometry only. Host acquisition and planetary publication are separate.
export const COPERNICUS_GLO30_NOTICE = 'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved';
export const COPERNICUS_GLO30_LICENSE_URL = 'https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf';
export const COPERNICUS_GLO30_DISCLAIMER = 'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30';
export const COPERNICUS_SOURCE = Object.freeze({
  horizontalCrs: 4326, verticalCrs: 3855, verticalDatum: 'EGM2008',
  grid: 'PixelIsPoint', dataType: 'Float32', units: 'metres', model: 'DSM',
  documentation: 'https://copernicus-dem-30m.s3.amazonaws.com/readme.html',
  productHandbook: 'https://dataspace.copernicus.eu/sites/default/files/media/files/2024-06/geo1988-copernicusdem-spe-002_producthandbook_i5.0.pdf',
  licenseInformation: 'https://registry.opendata.aws/copernicus-dem/',
  publicationRequiresAttributionReview: true,
});

/** Point ownership is west-inclusive and north-inclusive after provider edge removal. */
export function copernicusTileAt(latitude, longitude, resolution = 30) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw TypeError('Finite DEM coordinates required');
  if (latitude < -90 || latitude > 90 || ![30, 90].includes(resolution)) throw RangeError('DEM source coordinate/resolution');
  if (latitude === -90) return null;
  const reduced = longitude % 360;
  const lon = reduced < -180 ? reduced + 360 : reduced >= 180 ? reduced - 360 : reduced;
  const south = Math.ceil(latitude) - 1, west = Math.floor(lon) || 0;
  const row = `${south < 0 ? 'S' : 'N'}${String(Math.abs(south)).padStart(2, '0')}_00`;
  const col = `${west < 0 ? 'W' : 'E'}${String(Math.abs(west)).padStart(3, '0')}_00`;
  const id = `Copernicus_DSM_COG_${resolution === 30 ? '10' : '30'}_${row}_${col}_DEM`;
  return Object.freeze({ id, shortId: row.slice(0, -3) + col.slice(0, -3), resolution, south, west,
    bounds: Object.freeze({ south, north: south + 1, west, east: west + 1 }),
    url: `https://copernicus-dem-${resolution}m.s3.amazonaws.com/${id}/${id}.tif` });
}

export function validateCopernicusImage(image, address) {
  if (!address || ![30, 90].includes(address.resolution)) throw Error('Copernicus source resolution');
  if (!Number.isInteger(address.bounds?.west) || address.bounds.west < -180 || address.bounds.west >= 180
    || !Number.isInteger(address.bounds?.north) || address.bounds.north < -89 || address.bounds.north > 90) {
    throw Error('Copernicus source bounds');
  }
  const origin = image.getOrigin(), resolution = image.getResolution(), keys = image.getGeoKeys();
  const sourceWidth = image.getWidth(), sourceHeight = image.getHeight();
  const height = address.resolution === 30 ? 3600 : 1200;
  const widths = address.resolution === 30 ? [3600, 2400, 1800, 1200, 720, 360] : [1200, 800, 600, 400, 240, 120];
  if (!widths.includes(sourceWidth) || sourceHeight !== height || image.getSamplesPerPixel() !== 1
    || image.getBitsPerSample(0) !== 32 || image.getSampleFormat(0) !== 3
    || keys.GTModelTypeGeoKey !== 2 || keys.GeographicTypeGeoKey !== 4326 || keys.GTRasterTypeGeoKey !== 2
    || origin[0] !== address.bounds.west || origin[1] !== address.bounds.north
    || ![resolution[0], resolution[1]].every(Number.isFinite)
    || Math.abs(resolution[0] - 1 / sourceWidth) > 1e-15
    || Math.abs(resolution[1] + 1 / sourceHeight) > 1e-15) {
    throw Error('Copernicus point raster geometry/format mismatch');
  }
  const nodata = image.getGDALNoData();
  if (nodata !== null && (typeof nodata !== 'number' || nodata === Infinity || nodata === -Infinity)) throw Error('Copernicus nodata format');
  return { origin, resolution, sourceWidth, sourceHeight, nodata };
}

/** Bilinear point samples: no half-cell shift, invented clamp, or zero-filled missing neighbor. */
export function sampleCopernicusWindow({ raster, window, origin, resolution, sourceWidth, sourceHeight, nodata = null }, lat, lon) {
  if (![lat, lon].every(Number.isFinite)) throw TypeError('DEM sample coordinates');
  if (!Array.isArray(window) || window.length !== 4 || !window.every(Number.isInteger)
    || !Number.isInteger(sourceWidth) || !Number.isInteger(sourceHeight)
    || window[0] < 0 || window[1] < 0 || window[2] > sourceWidth || window[3] > sourceHeight
    || window[2] <= window[0] || window[3] <= window[1]
    || !(raster instanceof Float32Array) || raster.length !== (window[2] - window[0]) * (window[3] - window[1])
    || ![origin?.[0], origin?.[1], resolution?.[0], resolution?.[1]].every(Number.isFinite)
    || !(resolution[0] > 0) || !(resolution[1] < 0)
    || nodata !== null && typeof nodata !== 'number') throw Error('DEM decoded window');
  let gx = (lon - origin[0]) / resolution[0], gy = (lat - origin[1]) / resolution[1];
  // Snap only f64 arithmetic noise at exact grid points, never a physical source edge.
  if (Math.abs(gx - Math.round(gx)) < 1e-9) gx = Math.round(gx);
  if (Math.abs(gy - Math.round(gy)) < 1e-9) gy = Math.round(gy);
  if (gx < 0 || gy < 0 || gx > sourceWidth - 1 || gy > sourceHeight - 1) return null;
  const x = Math.floor(gx), y = Math.floor(gy), fx = gx - x, fy = gy - y;
  let result = 0;
  for (const [dx, dy, weight] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
    if (!weight) continue;
    const sx = x + dx - window[0], sy = y + dy - window[1];
    if (sx < 0 || sy < 0 || sx >= window[2] - window[0] || sy >= window[3] - window[1]) {
      throw Error('DEM decoded halo unavailable');
    }
    const value = raster[sy * (window[2] - window[0]) + sx];
    if (nodata !== null && (Object.is(value, nodata) || Number.isNaN(value) && Number.isNaN(nodata))) return null;
    if (!Number.isFinite(value) || value < -12000 || value > 10000) throw Error('DEM elevation invalid');
    result += value * weight;
  }
  return result;
}
