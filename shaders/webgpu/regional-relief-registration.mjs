import {specializeRegionalReliefSource} from './regional-relief-source.mjs';
const registration=Object.freeze({specializeRegionalReliefSource});
export function registerRegionalReliefSource(target){
  if(!target||typeof target!=='object')throw TypeError('Regional relief registration target');
  if(target.EngineRegionalReliefSource
      &&target.EngineRegionalReliefSource.specializeRegionalReliefSource!==specializeRegionalReliefSource)
    throw Error('Conflicting regional relief source registration');
  target.EngineRegionalReliefSource=registration;
  return registration;
}
