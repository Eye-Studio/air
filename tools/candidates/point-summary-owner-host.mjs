/** QA injection uses the reviewed owner while keeping the ordinary app bundle. */
export function installPointSummaryOwnerHost({ window, ownerFactory, appendPointTraceSummaries }) {
  if (typeof ownerFactory?.createWebGPUSceneBuffers !== 'function'
    || typeof appendPointTraceSummaries !== 'function') throw Error('Summary owner dependencies required');
  window.EnginePointTracePacket = Object.freeze({ appendPointTraceSummaries });
  let current;
  Object.defineProperty(window, 'EngineWebGPUSceneBuffers', { configurable: true,
    get: () => current, set(value) {
      if (typeof value?.createWebGPUSceneBuffers !== 'function') throw Error('Scene buffer factory changed');
      current = Object.freeze({ ...value, createWebGPUSceneBuffers(device, options) {
        return ownerFactory.createWebGPUSceneBuffers(device, { ...options, pointTraceSummary: true });
      } });
    } });
}
