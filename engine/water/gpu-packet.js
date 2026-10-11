(function () {
  /**
   * Shared GPU water-surface packet: fixed 32-float header as storage.
   * Separate binding from terrain. One body capacity for the initial ABI.
   * No wave simulation, optical transport, or renderer activation.
   */
  const VERSION = 1;
  const PHASE_VERSION = 2;
  const FLOATS = 32;
  const HEADER_FLOATS = FLOATS;
  const CAPACITY_BYTES = 128;
  const CAPACITY_FLOATS = FLOATS;
  const MAX_BODIES = 1;
  const MODE_SURFACE_WAVES = 'surface-waves';
  const DEFAULT_ROUGHNESS = 0.04;
  const DEFAULT_STORM = 0.15;
  const DEFAULT_WIND_SPEED = 4;
  const DEFAULT_SURFACE_ITERATIONS = 128;
  const MAX_SURFACE_ITERATIONS = 256;
  const DEFAULT_WIND_DIR = Object.freeze({ x: 1, z: 0 });
  const UNIT_ABS = 1e-4;
  const ORTHONORMAL_ABS = 1e-4;

  const HDR_VERSION = 0;
  const HDR_ENABLED = 1;
  const HDR_RESERVED_2 = 2;
  const HDR_BASE_LEVEL = 3;
  const HDR_RADIUS = 4;
  const HDR_ROUGHNESS = 5;
  const HDR_IOR = 6;
  const HDR_STORM = 7;
  const HDR_ORIGIN_X = 8;
  const HDR_ORIGIN_Y = 9;
  const HDR_ORIGIN_Z = 10;
  const HDR_RESERVED_11 = 11;
  const HDR_EAST_X = 12;
  const HDR_EAST_Y = 13;
  const HDR_EAST_Z = 14;
  const HDR_RESERVED_15 = 15;
  const HDR_UP_X = 16;
  const HDR_UP_Y = 17;
  const HDR_UP_Z = 18;
  const HDR_RESERVED_19 = 19;
  const HDR_SOUTH_X = 20;
  const HDR_SOUTH_Y = 21;
  const HDR_SOUTH_Z = 22;
  const HDR_RESERVED_23 = 23;
  const HDR_ABSORPTION_R = 24;
  const HDR_ABSORPTION_G = 25;
  const HDR_ABSORPTION_B = 26;
  const HDR_RESERVED_27 = 27;
  const HDR_WIND_DIR_X = 28;
  const HDR_WIND_DIR_Z = 29;
  const HDR_WIND_SPEED = 30;
  const HDR_SURFACE_ITERATIONS = 31;

  function finiteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new RangeError(`EngineWaterGpuPacket: ${label} must be a finite number`);
    }
    return value;
  }

  function vec3(src, label) {
    if (!src || typeof src !== 'object') {
      throw new RangeError(`EngineWaterGpuPacket: ${label} must be an xyz object`);
    }
    return {
      x: finiteNumber(src.x, `${label}.x`),
      y: finiteNumber(src.y, `${label}.y`),
      z: finiteNumber(src.z, `${label}.z`),
    };
  }

  function dot3(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function cross3(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function hypot3(v) {
    return Math.hypot(v.x, v.y, v.z);
  }

  function nearUnit(v, label) {
    const len = hypot3(v);
    if (!Number.isFinite(len) || Math.abs(len - 1) > UNIT_ABS) {
      throw new RangeError(`EngineWaterGpuPacket: ${label} must be unit length`);
    }
  }

  function nearZero(n, label) {
    if (!Number.isFinite(n) || Math.abs(n) > ORTHONORMAL_ABS) {
      throw new RangeError(`EngineWaterGpuPacket: ${label} is not orthonormal`);
    }
  }

  function nearVec(a, b, label) {
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > UNIT_ABS) {
      throw new RangeError(`EngineWaterGpuPacket: ${label}`);
    }
  }

  function validateTransform(transform) {
    if (!transform || typeof transform !== 'object') {
      throw new RangeError('EngineWaterGpuPacket: transform required');
    }
    const origin = vec3(transform.origin, 'transform.origin');
    const east = vec3(transform.east, 'transform.east');
    const up = vec3(transform.up, 'transform.up');
    const south = vec3(transform.south, 'transform.south');
    nearUnit(east, 'transform.east');
    nearUnit(up, 'transform.up');
    nearUnit(south, 'transform.south');
    nearZero(dot3(east, up), 'east·up');
    nearZero(dot3(east, south), 'east·south');
    nearZero(dot3(up, south), 'up·south');
    const eastCrossUp = cross3(east, up);
    nearVec(eastCrossUp, south, 'transform is not right-handed east/up/south (east×up≠south)');
    return { origin, east, up, south };
  }

  function clampUnitInterval(value, label, fallback) {
    const v = value == null ? fallback : finiteNumber(value, label);
    if (!(v >= 0) || v > 1) {
      throw new RangeError(`EngineWaterGpuPacket: ${label} must be in [0, 1]`);
    }
    return v;
  }

  function normalizeWindXZ(dir, label) {
    if (!dir || typeof dir !== 'object') {
      throw new RangeError(`EngineWaterGpuPacket: ${label} must be an xz object`);
    }
    const x = finiteNumber(dir.x, `${label}.x`);
    const z = finiteNumber(dir.z, `${label}.z`);
    const len = Math.hypot(x, z);
    if (!(len > 0) || !Number.isFinite(len)) {
      throw new RangeError(`EngineWaterGpuPacket: ${label} must be nonzero`);
    }
    return { x: x / len, z: z / len };
  }

  function writeDisabledHeader(out) {
    out.fill(0);
    out[HDR_VERSION] = VERSION;
    out[HDR_ENABLED] = 0;
    return out;
  }

  /** Disabled packet: 32-float header (enabled=0). */
  function packDisabled() {
    return writeDisabledHeader(new Float32Array(FLOATS));
  }

  /** Keep temporal arguments bounded in host f64 without changing the header size. */
  function writeTemporalPhases(packet, timeSeconds) {
    finiteNumber(timeSeconds, 'timeSeconds');
    if (!(packet instanceof Float32Array) || packet.length < HEADER_FLOATS) {
      throw new RangeError('EngineWaterGpuPacket: temporal phases require a header');
    }
    if (packet[HDR_ENABLED] < 0.5) return packet;
    const model = window.EngineWaterWaveModel;
    if (!model || model.BANDS.length !== 4) throw new Error('Water temporal phases require the four-band model');
    for (let i = 0; i < model.BANDS.length; i++) {
      const phase = model.bandOmega(model.BANDS[i]) * timeSeconds;
      if (!Number.isFinite(phase)) throw new RangeError('Water temporal phase overflow');
      packet[15 + 4 * i] = phase % (2 * Math.PI);
    }
    packet[HDR_VERSION] = PHASE_VERSION;
    return packet;
  }

  /**
   * Pack water body descriptors for GPU storage.
   * @param {Array|null|undefined} waterBodies list of surface-wave descriptors, or empty/null
   * @param {object} [renderOrigin] explicit scene renderOrigin {x,y,z}; required when enabled
   * @returns {Float32Array} exactly 32 floats
   */
  function pack(waterBodies, renderOrigin) {
    if (waterBodies == null || (Array.isArray(waterBodies) && waterBodies.length === 0)) {
      return packDisabled();
    }
    if (!Array.isArray(waterBodies)) {
      throw new RangeError('EngineWaterGpuPacket: waterBodies must be an Array when provided');
    }
    if (waterBodies.length > MAX_BODIES) {
      throw new RangeError(
        `EngineWaterGpuPacket: at most ${MAX_BODIES} water body (bounded initial capacity; no silent drop)`
      );
    }
    if (renderOrigin == null) {
      throw new RangeError(
        'EngineWaterGpuPacket: enabled body requires explicit renderOrigin (no implicit zero)'
      );
    }
    const originRef = vec3(renderOrigin, 'renderOrigin');
    const body = waterBodies[0];
    if (!body || typeof body !== 'object') {
      throw new RangeError('EngineWaterGpuPacket: water body descriptor required');
    }
    if (body.mode !== MODE_SURFACE_WAVES) {
      throw new RangeError('EngineWaterGpuPacket: mode must be surface-waves');
    }
    const baseLevel = finiteNumber(body.baseLevel, 'baseLevel');
    const lakeRadius = finiteNumber(body.lakeRadius, 'lakeRadius');
    if (!(lakeRadius > 0)) {
      throw new RangeError('EngineWaterGpuPacket: lakeRadius must be > 0');
    }
    const frame = validateTransform(body.transform);
    const medium = body.medium;
    if (!medium || typeof medium !== 'object') {
      throw new RangeError('EngineWaterGpuPacket: medium required');
    }
    const ior = finiteNumber(medium.ior, 'medium.ior');
    if (!(ior > 1)) {
      throw new RangeError('EngineWaterGpuPacket: medium.ior must be > 1');
    }
    let absorption;
    if (Array.isArray(medium.absorptionPerMeter)) {
      if (medium.absorptionPerMeter.length !== 3) {
        throw new RangeError('EngineWaterGpuPacket: absorptionPerMeter needs 3 nonnegative values');
      }
      absorption = [
        finiteNumber(medium.absorptionPerMeter[0], 'absorptionPerMeter[0]'),
        finiteNumber(medium.absorptionPerMeter[1], 'absorptionPerMeter[1]'),
        finiteNumber(medium.absorptionPerMeter[2], 'absorptionPerMeter[2]'),
      ];
    } else if (medium.absorptionPerMeter && typeof medium.absorptionPerMeter === 'object') {
      absorption = [
        finiteNumber(medium.absorptionPerMeter.x ?? medium.absorptionPerMeter.r, 'absorption.r'),
        finiteNumber(medium.absorptionPerMeter.y ?? medium.absorptionPerMeter.g, 'absorption.g'),
        finiteNumber(medium.absorptionPerMeter.z ?? medium.absorptionPerMeter.b, 'absorption.b'),
      ];
    } else {
      throw new RangeError('EngineWaterGpuPacket: absorptionPerMeter needs 3 nonnegative values');
    }
    if (absorption.some((v) => !(v >= 0))) {
      throw new RangeError('EngineWaterGpuPacket: absorptionPerMeter must be nonnegative');
    }
    const roughness = clampUnitInterval(body.roughness, 'roughness', DEFAULT_ROUGHNESS);
    const storm = clampUnitInterval(body.storm, 'storm', DEFAULT_STORM);
    const windDir = normalizeWindXZ(
      body.windDirection == null ? DEFAULT_WIND_DIR : body.windDirection,
      'windDirection'
    );
    const windSpeed = body.windSpeed == null
      ? DEFAULT_WIND_SPEED
      : finiteNumber(body.windSpeed, 'windSpeed');
    if (!(windSpeed >= 0)) {
      throw new RangeError('EngineWaterGpuPacket: windSpeed must be >= 0');
    }
    const surfaceIterations = body.surfaceIterations == null ? DEFAULT_SURFACE_ITERATIONS
      : finiteNumber(body.surfaceIterations, 'surfaceIterations');
    if (!Number.isInteger(surfaceIterations) || surfaceIterations < DEFAULT_SURFACE_ITERATIONS
      || surfaceIterations > MAX_SURFACE_ITERATIONS) {
      throw new RangeError('EngineWaterGpuPacket: surfaceIterations must be an integer in [128,256]');
    }

    // Body is centered on transform.origin (islandCenter offset is local authored data, not ABI).
    const out = new Float32Array(FLOATS);
    out[HDR_VERSION] = VERSION;
    out[HDR_ENABLED] = 1;
    const diagnosticMode = body.diagnosticMode ?? 0;
    if (!Number.isInteger(diagnosticMode) || diagnosticMode < 0 || diagnosticMode > 2) {
      throw new RangeError('EngineWaterGpuPacket: diagnosticMode must be an integer in [0,2]');
    }
    out[HDR_RESERVED_2] = diagnosticMode;
    out[HDR_BASE_LEVEL] = baseLevel;
    out[HDR_RADIUS] = lakeRadius;
    out[HDR_ROUGHNESS] = roughness;
    out[HDR_IOR] = ior;
    out[HDR_STORM] = storm;
    // f64 subtract before f32 store — never invent global f32 first.
    out[HDR_ORIGIN_X] = frame.origin.x - originRef.x;
    out[HDR_ORIGIN_Y] = frame.origin.y - originRef.y;
    out[HDR_ORIGIN_Z] = frame.origin.z - originRef.z;
    out[HDR_RESERVED_11] = 0;
    out[HDR_EAST_X] = frame.east.x;
    out[HDR_EAST_Y] = frame.east.y;
    out[HDR_EAST_Z] = frame.east.z;
    out[HDR_RESERVED_15] = 0;
    out[HDR_UP_X] = frame.up.x;
    out[HDR_UP_Y] = frame.up.y;
    out[HDR_UP_Z] = frame.up.z;
    out[HDR_RESERVED_19] = 0;
    out[HDR_SOUTH_X] = frame.south.x;
    out[HDR_SOUTH_Y] = frame.south.y;
    out[HDR_SOUTH_Z] = frame.south.z;
    out[HDR_RESERVED_23] = 0;
    out[HDR_ABSORPTION_R] = absorption[0];
    out[HDR_ABSORPTION_G] = absorption[1];
    out[HDR_ABSORPTION_B] = absorption[2];
    out[HDR_RESERVED_27] = 0;
    out[HDR_WIND_DIR_X] = windDir.x;
    out[HDR_WIND_DIR_Z] = windDir.z;
    out[HDR_WIND_SPEED] = windSpeed;
    out[HDR_SURFACE_ITERATIONS] = surfaceIterations;

    if (!out.every(Number.isFinite)) {
      throw new RangeError('EngineWaterGpuPacket: float32 overflow after pack');
    }
    return out;
  }

  const api = {
    VERSION,
    PHASE_VERSION,
    FLOATS,
    HEADER_FLOATS,
    CAPACITY_BYTES,
    CAPACITY_FLOATS,
    MAX_BODIES,
    MODE_SURFACE_WAVES,
    DEFAULT_ROUGHNESS,
    DEFAULT_STORM,
    DEFAULT_WIND_SPEED,
    DEFAULT_SURFACE_ITERATIONS,
    MAX_SURFACE_ITERATIONS,
    HDR_VERSION,
    HDR_ENABLED,
    HDR_RESERVED_2,
    HDR_BASE_LEVEL,
    HDR_RADIUS,
    HDR_ROUGHNESS,
    HDR_IOR,
    HDR_STORM,
    HDR_ORIGIN_X,
    HDR_ORIGIN_Y,
    HDR_ORIGIN_Z,
    HDR_RESERVED_11,
    HDR_EAST_X,
    HDR_EAST_Y,
    HDR_EAST_Z,
    HDR_RESERVED_15,
    HDR_UP_X,
    HDR_UP_Y,
    HDR_UP_Z,
    HDR_RESERVED_19,
    HDR_SOUTH_X,
    HDR_SOUTH_Y,
    HDR_SOUTH_Z,
    HDR_RESERVED_23,
    HDR_ABSORPTION_R,
    HDR_ABSORPTION_G,
    HDR_ABSORPTION_B,
    HDR_RESERVED_27,
    HDR_WIND_DIR_X,
    HDR_WIND_DIR_Z,
    HDR_WIND_SPEED,
    HDR_SURFACE_ITERATIONS,
    packDisabled,
    writeTemporalPhases,
    pack,
  };

  if (typeof window !== 'undefined') window.EngineWaterGpuPacket = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
