const Neaten = (() => {
  const DEG = Math.PI / 180;
  const SMOOTH = 0.06;
  const SMOOTH_MAX = 3;
  const MIN_STROKE = 0.35;
  const MAX_TILT = 15 * DEG;
  const ONE_LINE = 0.6;
  const MIN_WIDTH = 2;
  const WORD_GAP = 0.45;
  const MAX_LIFT = 0.35;

  function bounds(pts) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }

  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

  function letterHeight(strokes) {
    const sizes = strokes.map(bounds).map((b) => Math.max(b.h, b.w * 0.5));
    const big = Math.max(...sizes);
    return median(sizes.filter((s) => s > 0.15 * big)) || big || 1;
  }

  function smooth(pts, sigma) {
    const n = pts.length;
    if (n < 3 || sigma <= 0) return pts.map((p) => ({ x: p.x, y: p.y }));
    const s = [0];
    for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const reach = 3 * sigma;
    return pts.map((p, i) => {
      if (i === 0 || i === n - 1) return { x: p.x, y: p.y };
      const half = Math.min(reach, s[i], s[n - 1] - s[i]);
      let sx = 0, sy = 0, sw = 0;
      for (let j = i; j >= 0 && s[i] - s[j] <= half; j--) {
        const w = Math.exp(-((s[i] - s[j]) ** 2) / (2 * sigma * sigma));
        sx += pts[j].x * w; sy += pts[j].y * w; sw += w;
      }
      for (let j = i + 1; j < n && s[j] - s[i] <= half; j++) {
        const w = Math.exp(-((s[j] - s[i]) ** 2) / (2 * sigma * sigma));
        sx += pts[j].x * w; sy += pts[j].y * w; sw += w;
      }
      return { x: sx / sw, y: sy / sw };
    });
  }

  function fitLine(all) {
    const n = all.length;
    const mx = all.reduce((s, p) => s + p.x, 0) / n, my = all.reduce((s, p) => s + p.y, 0) / n;
    let sxx = 0, sxy = 0;
    for (const p of all) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); }
    const m = sxx ? sxy / sxx : 0;
    const spread = Math.sqrt(all.reduce((s, p) => s + (p.y - my - m * (p.x - mx)) ** 2, 0) / n);
    return { centre: { x: mx, y: my }, angle: Math.atan(m), spread };
  }

  function apply(strokes) {
    const H = letterHeight(strokes);
    const sigma = Math.min(SMOOTH * H, SMOOTH_MAX);
    let out = strokes.map((pts) => {
      const b = bounds(pts);
      return Math.max(b.w, b.h) < MIN_STROKE * H ? pts.map((p) => ({ x: p.x, y: p.y })) : smooth(pts, sigma);
    });

    const all = out.flat();
    const line = fitLine(all);
    const box = bounds(all);
    const oneLine = all.length > 2 && line.spread < ONE_LINE * H && box.w >= MIN_WIDTH * H && Math.abs(line.angle) <= MAX_TILT;
    if (!oneLine) return { strokes: out, levelled: false };

    const cs = Math.cos(-line.angle), sn = Math.sin(-line.angle), c = line.centre;
    out = out.map((pts) => pts.map((p) => ({
      x: c.x + (p.x - c.x) * cs - (p.y - c.y) * sn,
      y: c.y + (p.x - c.x) * sn + (p.y - c.y) * cs,
    })));

    const order = out.map((pts, i) => ({ i, b: bounds(pts) })).sort((a, b) => a.b.minX - b.b.minX);
    const words = [];
    for (const item of order) {
      const word = words[words.length - 1];
      if (word && item.b.minX <= word.maxX + WORD_GAP * H) { word.items.push(item.i); word.maxX = Math.max(word.maxX, item.b.maxX); }
      else words.push({ items: [item.i], maxX: item.b.maxX });
    }
    if (words.length > 1) {
      for (const word of words) {
        const middle = median(word.items.flatMap((i) => out[i].map((p) => p.y)));
        const lift = Math.max(-MAX_LIFT * H, Math.min(MAX_LIFT * H, c.y - middle));
        for (const i of word.items) out[i] = out[i].map((p) => ({ x: p.x, y: p.y + lift }));
      }
    }
    return { strokes: out, levelled: true };
  }

  return { apply };
})();
