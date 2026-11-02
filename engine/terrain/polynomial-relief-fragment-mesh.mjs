import { createPolynomialPlanetMesh } from './source-aligned-planet-mesh.mjs';

const own = (object, name) => {
  const d = object && Object.getOwnPropertyDescriptor(object, name);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError('Relief fragment mesh data: ' + name);
  return d.value;
};

/** Consume the provider's numeric allowance INSIDE the unchanged positional
 * budget. This is not permission to merge/admit independently cooked fragments.
 */
export function createPolynomialReliefFragmentMesh(fragment, options = {}) {
  const domain = own(fragment, 'rectangle'), interpolation = own(fragment, 'interpolation');
  const allowance = own(own(interpolation, 'sourceNumeric'), 'allowanceMeters');
  const west = own(domain, 'west'), east = own(domain, 'east'), north = own(domain, 'north'), south = own(domain, 'south');
  // Shift the interval as a whole; normalizing endpoints independently would
  // reverse a fragment crossing the longitude seam.
  const longitudeShiftDegrees = 360 * Math.floor((west + 180) / 360);
  const mesh = createPolynomialPlanetMesh({ ...options, patch: own(fragment, 'patch'), generation: own(fragment, 'generation'),
    radius: own(fragment, 'radius'), longitudeDegrees: [west - longitudeShiftDegrees, east - longitudeShiftDegrees],
    latitudeDegrees: [north, south], sourceHeightAllowanceMeters: allowance });
  return Object.freeze({ ...mesh, sourceDomain: Object.freeze({ west, east, north, south }), longitudeShiftDegrees });
}
