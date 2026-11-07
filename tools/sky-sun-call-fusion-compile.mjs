import { compileCurrentSolar } from './current-solar-compile.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { transformSkySunCallFusion, SKY_SUN_CALL_FUSION_MANIFEST } from './sky-sun-call-fusion.mjs';

const [capture,modulePath,mode] = process.argv.slice(2);
if (process.argv.length !== 5 || !['original','candidate'].includes(mode)) throw Error('Usage: CURRENT_CAPTURE WEBGPU_INDEX_JS original|candidate');
const result = await compileCurrentSolar({capture,modulePath,mode,policy:SKY_SUN_CALL_FUSION_MANIFEST,
  transform: async source => {
    const {window} = await loadRayTransport('specular');
    return transformSkySunCallFusion(source,window.EngineWgslModuleSelector);
  }});
if (!result.ok) process.exitCode=1;
