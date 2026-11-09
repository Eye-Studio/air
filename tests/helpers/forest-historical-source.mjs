import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {createLocalFogVolume} from '../../engine/world/local-fog-volume.mjs';
import {createLocalFogLightingWGSL} from '../../shaders/webgpu/local-fog-lighting.mjs';
import {restoreUnpreparedFogSource} from './prepared-fog-revision.mjs';

// Authenticate historical execution against its executed source, never pretend
// that an old image qualifies newly authored geometry or lighting.
export function historicalForestFactory(){
 let source=readFileSync(new URL('../../docs/evidence/forest-prototype-20261108/source-engine__game__forest-scene.mjs.txt',import.meta.url),'utf8');
 assert.equal(createHash('sha256').update(source).digest('hex'),'225c96f5d0e4992f5ade37ba66c7d93e377c2a1d3729946eda6ef4b10b461bf5');
 source=source.replace("import { createLocalFogVolume } from '../world/local-fog-volume.mjs';",'')
  .replace('export function createForestScene','function createForestScene');
 return vm.runInNewContext(source+'\ncreateForestScene',{createLocalFogVolume,Float32Array,Uint32Array});
}
export function restoreConstantSourceFog(source){
 source=restoreUnpreparedFogSource(source);
 const lighting=createLocalFogLightingWGSL();assert.equal(source.split(lighting).length,2);
 source=source.replace(lighting,'');
 const added=` let mu=(frame.forward.w+scale*(uv.x*frame.right.w+uv.y*frame.up.w))*cosine;
 let scatter=localFogScatter(frame.origin.xyz,direction,distance,frame.optics.y,frame.optics.z,
   frame.reserved.xyz,frame.reserved.w,frame.source.w,mu);
`;
 assert.equal(source.split(added).length,2);
 return source.replace(added,'').replace('frame.source.rgb*(1.0-transmission)+scatter,color.a','frame.source.rgb*(1.0-transmission),color.a');
}
