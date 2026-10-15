# Orbital render/contact radius alignment

Source: release checkout `ground-ui-20261013`, based on public `25ab7c99`.
Public 25ab still emitted `orbitalRingTubeRadius() = 25.0`, whereas
`engine/ring.js` authored 125 m and `engine/physics/ring-shell.js` used the
authored descriptor for its shell. The astronaut was therefore standing on
the correct collider about 100 m below the *rendered* tube floor.

`shaders/webgpu/ray-intersections.js::createRayIntersectionsWGSL` now requires
`EngineRing.TUBE_RADIUS` and emits that value. Missing/invalid authored
dimensions fail instead of silently using an old radius. Browser index loads
the ring before shaders; both native assembly tools and isolated test loaders
now explicitly load the same dependency. No model-only translation, secondary
floor, collider change, binding change, extra pass or GPU work was introduced.
Current tube diameter is 250 m; centerline altitude remains 200 km.

`tests/ring-dimensions.test.mjs` checks generated WGSL versus the actual spawn:
the 0.36 m sphere fits inside the rendered wall with 0.08 m initial clearance.
It also changes the exported radius to detect a hidden shader literal and
tests the missing-dependency failure. Historical reflection projection hashes
retain their old oracle; only the independently checked radius function is
normalized back for comparison, without repinning unrelated shader bodies.

Validation: 1078 tests pass, one skip; production web build and pass assembly
pass. Cargo check validates monolithic generated WGSL through Naga, not native
scene feature parity. Browser ordinary orbit loaded app `fd3e2d1c2d` using Jolt
body; core-only capture is not final glass/visual acceptance. Additional local
water WIP is present in this build and is not part of this orbital fix.
Glass/specular/atmosphere finished at 15:49:30Z with no console errors.
Captured and inspected `orbit-radius-ready-fd3.png` under primary
`.air-agents/evidence/lake-20261015/`: ribs surround the interior view.
The thin transparent floor is not a numeric contact measurement. Keyboard
taps were sent but no sustained walk was established under approximately 1 Hz
RAF scheduling. Long walking/contact and foreground FPS acceptance remain open;
do not treat the transient HUD FPS as throughput evidence. Public deployment
remains 25ab until explicitly verified.
