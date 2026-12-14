// Tactical analysis: phases partition the match exactly, change impacts and zones add up to the match totals,
// the model's expectation at each change points the right way, and live analysis uses only what has been shown.
import { previewWorld, newCareer, matchConfig, quickRound, SEASON_END } from '../src/core/career.js';
import { createMatch, step, finish, userTactics, userSub } from '../src/core/engine.js';
import { phases, impacts, zones, keyMoments, halves, bestSpells, shotChannel } from '../src/core/analysis.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const N = Number(process.argv[2] || 300);
// Matches come from three worlds: one world's fixtures and squads can move the counterfactual slope a long way
// (0.7 to 2.0 across worlds at the same code), so a single world made the slope check fragile (F3 finding).
const cfgs = [];
for (const [k, name] of ['analysis-test', 'analysis-test-2', 'analysis-test-3'].entries()) {
  const w = previewWorld(name), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'Analyst'), n = Math.round(N * (k + 1) / 3);
  while (cfgs.length < n) { const cfg = matchConfig(c, 'interactive'); if (cfg) cfgs.push(cfg); quickRound(c); if (c.round >= SEASON_END || c.sacked) { c.round = 0; c.sacked = false; } }
}
const SHOT = new Set(['goal', 'save', 'miss', 'block']);
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;
const TACS = [{ mentality: 'Attacking' }, { mentality: 'Defensive' }, { style: 'Counter-attacking' }, { press: 'High' }, { width: 'Wide' }, { style: 'Direct', mentality: 'Attacking' }];

// Play each match with a few manager changes at varied minutes, so there are phases to analyse.
const runs = cfgs.map((cfg, k) => {
  const u = cfg.userSide, st = createMatch(JSON.parse(JSON.stringify(cfg)));
  const at = [3 + (k % 7), 9 + (k % 5), 12 + (k % 4)];
  for (let i = 0; !st.done; i++) {
    if (i === at[0]) userTactics(st, u, TACS[k % TACS.length]);
    if (i === at[1]) { const out = st.sides[u].onPitch.find(x => x.role !== 'GK')?.p.id, inn = st.sides[u].bench.find(p => !st.sides[u].usedBench.has(p.id))?.id; if (out && inn) userSub(st, u, out, inn); }
    if (i === at[2] && k % 2) userTactics(st, u, TACS[(k + 3) % TACS.length]);
    step(st);
  }
  return { cfg, u, r: finish(st), all: st.events };
});

{
  let part = 0, sums = 0, cuts = 0, imps = 0;
  for (const { u, r } of runs) {
    const ph = phases(r.events, r.log, u, r.startTactics[u], 90);
    if (ph[0].from === 0 && ph[ph.length - 1].to === 90 && ph.every((p, i) => !i || p.from === ph[i - 1].to)) part++;
    const xf = ph.reduce((t, p) => t + p.xf, 0), xa = ph.reduce((t, p) => t + p.xa, 0), sf = ph.reduce((t, p) => t + p.sf, 0), gf = ph.reduce((t, p) => t + p.gf, 0), ga = ph.reduce((t, p) => t + p.ga, 0);
    if (near(xf, r.stats[u].xg, 0.03) && near(xa, r.stats[1 - u].xg, 0.03) && sf === r.stats[u].shots && gf === r.score[u] && ga === r.score[1 - u]) sums++;
    const mins = [...new Set(r.events.filter(e => e.side === u && (e.type === 'tactic' || e.type === 'sub') && e.min > 0 && e.min < 90).map(e => e.min))].sort((a, b) => a - b);
    if (JSON.stringify(ph.slice(1).map(p => p.from)) === JSON.stringify(mins)) cuts++;
    if (impacts(ph, u, ['H', 'A']).length === ph.length - 1) imps++;
  }
  check(part === runs.length, `phases cover 0'–90' with no gaps or overlaps (${part}/${runs.length})`);
  check(sums === runs.length, `phase totals add up to the match: xG, shots and goals (${sums}/${runs.length})`);
  check(cuts === runs.length, `a new phase starts at every minute the manager made a change (${cuts}/${runs.length})`);
  check(imps === runs.length, 'one impact reading per change');
}
// The tactics in each phase are the ones the engine actually used.
{
  let ok = 0;
  for (const { u, r } of runs) {
    const ph = phases(r.events, r.log, u, r.startTactics[u], 90);
    const good = ph.every(p => { const seg = r.log[Math.floor(p.from / 5)]; return JSON.stringify(seg.t[u]) === JSON.stringify(p.tactics); });
    if (good) ok++;
  }
  check(ok === runs.length, `each phase shows the tactics the engine played with (${ok}/${runs.length})`);
}
// Every change carries the model's projection; the expectation points the same way as what happened, on average.
{
  let withProj = 0, total = 0; const pairs = [];
  for (const { u, r } of runs) {
    for (const e of r.events.filter(e => e.type === 'tactic' || e.type === 'sub')) { total++; if (e.proj?.length === 2 && e.proj.every(p => p.length === 2 && p.every(Number.isFinite))) withProj++; }
    for (const i of impacts(phases(r.events, r.log, u, r.startTactics[u], 90), u, ['H', 'A'])) if (i.after.mins >= 15 && i.before.mins >= 15 && i.expDelta != null) pairs.push([i.expDelta, i.delta]);
  }
  check(withProj === total, `every substitution and tactical change records the model's projection (${withProj}/${total})`);
  const mx = pairs.reduce((t, p) => t + p[0], 0) / pairs.length, my = pairs.reduce((t, p) => t + p[1], 0) / pairs.length;
  const cov = pairs.reduce((t, p) => t + (p[0] - mx) * (p[1] - my), 0), r = cov / Math.sqrt(pairs.reduce((t, p) => t + (p[0] - mx) ** 2, 0) * pairs.reduce((t, p) => t + (p[1] - my) ** 2, 0));
  console.log(`  note: inside one match, before/after spells barely track the model (correlation ${r.toFixed(2)} over ${pairs.length} changes), so the UI describes spells and does not claim cause`);
  // The proper test: same seed, with and without the change, from half-time. The expectation should predict the difference.
  const cf = [];
  for (const [k, cfg] of cfgs.entries()) {
    const u = cfg.userSide, mk = () => { const st = createMatch(JSON.parse(JSON.stringify(cfg))); for (let i = 0; i < 9; i++) step(st); return st; };
    const net = (res, from) => res.events.filter(e => SHOT.has(e.type) && e.min > from).reduce((t, e) => t + (e.side === u ? e.xg : -e.xg), 0);
    const a = mk(), base = finish(a);
    for (const tac of TACS) {
    const b = mk(); userTactics(b, u, tac); const ev = b.events[b.events.length - 1], res = finish(b);
    if (ev.type === 'tactic' && JSON.stringify(ev.from) !== JSON.stringify(ev.to)) {
      const xs = (r, side) => r.events.filter(e => SHOT.has(e.type) && e.min > 45 && e.side === side).reduce((t, e) => t + e.xg, 0);
      cf.push([(ev.proj[1][0] - ev.proj[0][0]) / 2, xs(res, u) - xs(base, u)], [(ev.proj[1][1] - ev.proj[0][1]) / 2, xs(res, 1 - u) - xs(base, 1 - u)]);
    }
    }
  }
  // Each change gives two points: projected vs actual change in second-half xG for, and against. No change means no
  // change (the same match replayed), so the fit goes through the origin. Each re-played half adds about ±1 xG of
  // noise, so the check is that the slope is clearly positive (two standard errors) and not wildly larger than claimed.
  // (Phase 5 study, 2,560 replays with common random numbers: slope 0.87 ± 0.10; docs/ENGINE.md section 24.)
  const sxx = cf.reduce((t, p) => t + p[0] * p[0], 0), slope = cf.reduce((t, p) => t + p[0] * p[1], 0) / sxx;
  const se = Math.sqrt(cf.reduce((t, p) => t + (p[1] - slope * p[0]) ** 2, 0) / (cf.length - 1) / sxx);
  check(cf.length > 1000 && slope - 2 * se > 0 && slope < 2, `the model's expectation predicts what a change does, against the same match without it (slope ${slope.toFixed(2)} ± ${se.toFixed(2)}, ${cf.length / 2} half-time changes, xG for and against)`);
  // Attacking mentality raises projected xG for and against.
  const att = runs.flatMap(x => x.r.events.filter(e => e.type === 'tactic' && e.user && e.from.mentality !== 'Attacking' && e.to.mentality === 'Attacking' && e.from.style === e.to.style));
  check(att.length > 10 && att.every(e => e.proj[1][0] > e.proj[0][0] && e.proj[1][1] > e.proj[0][1]), `switching to Attacking always projects more chances at both ends (${att.length} cases)`);
}
// Zones, key moments, halves and spells agree with the match.
{
  let z = 0, k = 0, h = 0, ch = 0, sp = 0;
  for (const { u, r } of runs) {
    const zz = [0, 1].map(s => zones(r.events, s, r.lanes[s]));
    if ([0, 1].every(s => Object.values(zz[s]).reduce((t, c) => t + c.shots, 0) === r.stats[s].shots && Object.values(zz[s]).reduce((t, c) => t + c.goals, 0) === r.score[s] && near(Object.values(zz[s]).reduce((t, c) => t + (c.share ?? 0), 0), 1, 1e-6))) z++;
    const km = keyMoments(r.events);
    if (km.filter(m => m.kind === 'goal').length === r.score[0] + r.score[1] && km.filter(m => m.kind === 'red').length === r.stats[0].reds + r.stats[1].reds) k++;
    const hv = halves(r.events, r.log, u);
    if (hv[0].gf + hv[1].gf === r.score[u] && hv[0].sf + hv[1].sf === r.stats[u].shots && near(hv[0].xf + hv[1].xf, r.stats[u].xg, 0.03)) h++;
    if (r.events.filter(e => SHOT.has(e.type)).every(e => ['left', 'centre', 'right'].includes(shotChannel(e)))) ch++;
    const b = bestSpells(r.events, r.log); if (b.every(x => x.from >= 0 && x.to <= 90 && x.to - x.from === 10)) sp++;
  }
  check(z === runs.length, `attacking zones add up to each side's shots and goals, and attack shares to 100% (${z}/${runs.length})`);
  check(k === runs.length, `key moments include every goal and red card (${k}/${runs.length})`);
  check(h === runs.length, `halves add up to the match (${h}/${runs.length})`);
  check(ch === runs.length && sp === runs.length, 'every shot has a channel; best spells are ten-minute windows inside the match');
}
// Live analysis reads only what has been shown.
{
  let ok = true;
  for (const { u, r, all } of runs.slice(0, 60)) for (const t of [20, 47, 71]) {
    const a = JSON.stringify(phases(all, r.log, u, r.startTactics[u], t)), b = JSON.stringify(phases(all.filter(e => e.min <= t), r.log, u, r.startTactics[u], t));
    if (a !== b) ok = false;
    const ph = phases(all, r.log, u, r.startTactics[u], t); if (ph[ph.length - 1].to !== t) ok = false;
  }
  check(ok, 'live phases at a given minute ignore later events and end at that minute');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
