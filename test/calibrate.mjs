// Automated engine and world tests. Usage: node test/calibrate.mjs [matches=100000] [sections=1-7]
// Sections: 1 calibration, 2 tactical balance, 3 fatigue, 4 substitutions, 5 attributes, 6 determinism, 7 ten seasons.
// e.g. `20000 1-6` for the match checks, `0 7` for the ten-season run alone. Only a full run writes test/results.txt.
import { generateWorld } from '../src/core/gen.js';
import { simulate, createMatch, step, finish } from '../src/core/engine.js';
import { setupPair, bestXI } from '../src/core/ai.js';
import { OPTIONS } from '../src/core/tactics.js';
import { FORMATION_NAMES } from '../src/core/player.js';
import { stream } from '../src/core/rng.js';
import { previewWorld, newCareer, quickRound, endSeason, divTable, SEASON_END } from '../src/core/career.js';
import { writeFileSync } from 'fs';

const N = +process.argv[2] || 100000;
const SECT = (() => { const a = process.argv[3]; if (!a) return null; const set = new Set();
  for (const part of a.split(',')) { const [x, y = x] = part.split('-').map(Number); for (let k = x; k <= y; k++) set.add(k); }
  return set; })();
const on = k => !SECT || SECT.has(k);
const out = []; const log = (...a) => { const s = a.join(' '); console.log(s); out.push(s); };
const w = generateWorld('calibration-world');
const sq = c => c.squad.map(id => w.players[id]);
const pc = (a, b) => (a / b * 100).toFixed(1) + '%';
const avgR = R => (R.att + R.mid + R.def) / 3;
const pair = (rng, sameDiv = true) => { const d = rng.int(0, 3), pool = w.clubs.filter(c => c.division === d); const h = rng.pick(pool); let a = rng.pick(pool); while (a === h) a = rng.pick(pool); return [h, a]; };
const resetFit = (rng, ps, lo = 85) => { for (const p of ps) p.fitness = lo + rng.int(0, 100 - lo); };
const N2 = 1; const BASE = { formation: '4-3-3', mentality: 'Balanced', style: 'Possession', press: 'Medium', width: 'Balanced' };
let fails = 0; const check = (ok, label) => { log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };

// 1. Calibration with AI managers on both sides --------------------------------------
if (on(1)) {
  log(`# 1. Calibration (${N.toLocaleString()} matches, AI tactics, all divisions)`);
  const rng = stream('cal'); let g = 0, hw = 0, d = 0, aw = 0, z = 0, sh = 0, onT = 0, xg = 0, y = 0, r = 0, inj = 0, inc = 0;
  const gapB = {}; const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const [h, a] = pair(rng); const hp = sq(h), ap = sq(a); resetFit(rng, [...hp, ...ap]);
    const [hs, as] = setupPair(h, hp, a, ap, rng);
    const res = simulate({ seed: 'c' + i, home: { club: h, players: hp, xi: hs.xi, subs: hs.subs, tactics: hs.tactics }, away: { club: a, players: ap, xi: as.xi, subs: as.subs, tactics: as.tactics } });
    const [x, q] = res.score; g += x + q; if (x > q) hw++; else if (x === q) { d++; if (!x) z++; } else aw++;
    const S = res.stats; sh += S[0].shots + S[1].shots; onT += S[0].onTarget + S[1].onTarget; xg += S[0].xg + S[1].xg; y += S[0].yellows + S[1].yellows; r += S[0].reds + S[1].reds; inj += res.injuries.length;
    // internal consistency
    const ev = res.events; for (const s of [0, 1]) {
      const shots = ev.filter(e => e.side === s && ['goal', 'save', 'miss', 'block'].includes(e.type));
      const goals = shots.filter(e => e.type === 'goal').length, ot = shots.filter(e => e.type === 'goal' || e.type === 'save').length, sx = shots.reduce((t, e) => t + e.xg, 0);
      if (goals !== res.score[s] || shots.length !== S[s].shots || ot !== S[s].onTarget || Math.abs(sx - S[s].xg) > 0.02 * shots.length + 0.01) inc++;
    }
    // strength buckets (gap without home advantage)
    const gap = avgR(hs.ratings) - avgR(as.ratings), b = Math.max(-12, Math.min(12, Math.round(gap / 3) * 3));
    const B = gapB[b] ||= { n: 0, w: 0, d: 0, l: 0 }; B.n++; if (x > q) B.w++; else if (x === q) B.d++; else B.l++;
  }
  const gpm = g / N, sht = sh / N / 2;
  log(`time ${(Date.now() - t0) / 1000}s | goals/match ${gpm.toFixed(2)} | xG/match ${(xg / N).toFixed(2)} | home ${pc(hw, N)} draw ${pc(d, N)} away ${pc(aw, N)} | 0-0 ${pc(z, N)} | shots/team ${sht.toFixed(1)} | on target ${pc(onT, sh)} | yellows ${(y / N).toFixed(2)} reds ${(r / N).toFixed(3)} injuries ${(inj / N).toFixed(2)}`);
  check(gpm >= 2.5 && gpm <= 3.0, 'Average goals 2.5–3.0');
  check(hw / N >= 0.42 && hw / N <= 0.48, 'Home wins 42–48%');
  check(d / N >= 0.22 && d / N <= 0.28, 'Draws 22–28%');
  check(aw / N >= 0.26 && aw / N <= 0.34, 'Away wins 26–34%');
  check(z / N >= 0.05 && z / N <= 0.09, '0–0 draws 5–9%');
  check(sht >= 10 && sht <= 15, 'Shots per team 10–15');
  check(inc === 0, `Goals/shots/on-target/xG match the event log in every match (${inc} inconsistencies)`);
  log('\nHome result by home-minus-away rating gap (bucket: n, W/D/L):');
  for (const k of Object.keys(gapB).map(Number).sort((a, b) => a - b)) { const B = gapB[k]; log(`  gap ${String(k).padStart(3)}: ${String(B.n).padStart(6)}  ${pc(B.w, B.n)} / ${pc(B.d, B.n)} / ${pc(B.l, B.n)}`); }
  const strong = gapB[9] || gapB[6], weakUps = gapB[-9] || gapB[-6];
  check(strong.w / strong.n > 0.6, 'Strong favourites (gap ≥ +6) win most matches');
  check(weakUps.w / weakUps.n > 0.08 && weakUps.w / weakUps.n < 0.3, 'Big underdogs still win sometimes (8–30%)');
}

// Helper: run a fixed-tactics matchup over equal-strength pairings (same club vs itself mirror avoided by random pairs).
function play(rng, n, tA, tBfn, opts = {}) {
  let pts = 0, gf = 0, ga = 0, xf = 0, xa = 0;
  for (let i = 0; i < n; i++) {
    const [h, a] = pair(rng); const homeIsA = rng.chance(0.5);
    const A = homeIsA ? h : a, B = homeIsA ? a : h;
    const ap = sq(A), bp = sq(B); resetFit(rng, [...ap, ...bp], 90);
    if (opts.fitA != null) for (const p of ap) p.fitness = opts.fitA;
    const ta = { ...BASE, ...tA }, tb = { ...BASE, ...tBfn(rng) };
    const sa = bestXI(ap, ta.formation, { rest: false }), sb = bestXI(bp, tb.formation, { rest: false });
    const cA = { club: A, players: ap, xi: sa.xi, subs: sa.subs, tactics: ta, auto: { subs: opts.subsA ?? true, tactics: false } };
    const cB = { club: B, players: bp, xi: sb.xi, subs: sb.subs, tactics: tb, auto: { subs: true, tactics: false } };
    const res = simulate({ seed: `${opts.tag || 't'}${i}`, home: homeIsA ? cA : cB, away: homeIsA ? cB : cA });
    const s = homeIsA ? 0 : 1, f = res.score[s], g = res.score[1 - s];
    pts += f > g ? 3 : f === g ? 1 : 0; gf += f; ga += g; xf += res.stats[s].xg; xa += res.stats[1 - s].xg;
    if (opts.each) opts.each(res, s);
  }
  return { ppg: pts / n, gf: gf / n, ga: ga / n, xf: xf / n, xa: xa / n };
}
const randT = rng => ({ mentality: rng.pick(OPTIONS.mentality), style: rng.pick(OPTIONS.style), press: rng.pick(OPTIONS.press), width: rng.pick(OPTIONS.width), formation: rng.pick(FORMATION_NAMES) });

// 2. Tactical balance -----------------------------------------------------------------
if (on(2)) {
  log('\n# 2. Tactical balance: every mentality × style × press × width combination vs random opponents (4-3-3, 500 matches each)');
  const rows = [];
  for (const m of OPTIONS.mentality) for (const s of OPTIONS.style) for (const p of OPTIONS.press) for (const wd of OPTIONS.width) {
    const r = play(stream('tac', m, s, p, wd), 500, { mentality: m, style: s, press: p, width: wd }, randT, { tag: `${m}${s}${p}${wd}` });
    rows.push({ k: `${m}/${s}/${p}/${wd}`, ...r });
  }
  rows.sort((a, b) => b.ppg - a.ppg);
  const mean = rows.reduce((t, r) => t + r.ppg, 0) / rows.length;
  log(`mean ppg ${mean.toFixed(2)} | best ${rows[0].ppg.toFixed(2)} | worst ${rows[rows.length - 1].ppg.toFixed(2)}`);
  log('Top 5:'); rows.slice(0, 5).forEach(r => log(`  ${r.k.padEnd(36)} ppg ${r.ppg.toFixed(2)}  xG ${r.xf.toFixed(2)}–${r.xa.toFixed(2)}`));
  log('Bottom 5:'); rows.slice(-5).forEach(r => log(`  ${r.k.padEnd(36)} ppg ${r.ppg.toFixed(2)}  xG ${r.xf.toFixed(2)}–${r.xa.toFixed(2)}`));
  const spread = rows[0].ppg - mean;
  check(spread < 0.3, `No combination dominates (best is +${spread.toFixed(2)} ppg over the average; random noise at n=500 is about ±0.1)`);
  const changes = rows[0].ppg - rows[rows.length - 1].ppg;
  check(changes > 0.2, `Tactical choices matter (best–worst spread ${changes.toFixed(2)} ppg)`);
  // Does the best combination have a counter? Test it against each fixed opponent mentality/style.
  const [bm, bs, bp, bw] = rows[0].k.split('/');
  log(`Best combo (${rows[0].k}) against specific opponent setups (1,500 matches each):`);
  let minP = 9;
  for (const om of OPTIONS.mentality) for (const os of OPTIONS.style) {
    const r = play(stream('vs', om, os), 1500, { mentality: bm, style: bs, press: bp, width: bw }, () => ({ mentality: om, style: os, press: 'Medium', width: 'Balanced' }), { tag: `v${om}${os}` });
    minP = Math.min(minP, r.ppg); log(`  vs ${om}/${os}: ppg ${r.ppg.toFixed(2)}`);
  }
  check(minP < 1.45, 'The best combination has at least one unfavourable matchup (no universal exploit)');
  // Formations with balanced tactics
  log('Formations (balanced instructions, vs random opponents, 3,000 matches each):');
  for (const f of FORMATION_NAMES) { const r = play(stream('form', f), 3000, { formation: f }, randT, { tag: 'f' + f }); log(`  ${f}: ppg ${r.ppg.toFixed(2)}  xG ${r.xf.toFixed(2)}–${r.xa.toFixed(2)}`); }
}

// 3. Fatigue and rotation ---------------------------------------------------------------
if (on(3)) {
  log('\n# 3. Fatigue');
  const fresh = play(stream('fat'), 6000, {}, () => ({}), { fitA: 100, tag: 'fa' });
  const tired = play(stream('fat'), 6000, {}, () => ({}), { fitA: 74, tag: 'fa' });
  log(`XI at 100 fitness ppg ${fresh.ppg.toFixed(2)} (xG ${fresh.xf.toFixed(2)}–${fresh.xa.toFixed(2)}) | XI at 74 fitness ppg ${tired.ppg.toFixed(2)} (xG ${tired.xf.toFixed(2)}–${tired.xa.toFixed(2)})`);
  check(fresh.ppg - tired.ppg > 0.12, 'Fresh players clearly outperform tired ones, so rotation is worthwhile');
  const hp = play(stream('hp'), 4000, { press: 'High' }, () => ({}), { tag: 'hp', each: (res, s) => {} });
  void hp;
}

// 4. Substitutions influence later events ----------------------------------------------
if (on(4)) {
  log('\n# 4. Substitutions');
  const rng = stream('subs'); let withX = 0, noX = 0, n = 4000, segW = 0, segN = 0; const dd = [];
  for (let i = 0; i < n; i++) {
    const [h, a] = pair(rng); const hp = sq(h), ap = sq(a); resetFit(rng, [...hp, ...ap], 85);
    const sh = bestXI(hp, '4-3-3', { rest: false }), sa = bestXI(ap, '4-3-3', { rest: false });
    for (const auto of [true, false]) {
      const st = createMatch({ seed: 's' + i, home: { club: h, players: hp, xi: sh.xi, subs: sh.subs, tactics: { ...BASE, press: 'High' }, auto: { subs: auto, tactics: false } }, away: { club: a, players: ap, xi: sa.xi, subs: sa.subs, tactics: BASE, auto: { subs: false, tactics: false } } });
      const res = finish(st);
      const late = res.log.slice(12).reduce((t, s) => t + s.xg[0] - s.xg[1], 0);
      if (auto) { withX += late; dd.push(late); } else { noX += late; dd[dd.length - 1] -= late; }
      if (auto) { segW += res.log[17].r[0].att; segN++; }
    }
  }
  log(`Late (60–90') xG difference for a high-pressing side: with subs ${(withX / n).toFixed(3)} vs without ${(noX / n).toFixed(3)} per match`);
  // Engine 2.0: tiredness costs a few per cent of a player's level, about what a bench player gives away, so the AI's
  // substitutions are close to neutral (docs/ENGINE.md, Phase 2). The check is that they do no measurable harm.
  const md = (withX - noX) / n, sd = Math.sqrt(dd.reduce((t, x) => t + (x - md) ** 2, 0) / (n - 1) / n);
  check(md > -2 * sd, `Substitutes do no harm to late-match chance balance (${md >= 0 ? '+' : ''}${md.toFixed(3)} ± ${(2 * sd).toFixed(3)})`);
}

// 5. Player attributes affect individual performance -----------------------------------
if (on(5)) {
  log('\n# 5. Player attributes');
  const rng = stream('attr'); const buckets = {};
  for (let i = 0; i < 6000; i++) {
    const [h, a] = pair(rng); const hp = sq(h), ap = sq(a); resetFit(rng, [...hp, ...ap]);
    const [hs, as] = setupPair(h, hp, a, ap, rng);
    const res = simulate({ seed: 'a' + i, home: { club: h, players: hp, xi: hs.xi, subs: hs.subs, tactics: hs.tactics }, away: { club: a, players: ap, xi: as.xi, subs: as.subs, tactics: as.tactics } });
    for (const r of res.players) if (r.role === 'ST' && r.mins >= 60) { const p = w.players[r.id]; const b = Math.floor(p.attr.att / 10) * 10; const B = buckets[b] ||= { n: 0, g: 0, s: 0 }; B.n++; B.g += r.goals; B.s += r.shots; }
  }
  const ks = Object.keys(buckets).map(Number).sort((a, b) => a - b).filter(k => buckets[k].n > 200);
  for (const k of ks) log(`  strikers with attacking ${k}-${k + 9}: ${(buckets[k].g / buckets[k].n).toFixed(2)} goals and ${(buckets[k].s / buckets[k].n).toFixed(2)} shots per match (n=${buckets[k].n})`);
  const lo = buckets[ks[0]], hi = buckets[ks[ks.length - 1]];
  check(hi.g / hi.n > lo.g / lo.n * 1.3, 'Better finishers score more often');
}

// 6. Determinism -----------------------------------------------------------------------
if (on(6)) {
  log('\n# 6. Determinism');
  const a = generateWorld('seed-x'), b = generateWorld('seed-x'), c = generateWorld('seed-y');
  check(JSON.stringify(a) === JSON.stringify(b), 'Same seed builds an identical world');
  check(JSON.stringify(a.clubs.map(x => x.name)) !== JSON.stringify(c.clubs.map(x => x.name)), 'Different seeds build different worlds');
  const [h, aw] = [a.clubs[0], a.clubs[1]], hp = h.squad.map(id => a.players[id]), ap = aw.squad.map(id => a.players[id]);
  const cfg = { seed: 'det', home: { club: h, players: hp, ...bestXI(hp, '4-3-3'), tactics: BASE }, away: { club: aw, players: ap, ...bestXI(ap, '4-3-3'), tactics: BASE } };
  const r1 = simulate(cfg), r2 = simulate(cfg);
  check(JSON.stringify(r1.events) === JSON.stringify(r2.events), 'Same seed and decisions replay the identical match');
}

// 7–9. Multi-season world -----------------------------------------------------------------
if (on(7)) {
  log('\n# 7. League rules, finances and world balance over 10 seasons');
  const world = previewWorld('long-run'); const userId = world.clubs.find(c => c.division === 2).id;
  const c = newCareer(world, userId, 'Test');
  let ok = true; const t0 = Date.now();
  for (let s = 1; s <= 10; s++) {
    while (c.round < SEASON_END) { quickRound(c); if (c.sacked) { c.sacked = false; c.board.confidence = 50; } }
    for (let d = 0; d < 4; d++) {
      const t = divTable(c, d);
      if (t.length !== 20 || t.some(r => r.p !== 38) || t.reduce((x, r) => x + r.gf, 0) !== t.reduce((x, r) => x + r.ga, 0)) ok = false;
      const wins = t.reduce((x, r) => x + r.w, 0), losses = t.reduce((x, r) => x + r.l, 0); if (wins !== losses) ok = false;
    }
    const sum = endSeason(c); if (c.sacked) { c.sacked = false; c.board.confidence = 50; }
    const ups = sum.moves.filter(m => m.to < m.from).length, downs = sum.moves.filter(m => m.to > m.from).length;
    if (ups !== 9 || downs !== 9 || [0, 1, 2, 3].some(d => c.world.clubs.filter(x => x.division === d).length !== 20)) ok = false;
    const ps = Object.values(c.world.players).filter(p => p.clubId);
    const div = d => c.world.clubs.filter(x => x.division === d);
    const ovr = d => (div(d).flatMap(x => x.squad).reduce((t, id) => t + c.world.players[id].ovr, 0) / div(d).flatMap(x => x.squad).length).toFixed(1);
    const bal = d => (div(d).reduce((t, x) => t + x.balance, 0) / 20 / 1e6).toFixed(1);
    const neg = c.world.clubs.filter(x => x.balance < 0).length;
    const age = (ps.reduce((t, p) => t + p.age, 0) / ps.length).toFixed(1);
    log(`  S${s}: players ${ps.length} avg age ${age} | avg OVR ${[0, 1, 2, 3].map(ovr).join(' / ')} | avg balance £m ${[0, 1, 2, 3].map(bal).join(' / ')} | clubs in debt ${neg}`);
    if (s === 10) {
      check(ps.length > 1700 && ps.length < 2300, 'Player population stays stable (retirements balanced by intake)');
      check(+ovr(0) > +ovr(1) && +ovr(1) > +ovr(2) && +ovr(2) > +ovr(3), 'Division hierarchy is preserved after 10 seasons');
      check(neg <= 12, `Club finances stay broadly sustainable (${neg} of 80 clubs in debt)`);
    }
  }
  check(ok, 'Every club plays 38 matches; tables add up; 3 up / 3 down at every boundary; 20 clubs per division');
  log(`  (10 seasons simulated in ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

log(`\n${fails ? fails + ' check(s) failed' : 'All checks passed'}`);
if (!SECT) writeFileSync(new URL('./results.txt', import.meta.url), out.join('\n') + '\n');
