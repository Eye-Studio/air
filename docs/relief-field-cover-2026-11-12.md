# Conservative covers inside the complete field

OFF QA component, not canonical terrain visibility or ordinary rendering.
`reliefFieldGpuLibrary/Shader` accept an explicit envelopeCover boolean. False
remains byte-identical to the retained exact-query shader. True replaces only
the local range calls inside point and parent grid bounds with the bounded mip
cover. Field formulas, roundoff reserves, scalar references, policies, immutable
sidecars and the explicit finite-angle/opaque-elision graph remain unchanged.
The selector prunes the now-unreachable DFS function. The cover's local z=2
range status is not a whole-field policy or a visibility certificate.

`AIR_RELIEF_ENVELOPE_COVER=1` enables this only in the isolated GPU probe. It
adds raw pass timestamps and classifies final field intervals against the
authenticated previous exact-query capture. It does not activate the renderer.

## GPU Result

Child15652 terminated0 after75.159s, no deadline/error,9resources destroyed.
Actual RTX3060Ti/DawnD3D12 shader/pipeline API preparation58.786s: startup is
still unacceptable; this is not a compilation speed win. One GPU dispatch of
2461contexts including five scalar samples each measured7.274496ms. It is NOT
a bounds-only or paired timing, frame cost, P95 or browserFPS measurement.

All9575accepted field samples/64285accepted components are enclosed. All12305
scalar records match the authenticated prior explicit graph exactly. Policies
stay821opaque/1094polynomial/546UNKNOWN. Signed blend/camera controls remain active.

Useful interval classification changes:
- Previous exact ranges:1912positive,3negative,0straddling,546UNKNOWN.
- Covers:1639positive,3negative,273straddling,546UNKNOWN.

Thus273formerly positive intervals now need refinement, not a false clearance.
Primitive query speed alone does not settle complete solver cost. Next evaluate
small staged kernels and cover-first/exact-refinement work, not a blanket
replacement. The unchanged finite-angle versus canonical-graph compatibility,
continuous-domain/compiler limits, resource epochs, complete visibility, RHI
images and platform/performance acceptance gates remain open. No deployment.

Archive `evidence/relief-field-cover-20261112`:589882bytes,
SHA256c53367ebae0f0394849bd9d2a36d39418b5a2e51c067fa050a3cd7d1eb9f6fb8.
The independent reader reconstructs full source/input/sidecars, checks scalar
and component values, reclassifies candidate/reference bounds and derives time
from raw16Btimestamps. Forged coverage, shifted reference, source/flag/resource
drift and timestamp corruption reject.14new/legacy source/evidence tests pass;
the default exact-query capture and verifier result remain unchanged.
