# Character Forest Direct Lighting

`engine/render/forest-character-lighting.mjs` adds an optional240B group1 and
actual forest depth map to the character surface. Fragment world positions
drive tree visibility and analytic Sun-to-surface local-fog extinction.
F64 anchors subtract before adding local offsets and packingF32. Native/default
character WGSL ABI is unchanged. The map is lazily encoded BEFORE actor draw,
once per frame at the first requesting view. Ambient is not multiplied by PCF.

Presenter forwards the actual view. Once the receiver is ready, direct Sun
excludes both CPU whole-actor anchor/box factors; old lighting is the fallback.
Planetary Sun visibility is retained. Direct fog extinction remains active
when geometry shadows are OFF. Camera-leg fog remains a later separate pass.
Shared preparation promise/per-draw UBO slots and disabled valid depth binding
prevent duplicate setup, queued-view overwrites and unbound texture errors.

Coordinator executed actual D3D12 checks on root AND selected release sources.
Both pass six controls:2304receiver pixels,8shadow/8lit/36fog witnesses,
max error0.000054069, zero GPU errors. Caster omission restores illumination;
receiver omission retains all poisoned MRT bytes. The test uses the real
character owner and map raster, but a64x64 flat receiver, NOT the astronaut.
No ordinary browser image/console/FPS or native parity acceptance is claimed.
Scattered sky/fog incident irradiance, sky visibility and GI remain OPEN.

Root raw source/input/output archive:
`docs/evidence/forest-character-receiver-20261109/gpu.zip`, SHA256
`00ab66646f532103f273fa80e90ced2a2332e6e789488beef6d193862ba2b837`.
The selected archive differs because its host excludes unrelated research;
never repin/reuse either as if both source sets were identical.

Root full suite6062tests/6024pass/38skip/0fail. One initial historical-native
palette assertion was fixed by EXACT source reversal without changing archived
bytes/hashes; focused10checks and subsequent full suite pass. Selected full
suite3355tests/3315pass/40skip/0fail, later archive+receiver7checks pass.
Reproduce GPU: `node tools/forest-character-lighting-gpu.mjs <absolute-Dawn-index.js> <absolute-new-output> d3d12`.

Selected runtime7516b9515 is published: Deploy42653845713 SUCCESS, build129286959503
and deploy129289361191. Public trusted HTTPS manifest/HTML/bundle/UI bytes verify
in `.air-agents/forest-character-public-verification-20261109.json`. Local clean
147.8s build also verifies against this revision on HTTPS4173. No browser image/
console/FPS claim follows from deployment. Do not repeat successful deployment.
