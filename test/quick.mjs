import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { setupPair } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
const N = +process.argv[2] || 20000;
const w = generateWorld('calib');
const sq = c => c.squad.map(id => w.players[id]);
const rng = stream('q');
let g = 0, hw = 0, d = 0, aw = 0, z = 0, shots = 0, onT = 0, xg = 0, cards=0, reds=0, inj=0;
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const div = rng.int(0, 3);
  const pool = w.clubs.filter(c => c.division === div);
  const h = rng.pick(pool); let a = rng.pick(pool); while (a === h) a = rng.pick(pool);
  const hp = sq(h), ap = sq(a);
  for (const p of [...hp, ...ap]) p.fitness = 85 + rng.int(0, 15);
  const [hs, as] = setupPair(h, hp, a, ap, rng);
  const r = simulate({ seed: 'm' + i, home: { club: h, players: hp, xi: hs.xi, subs: hs.subs, tactics: hs.tactics }, away: { club: a, players: ap, xi: as.xi, subs: as.subs, tactics: as.tactics } });
  const [x, y] = r.score; g += x + y; if (x > y) hw++; else if (x === y) { d++; if (!x) z++; } else aw++;
  shots += r.stats[0].shots + r.stats[1].shots; onT += r.stats[0].onTarget + r.stats[1].onTarget; xg += r.stats[0].xg + r.stats[1].xg;
  cards += r.stats[0].yellows + r.stats[1].yellows; reds += r.stats[0].reds + r.stats[1].reds; inj += r.injuries.length;
}
const pc = v => (v / N * 100).toFixed(1) + '%';
console.log({ N, ms: Date.now() - t0, goals: (g / N).toFixed(2), xg: (xg / N).toFixed(2), home: pc(hw), draw: pc(d), away: pc(aw), nil: pc(z), shotsTeam: (shots / N / 2).toFixed(1), onTpct: (onT / shots * 100).toFixed(0), yellows: (cards/N).toFixed(2), reds: (reds/N).toFixed(3), inj: (inj/N).toFixed(2) });
