# Fine Parent Secondary Cost Fixture

Private fixture only, not a production mode. Reuse authenticated frame75 ALL5052
secondary rays, not body-only data or the rejected sector hierarchy. Canonical
uses current shared specialized/fused/directional source and current owned fine
bound, with all captured height/frame words preserved. Candidate changes only
the optional representation and shared domain transform. Both upload their own
logical packet, no stale trailer authorization. No loop/tolerance changes.

Browser fixture manifest:
- `count=5052`, `strideWords=8`, `marker=837891`, `entryPoint=secondaryMain`.
- `files` SHA256 map authenticates every input before use.
- Inputs `uniforms.bin` (496B), `rays.bin` (32B per ray), `canonical.bin`,
  `extended.bin`; four sources `canonical-numeric.wgsl`, `extended-numeric.wgsl`,
  `canonical-timing.wgsl`, `extended-timing.wgsl`.
- Group0 binding0 uniforms / binding18 selected packet. Empty group1/2.
  Group3 binding0 rays, binding1 output. Each arm uses its matching packet.
- Output 8words: four f32 root/residual/pointWeight/radialAltitude; four u32
  id/marker/arm(0or1)/packedWork. packedWork low16bits=queryCount, high16bits=
  domainPathCount; each <=1025 and domainPathCount<=queryCount. This proves the
  new branch actually executes, not all-canonical fallback. Timing packedWork=0.
  Miss residual/weight/altitude are zero. Numeric
  sources count trace calls; timing sources have no counter increment and must
  NOT be timed from the instrumented numeric source. All outputs written.
- NaN poison before numeric dispatch, validate every completion/finite geometry,
  retain exact output words and classify root/hit differences without claiming
  visual/first-root equivalence. CPU checker is coordinator-owned.
- Optional timestamp-query same-device paired16samples, batch8 dispatches per
  arm, alternating AB/BA after4warmup pairs. Store all raw batch milliseconds;
  median per-dispatch = median(batchMs)/8. No host wall-clock FPS estimate.
- Click-to-run UI, compact DOM JSON, input hashes, independent GPU validation/
  uncaptured/compile/device-loss counters. Drain maps/queue before destruction.
- No automatic full-scene rerun, no new tab/server, no default/public admission.

Runner may return timingUnavailable when adapter lacks timestamps, never a
fabricated timing pass. Numeric results remain separately qualified. Do not
discard slower samples, root differences or compilation failures.
