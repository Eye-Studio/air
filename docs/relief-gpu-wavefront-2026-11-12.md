# Actual GPU-Generated Relief Queues

OFF QA path `tools/relief-gpu-wavefront.mjs` initializes273roots, then submits
32waves once per sample. Each wave: guarded radial/actor/parent/camera/compose
indirect dispatches, followed by one controller invocation generating next queue.
CPU reads only AFTER the complete submission. This is no longer prerecorded
schedule replay. Separate case/control ping-pong buffers and immutable roles;
shared work reset and all five evaluations precede consumption on exact views.

Actual Dawn/D3D12 PID15312 terminal0/19.010s, five epochs7..11:
all273clear/0UNKNOWN,12077queries each. Per-ray query and leaf counts match the
independently retained CPU-scheduled GPU result exactly. Queue converges atwave14;
remaining forced waves process empty queues. No validation/device errors,
17resources released. Adapter identity was not saved in this first report;
the future writer records it. Do not infer it from an old capture alone.

GPU times218.694,31.982,25.100,25.100,25.559ms. Includes192compute passes,
empty waves after convergence, and31control-log copies before the final timestamp.
Not minimal drain time, controlled warm-clock A/B, full-RHI frame or game FPS.
Recorded-schedule replay~9ms does not include this controller/synchronization work.

Archive evidence/relief-gpu-wavefront-20261112.json.gz retains guarded sources,
diagnostics, five raw queue/ray-state logs, timestamps, initial rays and report.
54846B/SHA256c3c154478abeeb412270fab1cfaf1a438e69da6e8bffe3fef572a50501b335b5.
Three offline tests verify epoch/fault/indirect counts, queue exhaustion,
query conservation, binary-tree counts, per-ray agreement and exact source bytes.
They reject stale epochs/faults/bad indirect size. Full per-interval queue/work
trace is not retained, so counts alone are not an independent numerical proof.

Popper review found no alias/order defect under initialized-root and exact
reset/evaluate/consume invariants. Missing standalone work identity is addressed
locally by this enforced ordering, not by a new work-epoch tag. Future writer
adds explicit ray count/zeroUNKNOWN/query conservation/tree/timestamp assertions
and pins source input archive; offline tests validate applicable recorded values.
These host assertions were added after execution, not retroactively run on GPU.

Next profile real controller/empty-wave overhead and avoid unnecessary work on
converged queues WITHOUT silently treating pending rays as clear. Add capacity,
epoch, changed-input and round-exhaustion negative integration cases before
runtime activation. Fine/polar consumers, images, full frame and platform parity
still open. Original goal remains active; production unchanged.
