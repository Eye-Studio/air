(function () {
  'use strict';
  function once(params, key) {
    const values = params.getAll(key);
    if (values.length !== 1 || !values[0].trim()) throw new RangeError(`Scene location requires one nonempty ${key}`);
    return values[0].trim();
  }
  function parse(search, { scene, rocketMission = false } = {}) {
    const params = new URLSearchParams(search);
    if (!params.has('spawnLat') && !params.has('spawnLon')) return null;
    if (scene !== 'earth' || rocketMission !== false) throw new RangeError('Scene location spawn requires earth without rocketMission');
    const relief = params.getAll('globalRelief');
    if (relief.length !== 1 || relief[0] !== '1') throw new RangeError('Scene location spawn requires globalRelief=1');
    const latDeg = Number(once(params, 'spawnLat'));
    const lonDeg = Number(once(params, 'spawnLon'));
    if (![latDeg, lonDeg].every(Number.isFinite) || Math.abs(latDeg) > 90)
      throw new RangeError('Scene location latitude/longitude');
    return Object.freeze({ latDeg, lonDeg: ((lonDeg % 360 + 540) % 360) - 180 });
  }
  window.EngineSceneLocation = Object.freeze({ parse });
})();
