# Solar Terrain Queries And Exact-Reuse Experiments

## Finding

Retained Earth217, RTX3060Ti/Vulkan, 788x559. A 20-draw stage-profile run
(16 reheats/draw, restored inputs, first four excluded) reports median GPU ms:

| Scope | Median ms |
| --- | ---: |
| Complete component | 18.665216 |
| Prepare | 1.096704 |
| Expand | 7.805440 |
| Lighting | 0.175616 |
| SolarLighting | 9.108480 |
| Compose | 0.359424 |

Stage timestamp instrumentation has overhead. Individual medians do not sum
to the median whole interval; do not compare this as an uninstrumented speedup.
All profiled outputs retain the canonical native image, not browser parity.

Actual instrumented SolarLighting executes 204623 relief root calls and 509967
loop iterations, in 27004 pixels. Maximum calls/pixel=14, summed steps/pixel=1045,
maximum steps in one root=1024. A 1024 maximum does NOT prove budget exhaustion:
the final iteration can still return a hit/miss. No budget change is justified.

Separate scoped counters reproduce the original step sum at EVERY pixel, not
only in aggregate. Both repetitions have identical output hashes:

| Root-query origin | Iterations | Share | Maximum/pixel |
| --- | ---: | ---: | ---: |
| Other (including surface solar shading/shadows) | 120021 | 23.535% | 9 |
| Sky view-body visibility/clipping | 278567 | 54.625% | 499 |
| Camera-to-Sun optical depth | 81978 | 16.075% | 6 |
| Volume sample-to-Sun optical depth | 29401 | 5.765% | 1024 |

These are iterations, NOT shader instruction costs or proportional GPU times.
Early misses with no loop iteration are included in root-call counts but absent
from scoped step totals. This distinguishes the visible-body query from twelve
volume queries and motivates targeting view-body/source support next, rather
than blindly lowering scattering sample counts or terrain budgets.

## Diagnostic Methods

`tools/specular-solar-relief-counters.mjs` pins actual Solar/Compose source SHA.
Only the root/main functions gain invocation-private counters; diagnostic Compose
replaces publication. Original arithmetic, calls, returns, helpers and payload
stay. Total steps use low/high 11-bit output channels; calls and max-root steps
occupy the other channels. Two unused record floats carry the counts exactly.
Analyzer rejects nonfinite/fractional values, bad extents and impossible counts.

The `--scopes` diagnostic tags exact call sites in `getSkyColorInternal` and
`integrateAtmosphereSegment`; default scope captures remaining calls. It counts
the unchanged root iterations. Two 12-bit count pairs fit F32 exactly for values
0..2048; any larger shader count emits a negative sentinel BEFORE packing.
All published integers are exact RGBA16F; analyzer rejects sentinel/invalid data.
Inactive records mask their old atmosphere distance. The initial scope source
used reserved WGSL name `active`; Naga caught it, final `publishEnabled` source
passes validation. Only the final v2 capture is evidence.

## Camera Context: Cost Rejected

Independent source audit finds four identical camera/view-only calls across sky
misses: camera Sun optical depth (including blocked sentinel), camera Sun
visibility, scene Sun visibility and frame glow. Per-ray body visibility and
twelve distinct volume origins must NOT be substituted for one another.

`tools/sky-camera-context.mjs` tests exact reuse without a LUT/approximation. It
pins the original capture/source and reserves one fresh poisoned 384-byte scratch
record AFTER ordinary capacity, increases capacity/scratchBytes consistently,
shifts later resource offsets and preserves every old resource byte. A sixth
per-tile stage after Prepare computes the four scalars using the SAME Solar
helpers and arguments. Solar reads only the reserved last record. Multiplication
order and atmosphere guard remain unchanged. Ordinary tile indices cannot touch
that record; a later dispatch supplies the existing storage dependency.

This is NOT an ordinary transport ABI or cross-frame cache. There is no reuse
across camera/eye/scene generations: each tile recomputes current inputs, and
each replay restore poisons the new record. It adds no geometry/source change.
An omission negative control proves consumption: skipping `specularSkyCamera`
produces 40989 nonfinite halfwords and native SHA `f0b7f47f...`, not the baseline.

Same-EXE uninstrumented Vulkan A/B/A, 20 draws/arm, 16 reheats, first four excluded:

| Arm | Median ms | Nearest-rank p95 ms |
| --- | ---: | ---: |
| Original before | 18.039024 | 18.281664 |
| Camera context | 18.256656 | 19.107968 |
| Original after | 18.016192 | 18.400352 |

1.206..1.335% slower: NOT ADMITTED. No altered grouping/padding/dispatch sweep,
ordinary integration, DX12 sweep or deployment. Reduced repeated source work
is not a measured cost win.

## Header Boolean Memo: No Cost Win

`tools/relief-header-memo.mjs` is a separate ABI-free experiment. The result of
`globalReliefHeaderOk()` depends only on immutable read-only binding18 and length.
Cache its BOOLEAN per invocation with separate initialized private readiness/value
flags. Both false and true are cached; no temporal/shared/workgroup state. The
header formula and every other function remain byte-identical in all three heavy
modules. Independent review found no correctness issue within these admitted
read-only immutable-source contracts; this is not permission for mutable aliases.

| Arm | Median ms | Nearest-rank p95 ms |
| --- | ---: | ---: |
| Original before | 18.143312 | 18.338528 |
| Header memo | 18.148784 | 18.740384 |
| Original after | 18.060400 | 18.684864 |

0.030..0.489% slower: NOT ADMITTED. Do not retry this with different branch spellings.
Across BOTH candidate A/B/A matrices, all 120 unique ordinary outputs retain
native SHA `6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite values and original 460 browser halfword differences (max
0.087890625). Every child exits 1 under the unchanged strict browser comparison.
No tolerance silently widens, and these are not full-frame/browser FPS claims.

## Evidence And Reproduction

```powershell
node tools/specular-solar-relief-counters.mjs SOURCE.airspc COUNTS.airspc
node tools/specular-solar-relief-counters.mjs SOURCE.airspc SCOPES.airspc --scopes
node tools/specular-solar-relief-counters.mjs --analyze FILE.rgba16float 788 559
node tools/specular-solar-relief-counters.mjs --analyze-scopes SCOPES.rgba16float 788 559 REFERENCE.rgba16float
node tools/sky-camera-context.mjs SOURCE.airspc CONTEXT.airspc
node tools/relief-header-memo.mjs SOURCE.airspc MEMO.airspc
```

Original: `7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Solar source: `c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f`.
Counts capture: `578691519b043f4749ef80d943416a6ac7965dd506772e4ea179f78d2002c75e`.
Counts output: `f31a67d0a303209ddd769993b5ec9a1c1880d16cdff71b986b95024ad3aee52e`.
Final scopes capture: `1291390139e518f6dfc3dd5c8cf336ec94a984f89087cd5e7394885a36e7bdb6`.
Scopes output: `e65daf04398e170604c1d8f5a15375d6cfe22758b9dc52e8fae8a102ff06bfe8`.
Context capture: `2edc9ae98d0aa21fbc412fe5b9f3c1e81e5bca30f527135d8210772b4b292a4f`.
Memo capture: `3160c5f352359de7f2189d3a771ae603c505458213ce004c03fa526b6e101118`.
Same replay EXE: `264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd`.

Local logs `.specular-stage-profile-vulkan-20261106.log`,
`.specular-solar-{counts,scopes-v2}-vulkan-20261106.log`,
`.sky-camera-context-vulkan-{before,candidate,after}-20261106.log`,
`.relief-header-memo-vulkan-{before,candidate,after}-20261106.log`;
large captures/readbacks remain local QA artifacts, not game assets.

17 targeted tests pass, zero skips here, covering source reversibility, unchanged
payload/schedule, reserved poisoned-record ownership, counter bounds and exact
per-pixel reference sums. Independent worker authored nine counter/context tests
and performed source/memo review; coordinator added memo/scope tests. Actual Naga
validates candidate modules; ordinary shared-pass assembly also passes, which is
not compilation. No production build, Browser Use/visual acceptance, profiler,
driver/clock/security/counter changes or paid Cursor retry. User GPU-counter
restoration remains pending. Full original goal is ACTIVE; FPS is not fixed.
