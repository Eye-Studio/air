# Local Query Write Ownership

## Candidate Change

Isolated `codex/rocket-local-shadow-compile` source commit `40fbe4cbb` removes
the whole 240-byte Direct record assignment and the five-sample reset loop.
DirectPrepare still initializes color, solarVisibility, emitter, queryError
and preparedEmitter. Each producer writes count/factor and all consumed sample
states; each reducer writes the consumed emitter visibility. Inactive array
entries remain dead. Record layout, equations and query order are unchanged.
Independent tests are committed at `4825e00aa`. The candidate stays default OFF.

Ohm reviewed generated WGSL and added six tests using the generated control
flow, deterministic geometry stubs and poisoned records. They cover counts
0/1/3/4/5, lane/pixel dispatch, inactive receivers, near-light state4 short writes,
missing producers and tile/stereo reuse. Together with host tests: 14 pass.
Whole-struct loads and pre-guard count/factor loads can still include dead stale
fields; the tests establish no observable effect, not absence of machine loads
or a WGSL numeric proof. A pending poisoned query is an explicit failing control.

## Real Poisoned GPU Execution

Owner23872 completed normally in207.572s. The real Direct scratch allocation
(15,728,640 bytes) was mapped at creation and filled with `0x7fc00000` before
unmapping. This is an isolated QA hook, not production initialization. It
does not inject uploads or clears into measured frames.

The actual v4 Rocket field, real mesh/atlas, ten light transitions and three
view directions executed with empty GPU errors/texture diagnostics. Light-off
equals the canonical unlit rigid-on readback exactly; all three final unlit
views also match canonical RGBA exactly. The repeated eight-line transition is
stable and has a positive RGB witness versus no sources. There is no complete
new canonical-v4 reference for all ten lit line-transition images: do not claim
that broader parity. The independent generated-flow tests cover their data
ownership; older v3 lighting-reference gates remain separate.

Sequential ground median improves from the prior candidate5.439488ms to
5.308416ms, but groundP95 is5.701632ms versus canonical5.242880ms: FAIL.
These sequential observations are not isolated attribution of a timing gain.

## Same-Device ABBAAB

Owner17268 completed in358.099s. Seven leases all used device1; immutable
pipeline cache ended at23entries/91hits/23misses. Six measured owners run
ABBAAB, each with ground/horizon/sky and headlamp on/off. Each of the six
states has84 measured frames per variant, excluding12warm per40frame cohort.
All same-state RGBA outputs match exactly; no measured allocation/image uploads
or GPU errors occurred. Only one owned GPU process ran at a time. User tabs
were untouched, so external host activity is not excluded.

| State | Median Ratio | P95 Ratio | <=1.05 Both |
| --- | --- | --- | --- |
| Ground Lit | 1.076923 | 1.076087 | FAIL |
| Ground Idle | 1.025000 | 0.964706 | pass |
| Horizon Lit | 1.010490 | 0.986532 | pass |
| Horizon Idle | 1.000000 | 0.950000 | pass |
| Sky Lit | 1.113636 | 1.181818 | FAIL |
| Sky Idle | 1.000000 | 1.090909 | FAIL |

Ratios are candidate/baseline. The new test rejects promotion globally when
any state fails; neither a favourable view nor compile-time improvement closes
the gate. This changed candidate is NOT promoted or enabled. Do not repeat
unchanged captures looking for favourable timings.

Schema2 explicitly records poses, packed-source demand observations and
per-cohort source readiness. `tools/rocket-camera-paired-evidence.mjs` preserves
the old two-state schema1 verifier unchanged. Sky may have no headlamp witness;
the new six-state protocol requires a real aggregate witness, not fabricated
changed sky pixels. It still validates every image hash and same-state parity.

These are frozen512x320/display1024x640, hard-shadow controls, not current user
settings, default analytic shadows, browser FPS, migration or native acceptance.
The user-reported3FPS remains OPEN.

## Independent CPU Lifecycle Audit

Bohr found no proven steady-idle world/terrain rebuild defect. Source path:
`app.js::stepPlayer -> engine.js -> jolt-body.js::ensureSim`. Existing worlds
rebuild on changed fingerprints or >180m rebase; terrain fingerprinting uses
patch identity/revision, not a per-frame vertex scan. Rocket still fingerprints
authored box/sphere profiles because it does not use Forest's sceneRevision.
Initial Rocket session running=false skips flight/pad stepping; its pad world
and hull are created once. Candidate-gated terrain publication does not prepare
replacement geometry for an unchanged resident patch. This is source evidence
of reuse conditions, NOT a CPU frame-time measurement or physics acceptance.

## Evidence And Next Step

`docs/evidence/rocket-query-write-ownership-20261111/captures.json.gz` retains both
owners, source snapshots, complete raw timing/resource data, NaN initialization
receipt, transitions and lossless readbacks. It reuses blobs only by authenticated
SHA-256 from the previous dual-point archive. New archive1,499,335bytes, SHA-256
`3052dc41fcb2d67be8d73660943407fce34f5f87031dc30c4d9d9e4445688a45`.
169 executed source snapshots are retained/referenced; no pathname-only reuse.
Root focused regression/evidence tests:55pass, zero fail/skip. Candidate generated
ownership/host tests:14pass. No full product build/native acceptance is claimed
for this isolated, default-off shader change.

Next reduce inactive query dispatch/receiver work rather than removing more
dead initialization blindly, and split the heavy Specular lighting closures.
Keep old failed gates visible. Actual browser settings/world CPU/GPU attribution
is still required. No production code or runtime deployment changed here;
public/LAN remain `99f5e4efb`.
