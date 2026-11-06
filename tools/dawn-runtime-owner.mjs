/** dawn.node's native instance is owned by create()'s JS object, not its devices. */
export async function withDawnRuntime(gpu, run) {
  if (!gpu || typeof gpu !== 'object' || typeof run !== 'function') throw TypeError('Dawn runtime and callback required');
  const key = Symbol('AirDawnRuntime');
  globalThis[key] = gpu;
  try { return await run(gpu); }
  finally { delete globalThis[key]; }
}
