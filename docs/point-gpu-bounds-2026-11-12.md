# GPU-Computed Point Coordinate Bounds

## Implementation

OFF building block for conservative terrain traversal. Not a production change,
frame-speed fix or completed visibility proof. Existing CPU models/captures and
mobile355e83811 ancestry are preserved.

`shaders/webgpu/f32-interval-core.mjs` exports portable binding-free WGSL:
vec2f finite normal/zero endpoints; (1,-1) means unsupported/UNKNOWN. Point
admission detects raw subnormal bits and widens to normal/zero, including FTZ.
Invalid and overflow propagate, including through hull. Add/sub/mul widen four
integer representable steps; computed zero first widens to +/-minNormal before
stepping. Division and positive-normal sqrt widen128steps, conservatively
covering endpoint-computation plus source-operation error in their declared
normal domains. Dot3 unions all three sum groupings of conservative products;
accurate FMA contractions fit this graph, not arbitrary inserted algebra.
Five source/CPU-reasoning tests are NOT independent shader/GPU proof.

`shaders/webgpu/point-coordinate-bounds.mjs` computes segment coordinate bounds
on GPU from actual PointHeightFrame, F32 origin/direction and outward time
endpoints. It follows the camera-local canonical coordinate graph, including
dot products, positive denominator, rational correction and grid conversion.
It targets the explicit guarded y/x near-zero shader graph, not unsupported
canonical atan2 at zero. Mixed quotient/atan branches union both guarded subsets;
atan endpoints reserve2^-8 magnitude plus normal floor for both computed/source
errors. x=1 straddles, nonpositive denominators, domain/overflow failures remain
UNKNOWN. Both output intervals MUST validate before floor/int/texel queries.
Repeated-square narrowing only removes impossible negative square values.

Independent bounded Codex worker implemented/froze core and tests; coordinator
implemented coordinate path/GPU harness and reviewed core. Worker reviewed the
coordinate logic separately: no concrete false-bound defect found within the
declared graph. No Cursor retry, browser manipulation or other GPU jobs.

## Actual GPU Evidence

Dawn D3D12 / RTX3060Ti owner29564 terminal0,5680.565ms wall. Module/pipeline API
preparation4084.115ms is NOT cold application startup, frame time, or a guarantee
of one-second compilation on all devices.3owned buffers released; no shader,
validation or device errors.

2186actual retained frame/ray contexts. GPU itself computes bounds, then evaluates
five scalar points independently for each segment using the changed finite-angle
coordinate function:
- 2185bounded contexts;10925scalar coordinates inside both GPU output intervals.
- The zero-angle control is now bounded. The behind-body control remains the
  sole UNKNOWN, not empty terrain.
- All10930scalar records (including times/sentinels) are byte-exact to the earlier
  independently retained canonical RTX coordinate recording.
- Largest returned axis width46.794677734375texels. Tightness/whole-ray query
  count has NOT been qualified with this GPU interval core.

Archive `docs/evidence/point-gpu-bounds-20261112`,215420B,
SHA256e6d27cde9bb4d8bc1675ceaecdb9c0340da8700dad9153d54d03d334028ce634.
It retains actual assembled shader/input/context/output/diagnostics/owner and
four direct source snapshots. Immutable upstream archives retain original frame,
ray and scalar evidence. `tools/point-gpu-bounds-evidence.mjs` reconstructs exact
input/WGSL, independently compares all scalar records and checks enclosures.
Negative tests reject narrowed bounds, changed scalar data, allUNKNOWN output,
changed source/input/upstream identity and missing resource release.
17focused tests pass, including retained finite-angle and hierarchy evidence.

## Limits And Next Gate

Sampled numeric execution is not proof of every interior value or compiler
transformation. The declared arithmetic reasoning, input domain and compiler
limits remain part of admission. Other backends, device families and sustained
cost are unqualified. No hierarchy/height interpolation/weights/composition,
radial altitude, continuous traversal, full-RHI image or ordinary FPS acceptance
follows from this component.

Next connect GPU coordinate bounds to the existing GPU min/max sidecar, then
bound rounded bilinear sampling/weights/composition and radial altitude before
continuous positive-cover traversal. Any unsupported operation or query budget
must retain conservative fallback. Do not swap UNKNOWN for miss or activate
an incomplete field bound. Production unchanged; full goal ACTIVE/incomplete.

```text
node --test tests/f32-interval-core-source.test.mjs tests/point-gpu-bounds-source.test.mjs tests/point-gpu-bounds-evidence.test.mjs
node tools/point-gpu-bounds-gpu.mjs <dawn-index.js> <new-output-directory>
```
