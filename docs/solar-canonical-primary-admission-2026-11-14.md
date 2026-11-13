# Canonical primary producer admission

Tracked solar history now requires a dispatch-local certificate emitted only
after the actual canonical trace pass ends. It records encoder, trace pipeline,
target generation and view slot. The atmosphere replacement checks all four;
no trace, wrong order, a previous dispatch, changed target/view/pipeline or failed
trace cannot authorize reuse. No certificate object is allocated when tracked
history is not requested. Legacy untracked QA remains unchanged.

Custom primary producers and any afterPrimaryTrace callback refuse certification.
The latter is conservative: even an observational callback needs a separately
authenticated read-only contract before admission. Known RHI raster/refit
exclusions remain. This is not protection against arbitrary direct queue writes
or an unregistered stage mutating primary textures; those remain outside the
admitted owned graph.

Prepared tracked owners require a ready canonical primary source/pipeline and
capture both. Replacement during preparation retires the candidate; subsequent
pack/encode refuses drift even within the same active source bank.

Seventeen focused host tests pass. The actual extracted framegraph method runs
with recording fake GPU passes, including an intervening controlled pass that
changes target/view/pipeline after trace. Source-bank tests cover replacement.
Independent review found no concrete defect, noting external hit writers as a
limit; afterPrimaryTrace is now explicitly excluded. No new actual GPU run,
performance or production qualification is asserted. Prior GPU mutation archives
predate these guards. Next texture/resource dependency admission and balanced
complete-frame cost, followed by ordinary host verification.
