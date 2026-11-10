# Larger Earth Camera Profiles

## Inputs And Limits

Selected runtime f6d511377, actual shared Earth house/spheres/ETOPO primary fine
data,512x320; no invented extra objects. Shared createGeographicView provides
both camera bases, with F64 world-origin subtraction before F32 packing.
`tools/helpers/ordinary-earth-profile-fixture.mjs` preserves geometry, relief,
materials and non-camera uniform policy. Root fixture helpers still use a
file-host port that reports point service unavailable: these are v1 regional
profiles, NOT live v3/v4 detailed-point gameplay. Actor, real texture atlas,
post, GI and presentation are absent. No live browser or whole-game FPS claim.

The existing Chrome processes expose no remote-debugging endpoint; no browser
restart, debug flag, navigation or tab reload was performed. Browser Use is
not available in this session. These are explicit file-host replays, not a
capture of the user's open tab. No production code or quality setting changed.

## Overview And Close Workloads

Overview reproduces the prior geographic camera query:
geoLat22.99973/lon0/height370m/pitch-45. Its spheres cover4574of163840pixels
(2.8%), so it is too sparse to stand in for a close walking view. Successful
child25772/session92108 exited0/27.870s:48retained pairs after16warmup pairs,
resident grouped median3.998ms/P904.522ms; no-resident3.867/P904.456ms.

Close camera is10m south of the authored23deg spawn,1.6m above its real anchor
height, pitch-5. Same31spheres/13boxes, no actor inserted.63711reflective primary
pixels (38.9%). Child19204/session25994 exited0/28.387s: resident grouped
median5.472ms/P905.964ms, first/last-half5.505/5.439ms. No-resident5.308ms.
Median leaf costs, summed across all tiles BEFORE taking medians:
primary.721ms, Direct.655ms, Specular Prepare.197ms, Expand1.311ms,
local.131ms, Solar1.245ms, Compose.131ms, atmosphere.852ms.
Individual pass medians must not be added as an exact total or linearly
extrapolated to other resolutions. Diagnostics have measured observer effects.

Both snapshots visually inspected. Close preview contains the actual house
edge and large foreground spheres; CPU Reinhard/gamma export, not a screenshot
of browser presentation. Production FPS/performance requirements remain open.

## Multi-Tile And Control Corrections

The renderer's256tile policy remains unchanged. Four tiles mean twenty
Specular leaf passes plus primary/Direct/atmosphere,23profiled passes, not eight.
Timestamp query storage is bounded128slots; the summary validates every tile's
five-stage order and sums repeated stage names within each frame. Normal
comparison frames retain grouped owner dispatch. No full-view scratch witness
is fabricated from recycled tile storage: witness scope is explicitly LAST
TILE ONLY, and full-view active/fine reflection counts are not claimed here.
Whole-view primary sphere counts come from the G-buffer.

An initial job27544/session30667 failed in26.375s because an inherited negative
control demanded that omitting local reflection lighting change the image.
Unlike the older fixture, these inputs deliberately have the headlamp OFF and
no line lights. Omission changes zero RGB. The diagnostic now records this
scoped no-op without enabling a fake light; Expand/Solar/Compose/OFF must still
produce real differences. This is NOT permission to skip that stage in arbitrary
production scenes. The failed owner/stderr are retained, not reclassified PASS.

Each successful view retains42initial output buffers and14final queued outputs
exact against its OWN regional first frame. This is self-repeat equality,
NOT comparison to a full-shader reference at a different camera/resolution.
All256 raw timestamp records per view are independently validated. Intermediate
queued images are not retained. GPU errors0 in both completed successful jobs.

## Evidence And Next Action

Overview archive15,806,676B SHA3bd6ddb71c21ba6c65fa90018a6998af7f7123c99afe1a6c8e0fb6d2a40af4ec,
docs/evidence/ordinary-regional-cost-20261110/qualification.zip.
Close archive22,376,164B SHA4422f8bad78d27e85b5c81de91e0d3637c1510f3c2076458544aeec663c851f3,
docs/evidence/ordinary-close-cost-20261110/qualification.zip.
Focused15PASS covers fixtures, both raw archives, prior timing regressions,
warmup/tail authenticity, multi-tile sums and bounds. Linnaeus authored the
independent fixture/tests and was closed; coordinator integrated the close
preset, harness, controls and verification. No paid Cursor retry.

A separate trusted LAN request to the SAME optional point-region URL returned
HTTP200/status ready with a real entry (2991B) on2026-11-10. Receipt/body/hash
are in docs/evidence/ordinary-regional-control-20261110/. This contradicts the
file-host's artificial404 assumption, but DOES NOT prove the open browser has
loaded point data. NEXT inject that real point-service fetch port into the
shared fixture loader, preserve its returned schema, and assemble the matching
single/pair source cohort before profiling. Do not keep tuning the v1 fallback
or manufacture point data as a substitute. Only then choose an exact renderer
change; ordinary browser/native cost and the full original goal remain OPEN.
Public/local remain f6d511377; no deployment or performance-fix claim this turn.
