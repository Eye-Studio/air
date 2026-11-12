# Bounded Atmosphere Request Gather

OFF frozen-capture diagnostic in tools/helpers/atmosphere-request-gather.mjs.
Records only retained Sun visibility requests in integrateAtmosphereSegmentBounded,
after budget admission fails. Original intersectGravityBody evaluation and reduction
remain unchanged; stripping marked additions recovers the entire source byte-exactly.

Host must clear the 8-byte atomic control each dispatch, bind a nonempty bounded
64-byte-record buffer, and fence readback before reuse. admitted counts every
request; stored=min(admitted,capacity), overflow=admitted-stored. Dispatch admission
must ensure fewer than 2^32 requests. Record order is nondeterministic; identity is
pixel plus quadrature sample (not slot). Repeated segment calls can repeat identity;
this is diagnostic data, NOT a consumable result queue or unique frame request ID.
Origin and direction are raw F32 at the original call boundary. Padding endpoints
are descriptive only, not proof of the callee's clipping or first-root semantics.

Two Node tests verify frozen-source recovery, unchanged call, bounds and accounting
source contracts. Eight combined gather/sample tests pass.

## GPU Preflight

tools/atmosphere-query-samples-compile.mjs accepts AIR_ATMOSPHERE_REQUEST_GATHER=1.
Dawn D3D12 full instrumented atmosphere pipeline compiled successfully: first
owned process28944 exit0/21.444s, pipeline17.563s; second13572 exit0/13.608s,
pipeline12.914s. No validation/device errors. Adapter properties were accidentally
spread from prototype getters, leaving identity unrecorded; future writer fixed.
These are API preparation durations, not cold-cache guarantees or frame times.

Second process also executed the exact gather declarations with a synthetic257
request dispatch, capacity17: admitted257/stored17/overflow240,17 unique identities,
all pixel/sample/magic/origin checks pass. Three buffers destroyed in finally.
Evidence: evidence/atmosphere-request-gather-20261112/{report.json,owner.json,
gather-control.bin}. The retained report's scope string predates adding the
synthetic dispatch; gatherControl contains actual dispatch results. Future scope
text corrected. This is NOT full atmosphere dispatch/accounting or HDR equality.
No application registration, renderer timing acceptance or deployment.
