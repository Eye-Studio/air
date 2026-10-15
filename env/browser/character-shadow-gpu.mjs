import { createCharacterShadowRefitPass } from '../../rhi/character-shadow-refit-pass.mjs';
import { createWaterFrameAdmissionPass } from '../../rhi/water-frame-admission-pass.mjs';

window.EngineCharacterShadowGpu = Object.freeze({
  createRefitPass: createCharacterShadowRefitPass,
  createAdmissionPass: createWaterFrameAdmissionPass,
});
