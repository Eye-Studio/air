# Matched Actual RHI Sky View State

Status: controlled v3 and v4 source-swap matrices PASS, not ordinary/default promotion.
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

All worker/GPU owners terminal. No unchanged rerun needed. Next ordinary-browser
domain and actual stereo/moving/bank transitions,
then portability/default policy. The prior v4 Direct-only timing failure is not
erased by this different v3 full-RHI success. No production deployment yet.

## V4 Camera-Resident Qualification

The same protocol ran against the actual 12,886,552-byte v4 relief packet,
published through camera interest/loading (`point-pair-v3-v4`), without a v3
downgrade. Child11652 exited0 after320.715s, errors0/diagnostics0. All18 final
images match and measured frames allocate no buffers/textures or image uploads.

| State | Original Median/P95 ms | Candidate Median/P95 ms |
| --- | ---: | ---: |
| Ground | 8.847360 / 10.158080 | 8.781824 / 8.847360 |
| Sky | 3.145728 / 3.145728 | 2.490368 / 2.490368 |
| Opposite-Sun sky | 12.058624 / 15.269888 | 11.730944 / 11.796480 |

All median/P95 gates pass. Sky median improves20.83%, opposite-Sun2.72%,
ground0.74%. These remain frozen offscreen results, not browser FPS or motion,
stereo, all shadow modes, native parity, or startup acceptance. In particular,
DirectLighting waited100.264s and SpecularLighting99.259s at the pipeline API;
SpecularSolarLighting36.686s. The optimization does not fix these waits.
Original-source recompilation21.514s is unbalanced, not cold-cache evidence.
The earlier Direct-only method1.5 cost failure is retained.

Archive `docs/evidence/primary-sky-view-v4-matched-rhi-20261116.zip`, SHA256
`056444c2689c53781749af38f3d10ecf3395ce0d741ad211d3ee085ea0a541dd`.
Shared verifier `tests/helpers/primary-sky-view-matched-evidence.mjs` preserves
the v3 checks and additionally requires camera residency and v4 publication.
`tools/helpers/primary-sky-view-rhi-policy.mjs` permits residency only with the
isolated pair route, rejects malformed/combined flags, and changes no defaults.
