// Unscripted-engine checks (quick version of `node tools/diag.mjs fairness`):
// identical sides are treated identically, statistics come only from events, and conceding is not more
// likely straight after scoring. Usage: node test/fairness.mjs [matches=1500]
import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { setupPair } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
const N = +process.argv[2] || 1500, w = generateWorld('fairness-test'), SHOT = new Set(['goal', 'save', 'miss', 'block']);
let fails = 0; const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails++; };
let gd = 0, gd2 = 0, bad = 0, after = 0, scored = 0, goals = 0, swapDiff = 0;
for (let i = 0; i < N; i++) {
  const r = stream('fair', i), d = i % 4, pool = w.clubs.filter(c => c.division === d), c = r.pick(pool), p = c.squad.map(id => ({ ...w.players[id], fitness: 90 }));
  const [s] = setupPair(c, p, c, p, r), A = { club: c, players: p, xi: s.xi, subs: s.subs, tactics: s.tactics }, B = { ...A, club: { ...c, id: c.id + 'x' } };
  const res = simulate({ seed: `f|${i}`, neutral: true, home: A, away: B });
  const x = res.score[0] - res.score[1]; gd += x; gd2 += x * x;
  // The engine has no notion of a user: a side's automation flags are the only thing that differs, and the same
  // flags given explicitly or by default must give the same match.
  const sw = simulate({ seed: `f|${i}`, neutral: true, home: { ...A, auto: { subs: true, tactics: true } }, away: { ...B, auto: { subs: true, tactics: true } } });
  if (sw.score.join() !== res.score.join()) swapDiff++;
  for (const sd of [0, 1]) { const sh = res.events.filter(e => e.side === sd && SHOT.has(e.type)); if (sh.filter(e => e.type === 'goal').length !== res.score[sd] || sh.length !== res.stats[sd].shots) bad++; }
  const gm = res.events.filter(e => e.type === 'goal'); goals += gm.length;
  for (const g of gm) if (g.min <= 85) { scored++; if (gm.some(h => h.side !== g.side && h.min > g.min && h.min <= g.min + 5)) after++; }
}
const m = gd / N, se = Math.sqrt((gd2 / N - m * m) / N);
check(Math.abs(m) < 2.6 * se + 0.02, `identical sides on neutral ground: goal difference ${m.toFixed(3)} ±${(1.96 * se).toFixed(3)} (expect 0)`);
check(swapDiff === 0, `no hidden user path: explicit and default automation give the same match (${swapDiff} differing results)`);
check(bad === 0, `goals and shots always come from shot events (${bad} mismatches)`);
const base = goals / N / 18 / 2, rate = after / scored; // chance a given side scores in a given 5-minute window
check(rate < base * 1.5, `conceding within 5 minutes of scoring ${(rate * 100).toFixed(1)}% vs ${(base * 100).toFixed(1)}% for any 5-minute window (not inflated)`);
process.exit(fails ? 1 : 0);
