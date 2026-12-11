// Quick formation balance check: each formation (balanced instructions) vs random formations.
import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { bestXI } from '../src/core/ai.js';
import { FORMATION_NAMES } from '../src/core/player.js';
import { stream } from '../src/core/rng.js';
const N = +process.argv[2] || 3000, w = generateWorld('calibration-world'), sq = c => c.squad.map(id => w.players[id]);
const BASE = { mentality: 'Balanced', style: 'Possession', press: 'Medium', width: 'Balanced' };
for (const f of FORMATION_NAMES) {
  const rng = stream('fq', f); let pts = 0, xf = 0, xa = 0;
  for (let i = 0; i < N; i++) {
    const d = rng.int(0, 3), pool = w.clubs.filter(c => c.division === d), A = rng.pick(pool); let B = rng.pick(pool); while (B === A) B = rng.pick(pool);
    const of = rng.pick(FORMATION_NAMES), ap = sq(A), bp = sq(B); for (const p of [...ap, ...bp]) p.fitness = 92;
    const sa = bestXI(ap, f), sb = bestXI(bp, of), home = rng.chance(0.5);
    const cA = { club: A, players: ap, ...sa, tactics: { ...BASE, formation: f } }, cB = { club: B, players: bp, ...sb, tactics: { ...BASE, formation: of } };
    const r = simulate({ seed: `fq${f}${i}`, home: home ? cA : cB, away: home ? cB : cA }), s = home ? 0 : 1;
    pts += r.score[s] > r.score[1 - s] ? 3 : r.score[s] === r.score[1 - s] ? 1 : 0; xf += r.stats[s].xg; xa += r.stats[1 - s].xg;
  }
  console.log(`${f.padEnd(8)} ppg ${(pts / N).toFixed(2)}  xG ${(xf / N).toFixed(2)}–${(xa / N).toFixed(2)}`);
}
