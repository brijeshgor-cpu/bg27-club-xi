// Fixtures, tables and zones.
export function roundRobin(ids, rng) {
  const t = rng.shuffle([...ids]), n = t.length, rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const fx = [];
    for (let i = 0; i < n / 2; i++) {
      const a = t[i], b = t[n - 1 - i];
      fx.push((r + i) % 2 === 0 ? { h: a, a: b } : { h: b, a: a });
    }
    rounds.push(fx);
    t.splice(1, 0, t.pop());
  }
  const second = rounds.map(r => r.map(f => ({ h: f.a, a: f.h })));
  return [...rounds, ...second];
}

/** The league table. `ded` maps club id → points deducted (finance F5: administration). */
export function table(clubIds, rounds, ded = null) {
  const rows = new Map(clubIds.map(id => [id, { id, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] }]));
  for (const r of rounds) for (const f of r) {
    if (f.hg == null) continue;
    const h = rows.get(f.h), a = rows.get(f.a);
    if (!h || !a) continue;
    h.p++; a.p++; h.gf += f.hg; h.ga += f.ag; a.gf += f.ag; a.ga += f.hg;
    if (f.hg > f.ag) { h.w++; a.l++; h.pts += 3; h.form.push('W'); a.form.push('L'); }
    else if (f.hg < f.ag) { a.w++; h.l++; a.pts += 3; h.form.push('L'); a.form.push('W'); }
    else { h.d++; a.d++; h.pts++; a.pts++; h.form.push('D'); a.form.push('D'); }
  }
  if (ded) for (const [id, n] of Object.entries(ded)) { const r = rows.get(id); if (r) { r.pts -= n; r.ded = n; } }
  return [...rows.values()].map(r => ({ ...r, gd: r.gf - r.ga, form: r.form.slice(-5) }))
    .sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.id.localeCompare(y.id));
}

/** Zone for a 1-based position in division d (0 = top). */
export function zone(d, pos) {
  if (d === 0) return pos === 1 ? 'champion' : pos >= 18 ? 'relegation' : null;
  if (pos <= 2) return 'promotion';
  if (pos <= 6) return 'playoff';
  if (pos >= 18 && d < 3) return 'relegation';
  return null;
}
export const LEAGUE_ROUNDS = 38, PLAYOFF_SEMI = 38, PLAYOFF_FINAL = 39, SEASON_END = 40;
