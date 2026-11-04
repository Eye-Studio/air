# Same-Browser Specular Replay Gate

## Implemented Path

`rhi/specular-browser-replay.mjs` reuses AIRSPC01 semantic admission and the real
GPU snapshot/readback helper. It recreates captured resource formats/mips, sampler,
successful WGSL sources, entry points and explicit layouts, including the current
16-byte group2 parameter binding plus captured dynamic offsets. It uses the
original grouped pass and tile-major dispatches, never regenerates native tiles.
Current grouped/default-view/zero-offset/RGBA16F scope rejects unsupported cases.

Metadata is detached before asynchronous compilation; decoded input bytes are
borrowed immutable until close. Every run restores all inputs and NaN-poisons the
entire output before dispatch. Complete RGBA16F comparison includes alpha and every
pixel; exactness requires zero differing/nonfinite half words, with no tolerance.
Creation failure retires owned allocations. A busy owner rejects a second run;
close waits for all pending mapping/validation before destroying resources. No
ordinary game modules import this diagnostic owner; it performs no automatic runs.

`tests/specular-browser-replay.html` and its runner are explicit loopback/?real=1
QA only. File selection alone does not request a GPU. Load is explicit; compile
stages remain visible, normal runs are sequential, and negative controls clearly
report mismatches rather than claiming success. Close drains owner before device.
Independent review found missing GPU-failure latching and a stalled-fetch exit
hazard; final runner latches device-scoped failure, disables replay, preserves
error status, ignores stale-device events and aborts fetch on pagehide before
awaiting retirement. Those host fixes have separate behavioral tests.

One bounded Codex worker implemented the initial QA UI, then disjoint owner/UI
tests and a read-only review. Coordinator owns the replay implementation, fixes,
integration and actual GPU acceptance. No Cursor paid retry occurred.

## Real Ground Frame Acceptance

Reused Chrome4/tab1570324723 and existing HTTPS16564. Exclusive URL:
`/tests/specular-browser-replay-20261104-v1/tests/specular-browser-replay.html?real=1`.
Staged the HTML/runner and four RHI ESM files preserving tests/../rhi layout; no
ordinary entrypoint, build-info or game bundle was replaced. Existing native
application remained at MENU. No additional browser/server/window was started.

File chooser automation was unavailable because the extension lacked local-file
URL access. No extension/security permission was changed. Instead, copied the
known test capture into this exclusive QA directory and explicitly clicked Load
staged capture; it reads the ordinary same-origin HTTPS test asset with a bounded,
abortable stream. The original Downloads file remains authoritative.

Input: frame217/788x559/27resources/12tiles/single-point-v3/cloudsOFF,
433945096bytes, SHA-256
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
This is the active reflected ground view from the attribution receipt, not the
old empty orbital overview. Same-browser shader creation times84.3/4181.3/7793.7/
29447.7/50.1ms were observed; they are not a startup/cache improvement claim.

Both initial full replays are bit-exact against the captured browser fxTemp:
1761968half words, zero differences/nonfinite values, maxabsolute0. Then:

| Negative Control | Differing Half Words | Nonfinite | Max Absolute Error |
| --- | ---: | ---: | ---: |
| Omit Solar | 80892 | 0 | 31.0751953125 |
| Omit Expand | 44232 | 0 | 31.0283203125 |
| Omit Compose | 1761968 | 1761968 | 0 finite error |
| Mutate litColor pixel0 | 3 | 0 | 0.583984375 |

After all four controls, TWO more full replays are bit-exact again. Thus reset
and contamination recovery are observed on actual GPU, not only mocked. Console
GPU errors empty; Close replay visibly completed and run buttons became disabled.
No GPU timestamps/FPS are produced by this owner, and no performance acceptance
is claimed. Native Vulkan's460word difference remains an open cross-backend
finding, not a weakened browser tolerance or a proven rounding-only explanation.

`docs/evidence/specular-browser-replay-20261104.json` retains observations and
capture/live/final source hashes. Live owner hash equals final71f66ca604826e;
the live runner predates the two final host review fixes, which are tested
separately. Do not mislabel those host fixes as live-v1 execution evidence.

## Tests And Next Action

Eight mock tests exercise real snapshot padding/readback, actual dispatch order,
descriptor/range matching, repeat restore/poison, failure retirement and pending-
map close ordering. They intentionally do not emulate shader math. Comparison
tests include byte offsets, alpha, signs, finite subnormals and nonfinite values.
Full Node checks and UI lifecycle results are recorded in the current handoff.
Final focused12/12PASS:8owner/comparison plus4behavioral UI tests for fault
latching, no false exact-success report, stale-device events, pagehide fetch abort
and close-before-device-destroy. Full3216total/3164PASS/52skips/0fail57272.1754ms.
No Cargo or browser bundle build is required for these isolated diagnostics.

Cleanup verified the temporary staged capture's SHA-256, then removed ONLY that
433945096-byte generated copy after Close replay. Downloads original remains.
To rerun, restore that named capture to this private directory's tests/capture.airspc;
the page and relative RHI modules remain staged. Do not enable broader extension
file access or replace the ordinary game entrypoint. Current readback helper
uses a64MiB staging budget; larger output targets are not accepted by this path.

Same-backend active-path exactness is now established. Next optimization must use
this SAME captured workload/source bank and full-output/negative controls, with
GPU timestamp cost evidence and a materially new source delta. Do not repeat the
closed root/LUT/coherence/fission candidates or the inactive overview. A retained
original vs candidate pair must share resources and device; do not infer speedup
from separate cold startup intervals. No game/default/public change in this step.
Full performance/world/water/platform/mobile/XR/store goal remains active.
