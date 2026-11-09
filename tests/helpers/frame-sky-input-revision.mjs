import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=text=>createHash('sha256').update(text).digest('hex');
export function restorePrivateFrameSkyScene(source) {
  source=source.toString().replaceAll('\r\n','\n');
  if(sha(source)==='b290975fa97dadd560e4493145395eec8da8a07b5be0f7199d563d0dc2468844')return source;
  const current='04476b2151ca5e86a7067a0f75f4b8f8b8d9cab12746996c4cdbe701a6803d7f';
  assert.equal(sha(source),current,'Unreviewed borrowed frame sky evolution');
  const edits=[
    [" * An explicit sceneLayout borrows stage's sceneGroup unchanged: caller keeps\n * its camera/terrain/relief buffers immutable through the ticket's GPU fence.\n",''],
    ['  packInput = packSkyRadianceFieldInput, sceneLayout: borrowedSceneLayout} = {}) {',
     '  packInput = packSkyRadianceFieldInput} = {}) {'],
    ["  const borrowed = borrowedSceneLayout !== undefined;\n  if (borrowed && (!borrowedSceneLayout || typeof borrowedSceneLayout !== 'object'))\n    throw TypeError('Frame sky borrowed scene layout required');\n  if (!capabilities || capabilities.worldGeometry !== true\n    || typeof capabilities.globalRelief !== 'boolean' || capabilities.globalRelief && !borrowed\n    || capabilities.cloudTransport !== false)\n    throw Error('Frame sky field requires explicit world/cloud-free capabilities and borrowed layout for relief');",
     "  if (!capabilities || capabilities.worldGeometry !== true || capabilities.globalRelief !== false\n    || capabilities.cloudTransport !== false)\n    throw Error('Frame sky field requires explicit spherical atmosphere without relief/cloud transport');"],
    ["    || code.includes('@group(0) @binding(18)') && (!borrowed || !capabilities.globalRelief))\n    throw Error('Unsupported frame sky atmosphere source');",
     "    || code.includes('@group(0) @binding(18)')) throw Error('Unsupported frame sky atmosphere source');"],
    ['      const sceneLayout = borrowedSceneLayout ?? device.createBindGroupLayout({entries:[',
     '      const sceneLayout = device.createBindGroupLayout({entries:['],
    ['      const frame = borrowed ? null : own(device.createBuffer({size:512, usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}));',
     '      const frame = own(device.createBuffer({size:512, usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}));'],
    ['      const terrain = borrowed ? null : own(device.createBuffer({size:512, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST}));\n      if (!borrowed) device.queue.writeBuffer(terrain, 0, new Float32Array(128));',
     '      const terrain = own(device.createBuffer({size:512, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST}));\n      device.queue.writeBuffer(terrain, 0, new Float32Array(128));'],
    ['      const sceneGroup = borrowed ? null : device.createBindGroup({layout:runtime.sceneLayout, entries:[',
     '      const sceneGroup = device.createBindGroup({layout:runtime.sceneLayout, entries:['],
    ['    stage({descriptor, renderOrigin, maxDistance, sceneGroup}) {',
     '    stage({descriptor, renderOrigin, maxDistance}) {'],
    ["      if (borrowed && (!sceneGroup || typeof sceneGroup !== 'object'))\n        throw TypeError('Frame sky borrowed scene group required');\n      let packed;\n      if (borrowed) {\n        if (!Array.isArray(renderOrigin) || renderOrigin.length !== 3 || !renderOrigin.every(Number.isFinite))\n          throw TypeError('Invalid frame sky borrowed render origin');\n        // Preserve the actual camera/terrain frame; subtract F64 before F32 conversion.\n        const config = new Float32Array(16);\n        config.set(described.snapshot.anchor.map((v, i) => v - renderOrigin[i]));\n        config.set(described.snapshot.east, 4); config.set(described.snapshot.up, 8); config.set(described.snapshot.north, 12);\n        if (!config.every(Number.isFinite)) throw RangeError('Sky bake packet overflows F32');\n        packed = {config};\n      } else packed = packSkyRadianceFieldBake(described.snapshot);",
     '      const packed = packSkyRadianceFieldBake(described.snapshot);'],
    ['        if (!borrowed) device.queue.writeBuffer(slot.frame, 0, packed.frame);',
     '        device.queue.writeBuffer(slot.frame, 0, packed.frame);'],
    ['            pass.setPipeline(runtime.pipeline); pass.setBindGroup(0, borrowed ? sceneGroup : slot.sceneGroup); pass.setBindGroup(1, slot.fieldGroup);',
     '            pass.setPipeline(runtime.pipeline); pass.setBindGroup(0, slot.sceneGroup); pass.setBindGroup(1, slot.fieldGroup);'],
  ];
  for(const [current,previous]of edits){assert.equal(source.split(current).length,2);source=source.replace(current,previous);}
  assert.equal(sha(source),'b290975fa97dadd560e4493145395eec8da8a07b5be0f7199d563d0dc2468844');
  return source;
}
export function restoreDefaultFrameSkyInput(source) {
  source=source.toString().replaceAll('\r\n','\n');
  const before='86e401e1b8cdb1369a1b2f5e9103906f03143b366aa100a88df60dafee5cfdb1',after='b290975fa97dadd560e4493145395eec8da8a07b5be0f7199d563d0dc2468844';
  if(sha(source)===before)return source;
  if(sha(source)!==after)source=restorePrivateFrameSkyScene(source);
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
