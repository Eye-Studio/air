import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {JSDOM} from 'jsdom';

/** A bounded authored-default diagnostic, never a captured browser workload. */
export async function rocketUiLightingProfile(sourceRoot) {
  const paths=['index.html','engine/settings-registry.js'];
  const bytes=await Promise.all(paths.map(path=>readFile(resolve(sourceRoot,path))));
  const dom=new JSDOM(bytes[0].toString('utf8'),{runScripts:'outside-only'});
  try {
    dom.window.eval(bytes[1].toString('utf8'));
    const state=dom.window.EngineSettingsRegistry.readInitialState({});
    for(const key of ['enableShadows','enableSmartReflections','autoISO'])
      if(typeof state[key]!=='boolean')throw Error('Missing authored setting '+key);
    if(![0,2,3].includes(state.shadowMethod))throw Error('Invalid authored shadow method');
    return {
      scope:'Authored UI lighting subset only; not live browser settings, resolution, streaming or FPS',
      settings:{enableShadows:Number(state.enableShadows),shadowMethod:state.shadowMethod,
        enableSmartReflections:Number(state.enableSmartReflections),autoExposure:state.autoISO},
      sources:paths.map((path,i)=>({path,sha256:createHash('sha256').update(bytes[i]).digest('hex')})),
    };
  } finally { dom.window.close(); }
}
