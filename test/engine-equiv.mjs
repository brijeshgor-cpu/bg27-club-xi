// Presentation fields added to match events must not change any result.
// Usage: node test/engine-equiv.mjs <path to an older src/core> [matches]
import { previewWorld, newCareer, matchConfig, quickRound, SEASON_END } from '../src/core/career.js';
const NEW = await import('../src/core/engine.js');
const OLD = await import(process.argv[2] + '/engine.js');
const N = +(process.argv[3] || 2000);
const w = previewWorld('equiv'), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'Eq');
const strip = r => JSON.stringify({ score: r.score, stats: r.stats.map(s => ({ ...s })), players: r.players.map(p => [p.id, p.rating, p.goals, p.assists, p.shots, p.saves, p.mins]), inj: r.injuries,
  ev: r.events.filter(e => !['corner', 'attack'].includes(e.type)).map(e => [e.min, e.type, e.side, e.pid, e.xg]) });
let same = 0, diff = 0, n = 0;
const cfgs = [];
while (cfgs.length < N) {
  const cfg = matchConfig(c, 'instant');
  if (cfg) for (let k = 0; k < 4 && cfgs.length < N; k++) cfgs.push({ ...cfg, seed: `${cfg.seed}|k${k}` });
  quickRound(c); if (c.round >= SEASON_END || c.sacked) { c.round = 0; c.sacked = false; }
}
for (const cfg of cfgs) {
  // Also exercise in-match changes half the time.
  const run = E => { const st = E.createMatch(JSON.parse(JSON.stringify(cfg))); for (let i = 0; i < 9; i++) E.step(st); if (n % 2) { E.userTactics(st, 0, { mentality: 'Attacking', press: 'High' }); const out = st.sides[0].onPitch[5]?.p.id, inn = st.sides[0].bench[0]?.id; if (out && inn) E.userSub(st, 0, out, inn); } return E.finish(st); };
  const a = strip(run(OLD)), b = strip(run(NEW)); n++;
  if (a === b) same++; else { diff++; if (diff < 3) console.log('DIFF', cfg.seed); }
}
console.log(`${same}/${n} identical`);
process.exit(diff ? 1 : 0);
