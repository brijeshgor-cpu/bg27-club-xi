// In-match player changes (swaps, moved positions, runs): only the future changes, the keeper stays, bad runs are refused, and roles matter.
import { previewWorld, newCareer, matchConfig, quickRound, SEASON_END } from '../src/core/career.js';
import { createMatch, step, finish, userShape } from '../src/core/engine.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const w = previewWorld('shape-test'), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'S');
const N = 480, cfgs = []; // 480: at 240 the swap check sat within one standard error of its threshold (engine 5.0)
while (cfgs.length < N) { const cfg = matchConfig(c, 'interactive'); if (cfg) cfgs.push(cfg); quickRound(c); if (c.round >= SEASON_END || c.sacked) { c.round = 0; c.sacked = false; } }
const key = e => [e.t, e.type, e.side, e.pid, e.xg].join();
let skipped = 0, pastSame = 0, futureDiff = 0, gkKept = 0, badRun = 0, noop = 0, logged = 0, xgBase = 0, xgSwap = 0, gBase = 0, gSwap = 0, xaBase = 0, xaSwap = 0;
for (const cfg of cfgs) {
  const u = 0;
  const a = createMatch(JSON.parse(JSON.stringify(cfg))), b = createMatch(JSON.parse(JSON.stringify(cfg)));
  for (let i = 0; i < 6; i++) { step(a); step(b); }
  const side = b.sides[u], gk = side.onPitch.find(p => p.role === 'GK'), st = side.onPitch.find(p => p.role === 'ST'), cb = side.onPitch.find(p => p.role === 'CB');
  if (!gk || !st || !cb) { skipped++; continue; } // a red card or injury in the first minutes can leave no striker
  if (!userShape(b, u, [{ id: st.p.id, run: st.run }])) noop++;
  const before = b.events.length;
  const ok = userShape(b, u, [
    { id: st.p.id, role: 'CB', slot: cb.slot, slotI: cb.slotI, run: 'overlap' }, // not a centre-back run: refused
    { id: cb.p.id, role: 'ST', slot: st.slot, slotI: st.slotI, run: null },
    { id: gk.p.id, role: 'ST', slot: [0.5, 0.8] },
  ], 'test');
  if (ok && b.events.length === before + 1 && b.events[before].shape === 'test') logged++;
  if (gk.role === 'GK') gkKept++;
  if (st.run === null && st.role === 'CB') badRun++;
  const t0 = a.t;
  const ra = finish(a), rb = finish(b);
  const pa = ra.events.filter(e => e.t < t0).map(key).join('|'), pb = rb.events.filter(e => e.t < t0 && e.type !== 'tactic').map(key).join('|');
  if (pa === pb) pastSame++;
  if (ra.events.filter(e => e.t >= t0).map(key).join('|') !== rb.events.filter(e => e.t >= t0 && e.type !== 'tactic').map(key).join('|')) futureDiff++;
  const lateXg = (r) => r.events.filter(e => e.t >= t0 && e.side === u && e.xg != null).reduce((s, e) => s + e.xg, 0);
  xgBase += lateXg(ra); xgSwap += lateXg(rb);
  const lateXa = (r) => r.events.filter(e => e.t >= t0 && e.side !== u && e.xg != null).reduce((s, e) => s + e.xg, 0);
  const lateG = (r) => r.events.filter(e => e.t >= t0 && e.side === u && e.type === 'goal').length;
  xaBase += lateXa(ra); xaSwap += lateXa(rb); gBase += lateG(ra); gSwap += lateG(rb);
}
const M = N - skipped; // matches actually tested
if (skipped) console.log(`  ${skipped} match(es) skipped: no striker, centre-back or keeper on the pitch at the change`);
check(pastSame === M, `play already simulated is untouched (${pastSame}/${M})`);
check(futureDiff > M * 0.9, `the rest of the match changes (${futureDiff}/${M})`);
check(noop === M, 'a change to nothing is not logged');
check(logged === M, 'each change is one tactical event with its description');
check(gkKept === M, 'the keeper stays in goal');
check(badRun === M, 'a run that does not suit the new role is refused');
// Engine 2.0: xG comes from where the shot is taken, so a centre-back up front still gets into similar spots; the cost
// shows in his finishing and at the other end, where the striker defends. The check is on the balance of the match.
console.log(`  swap: xG for ${xgBase.toFixed(1)} -> ${xgSwap.toFixed(1)}, against ${xaBase.toFixed(1)} -> ${xaSwap.toFixed(1)}, goals for ${gBase} -> ${gSwap}`);
check(xgSwap - xaSwap < xgBase - xaBase - 0.05 * M, `putting the centre-back up front and the striker at the back costs chances (xG difference ${(xgBase - xaBase).toFixed(1)} -> ${(xgSwap - xaSwap).toFixed(1)} over ${M} matches)`);
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
