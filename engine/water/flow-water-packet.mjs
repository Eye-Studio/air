import {packFlowSurface,FLOW_SURFACE_MAX_NODES} from './flow-surface-packet.mjs';

export const FLOW_WATER_CAPACITY_BYTES=(32+16+4*FLOW_SURFACE_MAX_NODES)*4;

/** Preserve the legacy body header; slot2 owns an optional local flow tail. */
export function appendFlowWaterPacket(bodyPacket,input) {
  if (!(bodyPacket instanceof Float32Array) || bodyPacket.length!==32
    || bodyPacket[0]!==1 || bodyPacket[2]!==0
    || !bodyPacket.every(Number.isFinite)) throw RangeError('flow water body header');
  if (input==null) return bodyPacket.slice();
  if (bodyPacket[1]!==1) throw RangeError('flow water requires enabled body');
  const tail=packFlowSurface(input);
  if(tail[1]!==1) throw RangeError('flow water requires enabled field');
  const packet=new Float32Array(32+tail.length);
  packet.set(bodyPacket);packet[2]=32;packet.set(tail,32);
  return packet;
}
