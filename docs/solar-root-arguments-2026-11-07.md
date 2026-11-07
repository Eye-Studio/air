# Exact Long-Root Arguments And Progress

## Actual Observation

Previous ac05f98b7 made progress by identifying budget termination at volume
sample0. This continuation captures the exact f32 root arguments and last
accepted state, not a different solver or ordinary rendering variant.

Owned Vulkan child24144 exited1 in71.089s;2 restored-input outputs are identical
and finite. Image SHA43b97c612136147df67ed3c19eac2b2a8b2c59e3c060e3f8597d46eaa096129d.
Both selected roots remain sample0/budgetExhausted/1024 steps. All arguments
and captured state fields are finite. Both have0 retries,0 repeated t bit
patterns and1024 accepted advances. This is genuine slow advancement, not
evidence for the historical stationary-state exit.

| Pixel | Initial t | Last Accepted t | Initial Field | Final Field | Initial/Final Reach |
| --- | ---: | ---: | ---: | ---: | --- |
| 236,256 | .01 | 1720.453247 | 4147.645508 | 5868.088379 | 2.764136 / 1.573102 |
| 559,453 | .01 | 1320.337280 | 4148.215820 | 5468.543945 | 1.289375 / 1.289375 |

Both trace.y values are1.1448009014 and trace.w=0. Source bounds captured on
GPU are minT=0.009999999776482582 and maxT=999999995904. Both directions have
exact words ba399af9/3ec80d58/3f6ba64f. Exact origins, all states and words
are in the retained report; decimal table formatting is not a reconstruction.

The positive scalar field grows by more than1km while the reach cap remains
metre-scale. `globalReliefPointTraceDistance` supplies a padded cone/meridian
distance outside the detailed point footprint, even inside its larger broad
sphere. The parent fallback of `globalReliefTraceSample` retains this distance
as trace.z; the root caps advancement by trace.z/rdLen. Increasing field does
not release that cap. Directional ERP success also retains point reach; its
fallback leaves it unchanged.

Independent approximate F64 endpoint projection suggests the first ray lies
just outside y=0, the second just outside x=0, both well inside the broad sphere.
This is NOT GPU-coordinate evidence or proof of a coordinate mismatch. Neither
rising field nor an outward direction permits deleting the support cap: the
entire remaining segment must exclude actual point/blend support. Previously
rejected point/fine domain and Solar-prefix methods are not reopened merely
by a different name; source/cost receipts remain binding.

## Diagnostic Contract

`tools/solar-root-arguments.mjs` reuses the source-pinned long-root observer and
selects the same longest volume roots. It records ro/rd/minT/maxT, initial t/
trace, last accepted t/trace, last proposed t, retries, repeated t and accepted
advances. Terminal proposals are not falsely called accepted state.

The22 raw words occupy unused compact fields AFTER Solar has computed its
ordinary leaf color. Diagnostic Compose removes the ordinary composition tail
and reads only those fields. For tile4/source236 and tile6/source50479 it emits
one f32 bit pattern as four u8 RGBA16F integer lanes in22 packet texels. All
other texels are zero. No new buffers, bindings, dispatches or source-budget
changes. This deliberately replaces color and is not a quality/cost candidate.

The strict byte decoder preserves raw words including signed zero. Nonfinite
argument/state values would remain visible through exact words, null numeric
display and explicit health flags; malformed byte/counter/status packets still
reject. These are diagnostics, not numerical validity waivers.

## Evidence And Verification

Capture SHA024ae6f25c77ed19e0db1408c76f2b62ecdd5e20af2cc59642201c4a2553e483;
existing EXE1fbfebb7...,2 repeats/0reheat, optimized Vulkan shaders. Same owned
6GiB Job/120s wall/256MiB cap, hidden child, unaltered clock/counter/security
policies; cleanup errors empty. Diagnostic1723871 browser halfword differences
and strict exit1 are expected, NOT the ordinary460-difference baseline.

Retained in `docs/evidence/solar-root-arguments-20261107/`:
raw image/source/logs/owner receipt,176B complete argument packets,64B two-query
origin/pad/direction/pad stream and16B separate minT/maxT bounds. Raw exports
copy word bits, never round-trip the decimal display. SHA of raw report:
6e160502a81f16691519e2f79fa51227327eed8c85ccf2f6e3b0034bcfe2690c.

```text
node --test tests/solar-root-arguments.test.mjs tests/solar-root-arguments-evidence.test.mjs tests/solar-long-root-observer.test.mjs
node tools/solar-root-arguments.mjs .air-agents/relief-wrap-217-20261106.airspc FRESH.airspc
```

17 focused tests pass/0skip, including exact-bit/NaN classification, masks,
source reversibility, payload/schedule preservation, actual Naga and complete
retained GPU packet/standalone-export reconstruction. Read-only review found
no bugs. No full-suite, ordinary image, speedup or cross-platform acceptance.

Next qualify ray-specific point-support entry/exclusion on these exact captured
arguments and immutable source, auditing prior rejected methods first. Keep
the cap/fallback until whole-segment support and root/whole-cost gates pass.
Do not retry stationary guards, lower budgets or infer saved time from counts.
No ordinary rendering change, FPS fix or deployment. Full goal remains ACTIVE.
