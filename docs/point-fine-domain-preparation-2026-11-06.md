# Owned Fine Trace Preparation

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
