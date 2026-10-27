# Live First Point Relief Activation

## Implementation And Contract

Planetary source selection no longer permanently disables actor GLO30 after
an initial ETOPO fallback (`env/browser/global-relief.mjs`). The first new
point generation builds a 4m mesh (not the fallback16m mesh) and the existing
regional sampler over the same radial world field. Failed required point IO
retains the entire old generation and waits for explicit retry/new interest.

`engine/terrain/relief-residency.mjs` requires an explicit `prepareActivation`
transaction for ETOPO -> first point publication; ordinary established-point
changes retain the existing terrain-only transaction. GPU, physics and host
publication still commit together before the next step and roll back on
rejection. A caller missing the new transaction cannot silently lift terrain
under unchanged actors/props. Rebase/coverage and cancellation guards remain.
Accepted publication resets camera motion history as well as accumulation,
so a source-height correction is not mistaken for real high-speed motion.

`engine/terrain/relief-migration.mjs` supplies the shared host-independent
surface migration. All world positions are doubles, body center is subtracted
before angular sampling; geodetic clearance and current velocity are preserved.
Sphere positions/previous positions and static centers are staged on copies;
commit writes into existing live vectors so controller references survive.
Membership/vector identities/poses/velocities are rechecked against the staged
generation. Invalid inputs and unsupported attachment types fail closed.

`engine/scene.js` attaches an explicit shared `surfaceAnchor` to house boxes.
They receive one rigid displacement rather than separate height corrections
for roof/walls. Anchor and geometry participate in the same rollback. This
metadata is a game authoring attachment, not a house-name test in physics.

`engine/physics/engine.js:prepareWorldGeneration` stages a separate real Jolt
adapter on owned candidate spheres/objects, with dt0/no locomotion impulse.
Only a terrain-owning candidate can commit. The facade selects the staged
adapter atomically; old world remains alive until disposal after GPU/host
acceptance. Rollback restores the old adapter; disposal destroys only the
losing world. One outstanding generation, one-shot state, facade-step epoch
and backend-change disposal prevent stale reuse. Solver rollback is checked
BEFORE restoring host poses, so rejection after a newer step cannot rewind
visible state while retaining the new solver.

The browser `prepareActivation` callback checks migrated required footprints
against the candidate mesh before staging the world. No simulation step is
performed on the live world during preparation. The normal actor point path
and explicit camera-only fallback protection remain intact. No shader ABI,
extra render pass, floating terrain plane or native activation was introduced.

## Verification

New pure tests cover copied staging, rigid attachment movement over varying
height data, host vector/membership staleness, exact clearance/velocity/rollback,
one-shot world ownership/failure cleanup/backend invalidation, missing first-
activation transaction, and stale rollback after the new solver advances.

`tests/point-relief-physics.test.mjs` now executes BOTH initial-point and
initial-404/ETOPO variants using SHA-pinned actual Moscow GLO30 regions, actual
ETOPO assets, real meshes and real Jolt at body translation1e12m. The fallback
case restores the service, acquires a real different occupied height (>5cm),
migrates actor + static box, rejects an injected GPU commit and proves exact
host/old-solver/source rollback, then accepts and performs three publications
and360contact steps. Actor/static clearance is checked within1mm on activation;
post-step contact <12mm and ray-field/mesh radial difference <8cm gates remain.

Observed focused fallback run: PASS17.549s, three publications/360steps,
max contact gap0.007818061278199728m, radial difference0.006172432949369977m.
Two synchronous physics-stage attempts cost308.865ms/298.406ms. This is a
ONE-TIME STALL, not free/background work or a claimed frame-time improvement.
Initial-point control also passes360steps: gap0.008801388729929416m,
radial difference0.006206745946684578m. These are solver tests, not a game image.

First full Node/Naga run passed2107/2108total,1skip,52.849s. Final run after
rollback fix/regression and QA-only deferral:2110total/2109pass/1skip/0fail,
55.952s. The later motion-history reset passes its targeted source regression.
Shared shader assembly also passes; no shader source was changed here.

Independent Codex Turing review found the stale rollback ordering bug; fixed
and reproduced via the real facade with controlled solver boundary. Review
made no edits/runtime claims; agent closed. Cursor3d05b005 timed out181.445s,
exit1/no changes/no stdout; no paid automatic retry or completed-review claim.

For ordinary reproduction the existing loopback precision QA gate accepts
`qa=planet-shadows&pointBootstrap=defer&spawnLat=55.74&spawnLon=37.62`.
Only initial point acquisition is deferred, not later demand or the explicit
scene policy; public/non-QA inputs cannot select this diagnostic. Default
startup behavior remains eager. Do not treat this diagnostic as a fake surface.

Ordinary attempt at that exact URL used intermediate build
app.1f34e16839.js/character.bc266b1220.js (126.5s build). Real browser reached
ETOPO terrain active/128.1m, actor point key none, awaiting-first-Jolt-step;
core compilation still33% after299.4seconds, zero rendered frames and console
errors[]. Full AX saved directly from browser API:
`docs/evidence/planet-live-migration-2026-10-27/ordinary-boot-pending.txt`.
This is NOT a successful ordinary migration/image/FPS test. Deliberately used
the existing menu button to abort further scene work without restarting Chrome
or retrying that compiler job; menu appeared immediately. Already-submitted
GPU compilation may still be draining, not proven terminal merely by the menu.
No new browser tab/server/native window was started. Final rebuilt package is
recorded separately below once complete, not inferred from this older bundle.

Later saved actual15entry console log and full menu AX:
`ordinary-exit-logs.json`, `ordinary-exit-menu.txt`. Trace10095ms and
DirectPrepare224050ms finished, resolve29ms/output133ms finished, atmosphere
submission began with no ready entry in the captured tail. Menu HUD subsequently
reported timestamp device-lost after abort; reason was not captured, so this is
NOT evidence of a driver crash or successful scene. Returned same tab to clean
`/ground/` menu from the final build without starting another scene/GPU job.

Final web build PASS127.2s, built2026-10-27T19:14:32.099Z, DIRTY baseb373ef48,
app.38f6e1006a.js / character.984065b045.js / styles.be87a848e6.css.
Existing trusted HTTPS build-info returned those exact values; no extra server
or certificate change. Native offline gl-native check PASS8.31s/52existing
warnings; no native window/runtime/migration-parity claim. Dirty Swiss candidate
remains separate and uncommitted, so this is not a clean production release.

## Open Gates

Ordinary image, console/GPU, startup/FPS, final package and public delivery
remain separate gates. Existing full cloud shader compilation is still slow;
this change does not solve it. Fine polar/source coverage, imagery quality,
native point consumption, terrain error/LOD scale, and the entire original
platform/game/render/water/VR goal remain open.

Migration is deliberately a one-time source-refinement coordinate correction:
it preserves geodetic clearance, not inertial absolute altitude or mechanical
energy under a changing surface. Surface-attached boxes keep shared structural
displacement; independent dynamic stacks and airborne/rotating-body attachment
policies need further acceptance. Supported attachment type is currently box.
The implementation stages an additional complete Jolt world; memory peak and
~300ms synchronous work need optimization/worker ownership, not concealment.
