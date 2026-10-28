# Bounded Planet Query Step Domains

## Delivery Update

The historical pending-release notes below are superseded: this runtime shipped
in8d41296dcb8798155a13f2a1f08e14d4684529fa. Deploy40681566277 completed SUCCESS
at2026-10-28T11:42:56Z. Exact public HTTPS revision, bundle and UI checks passed;
all four geographic preparation RUN stages were CACHED in build122793289244.
This verifies delivery, not public ordinary image/FPS or native parity.

## Successor To The Delivered Candidate

Main03e76fd3 normal Deploy40668735083 is still LIVE in build122749811021;
trusted public build-info continues to identify b701630c. Do not report03as
delivered, cancel/restart it or send another runtime while this run is active.
The changes below are a WORKBRANCH successor, not part of that build or the
currently running local ordinary scene.

## Method

The certified camera field still exhausted256steps at FOV120/aspect16/9.
Increasing the step limit was not used. createPointRelief now exposes a
traceStepBound for two exact subdomains of the SAME sampled field:

- Outside point support: a spherical-cap ball proves the next segment cannot
  touch that support, so use the parent field's certified gradient bound.
- Inside point weight=1: another ball stays inside the inner rectangle, where
  the parent cancels exactly and the point-grid neighbor bound is sufficient.

Blend bands retain the full point bound. Limit each accelerated step to its
certified ball. For balls smaller than1m use the full bound instead, avoiding
asymptotic approaches to a blend boundary without changing accuracy. Local
bound is capped by the published f32 bound to preserve rounding invariants.
Dual-point composition clears inherited step bounds, just as it clears a
field selector whose proof predates the added layer.

relief-view-query also uses current radial descent (monotonically decreasing
along a straight ray) rather than assuming radial descent=1at every angle.
Angular descent stays conservatively bounded. The actual range endpoint is
clipped EXACTLY; only the safe field step receives the0.9999safety factor.
No first-root bisection shortcut, terrain substitution, extra shader/pass or
physics/collision change.256step cap,30km range,5cm residual and16exact rays
remain unchanged.

## Evidence And Limits

Actual SHA-verified composed Moscow actor+Himalayas camera source probe passes
BOTH4/3 and16/9:784/634height samples, zero unresolved rays, real photo plans
and nine covered footprint samples. Old global192/256 controls still fail.
Saved evidence is in docs/evidence/planet-step-domains-2026-10-28/.
Moving64query Node medians0.349/0.366ms, p95 0.553/0.702ms in those executions;
these are isolated CPU measurements, not browser frame FPS or matched A/B.

Focused final12PASS:26directions per certified ball retain exact interior/
parent values across date wrap; blend edges reject acceleration;12oblique rays
through blend bands agree with full-bound first roots within0.2m. Finite range
endpoint test prevents artificial iteration exhaustion. Broader focused23PASS
and complete Node/Naga dot run exit0; final f32 guard and differential test were
then checked by the final focused run. Module esbuild assembly PASS.

New ordinary16/9 image, full build, independent review and public/FPS acceptance
remain OPEN. Do not reuse the predecessor's FOV120 screenshot as evidence for
this source. Preserve the current local compiler and the one live release job.

## Successor Ordinary And Review Gates

The formerly open ordinary/build/review gates above NOW EXECUTED for this source.
Normal npm build completed87.5s, dirty38528832/app0a6a08f2dc/module6a4f7cda7a.
The preceding local compiler REALLY finished before menu exit and rebuild.
Same existing tab was reused with a temporary1280x720viewport, confirmed from
the actual DOM canvas1280x720 after boot, not inferred from screenshot scaling.
FOV120/focal7mm/camera datum12km reached camera GLO30 active, actor Jolt/waits0,
atmosphere ready, EIGHT prepared photographic layers/LOD10/38.18m N-S and idle.
Screenshot/AX ordinary-16x9 in the evidence folder show actual planetary terrain
with photographic content, not another plane; captured GPU errors[]. Reflection
compilation remained live. Temporary viewport override was reset afterwards,
without reload. New full-ready/public/FPS/final-quality gates remain OPEN.

Codex validator Arendt independently reviewed both step domains, angular cap
geometry, descent proof, endpoint ordering and dual-layer clearing: no source/
CPU blockers. Its independent probe checked27balls/27648directions across seam,
corner/high-latitude/pole cases, plus targeted tests and clearing. No file edits,
browser, server, build or full-suite work delegated; worker closed. It identified
missing committed cases rather than a production defect. Added nonconstant
point,84degree/pole and submeter-cap regressions; final focused14PASS.

Deploy40668735083 STILL in_progress/build122749811021 after this runtime gate.
Do not promote this newer runtime or restart the existing accepted03release
while that job remains live. Exact public source remains a separate check.
