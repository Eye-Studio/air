// Diagnostic camera placement uses the authored water frame, not terrain height.
export function createLakeQaCamera(water, underwater = false, lookDown = false) {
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
    aim: lookDown ? point(water.baseLevel - 6, -water.lakeRadius * 0.35 + 3)
      : underwater ? point(water.baseLevel + 6, -water.lakeRadius * 0.35 + 3)
      : point(water.baseLevel + 1.5, 0),
    up: { ...up },
    cameraMeanPlaneHeight: underwater ? -2 : 2,
  };
}

export function createLakeQaWitnesses(water) {
  createLakeQaCamera(water);
  const { origin, east, up, south } = water.transform;
  return [
    { x: 0, z: 1.3, height: -2.5, radius: 1, color: { r: 0.9, g: 0.9, b: 0.9 } },
    { x: -1.5, z: 3, height: 0, radius: 0.7, color: { r: 0.9, g: 0.12, b: 0.035 } },
  ].map(witness => {
    const height = water.baseLevel + witness.height;
    const z = -water.lakeRadius * 0.35 + witness.z;
    return {
      radius: witness.radius, color: witness.color,
      pos: {
        x: origin.x + east.x * witness.x + up.x * height + south.x * z,
        y: origin.y + east.y * witness.x + up.y * height + south.y * z,
        z: origin.z + east.z * witness.x + up.z * height + south.z * z,
      },
    };
  });
}

if (typeof window !== 'undefined') window.EngineLakeQA = { createLakeQaCamera, createLakeQaWitnesses };
