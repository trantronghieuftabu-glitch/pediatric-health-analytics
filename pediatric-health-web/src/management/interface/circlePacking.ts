export interface PackedCircle { id: string; value: number; x: number; y: number; r: number }

/** Deterministic tangent-circle packing. One scale preserves area ratios exactly. */
export function packCircles(values: { id: string; value: number }[], width = 600, height = 440): PackedCircle[] {
  const source = values.filter(v => Number.isFinite(v.value) && v.value > 0)
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
  if (!source.length) return [];
  const placed: PackedCircle[] = [], gap = 0.035;
  for (const item of source) {
    const r = Math.sqrt(item.value / source[0].value);
    if (!placed.length) { placed.push({ ...item, x: 0, y: 0, r }); continue; }
    let best = { x: Math.max(...placed.map(c => c.x + c.r)) + r + gap, y: 0 }, score = Infinity;
    const consider = (x: number, y: number) => {
      const extent = Math.hypot(x, y) + r;
      if (extent >= score) return;
      if (placed.some(c => (x - c.x) ** 2 + (y - c.y) ** 2 < (r + c.r + gap - 1e-8) ** 2)) return;
      best = { x, y }; score = extent;
    };
    for (let i = 0; i < placed.length; i++) {
      const a = placed[i], ar = a.r + r + gap;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) consider(a.x + dx * ar, a.y + dy * ar);
      for (let j = i + 1; j < placed.length; j++) {
        const b = placed[j], br = b.r + r + gap, dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (!d || d > ar + br || d < Math.abs(ar - br)) continue;
        const along = (ar * ar - br * br + d * d) / (2 * d), perpendicular = Math.sqrt(Math.max(0, ar * ar - along * along));
        const x = a.x + along * dx / d, y = a.y + along * dy / d;
        consider(x - perpendicular * dy / d, y + perpendicular * dx / d);
        consider(x + perpendicular * dy / d, y - perpendicular * dx / d);
      }
    }
    placed.push({ ...item, ...best, r });
  }
  const left = Math.min(...placed.map(c => c.x - c.r)), right = Math.max(...placed.map(c => c.x + c.r));
  const top = Math.min(...placed.map(c => c.y - c.r)), bottom = Math.max(...placed.map(c => c.y + c.r));
  const scale = Math.min((width - 20) / (right - left), (height - 20) / (bottom - top));
  return placed.map(c => ({ ...c, x: width / 2 + (c.x - (left + right) / 2) * scale,
    y: height / 2 + (c.y - (top + bottom) / 2) * scale, r: c.r * scale }));
}
