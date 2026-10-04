(function () {
  const packet = window.EngineWaterGpuPacket;
  if (!packet) throw new Error('EngineWaterGpuPacket required before water weather controls');
  const CONTROLS = Object.freeze([
    Object.freeze({ field: 'storm', id: 'waterStorm', label: 'Wave strength', unit: '',
      min: 0, max: 1, step: 0.01, default: packet.DEFAULT_STORM }),
    Object.freeze({ field: 'windSpeed', id: 'waterWindSpeed', label: 'Wind speed', unit: 'm/s',
      min: 0, max: 12, step: 0.1, default: packet.DEFAULT_WIND_SPEED }),
    Object.freeze({ field: 'windAzimuthDeg', id: 'waterWindAzimuth', label: 'Wind direction (+east toward +south)', unit: 'deg',
      min: -180, max: 180, step: 1, default: 0 }),
  ]);
  function createState(values = {}) {
    const result = {};
    for (const control of CONTROLS) {
      const value = values[control.field] === undefined ? control.default : values[control.field];
      if (!Number.isFinite(value) || value < control.min || value > control.max) {
        throw new RangeError(`Water weather ${control.field} must be finite in [${control.min}, ${control.max}]`);
      }
      result[control.field] = value;
    }
    return Object.freeze(result);
  }
  function applyToBody(body, values) {
    if (!body || body.mode !== packet.MODE_SURFACE_WAVES) {
      throw new RangeError('Water weather requires a surface-waves body');
    }
    const state = createState(values);
    const angle = state.windAzimuthDeg * Math.PI / 180;
    return Object.freeze({ ...body, storm: state.storm, windSpeed: state.windSpeed,
      windDirection: Object.freeze({ x: Math.cos(angle), z: Math.sin(angle) }) });
  }
  window.EngineWaterWeatherControls = Object.freeze({ CONTROLS, createState, applyToBody });
})();
