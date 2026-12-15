export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const surname = n => esc(String(n).split(' ').slice(-1)[0]);
export const pct = v => `${Math.max(0, Math.min(100, v)).toFixed(0)}%`;
export function roundDate(season, round) {
  const d = new Date(2025 + season, 7, 9 + round * 7 + (round >= 19 ? 7 : 0));
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
// Match rating colour: 8.0+ excellent (solid green), 7.0-7.9 good (light green), 6.0-6.9 average (grey),
// 5.0-5.9 poor (light orange), under 5.0 very poor (solid red).
export const ratingCls = r => (r == null ? '' : r >= 8 ? 'r8' : r >= 7 ? 'r7' : r >= 6 ? '' : r >= 5 ? 'r5' : 'r4');
