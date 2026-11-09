# Admitted frame sky and producer-inclusive cost

This is research qualification, not production activation or a scene-FPS claim.
Public runtime remains 38d29799d. The complete project goal remains active.

## Implementation

- `engine/render/sky-field-admission.mjs` validates immutable model/profile,
  body identity, altitude, resolution, solar and geometric qualification data.
- `rhi/webgpu-admitted-sky-input.mjs` snapshots trusted configuration, rejects
  unsupported frames before allocation, and uses spare lanes of the existing
  80-byte packet. F32 bounds round inward, never outward.
- `shaders/webgpu/admitted-sky-field.mjs` preserves the canonical exact fallback
  for unsupported Sun, cloud, body radius, atmosphere profile, radius or height.
  Small conservative guards (1e-6 Sun-up, 1e-4 metres) exclude numeric edges.
- `rhi/webgpu-frame-sky-field.mjs` accepts an optional input-admission callback;
  default packing and immutable frame-slot/fence ownership remain unchanged.
  Invalid ABI throws; policy rejection returns null without allocating.

Qualifications are reviewed data, not certificates manufactured by the packer.
The host must bind matching immutable Sun direction/intensity, model, anchor,
body centre, render origin and representation. Shader radius checks do not
establish body identity. Existing exact-owner revision errors remain errors.
Relief/cloud transport, twilight and arbitrary world-wide domains are not admitted.

## Actual Evidence

`docs/evidence/admitted-sky-20261109/` retains exact sources, WGSL, packets and
readbacks from NVIDIA Ampere D3D12. Owned child30336 exited0 in4.474s.
Two64-ray admitted controls actually differ from exact, maximum relative errors
0.1703%/0.1986%. Seventeen fallback controls match canonical bytes, including
the exact cloud-enabled threshold0.5. Five host rejections allocate no slots.
Three slots allocated/retired, no live tickets or GPU errors after disposal.

`docs/evidence/frame-sky-cost-20261109/` retains a controlled128x96 actual-house
comparison against selected clean09b367617 sources. Owned child22228 exited0
in16.992s. Sixteen A/B/A pairs all pass5% stationarity gates. Each candidate
consumer has its own preceding bake INSIDE the timestamp span:2048 timed bakes.
Median candidate/reference ratio0.8026514 (about19.7% less component GPU time).
Indirect-only image relative L1 is reconstructed from half-float buffers; see
the exact report rather than using total HDR energy as the denominator.

These are128-dispatch amortized batch timings, not frame latency. The cost tool
uses manual shared-kernel bindings, not repeated RHI ticket creation; lifecycle
is tested separately. Cold compilation remains slower for the candidate.
No ordinary browser image, full-frame FPS or native GPU parity is accepted.

Validation: full Node suite5525PASS/38skip/0fail in117.089s; seven retained
WGSL modules passed Naga using the existing stdin validator (no Cargo
generation overlap). Archive tests authenticate raw artifact hashes; matching
current source comparison tolerates Git CRLF checkout normalization only.

The independent review found outward F32 rounding and cloud-threshold mismatch;
both were corrected before these retained runs. Older exploratory runs remain
untracked and are not the acceptance source. Historical frame-owner evidence
uses an exact three-edit source reversal helper, not retroactive GPU validation.

## Next Gate

Integrate into the selected runtime only with explicit world/model admission,
same-frame ownership, exact fallback and demand-driven feature allocation.
Then measure complete moving-scene frames and startup on NVIDIA/native; do not
publish a tool-only change as a game performance fix.
