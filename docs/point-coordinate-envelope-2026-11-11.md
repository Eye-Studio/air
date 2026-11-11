# Point-Coordinate Segment Enclosures

## Candidate Method

`engine/world/f32-coordinate-interval.mjs` supplies bounded arithmetic models
for finite F32 addition/subtraction/multiplication, supported division/root,
three-term dot and positive-X atan2. It includes adjacent rounding, input/output
FTZ alternatives and absolute-term reserves through dot cancellation. Unsupported
normal/denominator domains reject rather than assuming exact transcendental math.

Primary reference: [WGSL 2026-11-06 floating-point accuracy](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).
The model expands division/root errors and the admitted atan2 allowance;
trigonometric bounds are not clipped to the exact mathematical angle range.
These are declared operation models, not a universal compiler-rewrite proof.

`engine/world/point-ray-coordinate-envelope.mjs` follows the captured
pointHeightCoordinate expression over an actual F32 origin/direction and a finite
t interval. It carries intervals through local frame projection, meridian
correction and angular-to-grid conversion. Squared repeated operands may be
intersected with the nonnegative range. Integer texel rectangles explicitly
include the additional bilinear neighbor.

Unknown horizontal/trigonometric domains return status=unknown, never empty or
miss. All outputs retain gpuCertified=false. This does not yet supply parent ERP
coverage, patch support/blend masks, rounded interpolation, altitude or visibility.

## Actual GPU Evidence

Owner14424 terminated0 in0.629s on RTX3060Ti/DawnD3D12. The shader copies the
actual pointHeightCoordinate function byte-for-byte. Inputs reproduce273logged
Sun-ray origins/directions and both actual actor/camera frames. Four near/far
segments per ray/frame, five sample times each, yield10920bounded samples; all
coordinates and bilinear-neighbor indices are enclosed. Two extra unsupported
contexts produce10unknown samples and remain explicitly unqualified.

All three buffers destroyed/no GPU errors. This does not measure game FPS or
prove continuous-segment enclosure from samples alone. The full interval model
and primitive assumptions require review; sample success cannot replace them.

Archive `docs/evidence/point-coordinate-envelope-20261111/`:405979B,
SHA256 `a8c7760f60ec15a672e6c0545af0a3021025de7f7553a95c3736320b48ca4c41`.
Includes raw input/output, contexts/bounds, shader, all three CPU source modules
and diagnostics. Independent verification reconstructs every input record and
CPU bound, authenticates frames/rays against archivea1f9e060 and rejects raw-data
or bound tampering. Driver itself was not saved in-run; future capture saves it,
without repeating this completed GPU run merely to fill that provenance gap.

Independent review found no concrete under-enclosure in this graph/sample set.
Square narrowing only applies to repeated operands, not independent intervals.
Reserves are not a general cross-graph-fusion or host-transcendental guarantee.

## Remaining Work

Connect point texel bounds to the immutable height hierarchy and enclose patch
support, rounded bilinear values and smoothstep/mask weights. Add parent ERP
and radial-altitude segment bounds before any ray interval may be skipped.
Then test completed first-root/miss behavior with positive-hit/boundary controls
and the actual273ray fixture, followed by full-frame image/cost gates. No app
registration, default change, native/Metal acceptance or deployment in this step.
