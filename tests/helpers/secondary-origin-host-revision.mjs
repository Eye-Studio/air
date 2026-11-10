import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restorePreRgbHostSource} from './rgb-atmosphere-history.mjs';
const hash=text=>createHash('sha256').update(text).digest('hex');
const revisions=[
  ['26782261f285ed27b0a8835a95216583393a9b16cfdaf2ebd56ea944d8af9e87','41988b7daef4ddc37236bea77dcadb7cd7eacb26f95ff4e25bc3ca704fed6a48','rhi'],
  ['8cd68a44afa19aa1d009a84c50278b328527b6d6977eef81846b945ec7e14411','28fbf4fcd6123b6203d1a14117762ce099006d55992ad708278ed31920db9cdd','pipelines'],
  ['e589533760bc7ff9df8f5ab91975bf79926b70b599bc8607b59641f95605ead6','1b4456482792778b699e834029d25b81c154cecc06817fdaaa56901f994e60e3','native'],
  ['1fed355dcc022c78ad821ff714b96fef869a6a8df193103e421e545a163844f3','f2055a9f49046b52afda2a9704f1a9a907c64fb0be2088993211706932879947','modules'],
];

/** Exact optional-host reversal, not historical GPU execution or relaxed pins. */
export function restoreBeforeSecondaryOriginHost(input){
  let source=restorePreRgbHostSource('native/tools/assemble-shaders.mjs',input);const digest=hash(source);
  if(revisions.some(([before])=>before===digest))return source;
  if(!/secondaryTransportOrigins|secondaryOriginExport|registerSecondaryTransportOrigins/.test(source))return source;
  const revision=revisions.find(([,after])=>after===digest);assert.ok(revision,'Unreviewed secondary origin host revision');
  const remove=text=>{assert.equal(source.split(text).length,2);source=source.replace(text,'');};
  switch(revision[2]){
    case 'rhi':
      remove('    secondaryTransportOrigins = false,\n');
      remove("    if(typeof secondaryTransportOrigins!=='boolean')throw TypeError('Secondary transport origins must be boolean');\n");
      remove('      secondaryTransportOrigins,\n');break;
    case 'pipelines':
      remove("    const { secondaryTransportOrigins = false } = options;\n    if(typeof secondaryTransportOrigins!=='boolean')throw TypeError('Secondary transport origins must be boolean');\n    if(secondaryTransportOrigins&&typeof window.EngineSecondaryTransportOrigins?.apply!=='function')\n      throw Error('Shared secondary transport origin builder required');\n");
      remove('      if(secondaryTransportOrigins)graph=window.EngineSecondaryTransportOrigins.apply(graph,window.EngineWgslModuleSelector);\n');break;
    case 'modules':
      remove("import {registerSecondaryTransportOrigins} from '../../shaders/webgpu/secondary-transport-origins.mjs';\n");
      remove('registerSecondaryTransportOrigins(window);\n');break;
    case 'native':
      remove("import { applySecondaryTransportOrigins } from '../../shaders/webgpu/secondary-transport-origins.mjs';\n");
      remove("const secondaryOriginExport=process.env.AIR_SECONDARY_TRANSPORT_ORIGINS;\nif(secondaryOriginExport!==undefined&&!['0','1'].includes(secondaryOriginExport))\n  throw Error('Strict AIR_SECONDARY_TRANSPORT_ORIGINS flag required');\nif(secondaryOriginExport==='1'&&!process.argv.slice(2).some(arg=>arg==='--out-dir'||arg.startsWith('--out-dir=')))\n  throw Error('Secondary transport origin export requires an isolated --out-dir');\n");
      remove("if(secondaryOriginExport==='1'&&directoryKey(outDir)===directoryKey(join(nativeDir,'shaders','generated')))\n  throw Error('Secondary transport origin export cannot overwrite default generated shaders');\n");
      remove("function buildRuntimeTransport(contract,params){\n  const graph=contract.build(params);\n  return secondaryOriginExport==='1'\n    ?applySecondaryTransportOrigins(graph,ctx.window.EngineWgslModuleSelector):graph;\n}\n");
      source=source.replace('const graph = buildRuntimeTransport(contract,params);','const graph = contract.build(params);')
        .replace('const graph = buildRuntimeTransport(contract,graphParams);','const graph = contract.build(graphParams);');break;
  }
  assert.equal(hash(source),revision[0]);return source;
}
