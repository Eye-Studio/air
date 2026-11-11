# Point Actor Mask Enclosure

## Frozen Protocol

The v4 field adds camera detail multiplied by globalReliefPointActorMask. This
mask is zero inside actor support, then smoothsteps with the clamped distance
outside its rectangular grid. It is not the actor's own point-sample weight.

Model the existing rounded operations without changing runtime WGSL: coordinate
subtract/max/min, two-component length, division/clamp/smoothstep polynomial.
Coordinates come from the existing segment model. Exact-zero inside support is
valid by subtraction sign and max-with-zero semantics. Unknown coordinate domains
remain unknown. Never clip the polynomial output to[0,1] to force admission;
compositionAdmissible=false must keep such intervals out of scalar composition.

The owned GPU probe copies pointHeightCoordinate, globalReliefPointVector,
globalReliefPointFrameAt, globalReliefPointFrame and globalReliefPointActorMask
from the retained actual atmosphere shader. It uses the original field and
273captured rays across six spans, five times per span. A separate toy packet
exercises inside, edge and corner transitions, far support, support crossing and
an unsupported coordinate. Both cohorts execute the same pipeline; only their
bound inputs differ. Retain shader, all CPU dependency sources, cases, raw inputs
and outputs, metadata and diagnostics. Validate complete shader and original
fixture reconstruction offline, not just function text or aggregate counts.

This is arithmetic-model/sample coverage, not a continuous-domain/compiler proof,
parent ERP, radial altitude, completed visibility query, full-frame performance
or production integration. No caps, geometry, quality or defaults change.

## Result

CPU model: engine/world/point-actor-mask-envelope.mjs. Admitted point dimensions
are3..1025; moat is the producer's F32 integer1..64, independent of half-grid
dimensions. Nonnegative squared-length semantics permit union with zero; the
strict-positive sqrt helper is used only for positive bounds. The model retains
its helper dot/sqrt/division/compiler limits and gpuCertified=false.

RTX3060Ti/Dawn D3D12 owner27680 terminated0 after638.6746ms.1644contexts x5times
produced8220records:8215enclosed,5unknown coordinate-domain records. Exact mask
zero was witnessed5465times, exactone1370times, remaining1380are transitions.
1370bounded sample intervals are compositionInadmissible; they are not approved
for scalar-composition input. Controls include active side(~0.5) and corner
(~0.79) masks, plus support crossing, not just zero/one plateaus. Eight buffers
were destroyed and no GPU errors were reported.

Archive docs/evidence/point-actor-mask-20261111 is332238compressed bytes,
SHA256 aa65126aabc13836a61c9acc214c561453c29cd9598d5aac68caa1295582b7c7.
It authenticates the field and ray hashes supplied from the separate pinned
actual-ray archive(a1f9e060); these large upstream inputs are not embedded as
parents here. The original field binding capacity20635844B is source-inferred,
not GPU-readback. Actual packet is12886552B. The second cohort binds a256B toy
packet using the same exact canonical frame-load/mask functions and pipeline.

All dependency modules, fixture/runner, complete shader and raw inputs/outputs
were saved before/within execution. The offline verifier reconstructs every
context, byte of input/toy packet and the entire expected shader, including frame
loaders and entrypoint, then checks raw values and explicit controls. Tests reject
changed field/records/bounds/output and replacement of the mask call with zero.
Independent review identified that crossing outputs replaced with allzero still
fit the bounds. The offline verifier now additionally requires the actual
crossing's zero start, positive endpoint and nondecreasing samples; its negative
control rejects allzero replacement. This stronger assertion was added after
execution, not retroactively claimed as part of the retained in-run checker.
Reproduce without another GPU job:
`node --test tests/point-actor-mask-envelope.test.mjs tests/point-actor-mask-evidence.test.mjs`.

No application shader/default changed; this does not qualify continuous ray
skipping, browser FPS, startup, native/mobile or any public deployment. Parent
ERP and radial-altitude segment enclosures, completed first-root/miss reference,
actual GPU hierarchy traversal and whole-frame cost acceptance remain open.
