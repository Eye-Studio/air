import { compileCurrentSolar } from './current-solar-compile.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { transformGlobalFieldReuseExit, GLOBAL_FIELD_REUSE_EXIT_MANIFEST } from './global-field-reuse-exit.mjs';

const [capture,modulePath,mode] = process.argv.slice(2);
if (process.argv.length !== 5 || !['original','candidate'].includes(mode)) throw Error('Usage: CURRENT_CAPTURE WEBGPU_INDEX_JS original|candidate');
const result = await compileCurrentSolar({capture,modulePath,mode,policy:GLOBAL_FIELD_REUSE_EXIT_MANIFEST,
  transform: async source => {
    const {window} = await loadRayTransport('specular');
    return transformGlobalFieldReuseExit(source,window.EngineWgslModuleSelector);
  }});
if (!result.ok) process.exitCode=1;
