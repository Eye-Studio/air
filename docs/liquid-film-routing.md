# Conservative Film Render Ownership

Candidate2026-10-05; not a playable puddle or long-pour/FPS fix.

## Contract And Implementation

`engine/water/liquid-film-routing.mjs` owns canonical f32 scene/spec, routing48
uniforms, publication offsets and independent f64 reference. One constant
assigned volume per particle equals the scene mass/rest density in rounded f32.
Scene authoring rejects a mismatched volume. Rendering never modifies solver
positions/velocities/mass or transfers physical phase.

Film eligibility requires a grounded center near rounded floorY+collisionRadius,
slow vertical speed (explicit authored .04m/s), and an entire footprint outside
the glass bounding sphere's vertical projected cylinder. All boundary decisions
include32f32eps local uncertainty; doubtful/airborne/fast/near-glass water remains
bulk. Footprint must also resolve returned x/z under the film sampler's precision
guard. This is render ownership, not calibrated wetting/contact-angle physics.
The bound covers the complete bottom-origin vessel from outerRadius/height,
padded outwards by1e-4+32eps, including accepted quaternion normalization slack.
Custom spec callers must supply a truly enclosing bound about that same origin.

Publication is4+10capacity u32 words: header[1,total,bulkCount,filmCount],
bulkIds[capacity],filmIds[capacity],bulkPositions[capacity vec4],
filmDeposits[capacity vec4]. Bulk positions preserve the original packed record;
film deposits=(x,z,assignedVolume,0). IDs remain ascending within each compact
group; every active original identity occurs once, tails zero. No dropped mass.

`shaders/compute/liquid-film-routing.wgsl`: ordered clear/classify/pack/publish.
Eight storage bindings include immutable input positions, velocities,48B vessel,
producer root status, candidate/status, caller publication/frozen. Accepted
status=[0,total,filmCount,bulkCount]; rejected root/ABI/active record/pose restores
every frozen publication word. Serial pack safely consumes tags from the bulk-ID
region before compact writes; it clears residual tags only after consumption.
Failure publication bounds use actual published capacity, never rejected words.

`rhi/liquid-film-routing-gpu.mjs` owns only scratch/status; caller fences frozen
inputs, submission and retirement. Pipeline validation/OOM closes before allocation
and allocation has separate scopes. Immutable48B uniform per encode. Retry
destruction and cleanup cause ownership retained. Discard partial encoder on error.

## Evidence

20 focused CPU/RHI tests pass: maximum8192mixed identities/mass/tails, footprint
uncertainty, scene bounds/mass, aliases, count0 and cleanup retry. Independent
Codex Dewey CPU/source review found missing max/footprint coverage (added) and
malformed-word prefix restore (fixed). Coordinate precision guard re-reviewed.
Cursor3a28aa3e completed247.021s/three allowed files/no violations; no auto-retry.

Existing browser2/tab14 source4176/tests/liquid-film-routing-gpu.html:15actual
WebGPU cases pass, bitwise CPU publication identity, errors/console empty.
Includes8192mixed, initial483seed, poison inactive tails, root/NaN/pose rejection,
healthy resume and raw malformed uniform words0/64. Negative controls deliberately
bypass host packing using separate fixture pipelines; host uniforms stay immutable.
Shader normalized SHA256857fd69d276141e82564c283c41fa37006556d0ab8ad53dc76537d18b225a309.
Evidence .air-agents/liquid-film-routing-gpu-20261005.json.

Actual coupled483particle Jolt5s pour with implicit floor/sparse surface:
/tests/glass-coupled-pour-gpu.html?implicit=1&surface=sparse&duration=5&routeFilm=1.
The optional witness in tests/liquid-film-routing-browser-support.mjs consumes
actual GPU positions/velocities/vessel/root at accepted checkpoints. Diagnostic
readbacks compare compact publication bitwise to independently read frozen inputs;
they are not allowed as production routing. Final repeated run completed, errors
and GPU console empty. At5s459film/24bulk, total assigned volume0.000247295993m3,
film volume0.000235007993m3. First run465film/18bulk; this is not a deterministic
full-simulation certificate. Final simulation rate0.2189x, not gameplay FPS.
Evidence .air-agents/liquid-film-routing-pour-final-20261005.json.

## Remaining Delivery

The optional witness does NOT change the surface producer or renderer. Existing
long sparse pour still fails around6s; published film is not visible yet.
Next consume GPU compact groups/counts in topology/field and2D film/rays, jointly
publish bulk/drop/film at one frame/pose revision, handle zero bulk and clipped
near-glass film, then verify actual full-pour visible volume and cadence/native.
Do not use CPU particle readback/counts for ordinary scene rendering or remove
the film group to make the old grid pass. Serial pack cost and full multi-host
performance remain open; diagnostic simulation rate is not optimization evidence.

Final local full suite1760pass/40.524s and npm build pass,20focused tests pass.
This is dirty-worktree validation, not a clean feature-branch or public release.
