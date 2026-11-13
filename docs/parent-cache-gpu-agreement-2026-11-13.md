# OFF cached parent-grid GPU agreement

Source builder shaders/webgpu/parent-local-cached-grid.mjs first authenticates
canonical source through the existing parent-local builder, then changes ONLY
parentLocalGrid to two textureLoad calls on the selected cache. Field, marcher,
rates/reach formula and caps remain unchanged. QA textures are group2 bindings
0/1, no extra SSBO. Dimensions, indices, physical bounds, valid/spare fail closed.
Dimensions alone do not authenticate cache identity: the host owner binds the
exact pinned source hash. No ordinary scene/RHI registration exists.

tools/helpers/parent-cache-textures.mjs admits aggregate arrays and textures
before construction:224MiB owned-CPU-array cap,96MiB GPU-texture-payload cap,
device2D dimension check. Actual texture payload85820480B, planned CPU arrays
195308328B. Caller inputs and driver staging/tiling are not included. Two private
RGBA32F textures, copied cache data, no alias to mutable world data. Owner holds
textures through completed readback and destroys them before device destruction.
No cache invalidation/residency/production lifecycle is established.

## Actual scan/cache comparison

RTX3060Ti/Dawn D3D12 owner10584 terminal0/1310.1338ms.4104valid rectangles:
2052coarse+2052fine, including all4corners and deterministic interior samples.
Each actual original4x4 scan matches cached bounds bitwise. Written markers,
finite values and validity checked; all-zero/corrupt output rejected. Empty
compilation diagnostics/GPU errors;6owned resources destroyed. CPU prepare+
upload API time605.722ms; whole process/API times are NOT GPU cost or FPS.
Eight builder/probe tests with actual Naga pass; two budget/identity tests pass.

Archive docs/evidence/parent-cache-grid-20261113/capture.zip,166179bytes,
SHA256c65d74d960e9cb525add6e173c758b2f454269e4bdc41f5a04dc259627df0c87.
Contains actual output, shader/source, fixture, pinned input identities and
budget/owner receipts. Full parent bytes are retained in the earlier complete
query capture; cache texture bytes are reproducibly generated, not read back.

## Actual complete-query comparison

Cached builder injected into the same controlled-root QA factory. RTX owner29464
terminal0/16593.4756ms.279requests:273completed misses+6hits;24400parent admissions,
all bracket/domain/coverage/residual gates pass. All44640actual output bytes are
identical to the previous uncached slanted-control run. Root-distance delta from
the old scalar reference remains1.6796875m on shallow controls; caching does not
remove that preexisting source-field-tolerance limitation.0GPU errors,7owned
resources destroyed. No sampling/rounding universal theorem follows this device.

Archive docs/evidence/parent-cache-roots-20261113/capture.zip,87592bytes,
SHA2569a4402d539daa7c8c055706640a2db22df2ef2a1afa0c06b5dfc59c1d2498a4d.

Next full-RHI comparison needs an explicit QA-only extra texture group while
preserving original group0/1 layouts and bindings, exact packet-key checks,
resource budgets and submit/fence lifetimes. That integration is NOT implemented.
Do not silently reuse stale caches or add an unsupported ninth storage buffer.
The previous uncached full-RHI candidate remains cost-rejected. No actual cost,
ordinary FPS, production release, native parity or mobile acceptance for cache.

## Sampling coverage correction and independent review

Independent review found the initial modular x/y sample sequence repeated on
the599x599 fine rectangle domain:4104 observations contained2051 distinct
coarse and602 distinct fine rectangles. Their bit agreement remains valid, but
they were not4104 distinct rectangles. The original archive is retained as such.
Fixture now samples flattened record indices without replacement and tests that
all2052 rectangles per grid are unique, including corners.

Actual corrected run owner2948 terminal0/1178.3333ms,0errors/6resourcesdestroyed:
2052distinctcoarse+2052distinctfine allbitexact. Archive
docs/evidence/parent-cache-grid-unique-20261113/capture.zip,169812bytes,
SHA2569d122c55f6023f0b5d7374401b5048312c2e3224864b8080bd1eec9593b21b48.
Reviewer found no ownership/budget blocker in the QA owner. Invalid CPU budgets,
device dimensions and altered packet keys are tested before texture creation.
Actual GPU malformed-dimension/record rejection remains untested. Future RHI
integration must use explicit unfilterable-float layouts and fence ownership.

Cursor air_docs job parent-cache-docs-20261113-52bd78f2 completed70.224s/exit0,
one allowed manual file/0violations. Coordinator integrated a shorter paragraph,
correcting the draft's format-string-as-key wording: packet SHA identity and
format version are separate. The manual draft is not a deployed feature.
