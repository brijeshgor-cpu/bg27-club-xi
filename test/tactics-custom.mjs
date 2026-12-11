// Custom formations (areas, roles, names) and player runs (no run = no change; runs move play the right way).
import { FORMATIONS, ZONE_OF, placeIn, shapeName, setCustomFormation, CUSTOM } from '../src/core/player.js';
import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { setupPair } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
let fails = 0; const check = (ok, msg) => { if (!ok) { fails++; console.log('FAIL', msg); } };
for (const [k, v] of Object.entries(FORMATIONS)) {
  check(shapeName(v) === k, `${k} is named ${shapeName(v)}`);
  check(v.every(([r, x, y]) => placeIn(ZONE_OF[r], x, y)[0] === r), `${k} keeps its roles in the editor`);
}
for (const [r, x, y] of [['ST', 0.5, 0.1], ['CB', 0.5, 0.9], ['CM', 0.5, 0.95], ['FB', 0.05, 0.6]]) {
  const [nr, , ny] = placeIn(ZONE_OF[r], x, y);
  check(ZONE_OF[nr] === ZONE_OF[r], `${r} dragged to ${y} stays in its area (got ${nr} at ${ny})`);
}
const world = generateWorld('custom-test'), sq = c => c.squad.map(id => world.players[id]);
const games = [];
for (let k = 0; k < 300; k++) { const r = stream('ct', k), cl = world.clubs.filter(c => c.division === 1), h = cl[r.int(0, 19)], a = cl[(r.int(0, 18) + 1 + cl.indexOf(h)) % 20]; const [hs, as] = setupPair(h, sq(h), a, sq(a), r); games.push({ k, h, a, hs, as }); }
function play(runsFor, formation) {
  let sh = 0, tot = 0, ast = 0, xf = 0; const out = [];
  for (const g of games) {
    const f = formation || g.hs.tactics.formation, roles = FORMATIONS[f].map(s => s[0]), runs = roles.map(r => runsFor?.[r] ?? null);
    const res = simulate({ seed: `ct|${g.k}`, neutral: false, home: { club: g.h, players: sq(g.h), xi: g.hs.xi, subs: [], tactics: { ...g.hs.tactics, formation: f, runs } }, away: { club: g.a, players: sq(g.a), xi: g.as.xi, subs: [], tactics: g.as.tactics } });
    out.push(JSON.stringify(res.score) + res.stats[0].xg);
    const ids = new Set(g.hs.xi.filter((id, i) => runsFor?.[roles[i]]));
    for (const p of res.players.filter(p => p.side === 0)) { tot += p.shots; if (ids.has(p.id)) { sh += p.shots; ast += p.assists; } }
    xf += res.stats[0].xg;
  }
  return { share: sh / Math.max(1, tot), ast, xf, out };
}
const base = play(null), invalid = play({ GK: 'overlap', CB: 'inside' });
check(base.out.join() === invalid.out.join(), 'runs that do not fit a role change nothing');
const tag = rf => Object.fromEntries(Object.keys(rf).map(k => [k, '__none']));
for (const [rf, test, what] of [
  [{ CM: 'beyond' }, (o, b) => o.share > b.share * 1.25, 'Run beyond raises central midfielders\' share of shots'],
  [{ WG: 'inside' }, (o, b) => o.share > b.share * 1.1, 'Cut inside raises wingers\' share of shots'],
  [{ FB: 'overlap' }, (o, b) => o.ast > b.ast * 1.2, 'Overlap raises full-backs\' assists'],
  [{ ST: 'drop' }, (o, b) => o.share < b.share * 0.92 && o.ast > b.ast, 'Drop deep: fewer shots, more assists for strikers'],
]) { const b = play(tag(rf)), o = play(rf); check(test(o, b), `${what} (share ${(b.share * 100).toFixed(1)}% -> ${(o.share * 100).toFixed(1)}%, assists ${b.ast} -> ${o.ast})`); }
// A custom shape plays: move a central midfielder into the hole.
const f = FORMATIONS['4-3-3'].map(s => [...s]); f[5] = placeIn('mid', 0.42, 0.6); setCustomFormation(f);
check(FORMATIONS[CUSTOM] && shapeName(FORMATIONS[CUSTOM]) === '4-2-1-3', `custom shape named ${shapeName(FORMATIONS[CUSTOM])}`);
const cu = play(null, CUSTOM); check(cu.out.length === games.length && cu.out.join() !== base.out.join(), 'a custom shape is played by the engine');
setCustomFormation(null);
console.log(fails ? `tactics-custom: ${fails} failure(s)` : 'tactics-custom: all checks passed');
process.exit(fails ? 1 : 0);
