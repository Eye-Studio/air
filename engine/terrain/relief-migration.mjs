const axes = ['x', 'y', 'z'];
const copy = value => {
  if (!value || !axes.every(axis => Number.isFinite(value[axis]))) throw TypeError('Surface migration vector');
  return { x: value.x, y: value.y, z: value.z };
};
const equal = (a, b) => axes.every(axis => a[axis] === b[axis]);

/** Preserve geodetic clearance and velocity during a one-time source refinement. */
export function prepareReliefMigration({ body, previous, next, physicsArgs, prepareWorld }) {
  if (!Number.isFinite(body?.radius) || body.radius < 100000
    || typeof previous?.sampleHeight !== 'function' || typeof next?.sampleHeight !== 'function'
    || typeof prepareWorld !== 'function') throw TypeError('Surface migration inputs');
  const center = copy(body.center), records = [], anchors = new Map();
  const originalSpheres = [...physicsArgs.spheres], originalObjects = [...physicsArgs.sceneObjects];
  const originalAnchors = originalObjects.map(object => object.surfaceAnchor);
  function shifted(position) {
    const old = copy(position), relative = axes.map(axis => old[axis] - center[axis]);
    const distance = Math.hypot(...relative);
    if (!(distance > body.radius / 2)) throw RangeError('Surface migration body position');
    const lat = Math.asin(Math.max(-1, Math.min(1, relative[1] / distance))) * 180 / Math.PI;
    const lon = Math.atan2(relative[0], relative[2]) * 180 / Math.PI;
    const delta = next.sampleHeight(lat, lon) - previous.sampleHeight(lat, lon);
    if (!Number.isFinite(delta)) throw RangeError('Surface migration height');
    return Object.fromEntries(axes.map((axis, i) => [axis, old[axis] + relative[i] / distance * delta]));
  }
  const spheres = physicsArgs.spheres.map(sphere => {
    const old = copy(sphere.pos), position = shifted(old), velocity = copy(sphere.vel);
    const prev = sphere.prevPos ? copy(sphere.prevPos) : null;
    const prevPosition = prev ? Object.fromEntries(axes.map(axis => [axis, prev[axis] + (position[axis] - old[axis])])) : null;
    records.push({ owner: sphere, key: 'pos', target: sphere.pos, old, position, velocityTarget: sphere.vel, velocity,
      ...(prev ? { prevTarget: sphere.prevPos, prev, prevPosition } : {}) });
    return { ...sphere, pos: position, vel: velocity, ...(prev ? { prevPos: prevPosition } : {}) };
  });
  const sceneObjects = physicsArgs.sceneObjects.map(object => {
    if (object.type !== 'box') throw TypeError('Surface migration requires explicit box attachments');
    const old = copy(object.center);
    let position;
    if (object.surfaceAnchor) {
      let anchor = anchors.get(object.surfaceAnchor);
      if (!anchor) {
        const previousAnchor = copy(object.surfaceAnchor), nextAnchor = shifted(previousAnchor);
        anchor = { previous: previousAnchor, next: nextAnchor };
        anchors.set(object.surfaceAnchor, anchor);
        records.push({ target: object.surfaceAnchor, old: previousAnchor, position: nextAnchor });
      }
      position = Object.fromEntries(axes.map(axis => [axis, old[axis] + (anchor.next[axis] - anchor.previous[axis])]));
    } else position = shifted(old);
    records.push({ owner: object, key: 'center', target: object.center, old, position });
    return { ...object, center: position };
  });
  const nextArgs = { ...physicsArgs, spheres, sceneObjects, player: spheres[physicsArgs.playerIndex] };
  const world = prepareWorld(nextArgs);
  let status = 'staged', disposed = false;
  return {
    args: nextArgs,
    commit() {
      if (disposed || status !== 'staged') throw Error('Surface migration closed');
      if (physicsArgs.spheres.length !== originalSpheres.length || physicsArgs.sceneObjects.length !== originalObjects.length
        || originalSpheres.some((sphere, i) => physicsArgs.spheres[i] !== sphere)
        || originalObjects.some((object, i) => physicsArgs.sceneObjects[i] !== object)
        || originalObjects.some((object, i) => object.surfaceAnchor !== originalAnchors[i])
        || records.some(record => (record.owner && record.owner[record.key] !== record.target) || !equal(record.target, record.old)
          || record.velocity && (record.owner.vel !== record.velocityTarget || !equal(record.velocityTarget, record.velocity))
          || record.prev && (record.owner.prevPos !== record.prevTarget || !equal(record.prevTarget, record.prev)))) {
        throw Error('Surface migration live pose changed');
      }
      world.commit(); status = 'committed';
      for (const record of records) {
        Object.assign(record.target, record.position);
        if (record.prev) Object.assign(record.prevTarget, record.prevPosition);
      }
    },
    rollback() {
      if (disposed || !['staged', 'committed'].includes(status)) throw Error('Surface migration rollback closed');
      // Validate/revert the solver first: a stale rejection must not rewind
      // host poses after the replacement world has already advanced.
      world.rollback();
      if (status === 'committed') for (const record of records) {
        Object.assign(record.target, record.old);
        if (record.prev) Object.assign(record.prevTarget, record.prev);
      }
      status = 'rolledback';
    },
    dispose() { if (disposed) return; disposed = true; world.dispose(); },
  };
}
