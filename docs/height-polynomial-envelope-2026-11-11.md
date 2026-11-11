# Signed Weight Polynomial Candidate

The earlier composed-field model rejects conservative weight/mask intervals
slightly outside[0,1]. Do not clip them: actual rounded smoothstep bounds can
overshoot even though the reference polynomial remains within that interval.

engine/world/height-polynomial-envelope.mjs is an UNINTEGRATED CPU candidate for
the same mix(P,A,a)+(C-P)*w*m graph, with input weight intervals[-.25,1.25].
It evaluates all64multiaffine corners with compensated F64 sums and outward F32
bounds. Normal rounding uses gamma64 times the absolute expanded-term scale;
input/intermediate FTZ needs a separate unweighted height amplification bound.

Independent implementation review caught an unsound proposed FTZ reserve before
any integration: for P=A=0,C=12000,w=m=2^-64, reference3.52648e-35 but a
reassociated flushed w*m yields0. A reserve using only weighted term scale
excludes0. The implemented reserve instead uses
max(1,2|P|+|A|+|C|)*(1+|a|)*(1+|w|)*(1+|m|), with64minNormal events and gamma
propagation. The counterexample is a permanent regression test. This is NOT a
newly discovered deployed defect; existing height-f32-envelope.mjs was unchanged.

Seven CPU tests cover signed/overshooting intervals, all64corners, cancellation,
adjacent/nearest rounding, FMA-like and reassociated forms, FTZ amplification,
input domains and immutability. Reproduce:
`node --test tests/height-polynomial-envelope.test.mjs`.

Only the declared <=64-event graph is admitted, not arbitrary cancelling
rescalings. Host reference products remain F64, not exact rational arithmetic.
No GPU execution, continuous/compiler proof, composition integration, traversal
or performance acceptance follows. Next connect deliberately to field models
and requalify actual full-field GPU inputs/outputs before using it for skipping.
