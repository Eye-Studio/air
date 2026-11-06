# Owned Fine Trace Preparation

Successor cost gate: `docs/point-fine-real-cost-2026-11-06.md`. Real retained
point/fine traversal is40..42%slower and REJECTED for activation. The ownership
and controlled numerical evidence below is not permission to enable this route.

`engine/terrain/fine-relief.mjs::getOwnedFineReliefTraceSource` exposes an
immutable scalar certificate only for the exact fine field created from an
owned decoded global field at the same physical radius. A private WeakMap
retains the owning coarse bound/extrema and fine window/bound/extrema. Copies,
prototype adapters and unowned parent implementations cannot attest ownership.
Mutating a returned upload packet cannot change the certificate.

This first step does not alter existing sampling, packet bytes, field properties,
shader sources or runtime selection. The certificate is preparation data, not
a shader-consumed bound, a new packet version or an FPS claim.

The next producer must widen the radial domain for point-layer extrema and
round conservative metadata outward. Point-v3 already owns header15; optional
metadata must not overwrite it or shift existing parent/point offsets. Coarse
trace routing is legal only outside BOTH fine and active point support, capped
at entry to both. Point-v4/dual-fine require their own explicit handling; never
drop their geometry to obtain an easier shader bank. Publication of a new packet
requires a matching validated consumer and atomic owned resource cohort.

## Point Producer And Contract

`engine/terrain/point-fine-trace-domain.mjs::appendPointFineTraceDomain` is an
explicit preparation function, not imported by ordinary runtime construction.
It requires a logical v3/parent1/single-fine point packet and the exact owning
fine field/radius. Existing parent bytes are checked against the owner's
private packet, not an adapter claim. Shared buffers and unsupported shapes
reject. Input is unchanged; output preserves every word except descriptor
`d+37`, which authorizes a new16F32 trailer after the point samples. Header15,
all existing offsets, height payloads and rebased frame bytes are unchanged.

Dependency-free `point-fine-trace-contract.mjs` defines tag8388606/version1 and
the16-word layout: tag/version, coarse bound, support radius, body-relative
centerXYZ, minimum radius, inward west/east longitude planes, outward south/
north sine limits and two zero reserved words. The point-expanded minimum sets
the outward-rounded minimum radius; the owning coarse slope is rescaled to
that domain. If its conservative bound exceeds the declared parent bound,
preparation rejects instead of clamping. The tag/version are distinct from
the older isolated single-v1 fine metadata and from packet version3.

The appender attests the owning FINE prefix, not arbitrary raw point-packet
provenance. A later host must still prepare from its actual point field and
publish stable matching generations; schema validation cannot authenticate
source data or prove a supplied Lipschitz bound.

## Optional Shared WGSL

`shaders/webgpu/point-fine-trace-domain.mjs` consumes only the scalar contract,
not world producers or browser globals. It is OFF by default and unregistered
in the production manifest. Explicit application after final source/fusion
rewrites adds a coarse root-exclusion certificate to every existing distant-
point parent branch: one for full/specialized sources, two for fused sources.
Other functions/bytes, including height, normal, root solver and local point
directional-bound policy, stay unchanged. Stages with no trace caller stay exact.

The helper accepts only v3/parent1/single-fine plus a current descriptor37 pointer
to the exact point payload end. Buffer capacity/stale tail alone never activates
it. Both point and fine root-domain distances must exceed1m; step cap is their
minimum. Unsupported v4/dual-fine, missing hints or invalid guards retain the
canonical path, not point-free geometry. The returned certificate is spatial
(`w=0` at the trace caller), not a directional derivative.

Source inspection finds existing full/single GPU headers already ignore a v3
descriptor37 hint/trailer while parent offsets stay unchanged. This differs
from the old single-v1 header15 prototype. It is NOT a runtime compatibility
claim: current CPU/RHI logical packet admission still rejects this extension,
and no ordinary upload/source-bank publication was enabled.

## Evidence And Open Gates

- 21 existing/ownership fine tests pass. New producer7tests include7744 geometric
containment witnesses across dateline/polar-adjacent windows and radii100km to
2**40m, point-expanded minima, exact bits/signed zero/subarrays, frame covariance,
copied owners, malformed packets, shared storage and unsupported versions.
- 5source tests cover disabled byte identity and exact parent-branch-only changes
for full, single-point and fused final source; other functions remain exact.
- A freshly built offline Naga validator checks63actual optional final modules
across Direct/Glass/Specular/Glossy and all three source shapes: PASS. Targeted
combined13tests pass/0skip,9.324s. This is NOT GPU pipeline/dispatch validation.
- Full Node suite3118total/3079PASS/39skip/0fail,163.519s. Local web build passes
149.3s: dirty59361e71, app701eecdb1d/character.e339d0eda0/styles.be87a848e6.
The dirty build is not a public release identity. Compact receipt:
`docs/evidence/point-fine-domain-20261106/receipt.json`.

Offline all-target Cargo check passes13.86s. The geospatial skill entry was
reduced from487 to104lines; the complete old text is preserved in its dated
reference (verified against canonical Git text after CRLF normalization).
Personal installed skill copies were not overwritten.

The F32 sphere/plane/cone distance padding is engineering-bounded, not a formal
universal proof. CPU containment and guard-presence tests do not establish GPU
distance lower bounds, invalid-metadata fallback execution, nearest-root/image
equivalence, temporal transitions, whole-frame performance or cold compilation.
No new browser/ordinary-native image, GPU timing or public acceptance occurred.

Controlled GPU successor: docs/point-fine-domain-gpu-2026-11-06.md passes actual
Vulkan/DX12 full+fused root/cap/trace-consumption/negative/v4 checks, with explicit
synthetic-field and origin/radius limits. It is NOT real-scene FPS acceptance.

NEXT: actual streamed-field GPU numeric/ray gates, seams,
grazing and near-support transitions. Then match owned producer data and CPU/RHI
admission with an atomically prepared consumer bank, including explicit v4/
dual-fine fallback, and run full-scene image/cost gates before enabling it.
Do not repeat the old isolated317ray gate or claim this12/13-test foundation
fixes public Earth FPS. Native base-only packet admission remains unchanged.
