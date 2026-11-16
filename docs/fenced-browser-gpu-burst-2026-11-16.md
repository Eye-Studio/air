# Fenced browser GPU diagnostic continuation

The existing manual240-frame burst remains restricted to explicit loopback
precision QA (`gpuBurst=1&gpuBurstStart=manual`, with framePerf enabled).
This is not the ordinary game scheduler, presentation FPS or frame generation.

After one real submitted frame's GPU fence completes, the successful branch
now schedules one deduplicated microtask continuation instead of setTimeout0.
This removes timer scheduling from that diagnostic boundary. Non-submitted
retries still use a timer, completion returns to RAF, and the original240-frame
cap is unchanged. A pending-fence guard prevents independently scheduled RAF
(for example from geographic camera requests) from forking another burst chain.
The guard clears on fence success and failure. Scene closure/stopping is checked
again before the queued continuation renders.

Both automatic admission and the manual button require core and base reflection
status ready. Pending preparation keeps normal rendering/compilation alive
without counting preview as a measured burst. Manual early clicks report the
readiness requirement without arming a second chain.

GPU retirement is not a browser presentation fence. Microtasks alone do not
guarantee paint/input yielding; the finite cap and one outstanding GPU fence
bound work but do not qualify responsiveness, clocks or ordinaryFPS. No game
feature, shader, resolution, simulation timestep or quality setting was reduced.

Six scheduler tests pass, including duplicate continuation, external RAF while
fence pending, closure, stop, failure and240-frame-bound paths (small test cap).
24focused scheduler/progressive-policy/host/public-docs tests pass. Tests execute
extracted host scheduling code with mocked GPU retirement, not a real burst.

The previous combined sky QA reached base reflections ready/errors0. Its
existing tab was then navigated once to the same route with manual burst flags;
new source preparation is ongoing. The burst has NOT been armed or measured.
The loaded page predates the later readiness guards; do not reload solely for
that addition. The coordinator must wait for full readiness before its click.
Reuse that pending run, wait for core AND requested reflections, then click the
existing Run240GPUframes button once. Do not repeat startup or call eventual
GPU-throughput samples normal browserFPS. Other tabs were not changed.
