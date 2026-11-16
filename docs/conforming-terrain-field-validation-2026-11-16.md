# Conforming Mesh: Full Finite Source Census

ONE changed geometry census evaluated all4664faces with the original13 training
weights and3 offset holdouts. Limits were recomputed from the original pinned
view, not inherited from old triangles. Original64317preparation calls plus
74624newsourcequeries total138941<=250000 for this mesh generation. Historical
research runs are not included in that generation ledger. No terrain rebuild,
vertex solve, GPU or ordinary scene was executed.

Result: ONE training failure, ZERO holdout failures, all samples evaluated.
Face1492 (inputtile7/triangle137), training sample5=(.25,.25,.5), has field
.945250288899615m against .8m training threshold (final view limit1m).
Its holdout maximum is .745531884951m. This is still a failed training gate;
passing the looser final limit does not authorize dropping the safety margin.

`tools/conforming-terrain-field-validation.mjs` checks archive/packet/frame/view
identities, admits the complete remaining call plan before constructing the
surface, charges each call, treats source errors as fatal and retains every
failure plus per-face lineage. Geometry hash covers frame and F64LE positions,
U32LE indices/U8 inputtile/U32LE inputtriangle. Source authenticity/current
publication, continuous/root/physics/GPU/runtime/FPS remain unqualified.

Seven new synthetic tests and a receipt census test pass. The receipt test
does not repeat source sampling. Evidence:
docs/evidence/conforming-terrain-field-validation-20261116.json.
Do not rerun unchanged census or weaken limits. Next audit one bounded interior
source-projected centroid refinement of failed faces, preserving shared edges
and debiting this failed census before any further validation.
