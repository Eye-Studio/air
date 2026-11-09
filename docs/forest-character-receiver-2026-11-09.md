# Character Forest Direct Lighting

`engine/render/forest-character-lighting.mjs` constructs an optional variant
of the character surface: group1 contains a240B packet and actual forest depth
map. Camera-relative world positions drive per-fragment visibility and analytic
Sun-to-surface fog extinction. F64 anchors subtract before local offsets/F32.
The default/native shader ABI is unchanged.

`rhi/webgpu.js` lazily builds the map BEFORE actor draw, once per frame at the
first requesting view. Presenter forwards the real view. The receiver-ready
route replaces both CPU whole-actor box/anchor factors but preserves planetary
Sun visibility; old lighting remains the fallback. Fog source extinction works
even with geometry shadows OFF. Ambient is not multiplied by the tree map.

Character owner uses one shared preparation promise and per-draw uniform slots,
valid disabled dummy bindings and disposal-before-publication guards.

Actual selected D3D12 receipt: `docs/evidence/forest-character-receiver-20261109/gpu.zip`.
Real character owner/map raster, six poisoned/read-back controls,2304receiver
pixels,8shadow/8lit/36fog witnesses, max fog error0.000054069, zero GPU errors.
Caster omission restores light; receiver omission retains all poisoned MRTs.
Evidence test authenticates every pinned byte and recomputes numeric controls
from raw data, not report booleans. Cleanup explicitly destroys tracked GPU
allocations; this is not a measured VRAM reduction.

Reproduce: `node tools/forest-character-lighting-gpu.mjs <absolute-Dawn-index.js> <absolute-new-output> d3d12`.
Focused CPU/mock tests cover F64 precision, malformed inputs, Compare order,
independent fog toggle, per-view snapshots, fallback, failure and disposal.
This64x64 simple receiver is NOT astronaut/full-browser image acceptance,
native parity, or a whole-scene FPS benchmark. Occluded sky/fog incident
irradiance and multiple scattering remain OPEN. Camera-leg fog is separate.

Selected full Node suite:3355tests/3315pass/40skip/0fail. The subsequently
added archive test plus six receiver checks pass7/7 separately. Research full
suite:6062tests/6024pass/38skip/0fail after exact old native-palette source
restoration in historical evidence, without changing archived bytes or hashes.

## Delivery

Runtime7516b9515 is published. Deploy42653845713 SUCCESS, build129286959503 and
deploy129289361191. Public trusted HTTPS manifest/HTML/bundle/UI verification
PASS: `.air-agents/forest-character-public-verification-20261109.json` in the
coordinator workspace. Local clean147.8s build also verifies on HTTPS4173.
No ordinary browser image/console/FPS claim follows from deployment. Do not
repeat this successful release or Telegram/network-test messages.
