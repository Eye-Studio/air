# Slower Procedural Boot Footfalls

`engine/audio/footsteps.mjs` owns shared pure cadence and mono synthesis.
`env/browser/procedural-audio.mjs` owns cached WebAudio buffers, spatial routing
and lifecycle. No downloaded sounds or per-step PCM generation.

Normal10km/h:2.29Hz instead of3.70Hz; sprint16km/h:2.67Hz instead of5.93Hz.
Maximum2.75Hz. Grounded speed drives phase; airborne, stopped and inaudible
states clear it. At most one footfall per update, no lagged beat backlog.

The240ms voice combines a damped85-to45Hz body with brief lowpassed heel and
weaker toe52ms later. Noise cutoff650Hz is sample-rate invariant. Tapered DC
removal preserves silent endpoints. One cached boot buffer is distinct from
noise used by suit, breath, surf and collisions. Voice caps, explicit solid
contact and vacuum-air silence remain unchanged. Empirical sound design, not
a validated sole/surface acoustic model.

Cursor93242150 completed92.7s, two allowed files, no violations. Coordinator
integrated, fixed DC endpoint/cutoff issues and added host tests. Seven focused
testsPASS; full1059total/1058PASS/0FAIL/1skip; buildPASS app7b904618aa.
Audible browser playback remains OPEN. Current Lab tab still runs floor bundle
85852ae711, not the new audio. No native audio adapter/parity delivered.
