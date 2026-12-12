// Real-world calibration targets from football-data.co.uk season files (English divisions E0..E3).
// Usage: node tools/benchmarks.mjs <dir with E{0..3}_{season}.csv> > data/benchmarks.json
// Developer only. Every figure is a per-division mean over the seasons given, with a 95% interval
// across matches (proportions) or across match values (means).
import { readFileSync, readdirSync } from 'fs';
const dir = process.argv[2];
const parse = f => { const [h, ...rows] = readFileSync(f, 'latin1').trim().split(/\r?\n/); const k = h.split(','); return rows.map(r => { const v = r.split(','); return Object.fromEntries(k.map((x, i) => [x, v[i]])); }).filter(r => r.FTHG !== '' && r.FTHG != null); };
const mean = a => a.reduce((t, x) => t + x, 0) / a.length;
const ci = a => { const m = mean(a), sd = Math.sqrt(a.reduce((t, x) => t + (x - m) ** 2, 0) / (a.length - 1)); return [+m.toFixed(3), +(1.96 * sd / Math.sqrt(a.length)).toFixed(3)]; };
const NAMES = ['Premier League', 'Championship', 'League One', 'League Two'];
const out = { source: 'football-data.co.uk', seasons: [], divisions: {} };
for (let d = 0; d < 4; d++) {
  const files = readdirSync(dir).filter(f => f.startsWith(`E${d}_`)).sort();
  const M = files.flatMap(f => parse(`${dir}/${f}`).map(r => ({ ...r, season: f.slice(3, 7) })));
  if (d === 0) out.seasons = files.map(f => f.slice(3, 7));
  const n = x => +x, has = k => M.filter(r => r[k] !== '' && r[k] != null);
  const g = M.map(r => n(r.FTHG) + n(r.FTAG));
  const per = (k1, k2) => has(k1).map(r => n(r[k1]) + n(r[k2]));
  const team = (k1, k2) => has(k1).flatMap(r => [n(r[k1]), n(r[k2])]);
  const fav = M.filter(r => r.AvgH && r.AvgA).map(r => { const h = n(r.AvgH) < n(r.AvgA); return { favWin: h ? r.FTR === 'H' : r.FTR === 'A', favLose: h ? r.FTR === 'A' : r.FTR === 'H', strong: Math.min(n(r.AvgH), n(r.AvgA)) < 1.6 }; });
  // league tables per season: points of champion, last, spread
  const seasons = {}; for (const r of M) { const s = seasons[r.season] ||= {}; const pts = (t, p) => (s[t] = (s[t] || 0) + p); const r3 = r.FTR; pts(r.HomeTeam, r3 === 'H' ? 3 : r3 === 'D' ? 1 : 0); pts(r.AwayTeam, r3 === 'A' ? 3 : r3 === 'D' ? 1 : 0); }
  const tables = Object.values(seasons).map(s => Object.values(s).sort((a, b) => b - a));
  const ppgSd = tables.map(t => { const games = (t.length - 1) * 2, p = t.map(x => x / games), m = mean(p); return Math.sqrt(mean(p.map(x => (x - m) ** 2))); });
  const fhShare = M.filter(r => r.HTHG !== '').map(r => n(r.HTHG) + n(r.HTAG)), all = M.filter(r => r.HTHG !== '').map(r => n(r.FTHG) + n(r.FTAG));
  out.divisions[d] = {
    name: NAMES[d], matches: M.length,
    goalsPerMatch: ci(g), homeWin: ci(M.map(r => +(r.FTR === 'H'))), draw: ci(M.map(r => +(r.FTR === 'D'))), awayWin: ci(M.map(r => +(r.FTR === 'A'))),
    nilNil: ci(M.map(r => +(r.FTHG === '0' && r.FTAG === '0'))), btts: ci(M.map(r => +(n(r.FTHG) > 0 && n(r.FTAG) > 0))), over25: ci(g.map(x => +(x > 2.5))),
    cleanSheetPerTeam: ci(M.flatMap(r => [+(r.FTAG === '0'), +(r.FTHG === '0')])),
    homeGoals: ci(M.map(r => n(r.FTHG))), awayGoals: ci(M.map(r => n(r.FTAG))),
    shotsPerTeam: ci(team('HS', 'AS')), onTargetPerTeam: ci(team('HST', 'AST')), onTargetShare: +(mean(team('HST', 'AST')) / mean(team('HS', 'AS'))).toFixed(3),
    goalsPerShot: +(mean(g) / mean(per('HS', 'AS'))).toFixed(3), goalsPerOnTarget: +(mean(g) / mean(per('HST', 'AST'))).toFixed(3),
    cornersPerMatch: ci(per('HC', 'AC')), foulsPerMatch: ci(per('HF', 'AF')), yellowsPerMatch: ci(per('HY', 'AY')), redsPerMatch: ci(per('HR', 'AR')),
    firstHalfGoalShare: +(fhShare.reduce((t, x) => t + x, 0) / all.reduce((t, x) => t + x, 0)).toFixed(3),
    favouriteWin: ci(fav.map(f => +f.favWin)), favouriteLose: ci(fav.map(f => +f.favLose)), strongFavouriteLose: ci(fav.filter(f => f.strong).map(f => +f.favLose)),
    championPoints: ci(tables.map(t => t[0])), bottomPoints: ci(tables.map(t => t[t.length - 1])), ppgSpread: ci(ppgSd),
    scorelines: Object.fromEntries(Object.entries(M.reduce((m, r) => { const k = `${Math.min(4, n(r.FTHG))}-${Math.min(4, n(r.FTAG))}`; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => [k, +(v / M.length).toFixed(3)])),
  };
}
console.log(JSON.stringify(out, null, 1));
