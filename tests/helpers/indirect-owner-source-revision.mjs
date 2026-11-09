import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
/** Historical byte authentication only; never retroactive GPU qualification. */
export function restorePreBorrowedSkyOwner(input){
  let source=input.toString().replaceAll('\r\n','\n');
  if(sha(source)==='a3391656783cba6b285f5b1e168a147085798d1cce0f76f13b6ef3df497250df'){
    const changes=[
      ["import {specializeIndirectCoverageFallback} from '../shaders/webgpu/indirect-coverage-fallback.mjs';\n",''],
      ['pixelStride=1,coverageFallback=false}={})','pixelStride=1}={})'],
      ["![1,2].includes(pixelStride)||typeof coverageFallback!=='boolean'||(coverageFallback&&pixelStride!==1)","![1,2].includes(pixelStride)"],
      ['const snapshots=graph.stages.map(source=>{const sparse=specializeIndirectPixelStride(source,pixelStride);\n    const stage=coverageFallback?specializeIndirectCoverageFallback(sparse):sparse;',
        'const snapshots=graph.stages.map(source=>{const stage=specializeIndirectPixelStride(source,pixelStride);'],
      [`    let coverage=null;
    if(coverageFallback){
      const mask=input.coverage;
      if(mask?.width!==width||mask?.height!==height||!mask.buffer||!Number.isSafeInteger(mask.buffer.size)
        ||mask.buffer.size<width*height*4)throw TypeError('Full view-local coverage buffer required');
      coverage=mask.buffer;
    }
`,''],
      ['geometry,sky,coverage};','geometry,sky};'],
      ['        if(snapshot.coverage)resources.coverageMask=snapshot.coverage;\n',''],
    ];
    for(const [from,to]of changes){assert.equal(source.split(from).length,2);source=source.replace(from,to);}
    assert.equal(sha(source),'50426182bcc2b45f8bd2502a1fd163cefa0e427373047fea9c852942beeab016');
  }
  if(sha(source)==='50426182bcc2b45f8bd2502a1fd163cefa0e427373047fea9c852942beeab016'){
    const method="    validateInput(input){assertOpen();if(!runtime)throw Error('Prepare indirect owner before input validation');validate(input);return true;},\n";
    assert.equal(source.split(method).length,2);source=source.replace(method,'');
    assert.equal(sha(source),'933a0ca388f732803000be22fcfea89f349a8b444bc9444917b449b0544d0e04');
  }
  if(sha(source)==='933a0ca388f732803000be22fcfea89f349a8b444bc9444917b449b0544d0e04'){
    const changes=[
      ["import {specializeIndirectPixelStride} from '../shaders/webgpu/indirect-pixel-stride.mjs';\n",''],
      ['maxFrames=3,maxTiles=4096,pixelStride=1}={})','maxFrames=3,maxTiles=4096}={})'],
      ['maxTiles>4096\n    || ![1,2].includes(pixelStride))','maxTiles>4096)'],
      ['const snapshots=graph.stages.map(source=>{const stage=specializeIndirectPixelStride(source,pixelStride);\n    return {stage,...withIndirectTileUniforms(stage)};});',
        'const snapshots=graph.stages.map(stage=>({stage,...withIndirectTileUniforms(stage)}));'],
      ['planIndirectContinuation({width:Math.ceil(width/pixelStride),height:Math.ceil(height/pixelStride),alignment,maxTiles,maxBufferSize})',
        'planIndirectContinuation({width,height,alignment,maxTiles,maxBufferSize})'],
    ];
    for(const [from,to]of changes){assert.equal(source.split(from).length,2);source=source.replace(from,to);}
  }
  const before='4bc27b429853f636c325697238d85fc6975ad47c8e5812df7bc60683ba4c707c';
  if(sha(source)===before)return source;
  assert.equal(sha(source),'0c7b8f3ad0cebceccf2b7b6b0d34e258de608bc27cd403e6d2c7d94596ac1721');
  for(const addition of [
    `    let sky=null;
    if(input.sky!==undefined&&input.sky!==null){
      const value=input.sky;
      if(!value.view||value.texture?.width!==64||value.texture?.height!==32||value.texture?.format!=='rgba32float'
        ||!(value.domain instanceof Float32Array)||value.domain.length!==20||!value.domain.every(Number.isFinite)
        ||![0,1].includes(value.domain[16]))throw TypeError('Borrowed 64x32 sky field and finite domain snapshot required');
      sky={view:value.view,texture:value.texture,domain:value.domain.slice()};
    }
`,
    `        if(snapshot.sky){
          slot.skyDomain??=make(slot.owned,80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,'indirect-field-domain-snapshot');
          device.queue.writeBuffer(slot.skyDomain,0,snapshot.sky.domain);
          resources.domain=slot.skyDomain;resources.field=snapshot.sky.view;
        }
`,
  ]){assert.equal(source.split(addition).length,2);source=source.replace(addition,'');}
  const snapshot='return {encoder,plan,scene,targets,frame,origin:Object.freeze([...renderOrigin]),geometry,sky};';
  assert.equal(source.split(snapshot).length,2);source=source.replace(snapshot,snapshot.replace(',sky',''));
  assert.equal(sha(source),before);return source;
}
