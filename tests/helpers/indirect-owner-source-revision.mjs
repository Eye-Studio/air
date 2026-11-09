import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
/** Historical byte authentication only; never retroactive GPU qualification. */
export function restorePreBorrowedSkyOwner(input){
  let source=input.toString().replaceAll('\r\n','\n');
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
