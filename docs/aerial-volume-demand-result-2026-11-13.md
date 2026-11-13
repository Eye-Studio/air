# Demand-capped volume: quality PASS, cost REJECTED

Protocol/source d70751c70 fixed before execution. One owner13040 terminal0 after
477356.4212ms, no deadline, kill error, GPU errors or diagnostics. Selected9516f7a29
plus seven pinned QA sources; same fixed16/32/1000000m/1m configuration and original
numeric gates. Extra demand pipeline prepared once,1036successful triple encodes.
No ordinary app registration or browser/server change.

Independent verifier --demand: evidenceValid=true,HDR/display=true,cost=false,
mixedBenefit=false,accepted=false; CLI exits1. Twelve fresh stored-HDR and final
display comparisons pass unchanged thresholds. All same-role states comparable.
Independent Popper review confirms rejection and unchanged original gates.

Pooled whole-frame GPU medians in milliseconds, canonical ->demand candidate:

| State | Canonical | Demand |
| --- | ---: | ---: |
| view-ground | 6.291456 | 4.194304 |
| view-horizon | 11.075584 | 11.010048 |
| sun10-ground | 25.755648 | 8.912896 |
| sun10-horizon | 20.971520 | 17.694720 |
| sun0-ground | 340.066304 | 33.751040 |
| sun0-horizon | 203.096064 | 141.688832 |
| sun-5-ground | 24.379392 | 6.684672 |
| sun-5-horizon | 25.034752 | 23.199744 |

The old +55%view-horizon regression is absent, but gain here is only.59%, below
the original required5%. Sun-5horizon gains~7.3%GPU but pair4/5 fencedP95 ratio
1.23336 rejects safety. View-sky, Sun10sky and Sun-5sky also fail unchanged tail
gates; these inactive transport states do NOT prove demand-shader causality.
Strong ground gains cannot override whole-candidate rejection.

Separate pass medians, never summed as a whole-frame median:
- view-horizon demand.524288ms, producer.458752ms, resolve.524288ms.
- sun0-horizon demand.524288ms, producer53.215232ms, resolve49.610752ms.
- sun-5horizon demand.524288ms, producer6.356992ms, resolve2.752512ms.
Per-pixel lookup reuse/fallback counts remain unknown; successful encodes do not
establish reuse rate. Do not compare different trial medians as a paired A/B
attribution to one implementation change.

Archive docs/evidence/aerial-volume-demand-cost-20261113/capture.zip,
18867928bytes/SHA25662422a5d5de278888e436c6e6a7e3ad705b16d521eb71dd50688ca857d29a1ae.
Extract fresh and run tools/verify-aerial-volume-cost.mjs <extracted>/
aerial-volume-demand-cost-hdr-20261113 --demand; expected valid rejection/exit1.
No unchanged rerun, thresholds/coverage/grid/depth tuning, default admission or
deployment. All owned GPU/compiler work terminal. Native/Metal, ordinary FPS,
moving-camera quality and full goal acceptance remain OPEN.

Fresh ZIP extraction independently replays the same valid rejection, including
new HDR/display PASS. Cursor docs job aerial-demand-result-manual-20261113-8f35d9e9
completed82.987s/exit0, only two allowed manual paragraphs/0scope violations,
6manual tests PASS. Coordinator reviewed/clarified prior uncapped versus current
demand result and simplified terminology; no additional paid retry or deployment.

Review corrected the protocol's initial spatial-error derivation from4u to8u
and expanded depth-error accounting. The already-admitted2pixel/1extra-slice
safety guards and all shader/config bytes stayed unchanged during the trial.

## Next evidence, before another architecture

Instrument actual resolve reasons outside cost qualification: reused, domain,
invalid node, stored-depth mismatch, metric bracket, mask mismatch and invalid
transport. Also retain demanded prefixes and produced/valid nodes. Source-match
the diagnostic to the real current-frame lookup and scene, not a separate toy.
Only these receipts can explain the remaining expensive Sun0producer/resolve.
Separately attribute GPU-inactive fenced tails before blaming a shader. No more
blind structural rewrites or parameter sweeps follow the present result.
