# Quarter Coverage Cost Rejection

Candidate9516f7a29, protocol20c5988f5 fixed before execution. Same source bytes
as ee11b9aa0 except the reviewed CPU admission0.5->0.25; no WGSL changes.
Six policy tests PASS. Owner22916 exit0,482201.5127ms, no deadline/errors.
All72state checkpoints and all12final image pairs retained. Seven verifier tests
PASS. Exact source/frame/assets gate and final1LSB RGB/exactalpha gate PASS.

Overall REJECTED under unchanged strict gates and new mixed benefit requirement.
All four horizon states really dispatched field producer/resolve, coverage24/64.
Their pooled whole-GPU medians in milliseconds, canonical -> candidate:
- view-horizon11.14112 ->11.010048: less than5%gain.
- sun-10-horizon20.97152 ->19.98848: less than5%gain.
- sun-0-horizon203.882496 ->185.008128: material but inadequate remaining cost.
- sun--5-horizon25.100288 ->23.92064: less than5%gain, tail gate also fails.

GroundSun0 improves335.478784 ->88.4736ms. Do not compare these as paired with
the earlier355ms run. All states meet same-role drift, but sky/fallback and
sun--5-horizon tail checks still fail; no unchanged rerun or threshold waiver.

Sun0horizon individual pass medians: canonical atmosphere167.575552ms;
candidate producer40.173568ms and resolve103.088128ms. Direct29.097984 ->29.032448ms,
trace5.373952ms both. These individual medians must not be summed as frame cost.
Resolve includes canonical fallback for sky AND ineligible surface quads. There
are no per-class counters here, so sky-only cost attribution is unproven.
Evidence supports moving away from global body-coverage tuning, not claiming
that a lower threshold fixes mixed views. Production/default remains unchanged.

Archive docs/evidence/aerial-mixed-quarter-cost-20261113/capture.zip,
14456046bytes, SHA2564b679be5e8803affe04cbdbaa7eff0a0a628af32e275da11a5961dce9e7517d7.
Extract and run tools/verify-aerial-rgb-cost.mjs <root> --mixed-quarter;
expected exit1/evidenceValid=true/displayAccepted=true/mixedBenefit=false.
Original artifacts remain unchanged. No GPU process live after terminal owner.
