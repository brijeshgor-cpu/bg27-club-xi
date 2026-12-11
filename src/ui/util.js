export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const surname = n => esc(String(n).split(' ').slice(-1)[0]);
export const pct = v => `${Math.max(0, Math.min(100, v)).toFixed(0)}%`;
export function roundDate(season, round) {
  const d = new Date(2025 + season, 7, 9 + round * 7 + (round >= 19 ? 7 : 0));
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
export const ratingCls = r => (r == null ? '' : r >= 7.5 ? 'hi' : r < 6 ? 'lo' : '');
