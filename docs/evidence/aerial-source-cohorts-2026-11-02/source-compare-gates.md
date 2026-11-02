# Gates Before Full-Field/Source-Field Measurement

2026-11-02, before loading the new comparison artifact.

Reference and candidate both use the existing aerial field method. Reference
is full terrain source, candidate is the currently admitted point-source cohort.
Require retained SHA256 of both actual producer/resolve source strings and pinned
point cohort at request AND encoding; reject a cohort change, not full-vs-full.

Paired HDR must be finite and pass existing inherited analyzeHdrPair policy
(absolute1e-4+relative1% with darkFloor.01); retain exact maximum error and failed
component count. Do not call approximate PASS bit equality. A separately paired
omitted-candidate-producer control must change output and reject equality. Repair
with the real candidate must pass again. Captures must not enter timing windows.

Same loaded owner/view/data, reference/candidate/reference,240submitted frames
and120GPU timestamp samples per arm, all relevant pass counts, no truncation or
foreground/background/upload skips. Require >=2% whole-GPU median improvement
against BOTH controls and <=2% P95 regression against either. Missing source/data
identity or instability prevents broad acceptance. Clocks are not locked; do not
claim universal ratios/foregroundFPS or cold-compilation gain from these samples.

If cost fails, retain correct component/source ownership as research, not a
default performance promotion or another unchanged full-scene retiming loop.
