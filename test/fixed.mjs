import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { bestXI } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
const N = +process.argv[2] || 4000;
const T = JSON.parse(process.argv[3] || '{}'), T2 = JSON.parse(process.argv[4] || process.argv[3] || '{}');
const base = { formation: '4-3-3', mentality: 'Balanced', style: 'Possession', press: 'Medium', width: 'Balanced' };
const w = generateWorld('calib'); const sq = c => c.squad.map(id => w.players[id]); const rng = stream('f');
let g=0,hw=0,d=0,aw=0,sh=[0,0],xg=[0,0],poss=0;
for (let i = 0; i < N; i++) {
  const div = rng.int(0, 3); const pool = w.clubs.filter(c => c.division === div);
  const h = rng.pick(pool); let a = rng.pick(pool); while (a === h) a = rng.pick(pool);
  const ta = { ...base, ...T }, tb = { ...base, ...T2 };
  const hs = bestXI(sq(h), ta.formation), as = bestXI(sq(a), tb.formation);
  const r = simulate({ seed: 'x' + i, home: { club: h, players: sq(h), xi: hs.xi, subs: hs.subs, tactics: ta, auto:{subs:true,tactics:false} }, away: { club: a, players: sq(a), xi: as.xi, subs: as.subs, tactics: tb, auto:{subs:true,tactics:false} } });
  const [x, y] = r.score; g += x + y; if (x > y) hw++; else if (x === y) d++; else aw++;
  sh[0]+=r.stats[0].shots; sh[1]+=r.stats[1].shots; xg[0]+=r.stats[0].xg; xg[1]+=r.stats[1].xg; poss+=r.stats[0].poss;
}
const pc = v => (v / N * 100).toFixed(1);
console.log(`goals ${(g/N).toFixed(2)} H/D/A ${pc(hw)}/${pc(d)}/${pc(aw)} shots ${(sh[0]/N).toFixed(1)}-${(sh[1]/N).toFixed(1)} xg ${(xg[0]/N).toFixed(2)}-${(xg[1]/N).toFixed(2)} poss ${(poss/N).toFixed(0)}`);
