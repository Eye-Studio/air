import { registerWaterSecondaryGeometry } from '../../shaders/webgpu/water-secondary-registration.mjs';
import {appendFlowWaterPacket, FLOW_WATER_CAPACITY_BYTES} from '../../engine/water/flow-water-packet.mjs';

registerWaterSecondaryGeometry(window);
window.EngineWaterFlowPacket = Object.freeze({append: appendFlowWaterPacket, CAPACITY_BYTES: FLOW_WATER_CAPACITY_BYTES});
