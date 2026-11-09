import assert from 'node:assert/strict';
import {createLocalFogComposeWGSL} from '../../shaders/webgpu/local-fog-compose.mjs';

// Historical receipt authentication only. No old shader/image is relabelled as
// acceptance of this new path; reverse exactly the reviewed opt-in/source pair.
export function restoreUnpreparedFogHost(source){
 source=source.toString().replaceAll('\r\n','\n');
 if(!source.includes('preparedView'))return source;
 const after='EngineLocalFog.create(device,{staticSunShadows,cascadedSunShadows,preparedView:true})';
 assert.equal(source.split(after).length,2,'Unreviewed prepared fog host boundary');
 source=source.replace(after,'EngineLocalFog.create(device,{staticSunShadows,cascadedSunShadows})');
 assert.doesNotMatch(source,/preparedView/,'Unreviewed prepared fog host remainder');return source;
}
export function restoreUnpreparedFogSource(source){
 if(!source.includes('struct LocalFogRay'))return source;
 const after=createLocalFogComposeWGSL({preparedView:true});
 assert.equal(source,after,'Only the exact default native prepared fog source may reverse');
 return createLocalFogComposeWGSL();
}
