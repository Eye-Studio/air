# Native Reflection Demand: Clean Integration

## Scope

Selective integration on main5439256d5 from research e8fc94707/762edd5a3.
This is NOT a merge of the private GPU-skinning/mobile/compiler experiments.
Native graph/renderer and three GPU fixture files match their reviewed research
versions after line-ending normalization. The existing main binary target is
retained; no new mobile library host or gameplay/shader fork is introduced.

`engine/render/reflection-demand.js::needsGlossy` preserves the former browser
predicate. Cargo executes that same policy through
`native/tools/export-reflection-demand.mjs` to generate16 feature-fact masks.
`FrameOptions` classifies f32 flags/counts conservatively, skips the native
Specular transport only on dry OFF/no-consumer frames, and retains mandatory
water/Glossy/GI. Scheduling now includes GI when reflection-OFF Lab needs it.
World profiles still prepare primary Glass; combined Glass/Specular compilation
is deliberately unchanged. Bypass atmosphere reads current Glass or Direct,
not stale Specular output. No new shader/setting/default/dispatch is introduced.

## Acceptance

Research GPU gates on RTX3060Ti/Vulkan617.42 passed before integration:

- Lab OFF/OFF/ON:936color bytes exactly retained while468poisoned Specular
  half-words stay untouched; ON restores original full image. Existing actor,
  full-BVH shadow and motion-focus checks pass.
- Authentic Orbit:221Ring primary pixels, shell248.4768m before emissive sphere
  near edge258m. TwoOFF views each match1768bytes of color/focus/Glass. Specular
  poison remains unchanged, Glass poison is overwritten. Emitter removal and
  complete full-graph recovery detect missing/stale transmission.
- Authored Lake:10above/below-water variants each match all6600color bytes.
  Wet OFF explicitly requests skip_specular, yet WorldWater replaces poisoned
  Specular with finite values. Actual water flags, Beer/emitter omission controls
  pass. This is demand retention, not a new water-quality or FPS result.

The clean integration has its own verification; research execution alone is not
main acceptance. The initial attempted `cargo test --lib` exited before running
anything because main intentionally has only the existing binary host. Actual
main checks use `--bin gl-native`; no broader library/mobile refactor was added
to satisfy that mistaken command.

Clean-main actual Vulkan execution now PASS:3explicit GPU tests/0fail in74.01s,
with the same Lab,10Lake and authentic Orbit inventories/controls above. Raw
exact-byte log and projection are
`evidence/native-reflection-demand-main-gpu-20261105.log` and
`evidence/native-reflection-demand-main-20261105.json`. Regular native binary
tests separately pass107/0fail/25ignored in17.99s; ignored tests do not count
as executed in that regular run.
Final Node2997total/2963PASS/34SKIP/0FAIL in63.909s; assembly validator PASS;
offline native check PASS18.63s/52existing warnings. Web build PASS175.6s,
appd330404cdf/charactercff0dc78bd/stylesbe87a848e6. Character and CSS hashes
match the previous production artifacts; no private GPU-pose implementation
was promoted. Local build is dirty-base5439256 provenance, not a public release
claim; CI must rebuild the final clean source revision.

### Public Delivery

Runtimef5fc94157fa56374d87fdf42c52638476e01f988 pushed to main;
Deploy41975502953 SUCCESS. Independent trusted HTTPS verifier accepts exact
revision/clean manifest, landing/game HTML,5bundle contents and4declared UI
assets. Public builtAt2026-11-05T05:43:45.147Z/app8019e37a41/charactercff0dc78bd.
Same existing Chrome3/tab1570325110 reloaded PUBLICMENU, its DOM references the
new app and unchanged character bundle; captured error logs empty. Receipt
`evidence/native-reflection-demand-delivery-20261105.json`. No new tab, second
deployment or extra Telegram test card. This is delivery/menu acceptance, NOT
public scene GPU/FPS or an updated Windows application binary. A subsequent
docs-only main commit does not replace the runtime revision above.

The unrelated stale roof test now constructs its under-roof point/clear control
from authored house bounds instead of assuming DEM spawn lies under the house.
Its strict blocked/clear/night assertions remain; production visibility is unchanged.

## Limits

Not ordinary Windows-game inspection, Metal/DX12/iOS/mobile/XR parity, startup
or FPS improvement. In particular, this does not solve browser Earth frame cost.
Default-enabled reflection rendering is unchanged. The actual legacy Windows
window and HTTPS process are not restarted; Defender submission remains deferred
without exclusions, quarantine changes or another application-binary launch.
Publication is separate from these local integration gates.
