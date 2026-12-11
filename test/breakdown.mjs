import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { setupPair } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
const N = +process.argv[2] || 10000;
const w = generateWorld('calib'); const sq = c => c.squad.map(id => w.players[id]); const rng = stream('b');
const agg = {};
const add = (k, pts, gf, ga) => { const a = agg[k] ||= { n: 0, pts: 0, gf: 0, ga: 0 }; a.n++; a.pts += pts; a.gf += gf; a.ga += ga; };
for (let i = 0; i < N; i++) {
  const div = rng.int(0, 3); const pool = w.clubs.filter(c => c.division === div);
  const h = rng.pick(pool); let a = rng.pick(pool); while (a === h) a = rng.pick(pool);
  const hp = sq(h), ap = sq(a); for (const p of [...hp, ...ap]) p.fitness = 85 + rng.int(0, 15);
  const [hs, as] = setupPair(h, hp, a, ap, rng);
  const r = simulate({ seed: 'b' + i, home: { club: h, players: hp, xi: hs.xi, subs: hs.subs, tactics: hs.tactics }, away: { club: a, players: ap, xi: as.xi, subs: as.subs, tactics: as.tactics } });
  const [x, y] = r.score;
  for (const [t, gf, ga, side] of [[hs.tactics, x, y, 'H'], [as.tactics, y, x, 'A']]) {
    const pts = gf > ga ? 3 : gf === ga ? 1 : 0;
    for (const k of ['formation', 'mentality', 'style', 'press', 'width']) add(`${side} ${k}=${t[k]}`, pts, gf, ga);
  }
}
for (const [k, a] of Object.entries(agg).sort()) console.log(k.padEnd(28), String(a.n).padStart(6), (a.pts / a.n).toFixed(2), (a.gf / a.n).toFixed(2), (a.ga / a.n).toFixed(2));
