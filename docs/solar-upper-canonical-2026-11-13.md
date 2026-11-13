# Upper grid versus actual canonical v4 body rays

QA builder `tools/helpers/solar-upper-canonical-probe.mjs` authenticates the
original `opticalDepthToSun` shadow call and reuses it verbatim, with its actual
normalized Sun, radial up and SURFACE_RAY_BIAS. Canonical field/march/masking
functions remain unchanged. Actual archived atmosphere source, recorded496B
repacked frame and same v4 field are used. Explicit terrain atlas is empty;
this does NOT validate arbitrary basin/terrain/scene-object configurations.

Initial child14608 completed0/7.499s at150prescribed geographic positions:
100gridclear allcanonicalMISS, but ALL150canonicalMISS. This lacked positive
intersection controls and was NOT treated as sufficient reference validation.
Initial archive: `evidence/solar-upper-canonical-initial-20261113/gpu.zip`.

Strengthened child10284 completed0/7.418972s, no GPU errors. Added25positions
100m beneath the first350m receivers, using recorded body frame. Enabled v4:
175queries,100gridclear/allcanonicalMISS,25positive terrain intersections with
gridUNKNOWN. Disabling only field header makes ALL175canonicalMISS, proving
the positive controls depend on actual relief rather than a constant-MISS
reference or the base sphere. Grid decisions remain unchanged in this diagnostic.
No runtime source-generation policy follows from intentionally disabling a field.

Both scenarios preserve every input position and complete sentinel record.
All7ownedbuffers destroyed. Archive
`evidence/solar-upper-canonical-controls-20261113/gpu.zip` retains full module,
frame/input/output bytes, report, terminal owner and executed builder/tool.
Replay derives the module again from original archived source, checks exact
uniforms and all350raw records, including25positive/disabled-source controls.
Two source/Naga tests pass independently.

Limits:175sampled positions are not continuous domain/source coverage, actual
GBuffer/ray paths, GPU-rounded height enclosure or performance acceptance.
The root field and empty-atlas configuration are scoped. Sun/bounds freshness,
all source variants/terrain patches and generation ownership remain OPEN.
Certification flags remainfalse, no application shader/setting/default changed.
Independent review found no scenario-order/resource mismatch. Positive controls
do not distinguish genuine MISS from the canonical marcher's iteration-limit
MISS on clear rows; a root-completion witness remains needed. Cross-archive
Sun/origin compatibility must also be authenticated, not inferred from matches.
Next complete these reference/source/domain contracts before a full-RHI candidate that may
skip actual queries. Do not confuse sampled agreement with a universal proof.
