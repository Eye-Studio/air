# Whole-mesh base-radial LOD bound (CPU only)

engine/world/planet-overview-lod.mjs binds initial prepared F32 geometry to one
owned immutable BASE relief instance. Fine/composed-v4/unowned samplers are
refused. Editing arrays invalidates the certificate; future GPU publication must
snapshot the same coordinates/source identity, not merely frozen metadata.

radial-mesh-coverage.mjs checks exact seam/pole welding, connected closed oriented
2-manifold edges, Euler2, single vertex links, positive interval determinants and
one-turn radial links. Ambiguous cases fail closed. Tests include rejection of
a twice-wound mesh with positive faces. These conditions establish single radial
coverage, not shader intersection robustness. The bounded Codex specialist
implemented this verifier; coordinator reviewed/integrated and ran all tests.

radial-mesh-envelope.mjs bounds ALL triangle interiors using support vectors
independently verified to have norm<=1, convexity and outward vertex radii.
Both reuse existing f64-reference-interval; sqrt brackets are verified through
exact dyadic squares. Explicit unit conversion is outward. The envelope alone
does not establish coverage/source correspondence. Owned globalReliefHeightRange
provides full source heights including poles, not sampled overview extrema.
For source radii[A,B] and covered mesh radii[C,D], same-ray displacement is
bounded by max(B-C,D-A). Scope is ideal radial geometry using CPU sampler
heights, NOT rounded World construction, GPU-v4, first roots or lighting.

Actual real default base DEM preparation completed terminal0/403ms,237ms CPU
preparation/checking.16128faces,8066welded/referenced vertices,24192edges, Euler2,
8066radial links. Mesh radius[6358836.1351,6376254.3428]m; whole base heights
[-10082.0205,6258.6553]m. Model displacement upper18422.5202m. Representative
1000x1000 perspective scales2 refuses coarse at centre distance6571000m
(3563.93px upper), admits384400000m (0.04956px). These are CPU illustrative
cameras, not game observations or FPS. Source identity must match; no v4,
shadow/reflection/physics inheritance. No active scene/native/GPU path added.

Archive docs/evidence/planet-overview-lod-20261113/cpu.zip:7246B,
SHA25631fa08a8fa262b43e286346889017c62475aba09571ef5fe01a5239011171485.
Evidence replays against prior GPU F32 mesh and permanent DEM, authenticating
current sources.1micrometre replay tolerance handles CPU proposal differences;
it is NOT an extra shader bound or admission relaxation. Topology/envelope,
owned-source admission and prior projection tests also pass. Full-frame image,
startup, native/physics parity and reported3FPS remain open.
