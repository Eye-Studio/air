# Rocket Camera Residency And Compilation Cost

## Corrected Workload

The authored Rocket pad camera does not retain the actor-only terrain field.
`tools/helpers/rocket-camera-relief-fixture.mjs` runs the real view-interest,
camera residency, fine/point loaders and composition over actual LAN assets.
The actor requests `terrain/16/2880/1072`; the initial camera surface target
is latitude 22.9988580102, longitude -0.0006677234, distance 295.9751 m. It
requests `terrain/16/2879/1072`. Publication therefore produces schema v4
with two 513x513 point windows, not the previous frozen v3 fixture.

Both windows' complete uploaded sample bytes match their respective HTTP
binary SHA-256. The original resident collision patch is retained. This is
authored CPU/RHI reproduction, not captured browser camera/settings or proof
that the user's exact frame has this schema.

The helper uses a capture-only CPU transaction, then the GPU probe uploads
the real rebased packet and 64 frame words to the actual selected production
RHI. Its bank is explicitly constructed as `point-pair-v3-v4`: core and base
reflections are ready, but source status is `unrequested` with requested=null.
The verifier records `initial-bank-unrequested`; it does NOT call this a tested
ordinary asynchronous v3-to-v4 GPU-bank migration.

## Actual GPU Capture

RTX 3060 Ti/D3D12. Render 512x320, display 1024x640, twelve warmup plus twenty-eight
measured frames per view. Actual Rocket mesh/atlas, fine/point fields, reflection
preparation, depth copy/rigid draw, atmosphere, output/post/blit. No owned GPU jobs
overlapped. Existing user tabs were untouched, so external host contention is not
excluded. The horizon PNG was inspected and contains the Rocket/ground/sky.

| Full GPU Frame | Baseline Median / P95 | Query Candidate Median / P95 |
| --- | --- | --- |
| Ground | 5.177344 / 5.242880 ms | 5.439488 / 5.505024 ms |
| Horizon | 11.075584 / 11.272192 ms | 11.010048 / 11.075584 ms |
| Sky | 2.818048 / 3.080192 ms | 2.949120 / 3.014656 ms |

Baseline horizon Primary is 4.784128 ms and Direct is 4.128768 ms. The v4
capture still does not reproduce a 333 ms ordinary browser frame. Default
browser shadows are analytic (3), while this retained control uses hard (0).
DOF/GI/autoexposure are off; no live streaming, smoke or UI work is measured.
Do not relabel this as browser default settings or whole-game FPS acceptance.

Baseline source checkout was selected `852437f87` (runtime `99f5e4efb`), 168
executed source records. Candidate source was isolated `4352b60ba`, 169 records;
local-shadow queries remain default OFF. All input frames/views/missions and
the entire terrain packet match. Rigid on/off and three view RGBA outputs are
exactly equal. No GPU errors, texture diagnostics or measured allocation/image
uploads occurred. Sequential runs are not paired hardware-isolated timing.
Git source audit confirms baseline RHI/shaders equal the earlier `77463a9be`;
the candidate differs there only in four RHI wiring files and the query builder.

## Compiler Operations

| Operation | Baseline | Candidate |
| --- | --- | --- |
| directLighting | 142.229 s | 0.039 s |
| directShadowBody | absent | 3.721 s |
| specularLighting | 150.797 s | 101.920 s |
| specularSolarLighting | 67.555 s | 39.293 s |

These are logged pipeline-operation durations, not isolated compiler CPU or
controlled cold-cache comparisons. Do not attribute the unchanged Specular
differences to Direct splitting. Total owned runs were 454.867 s and 213.276 s.
Both finished normally before the 480 s deadline. The first attempted owner
exited after 270 ms before GPU initialization because stock Node did not trust
the LAN certificate; its failed receipt is retained. `NODE_OPTIONS=--use-system-ca`
was then inherited by the child, using existing trust without disabling TLS.

The candidate fails the unchanged 5% frame nonregression gate: ground median
ratio is 1.0506329114. Its Direct ground cost rises .851968 -> 1.048576 ms.
Do not round away the failure, rerun unchanged hoping for a favourable sample,
or activate it because compile time is better. Other prior v3 failures remain.

## Durable Evidence And Next Work

`docs/evidence/rocket-camera-residency-20261111/captures-v2.json.gz` retains both
complete captures, failed TLS owner, raw GPU/CPU/resource samples, full packet,
lossless PNG/RGBA and 197 unique authenticated executed source snapshots.
Content deduplication is by SHA-256, not pathname. Archive: 13,310,801 bytes;
SHA-256 `7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c`.
The V2 manifest is authoritative; earlier local archive drafts are not staged.
`tests/rocket-camera-residency-capture.test.mjs` recomputes input/image identity,
timings and failed promotion, and rejects wrong fields/banks/incomplete owners.
Forty-nine focused new and existing evidence/input tests pass, no skips.

Tools and evidence are on research `codex/packed-light-shadow-release`, not a
production RHI activation. No new runtime deployment follows these QA changes.
Public/LAN remain verified runtime `99f5e4efb`.

Next: attribute/remove zero-source query preparation overhead before another
candidate measurement; split the two large Specular closures with unchanged
transport equations and explicit fidelity/performance gates. Also qualify
actual browser defaults/settings and asynchronous source migration. The full
goal and reported Rocket 3 FPS remain OPEN.
