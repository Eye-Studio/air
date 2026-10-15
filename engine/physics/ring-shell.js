(function () {
  /**
   * Shared orbital hollow-torus shell geometry contract (browser).
   * Port of native `physics::ring_shell` + `tessellate_ring_shell_hulls`.
   * Production render/spawn: tube radius 125 m (250 m diameter), altitude 200 km.
   */
  const MAX_CHORD_ERROR = 0.002;
  const WALL_THICKNESS = 0.25;
  const PATCH_HALF_ARC_M = 8.0;
  const PATCH_CORE_ARC_M = 4.5;
  const PATCH_MAX_SPAN_M = 64.0;
  const PATCH_CELL_CORE_FRAC = 0.45;
  const CONVEX_RADIUS = 0.001;
  const CONTACT_ERROR_BUDGET = 0.005;
  const PRODUCTION_TUBE_RADIUS = 125;
  const PRODUCTION_ALTITUDE = 200000;

  function segmentsForRadius(radius, maxErr) {
    const r = Math.max(radius, 1e-6);
    const err = Math.min(Math.max(maxErr, 1e-6), r * 0.5);
    const half = 2 * Math.asin(Math.sqrt(err / (2 * r)));
    const n = Math.ceil(Math.PI / Math.max(half, 1e-9));
    return Math.max(16, n);
  }

  function chordError(radius, segments) {
    const n = Math.max(segments, 3);
    return radius * (1 - Math.cos(Math.PI / n));
  }

  function tubeSegments(tubeRadius) {
    return segmentsForRadius(tubeRadius, MAX_CHORD_ERROR);
  }

  function arcCellLength(majorRadius) {
    const r = Math.max(majorRadius, 1.0);
    const bound = Math.sqrt(8.0 * r * MAX_CHORD_ERROR);
    return Math.min(r, Math.max(1.0, bound));
  }

  function majorCellSagitta(majorRadius, cell) {
    const r = Math.max(majorRadius, 1.0);
    const theta = cell / r;
    return r * (1 - Math.cos(theta * 0.5));
  }

  function arcIndexAtAngle(majorRadius, angle) {
    const cell = arcCellLength(majorRadius);
    return Math.floor((angle * majorRadius) / cell);
  }

  function coverHalfM(majorRadius) {
    const cell = arcCellLength(majorRadius);
    if (cell + 1e-9 >= PATCH_MAX_SPAN_M) return PATCH_HALF_ARC_M;
    return Math.max(PATCH_HALF_ARC_M, 0.5 * cell);
  }

  function coreHalfM(majorRadius) {
    return Math.min(PATCH_CORE_ARC_M, coverHalfM(majorRadius));
  }

  function bodyLeadM(bodyRadius, arcSpeed, dt, majorRadius) {
    const sweep = Math.abs(arcSpeed) * Math.max(dt, 0);
    return Math.max(bodyRadius, 0) + sweep + coreHalfM(majorRadius);
  }

  function patchArcSpan(majorRadius, active) {
    const cell = arcCellLength(majorRadius);
    return {
      lo: active.i0 * cell,
      hi: (active.i1 + 1) * cell,
    };
  }

  function patchRangeForArcSpan(majorRadius, s0, s1) {
    const cell = arcCellLength(majorRadius);
    const i0 = Math.floor(s0 / cell);
    const i1 = Math.max(i0, Math.ceil(s1 / cell) - 1);
    return { i0, i1 };
  }

  function patchRangeForBody(majorRadius, angle, bodyRadius, arcSpeed, dt) {
    const cell = arcCellLength(majorRadius);
    const s = angle * majorRadius;
    const lead = bodyLeadM(bodyRadius, arcSpeed, dt, majorRadius);
    if (cell + 1e-9 >= PATCH_MAX_SPAN_M) {
      const idx = Math.floor(s / cell);
      const local = s - idx * cell;
      let i0 = idx;
      let i1 = idx;
      if (local - lead < 0) i0 = idx - 1;
      if (local + lead > cell) i1 = idx + 1;
      return { i0, i1 };
    }
    const half = Math.max(coverHalfM(majorRadius), lead);
    return patchRangeForArcSpan(majorRadius, s - half, s + half);
  }

  function patchRangeForAngle(majorRadius, angle) {
    return patchRangeForBody(majorRadius, angle, 0, 0, 0);
  }

  function patchStableIdI64(range) {
    const span = Math.min(7, Math.max(0, range.i1 - range.i0));
    // Emulate i64 wrap: (i0 * 8 + span) as i64
    let x = (BigInt(range.i0) * 8n + BigInt(span));
    const MOD = 1n << 64n;
    x = ((x % MOD) + MOD) % MOD;
    if (x >= (1n << 63n)) x -= MOD;
    return Number(x);
  }

  function patchCoversBody(majorRadius, active, angle, bodyRadius, arcSpeed, dt) {
    const { lo, hi } = patchArcSpan(majorRadius, active);
    const s = angle * majorRadius;
    const margin = Math.max(bodyRadius, 0) + Math.abs(arcSpeed) * Math.max(dt, 0);
    return s - margin >= lo - 1e-9 && s + margin <= hi + 1e-9;
  }

  function patchCoversCore(majorRadius, active, angle) {
    return patchCoversBody(majorRadius, active, angle, 0, 0, 0);
  }

  function patchClustersForBodies(majorRadius, bodies, dt) {
    if (!bodies || bodies.length === 0) {
      return [patchRangeForAngle(majorRadius, 0)];
    }
    const cell = arcCellLength(majorRadius);
    if (cell + 1e-9 >= PATCH_MAX_SPAN_M) {
      const ranges = bodies
        .map((b) => patchRangeForBody(majorRadius, b.angle, b.radius, b.arcSpeed, dt))
        .sort((a, b) => (a.i0 - b.i0) || (a.i1 - b.i1));
      const dedup = [];
      for (const r of ranges) {
        const last = dedup[dedup.length - 1];
        if (last && last.i0 === r.i0 && last.i1 === r.i1) continue;
        dedup.push({ ...r });
      }
      const merged = [];
      for (const r of dedup) {
        const last = merged[merged.length - 1];
        if (last && r.i0 <= last.i1 + 1) {
          last.i1 = Math.max(last.i1, r.i1);
          continue;
        }
        merged.push({ ...r });
      }
      const capped = [];
      for (const r of merged) {
        let i0 = r.i0;
        while (i0 <= r.i1) {
          const i1 = Math.min(i0 + 1, r.i1);
          capped.push({ i0, i1 });
          i0 = i1 + 1;
        }
      }
      capped.sort((a, b) => (a.i0 - b.i0) || (a.i1 - b.i1));
      const out = [];
      for (const r of capped) {
        const last = out[out.length - 1];
        if (last && last.i0 === r.i0 && last.i1 === r.i1) continue;
        out.push(r);
      }
      return out;
    }

    const half = coverHalfM(majorRadius);
    const samples = bodies
      .map((b) => {
        const lead = bodyLeadM(b.radius, b.arcSpeed, dt, majorRadius);
        return { s: b.angle * majorRadius, pad: Math.max(half, lead) };
      })
      .sort((a, b) => a.s - b.s);

    const clusters = [];
    let start = samples[0].s;
    let startPad = samples[0].pad;
    let prev = samples[0].s;
    let prevPad = samples[0].pad;
    for (let i = 1; i < samples.length; i++) {
      const { s, pad } = samples[i];
      if (s - start > PATCH_MAX_SPAN_M) {
        clusters.push(patchRangeForArcSpan(majorRadius, start - startPad, prev + prevPad));
        start = s;
        startPad = pad;
      }
      prev = s;
      prevPad = pad;
    }
    clusters.push(patchRangeForArcSpan(majorRadius, start - startPad, prev + prevPad));
    clusters.sort((a, b) => (a.i0 - b.i0) || (a.i1 - b.i1));
    const out = [];
    for (const r of clusters) {
      const last = out[out.length - 1];
      if (last && last.i0 === r.i0 && last.i1 === r.i1) continue;
      out.push(r);
    }
    return out;
  }

  function patchClustersForAngles(majorRadius, angles) {
    const bodies = (angles || []).map((angle) => ({
      angle,
      radius: 0,
      arcSpeed: 0,
    }));
    return patchClustersForBodies(majorRadius, bodies, 0);
  }

  function allBodiesCovered(majorRadius, actives, bodies, dt) {
    return (bodies || []).every((b) =>
      (actives || []).some((p) =>
        patchCoversBody(majorRadius, p, b.angle, b.radius, b.arcSpeed, dt)
      )
    );
  }

  function allAnglesCovered(majorRadius, actives, angles) {
    const bodies = (angles || []).map((angle) => ({
      angle,
      radius: 0,
      arcSpeed: 0,
    }));
    return allBodiesCovered(majorRadius, actives, bodies, 0);
  }

  function ringAngle(ring, position) {
    const px = position.x - ring.center.x;
    const pz = position.z - ring.center.z;
    return Math.atan2(pz, px);
  }

  function unwrapRingAngle(ring, previous, position) {
    const raw = ringAngle(ring, position);
    let delta = raw - previous;
    const twoPi = Math.PI * 2;
    while (delta > Math.PI) delta -= twoPi;
    while (delta < -Math.PI) delta += twoPi;
    return previous + delta;
  }

  function centerlineAtAngle(ring, angle) {
    return {
      x: ring.center.x + Math.cos(angle) * ring.majorRadius,
      y: ring.center.y,
      z: ring.center.z + Math.sin(angle) * ring.majorRadius,
    };
  }

  /**
   * Anchor-relative shell point: (center−anchor) + major·dir + tube in f64.
   * Avoids forming absolute world then subtracting at 1e12.
   */
  function shellPointLocal(ring, angle, phi, radius, anchor) {
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const clX = (ring.center.x - anchor.x) + dirX * ring.majorRadius;
    const clY = ring.center.y - anchor.y;
    const clZ = (ring.center.z - anchor.z) + dirZ * ring.majorRadius;
    return {
      x: clX + dirX * (radius * Math.cos(phi)),
      y: clY + radius * Math.sin(phi),
      z: clZ + dirZ * (radius * Math.cos(phi)),
    };
  }

  /**
   * One φ wedge per convex hull (PHI_GROUP=1). Grouping φ cells fills the
   * concave inner arc with a long chord and is incorrect.
   */
  function tessellateRingShellHulls(ring, range, anchor) {
    const tubeN = tubeSegments(ring.tubeRadius);
    const cell = arcCellLength(ring.majorRadius);
    const dTheta = cell / Math.max(ring.majorRadius, 1.0);
    const dPhi = (Math.PI * 2) / tubeN;
    const rIn = ring.tubeRadius;
    const rOut = ring.tubeRadius + WALL_THICKNESS;
    const hulls = [];
    for (let i = range.i0; i <= range.i1; i++) {
      const a0 = i * dTheta;
      const a1 = (i + 1) * dTheta;
      const amid = 0.5 * (a0 + a1);
      for (let k = 0; k < tubeN; k++) {
        const p0 = k * dPhi;
        const p1 = (k + 1) * dPhi;
        const pmid = 0.5 * (p0 + p1);
        const origin = shellPointLocal(ring, amid, pmid, rIn, anchor);
        const corners = [
          [a0, p0, rIn],
          [a1, p0, rIn],
          [a0, p1, rIn],
          [a1, p1, rIn],
          [a0, p0, rOut],
          [a1, p0, rOut],
          [a0, p1, rOut],
          [a1, p1, rOut],
        ];
        const points = [];
        for (const [a, phi, r] of corners) {
          const p = shellPointLocal(ring, a, phi, r, anchor);
          points.push([
            p.x - origin.x,
            p.y - origin.y,
            p.z - origin.z,
          ]);
        }
        hulls.push({ originLocal: origin, points });
      }
    }
    return hulls;
  }

  /**
   * Welded closed triangle shell per patch (shared verts, φ wrap).
   * Caps only at the patch's terminal θ ends — not between major-arc cells —
   * removing artificial hull end edges at convex wedge seams that launched
   * contacts ~18 mm in real Jolt travel tests. Keep tessellateRingShellHulls
   * for historical/native probes; this mesh is the contact-facing surface.
   */
  function tessellateRingShellMesh(ring, range, anchor) {
    const tubeN = tubeSegments(ring.tubeRadius);
    const cell = arcCellLength(ring.majorRadius);
    const dTheta = cell / Math.max(ring.majorRadius, 1.0);
    const dPhi = (Math.PI * 2) / tubeN;
    const rIn = ring.tubeRadius;
    const rOut = ring.tubeRadius + WALL_THICKNESS;
    const nTheta = range.i1 - range.i0 + 2;
    const ringCount = nTheta * tubeN;
    const positions = [];
    for (let layer = 0; layer < 2; layer++) {
      const radius = layer === 0 ? rIn : rOut;
      for (let t = 0; t < nTheta; t++) {
        const angle = (range.i0 + t) * dTheta;
        for (let k = 0; k < tubeN; k++) {
          const p = shellPointLocal(ring, angle, k * dPhi, radius, anchor);
          positions.push(p.x, p.y, p.z);
        }
      }
    }
    const vid = (layer, t, k) => layer * ringCount + t * tubeN + ((k % tubeN) + tubeN) % tubeN;
    const indices = [];
    // Inner: θ then φ → cross(dΘ,dΦ) inward. Outer reversed → outward.
    for (let t = 0; t < nTheta - 1; t++) {
      for (let k = 0; k < tubeN; k++) {
        const k1 = k + 1;
        const a = vid(0, t, k);
        const b = vid(0, t + 1, k);
        const c = vid(0, t + 1, k1);
        const d = vid(0, t, k1);
        indices.push(a, b, c, a, c, d);
        const ao = vid(1, t, k);
        const bo = vid(1, t + 1, k);
        const co = vid(1, t + 1, k1);
        const dout = vid(1, t, k1);
        indices.push(ao, co, bo, ao, dout, co);
      }
    }
    // Start/end caps only (cross(∂r,∂φ)=+tangent): start −tangent, end +tangent.
    for (let k = 0; k < tubeN; k++) {
      const k1 = k + 1;
      const i0 = vid(0, 0, k);
      const o0 = vid(1, 0, k);
      const o1 = vid(1, 0, k1);
      const i1 = vid(0, 0, k1);
      indices.push(i0, o1, o0, i0, i1, o1);
      const te = nTheta - 1;
      const ie0 = vid(0, te, k);
      const oe0 = vid(1, te, k);
      const oe1 = vid(1, te, k1);
      const ie1 = vid(0, te, k1);
      indices.push(ie0, oe0, oe1, ie0, oe1, ie1);
    }
    return { positions, indices };
  }

  function maxInnerMidpointError(ring) {
    return chordError(ring.tubeRadius, tubeSegments(ring.tubeRadius));
  }

  /** Normalize EngineRing / scene orbitalRing into shell desc (f64 world). */
  function descFromOrbitalRing(orbitalRing) {
    if (!orbitalRing) return null;
    const center = orbitalRing.center;
    const majorRadius = orbitalRing.majorRadius ?? orbitalRing.major_radius;
    const tubeRadius = orbitalRing.tubeRadius ?? orbitalRing.tube_radius;
    if (!center || !(majorRadius > 0) || !(tubeRadius > 0)) return null;
    return {
      center: { x: +center.x, y: +center.y, z: +center.z },
      majorRadius: +majorRadius,
      tubeRadius: +tubeRadius,
    };
  }

  function tubeDistance(ring, pos) {
    const angle = ringAngle(ring, pos);
    const cl = centerlineAtAngle(ring, angle);
    return Math.hypot(pos.x - cl.x, pos.y - cl.y, pos.z - cl.z);
  }

  /** Floor spawn (φ=π, toward planet) matching native orbit probe. */
  function spawnOnFloor(ring, angle, playerRadius) {
    const cl = centerlineAtAngle(ring, angle);
    const inset = Math.max(ring.tubeRadius - playerRadius, 0.05);
    const cx = Math.cos(angle);
    const cz = Math.sin(angle);
    return {
      x: cl.x - cx * inset,
      y: cl.y,
      z: cl.z - cz * inset,
    };
  }

  window.EngineRingShell = {
    MAX_CHORD_ERROR,
    WALL_THICKNESS,
    PATCH_HALF_ARC_M,
    PATCH_CORE_ARC_M,
    PATCH_MAX_SPAN_M,
    PATCH_CELL_CORE_FRAC,
    CONVEX_RADIUS,
    CONTACT_ERROR_BUDGET,
    PRODUCTION_TUBE_RADIUS,
    PRODUCTION_ALTITUDE,
    segmentsForRadius,
    chordError,
    tubeSegments,
    arcCellLength,
    majorCellSagitta,
    arcIndexAtAngle,
    coverHalfM,
    coreHalfM,
    bodyLeadM,
    patchArcSpan,
    patchRangeForBody,
    patchRangeForAngle,
    patchStableId: patchStableIdI64,
    patchCoversBody,
    patchCoversCore,
    patchClustersForBodies,
    patchClustersForAngles,
    allBodiesCovered,
    allAnglesCovered,
    ringAngle,
    unwrapRingAngle,
    centerlineAtAngle,
    shellPointLocal,
    tessellateRingShellHulls,
    tessellateRingShellMesh,
    maxInnerMidpointError,
    descFromOrbitalRing,
    tubeDistance,
    spawnOnFloor,
  };
})();
