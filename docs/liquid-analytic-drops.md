# Mass-preserving analytic isolated drops

## Geometry and scope

`engine/water/mass-cap-drop.mjs` and the pure shared
`shaders/compute/liquid-mass-cap.wgsl` reconstruct isolated drop geometry without
lattice sampling. Free drop radius derives from particle volume. At floor
contact, solve V=pi/3*(r+d)^2*(2r-d), d=centerY-floorY, for the sphere radius
whose ABOVE-floor cap contains the target volume. At d=0 this is a hemisphere
with radius cbrt(2) times the free-sphere radius, not a visual radius multiplier.
Centers below the floor reject; do not inflate an invalid solver state into water.

GPU reconstruction brackets radius between zero and twice the free radius and
bisects until the f32 bracket stops advancing. The achieved volume and relative
error are explicit output lanes; invalid inputs/results produce a zero record.
CPU packing validates finite canonical f32 local coordinates and volume in
[1e-18,0.5]m3. CPU reference uses f64 bisection and labels its bracket numerical,
not a directed volume certificate. Input target volume is the packed f32 value.
`validateMassCapGpuRecord` independently recomputes clipped volume from radius,
checks reported volume/error/validity lanes and rejects corrupted packets.

`engine/water/isolated-liquid-components.mjs` is a bounded CPU reference, not
a gameplay readback path. Require pair separation greater than
max(2*influence, influence+2*massRadius), with conservative squared-rounding
margin. This excludes both foreign kernel contributions in the mass ball and
phantom weighted-center bridges outside that ball. Validate mass/radius identity
and preflight all n*(n-1)/2 pairwork before returning any immutable index list.
No partial classifications on budget exhaustion. GPU spatial classification
and coherent publication remain to be implemented.

## Evidence, 2026-10-04

`node --test tests/water-mass-cap-drop.test.mjs
tests/water-isolated-liquid-components.test.mjs
tests/water-mass-cap-browser-lifetime.test.mjs` covers free/contact caps,
subcell translation, mass/radius mismatch, kernel bridges, pair exhaustion,
sparse JS arrays, malformed GPU result lanes and late watchdog completion.
The lifecycle tests execute the actual browser harness with mocked ports:
they are NOT actual GPU evidence.

The existing browser tab ran `tests/liquid-mass-cap-gpu.html` on NVIDIA Ampere:
93 valid cases and3 finite negative controls pass/errors[]. Independent CPU
volume error max4.3484251233127935e-7 (fraction), radius error
max1.619473184444331e-7. Coordinates/floors include0,-.01,1 and+/-4096;
volumes span1e-18..0.5m3. The actual WGSL executes the center scalar too.
Shader SHA2564c5764e56ecc2ad64d0c917e39a4e9b03a59e884f7ac3a091277227f8eb6d061.
Evidence `.air-agents/mass-cap-gpu-20261004.json`.

Cursor a6be6db5 completed160.449s, two allowed files/no violations. Coordinator
strengthened its isolation rule, mass identity and numerical margin before
integration. Codex review found sparse-array, GPU-lane and late-timeout holes;
fixes have explicit regressions and independent re-review. Keep source/CPU/mock
checks separate from real GPU compilation/execution above.

## Remaining delivery

### GPU isolation adapter candidate (2026-10-04)

`rhi/liquid-isolated-components-gpu.mjs` now packs the 48-byte classification
contract using the sparse planner's canonical tile-cell default, rather than
writing NaN when callers omit it. The owner freezes the prior publication before
five ordered compute passes, checks distinct external storage and planner ABI,
and leaves submitted uniform retirement to the queue-fencing caller. Partial
initialization cleanup continues even if one buffer's destruction throws.
`tests/water-isolated-components-gpu.test.mjs` adds five mock tests for packing,
ordering, alias/ABI rejection, scoped allocation and synchronous pipeline errors,
abort preflight and immutable options. With the six CPU isolation tests, 11 pass.
These tests do not execute WGSL or establish optical/gameplay acceptance.

Cursor job `liquid-isolation-gpu-20261004-v1-59ebc3e0` completed in 259.513s,
one allowed shader file and no scope violations. Coordinator integrated its
shader at `shaders/compute/liquid-isolated-components.wgsl`, fixing overlapping
non-atomic writes in full-output clear/publish (one invocation owns one record).
Independent Codex Sagan review also found malformed spatial coverage: merely
seeing every particle index somewhere in CSR did not prove safe spatial pruning.
Coverage now requires a particle's center inside at least one referencing tile.
Both findings are fixed; no reviewed claim of complete liquid rendering follows.

`tests/liquid-isolation-gpu.html` runs the actual sparse support planner followed
by all five isolation passes, on the existing IAB2/tab4 NVIDIA Ampere device.
Seven fixtures (empty, singleton, inside/outside isolation radius, mixed cluster,
negative frame and translated near4096m) match the independent CPU oracle.
Unhealthy planner status and fabricated misplaced CSR both reject and preserve
the entire prior publication byte-for-byte. Errors are empty. Full1394 JS tests
pass. Evidence `.air-agents/liquid-isolation-gpu-20261004.json` records the exact
shader hash and cases; it is not native, optical, fluid mass or performance proof.
Budget-exhaustion rollback is also exercised by the browser harness; require
its report's `budgetRollback` flag before accepting that gate.
The classifier/adapter are not active in gameplay. Main/public remain unchanged;
these tests do not establish a deployable playable water release.

This is NOT activated in the game or sparse renderer. Do not sum overlapping
caps or replace the whole fluid with particle-ball shading. Before activating,
publish exact eligible components with committed pose/particles; exclude glass
and other solids consistently; prevent duplicate mass with the coarse field;
implement analytic ray interfaces through the existing dielectric transport.
Mass-conserving merged films, component transitions, contact angle/wetting,
actual persistent puddles, optical continuity and performance remain open.
An isolated plane-clipped cap is not a full fluid/contact physics model.
