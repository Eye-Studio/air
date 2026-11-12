import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const pins=Object.freeze({
  globalReliefField:'d17d4e8429b9ad94afcec5cd9085d2929d8eeb3c779167eea4cd581923fa8257',
  globalReliefPointActorMask:'45401e1f89c4e6cd7174524fa5aa8f314edc4c93bde9869e8b17960ce575bbd5',
  globalReliefPointSample:'fa2dffba9f3f89fc66943346383b924f8400a65cfa7a30989a4b0b450a5adb9a',
  globalReliefPointSampleAt:'0129531fb812cb437a6082d5f71d6127daff88b381994a39621bfead51c28564',
  globalReliefPointFrame:'837334e2c9b82922529089a6da22be0ff0b9b36e4ac5937e23be39d210088dd1',
  globalReliefPointFrameAt:'6496a43353933d846e23bef56aa62266ba3ee55a9f7520042997c079eb574f87',
  pointHeightCoordinate:'4d891cc932670dfb3b16fb77608249fd586c8bbda06323618f89c306bb6c62b5',
  pointHeightSample:'38ebcf44e1b6bd6b3362ac7da80f12a54ef26992694f5ac032323d1413ba2bb4',
});
let defaultSelector;
function getSelector(){
  if(!defaultSelector){const window={};
    vm.runInNewContext(readFileSync(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
    defaultSelector=window.EngineWgslModuleSelector;
  }
  return defaultSelector;
}
function once(source,from,to){if(source.split(from).length!==2)throw Error('Actor context anchor drift');return source.replace(from,to);}

/** OFF QA-only current-position reuse, NOT trace fusion or a field approximation.
 * Existing v3 fusion and parent/global-exit experiments are separate candidates.
 * Immutable invocation inputs required; GPU rounding/performance remain unqualified.
 */
export function buildReliefActorContextSource(source,{selector=getSelector()}={}){
  if(typeof source!=='string')throw TypeError('Assembled WGSL required');
  const masked=selector.maskStageComments(source);
  if(/\bqaReliefActor\w*\b/.test(masked))throw Error('Actor context namespace collision');
  const ranges={};
  for(const [name,pin]of Object.entries(pins)){
    const declarations=[...masked.matchAll(new RegExp('\\bfn\\s+'+name+'\\s*\\(','g'))];
    if(declarations.length!==1)throw Error('Unique actor context function required: '+name);
    const range=selector.functionRange(source,name);
    if(!range||source.slice(range.start,range.end)!==range.text||range.start!==declarations[0].index
      ||createHash('sha256').update(range.text).digest('hex')!==pin)
      throw Error('Actor context canonical function drift: '+name);
    ranges[name]=range;
  }
  const field=ranges.globalReliefField;
  let body=once(field.text,'    let sample = globalReliefPointSample(pos);',
    `    let qaReliefActorFrame = globalReliefPointFrame();
    let qaReliefActorCoordinate = pointHeightCoordinate(qaReliefActorFrame, pos);
    let sample = pointHeightSample(u32(globalRelief[u32(globalRelief[15]) + 2u]), qaReliefActorFrame, qaReliefActorCoordinate);`);
  body=once(body,'globalReliefPointActorMask(pos)','qaReliefActorMaskAt(qaReliefActorFrame, qaReliefActorCoordinate)');
  let mask=once(ranges.globalReliefPointActorMask.text,'fn globalReliefPointActorMask(pos: vec3f)',
    'fn qaReliefActorMaskAt(frame: PointHeightFrame, coordinate: vec2f)');
  mask=once(mask,`  let frame = globalReliefPointFrame();
  let coordinate = pointHeightCoordinate(frame, pos);
`,'');
  return source.slice(0,field.start)+body+source.slice(field.end)+'\n'+mask+'\n';
}
