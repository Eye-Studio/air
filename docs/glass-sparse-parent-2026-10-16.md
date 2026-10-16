# Sparse Consumed Glass Parent Writes

## Experiment

Glass continuation parents contain four leaves but non-water shading consumes
only leaf0. `tools/glass-sparse-parent-candidate.mjs` derives a storage writer
from the unchanged prepared value helper, replacing aggregate zero-init with
explicit resets of skipAtm, waterMode, exiting and fresnel. Resolved/pathDist/
rayCount and active leaves are overwritten by the unchanged body. Unconsumed
tails may retain prior values. No depth, stride, binding or optical-policy change.
The full generic and prepared value helpers remain independent oracles.

The transform is exactly reversible; tests compare the complete reconstructed
function, not just names or entrypoints. The diagnostic capture transformer uses
the canonical pure builder's function parser, not unpublished native tooling.
The GPU fixture still depends on primary native fixture WIP (not clean shared
branch reproduction). It reuses1480 distinct-leg/legCount0..3 cases with poisoned
parents and original CPU/GPU oracles. Positive Vulkan1480PASS; omit waterMode
reset negative fails case370:0 vs0.21996, tolerance0.00000365988 unchanged.

Isolated actual RTX3060Ti Vulkan617.42 pipeline: module54.215ms/pipeline5462.084ms,
SHA20900337a240db78360b3501b2647648393e3d73313ec95533e078b29e4e4da3.
Temporarily integrated selected production writer and entrypoint match isolated
candidate text EXACT. Pruning removes unused prepared value helper, so module
hash differs:e3d3f2170741aee688a67d9944e9ee47d2b78479dc9519bda880adf6698cd111.
Actual production Vulkan pipeline6213.813ms/module54.384ms.21ProNagaPASS.

## Integration Guard

Initial native build failed correctly: including an unused storage-writing
helper in read-only glassCompose violates WGSL access permissions. Writer is
now emitted only in read_write stage modules. Test verifies absent in compose;
default-Jolt build then passed14.22s. This is not a compiler workaround or
permission relaxation. Original helper algorithms/bindings are unchanged.
Native candidate executable SHA
A9C197AA41641723BCE1B9630E0F7870150AF8BCAACAD5965FEA37A1110CABCE.

Cursor source reviewer5586654e timedout121.274s/exit1/no final or edits. No paid
retry and no review approval. Coordinator checked consumed fields and actual
numeric negatives; independent review remains open.

## Runtime Gate

Fresh hidden all-tile serial baseline85572 completed exit0/passedtrue120samples:
wholeGPU33.021952ms, Expand16.008192ms. Candidate96536 terminated exit0/passedtrue:
wholeGPU48.957440ms, Expand11.139072ms. Direct1.637->4.247ms,
Prepare4.277->9.544ms and other unchanged stages also grew substantially.
This is not causal evidence of a whole-frame win or regression; clocks were not
controlled. Direct records byte-exact, scene HDR28halfwords/max raw delta1,
post26halfwords/max raw delta3. Captured scene.png is BYTE-EXACT. Candidate
repeat95153 completed exit0/passedtrue: wholeGPU31.797248ms,
Expand8.571904ms, Direct2.350080ms, Prepare6.154240ms. Repeat PNG and direct
records are again byte-exact to candidate and baseline; HDR is not byte-exact.
Coordinator viewed the repeat image. No structural change seen, not a universal
optical acceptance claim.
Hidden GPU observations include P8/240MHz while compilation was live; these are
not ordinary foreground FPS or proof of fixed GPU clocks. No public deployment
or foreground performance acceptance. Retain as a local/shared-source candidate
pending controlled device conditions and broader platform/water imagery, not
a main/site rollout. The source remains integrated in BOTH trees; branch-source
publication must not be mistaken for native WIP publication or public delivery.

## Final Checks

Selected1126testsPASS/1skip/0fail and production web buildPASS. Primary18affected
testsPASS; selected-root candidate/provenance7testsPASS. Exact reverse comparison
against prior feature builder proves only sparse generation/call/module placement
and the source-input guard ordering fix changed, no unrelated selected WIP.

Default-Jolt full native tests initially183PASS/1fail/5ignored: failure was a
stale autofocus reference endpoint after the earlier camera move. Updated
`native/tools/focus-reference.mjs` to the actual autofocus end marker. Rebuilt
test executable final full run184PASS/5ignored/0fail/0filtered. No solver or focus
algorithm changes. Raw logs prefixed `.air-agents/glass-sparse-parent-*`.

Sparse writer is emitted in read_write modules only; original generic/prepared
helpers and3024B ABI remain. Each consumed field is reset/overwritten before
lighting, which overwrites active leaf colors before compose. Unused tails are
deliberately unspecified, not promised byte-equal diagnostic records.
