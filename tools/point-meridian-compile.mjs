// Compile-only gate for an explicitly unadmitted retained-source experiment.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { readCaptureMetadata, compileStage, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { pointMeridianCandidateSource, POINT_MERIDIAN_MANIFEST } from './point-meridian-candidate.mjs';

const [capture, modulePath, mode] = process.argv.slice(2);
if (process.argv.length !== 5 || !['original','candidate'].includes(mode)) throw Error('Usage: CURRENT_CAPTURE WEBGPU_INDEX_JS original|candidate');
const selected = await readCaptureMetadata(capture, 'specularSolarLighting');
if (selected.selectedCodeSHA256 !== '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd') throw Error('Current source required');
const stage = structuredClone(selected.stage);
if (mode === 'candidate') {
  const {window} = await loadRayTransport('specular');
  stage.code = pointMeridianCandidateSource(stage.code, window.EngineWgslModuleSelector);
}
console.log(JSON.stringify({event:'provenance',mode,backend:'d3d12',baseCodeSHA256:selected.selectedCodeSHA256,
  selectedCodeSHA256:createHash('sha256').update(stage.code).digest('hex'),metadataSHA256:selected.metadataSHA256,
  compileOnly:true,image:false,fps:null,candidateAdmission:POINT_MERIDIAN_MANIFEST}));
const api = await import(pathToFileURL(resolve(modulePath)).href); Object.assign(globalThis,api.globals);
const result = await withDawnRuntime(api.create(dawnCreateOptions('d3d12')), gpu=>compileStage(gpu,stage));
console.log(JSON.stringify(result)); if (!result.ok) process.exitCode=1;
