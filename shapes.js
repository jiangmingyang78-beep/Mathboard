const Shapes = (() => {
  const DEG = Math.PI / 180;
  const RIGHT_ANGLE_SNAP = 6 * DEG;
  const AXIS_SNAP = 8 * DEG;
  const CIRCLE_RATIO = 0.8;
  const CORNER_TURN = 38 * DEG;
  const CORNER_CONTRAST = 25 * DEG;
  const SHARP_CORNER = 70 * DEG;
  const RECT_TOLERANCE = 32 * DEG;
  const CLOSE_GAP = 0.35;
  const RETRACE = 0.15;
  const ELLIPSE_FIT = 0.16;
  const POLYGON_FIT = 0.13;
  const POLYGON_BIAS = 1.3;
  const REST_JITTER = 6;
  const ARROW_SLOP = 0.08;

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function resample(P, step) {
    const out = [{ x: P[0].x, y: P[0].y }];
    let carry = 0;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i], seg = dist(a, b);
      if (!seg) continue;
      let d = step - carry;
      for (; d <= seg; d += step) out.push({ x: a.x + ((b.x - a.x) * d) / seg, y: a.y + ((b.y - a.y) * d) / seg });
      carry = seg - (d - step);
    }
    const last = P[P.length - 1];
    if (dist(last, out[out.length - 1]) > step / 4) out.push({ x: last.x, y: last.y });
    return out;
  }

  const pathLength = (P) => P.reduce((sum, p, i) => (i ? sum + dist(p, P[i - 1]) : 0), 0);

  function segDist(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
  }

  function simplify(P, eps) {
    const keep = new Uint8Array(P.length);
    keep[0] = keep[P.length - 1] = 1;
    const stack = [[0, P.length - 1]];
    while (stack.length) {
      const [lo, hi] = stack.pop();
      let max = -1, at = -1;
      for (let i = lo + 1; i < hi; i++) {
        const d = segDist(P[i], P[lo], P[hi]);
        if (d > max) { max = d; at = i; }
      }
      if (max > eps) { keep[at] = 1; stack.push([lo, at], [at, hi]); }
    }
    return P.filter((_, i) => keep[i]);
  }

  const rotate = (v, a) => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });

  function snapDirection(a, b) {
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const nearest = Math.round(ang / (90 * DEG)) * 90 * DEG;
    if (Math.abs(ang - nearest) > RIGHT_ANGLE_SNAP) return b;
    const len = dist(a, b);
    return { x: a.x + len * Math.cos(nearest), y: a.y + len * Math.sin(nearest) };
  }

  function line(P, L) {
    const a = P[0], b = P[P.length - 1], chord = dist(a, b);
    if (chord < 0.85 * L) return null;
    const maxDev = Math.max(...P.map((p) => segDist(p, a, b)));
    if (maxDev > Math.max(4, 0.08 * chord)) return null;
    return segment('line', a, b);
  }

  function segment(name, a, b, square = true) {
    const tip = square ? snapDirection(a, b) : b;
    if (name === 'line') return { name, paths: [{ closed: false, pts: [a, tip] }] };
    const shaft = dist(a, tip);
    if (shaft < 1) return { name, paths: [{ closed: false, pts: [a, tip] }] };
    const len = Math.min(26, Math.max(10, 0.18 * shaft));
    const u = { x: (a.x - tip.x) / shaft, y: (a.y - tip.y) / shaft };
    const barb = (ang) => { const r = rotate(u, ang); return { x: tip.x + r.x * len, y: tip.y + r.y * len }; };
    return {
      name,
      paths: [{ closed: false, pts: [a, tip] }, { closed: false, pts: [barb(28 * DEG), tip, barb(-28 * DEG)] }],
    };
  }

  function arrow(P, L, diag) {
    const V = simplify(P, Math.max(3, ARROW_SLOP * diag));
    if (V.length < 3) return null;
    const A = V[0], B = V[1], shaft = dist(A, B);
    if (shaft < 30 || shaft < 0.5 * L) return null;
    const head = V.slice(2);
    if (head.some((h) => dist(h, B) > 0.5 * shaft)) return null;
    const back = { x: A.x - B.x, y: A.y - B.y };
    const pointsBack = head.some((h) => (h.x - B.x) * back.x + (h.y - B.y) * back.y > 0 && dist(h, B) > 0.08 * shaft);
    if (!pointsBack) return null;
    return segment('arrow', A, B);
  }

  function turns(P) {
    const n = P.length, k = Math.max(3, Math.round(n * 0.05));
    const at = (i) => P[((i % n) + n) % n];
    const turn = P.map((p, i) => {
      const a = at(i - k), c = at(i + k);
      let t = Math.abs(Math.atan2(c.y - p.y, c.x - p.x) - Math.atan2(p.y - a.y, p.x - a.x));
      return t > Math.PI ? 2 * Math.PI - t : t;
    });
    return { turn, k, typical: [...turn].sort((a, b) => a - b)[n >> 1] };
  }

  function hasSharpCorner(P) {
    const { turn, k, typical } = turns(P);
    for (let i = k; i < P.length - k; i++) if (turn[i] - typical >= SHARP_CORNER) return true;
    return false;
  }

  function polygonCorners(P) {
    const n = P.length;
    const { turn, k, typical } = turns(P);
    if (n < 4 * k) return null;
    const at = (i) => P[((i % n) + n) % n];
    const peaks = [];
    for (let i = 0; i < n; i++) {
      if (turn[i] < CORNER_TURN || turn[i] - typical < CORNER_CONTRAST) continue;
      let isMax = true;
      for (let j = -k; j <= k && isMax; j++) {
        const o = ((i + j) % n + n) % n;
        if (turn[o] > turn[i] || (turn[o] === turn[i] && o < i)) isMax = false;
      }
      if (isMax) peaks.push(i);
    }
    if (peaks.length < 3 || peaks.length > 6) return null;
    const sides = peaks.map((from, s) => {
      const to = peaks[(s + 1) % peaks.length], len = (to - from + n) % n, trim = Math.floor(len * 0.2);
      const pts = [];
      for (let i = trim; i <= len - trim; i++) pts.push(at(from + i));
      return fitLine(pts);
    });
    return peaks.map((i, s) => intersect(sides[(s + peaks.length - 1) % peaks.length], sides[s]) || at(i));
  }

  function fitLine(pts) {
    const n = pts.length, c = { x: 0, y: 0 };
    for (const p of pts) { c.x += p.x / n; c.y += p.y / n; }
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of pts) { const dx = p.x - c.x, dy = p.y - c.y; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { c, d: { x: Math.cos(th), y: Math.sin(th) } };
  }

  function intersect(l1, l2) {
    const den = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
    if (Math.abs(den) < 0.2) return null;
    const t = ((l2.c.x - l1.c.x) * l2.d.y - (l2.c.y - l1.c.y) * l2.d.x) / den;
    return { x: l1.c.x + l1.d.x * t, y: l1.c.y + l1.d.y * t };
  }

  function closeLoop(P, L, diag) {
    const cum = [0];
    for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + dist(P[i], P[i - 1]));
    const touch = Math.max(8, 0.04 * diag);
    let best = dist(P[0], P[P.length - 1]), from = 0, to = P.length - 1;
    for (let j = 0; j < P.length && cum[j] <= 0.35 * L; j++) {
      for (let i = P.length - 1; i > j && cum[i] >= 0.55 * L; i--) {
        const d = dist(P[i], P[j]);
        if (d <= touch && d < best) { best = d; from = j; to = i; }
      }
    }
    const loop = P.slice(from, to + 1), loopLen = cum[to] - cum[from];
    if (best > Math.max(16, CLOSE_GAP * loopLen) || loopLen < 1.7 * diag * 0.9) return null;
    const reach = Math.max(12, RETRACE * diag);
    for (const p of [...P.slice(0, from), ...P.slice(to + 1)]) {
      if (!loop.some((q) => dist(p, q) <= reach)) return null;
    }
    const ring = resample([...loop, loop[0]], 6).slice(0, -1), q = ring.length;
    let total = 0;
    for (let i = 0; i < q; i++) {
      const a = ring[(i + q - 2) % q], m = ring[(i + q - 1) % q], c = ring[i];
      let t = Math.atan2(c.y - m.y, c.x - m.x) - Math.atan2(m.y - a.y, m.x - a.x);
      if (t > Math.PI) t -= 2 * Math.PI; else if (t < -Math.PI) t += 2 * Math.PI;
      total += t;
    }
    if (Math.abs(total) < 1.5 * Math.PI) return null;
    return loop;
  }

  function polygonError(P, ring) {
    let sum = 0;
    for (const p of P) {
      let m = Infinity;
      for (let i = 0; i < ring.length; i++) m = Math.min(m, segDist(p, ring[i], ring[(i + 1) % ring.length]));
      sum += m;
    }
    return sum / P.length;
  }

  function interiorTurns(ring) {
    return ring.map((p, i) => {
      const prev = ring[(i + ring.length - 1) % ring.length], next = ring[(i + 1) % ring.length];
      let turn = Math.abs(Math.atan2(next.y - p.y, next.x - p.x) - Math.atan2(p.y - prev.y, p.x - prev.x));
      return turn > Math.PI ? 2 * Math.PI - turn : turn;
    });
  }

  function polygonShape(ring) {
    if (ring.length === 4 && interiorTurns(ring).every((t) => Math.abs(t - 90 * DEG) < RECT_TOLERANCE)) {
      let sx = 0, sy = 0;
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % 4], a = 4 * Math.atan2(q.y - p.y, q.x - p.x);
        sx += Math.cos(a); sy += Math.sin(a);
      });
      let theta = Math.atan2(sy, sx) / 4;
      if (Math.abs(theta) < AXIS_SNAP) theta = 0;
      const u = { x: Math.cos(theta), y: Math.sin(theta) }, v = { x: -u.y, y: u.x };
      const us = ring.map((p) => p.x * u.x + p.y * u.y), vs = ring.map((p) => p.x * v.x + p.y * v.y);
      const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
      const at = (a, b) => ({ x: a * u.x + b * v.x, y: a * u.y + b * v.y });
      return { name: 'rectangle', paths: [{ closed: true, pts: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)] }] };
    }
    return { name: ring.length === 3 ? 'triangle' : 'polygon', paths: [{ closed: true, pts: ring }] };
  }

  function ellipseShape(c, a, b, theta) {
    if (b / a > CIRCLE_RATIO) a = b = (a + b) / 2;
    const quarter = 90 * DEG, nearest = Math.round(theta / quarter) * quarter;
    if (Math.abs(theta - nearest) < AXIS_SNAP) theta = nearest;
    const pts = [];
    for (let i = 0; i < 72; i++) {
      const t = (i / 72) * 2 * Math.PI, r = rotate({ x: a * Math.cos(t), y: b * Math.sin(t) }, theta);
      pts.push({ x: c.x + r.x, y: c.y + r.y });
    }
    return { name: a === b ? 'circle' : 'ellipse', paths: [{ closed: true, pts }] };
  }

  function momentEllipse(P) {
    const n = P.length;
    const c = { x: P.reduce((s, p) => s + p.x, 0) / n, y: P.reduce((s, p) => s + p.y, 0) / n };
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of P) { const dx = p.x - c.x, dy = p.y - c.y; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    sxx /= n; syy /= n; sxy /= n;
    const mid = (sxx + syy) / 2, spread = Math.hypot((sxx - syy) / 2, sxy);
    return { c, a: Math.sqrt(2 * (mid + spread)), b: Math.sqrt(2 * Math.max(1e-6, mid - spread)), theta: 0.5 * Math.atan2(2 * sxy, sxx - syy) };
  }

  function conicEllipse(P) {
    const n = P.length;
    const m = { x: P.reduce((s, p) => s + p.x, 0) / n, y: P.reduce((s, p) => s + p.y, 0) / n };
    const k = Math.sqrt(P.reduce((s, p) => s + (p.x - m.x) ** 2 + (p.y - m.y) ** 2, 0) / n) || 1;
    const M = Array.from({ length: 5 }, () => new Array(6).fill(0));
    for (const p of P) {
      const x = (p.x - m.x) / k, y = (p.y - m.y) / k, row = [x * x, x * y, y * y, x, y];
      for (let i = 0; i < 5; i++) { for (let j = 0; j < 5; j++) M[i][j] += row[i] * row[j]; M[i][5] += row[i]; }
    }
    for (let i = 0; i < 5; i++) {
      let piv = i;
      for (let r = i + 1; r < 5; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
      [M[i], M[piv]] = [M[piv], M[i]];
      if (Math.abs(M[i][i]) < 1e-12) return null;
      for (let r = 0; r < 5; r++) {
        if (r === i) continue;
        const f = M[r][i] / M[i][i];
        for (let c = i; c < 6; c++) M[r][c] -= f * M[i][c];
      }
    }
    const [A, B, C, D, E] = M.map((row, i) => row[5] / row[i]);
    const det = 4 * A * C - B * B;
    if (det <= 0) return null;
    const x0 = (B * E - 2 * C * D) / det, y0 = (B * D - 2 * A * E) / det;
    const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 - 1;
    let theta = 0.5 * Math.atan2(B, A - C);
    const cs = Math.cos(theta), sn = Math.sin(theta);
    const Au = A * cs * cs + B * cs * sn + C * sn * sn, Cv = A * sn * sn - B * cs * sn + C * cs * cs;
    if (-F0 / Au <= 0 || -F0 / Cv <= 0) return null;
    let a = Math.sqrt(-F0 / Au) * k, b = Math.sqrt(-F0 / Cv) * k;
    if (b > a) { [a, b] = [b, a]; theta += Math.PI / 2; }
    return { c: { x: m.x + x0 * k, y: m.y + y0 * k }, a, b, theta };
  }

  function ellipseError(P, e) {
    let err = 0, meanR = 0;
    const cs = Math.cos(e.theta), sn = Math.sin(e.theta);
    for (const p of P) {
      const dx = p.x - e.c.x, dy = p.y - e.c.y;
      const u = dx * cs + dy * sn, v = -dx * sn + dy * cs;
      const r = Math.hypot(u, v), rho = Math.hypot(u / e.a, v / e.b) || 1;
      err += Math.abs(r - r / rho);
      meanR += r;
    }
    return meanR ? err / meanR : Infinity;
  }

  function closedShape(P) {
    const n = P.length;
    const c = { x: P.reduce((s, p) => s + p.x, 0) / n, y: P.reduce((s, p) => s + p.y, 0) / n };
    const meanR = P.reduce((s, p) => s + dist(p, c), 0) / n;
    let ell = null, ellErr = Infinity;
    for (const e of hasSharpCorner(P) ? [] : [momentEllipse(P), conicEllipse(P)]) {
      if (!e || e.a > 1.5 * meanR + 1) continue;
      const err = ellipseError(P, e);
      if (err < ellErr) { ell = e; ellErr = err; }
    }

    const ring = polygonCorners(P);
    const polyErr = ring ? polygonError(P, ring) / meanR : Infinity;
    const ellipseFits = ellErr < ELLIPSE_FIT, polygonFits = polyErr < POLYGON_FIT;
    if (polygonFits && (!ellipseFits || polyErr < POLYGON_BIAS * ellErr)) return polygonShape(ring);
    if (ellipseFits) return ellipseShape(ell.c, ell.a, ell.b, ell.theta);
    return null;
  }

  const HULL_TRIANGLE = 0.8;
  const HULL_RECT = 0.87;
  const HULL_ELLIPSE = [0.68, 0.87];
  const HULL_ROUND = 15;
  const HULL_ON_EDGE = 0.9;
  const HULL_TRACED = 0.85;

  function convexHull(P) {
    const pts = [...P].sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [], upper = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
  }

  const area = (H) => Math.abs(H.reduce((s, p, i) => { const q = H[(i + 1) % H.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

  function minRect(H) {
    let best = null;
    for (let i = 0; i < H.length; i++) {
      const p = H[i], q = H[(i + 1) % H.length], len = dist(p, q);
      if (!len) continue;
      const u = { x: (q.x - p.x) / len, y: (q.y - p.y) / len }, v = { x: -u.y, y: u.x };
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const h of H) {
        const a = h.x * u.x + h.y * u.y, b = h.x * v.x + h.y * v.y;
        u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
      }
      const A = (u1 - u0) * (v1 - v0);
      if (!best || A < best.A) best = { A, u, v, u0, u1, v0, v1 };
    }
    return best;
  }

  function largestTriangle(H) {
    let best = { A: 0, t: null };
    for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) for (let k = j + 1; k < H.length; k++) {
      const A = area([H[i], H[j], H[k]]);
      if (A > best.A) best = { A, t: [H[i], H[j], H[k]] };
    }
    return best;
  }

  function comesRound(P, L, diag) {
    if (L < 2 * diag) return false;
    if (dist(P[0], P[P.length - 1]) <= 0.45 * diag) return true;
    const near = Math.max(12, 0.12 * diag);
    const cum = [0];
    for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + dist(P[i], P[i - 1]));
    const end = P[P.length - 1], start = P[0];
    const endBack = P.some((p, i) => cum[i] < 0.7 * L && dist(p, end) <= near);
    const startBack = P.some((p, i) => cum[i] > 0.3 * L && dist(p, start) <= near);
    return endBack || startBack;
  }

  function refitSides(P, V) {
    const n = V.length;
    const sidePts = V.map(() => []);
    for (const p of P) {
      let best = -1, bd = Infinity, bt = 0;
      for (let s = 0; s < n; s++) {
        const a = V[s], b = V[(s + 1) % n], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
        const d = segDist(p, a, b);
        if (d < bd) { bd = d; best = s; bt = t; }
      }
      if (bt > 0.15 && bt < 0.85) sidePts[best].push(p);
    }
    if (sidePts.some((pts) => pts.length < 4)) return V;
    const lines = sidePts.map(fitLine);
    const out = V.map((v, s) => intersect(lines[(s + n - 1) % n], lines[s]));
    return out.every(Boolean) ? out : V;
  }

  function hullShape(P, L, diag) {
    if (!comesRound(P, L, diag)) return null;
    const H = simplify([...convexHull(P), convexHull(P)[0]], Math.max(1.5, 0.01 * diag)).slice(0, -1);
    if (H.length < 3) return null;
    const Ach = area(H);
    const Pch = H.reduce((s, p, i) => s + dist(p, H[(i + 1) % H.length]), 0);
    if (!Ach || (Pch * Pch) / Ach > 30) return null;
    const near = Math.max(10, 0.1 * diag);
    const onEdge = P.filter((p) => H.some((h, i) => segDist(p, h, H[(i + 1) % H.length]) <= near)).length;
    if (onEdge < HULL_ON_EDGE * P.length) return null;
    const ring = resample([...H, H[0]], Math.max(3, diag / 60));
    const close = Math.max(4, 0.06 * diag);
    const traced = ring.filter((q) => P.some((p) => dist(p, q) <= close)).length;
    if (traced < HULL_TRACED * ring.length) return null;
    const rect = minRect(H), tri = largestTriangle(H);
    const fillsRect = Ach / rect.A, fillsTri = tri.A / Ach, round = (Pch * Pch) / Ach;
    if (fillsTri >= HULL_TRIANGLE) {
      return { name: 'triangle', paths: [{ closed: true, pts: refitSides(P, tri.t) }] };
    }
    if (fillsRect >= HULL_RECT) {
      const at = (a, b) => ({ x: a * rect.u.x + b * rect.v.x, y: a * rect.u.y + b * rect.v.y });
      const corners = [at(rect.u0, rect.v0), at(rect.u1, rect.v0), at(rect.u1, rect.v1), at(rect.u0, rect.v1)];
      return polygonShape(refitSides(P, corners));
    }
    if (fillsRect >= HULL_ELLIPSE[0] && fillsRect < HULL_ELLIPSE[1] && round <= HULL_ROUND) {
      const e = momentEllipse(P);
      return ellipseShape(e.c, e.a, e.b, e.theta);
    }
    return null;
  }

  function recognize(points) {
    if (points.length < 2) return null;
    const rest = points[points.length - 1];
    let last = points.length - 1;
    while (last > 0 && dist(points[last - 1], rest) <= REST_JITTER) last--;
    points = [...points.slice(0, last), rest];
    const P = resample(points, 2);
    if (P.length < 6) return null;
    const L = pathLength(P);
    const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
    const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (L < 24 || diag < 12) return null;
    const loop = closeLoop(P, L, diag);
    const precise = loop && closedShape(loop);
    if (precise && precise.name !== 'polygon') return precise;
    return line(P, L) || arrow(P, L, diag) || hullShape(P, L, diag) || precise || null;
  }

  return { recognize, segment };
})();
