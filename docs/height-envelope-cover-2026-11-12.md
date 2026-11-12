# Bounded conservative height covers

OFF shared WGSL primitive, not an application/RHI or visibility integration.
The exact AHE1 rectangle query remains unchanged. It can exhaust4096visits on
wide/edge-heavy rectangles; this separate method trades tightness for bounded
cost, rather than increasing its budget or returning partial extrema as empty.

`shaders/webgpu/height-envelope-cover.mjs` normalizes half-open texel rectangles
with the same periodic seam and edge-extension policy. An ascending scan of at
most14mip levels chooses the smallest sufficient span for each of at most two
X ranges. Each range overlaps at most2x2nodes, so at most8node bounds are read.
Odd-grid edge nodes and subnormal/FTZ widening reuse the existing AHE1 helpers.
Returnz=2 explicitly means conservative COVER, not exact reduction (z=1).
Invalid input returns global bounds/z=0/w=0. All original immutable/trusted
packet, generation, binding capacity and interpolation-error contracts remain.

Source/CPU tests cover randomized odd grids, seams, exterior rectangles,
subnormal values and8192-axis arithmetic. This is not an allocation guarantee
for8192square packets or GPU-side validation of malformed/stale hierarchy data.

## Actual GPU Control

First child18656 exited1/0.736s before pipeline creation: WGSL reserved local
identifier `meta`. Raw failure retained. Corrected name only; child26296 exited0
after1.017s onRTX3060Ti/DawnD3D12. Shader/pipeline preparation143.426ms is an API
wall observation, not cold startup. All9owned GPU resources destroyed/errors0.

The same1036query corpus covers parent2160x1080,fine602x602, actor/camera513square,
odd7x5,subnormal2x1 and singleton controls. All1022valid requests return coverz=2
enclosing independently computed CPU extrema;14invalid requests return globals.
Maximum observed node reads6 (bound8).392valid covers equal requested extrema;
360equal global bounds;662are strictly tighter than globals. These counts
include the original paired1/4096budget corpus; cover itself ignores budgets.

Actual consecutive GPU timestamped batches,16dispatches per role:
exactDFS92.667904ms versus cover0.196608ms. Fixed exact-before-cover order, one
batch pair, not sustained performance/FPS/cold-cache acceptance. Zero-duration
timings would remain unresolved, not free work. Raw timestamps are retained.
The exact baseline still reports559complete/477fallback/14invalid/max4096visits.

Wider covers can increase later UNKNOWN/refinement work. Next gate is whole
rounded-field enclosure and useful positive coverage on actual ray segments,
then complete gather/refine/fallback/resolve cost, images and backend checks.
Do NOT replace terrain intersections with this range or claim the game is faster.
Existing graph mismatch limits in relief-atmosphere-integration-audit remain.

Archive `evidence/height-envelope-cover-20261112`:70172bytes,
SHA256c589170c6f68eec281b1679dec8a6a841553d58f64e4b4b34f8aa871dcfc9ffd.
It retains corrected outputs/rawtimestamps/source/input/cases and initial failure;
actual upstream field is authenticated through archivea1f9e060, not duplicated.
Independent verifier reconstructs the hierarchy/CPU oracle/full shader, checks
both baseline and cover, and rejects forged exact flags/outputs/source/timings.
15focused source/packet/old-query/new-evidence tests pass. Production unchanged.
