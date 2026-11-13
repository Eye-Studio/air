# Horizontal Pair Transport Candidate

New footprint, not another threshold/plane retry. Source starts quarter9516f7a29
and changes only ray-aerial-field.js and webgpu-aerial-field.js plus focused tests.
No changes to depth2m/1%,normal0.9999,ring,finite/RGB or canonical fallback rules.
No atmospheric integration sample-count reduction or new binding.

Producer maps coarse(x,y) -> leaderpixel(2x,y), checks only(x,y)/(x+1,y).
Resolve maps each pixel to(floor(x/2),y). RGB records still use two adjacent
texels S/valid and T. Owner texture is2*ceil(targetW/2) bytargetH, notceilH/2;
producer dispatch isceil(viewW/16) byceil(viewH/8), resolve unchanged8x8.
Last odd column stays canonical; final odd row is no longer discarded.
Field memory and maximum producer invocations double versus2x2. No FPS inference
from the offline support potential81300vs32240pixels.

Predeclared acceptance: identical12state/ABBAAB8warm+32measured original whole
GPU/fenced median/P95/pooled/paired/drift/resource gates, plus>=5%pooled GPU
gain in ALL4horizon states, all3paired medians improved and field really active.
After ALL timed cohorts, retain final12display pairs (1LSB RGB/exactalpha) then
12fresh same-frame HDR pairs (abs1e-4+relative1%) on the SAME prepared RHI.
No comparison/copy diagnostic in cost frames. No changed thresholds or unchanged
retry after failure. New shader/owner bytes require fresh quality evidence.

Verifier --horizontal-pairs permits only authenticated quarter-policy delta and
these two pinned runtime source hashes, all other sources/frame/assets unchanged:
- ray-aerial-field.js7f626037aa3434e7c47c0aca341efff1d974af8520928f4a6ad9fa3bc4c1828e
- webgpu-aerial-field.js3d307578ae5b656097824b87249a1683d5f8282694181b41fc78c0245970b67b

Source validation: tools/aerial-plane-source-audit.mjs <candidate> <validator>
horizontal checks16actual runtime RGB full/pruned WGSL modules and unchanged
integrator bodies. Independent specialist owns generated-entry/owner boundary
tests. This protocol is fixed BEFORE actual cost/quality execution. OFF, no
production/native/default acceptance from source checks alone.
