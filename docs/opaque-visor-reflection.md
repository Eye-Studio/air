# Opaque Character And Visor Reflection Candidate

`shaders/webgpu/character.js` no longer adds nearby background pixels to fabric.
The raster target has no alpha blending; color alpha is history eligibility,
not transmission. The dark visor uses absorbing backing and Fresnel reflection,
without a refracted lobe. Existing authored UV maps/mask remain unchanged.

The previous worldPos+R*0.12 screen lookup was not an intersection. New visor-only
SSR projects a reflected ray, accepts a radial depth front-to-back crossing,
refines six times, and bounds final penetration.32 march steps maximum. UVs
stay inside the eye; miss/sky/offscreen do not sample background/edge colors.
Fallback is the existing ambient lighting, not a falsely bright pseudo-sky.

This is bounded screen-space reflection: offscreen/hidden surfaces, multiple
layers, self reflection and true area-light transport remain unsolved. The
current late character composition still bypasses the shared full ray-reflection
pass. Do not claim this fixes full browser/native reflection parity.

Actual `tests/character-visor-gpu.html`:6 cases/24 GPU words pass, errors[].
Includes HDR4 reflection, different reflected/background pixel, right-eyeHDR8,
empty sky, surface behind origin and offscreen miss. Reproduce on4196 by copying
page into dist plus ray-header.js as visor-ray-header.js and character.js as
visor-character.js. Actual integrated Lab app eaf3ecc92f image inspected:
black visor/opaque fabric, no console errors. Other scenes/foreground FPS remain
open. Source tests `character-opaque-visor.test.mjs` and viewport test pass.
