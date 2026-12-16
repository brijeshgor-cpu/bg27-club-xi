// Finance ledger (F1): every club's books balance, nothing is posted twice, save/load and old saves keep the books,
// the clock dates postings by month, and the Finance read-outs (forecast, health, history) are consistent.
import { previewWorld, newCareer, quickRound, processRound, endSeason, userClub, takeJob, SEASON_END, SAVE_VERSION, LEAGUE_ROUNDS } from '../src/core/career.js';
import { post, audit, seasonBooks, totals, byMonth, setClock, CATS } from '../src/core/ledger.js';
import { migrate } from '../src/core/save.js';
import { dateOf, monthOf, seasonLabel } from '../src/core/calendar.js';
import * as F from '../src/core/fininfo.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const clone = x => JSON.parse(JSON.stringify(x));
const keep = c => { if (c.sacked) { c.sacked = false; c.board.confidence = 50; } }; // the board's verdict is not what this test checks

// Calendar
check(seasonLabel(1) === '2026/27' && dateOf(1, 0).getMonth() === 7 && dateOf(1, 37).getMonth() === 4, 'season 1 is 2026/27, running from August to May');
check(monthOf(1, 0) < monthOf(1, 20) && dateOf(1, SEASON_END).getMonth() === 5, 'season-end business is dated in June');

// A season and a half
const w = previewWorld('fin-test'), c = newCareer(w, w.clubs.find(x => x.division === 3).id, 'Fin');
const me = userClub(c), open0 = me.balance;
let g = 0; while (c.round < SEASON_END && g++ < 90) { quickRound(c); keep(c); }
endSeason(c);
g = 0; while (c.round < 12 && g++ < 30) { quickRound(c); keep(c); }
let bad = audit(c.world);
check(!bad.length, `all 80 clubs' books balance after a season and a half (${bad.length} problems${bad.length ? `: ${bad[0]}` : ''})`);
const s1 = seasonBooks(me, 1);
check(s1 && s1.open === open0 && s1.open + totals(s1.cur).net === s1.close, `season 1 closes at opening ${s1?.open} + net ${totals(s1?.cur).net} = ${s1?.close}`);
check(seasonBooks(me, 2).open === s1.close, 'season 2 opens where season 1 closed');
check((s1.cur.prize || 0) > 0 && (s1.cur.gate || 0) > 0 && (s1.cur.sponsor || 0) > 0 && (s1.cur.wages || 0) < 0, 'prize money, gates, sponsorship and wages are all on the books');
const months = byMonth(me);
check(months.length >= 10 && months.every((m, i) => !i || m.m > months[i - 1].m), `your transactions group into ${months.length} calendar months, in order`);
check(me.tx.every(t => CATS[t.cat]) && new Set(me.tx.map(t => t.id)).size === me.tx.length, 'every transaction has a known category and a unique id');

// Nothing twice: the same reference is ignored; a replayed round result is refused by the career.
const bal = me.balance, n = me.tx.length;
setClock(c.world, c.season, c.round);
post(c.world, me, 'otherIn', 1000, 'test', 'test:once'); post(c.world, me, 'otherIn', 1000, 'test', 'test:once');
check(me.balance === bal + 1000 && me.tx.length === n + 1, 'a posting with the same reference is only applied once');
post(c.world, me, 'otherOut', -1000, 'test undo', 'test:undo');
const before = JSON.stringify(me.fin), r0 = c.round;
const replay = processRound(c, { round: c.round - 1, season: c.season, phase: 'league', result: null }); // a stale result
check(replay === null && c.round === r0 && JSON.stringify(me.fin) === before, 'a replayed (stale) round result is refused and posts nothing');

// Save and load
const re = migrate(clone(c)), rme = userClub(re);
check(!audit(re.world).length && rme.balance === me.balance && rme.tx.length === me.tx.length, 'saving and loading keeps the books exactly (no duplicated transactions)');
g = 0; while (re.round < 20 && g++ < 30) quickRound(re);
check(!audit(re.world).length, 'a loaded career keeps the books balanced as it carries on');

// Old saves (v6: per-season totals only)
const v6 = clone(c); v6.version = 6; v6.ledger = { 1: { gate: 100, wages: -50 }, 2: { gate: 10 } };
for (const cl of v6.world.clubs) { delete cl.fin; delete cl.tx; delete cl.txSeq; delete cl.txOff; }
const up = migrate(v6), ume = userClub(up);
check(up.version === SAVE_VERSION && !up.ledger && !audit(up.world).length, `a v6 save upgrades to v${SAVE_VERSION} with balanced books`);
check(seasonBooks(ume, 1)?.cur.gate === 100 && seasonBooks(ume, 2).cur.gate === 10, 'and keeps its old season totals');

// Read-outs
const fc = F.forecast(c), h = F.health(c);
check(fc.end === fc.now + Object.values(fc.parts).reduce((t, v) => t + v, 0) && fc.parts.wages <= 0 && fc.parts.summer < 0, 'the forecast adds up and counts the summer wage bill');
check(h.i >= 0 && h.i <= 4 && F.HEALTH[h.i] === h.label && h.why, `financial health: ${h.label} (${h.why})`);
const H = F.history(c);
check(H.length === 2 && H[0].close === s1.close && H[1].live, 'history lists the finished season and the one in progress');
const P = F.period(c, 'season');
check(P && P.net === totals(seasonBooks(me, c.season).cur).net, 'the period totals match the ledger');

// A new job: the old club stops being itemised, the new one starts, and the books still balance.
c.offers = { list: [{ id: c.world.clubs.find(x => x.division === 2 && x.id !== me.id).id, need: 0 }] };
const r = takeJob(c, c.offers.list[0].id), nw = userClub(c);
check(r.ok && !me.tx && Array.isArray(nw.tx) && !audit(c.world).length, 'changing clubs moves the itemised ledger to the new club; books still balance');
g = 0; while (c.round < LEAGUE_ROUNDS && g++ < 40) { quickRound(c); keep(c); }
check(!audit(c.world).length, 'and stay balanced for the rest of the season');

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
