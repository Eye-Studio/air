# Matched Actual RHI Sky View State

Status: controlled v3 source-swap matrix PASS, not ordinary/default promotion.
The broad goal and prior v4/surface-heavy timing failure remain open.

## Protocol

`tools/helpers/primary-sky-view-rhi-pair.mjs` captures the exact original
DirectPrepare passed to the live split builder, actual consumer/producer source
and compiled pipeline identities. The original source recompiles with the same
explicit extended four-group consumer layout; its extra group3 is unused. This
is NOT a separate default-off RHI instance or a byte-identical three-group layout.
All other actual RHI pipelines, device, scene buffers and view inputs are shared.

Canonical role substitutes only that original source pipeline and suppresses
the exact producer (identity-checked1x1x1), including its entire pass. Candidate
executes the actual producer and consumer. No fake empty producer pass is timed.
Full-frame GPU bookends remain valid; suppressed producer per-pass timestamp
slots are unwritten and INADMISSIBLE. Never sum/interpret those per-pass values.

Three authored frozen states: ground, upward view, upward/opposite-Sun. Each
uses ABBAAB roles,8warm/32measured frames per cohort,96measured frames per role
per state. Full reflections/rigid model/atmosphere/post/display remain enabled
as in the preceding smoke test; indirect/glossy idle. Render512x320/display1024x640.
No changed field, quality, sample count, exposure or source-root budget.

## Results

Child18492 completed160.618s/errors0. All18captured RGBA8 final images match
within their state, including original/candidate roles. Buffer/texture creation
and image uploads are zero in measured frames. These counters do not measure
every bind-group/driver allocation. Final-image equality does not independently
certify every pre-tonemap HDR value or intermediate frame.

| State | Original Median/P95 ms | Candidate Median/P95 ms |
| --- | ---: | ---: |
| Ground | 6.226 / 7.012 | 6.160 / 6.160 |
| Sky | 2.097 / 2.097 | 1.901 / 1.966 |
| Opposite-Sun sky | 2.818 / 2.818 | 2.621 / 2.621 |

All states pass existing full-RHI median AND P95 <=1.05x gates. Sky medians
improve9.375%/6.98%; ground~1.05%. Not browser RAF/UI/streaming or normal-clock
user FPS, not cold-cache/any-device startup acceptance. Original source compile
wait11.478s is API wall wait only, unbalanced and not isolated compiler CPU.
360suppressed producers/360real producers and1440consumer substitutions match
720frames and four tiled consumer dispatches per canonical frame.

Preflight review found the source API is frozen; the helper now replaces it
with a frozen wrapper clone and restores the original global identity, never
mutating it. Nine mock tests cover this and exact pipeline/dispatch provenance.
No GPU was restarted for that preflight fix.

## Evidence And Next Gates

`docs/evidence/primary-sky-view-matched-rhi-20261116.zip`, SHA256
`dcc2773530d3981f0720e6216150de87866ef63a817dcbdf88767adce5e76e9d`, contains
all18raw final images, per-frame cohort timings/counters, real v3 packet, frame
inputs, actual WGSL, changed-source snapshots and provenance. Replay recomputes
all quantiles, image equality, source pins and allocation gates. Underlying
resolved GPU timing samples are retained, not raw u64 timestamp query buffers.

All worker/GPU owners terminal. No unchanged rerun needed. Next current v4
camera-pair/ordinary-browser domain and actual stereo/moving/bank transitions,
then portability/default policy. The prior v4 Direct-only timing failure is not
erased by this different v3 full-RHI success. No production deployment yet.
