# Fine Parent Domain Integration Contract

Continue0706b25d, defaultOFF. Physical fine/point fields and their default
gpuPacket bytes stay canonical. Optional render representation is produced
separately at renderer publication, preserving heights/collision. Matching
consumers are configured BEFORE any extended packet can publish; new hints
are rejected by a renderer with the optionoff. No producer-only default rollout.

## Shared Admission API

New `engine/terrain/fine-parent-trace-admission.mjs` exports:

- `assertFineParentTraceTrailer(packet, {offset, limit=packet.length,
  parentBound=packet[6]})`: validates the16word v3 trailer at the exact end of
  the primary602fine height array. Reject malformed pointers, extents, tags,
  bounds/nonfinite geometry, latitude/longitude coefficients inconsistent with
  packet11/12, and reserved words. Returns a frozen descriptor. This validates
  representation, not source ownership or a numerical Lipschitz proof.
- `hasFineParentTraceHint(packet)`: classification only, not admission. True for
  v1 singlefine nonzeroheader15 or v3/v4 parent1 nonzeroparentpointer atd+1.
  Dualfine parent2 is NOT this extension. Renderer uses this to reject an
  extended packet when its static consumer option isoff, before allocation.

Browser bridge is `window.EngineFineParentTraceBounds` with these exports;
the RHI classic validator must reject an extended packet if bridge ismissing,
while leaving legacy admission unchanged. Engine source-capability admission
imports the same module directly. Do not duplicate metadata validation logic.

## Point Packet Relocation

Fine source gains an optional render request and retains its actual parent
summary (not a duplicate global height array). Final representation inserts
the16word trailer BEFORE existing point descriptors/heights. For v3/v4:
header15 and every point descriptor/data offset shift by16; each parent1
descriptor d+1 becomes the fine trailer offset. v4 actor d+37 camera pointer
also shifts. No point-frame numeric values/heights/bounds change. Parent2/dual
fine and overview sources retain the original full canonical representation.

Validators must exclude metadata words from elevation envelope scans, admit
the extended fine parent in nestedv3/v4, preserve strict payload extents and
reject malformed candidates BEFORE writes/allocations. Source capability names
remain full/overview-v1/single-point-v3/point-pair-v3-v4; compatible shader
specializations must admit the extension explicitly, not silently force full.

## Shader Ownership

New root-domain sampling is allowed for direct singlefine or OUTSIDE ALL active
point supports. Nested point use caps distance at BOTH parent-child and point
entry. Never route around an active point field due to its geographic position.
Point/dual/overlap fallbacks must preserve the existing bound/field policy.
Source specializers have pinned originals: preserve their normal old-source
pins and install optional extension AFTER specialization, with explicit shape
checks. Default output must stay byte-identical. Shader-bank/session option is
static; all mandatory/optional/later banks receive it. Existing transactional
publication awaits and commits the prepared matching bank plus GPUdata together,
with rollback/history invalidation intact.
