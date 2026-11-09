import assert from 'node:assert/strict';

// Historical host authentication only; retain all old hashes/GPU receipts.
export function restoreStandardGrassHost(source){
 source=source.toString().replaceAll('\r\n','\n');
 if(!source.includes("profile:'dense'"))return source;
 for(const [after,before]of [
  ["EngineForestGrass.instances({patch,enabled:true,profile:'dense'})","EngineForestGrass.instances({patch,enabled:true})"],
  ["EngineForestGrass.create(device,{enabled:true,staticSunShadows,cascadedSunShadows,profile:'dense'})","EngineForestGrass.create(device,{enabled:true,staticSunShadows,cascadedSunShadows})"],
 ]){
  assert.equal(source.split(after).length,2,'Unreviewed dense grass host boundary');source=source.replace(after,before);
 }
 assert.doesNotMatch(source,/profile:'dense'/,'Unreviewed dense grass host remainder');return source;
}
