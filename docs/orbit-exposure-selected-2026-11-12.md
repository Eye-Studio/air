# Selected Orbit Exposure Diagnostics

Narrow transplant from research00f2f1cfe into selected main based ond66916ed8.
Only browser camera decision recording and explicit diagnostic export change.
No shader, exposure formula, target format, renderer scheduling or GPU pass changes.

Existing diagnostic download now includes source manual/gpu-meter/fallback,
RAF time, chosen input/filtered luminance, target/current exposure, f-stop/ISO
and the immutable selected meter snapshot. A missing/stale meter is not reported
as a dark reading. Export does not poll the GPU; per-frame recording uses only
The retained selectedMeter can be stale when source is fallback: source is the
authority for whether GPU luminance was actually used, not snapshot presence.
scalars and the already existing snapshot reference, with no new allocation.
The latest CPU decision may differ from the last presented GPU frame; encoded
uniforms remain a separate field. Do not claim this instrumentation fixes stars.

Verification:11 focused tests PASS (exposure-decision-diagnostics,
scene-diagnostics-host, exposure-meter). Esbuild ES2022 transform PASS, not a
complete build or GPU execution. Tests evaluate actual camera/export source,
including fresh dark-empty classification, stale/disabled fallback and manual
mode. Ordinary Orbit image/autoISO transition remains open. No user tabs touched.

Publishing this instrumentation enables inspection of the actual ordinary
scene rather than repeating fixed-exposure or half-storage microbenchmarks.
Production delivery is pending CI and independent HTTPS revision verification.
