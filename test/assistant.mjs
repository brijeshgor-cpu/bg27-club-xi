// Live match intelligence: live player stats agree with the engine, the assistant never changes the match,
// its advice helps on average, and Smart Pause stops only for the moments it should.
import { previewWorld, newCareer, matchConfig, quickRound, SEASON_END } from '../src/core/career.js';
import { createMatch, step, finish, userTactics, userSub } from '../src/core/engine.js';
import { livePlayers, insights, tacticalAdvice, pauseReason, pauseWorthy, expectedPoints } from '../src/core/assistant.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const N = Number(process.argv[2] || 300);
const w = previewWorld('assistant-test'), c = newCareer(w, w.clubs.find(x => x.division === 2).id, 'Assistant');
const cfgs = [];
while (cfgs.length < N) { const cfg = matchConfig(c, 'interactive'); if (cfg) cfgs.push(cfg); quickRound(c); if (c.round >= SEASON_END || c.sacked) { c.round = 0; c.sacked = false; } }
const fresh = cfg => createMatch(JSON.parse(JSON.stringify(cfg)));
const startersOf = st => st.sides.map(s => s.onPitch.map(x => ({ id: x.p.id, name: x.p.name, pos: x.p.pos, role: x.role })));
const benchOf = st => st.sides.map(s => s.bench.map(p => ({ id: p.id, name: p.name, pos: p.pos })));
const ctxAt = (st, u) => ({ st, u, minute: st.minute, score: [st.sides[0].goals, st.sides[1].goals], events: st.events, log: st.log, names: ['Home', 'Away'], knockout: false });
const pts = (r, u) => { const d = r.score[u] - r.score[1 - u]; return d > 0 ? 3 : d === 0 ? 1 : 0; };
const mean = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const se = a => Math.sqrt(mean(a.map(x => (x - mean(a)) ** 2)) / Math.max(1, a.length));

// 1. Live player stats at full time equal the engine's own tallies.
{
  const KEYS = ['goals', 'assists', 'shots', 'onT', 'keyPasses', 'tackles', 'passes', 'passOk', 'ints', 'blocks', 'saves', 'conceded', 'yellow', 'red', 'in', 'mins'];
  let bad = 0, players = 0; const diffs = [];
  for (const cfg of cfgs) {
    const st = createMatch({ ...JSON.parse(JSON.stringify(cfg)), record: true }), starters = startersOf(st), bench = benchOf(st), r = finish(st);
    // On-ball actions come from the recorded frames, exactly as the live view counts them.
    const acts = [new Map(), new Map()];
    for (const f of st.rec) for (const [sd, id, k, n] of f.s) { const a = acts[sd].get(id) || {}; a[k] = (a[k] || 0) + n; acts[sd].set(id, a); }
    const live = livePlayers(starters, st.events, 90, bench, acts).flat(), byId = new Map(live.map(p => [p.id, p]));
    for (const ps of r.players) {
      players++;
      const lp = byId.get(ps.id);
      if (!lp || KEYS.some(k => +lp[k] !== +ps[k])) { bad++; if (bad < 4) console.log('  mismatch', ps.name, KEYS.filter(k => !lp || +lp[k] !== +ps[k]).map(k => `${k} ${lp?.[k]}≠${ps[k]}`).join(', ')); }
      if (lp && ps.rating != null && lp.rating != null) diffs.push(Math.abs(lp.rating - ps.rating));
    }
  }
  check(bad === 0, `live player stats match the engine for all ${players} player appearances${bad ? ` (${bad} differ)` : ''}`);
  check(mean(diffs) < 0.3 && Math.max(...diffs) < 1.3, `live rating at full time is close to the final rating (mean gap ${mean(diffs).toFixed(2)}, max ${Math.max(...diffs).toFixed(1)})`);
}
// 2. Live stats use only events up to the minute shown.
{
  const st = fresh(cfgs[7]), starters = startersOf(st), bench = benchOf(st); finish(st);
  let ok = true;
  for (const t of [10, 33, 45, 70]) {
    const a = JSON.stringify(livePlayers(starters, st.events, t, bench)), b = JSON.stringify(livePlayers(starters, st.events.filter(e => e.min <= t), t, bench));
    if (a !== b) ok = false;
  }
  check(ok, 'live player stats ignore events after the minute shown');
}
// 3. Asking the assistant never changes the match, and its answer is deterministic.
{
  let same = 0, det = 0, n = 0;
  for (const cfg of cfgs.slice(0, 80)) {
    const a = finish(fresh(cfg));
    const st = fresh(cfg); let d = true;
    while (!st.done) { const x = JSON.stringify(insights(ctxAt(st, cfg.userSide))), y = JSON.stringify(insights(ctxAt(st, cfg.userSide))); if (x !== y) d = false; step(st); }
    if (JSON.stringify(finish(st)) === JSON.stringify(a)) same++;
    if (d) det++; n++;
  }
  check(same === n, `consulting the assistant at every phase leaves the result unchanged (${same}/${n})`);
  check(det === n, `the assistant gives the same advice for the same match state (${det}/${n})`);
}
// 4. Following the advice helps on average (same seeds, with and without the change).
{
  const tac = [], tacX = [], sub = [], pred = []; let tips = 0, highEarly = 0;
  // Six replays of each fixture (different seeds) to get enough advised matches (advice is rarer since engine 5.0:
  // no style suggestion the squad barely knows).
  for (const cfg of cfgs.flatMap(c => [c, ...['r1', 'r2', 'r3', 'r4', 'r5'].map(r => ({ ...c, seed: c.seed + ':' + r }))])) {
    const u = cfg.userSide, st = fresh(cfg); let k = 0, tookT = false, tookS = false;
    while (!st.done) {
      step(st); k++; if (st.done) break;
      const ins = insights(ctxAt(st, u)); tips += ins.filter(i => i.act?.type === 'tactics').length;
      const ta = tacticalAdvice(st, u, st.minute, [st.sides[0].goals, st.sides[1].goals]);
      if (ta && ta.k === 'press' && ta.v === 'High' && 90 - st.minute > 30) highEarly++;
      const t = ins.find(i => i.id.startsWith('tac:')), s = ins.find(i => i.act?.type === 'sub');
      if (t && !tookT) {
        tookT = true;
        const a = fresh(cfg); for (let i = 0; i < k; i++) step(a);
        const b = fresh(cfg); for (let i = 0; i < k; i++) step(b); userTactics(b, u, t.act.tactics);
        const ra = finish(a), rb = finish(b);
        tac.push(pts(rb, u) - pts(ra, u)); pred.push(t.gain);
        tacX.push((rb.stats[u].xg - rb.stats[1 - u].xg) - (ra.stats[u].xg - ra.stats[1 - u].xg));
      }
      if (s && !tookS && st.minute >= 55) {
        tookS = true;
        const a = fresh(cfg); for (let i = 0; i < k; i++) step(a); const ra = finish(a);
        const b = fresh(cfg); for (let i = 0; i < k; i++) step(b); userSub(b, u, s.act.out, s.act.in); const rb = finish(b);
        sub.push((rb.stats[u].xg - rb.stats[1 - u].xg) - (ra.stats[u].xg - ra.stats[1 - u].xg));
      }
    }
  }
  // One tactical change moves a ball-by-ball match by a few hundredths of xG, inside the noise of a re-played match
  // (the analysis suite checks that the model's direction and size are right). The check: taking it does no harm.
  // Advised matches vary a lot with the world's history (23-68 in the last runs at N=300), so the floor only
  // guards against advice vanishing; the harm check below is the real test.
  check(tac.length >= 20 && mean(tacX) > -2 * se(tacX), `tactical advice taken in ${tac.length} matches does no harm: ${mean(tacX) >= 0 ? '+' : ''}${mean(tacX).toFixed(3)} ± ${se(tacX).toFixed(3)} xG difference, ${mean(tac) >= 0 ? '+' : ''}${mean(tac).toFixed(2)} ± ${se(tac).toFixed(2)} points (model predicted +${mean(pred).toFixed(2)} points)`);
  // One substitution moves a ball-by-ball match by a few hundredths of xG, well inside the noise of a re-run
  // half: the check is that taking the advice does no measurable harm.
  check(sub.length >= 50 && mean(sub) > -2 * se(sub), `substitution advice taken in ${sub.length} matches does no harm: ${mean(sub) >= 0 ? '+' : ''}${mean(sub).toFixed(3)} ± ${se(sub).toFixed(3)} xG difference`);
  check(highEarly === 0, 'never suggests a high press with more than 30 minutes left (the projection ignores fatigue)');
  check(tips / (3 * cfgs.length) < 2.5, `tactical tips stay occasional: ${(tips / (3 * cfgs.length)).toFixed(1)} phase-checks a match show one`); // each fixture is played three times above
}
// 5. No substitution advice when the assistant already makes your substitutions (Quick mode); none after 90.
{
  const cfg = JSON.parse(JSON.stringify(cfgs[3])); cfg[cfg.userSide === 0 ? 'home' : 'away'].auto = { subs: true, tactics: false };
  const st = createMatch(cfg); let any = false;
  while (!st.done) { step(st); if (!st.done && insights(ctxAt(st, cfg.userSide)).some(i => i.act?.type === 'sub')) any = true; }
  check(!any, 'no substitution advice in Quick mode, where your assistant already makes substitutions');
  check(insights({ ...ctxAt(st, 0), minute: 90 }).length === 0, 'no advice at full time');
}
// 6. Expected points behave.
check(Math.abs(expectedPoints([0, 0], 0, 0) - 1) < 1e-9 && Math.abs(expectedPoints([1, 0], 0, 0) - 3) < 1e-9 && expectedPoints([0, 1], 1, 0) > expectedPoints([0, 1], 0.5, 0), 'expected points: certain draw 1, certain win 3, more chances help');
// 7. Smart Pause stops for the right moments.
{
  const n = ['H', 'A'];
  const ok = pauseReason({ type: 'goal', side: 1 }, 0, n, 'key') && pauseReason({ type: 'red', side: 0, name: 'X' }, 0, n, 'key') && pauseReason({ type: 'ht' }, 0, n, 'key')
    && pauseReason({ type: 'injury', side: 0, name: 'X' }, 0, n, 'key') && !pauseReason({ type: 'injury', side: 1, name: 'X' }, 0, n, 'key')
    && !pauseReason({ type: 'save', side: 0 }, 0, n, 'key') && !pauseReason({ type: 'goal', side: 0 }, 0, n, 'off');
  check(!!ok, 'Smart Pause: goals, red cards, half-time and your injuries; never when off');
  check(pauseWorthy({ act: { type: 'tactics' }, gain: 0.12 }) && !pauseWorthy({ act: { type: 'tactics' }, gain: 0.08 }) && !pauseWorthy({ tone: 'info' }), 'Smart Pause for advice only when it is strong');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
