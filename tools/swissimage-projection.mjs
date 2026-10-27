import proj4 from 'proj4';

// Swiss oblique Mercator and official CH1903+ -> CHTRS95 geocentric translations.
// Static WGS84 approximation: no epoch/plate correction or centimetre accuracy claim.
export const SWISS_LV95 =
  '+proj=somerc +lat_0=46.95240555555556 +lon_0=7.439583333333333 ' +
  '+k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel ' +
  '+towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs';
const transform = proj4('EPSG:4326', SWISS_LV95);

export function geographicToSwiss(latitude, longitude) {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < 45 ||
    latitude > 49 ||
    longitude < 5 ||
    longitude > 12
  ) {
    throw RangeError('Swiss projection requires finite regional latitude/longitude');
  }
  return transform.forward([longitude, latitude]);
}

export function swissToGeographic(easting, northing) {
  if (
    !Number.isFinite(easting) ||
    !Number.isFinite(northing) ||
    easting < 2300000 ||
    easting > 3000000 ||
    northing < 900000 ||
    northing > 1500000
  ) {
    throw RangeError('Swiss projection requires regional metre coordinates');
  }
  const [longitude, latitude] = transform.inverse([easting, northing]);
  return { latitude, longitude };
}
