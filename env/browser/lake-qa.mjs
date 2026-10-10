// Diagnostic camera placement uses the authored water frame, not terrain height.
export function createLakeQaCamera(water, underwater = false) {
  if (!water || !Number.isFinite(water.baseLevel) ||
      !Number.isFinite(water.lakeRadius) || water.lakeRadius <= 0) {
    throw new RangeError('Lake QA requires a finite authored water body');
  }
  const { origin, east, up, south } = water.transform || {};
  for (const axis of [origin, east, up, south]) {
    if (!axis || ![axis.x, axis.y, axis.z].every(Number.isFinite)) {
      throw new RangeError('Lake QA requires a finite water frame');
    }
  }
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  if ([east, up, south].some(axis => Math.abs(dot(axis, axis) - 1) > 1e-6) ||
      [dot(east, up), dot(east, south), dot(up, south)].some(value => Math.abs(value) > 1e-6)) {
    throw new RangeError('Lake QA requires an orthonormal water frame');
  }
  const point = (height, z) => ({
    x: origin.x + up.x * height + south.x * z,
    y: origin.y + up.y * height + south.y * z,
    z: origin.z + up.z * height + south.z * z,
  });
  return {
    eye: point(water.baseLevel + (underwater ? -2 : 2), -water.lakeRadius * 0.35),
    // Underwater must look through the Snell window, not along a TIR horizon.
    aim: underwater ? point(water.baseLevel + 6, -water.lakeRadius * 0.35 + 3)
      : point(water.baseLevel + 1.5, 0),
    up: { ...up },
    cameraMeanPlaneHeight: underwater ? -2 : 2,
  };
}

// Planet-local elevations remain meaningful when the lake is not at world +Y.
export function createLakeQaAtmosphereProfile(water, profile) {
  const elevations = { 'day-horizon': 45, 'sunset-horizon': -1, 'night-horizon': -18 };
  if (!Object.hasOwn(elevations, profile)) throw new RangeError('Unknown Lake atmosphere QA profile');
  const camera = createLakeQaCamera(water);
  const { east, south, up } = water.transform;
  const elevation = elevations[profile] * Math.PI / 180;
  return {
    ...camera,
    aim: {
      x: camera.eye.x + south.x * water.lakeRadius,
      y: camera.eye.y + south.y * water.lakeRadius,
      z: camera.eye.z + south.z * water.lakeRadius,
    },
    sunDirection: {
      x: up.x * Math.sin(elevation) + east.x * Math.cos(elevation),
      y: up.y * Math.sin(elevation) + east.y * Math.cos(elevation),
      z: up.z * Math.sin(elevation) + east.z * Math.cos(elevation),
    },
    localSunElevationDegrees: elevations[profile],
    profile,
  };
}

if (typeof window !== 'undefined') window.EngineLakeQA = { createLakeQaCamera, createLakeQaAtmosphereProfile };
