# V4 Actor-Core Enclosures And In-Loop Cost Gate

Private tooling only. No ordinary shader, geometry, RHI binding, physics,
settings, native game or public deployment changed. This candidate has not
improved the tested workload. The full Earth FPS/quality/parity goal stays open.

## Implementation And Boundary

`tools/candidates/relief-range-v4-core.mjs` extends the existing v3 empirical
range helper only within the actor's strict weight-one core. That domain keeps
the actor moat mask zero. The camera projection is separately enclosed, and
blend width/min-max metadata must be finite. Trusted finite node/descriptor
ownership is a precondition; metadata extrema do not authenticate node storage.
Outside the actor core, including camera-only and blend/moat regions, UNKNOWN
retains the original field solver. The empirical rounding allowances are NOT
a portable or continuous first-hit certificate.

`tools/relief-range-v4-probe-fixture.mjs` retains the actual canonical additive
v4 reference, not a simplified actor-only reference. The real v4 packet uses
an exact257-square central actor crop of the verified513-square DSM, with the
original513-square camera field and synthetic100m global parent. The original
grid step/origin relationship is preserved; this creates no finer geodata.
Explicit513 dimensions, byte count and SHA checks precede fixed-stride copying.
An executed optional-real-asset test compares every cropped node with the
relocated camera payload and checks descriptor dimensions.

`tools/candidates/relief-range-loop-jump.mjs` tries a separate range path every
fourth canonical iteration, at most eight attempts, when the existing step is
under16m and the field is positive. Proposals use4..64m reaches, clamp to tExit
and must exceed the original step. Only a positive-outside-tolerance range may
advance. Full finite trace/rate/reach/tag validation precedes installation;
UNKNOWN leaves the canonical state unchanged. Contradictions retain old state
and invalidate the numeric counter channel. No radius is encoded as a derivative.
Accepted jumps consume the same loop budget; no ordinary budget is shortened.

The optional rejection diagnostic adds a per-ray mask: bit0 records a domain
failure, bit1 a valid range failing the positive-band test. It is NOT timed.
The manual runner validates attempts/jumps/mask causality and rejects mixing
reason instrumentation with timing. Counts are rays with rejection categories,
not independent per-attempt counts or GPU cycles.

## Actual NVIDIA Ampere Results

Same existing Chrome tab and local trusted HTTPS.1584dispatch cases per packet,
not1584unique physical rays: the scalar fixture repeats directions at four
quantum/segment labels. It contains many axial/edge cases. These are bounded
microbenchmarks, NOT an ordinary captured frame or proof of scene FPS.
The inherited shader eye is55.8N/37.5E at radius+5000m; it is not the current
ordinary Earth spawn/view. Preserve that distinction in any performance report.

The v4 enclosure probe passes sampled containment with zero errors/repair drift.
Synthetic overlap and separate v4 each enclose92cases. The real v4 crop encloses
72cases, leaves1512UNKNOWN; its coupled zero-bound negative control produces288
range-pair violations. Each supported packet requires nonzero coverage and
control sensitivity on normally valid indices. Seventeen samples do not prove
the continuous segment. No overhead timing is requested in this v4 probe, and
the unused third cost pipeline is not compiled.

In-loop comparison: all11088scalar results (1584x7packets), root bits AND query
counts agree; control7480/repair0/invalid0/errors[]. No jump is accepted anywhere.

| Packet | Attempted cases | Attempts |
| --- | ---: | ---: |
| Ridge v3 | 168 | 708 |
| Overlap v4 | 208 | 912 |
| Separate v4 | 192 | 796 |
| Real DSM v3 | 168 | 744 |
| Real DSM v4 | 336 | 2060 |

Real-v4 isolated GPU median: original2.301952ms, candidate3.235840ms. Four warmup
and16measured AB/BA trials, eight dispatches per timed batch, per-dispatch
medians. No locked-clock, foreground FPS or whole-frame improvement claim.
This implementation is not a performance candidate for promotion.

The separate reason-instrumented GPU run also has exact roots/counts and no
errors. EVERY attempted case reports domain-only rejection; band-only/both are0.
That category combines projection uncertainty, core ownership, camera-domain
and other invalid enclosures. It does not prove which subcondition dominates.
It disproves attributing this run's failures to the height/tolerance band alone.
Do not rerun unchanged or infer that ordinary off-axis scene rays have the same
rejection distribution. Capture the real workload before tuning these gates.

## Architecture Review And Next Work

The shared physics mesh is ALREADY GPU-visible in binding16 through
`engine/terrain/gpu-packet.js`, `runtime-patch.js` and the existing heightfield
DDA in `ray-intersections.js`. Global relief is still evaluated before resident
footprint masking. A new mesh BVH by itself will not remove that global query.
The unchanged local-hit-first coverage shortcut is already rejected; see
docs/local-terrain-cover-2026-10-29.md. Do not recreate it as a fresh optimization.

Runtime mesh vertices sample the curved source field on a regular local lattice;
triangle interiors are not the same continuous bilinear/radial field. Preserve
this distinction when selecting authoritative geometry and error budgets.
Current shared heightfield storage is about1.1MiB, up to16patches aggregate;
seven scene storage buffers plus scratch already occupy eight stage slots.
Do not add an unbudgeted ninth capture/acceleration buffer.

Next: capture actual submitted mono primary hits, uniforms, published terrain
generation and canonical SpecularPrepare source; derive/replay the REAL reflected
ray inputs. Preserve raw f32 bits (including signed zero), frame/rebase ownership,
transaction rollback and menu retirement. A biased synthetic ray set is not a
substitute for the actual expensive SpecularExpand workload.

Raw reports/errors/input hashes use ROOT
docs/evidence/planet-regression-isolation-2026-10-30/relief-range-v4-* and
relief-range-loop-*. Source/Naga, sampled containment, numeric equality and cost
are separate gates; none is ordinary/native/public performance acceptance.

## Actual Workload Capture Design Review

Do NOT use arbitrary post-submit primary textures as actual Prepare inputs:
character/rigid passes can overwrite hit textures later in the encoder, and the
existing primary getter omits hit3, which canonical loadPrimaryHit reads.
Latest uniforms at asynchronous analyze() time can also belong to a later frame.

The smaller route found after review is to capture the EXISTING SpecularPrepare
scratch records, rather than reconstructing rays from incomplete textures:

- `rhi/webgpu-glass-transport.js::createWebGPUTransport` already supports
  gpuStagePerf=specular with separate labelled passes. A tools-only wrapper can
  copy scratch immediately after the selected specularPrepare pass ends, before
  Expand and before scratch reuse by the next tile. No new shader is required.
- Intercept only this transport owner's buffer creation to add COPY_SRC to its
  scratch and tile-parameter buffers. Preserve all other descriptor bits. Group2
  already owns scratch binding0 and dynamic tile-uniform binding1; do not add a
  ninth scene storage binding or change ordinary pipeline layouts.
- Capture one explicitly selected tile per request, bounded to the existing
  scratch budget. Copy that tile's16 parameter bytes at the actual dynamic offset
  and the scratch bytes on the SAME encoder. Record actual source manifest/stride
  and base-member offsets; extract stored reflOrigin/reflDir/applyReflection from
  actual Prepare output, not a separately recompiled approximation.
- Mirror uniform bytes synchronously after the canonical writer, and copy the
  actual published global-relief buffer with COPY_SRC enabled by a QA owner shim.
  Respect its used extent, transaction commit/rollback and live rebase generation;
  staged buffers are not published data. Reject unsupported summary layouts unless
  their actual metadata/tables are captured too.
- Do not map before submission. A matching RHI endFrame success must commit the
  pending capture after queue.submit; failed/aborted frames discard it. Track
  mono view/slot, tile identity, frame serial, resize generation and owner lifetime.
- Copy borrowed bytes before unmap; export versioned binary with exact f32 bits,
  uniform/packet/source hashes and eligibility rules. Hold one pending request,
  bounded allocation/map timeout, and drain safely on menu/device loss/close.

First tests must prove same-token coherence, failed-submit cleanup, rollback,
rebase, tile reuse, borrowed-buffer poisoning and no ordinary-path changes.
One tile is a documented subset, not a complete-frame distribution. Capture
several named tiles on explicit frozen frames if needed; never silently combine
different frame/generation packets. This design is NOT implemented or accepted
yet. It supersedes the preliminary missing-hit3 replay plan.

## Verification Receipt

Final source suite with rootnative/debug/wgsl-validate.exe selected via
AIR_WGSL_VALIDATOR:2606total/2605PASS/0FAIL/1skip,53.686s. The optional real DSM
crop test actually ran here. ROOT log:
.air-agents/relief-range-loop-v4-final-source-tests.log, process terminal0.
No native game/build/public/ordinary-frame acceptance was performed this turn.

Focused source/host tests: relief-range-loop-jump, relief-range-loop-fixture,
relief-range-v4-core, relief-range-v4-probe-fixture and the executed manual-runner
test suite. Tests cover fallback/control flow, caps, contradiction invalidation,
causal reason decoding and no timing of reason-instrumented source.

For CHANGED candidate validation only, stage with
`node tools/relief-range-v4-probe-fixture.mjs --real-root <verified DSM directory> --stage <served dist>`
and reuse the existing `/tests/relief-range-probe-gpu.html` tab. Loop stager is
tools/relief-range-loop-fixture.mjs, with EITHER --timing OR --reasons. It uses
the existing `/tests/resumable-relief-gpu.html` page. Do not rerun unchanged
no-win trials. Ordinary dist/build-info are not replaced by these QA overlays.
