// Live match data: events agree with the result, momentum is built only from events, and in-match changes only affect the future.
import { previewWorld, newCareer, matchConfig, quickRound, SEASON_END } from '../src/core/career.js';
import { createMatch, step, finish, simulate, userTactics, userSub } from '../src/core/engine.js';
import { indexEvents, momentumBars, momentumAt, markers, momentumSummary, laneShares } from '../src/core/momentum.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const w = previewWorld('live-test'), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'Live');
const cfgs = [];
while (cfgs.length < 400) { const cfg = matchConfig(c, 'interactive'); if (cfg) cfgs.push(...[0, 1].map(k => ({ ...cfg, seed: `${cfg.seed}|${k}` }))); quickRound(c); if (c.round >= SEASON_END || c.sacked) { c.round = 0; c.sacked = false; } }

const SHOT = ['goal', 'save', 'miss', 'block'];
let bad = { goals: 0, shots: 0, xg: 0, onT: 0, corners: 0, cards: 0, ids: 0, lanes: 0, carriers: 0, big: 0 };
const corr = [];
const fullEvents = st => st.events; // includes quiet attacks and corners
for (const cfg of cfgs) {
  const st = createMatch(JSON.parse(JSON.stringify(cfg))), r = finish(st), ev = fullEvents(st);
  for (const s of [0, 1]) {
    const mine = ev.filter(e => e.side === s), shots = mine.filter(e => SHOT.includes(e.type));
    if (mine.filter(e => e.type === 'goal').length !== r.score[s]) bad.goals++;
    if (shots.length !== r.stats[s].shots) bad.shots++;
    if (Math.abs(shots.reduce((t, e) => t + e.xg, 0) - r.stats[s].xg) > 0.01 + shots.length * 0.0005) bad.xg++;
    if (mine.filter(e => e.type === 'goal' || e.type === 'save').length !== r.stats[s].onTarget) bad.onT++;
    if (mine.filter(e => e.type === 'corner').length !== r.stats[s].corners) bad.corners++;
    if (mine.filter(e => e.type === 'yellow').length + mine.filter(e => e.type === 'red' && e.second).length !== r.stats[s].yellows || mine.filter(e => e.type === 'red').length !== r.stats[s].reds) bad.cards++;
    if (shots.some(e => e.big !== e.xg >= 0.3)) bad.big++;
    const pids = new Set(r.players.filter(p => p.side === s).map(p => p.id));
    if (mine.filter(e => e.type === 'attack').some(e => e.pid && !pids.has(e.pid))) bad.carriers++;
  }
  if (ev.some(e => (e.type === 'attack' || SHOT.includes(e.type)) && !['left', 'centre', 'right'].includes(e.lane))) bad.lanes++;
  const ids = ev.map(e => e.id); if (new Set(ids).size !== ids.length || ids.some((v, i) => i && v <= ids[i - 1])) bad.ids++;
  corr.push([r.momentum.reduce((a, b) => a + b, 0) / r.momentum.length, r.stats[0].xg - r.stats[1].xg]);
}
for (const [k, v] of Object.entries(bad)) check(v === 0, `${cfgs.length} matches: ${k} agree with the result${v ? ` (${v} mismatches)` : ''}`);
{
  const mx = corr.reduce((t, x) => t + x[0], 0) / corr.length, my = corr.reduce((t, x) => t + x[1], 0) / corr.length;
  const cov = corr.reduce((t, x) => t + (x[0] - mx) * (x[1] - my), 0), vx = corr.reduce((t, x) => t + (x[0] - mx) ** 2, 0), vy = corr.reduce((t, x) => t + (x[1] - my) ** 2, 0);
  const rr = cov / Math.sqrt(vx * vy);
  check(rr > 0.4, `momentum tracks chance quality: correlation with the xG difference ${rr.toFixed(2)}`);
}

// Momentum shown live equals momentum computed after the match, minute by minute.
{
  const st = createMatch(JSON.parse(JSON.stringify(cfgs[3]))); finish(st);
  let ok = true;
  for (const t of [7, 23, 45, 61, 88]) {
    const seen = st.events.filter(e => e.min <= t), logSeen = st.log.slice(0, Math.ceil(t / 5));
    const live = momentumBars(seen, logSeen, t, 0), full = momentumBars(st.events, st.log, 90, 0);
    for (let i = 0; i < live.length; i++) if (live[i].to === full[i].to && Math.abs(live[i].v - full[i].v) > 1e-9) ok = false;
  }
  check(ok, 'live momentum matches the full-match graph for every minute already played');
}
// A goal adds nothing beyond its chance: turning a goal into a save with the same xG leaves momentum unchanged.
{
  const st = createMatch(JSON.parse(JSON.stringify(cfgs.find(cf => simulate(JSON.parse(JSON.stringify(cf))).score[0] > 0))));
  finish(st);
  const before = JSON.stringify(momentumBars(st.events, st.log, 90, 0));
  const swapped = st.events.map(e => (e.type === 'goal' ? { ...e, type: 'save' } : e));
  check(before === JSON.stringify(momentumBars(swapped, st.log, 90, 0)), 'scoring does not inflate momentum');
}
// One-sided games: the side creating far more lies above the axis.
{
  let n = 0, right = 0;
  for (const cfg of cfgs) { const r = simulate(JSON.parse(JSON.stringify(cfg))), d = r.stats[0].xg - r.stats[1].xg; if (Math.abs(d) < 1.2) continue; n++; const mean = r.momentum.reduce((a, b) => a + b, 0); if (Math.sign(mean) === Math.sign(d)) right++; }
  check(n > 10 && right / n >= 0.85, `one-sided matches (xG gap ≥ 1.2): momentum favours the stronger side in ${right}/${n}`);
}
// Watching at any speed, pausing, or stepping manually gives the same match as the instant result.
{
  let same = 0;
  for (const cfg of cfgs.slice(0, 60)) {
    const a = simulate(JSON.parse(JSON.stringify(cfg)));
    const st = createMatch(JSON.parse(JSON.stringify(cfg))); while (!st.done) step(st); const b = finish(st);
    if (JSON.stringify(a) === JSON.stringify(b)) same++;
  }
  check(same === 60, `step-by-step play equals the instant result (${same}/60)`);
}
// Manager changes affect only what happens afterwards.
{
  let ok = 0, changed = 0;
  for (const cfg of cfgs.slice(0, 60)) {
    const base = createMatch(JSON.parse(JSON.stringify(cfg))); finish(base);
    const st = createMatch(JSON.parse(JSON.stringify(cfg)));
    for (let i = 0; i < 9; i++) step(st);
    userTactics(st, 0, { mentality: 'Attacking', press: 'High', width: 'Wide' });
    const out = st.sides[0].onPitch.find(x => x.role !== 'GK')?.p.id, inn = st.sides[0].bench.find(p => !st.sides[0].usedBench.has(p.id))?.id; if (out && inn) userSub(st, 0, out, inn);
    finish(st);
    const pre = es => JSON.stringify(es.filter(e => e.min <= 45 && !(e.user)).map(e => [e.id, e.min, e.type, e.side, e.pid, e.xg]));
    if (pre(base.events) === pre(st.events)) ok++;
    if (JSON.stringify(base.events.filter(e => e.min > 45).map(e => [e.type, e.min])) !== JSON.stringify(st.events.filter(e => e.min > 45 && !e.user).map(e => [e.type, e.min]))) changed++;
  }
  check(ok === 60, `first-half events untouched by a half-time change (${ok}/60)`);
  check(changed >= 50, `the change alters what happens afterwards (${changed}/60 second halves differ)`);
}
// Summary, markers and lanes behave.
{
  const st = createMatch(JSON.parse(JSON.stringify(cfgs[5]))); finish(st);
  const names = ['Home', 'Away'], s = momentumSummary(st.events, st.log, 70, 0, names);
  check(typeof s === 'string' && s.length > 5, `summary: "${s}"`);
  check(markers(st.events, 90).every(m => ['goal', 'red', 'sub', 'tactic', 'ht'].includes(m.type)), 'markers only for goals, red cards, substitutions, tactical changes and half-time');
  const z = laneShares(st.events, 0, 0, 90);
  check(z.total > 0 && z.left + z.centre + z.right === z.total, `attack lanes: ${Math.round(z.left)} left / ${Math.round(z.centre)} centre / ${Math.round(z.right)} right`);
  const idx = indexEvents(st.events); let inRange = true; for (let m = 1; m <= 90; m++) { const v = momentumAt(idx, st.log, m, 0); if (!(v >= -1 && v <= 1)) inRange = false; }
  check(inRange, 'momentum stays within −1…1');
}
// Width shapes the lanes (presentation follows tactics).
{
  const lanes = width => { let fl = 0, t = 0; for (const cfg of cfgs.slice(0, 80)) { const cf = JSON.parse(JSON.stringify(cfg)); cf.home.tactics.width = width; const st = createMatch(cf); finish(st); const z = laneShares(st.events, 0, 0, 90); fl += z.left + z.right; t += z.total; } return fl / t; };
  const wide = lanes('Wide'), narrow = lanes('Narrow');
  check(wide > narrow + 0.1, `wide teams attack down the flanks more (${(wide * 100).toFixed(0)}% vs ${(narrow * 100).toFixed(0)}% narrow)`);
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
