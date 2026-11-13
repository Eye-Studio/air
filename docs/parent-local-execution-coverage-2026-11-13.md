# Parent-local execution coverage

QA-only admission counter increments only at the actual localParent.w==1 return
and resets per ray. It occupies previously reserved workCounts.w (byte92 in a
160B controlled row). The checker bounds it by actual trace calls, preserves
raw evidence, and normalizes only that reserved word in a private128B copy for
the older root checker. Three focused checker tests pass including zero-count
rejection and corrupt admission counts.

## Original controls: coverage failure retained

Actual RTX owner25760 terminal0/16732.3898ms.24374parent admissions across real
273 rays, but ZERO on every original near-radial hit control. All hit/domain/
bracket checks still passed, yet the new coverage gate correctly failed.
Counter-only instrumentation preserves all44640 output bytes exactly apart from
the dedicated counter word compared with the previous control run.
Archive docs/evidence/parent-local-coverage-20261113/capture.zip,79375bytes,
SHA256c88b8edeb8b8b4088a1f3fd1e7bf7a0c0fe7095a16dbff332c14d841651210fe.

## Deliberately slanted controls

Construction slanted-local-height-v2 preserves273captured rows and six roles/IDs.
Fine controls move north by.03degrees; point-entry controls use local packet
height hints +/-20m and shallow descending support crossings. Hints do not
certify signs: actual GPU endpoint fields and domains remain mandatory.
No candidate shader, tolerance, cap or data packet was changed to pass controls.

Actual RTX owner25612 terminal0/6380.3767ms. Both solvers complete273miss+6hit;
all6 bracket/domain/coverage gates pass with parent admissions6,6,6,6,1,1.
Total parent admissions24400. No residual/classification failures or GPU errors;
five owned buffers destroyed. Six fixture/checker tests pass.

IMPORTANT: maximum root-coordinate delta is1.6796875m, not prior radial.027m.
Shallow west root original1894.53418/residual.0495911 versus candidate1896.21387/
residual.00112915; east1876.13501/.0495911 versus1877.35498/.0137634. Both use
the same source field tolerance.05m; a field tolerance is NOT a root-distance
tolerance on a shallow ray. This is sampled residual/classification agreement,
not exact first-root or image equivalence. Do not loosen/hide the discrepancy.

Archive docs/evidence/parent-local-slanted-controls-20261113/capture.zip,
80499bytes/SHA256c789734072e1e03b4246ced0c00397dd330f4a76452d6786a0394fab2cb9fbbb.
Whole-process latency does not measure GPU performance. Next full-RHI HDR,
display/geometry and paired uninstrumented cost gates remain mandatory. No
runtime activation or production deployment.

Independent review confirms source-tolerance compatibility (point-entry inward
components about.0108), not first-root equality. Added checker invariant that
actor+parent admissions cannot exceed trace calls because the returns are
mutually exclusive. Existing actual rows pass this stronger check.
Coverage limit: the fine-blend control rays keep longitude constant and remain
inside the north weight plateau, so they do not independently demonstrate a
nonzero along-ray blend-weight derivative. Keep this limitation explicit in
subsequent full-frame validation; do not call sampled controls exhaustive.
