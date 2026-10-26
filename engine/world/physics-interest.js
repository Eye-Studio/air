(function () {
  'use strict';

  function fail(label) {
    throw new RangeError(`Physics interest: invalid ${label}`);
  }

  function finite(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(label);
    return value;
  }

  function vector(value, label) {
    if (!value || typeof value !== 'object') fail(label);
    for (const axis of ['x', 'y', 'z']) finite(value[axis], `${label}.${axis}`);
  }

  function indices(value, length, label) {
    if (!Array.isArray(value)) fail(label);
    const result = new Set();
    for (const index of value) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= length || result.has(index)) {
        fail(`${label} index`);
      }
      result.add(index);
    }
    return result;
  }

  function select(options) {
    if (!options || typeof options !== 'object') fail('options');
    const { focus, bodyCenter, spheres, sceneObjects, playerIndex = 0,
      enterRadius, exitRadius, previous } = options;
    vector(focus, 'focus');
    vector(bodyCenter, 'bodyCenter');
    finite(enterRadius, 'enterRadius');
    finite(exitRadius, 'exitRadius');
    if (!(enterRadius > 0) || exitRadius < enterRadius) fail('radius interval');
    if (!Array.isArray(spheres) || !Array.isArray(sceneObjects)) fail('source arrays');
    if (!Number.isSafeInteger(playerIndex) || playerIndex < 0 || playerIndex >= spheres.length) {
      fail('playerIndex');
    }
    if (previous !== undefined && (!previous || typeof previous !== 'object')) fail('previous');
    const oldSpheres = indices(previous === undefined ? [] : previous.sphereIndices,
      spheres.length, 'previous.sphereIndices');
    const oldObjects = indices(previous === undefined ? [] : previous.objectIndices,
      sceneObjects.length, 'previous.objectIndices');

    // Subtract world doubles directly: rebasing both operands first loses low bits.
    function nearby(center, radius, retained) {
      const distance = Math.max(0, Math.hypot(center.x - focus.x,
        center.y - focus.y, center.z - focus.z) - radius);
      return distance <= (retained ? exitRadius : enterRadius);
    }

    const sphereIndices = [];
    for (let i = 0; i < spheres.length; i++) {
      const sphere = spheres[i];
      if (!sphere || typeof sphere !== 'object') fail(`spheres[${i}]`);
      vector(sphere.pos, `spheres[${i}].pos`);
      finite(sphere.radius, `spheres[${i}].radius`);
      if (sphere.radius < 0) fail(`spheres[${i}].radius`);
      if (i === playerIndex || nearby(sphere.pos, sphere.radius, oldSpheres.has(i))) {
        sphereIndices.push(i);
      }
    }
    const objectIndices = [];
    for (let i = 0; i < sceneObjects.length; i++) {
      const object = sceneObjects[i];
      if (!object || typeof object !== 'object') fail(`sceneObjects[${i}]`);
      if (object.type !== 'box') {
        if (oldObjects.has(i)) fail('previous non-box index');
        continue;
      }
      vector(object.center, `sceneObjects[${i}].center`);
      vector(object.half, `sceneObjects[${i}].half`);
      if (object.half.x < 0 || object.half.y < 0 || object.half.z < 0) fail('box half bounds');
      const radius = Math.hypot(object.half.x, object.half.y, object.half.z);
      finite(radius, 'box bounding radius');
      if (nearby(object.center, radius, oldObjects.has(i))) objectIndices.push(i);
    }
    return Object.freeze({ sphereIndices: Object.freeze(sphereIndices),
      objectIndices: Object.freeze(objectIndices) });
  }

  window.EnginePhysicsInterest = Object.freeze({ select });
})();
