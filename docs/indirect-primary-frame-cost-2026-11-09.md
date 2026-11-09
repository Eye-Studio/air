# Primary Camera Indirect Cost

Previous goal turn was progress: adcbbb091 preserved forest/fog precision and
GPU lifetime. This checkpoint measures the remaining indirect bottleneck; it
does not claim to fix it or complete the full project goal.

## Workload And Gates

`tools/helpers/indirect-primary-frame-fixture.mjs` constructs the current Earth
factory/house/ETOPO/global-relief inputs via the file-host port. The512x320
camera is outside the doorway facing house/floor. The actual primary WGSL
produces all four hit targets, not fabricated G-buffer values. Fixed pack32,
actual live counts, uploaded F32 camera and original terrain/relief are retained.
Point-detail absence is explicit; this is not high-resolution photo acceptance.

`tools/indirect-primary-frame-gpu.mjs` uses two warm and six independently timed
frames. Before each, every G-buffer/output is NaN-poisoned. Every timed output
is read back: all channels finite, RGB nonnegative, exact alpha7.25, unchanged
inputs produce byte-identical results. Timed spans exclude CPU encoding,
readback, poison copies and compilation. Indirect includes actual tile resets,
body-root queries and all ten ordered dispatches, not only final resolve.

Independent `indirect-primary-witnesses.mjs` validates every primary field before
classification, distinguishes upward body floor from unflagged non-sphere
house pixels, and checks16 spread-out house hits against CPU OBB distances
using the uploaded F32 projection. Actual floor53567 /house92055 /other18218,
no sky pixels. All16 distance matches; maximum error about1.60e-6m.

## Actual Results

NVIDIA GeForce RTX3060Ti /Ampere, D3D12 driver32.0.16.2114.
Owned child1976/session49427 exit0/40.1141797s/errors0, initial512x320 run:
trace median.753664ms, indirect37.289984ms. It lacked per-frame poison and
independent house/floor gates; retain as preliminary, not retroactively qualified.

Changed workload/validation child21184/session33114 exit0/32.9174762s/errors0.
Primary median.720896ms; exact indirect median35.2256ms, range34.471936..
39.64928ms; combined median35.946496ms. CPU owner encoding3.23..3.41ms is
separate from GPU time. These isolated spans are NOT ordinary game FPS.

One extra diagnostic frame splits each tile's ten dispatches into individually
timestamped passes through a QA encoder wrapper; production owner is unchanged.
Its output matches the ordinary owner byte-for-byte. Different pass boundaries
mean these diagnostic totals are NOT additive to ordinary frame timings:

| Diagnostic Stage | GPU ms |
| --- | ---: |
| traceLane |13.1072|
| viewRoot |10.48576|
| resolve |2.490368|
| hitRoot |2.162688|
| sunRoot |2.031616|
| classify |1.441792|
| volumeGather |1.245184|
| hitResolve |.98304|
| hitGather /viewGather |.262144 each|

Final review caught a diagnostic-only gap: its output was not separately
poisoned, and all-zero stage timestamps were admissible. Both guards repaired;
changed child28184/session32424 exit0/38.5776735s/errors0. The poisoned profile
still matches all ordinary outputs exactly. Third-run primary median.720896ms,
exactGI35.684352ms (34.799616..39.518208), combined36.405248ms. Diagnostic
traceLane13.172736ms/viewRoot10.420224ms. No inference of speedup or matched
cold comparison between these changed verification runs.

Pipeline creation remains slow: second-run primary12.33s /traceLane12.49s /
shared root5.69s. These are compile times, not frame times or matched cold-cache
A/B evidence. Splitting shaders has not solved startup or frame performance.

## Next Safe Optimization

Secondary scene intersection and atmospheric view-body queries dominate, not
primary scene geometry. Do NOT simply replace the second query with a scene
miss: `traceLane` uses `record.origin`, whereas `viewGather` adds radial
`SURFACE_RAY_BIAS`, preserving canonical atmosphere integration. These are
different rays; reuse needs an exact-origin or conservative geometry proof.

Next accelerate/certify these body/secondary queries or integrate the qualified
per-point atmosphere producer with exact fallback and current source/geometry
lifetimes. Measure complete producer+consumer cost. Do not enable this35ms
exact route by default or deploy it as a performance fix.

## Evidence And Limits

`docs/evidence/indirect-primary-frame-20261109/index.json`: all three runs, lossless
deduplicated gzip/raw SHA256,56blobs/11694099stored bytes after the third run.
The previous two-run index is retained verbatim inside the appended profile
record; both earlier run maps are unchanged. Archive tests rebuild
timestamps, all six output buffers, sample coverage, fixed uploads and CPU
house/floor witnesses. Final profile-qualified source snapshots match current source;
preliminary bytes stay immutable. Raw primary albedo/UV channels are also
checked offline for overwritten poison. No identical GPU rerun is needed.

Full Node session57896 exit0:5720pass/38skip/0fail126.901s, before the final
profile append/strict timing guard. Final16focused tests pass after those edits,
including full raw-primary/sample/timestamp and previous-index reconstruction.
No browser bundle or Cargo run: production game/shader/owner source unchanged.

The inspected PNG is an isolated indirect contribution, not the final game.
Placeholder material texels; no actor/direct/optics/temporal denoise/post/present.
No monolithic numeric equivalence, arbitrary camera/data, native integration,
ordinary browser console/image/FPS,100FPS or production deployment acceptance.
The exact route demonstrably exceeds the target budget. Original water/geography/
optics/native/mobile/XR/game requirements remain active.
