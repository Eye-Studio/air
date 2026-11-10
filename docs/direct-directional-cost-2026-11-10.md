# Direct Composition Cost Gate

## Decision

Do NOT enable the shared clear query graph by default or deploy it as an FPS fix.
The new same-session canonical/composed A/B fails the existing arithmetic budget
in all four modes. Competing Chrome GPU load also makes isolated performance
acceptance unavailable. Numeric equivalence is preserved; cost acceptance is not.

This changes the next action from further compiler splitting to eliminating
unnecessary query launches while preserving surface ambient/emission, readiness
and canonical visibility. Do not repeat this unchanged comparison or infer a
precise intrinsic slowdown from the contended data.

## Actual GPU Run

`tools/direct-shadow-frame-gpu.mjs` variant `directional-cost` uses both the
original five-stage canonical graph and current shared clear graph in one device.
Four timed samples per role/mode alternate role order, with output/scratch poison
and full readback every time. Both banks match the immutable canonical primary
packets and every F16 output word. All candidate modules pass Naga before GPU.

Owned child 21572, session 57944, exit 0 after 149.475 s. RTX 3060 Ti / D3D12;
no GPU errors. Scope is the full Direct owner on 320x192 Earth/ETOPO/house/floor
inputs with placeholder textures, NOT primary+actor+post+presentation game FPS.
Chrome remained open as explicitly requested. Before the run nvidia-smi reported
70% GPU at 1275 MHz/P3/2113 MiB; after termination 43% at 1635 MHz/P0/2070 MiB.
These separate samples do not identify intrinsic cost or per-process attribution.

Measured median milliseconds (canonical -> composed):

| Mode | Canonical | Composed | Budget Result |
| --- | ---: | ---: | --- |
| Hard 0 | 2.687 | 3.867 | Fail |
| Sampled 2 | 3.670 | 4.325 | Fail |
| Analytic 3 | 1.475 | 3.015 | Fail |
| Headlamp off -1 | 0.492 | 1.835 | Fail |

The budget is candidate <= canonical * 1.10 + .15 ms. Hard canonical samples
range 1.114..6.619 ms, candidate 2.949..14.352 ms: retain the noise, not only
medians. Stage diagnostics split passes and are NOT grouped-owner timings.
Their exact timestamp arithmetic and stage/tile order are checked independently;
zero-duration quantized stages are valid, an all-zero profile is not.

Observed pipeline creation: canonical Prepare54.530s/local35.605s/Sun22.882s/
surface9.363s; candidate common body7.450s with four cache hits, small leaves
14..93ms. Primary15.713s. These are compile observations, not cold-cache ratios
or ordinary Chrome startup acceptance.

## Deterministic Launch And Memory Accounting

`tools/direct-transport-cost-ledger.mjs` uses the production tile planner and
actual catalog/execution schedule. It never allocates GPU buffers. Counts are
launched invocations, NOT active rays or measured instruction cost. All examples
use the production preferred 256 edge; views respect hardware fallback limits.

| View | Graph | Line Capability | Dispatches | Invocations |
| --- | --- | --- | ---: | ---: |
| 1280x720 | Canonical | Either | 75 | 4,608,000 |
| 1280x720 | Shared clear | Off | 285 | 56,217,600 |
| 1280x720 | Shared clear | On | 885 | 181,555,200 |
| 1920x1080 | Canonical | Either | 200 | 10,368,000 |
| 1920x1080 | Shared clear | Off | 760 | 126,489,600 |
| 1920x1080 | Shared clear | On | 2360 | 408,499,200 |

Canonical scratch is 1,048,576 bytes (1 MiB) vs shared30,408,704 (29 MiB),
both bounded per-tile, NOT width*height*stride whole-frame storage. Parameters
are 3840/10240 bytes for720p/1080p. A single shared scratch may be reused across
serial views only under the owner's actual ordering/lifetime contract; the
ledger does not assert concurrent-eye resource sharing or total renderer VRAM.
Tests cover odd tails, side-by-side eye dimensions,128fallback,invalid depths,
unknown/unused stages, source identity and safe-integer overflow.

## Safe Next Change

Independent Mencius review found that merely dropping local stages when lights
are off is WRONG. `ray-shading.js` ambient/emission are computed in directLighting;
solar color consumes that previous color. Keeping lighting but dropping its
producer/reducer is also wrong because it validates the completed emitter cursor.
Local code releases kind/phase; preserve this before Sun/surface pool reuse.

Ordinary route: `rhi/webgpu.js` proDispatch -> `webgpu-frame-targets.js` Direct
owner -> `webgpu-glass-transport.js` tile-major schedule. Uploaded F32 uniform
words35(headlamp intensity)/90(line count) are available before dispatch, but
currently not forwarded as Direct demand. A no-source shortcut needs shared
shader support preserving ambient/emission and explicit safe readiness, not a
host-only filter. Positive line count with zero emission needs actual uploaded
emitter metadata, not an invented epsilon. Alternatively investigate a bounded
sparse GPU query queue to avoid launching all Z lanes on inactive pixels.

## Evidence

Archive `docs/evidence/direct-directional-cost-20261110/qualification.zip`,
15,326,344 bytes, SHA-256
`233f894e265707ede223d748a41a4e33c3b830f3e56299a290b74b917064972b`.
`tools/pack-direct-cost-evidence.mjs` verifies all raw output/timestamp/module
pins and the immutable earlier canonical archive. Reauthenticated stage timing
and equal-bank image forgeries reject. Selected runtime b522636f7 is unchanged.

```text
node --test tests/direct-cost-evidence.test.mjs tests/direct-transport-cost-ledger.test.mjs tests/direct-directional-composer-evidence.test.mjs
```

16 tests passed; agent ledger8 tests passed separately. Mencius closed. No
runtime source/default/native contract changed in this milestone; no Cargo or
production build/deploy claimed. Full original goal remains ACTIVE/incomplete.
Retained historical frame/dispatch/local/solar/composed and browser host checks:
21 passed (session31659 exit0). Assembly/name check passed. A whole-root suite
was not repeated for these QA-only changes; the preceding cfac7254d root run
remains6,328passed/38skipped, not a new whole-suite claim.
