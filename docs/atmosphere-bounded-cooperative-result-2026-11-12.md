# Bounded cooperative atmosphere: speed rejected

Actual RTX 3060 Ti/D3D12 full selected-RHI QA child 21516 exited 0 after
309.867 seconds. This is total test duration, not frame time or cold startup.
Raw evidence: `evidence/atmosphere-bounded-cooperative-full-20261112/`.

The four-pixel workgroup-local implementation produced byte-identical stored
RGBA16F output at 512x320. Both HDR hashes are
`ea999138c758bbf1ec863bcc3ee7e4d875700eabc0ab103588c6b1fb5be04b01`.
All 163840 pixel counters were overwritten, each at most 12, total 174572.
The total does not establish per-pixel agreement with older counter captures.

GPU timestamps measured canonical 31.522816 ms versus cooperative 65.732608 ms.
The candidate is slower and remains OFF; no production promotion or deployment.
This is one fixed canonical-before-candidate observation, not FPS/P95 or a
controlled repeated benchmark. Candidate includes the counted cooperative pass
and boundary overhead, excluding readback copies and CPU/compilation time.

The image and attribution gates passed, but the performance gate failed.
Do not repeat the unchanged cooperative schedule. Shared-memory synchronization,
idle lanes and occupancy are hypotheses for the regression, not measured causes.
The complete initialization also recorded specularLighting 105963 ms and
specularSolarLighting 38002 ms API readiness times: startup remains unresolved.

Archived HDR reports retain hashes; full HDR bytes are already retained with
the identical horizon-repair capture rather than duplicated here. The actual
counted WGSL and raw timestamps/counters are included for offline verification.
