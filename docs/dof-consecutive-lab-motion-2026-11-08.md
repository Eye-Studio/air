# Consecutive Lab Optics

## Scope

Follow-up to `dof-actual-lab-reconstruction-2026-11-08.md`: actual64 consecutive
frames now execute sharp full-mesh transport, source-coherent split DOF, real
surface correspondence, the reactive final output and production post history.
No frames are jumped and only frame1 resets history. The full goal remains
active; this is NOT a default/public/native activation or ordinary game test.

`tools/helpers/optical-lab-motion-frames.mjs` authenticates the existing Lab
fixture. Frames1-16 hold;17-32 translate the astronaut;33-48 use pose1, with
camera translation41-48;49-64 recover with pose0. Current/previous camera words
are consecutive. A single private pose0 BVH topology is refit and copied per
request, not rebuilt or cached64 times. All five previously captured uniforms/
BVHs match byte-for-byte; CPU tests independently check every triangle position.

`tools/helpers/optical-lab-motion-host.mjs` owns reusable scene buffers and the
central transport/guide. Full94,800-triangle geometry,31 spheres,8 boxes,2 line
lamps, actual textures, aperture0.3m/focus4m remain unchanged. Real presented-pose
snapshots and the existing optical-character owner supply previous vertices.
Uniform/BVH storage is rewritten only after the previous submitted fence; it
does not allocate64 full geometry packets. Pose commits follow queue submission.

## Motion And History Contracts

Ray Hit2.xy contains roughness/emission, NOT raster velocity. The new shared
`shaders/webgpu/ray-output-motion.mjs` adapter changes only the character-motion
load in canonical `proStoreFocus` to the actual central correspondence texture.
It supports focusMetadata/outputResolved/outputResolvedReactive for explicit
dry profiles. Radiance, CoC, optics and history-eligibility bodies are unchanged.
It is not connected to an ordinary runtime route or native scheduler yet.

`tools/dof-lab-motion-gpu.mjs` executes that focus prepass before the reactive
mask, then the existing split owner, reactive resolved output and literal
production post. Post alpha is0.25, old DOF/path denoise/motion blur are Off;
final CoC is zero to prevent a second blur. A negative-control branch has its
own post history and the same RGB without the reactive eligibility mask.
Both branches retain per-pixel motion rejection and original character policy.

Actual group layouts are explicit and reuse the scene contract. An initial QA
attempt inferred bindings from text while Dawn's auto layout omitted unused
ones; validation correctly stopped it. Per-frame validation now reports the
actual error before reading timestamps. Those failed attempts are NOT accepted
captures. Cleanup distinguishes unsubmitted discard from submitted retirement.

## Results And Limits

All64 frames pass the independent per-pixel post-mixture/bypass oracle. Static
intervals have zero measured screen motion; root/pose/camera intervals have
nonzero actual motion. Every post CoC is zero. Reactive and control final RGB
agree, with alpha changed only by the mask. Host/input/DOF retained resources
reach zero after disposal; all owned GPU children terminate without GPU errors.

There are106,791 accumulated pixel-frame witnesses where the control blends
history after a channel changes by more than0.01 in linear HDR, but the reactive
branch does not. There are zero changed-pixel witnesses still blended by the
reactive branch under that criterion. This is NOT proof of every possible
arbitrary lighting/occlusion motion or hidden surface. A stronger independent
audit of the same stored data also finds zero history-modified pixels after
ANY positive numeric source-RGB change, with no0.01 cutoff. It remains a result
for this particular64-frame finite-precision sequence, not general visibility.
The character mask covers about104,683-105,392 of163,840 pixels; camera motion
temporarily rejects the entire view. This is conservative, not optimal history
reuse. Safe regions are not globally reset. Selected actual PNGs were inspected.

All split selectors still share ONE deterministic reconstruction operator.
The radial focus convention and approximate hidden-background fill are not
silently accepted as a complete photographic camera model.

## Timing Cadence Finding

The first valid test mapped, interpreted and compressed each frame before
producing the next. Its warm8 GPU-interval median was71.663616ms. Moving all
pixel interpretation/gzip/PNG work after all64 submissions gave12.484608ms.
Each median averages the middle two of the remaining56 samples; using only
the upper middle sample gives a different value and is not the median here.
All384 decoded readback arrays and generated shader bytes remain byte-exact.
This is NOT an engine speedup or controlled A/B/A performance admission: no
shader, geometry or sample count changed. Driver scheduling/power-state effects
of CPU gaps are plausible, but were not isolated by in-run hardware counters.
Do not claim CPU milliseconds were directly included in GPU timestamps.

The deferred host retains464,650,240 bytes of copied CPU readbacks under an
explicit512MiB bound. It never retains mapped-range views or uses rewritten GPU
packets. The established6GiB Job/120s/4GiB-free/256MiB-file guards remain.
The latest job completes37.42s, but that wall time is NOT a frame time.

Markers include sharp transport, the extra central-guide trace, metadata,
split+reactive passes, final optics, production post and its history copy.
Negative control, diagnostic readbacks/display, queue uploads, CPU preparation,
app/UI and ordinary runtime work are outside the interval. Even12.48ms exceeds
10ms before app work. Further pass attribution and ordinary foreground timings
are required; do not promote based only on this test.

## Durable Evidence

`docs/evidence/dof-lab-motion-qualified-20261108/` retains both execution modes,
their actual distinct tool snapshots, all64 uniforms/post packets, raw query
words and every compressed scene/post/focus/mask/eligibility readback. Packaging
authenticates input pins, deduplicates identical artifacts and references prior
Lab assets instead of copying them again. The cumulative input limit permits
two already-compressed runs; unique stored output remains capped256MiB.
There are1,308 authenticated artifact entries,354 unique blobs and182 inherited
references, with48,360,022 unique stored bytes.

`tests/dof-lab-motion-evidence.test.mjs` must rederive consecutive motion,
mixtures/bypass, alpha/masks, response counts, timestamps and384 array comparisons
from raw bytes. Historical eager source is historical, not relabelled current.
`tests/ray-output-motion.test.mjs` checks exact canonical body preservation and
fail-closed profile selection. Native compilation/execution of this new adapter,
ordinary browser image/console/FPS, Earth/water/rigid HDR, hidden geometry and
distinct UI method policy remain open. Public runtime remains89c527150.

## Integration Checks

The11 focused consecutive-frame/source/retained-GPU tests pass. After adding the
stronger no-positive-delta cutoff oracle, its complete five-test receipt cohort
was rerun separately and passes. The full Node suite also completes with exit0.
Shared production pass assembly and offline Cargo check pass;58 existing native
warnings remain. Cargo validates the ACTIVE generated banks, not this new
unregistered adapter's native runtime. Actual adapter compilation/dispatch was
verified on Dawn/D3D12 only. Independent read-only review found no additional
actionable defect or overclaim. There is no production app/RHI route change,
web rebuild or deployment. Existing localhost HTTPS runtime remains in place.
