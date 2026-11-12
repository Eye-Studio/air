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
source contracts. No GPU compilation, dispatch, full-frame accounting, HDR equality
or performance acceptance yet. No application registration or deployment.
