# Current Published Specular Source Baseline

## Provenance Correction

Retained regional capture9a623739... contains Solar f811fd5d..., with two
mutually exclusive Sky call sites. Current published d97584d12 contains the
already-released single Sky call-site fusion: Solar7955dc48.... Thus historical
descriptor/workgroup/header compiler timings on f811 are NOT timings of current
published Solar. Keep them historical; do not extrapolate their rejection or
timings into current-source performance. This does not invalidate their scoped
source proofs or turn a failed experiment into accepted runtime code.

`tools/current-specular-capture.mjs` reproduces all five exact current modules
from the shared generator. Only known wrap comments/whitespace and the published
specularSolarLight function change relative to retained inputs. Wrap tokens must
remain identical; final complete module bytes must match five fixed current
hashes. Stage order/entry/384-byte record are guarded. Original frame uniforms,
geometry/geodata/textures, bindings, dispatches and expected browser output bytes
are unchanged. This is current shader code over HISTORICAL inputs, not a newly
captured live browser frame.

Generated capturebedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b.
Tests independently compare complete modules/manifest with the separately
exported selected public d97584d12 tree. No arbitrary source differences are
normalized. All five modules pass actual Naga. A changed effect graph, additional
stage, opt-out graph or source drift cannot silently replace this fixed baseline.

## Actual Current-Source Profile

Same RTX3060Ti/Vulkan replay binary1fbfebb7..., original788x559/five stages/
twelve tiles,8restored outputs/0reheats. Owned child30348 terminal exit1/32.930s;
all8native output hashes stay6b935978..., no nonfinite and original460browser
halfword differences/max0.087890625 remain STRICTFAIL. One existing compressed
native image is referenced instead of retaining duplicate copies.

GPU intervals93.316640(first), then17.962976/18.081504/18.534240/18.898240/
17.862496/17.904320/18.076864ms. Excluding first, upper median18.076864ms.
Stage medians: Prepare1.166336, Expand6.647808, Lighting0.188416,
Solar9.654272, Compose0.365568ms. This is a component profile, NOT frame FPS,
an A/B speedup or a comparison with differently warmed historical measurements.
Native Solar pipeline creation24.561s observed; cache state is not controlled.

Independent official Dawn0.6.2 D3D12 compile-only baseline of CURRENT Solar:
pipeline24126.7894ms, child17928exit0/24.778s, no errors/fallback adapter.
No native image/FPS execution in this compiler gate. Both jobs use hidden owned
6GiB/120s/4GiB-free/256MiB-output guards; no system/clock/security/counter changes.

## Current Opt-Out Comparison: Predeclared

The explicit regionalParentElision:false graph is generated independently and
must match the exact reverse of the qualified regional function in Expand.
All other modules, especially CURRENT Solar7955, and the complete retained
payload/metadata remain identical. Control capturebeface3030518a3e0d1117d10aa4205aed779691eeed60e908dc1cc1ac175812.

Compare control/default/control,20draws/16untimed reheats per draw, first4
excluded. Fixed >=5% warmed whole-component median gain against BOTH controls
and <=5% reference drift, with exact native image identity, are required to
confirm the prior optimization on this new baseline. No code/default/settings
change is made merely by measuring it. Do not compare the earlier8/0 profile
directly with this20/16 cost gate or infer whole-game/Metal/browser FPS.

```text
node tools/current-specular-capture.mjs .air-agents/relief-regional-expand-20261107.airspc FRESH.airspc
node tools/current-specular-capture.mjs FRESH.airspc CONTROL.airspc --regional-control
node --test tests/current-specular-capture.test.mjs tests/current-specular-source-evidence.test.mjs
```

Profile/compiler artifacts: docs/evidence/current-specular-source-20261107/.
Public code is unchanged; full original goal remains active and incomplete.

## Current-Source Opt-Out Result

Actual same-binary Vulkan control/default/control medians:
17.276416 /16.083872 /17.405184ms; p95 17.823456 /16.615232 /17.669888ms.
Default gain6.9027%/7.5915% against both controls, reference drift0.7426%:
fixed >=5% component gate PASSES. All60 outputs retain6b935978.../0nonfinite/
460browser differences, strict replay exits1. Owned18876/27644/17956 completed
in16.166/15.664/16.258s with unchanged guard/policy settings. These measurements
use CURRENT Solar7955 in all three arms and do not mix the8/0 profile into the
20/16 comparison. No new DX12 cost or ordinary browser/Metal/FPS claim.

18 focused checks PASS/0skip, including shared public-tree equality, five-module
Naga, source-control equality,4080 exact ordered native timestamp spans and
compiler/provenance gates. Common bounded evidence readers/checks are reused
instead of copying compiler-test bodies. No ordinary code/default changed or
new deployment followed this verification. The public regional optimization
remains enabled; the workgroup-header candidate remains unadmitted.

One existing tracked compressed native image serves all68 verified outputs.
After hashing,70 OWNED failed/derived temporary capture/image files were removed
(1,107,519,899bytes); source inputs and refreshed baseline were retained. Sanitized
cleanup receipts are in the evidence pack. No user assets, unrelated files,
browser/game windows, system settings or unowned processes were touched.

Reproduction must preserve the existing AirOwnedProfilerJob guard from
native/tools/profile-dawn-sky.ps1: hidden/suspended owned launch,6GiB hard Job,
120s/4GiB-free/256MiB-output caps, cleanup and environment restoration.
Replay arguments: capture/vulkan/profile-stages, optimized mode;8/0 for the
profile,20/16 for each comparison arm. Compiler arguments use
tools/dawn-capture-compile.mjs,capture,d3d12,specularSolarLighting and the existing
official webgpu0.6.2 index.js, no dump/unsafe flags. Native/Dawn executable SHAs
and exact selected source/metadata hashes are retained in the receipts.
