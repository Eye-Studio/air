import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=source=>createHash('sha256').update(source).digest('hex');
const pins={
  'tools/helpers/aperture-glass-fixture.mjs':['c100c57a3897fb5f92f7258fc6f7e1dc3c04f20e8f55a98c1b34970f7dbce387','4dce0b5d5129e52f280fec589edaf603ebf78e8532306557989151590b81c6c9'],
  'shaders/webgpu/aperture-lens-glass.mjs':['24e7b345ddd0b35afa42c090dcf88b224847179a6cf83ad9287862a6b049f0fe','d504854292e692640c26b97322319fab8435a6f70fba94d8563b518ebd15f51c'],
};

export function restorePreGlassCandidates(path,input){
  let source=input.toString().replaceAll('\r\n','\n');const pin=pins[path];if(!pin)return source;
  if(sha(source)===pin[0])return source;assert.equal(sha(source),pin[1],'Unreviewed Glass candidate source delta');
  if(path.startsWith('tools/')){
    source=source.replace('own, save, glassVariants })','own, save })');
    const start=source.indexOf('  let variants;'),begin=source.indexOf('  if(glassVariants===undefined){\n',start)+'  if(glassVariants===undefined){\n'.length;
    const end=source.indexOf('    variants={actual:actual.files,reference:reference.files,wrong};',begin);
    const tail=source.indexOf('  const records = ',end);
    assert.ok(start>=0&&begin>start&&end>begin&&tail>end);
    source=source.slice(0,start)+source.slice(begin,end).replace(/^  /gm,'')+source.slice(tail);
    source=source.replace('Object.entries(variants)','Object.entries({ actual: actual.files, reference: reference.files, wrong })')
      .replace("      if(!banks[name])throw Error('Unknown Glass fixture variant: '+name);\n",'');
  }else{
    source=source.replace('params, sourceTransform } = {})','params } = {})')
      .replace("  if(sourceTransform!==undefined&&typeof sourceTransform!=='function')throw TypeError('Glass candidate source transform required');\n",'')
      .replace(`    const source=sourceTransform?sourceTransform(graph.files[name],name):graph.files[name];
    if(typeof source!=='string'||!source.length||source.length>4*1024*1024)throw Error('Invalid Glass candidate source');
    files[name] = adaptOpticalCameraStage({ h, source, params, entryPoint: 'glassMain', laneCount: lanes[i] });`,
      "    files[name] = adaptOpticalCameraStage({ h, source: graph.files[name], params, entryPoint: 'glassMain', laneCount: lanes[i] });")
      .replace('    ...(sourceTransform?{candidateSource:true}:{}),\n','');
  }
  assert.equal(sha(source),pin[0]);return source;
}
