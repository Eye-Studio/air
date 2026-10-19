# Internal Glass Continuation

## Method And Contract

`shaders/webgpu/orbital-glass-continuation.mjs` composes the already shared pane,
shell boundary and dielectric modules. `orbitalGlassInternalEvent` consumes ONE
pending ray in glass, with explicit source feature/error, incoming RGB flux,
indices, absorption coefficients and nearest opaque distance/error on the SAME
unit ray. It returns a transmitted air packet, reflected glass packet, absorbed
flux or opaque termination, plus metric and optical distance. No lighting call,
scene traversal, extra pass, resource or default renderer registration.

The other wall is queried without an arbitrary origin shift. Nearest opaque
events strictly before the wall terminate the packet after actual-distance
Beer absorption. Overlapping error intervals stay unresolved. Opaque distance
-1 means a certified miss, not unknown. Invalid/unresolved/critical cases retain
the original pending origin/direction/feature/medium/flux; no fake straight ray
or black-energy discard. TIR retains all surviving flux in glass.

Per channel: outgoing + pending + absorbed + opaque = incoming. These are
energy-flux weights, NOT radiance throughput. The eventual consumer owns
radiance/importance eta-squared conversion, worklist capacity, opposite panes,
opaque hit records and every residual packet. Error propagation uses the
existing near-wall slopeLower>0.25 bound; it is not an exhaustive certificate.
An output error beyond the next step's admission limit requires explicit
unresolved/fallback handling, not silently treating the packet as finished.

## Evidence

`tools/orbital-glass-continuation-fixture.mjs` uses independent f64 dielectric
and near-wall geometric references.30authored cases produce210record rows:
inner/outer source, radial/pole, oblique/TIR, colored absorption, opaque-before,
opaque-after, ambiguous order, invalid ray/unknown opaque and critical cases.
Actual210PASS on EACH Vulkan/DX12, RTX3060Ti driver617.42. Replacing internal
pending flux by zero fails on both, with unchanged inputs/oracle.

Final artifacts `.air-agents/orbital-internal*-20261020-r3*`.
Existing generic probe SHA256:
`44abd29a4c2d254710a4831d03a0550ec45160a16f626fe4ecefbf0c4569a0f8`.
Measured maxima on both backends:
- RGB flux error0.000038125474, explicit NEW absolute cap0.0001.
- Position component error0.000012397766m, cap0.0001m.
- Distance/optical-distance max error0.000031280121m;
  respective absolute caps0.0001m/0.00015m.
- Per-channel conservation error5.96046448e-8, cap2e-7.
- Direction comparison retains3e-6 absolute cap.

Important history: initial r1 failed WGSL reserved identifiers, renamed before
execution. Raw r2 generic3e-6 flux comparison failed: float32 wall-distance
quantization is amplified by Beer absorption (roughly38ppm here). Final NEW
fixture scales only color-flux comparisons by.01 and independently enforces
the explicit raw absolute limits above through `verifyOrbitalInternalReadback`.
Energy and directions are unscaled. No previous golden/tolerance changed.
Do not present the generic harness's relative tolerance as an absolute limit.

23focused Node tests pass (new continuation, existing pane/interface/reference).
Negative verifier tests reject flux, energy, direction and metadata corruption.
Independent Pascal source review found no concrete issue, while retaining the
uncertainty/consumer limitations; no independent GPU rerun was claimed.

## Clean Source Checkpoint

Four new files were selectively added to clean branch
`codex/continuous-emitter-weight`, parent `c8b6049b`. Existing pane/boundary/
dielectric/reference dependencies differ from primary only in outside-module
trailing newlines. Complete generated fixture JSON is byte-identical between
primary, clean generation and the actual r3 GPU input; executed shader SHA256
`abb7241ff4ce7a43b83c5d6637714cde6b082a20031c232e466fdd77f783ba3d`.
No dirty primary shader/host file was overlaid.

Clean full Node suite1205PASS/0FAIL/2existing skips,1207total,9.239s. Web build
passes. Logs `.air-agents-orbital-internal-{full-test,build}-20261020-r1.log`
remain untracked and are not staged. Native app rebuild is unnecessary for an
unregistered module; actual new WGSL was compiled/dispatched on both backends
above. Default native/browser behavior is unchanged by this source checkpoint.

## Integration Limit

This does NOT yet replace active `glassTransmissionPrepare` or the three-leg
renderer. It is a necessary pending-event consumer primitive, not a complete
worklist or glass image/FPS fix. Current entry still uses old heuristics. Next
wire real primary feature/error into bounded work packets, process opaque and
opposite-pane events, retain residuals and profile actual scenes. No site deploy
or native package replacement follows from these numerical fixtures.
