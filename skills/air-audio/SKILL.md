---
name: air-audio
description: Implement shared sound policy and procedural voices with browser/native host lifecycle, spatial sound and acoustic media.
---

# Air Sound Engine

Latest cadence/synthesis: docs/footstep-cadence-2026-10-15.md.
Pure engine/audio/footsteps.mjs owns bounded gait rate and boot PCM; browser
procedural-audio.mjs caches voices and owns WebAudio lifetime. Keep acoustic
pressure independent from visual atmosphere and water optics. Vacuum has no
airborne sound; solid conduction requires explicit contact, not proximity.
Do not route external noise into suit/breath buses. Preserve voice limits,
gesture-only unlock, suspension/dispose safety, local-meter panners and no lagged
footfall bursts. Grounding/speed are inputs, not permission for native parity.
Taper DC removal so silent endpoints remain silent; filter cutoff in Hz, not
sample-rate-dependent coefficients. Host+spectrum tests pass; actual audible
browser and native adapter acceptance remain OPEN. Do not claim listening from
mock/spectral tests or reset the user's active game for audio without notice.
