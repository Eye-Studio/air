(function () {
  'use strict';
  function once(params, key) {
    const values = params.getAll(key);
    if (values.length !== 1 || !values[0].trim()) throw new RangeError(`Scene location requires one nonempty ${key}`);
    return values[0].trim();
  }
  function reliefPolicy(search, { scene, rocketMission = false } = {}) {
    const params = new URLSearchParams(search);
    const defaultOn = scene === 'earth' || scene === 'orbit';
    const flag = (key, fallback) => {
      if (!params.has(key)) return fallback;
      const value = once(params, key);
      if (value !== '0' && value !== '1') throw new RangeError(`Scene location invalid ${key}`);
      return value === '1';
    };
    const global = scene !== 'lab-room' && scene !== 'forest' && flag('globalRelief', defaultOn);
    const fine = global && (scene === 'earth' || scene === 'orbit') && flag('fineRelief', defaultOn);
    const point = fine && flag('pointRelief', defaultOn);
    return Object.freeze({ global, fine, point });
  }
  function parse(search, { scene, rocketMission = false } = {}) {
    const params = new URLSearchParams(search);
    if (!params.has('spawnLat') && !params.has('spawnLon')) return null;
    if (scene !== 'earth' || rocketMission !== false) throw new RangeError('Scene location spawn requires earth without rocketMission');
    if (!reliefPolicy(search, { scene, rocketMission }).global) throw new RangeError('Scene location spawn requires global relief');
    const latDeg = Number(once(params, 'spawnLat'));
    const lonDeg = Number(once(params, 'spawnLon'));
    if (![latDeg, lonDeg].every(Number.isFinite) || Math.abs(latDeg) > 90)
      throw new RangeError('Scene location latitude/longitude');
    return Object.freeze({ latDeg, lonDeg: ((lonDeg % 360 + 540) % 360) - 180 });
  }
  window.EngineSceneLocation = Object.freeze({ parse, reliefPolicy });
})();
