# Worker Source Loss Hidden By Cancellation

## Live Discriminator

Existing Chrome3tab1570324723, trusted HTTPS4173, same private primary game QA.
The expanded HUD showed stable source revision1 with view90/running77/plans9,
then view129/running115/plans13 while the ball camera appeared idle. Source code
adds handheld yaw/pitch sway even at zero player velocity, so exact view identity
changes without input. Superseded synchronous Worker work drains, then its
result is discarded. This is genuine view churn, not source-identity churn.

A control switch through the visible Free view button stopped view revisions at
130. The old run then failed with `postMessage: ArrayBuffer at index0 is already
detached`. Before-state AX is archived. This demonstrated a second concrete
lifetime defect underneath the apparent perpetual preparation.

## Fix

The browser port drops its physical resident source on worker-reported errors,
error/messageerror or failed postMessage. Previously cancellation replaced that
failure with an ordinary AbortError, so the residency retained the corresponding
already-transferred host snapshot. B then attempted to transfer detached A bytes.

`planet-mesh-scene-port.mjs` now preserves the physical loss as
`error.planetSourceLost=true`, including on an aborted request; AbortError name
and original cause are retained. `planet-mesh-scene-residency.mjs` invalidates
its source snapshot independently of whether the failed cook/plan demand is
still current. The next actual job captures fresh bytes. Stale geometry remains
discarded and canonical fallback stays active; no admission guard was relaxed.

## Verification

Laplace authored11 tests using actual port/residency and genuine structuredClone
transfer/detachment. Cases include worker-error/error/messageerror, aborted and
non-aborted failures, superseded A then stationary B, and a conservative failure
after ownership already moved. Replacement snapshots differ, all transferred
bytes arrive intact and stationary B reaches ready without overlap or hidden
retry. Pre-fix Node test execution was not captured because source was already
patched; the preceding live browser failure is the before evidence.

Final full3752tests:3720PASS/32skip/0fail in50.881seconds with existing Naga
enabled. The fix changes ownership/lifecycle only, not shader formulas or LOD.

After restaging only changed source, actual browser Free view stabilized at
view22/source1/plans3 and completed with `Cover plan leaf budget exceeded`.
There was no detached-buffer blockage. The planner's512leaf gate correctly
remained in force; no cover was installed. This verifies recovery to the real
planning result, NOT a terrain-quality or FPS fix. No paired performance run.

Before/after AX, cropped status and exact source-stage hashes are retained in
`docs/evidence/planet-worker-source-loss-2026-11-03/`. Fixed module21f8105299,
app9641ac225e and unchanged worker04ccebf9ab. The sampled workflow uses source QA,
not a clean obfuscated production build. Existing tab returned to QA menu.

```text
node --test tests/planet-source-loss.test.mjs
npm test
```

## Next And Open Limits

Two independent remaining problems are now distinguished: continuous ball-camera
sway supersedes exact-view work; even the stationary Earth view exceeds512leaves.
Do not solve these by silently disabling camera motion, increasing budgets or
accepting stale geometry. Reuse needs a re-evaluated screen-error bound for the
current view, not an arbitrary position/angular tolerance. Inspect conservative
raw microquad height variation versus actual interpolation residual before
changing the LOD estimator. Actual positive-basis mesh raster, shaded/HDR and
matched whole-frame cost gates remain unpassed.

The reviewer also identified an independent future noninteger-radius mismatch:
f64 cover radius versus packed f32 radius can always reject admission. It does
not explain current integer-radius Earth and was not changed in this fix.
Full original goal remains incomplete; no public/default/native deployment.
