// Inverted full-backs: step into midfield in possession (more of the ball, safer passing),
// leave space down the flanks when the ball is lost (more of the opposition's play and chances out wide).
import { FORMATIONS } from '../src/core/player.js';
import { generateWorld } from '../src/core/gen.js';
import { createMatch, finish } from '../src/core/engine.js';
import { setupPair } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
import { RUN_FOR, runOf } from '../src/core/tactics.js';
let fails = 0; const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails++; };
check(RUN_FOR.FB.includes('invert') && runOf('FB', 'invert') && !runOf('WB', 'invert') && !runOf('CB', 'invert'), 'Invert is a full-back run only');
const world = generateWorld('invert-test'), sq = c => c.squad.map(id => world.players[id]), N = 600, games = [];
for (let k = 0; games.length < N; k++) {
  const r = stream('inv', k), d = r.int(0, 3), cl = world.clubs.filter(c => c.division === d), h = cl[r.int(0, 19)], a = cl[r.int(0, 19)];
  if (h === a) continue;
  const [hs, as] = setupPair(h, sq(h), a, sq(a), r);
  if (FORMATIONS[hs.tactics.formation].some(s => s[0] === 'FB')) games.push({ k, h, a, hs, as });
}
function play(run) {
  const o = { poss: 0, pass: 0, ok: 0, wideTouch: 0, oppWideXg: 0, oppMidXg: 0, off: 0, offN: 0, mid: [] };
  for (const g of games) {
    const f = FORMATIONS[g.hs.tactics.formation], runs = f.map(s => (s[0] === 'FB' ? run : null));
    const st = createMatch({ seed: `inv|${g.k}`, record: true, home: { club: g.h, players: sq(g.h), xi: g.hs.xi, subs: [], tactics: { ...g.hs.tactics, runs } }, away: { club: g.a, players: sq(g.a), xi: g.as.xi, subs: [], tactics: g.as.tactics } });
    const res = finish(st);
    o.poss += res.stats[0].poss;
    for (const p of res.players) if (p.side === 0) { o.pass += p.passes; o.ok += p.passOk; }
    let mid = 0; for (const e of st.events) if (e.xg != null && e.side === 1) { if (e.lane === 'centre') { o.oppMidXg += e.xg; mid += e.xg; } else o.oppWideXg += e.xg; }
    o.mid.push(mid);
    const fb = new Set(g.hs.xi.filter((id, i) => f[i][0] === 'FB')), idx = st.rec[0].ids.flatMap(([sd, id], i) => (sd === 0 && fb.has(id) ? [i] : []));
    for (const fr of st.rec) {
      if (fr.poss === 1 && fr.x < 0.35 && (fr.y < 0.26 || fr.y > 0.74)) o.wideTouch++; // the opposition in our wide defensive areas
      if (fr.poss === 0 && fr.ids === st.rec[0].ids) for (const i of idx) { o.off += Math.abs(fr.P[i * 2 + 1] - 0.5); o.offN++; }
    }
  }
  return { ...o, poss: o.poss / N, acc: o.ok / o.pass, pass: o.pass / N, wideTouch: o.wideTouch / N, oppWideXg: o.oppWideXg / N, oppMidXg: o.oppMidXg / N, off: o.off / o.offN };
}
const b = play(null), v = play('invert'), pct = (x, y) => `${((x / y - 1) * 100).toFixed(1)}%`;
console.log(`none:   poss ${b.poss.toFixed(1)}% passes ${b.pass.toFixed(0)} (${(b.acc * 100).toFixed(1)}%) FB off-centre ${b.off.toFixed(2)} | opp wide touches ${b.wideTouch.toFixed(0)} wide xG ${b.oppWideXg.toFixed(3)} central xG ${b.oppMidXg.toFixed(3)}`);
console.log(`invert: poss ${v.poss.toFixed(1)}% passes ${v.pass.toFixed(0)} (${(v.acc * 100).toFixed(1)}%) FB off-centre ${v.off.toFixed(2)} | opp wide touches ${v.wideTouch.toFixed(0)} wide xG ${v.oppWideXg.toFixed(3)} central xG ${v.oppMidXg.toFixed(3)}`);
check(v.off < b.off - 0.12, `inverted full-backs come inside with the ball (${b.off.toFixed(2)} -> ${v.off.toFixed(2)} from the centre line)`);
// Engine 6.0: +0.7 points over 600 paired games (several standard errors); more fouls now break play up a little.
check(v.poss > b.poss + 0.5, `more possession (${b.poss.toFixed(1)}% -> ${v.poss.toFixed(1)}%)`);
check(v.pass > b.pass * 1.05 && v.acc > b.acc + 0.008, `more and safer passes (${pct(v.pass, b.pass)}, accuracy +${((v.acc - b.acc) * 100).toFixed(1)} pts)`);
check(v.wideTouch > b.wideTouch * 1.03, `the opposition get into the space out wide (${pct(v.wideTouch, b.wideTouch)} touches)`);
check(v.oppWideXg > b.oppWideXg * 1.04, `and make more of it (wide xG against ${pct(v.oppWideXg, b.oppWideXg)})`);
// Paired by seed: the per-game difference has a standard error of about 2% of central xG, so a fixed bound fails on
// noise (it did in 6.4: +2.7% after -1.0% before). The check: not clearly worse (under two standard errors).
const dm = v.mid.map((x, i) => x - b.mid[i]), mdm = dm.reduce((t, x) => t + x, 0) / N, sdm = Math.sqrt(dm.reduce((t, x) => t + (x - mdm) ** 2, 0) / (N - 1) / N);
check(mdm < 2 * sdm, `the middle stays as well covered (central xG against ${pct(v.oppMidXg, b.oppMidXg)}, ${mdm >= 0 ? '+' : ''}${mdm.toFixed(3)} ± ${sdm.toFixed(3)} a game)`);
process.exit(fails ? 1 : 0);
