/** Preflight every view before opening an encoder. A missing mesh is a deferred
 * frame, never an exclusive shader miss standing in for the planet. Generation
 * and buffer identity remain checked through uniform writes and submission.
 */
export function createPlanetMeshFrameAdmission(source, { maxViews = 3 } = {}) {
  if (typeof source?.getPlanetMeshSceneGeneration !== 'function' || typeof source?.writePlanetMeshView !== 'function'
    || !Number.isInteger(maxViews) || maxViews < 1 || maxViews > 3) throw TypeError('Planet mesh frame admission ports');
  let planned = null, active = null, waited = true, rendered = false;
  const generation = () => source.getPlanetMeshSceneGeneration();
  const matches = plan => plan && generation() === plan.generation && source.terrainBuffer === plan.buffer;
  function defer() { planned = null; waited = true; return false; }
  const reject = () => {
    const error = Error('Exclusive planet mesh frame was not admitted'); error.code = 'AIR_PLANET_MESH_NOT_ADMITTED'; return error;
  };
  return Object.freeze({
    prepare(views, { skipSceneRender = false } = {}) {
      if (active) throw Error('Planet mesh preflight requires idle renderer');
      planned = null;
      if (!Array.isArray(views) || views.length > maxViews || typeof skipSceneRender !== 'boolean'
        || skipSceneRender && views.length) throw TypeError('Planet mesh view list');
      const version = generation();
      if (!Number.isInteger(version) || version < 1 || version >= 2 ** 24
        || skipSceneRender && (!rendered || waited) || !skipSceneRender && !views.length) return defer();
      for (const view of views) {
        if (!view?.camPos || !['x','y','z'].every(key => Number.isFinite(view.camPos[key]))
          || view.bodyCenter && !['x','y','z'].every(key => Number.isFinite(view.bodyCenter[key]))) throw TypeError('Planet mesh view coordinates');
      }
      const buffer = source.terrainBuffer;
      const headers = views.map((view, slot) => source.writePlanetMeshView(slot, view.camPos, view.bodyCenter));
      if (headers.some(header => !Number.isInteger(header) || header <= 0 || header >= 2 ** 24 || header % 64 !== 0)
        || new Set(headers).size !== headers.length) return defer();
      const plan = { views: views.slice(), headers, buffer, generation: version, skipSceneRender };
      if (!matches(plan)) return defer();
      planned = plan; return true;
    },
    begin(viewCount, skipSceneRender) {
      const plan = planned; planned = null;
      if (active || !matches(plan) || plan.views.length !== viewCount || plan.skipSceneRender !== skipSceneRender) {
        waited = true; throw reject();
      }
      active = plan; const reset = waited; waited = false; return reset;
    },
    header(slot, view) {
      if (!matches(active) || active.skipSceneRender || active.views[slot] !== view) throw reject();
      return active.headers[slot];
    },
    validate() { if (!matches(active)) throw reject(); },
    finish({ rendered: didRender = false } = {}) {
      if (!matches(active)) throw reject();
      if (didRender && !active.skipSceneRender) rendered = true;
      active = null;
    },
    abort() { active = planned = null; waited = true; },
    status: () => ({ state: active ? 'encoding' : planned ? 'prepared' : waited ? 'waiting' : 'idle',
      generation: generation(), rendered }),
  });
}
