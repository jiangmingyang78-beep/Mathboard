const Lines = (() => {
  const GAP = 0.18;
  const BAR = 0.25;
  const BAR_LEN = 0.6;
  const MIN_STROKES = 3, MIN_WIDTH = 1.5;

  function split(items) {
    if (items.length < 2) return [items.map((_, i) => i)];
    const extent = (b) => Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const sizes = items.map(extent).sort((a, b) => a - b);
    const letter = Math.max(sizes[Math.floor(sizes.length / 2)], 1e-6);
    const isBar = (b) => b.maxY - b.minY < BAR * (b.maxX - b.minX) && b.maxX - b.minX > BAR_LEN * letter;

    const order = items.map((b, i) => i).filter((i) => !isBar(items[i])).sort((a, b) => items[a].minY - items[b].minY);
    if (!order.length) return [items.map((_, i) => i)];
    const bands = [];
    for (const i of order) {
      const b = items[i], last = bands.at(-1);
      if (last && b.minY <= last.maxY + GAP * letter) {
        last.ids.push(i);
        last.maxY = Math.max(last.maxY, b.maxY);
        last.minX = Math.min(last.minX, b.minX);
        last.maxX = Math.max(last.maxX, b.maxX);
      } else {
        bands.push({ ids: [i], minY: b.minY, maxY: b.maxY, minX: b.minX, maxX: b.maxX });
      }
    }

    const bars = items.map((b, i) => i).filter((i) => isBar(items[i])).sort((a, b) => items[a].minY - items[b].minY);
    for (const i of bars) {
      const b = items[i], y = (b.minY + b.maxY) / 2;
      const inside = bands.find((band) => y >= band.minY - GAP * letter && y <= band.maxY + GAP * letter && overlapsX(band, b));
      const above = bands.filter((band) => band.maxY <= y).at(-1);
      const below = bands.find((band) => band.minY >= y);
      const spans = (band) => band && overlapsX(band, b) && Math.abs(((band.minY + band.maxY) / 2) - y) < 3 * letter;
      const twin = bars.some((j) => j !== i && Math.abs((items[j].minY + items[j].maxY) / 2 - y) < 0.6 * letter
        && Math.min(items[j].maxX, b.maxX) - Math.max(items[j].minX, b.minX) > 0.5 * (b.maxX - b.minX));
      const long = b.maxX - b.minX >= 1.2 * letter;
      const nearAbove = !!above && b.minY - above.maxY <= letter && spans(above);
      const nearBelow = !!below && below.minY - b.maxY <= letter && spans(below);
      const ownRow = !inside || inside === above || inside === below;
      if (nearAbove && (nearBelow ? ownRow || (long && !twin) : !!inside && inside !== above && long && !twin)) {
        for (const other of [nearBelow ? below : null, inside]) {
          if (!other || other === above || !bands.includes(other)) continue;
          above.ids.push(...other.ids);
          above.minY = Math.min(above.minY, other.minY);
          above.maxY = Math.max(above.maxY, other.maxY);
          above.minX = Math.min(above.minX, other.minX);
          above.maxX = Math.max(above.maxX, other.maxX);
          bands.splice(bands.indexOf(other), 1);
        }
        above.ids.push(i);
        above.minX = Math.min(above.minX, b.minX);
        above.maxX = Math.max(above.maxX, b.maxX);
      } else {
        const host = inside || nearest(bands, y);
        host.ids.push(i);
        host.minY = Math.min(host.minY, b.minY);
        host.maxY = Math.max(host.maxY, b.maxY);
        host.minX = Math.min(host.minX, b.minX);
        host.maxX = Math.max(host.maxX, b.maxX);
      }
    }
    bands.sort((a, b) => a.minY - b.minY);
    const lines = [];
    for (const band of bands) {
      const last = lines.at(-1);
      if (last && band.minY <= last.maxY + GAP * letter * 0.5) {
        last.ids.push(...band.ids);
        last.maxY = Math.max(last.maxY, band.maxY);
      } else lines.push({ ...band, ids: [...band.ids] });
    }
    for (let k = 0; lines.length > 1 && k < lines.length;) {
      const l = lines[k];
      if (l.ids.length >= MIN_STROKES && l.maxX - l.minX >= MIN_WIDTH * letter) { k++; continue; }
      const up = lines[k - 1], down = lines[k + 1];
      const into = !down || (up && l.minY - up.maxY <= down.minY - l.maxY) ? up : down;
      into.ids.push(...l.ids);
      into.minY = Math.min(into.minY, l.minY); into.maxY = Math.max(into.maxY, l.maxY);
      into.minX = Math.min(into.minX, l.minX); into.maxX = Math.max(into.maxX, l.maxX);
      lines.splice(k, 1);
      k = 0;
    }
    return lines.map((l) => l.ids.sort((a, b) => a - b));
  }

  function overlapsX(a, b) {
    const w = Math.min(a.maxX - a.minX, b.maxX - b.minX);
    return Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > -0.1 * Math.max(w, 1e-6);
  }
  function nearest(bands, y) {
    let best = bands[0], d = Infinity;
    for (const band of bands) {
      const dist = y < band.minY ? band.minY - y : y > band.maxY ? y - band.maxY : 0;
      if (dist < d) { d = dist; best = band; }
    }
    return best;
  }

  return { split };
})();

if (typeof module === 'object') module.exports = Lines;
