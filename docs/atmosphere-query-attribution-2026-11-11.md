# Delivered Atmosphere Query Attribution

## Protocol

Profile the delivered de51440cd source (selected c458166de docs descendant),
not historical pre-admission330ms shaders. Existing retained horizon has about
55.837ms atmosphere and30.671ms Direct. Character-root variants failed cost
gates and are not part of this experiment.

`AIR_ATMOSPHERE_QUERY_COUNTERS=1` is explicit QA-only and requires the ordinary
near-ground Rocket budget capture. Excludes other shader candidates and paired
timing. Captures only Sun0deg/horizon; no repeated whole solar timing sweep.
Every other ordinary RHI stage/resource remains unchanged.

At the existing atmosphere comparison boundary, reference is the delivered
bounded shader, not unbounded historical source. An instrumented replay runs
on the SAME GBuffer, scene buffers and input lighting. Private invocation-local
u32 counters write four layers of a separate rgba32uint storage texture. They
do not replace the displayed image or alter the original HDR output store.
Complete reference/instrumented HDR bytes must match; raw counters, labels,
generated shaders, diagnostics and captured helper sources are retained.

Counter meanings distinguish canonical/bounded/unoccluded integrators, Sun
queries, body/relief queries, terrain samples/steps, local certificates,
support-limited steps, admitted and retained sample visibility queries.
These are operation counts, NOT isolated GPU timings or sampled instruction
statistics. Instrumentation overhead is not production frame time. No quality,
terrain occlusion, sample-count or exposure change and no default activation.

Ownership: one bounded process, one diagnostic texture and one MAP_READ buffer
in the comparison owner, closed in its finally path. Reuse current HTTPS/CA;
no user browser tab, device setting or protection setting is changed.

Independent source review confirmed same inputs, bounded reference, layer
layout/indexing and normal cleanup. Limits: no separate counter poison/validity
lane (all stores are source-verified but readback alone cannot prove full write
coverage); overlapping branch counters are not disjoint time buckets. Local
certificate calls include rejected calls. This replay does not count Direct,
sky or secondary passes elsewhere. Counter mode transitively requires Sun sweep
through atmosphereBudget, and acceptance must still require the horizon files.

## Result

Owned child24656/session46881 terminated normally in322.120s, no GPU errors.
Core compilation reached blit at260.4s; this is startup API-wall evidence, not
GPU frame time. The ordinary target frame was about86.05ms in this run, with
one representative frame50.20ms atmosphere/27.66ms Direct (not paired cost
evidence). No acceleration or production change is claimed.

The512x320 atmosphere replay gives:

- 81556 pixels use bounded integration; same number run unoccluded prepass.
- 1957344 unoccluded optical-depth calls (24 per participating pixel).
- 804100 contributions admitted without expensive visibility queries.
- 174572 retained terrain/body visibility queries across24748 pixels.
- Exactly178761728 terrain loop iterations =174572*1024. Every query reaches
  the full loop cap;178936300 trace samples =iterations+initial samples.
- No point-local certificate calls and no support-clamped steps.
- Canonical segment/optical-depth calls are zero in this finite-primary replay.

Reference and instrumented HDR bytes are exact. This identifies excessive
terrain visibility work, not its exclusive GPU-time share or a safe remedy.
DO NOT reduce loop caps or bypass terrain shadows to hide the problem.
The v4 packet uses overlapping actor/camera fields; interpreting the reason for
absent local certificates requires the actual field/coordinate contracts.

Raw counters, generated code, execution source snapshots, HDR and full v4 field
packet are losslessly archived in
`docs/evidence/atmosphere-query-attribution-complete-20261111/`:12924380B,
SHA256 `1365fe19b0beaa5dcae55d2417096da7517035fa017846158e312bcda7590e21`.
Independent verifier recomputes every per-pixel total/max/nonzero count and
source transform; changed raw counters/HDR/source or absent horizon state reject.
The earlier761602B local-only archive omitted the field packet and is NOT the
canonical tracked evidence. No new GPU run was made to include that packet.

## Independent Interpretation And Next Step

Actual v4 actor/camera centers are6949.68m apart versus a52797.22m separation
threshold. Thus the overlapping-domain branch disables local descriptors and
uses combined spatial bound2.31790495 with support distance1e30. It cannot use
the parent-only1.14480090 or actor-only1.19936597 safely. Zero local calls and
one full-field call per trace sample corroborate that final fallback. This is
rate/field-limited work, NOT the earlier support-clamped workload.

Reaching1024iterations does NOT distinguish a last-iteration hit/interval end
from final loop fallthrough, nor prove forward progress. Do not claim all rays
return the final miss. Add return-class/retry counts and initial/final t/f for
a bounded ray sample before changing traversal. The final miss on an unfinished
trace is itself a correctness risk; exact HDR here preserves the existing
behavior, not ground-truth visibility.

Architectural target: conservative spatial height-envelope hierarchy over the
COMPLETE composed field (parent/actor/camera/blends/moat). Skip only certified
empty ray intervals, descend uncertain/overlap intervals, retain first-crossing
evaluation. An analytic bailout must certify altitude above the height envelope
for the remaining interval. Repeating the existing global max-height sphere
test or substituting actor-only bounds does not solve this safely.
