// Injuries in matches where you make your own changes: the spot stays open until you fill it or the next phase starts.
import { previewWorld, newCareer, matchConfig, quickRound, SEASON_END } from '../src/core/career.js';
import { createMatch, step, finish, userFill } from '../src/core/engine.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const w = previewWorld('inj-test'), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'I');
let seen = 0, firsts = 0, tenMen = 0, autoOk = 0, userOk = 0, picked = 0, keepers = 0, aiInstant = 0, aiInj = 0, n = 0;
while (seen < 40 && n < 6000) {
  const cfg = matchConfig(c, 'interactive'); quickRound(c); if (c.round >= SEASON_END || c.sacked) { c.round = 0; c.sacked = false; }
  if (!cfg) continue;
  for (let k = 0; k < 6 && seen < 40; k++) {
    const sc = { ...cfg, seed: `${cfg.seed}|i${k}` }; n++;
    const u = sc.home.auto.subs ? 1 : 0;
    const a = createMatch(JSON.parse(JSON.stringify(sc))), b = createMatch(JSON.parse(JSON.stringify(sc)));
    let same = true; // b matches a until you pick a different substitute in b
    while (!a.done) {
      const evA = step(a), evB = step(b);
      for (const e of evA.filter(e => e.type === 'injury')) {
        if (e.side !== u) { aiInj++; if (evA.some(x => x.type === 'sub' && x.pid2 === e.pid && x.reason === 'injury')) aiInstant++; else if (a.sides[e.side].subsUsed >= 5) aiInj--; continue; }
        const q = a.sides[u].pendingInj.find(q => q.id === e.pid);
        if (!q) { if (evA.some(x => x.type === 'sub' && x.pid2 === e.pid)) keepers++; continue; } // keeper, or the last phase
        seen++;
        if (a.sides[u].onPitch.length === 11 - a.sides[u].reds - a.sides[u].pendingInj.length && !a.sides[u].onPitch.some(p => p.p.id === e.pid)) tenMen++;
        // a: the assistant fills it when the next phase starts; b: you pick the lowest-rated sub on the bench
        const subs0 = a.sides[u].subsUsed, base = a.seg * 5, next = step(a);
        const auto = next.find(x => x.type === 'sub' && x.pid2 === e.pid);
        if (auto && auto.min > base && !auto.user && a.sides[u].subsUsed === subs0 + next.filter(x => x.type === 'sub' && x.side === u && x.reason === 'injury').length && /* two hurt in one phase: both filled */ a.sides[u].onPitch.some(p => p.p.id === auto.pid && p.role === q.role)) autoOk++;
        if (!same) continue;
        same = false; firsts++;
        const side = b.sides[u], pick = side.bench.filter(p => !side.usedBench.has(p.id)).sort((x, y) => x.ovr - y.ovr)[0];
        if (pick && userFill(b, u, e.pid, pick.id)) {
          const ev = b.events[b.events.length - 1];
          const okk = ev.type === 'sub' && ev.user && ev.pid === pick.id && side.onPitch.some(p => p.p.id === pick.id && p.role === q.role) && !side.pendingInj.some(x => x.id === e.pid);
          if (okk) userOk++; else console.log('user-miss', ev.type, ev.user, ev.pid === pick.id, side.onPitch.map(p => p.role).join(), q.role, side.pendingInj.length);
          if (!userFill(b, u, e.pid, pick.id)) picked++; // cannot fill twice
        }
        step(b);
      }
    }
    finish(a); finish(b);
  }
}
check(seen >= 20, `found ${seen} injuries to your players in ${n} matches`);
check(tenMen === seen, `your side plays a man short until the spot is filled (${tenMen}/${seen})`);
check(autoOk === seen, `if you do not choose, the assistant fills the spot at the next phase (${autoOk}/${seen})`);
check(userOk === firsts && picked === firsts, `you can choose the replacement yourself, once (${userOk}/${firsts})`);
check(aiInj > 0 && aiInstant === aiInj, `the computer's side still replaces injured players at once (${aiInstant}/${aiInj})`);
console.log(`replaced at once (keepers, or hurt in the last phase): ${keepers}`);
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
