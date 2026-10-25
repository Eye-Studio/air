import { createCharacterShadowRefitPass } from '../../rhi/character-shadow-refit-pass.mjs';
import { createWaterFrameAdmissionPass } from '../../rhi/water-frame-admission-pass.mjs';
import { createCharacterShadowStatusMonitor } from '../../rhi/character-shadow-status-monitor.mjs';

window.EngineCharacterShadowGpu = Object.freeze({
  createRefitPass: createCharacterShadowRefitPass,
  createAdmissionPass: createWaterFrameAdmissionPass,
  createStatusMonitor: createCharacterShadowStatusMonitor,
});
