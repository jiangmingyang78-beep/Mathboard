const Ink = (() => {
  const SPACING = 1.5;
  const CORNER_SPAN = 9;
  const REFIT_EVERY = 6;
  const FREEZE_LAG_PER_PX = 3;
  const MIN_FREEZE_LAG = 20;
  const FAR_LAG_PER_PX = 12;
  const MAX_FREEZE_LAG = 100;
  const LOOKAHEAD_TURN = 1;
  const SPEED_FOR_MAX_THIN = 2;
  const MIN_RADIUS = 0.35;
  const OUTLINE_TOLERANCE = 0.05;
  const SETTLE_MARGIN = 30;
  const NIB_HAIRLINE = 0.08;
  const PRE_SIGMA = 2.25;
  const K = Math.round(CORNER_SPAN / SPACING);
  const PRE_RADIUS = Math.ceil((2.5 * PRE_SIGMA) / SPACING);
  const PRE_WEIGHTS = Array.from({ length: PRE_RADIUS + 1 }, (_, j) => Math.exp(-((j * SPACING) ** 2) / (2 * PRE_SIGMA ** 2)));

  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const norm = (a, fallback) => {
    const l = Math.hypot(a.x, a.y);
    return l > 1e-9 ? { x: a.x / l, y: a.y / l } : fallback;
  };

  function bez(c, t) {
    const u = 1 - t, a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
    return { x: a * c.p0.x + b * c.p1.x + d * c.p2.x + e * c.p3.x, y: a * c.p0.y + b * c.p1.y + d * c.p2.y + e * c.p3.y };
  }
  function bezD1(c, t) {
    const u = 1 - t;
    return {
      x: 3 * (u * u * (c.p1.x - c.p0.x) + 2 * u * t * (c.p2.x - c.p1.x) + t * t * (c.p3.x - c.p2.x)),
      y: 3 * (u * u * (c.p1.y - c.p0.y) + 2 * u * t * (c.p2.y - c.p1.y) + t * t * (c.p3.y - c.p2.y)),
    };
  }
  function bezD2(c, t) {
    const u = 1 - t;
    return {
      x: 6 * (u * (c.p2.x - 2 * c.p1.x + c.p0.x) + t * (c.p3.x - 2 * c.p2.x + c.p1.x)),
      y: 6 * (u * (c.p2.y - 2 * c.p1.y + c.p0.y) + t * (c.p3.y - 2 * c.p2.y + c.p1.y)),
    };
  }

  function chordParams(P, first, last) {
    const u = [0];
    for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + dist(P[i], P[i - 1]));
    const total = u[u.length - 1] || 1;
    return u.map((x) => x / total);
  }

  function generateBezier(P, first, last, u, tan1, tan2) {
    const pt1 = P[first], pt2 = P[last];
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let i = 0; i <= last - first; i++) {
      const t = u[i], t1 = 1 - t, b = 3 * t * t1;
      const b0 = t1 * t1 * t1, b1 = b * t1, b2 = b * t, b3 = t * t * t;
      const a1 = mul(tan1, b1), a2 = mul(tan2, b2), p = P[first + i];
      const tmp = { x: p.x - pt1.x * (b0 + b1) - pt2.x * (b2 + b3), y: p.y - pt1.y * (b0 + b1) - pt2.y * (b2 + b3) };
      c00 += dot(a1, a1); c01 += dot(a1, a2); c11 += dot(a2, a2);
      x0 += dot(a1, tmp); x1 += dot(a2, tmp);
    }
    const det = c00 * c11 - c01 * c01;
    let alpha1, alpha2;
    if (Math.abs(det) > 1e-12) {
      alpha1 = (x0 * c11 - x1 * c01) / det;
      alpha2 = (c00 * x1 - c01 * x0) / det;
    } else {
      const c0 = c00 + c01, c1 = c01 + c11;
      alpha1 = alpha2 = Math.abs(c0) > 1e-12 ? x0 / c0 : Math.abs(c1) > 1e-12 ? x1 / c1 : 0;
    }
    const segLength = dist(pt1, pt2), eps = 1e-6 * segLength;
    const line = sub(pt2, pt1);
    if (alpha1 < eps || alpha2 < eps ||
        dot(mul(tan1, alpha1), line) - dot(mul(tan2, alpha2), line) > segLength * segLength) {
      alpha1 = alpha2 = segLength / 3;
    }
    return { p0: pt1, p1: add(pt1, mul(tan1, alpha1)), p2: add(pt2, mul(tan2, alpha2)), p3: pt2 };
  }

  function reparameterize(P, first, last, u, c) {
    for (let i = 0; i <= last - first; i++) {
      const p = P[first + i], t = u[i];
      const q = sub(bez(c, t), p), d1 = bezD1(c, t), d2 = bezD2(c, t);
      const den = dot(d1, d1) + dot(q, d2);
      u[i] = Math.abs(den) < 1e-12 ? t : Math.min(1, Math.max(0, t - dot(q, d1) / den));
    }
    for (let i = 1; i < u.length; i++) if (u[i] < u[i - 1]) return false;
    return true;
  }

  function maxError(P, first, last, c, u) {
    let max = -1, index = Math.floor((first + last) / 2);
    for (let i = first + 1; i < last; i++) {
      const p = bez(c, u[i - first]);
      const d = (p.x - P[i].x) ** 2 + (p.y - P[i].y) ** 2;
      if (d >= max) { max = d; index = i; }
    }
    return { error: max, index };
  }

  function fitCubic(P, first, last, tan1, tan2, err2, out) {
    if (last - first === 1) {
      const a = P[first], b = P[last], d = dist(a, b) / 3;
      out.push({ p0: a, p1: add(a, mul(tan1, d)), p2: add(b, mul(tan2, d)), p3: b, first, last });
      return;
    }
    const u = chordParams(P, first, last);
    let tolerance = err2 * 4, split = 0;
    for (let iter = 0; iter <= 4; iter++) {
      const c = generateBezier(P, first, last, u, tan1, tan2);
      const m = maxError(P, first, last, c, u);
      if (m.error < err2) { out.push({ ...c, first, last }); return; }
      split = m.index;
      if (m.error >= tolerance || !reparameterize(P, first, last, u, c)) break;
      tolerance = m.error;
    }
    const center = norm(sub(P[split - 1], P[split + 1]), mul(tan2, 1));
    fitCubic(P, first, split, tan1, center, err2, out);
    fitCubic(P, split, last, mul(center, -1), tan2, err2, out);
  }

  function endTangent(P, from, to) {
    const step = to > from ? 1 : -1;
    const m = from + step * Math.min(4, Math.abs(to - from));
    return norm(sub(P[m], P[from]), norm(sub(P[to], P[from]), { x: step, y: 0 }));
  }

  function fitRange(P, first, last, tan1, err2) {
    if (last - first < 1) return [];
    const out = [];
    fitCubic(P, first, last, tan1 || endTangent(P, first, last), endTangent(P, last, first), err2, out);
    return out;
  }

  function sampleCurve(c, P, out, includeEnd, tEnd = 1) {
    const approx = (dist(c.p0, c.p1) + dist(c.p1, c.p2) + dist(c.p2, c.p3) + dist(c.p0, c.p3)) / 2;
    const n = Math.max(1, Math.ceil((approx * tEnd) / SPACING));
    for (let k = 0; k < n + (includeEnd ? 1 : 0); k++) {
      const t = (k / n) * tEnd, p = bez(c, t);
      const f = c.first + t * (c.last - c.first), i = Math.min(Math.floor(f), c.last - 1);
      const v = P[i].v + (P[i + 1].v - P[i].v) * (f - i);
      out.push({ x: p.x, y: p.y, v });
    }
  }

  class Fitter {
    constructor(s) {
      this.err2 = s.smoothing * s.smoothing;
      this.minLag = Math.max(MIN_FREEZE_LAG, s.smoothing * FREEZE_LAG_PER_PX);
      this.maxLag = Math.max(this.minLag, Math.min(MAX_FREEZE_LAG, s.smoothing * FAR_LAG_PER_PX));
      this.cornerTurn = s.cornerAngle >= 180 ? Infinity : (s.cornerAngle * Math.PI) / 180;
      this.res = [];
      this.sm = [];
      this.raw = null;
      this.carry = 0;
      this.turns = [];
      this.checked = 0;
      this.corners = [];
      this.pending = [];
      this.fitMark = 0;
      this.out = [];
      this.tailStart = 0;
      this.anchor = null;
      this.tan = null;
    }

    add(p) {
      const a = this.raw;
      this.raw = p;
      if (!a) { this.res.push({ x: p.x, y: p.y, v: p.v }); return; }
      const seg = dist(a, p);
      if (seg === 0) return;
      let d = SPACING - this.carry;
      for (; d <= seg; d += SPACING) {
        const t = d / seg;
        this.res.push({ x: a.x + (p.x - a.x) * t, y: a.y + (p.y - a.y) * t, v: a.v + (p.v - a.v) * t });
      }
      this.carry = seg - (d - SPACING);
      this.advance(false);
    }

    turn(i) {
      const P = this.res;
      if (i < K || i + K >= P.length) return 0;
      if (this.turns[i] === undefined) {
        const a = sub(P[i], P[i - K]), b = sub(P[i + K], P[i]);
        this.turns[i] = Math.abs(Math.atan2(a.x * b.y - a.y * b.x, dot(a, b)));
      }
      return this.turns[i];
    }

    isCorner(i) {
      const t = this.turn(i);
      if (t < this.cornerTurn) return false;
      const lo = Math.max(0, i - K), hi = Math.min(this.res.length - 1, i + K);
      for (let j = lo; j <= hi; j++) {
        const tj = this.turn(j);
        if (tj > t || (tj === t && j < i)) return false;
      }
      return true;
    }

    smoothedAt(i, hi) {
      const P = this.res, C = this.corners;
      let lo = 0, top = hi;
      for (let c = C.length - 1; c >= 0; c--) {
        if (C[c] <= i) { lo = C[c]; break; }
        top = C[c];
      }
      const reach = Math.min(PRE_RADIUS, i - lo, top - i);
      let sx = 0, sy = 0, sw = 0;
      for (let j = -reach; j <= reach; j++) {
        const q = P[i + j], w = PRE_WEIGHTS[Math.abs(j)];
        sx += q.x * w; sy += q.y * w; sw += w;
      }
      return { x: sx / sw, y: sy / sw, v: P[i].v };
    }

    advance(final) {
      const n = this.res.length;
      const cornerLimit = final || this.cornerTurn === Infinity ? n : n - 2 * K;
      while (this.checked < cornerLimit) {
        const i = this.checked++;
        if (this.isCorner(i)) { this.corners.push(i); this.pending.push(i); }
      }
      const smLimit = final ? n : Math.max(0, this.checked - PRE_RADIUS);
      while (this.sm.length < smLimit) this.sm.push(this.smoothedAt(this.sm.length, final ? n - 1 : Infinity));
      while (this.pending.length && this.pending[0] < this.sm.length) this.freezeTo(this.pending.shift(), true);
      if (!final && this.sm.length - this.fitMark >= REFIT_EVERY) {
        this.fitMark = this.sm.length;
        this.freezeTo(this.sm.length - 1, false);
      }
    }

    tailPoints(end, pointAt) {
      const pts = [];
      for (let i = this.tailStart; i <= end; i++) pts.push(pointAt(i));
      if (this.anchor && pts.length) pts[0] = { x: this.anchor.x, y: this.anchor.y, v: pts[0].v };
      return pts;
    }

    freezeTo(end, corner) {
      if (end <= this.tailStart) {
        if (corner) { this.tan = null; this.anchor = null; }
        return;
      }
      const P = this.tailPoints(end, (i) => this.sm[i]);
      const curves = fitRange(P, 0, P.length - 1, this.tan, this.err2);
      if (corner) {
        for (const c of curves) sampleCurve(c, P, this.out, false);
        this.tailStart = end;
        this.anchor = null;
        this.tan = null;
        return;
      }
      let f = P.length - 1, back = 0, turn = 0, heading = null;
      while (f > 0) {
        back += dist(P[f], P[f - 1]);
        if (f >= 4 && (P.length - 1 - f) % 4 === 0) {
          const h = Math.atan2(P[f].y - P[f - 4].y, P[f].x - P[f - 4].x);
          if (heading !== null) {
            let d = Math.abs(h - heading);
            if (d > Math.PI) d = 2 * Math.PI - d;
            turn += d;
          }
          heading = h;
        }
        f--;
        if (back >= this.maxLag || (back >= this.minLag && turn >= LOOKAHEAD_TURN)) break;
      }
      if (f <= 0) return;
      for (const c of curves) {
        if (c.last <= f) { sampleCurve(c, P, this.out, false); continue; }
        const t = (f - c.first) / (c.last - c.first);
        sampleCurve(c, P, this.out, false, t);
        this.anchor = bez(c, t);
        this.tan = norm(bezD1(c, t), this.tan);
        break;
      }
      this.tailStart += f;
    }

    current() {
      const n = this.res.length;
      const tail = this.tailPoints(n - 1, (i) => (i < this.sm.length ? this.sm[i] : this.smoothedAt(i, n - 1)));
      const end = this.raw, lastRes = tail[tail.length - 1];
      if (end && lastRes && dist(end, lastRes) > SPACING * 0.25) tail.push({ x: end.x, y: end.y, v: end.v });
      const pts = this.out.slice();
      const bounds = [0, ...this.pending.map((c) => c - this.tailStart).filter((c) => c > 0), tail.length - 1];
      for (let b = 0; b < bounds.length - 1; b++) {
        const curves = fitRange(tail, bounds[b], bounds[b + 1], b === 0 ? this.tan : null, this.err2);
        curves.forEach((c) => sampleCurve(c, tail, pts, false));
      }
      if (tail.length) pts.push(tail[tail.length - 1]);
      return pts;
    }

    finish() {
      const end = this.raw, lastRes = this.res[this.res.length - 1];
      if (end && dist(end, lastRes) > SPACING * 0.25) this.res.push({ x: end.x, y: end.y, v: end.v });
      this.advance(true);
      const last = this.sm.length - 1;
      this.freezeTo(last, true);
      this.out.push(this.sm[last]);
      return this.out;
    }
  }

  function taper(t) {
    return t >= 1 ? 1 : 0.2 + 0.8 * Math.sin((Math.max(0, t) * Math.PI) / 2);
  }

  function radii(pts, size, s) {
    const n = pts.length;
    const along = new Float32Array(n);
    for (let i = 1; i < n; i++) along[i] = along[i - 1] + dist(pts[i], pts[i - 1]);
    const total = along[n - 1];
    const tStart = Math.min(s.taperStart, total * 0.4);
    const tEnd = Math.min(s.taperEnd, total * 0.4);
    const taperSum = s.taperStart + s.taperEnd;
    const strength = taperSum > 0 ? Math.min(1, total / (2 * taperSum)) : 0;
    const base = size / 2;
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let k = 1 - s.thinning * Math.min(1, pts[i].v / SPEED_FOR_MAX_THIN);
      if (tStart > 0) k *= 1 - strength * (1 - taper(along[i] / tStart));
      if (tEnd > 0) k *= 1 - strength * (1 - taper((total - along[i]) / tEnd));
      r[i] = Math.max(MIN_RADIUS, base * k);
    }
    return r;
  }

  function keptPoints(pts, r, lo, hi, tolerance) {
    const keep = [lo];
    if (hi > lo) {
      const stack = [[lo, hi]], marked = new Uint8Array(hi - lo + 1);
      marked[hi - lo] = 1;
      while (stack.length) {
        const [a, b] = stack.pop(), A = pts[a], B = pts[b];
        const dx = B.x - A.x, dy = B.y - A.y, len2 = dx * dx + dy * dy;
        let worst = tolerance, at = -1;
        for (let i = a + 1; i < b; i++) {
          const t = len2 ? Math.max(0, Math.min(1, ((pts[i].x - A.x) * dx + (pts[i].y - A.y) * dy) / len2)) : 0;
          const e = Math.max(Math.hypot(A.x + dx * t - pts[i].x, A.y + dy * t - pts[i].y), Math.abs(r[a] + (r[b] - r[a]) * t - r[i]));
          if (e > worst) { worst = e; at = i; }
        }
        if (at >= 0) { marked[at - lo] = 1; stack.push([a, at], [at, b]); }
      }
      for (let i = lo + 1; i <= hi; i++) if (marked[i - lo]) keep.push(i);
    }
    return keep;
  }

  function outline(pts, size, s, from = 0, to = pts.length, tolerance = OUTLINE_TOLERANCE) {
    if (s.nibAngle !== undefined) return nibOutline(pts, size, s, from, to, tolerance);
    const path = new Path2D();
    if (pts.length < 2) {
      if (pts.length && from === 0) path.arc(pts[0].x, pts[0].y, size / 2, 0, Math.PI * 2);
      return path;
    }
    if (from >= to) return path;
    const r = radii(pts, size, s), idx = keptPoints(pts, r, Math.max(0, from - 1), to - 1, tolerance);
    for (const i of idx) {
      if (i < from) continue;
      path.moveTo(pts[i].x + r[i], pts[i].y);
      path.arc(pts[i].x, pts[i].y, r[i], 0, Math.PI * 2);
    }
    for (let k = 0; k < idx.length - 1; k++) {
      const i = idx[k], j = idx[k + 1], a = pts[i], b = pts[j];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      if (!len) continue;
      const nx = -dy / len, ny = dx / len;
      path.moveTo(a.x + nx * r[i], a.y + ny * r[i]);
      path.lineTo(a.x - nx * r[i], a.y - ny * r[i]);
      path.lineTo(b.x - nx * r[j], b.y - ny * r[j]);
      path.lineTo(b.x + nx * r[j], b.y + ny * r[j]);
    }
    return path;
  }

  function nibOutline(pts, size, s, from, to, tolerance) {
    const path = new Path2D();
    if (!pts.length || from >= to) return path;
    const half = size / 2, hair = Math.max(MIN_RADIUS, size * (s.nibEdge ?? NIB_HAIRLINE));
    const r = pts.length > 1 ? radii(pts, size, { ...s, taperStart: 0, taperEnd: 0 }) : [half];
    const a = (s.nibAngle * Math.PI) / 180, u = { x: Math.cos(a), y: -Math.sin(a) }, w = { x: -u.y, y: u.x };
    const nib = (p, len) => {
      const h = mul(u, len), t = mul(w, hair);
      return [add(add(p, h), t), add(sub(p, h), t), sub(sub(p, h), t), sub(add(p, h), t)];
    };
    const polygon = (pts) => {
      const hull = convexHull(pts);
      if (hull.length < 3) return;
      path.moveTo(hull[0].x, hull[0].y);
      for (let k = 1; k < hull.length; k++) path.lineTo(hull[k].x, hull[k].y);
    };
    const idx = keptPoints(pts, r, Math.max(0, from - 1), to - 1, tolerance);
    let prev = nib(pts[idx[0]], r[idx[0]]);
    if (from === 0) polygon(prev);
    for (const i of idx.slice(1)) {
      const next = nib(pts[i], r[i]);
      polygon([...prev, ...next]);
      prev = next;
    }
    return path;
  }

  function nibPath(paths, size, s) {
    const path = new Path2D(), look = { ...s, thinning: 0 };
    for (const { closed, pts } of paths) {
      const line = (closed ? [...pts, pts[0]] : pts).map((p) => ({ x: p.x, y: p.y, v: 0 }));
      path.addPath(nibOutline(line, size, look, 0, line.length, 0));
    }
    return path;
  }

  function convexHull(P) {
    const pts = [...P].sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [], upper = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (let k = pts.length - 1; k >= 0; k--) {
      const p = pts[k];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
  }

  function settledCount(pts, frozen, s) {
    const n = Math.min(frozen, pts.length - 1);
    if (n <= 0) return 0;
    if (s.nibAngle !== undefined || (!s.taperStart && !s.taperEnd)) return n;
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += dist(pts[i], pts[i - 1]);
    const needed = Math.max(s.taperStart / 0.4, s.taperEnd / 0.4, 2 * (s.taperStart + s.taperEnd));
    if (total < needed) return 0;
    const limit = total - s.taperEnd - SETTLE_MARGIN;
    let along = 0, k = 0;
    while (k < n && along <= limit) { k++; along += k < pts.length ? dist(pts[k], pts[k - 1]) : 0; }
    return k;
  }

  function points(raw, s) {
    if (!raw.length) return null;
    const fitter = new Fitter(s);
    for (const p of raw) fitter.add(p);
    return fitter.finish();
  }

  return { Fitter, points, outline, nibPath, settledCount, OUTLINE_TOLERANCE };
})();
