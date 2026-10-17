import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {appendFlowWaterPacket, FLOW_WATER_CAPACITY_BYTES} from '../engine/water/flow-water-packet.mjs';

export function buildWaterFlowPacketFixture() {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../engine/water/gpu-packet.js', import.meta.url), 'utf8'),
    {window, Float32Array});
  const api = window.EngineWaterGpuPacket;
  const origin = {x: 6371000, y: 0, z: 0};
  const water = {mode: 'surface-waves', baseLevel: 0, lakeRadius: 32,
    transform: {origin, east: {x: 0, y: 0, z: 1}, up: {x: 1, y: 0, z: 0}, south: {x: 0, y: 1, z: 0}},
    medium: {ior: 1.333, absorptionPerMeter: [0.08,0.025,0.012]}};
  const base = api.pack([water], origin);
  const field = depth => ({minX: -4, minZ: -4, snapshot: {width: 2, height: 2, spacing: 2,
    bed: [0,0,0,0], depth, momentumX: [0,0,0,0], momentumZ: [0,0,0,0]}});
  return {capacityBytes: FLOW_WATER_CAPACITY_BYTES, cases: [
    {name: 'disabled', packet: Array.from(api.pack([], origin))},
    {name: 'legacy', packet: Array.from(base)},
    {name: 'flow', packet: Array.from(appendFlowWaterPacket(base, field([1,2,3,4])))},
    {name: 'dry-and-sub-f32-depth', packet: Array.from(appendFlowWaterPacket(base, field([0,1e-100,1,2])))},
    {name: 'flow-cleared', packet: Array.from(appendFlowWaterPacket(base, null))},
  ]};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.stdout.write(JSON.stringify(buildWaterFlowPacketFixture()) + '\n');
}
