// Compile-only gate for an explicitly unadmitted retained-source experiment.
import { compileCurrentSolar } from './current-solar-compile.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { pointMeridianCandidateSource, POINT_MERIDIAN_MANIFEST } from './point-meridian-candidate.mjs';

const [capture, modulePath, mode] = process.argv.slice(2);
if (process.argv.length !== 5 || !['original','candidate'].includes(mode)) throw Error('Usage: CURRENT_CAPTURE WEBGPU_INDEX_JS original|candidate');
const result = await compileCurrentSolar({capture,modulePath,mode,policy:POINT_MERIDIAN_MANIFEST,
  transform: async source => {
    const {window} = await loadRayTransport('specular');
    return pointMeridianCandidateSource(source,window.EngineWgslModuleSelector);
  }});
if (!result.ok) process.exitCode=1;
