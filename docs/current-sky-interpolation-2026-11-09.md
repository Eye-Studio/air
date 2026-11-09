# Coherent Point-Sky Interpolation

## Shared Source And Scope

`shaders/webgpu/point-sky-ray-query-graph.mjs` wraps the existing five-stage
builder for diagnostics. Binding1:14 supplies immutable vec4 origin/direction
records at32B stride. Exact reviewed replacements route per-node inputs through
firstGather, volumeGather and resolve. Bounds checks precede reads; finite
nonzero directions are scale-normalized. Root modules and original graph/phase
sources remain byte-unchanged. The manifest marks this graph incompatible with
the production reuse owner, whose identity does not include arbitrary rays.
This is not a second atmospheric physics implementation or new game mode.

`tools/helpers/current-sky-interpolation-fixture.mjs` uses the fresh shared
Earth loader/terrain/house/uniform fixture from the previous checkpoint. Its
helper additionally exposes serialized actual house geometry, without changing
the historical surface fixture's metadata or packed frame/terrain/relief/rays.
Player collision sphere is excluded from authored box/sphere visibility.

For each of3real floor receivers:256cosine hemisphere directions and64fractional
table directions, including azimuth seam63.5 and horizon row0.5. Additional64
anchor-node controls give1024rays. All18daylight Suns use elevations
2/5/10/15/30/45/60/75/89deg and azimuth0/37deg. One64x32 phase-free table is
baked8m above the near receiver, while a32x32 diagnostic texture evaluates the
source-derived integral independently at each actual receiver/direction.
Both retain current camera reference and real resident16/global18 storage.

`tools/current-sky-interpolation-gpu.mjs` dispatches separate gather/root/gather/
root/resolve graphs, then compares phase-restored per-point and interpolated
radiance. The exact view/Sun roots use canonical composed terrain replacement.
The reference is source-derived/staged, NOT a fresh monolithic transport run;
earlier factorization agreement and this test's unchanged loops are separate
evidence. It is not an independent new physical atmosphere model.

## Gates And Actual GPU Evidence

Predeclared gates: cosine-weighted absolute-error L1/reference-energy <=1%,
same metric through authored room visibility <=2%, maximum per-channel error
normalized by max(reference,.01 HDR units) <=5%. Occluded cosine weights stay
zero and are NOT renormalized to visible sample count. Actual box/sphere visible
fractions are.25near/.03515625deep/.52734375outside. Terrain/body visibility is
already in the atmosphere reference; the room mask does not add the astronaut.

The ordinary consumer's negative-upper-hemisphere guard is preserved. Fifteen
of64anchor directions round below the table hemisphere; alpha2 labels their
exact fallback explicitly. All960floor samples use lookup (alpha1). Floor
fallback substitution cannot qualify; anchor fallback count is bounded32.

Every graph execution clears readiness and poisons results/textures; inspection
output is poisoned independently. All completed table nodes must be finite with
alpha1. A known-lit energy gate requires positive hemisphere AND room energy at
each floor receiver, preventing a shared all-black regression from passing.
An ACTUAL extra GPU frame disables atmosphere at uniform word46: its completed
black reference/lookup must be rejected. Qualification failure exits nonzero
after preserving the report/readbacks.

Accepted archive: `docs/evidence/current-sky-interpolation-20261109`.
Owned NVIDIA D3D12 child8452 exited0 in7.3065918s under6GiB/120s caps, errors0.
All18sampled daylight cases pass; actual black control is rejected. Worst cosine
L1=.00084876106 (0.0848761%), worst room L1=.00101563401 (0.1015634%), maximum
channel error with.01HDRfloor=.02137646 (2.137646%). Lowest hemisphere/room
reference energies are.1077521/.0037517, well above the1e-8liveness gate.
Raw paired radiance, all18tables, exact inputs, executed WGSL/manifests and
source bytes are retained. Archive tests reconstruct gates and input binaries,
including signed zeros. All11executed modules also pass existing Naga.

Initial child11960 exited0/7.4947796s with the same numeric agreement, but review
found missing nonzero-energy acceptance. It remains separately rejected in
`current-sky-interpolation-initial-20261109`; it was not relabelled or repinned.
The accepted source/runtime adds energy/fallback gates and black GPU control.

Root pipeline preparation took5.8985s; gather/resolve/inspection~12-46ms, with
root reuse within the diagnostic. Driver cache was not cleared and this is NOT
cold-start or production compile evidence. No GPU timestamp/frame-cost/FPS claim.

## Remaining Gates

This qualifies sampled3receiver positions and specified directions/Suns in the
current ETOPO fallback, NOT every point of a32m ball, arbitrary moving-world
locations, twilight, clouds, actual point/camera-detail generations, or native.
It does not activate the cache in gameplay or prove an image/FPS improvement.
Default production shader/source graphs remain unchanged. No current frontend
build or deployment was needed for this diagnostic-only checkpoint.
Full Node suite5610pass/38skip/0fail115.639s, focused15pass and pass-assembly
check pass. Assembly is not an additional GPU compilation/performance claim.

Next extend spatial support on this coherent surface and connect the already
bounded producer to actual frontend compiler/epoch/lifetime with explicit
admission and whole-frame producer-inclusive cost/visual gates. Preserve exact
fallback outside admitted support; do not enable an entire planet from3samples.
The full goal's water/optics/forest/native/mobile/XR and all other open gates
remain intact, not replaced by this test.
