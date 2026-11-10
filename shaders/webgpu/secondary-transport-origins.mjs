import { useSecondarySkyOrigins } from './secondary-sky-origin.mjs';
import { useSecondaryPathAtmosphere } from './secondary-path-atmosphere.mjs';

const policy = 'secondary-origins-v1';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Explicit assembly step, after continuation generation and before optical adaptation. */
export function applySecondaryTransportOrigins(graph, dependencies) {
  if (!record(dependencies) || typeof dependencies.functionRange !== 'function'
      || typeof dependencies.selectStageModuleSource !== 'function') {
    throw new TypeError('Secondary transport origins require functionRange and selectStageModuleSource');
  }
  if (!record(graph) || !record(graph.files) || !record(graph.manifest)
      || typeof graph.manifest.entryPoint !== 'string'
      || !/^[A-Za-z_]\w*$/.test(graph.manifest.entryPoint)
      || !Object.keys(graph.files).length
      || Object.values(graph.files).some(source => typeof source !== 'string' || !source.trim())
      || !Array.isArray(graph.manifest.stages) || !graph.manifest.stages.length
      || graph.manifest.stages.some(name => typeof name !== 'string' || !Object.hasOwn(graph.files, name))
      || Object.keys(graph.files).some(name => !graph.manifest.stages.includes(name))) {
    throw new TypeError('Secondary transport origins require a transport graph with entry point and stage files');
  }
  if ('secondaryOriginPolicy' in graph.manifest) {
    throw new Error('Secondary transport origin policy already applied');
  }
  // Check every file before transforming: even an otherwise unchanged stage must be fresh.
  for (const source of Object.values(graph.files)) {
    if (/secondarySkyOrigin:v1|secondaryPathAtmosphere:v1|\bfn\s+(?:getSecondarySkyColorAt|secondarySunVisibilityAt|secondarySceneSunVisibilityAt|addSecondaryPathAtmosphereAt)\s*\(/.test(source)) {
      throw new Error('Secondary transport origins already applied to source');
    }
    if (/\bapertureStateCameraPos\s*\(/.test(source)) {
      throw new Error('Apply secondary transport origins before optical camera adaptation');
    }
  }
  const files = Object.fromEntries(Object.entries(graph.files).map(([name, source]) => {
    const sky = useSecondarySkyOrigins(source, dependencies.functionRange);
    const changed = useSecondaryPathAtmosphere(sky, dependencies.functionRange);
    const selected = changed === source ? source
      : dependencies.selectStageModuleSource(changed, graph.manifest.entryPoint);
    if (typeof selected !== 'string' || !selected.trim()) {
      throw new TypeError('Secondary transport selector must return WGSL source');
    }
    return [name, selected];
  }));
  return { ...graph, files, manifest: { ...graph.manifest, secondaryOriginPolicy: policy } };
}

const registration = Object.freeze({ apply: applySecondaryTransportOrigins });

export function registerSecondaryTransportOrigins(target) {
  if (!record(target)) throw new TypeError('Secondary transport origins require a shader global object');
  if ('EngineSecondaryTransportOrigins' in target
      && target.EngineSecondaryTransportOrigins?.apply !== applySecondaryTransportOrigins) {
    throw new Error('Conflicting secondary transport origins registration');
  }
  target.EngineSecondaryTransportOrigins = registration;
  return registration;
}
