import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=text=>createHash('sha256').update(text).digest('hex');
export function restoreDefaultFrameSkyInput(source) {
  source=source.toString().replaceAll('\r\n','\n');
  const before='86e401e1b8cdb1369a1b2f5e9103906f03143b366aa100a88df60dafee5cfdb1',after='b290975fa97dadd560e4493145395eec8da8a07b5be0f7199d563d0dc2468844';
  if(sha(source)===before)return source;
  assert.equal(sha(source),after,'Unreviewed frame sky input evolution');
  const edits=[
    ['  compile, revision, capabilities, maxResources = 3, representation = \'radiance\', functionRange,\n  packInput = packSkyRadianceFieldInput} = {}) {',
     '  compile, revision, capabilities, maxResources = 3, representation = \'radiance\', functionRange} = {}) {'],
    ["  if (typeof packInput !== 'function') throw TypeError('Frame sky input packer required');\n",''],
    ["      const configuration = packInput(described.snapshot, renderOrigin, maxDistance, true);\n      if (configuration === null) return null;\n      if (!(configuration instanceof Float32Array) || configuration.length !== 20 || !configuration.every(Number.isFinite))\n        throw Error('Frame sky input packer must return a finite 80-byte packet or null');",
     '      const configuration = packSkyRadianceFieldInput(described.snapshot, renderOrigin, maxDistance, true);'],
  ];
  for(const [current,previous]of edits){assert.equal(source.split(current).length,2);source=source.replace(current,previous);}
  assert.equal(sha(source),before);return source;
}
