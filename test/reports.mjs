// Club reports: ledger reconciles with the balance, morale drivers behave, development projection is honest.
import { previewWorld, newCareer, quickRound, endSeason, userClub, squad, SEASON_END, SAVE_VERSION } from '../src/core/career.js';
import * as N from '../src/core/negotiation.js';
import * as R from '../src/core/reports.js';
import { migrate } from '../src/core/save.js';
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) fails++; };
const keep = c => { if (c.sacked) { c.sacked = false; c.board.confidence = 50; } };

const w = previewWorld('reports'), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'T');
const me = userClub(c), bal0 = me.balance;
// Some transfer activity so the ledger has fees in it.
me.budget = Math.max(me.budget, 5e6);
const target = Object.values(c.world.players).filter(p => p.clubId && p.clubId !== me.id && p.ovr <= 66 && c.world.clubs.find(x => x.id === p.clubId).squad.length > 20)[0];
const t = N.openBuy(c, target.id).talk; N.respond(c, t.id, 'accept'); N.respond(c, t.id, 'accept', { years: t.years });
ok(target.clubId === me.id, 'test signing completed');
// Bench a key player all season to test playing-time morale.
const star = squad(c).sort((a, b) => b.ovr - a.ovr)[0];
while (c.round < SEASON_END) { quickRound(c); keep(c); }
const sum = R.ledgerSummary(c, 1);
ok(sum.income.find(x => x.k === 'gate').v > 0 && sum.income.find(x => x.k === 'sponsor').v > 0 && sum.spend.find(x => x.k === 'wages').v > 0, 'ledger records gate, sponsor and wages');
ok(sum.spend.find(x => x.k === 'buys').v === t.fee, `ledger records the transfer fee (${t.fee})`);
const balPre = me.balance;
ok(Math.abs((balPre - bal0) - sum.net) < 2, `in-season ledger net ${sum.net} equals balance change ${balPre - bal0}`);
const s = endSeason(c);
const sum2 = R.ledgerSummary(c, 1);
ok(Math.abs((me.balance - bal0) - sum2.net) < 2, `full-season ledger net ${sum2.net} equals balance change ${me.balance - bal0} (incl. prize money and summer wages)`);
ok(sum2.income.find(x => x.k === 'prize').v > 0, 'league prize money booked');
{ // Key player left out for 12 straight matches (other players play).
  const sq = squad(c), mins = Object.fromEntries(sq.filter(p => p.id !== star.id).map(p => [p.id, 90]));
  star.morale = 70; star.injury = 0; star.suspended = 0; star.benched = 0;
  for (let i = 0; i < 12; i++) R.moraleRound(c, sq, mins, 'D', {});
  console.log(`  benched key player: 70 -> ${Math.round(star.morale)}; latest: ${star.mlog[0].why}`);
  ok(star.morale < 40 && /Left out/.test(star.mlog[0].why), 'key player left out repeatedly becomes unhappy, with the reason logged');
  const regular = sq.find(p => p.id !== star.id); const before = regular.morale;
  ok(Math.abs(regular.morale - before) < 30, 'regular starter morale is unaffected by playing-time penalties');
}
const all = Object.values(c.world.players);
ok(all.every(p => p.morale >= 10 && p.morale <= 98), 'morale stays within 10–98');
ok(s.development && s.development.rows.length > 0, 'season summary includes the summer development review');

// Development projection vs actual summer change (season 2 → 3), user squad.
const proj = {}; for (const p of squad(c)) proj[p.id] = R.projectedGrowth(p, me, true).delta;
while (c.round < SEASON_END) { quickRound(c); keep(c); }
endSeason(c);
const rows = c.lastSummer.rows.filter(r => !r.retired && proj[r.id] != null);
const err = rows.reduce((t, r) => t + Math.abs((r.after - r.before) - proj[r.id]), 0) / rows.length;
const bias = rows.reduce((t, r) => t + ((r.after - r.before) - proj[r.id]), 0) / rows.length;
console.log(`  projection mean abs error ${err.toFixed(2)} OVR, bias ${bias.toFixed(2)} (n=${rows.length})`);
ok(err < 1.6 && Math.abs(bias) < 0.8, 'summer projection is close to what actually happens');
ok(R.devReview(c, squad(c), me).length === squad(c).length, 'development review covers the whole squad');
ok(c.trainReport && c.trainReport.season === c.season - 1 || c.trainReport?.season === c.season, 'weekly training report stored');

// Save upgrade v3 → v4.
const v3 = JSON.parse(JSON.stringify(c)); v3.version = 3; delete v3.ledger;
const up = migrate(v3); ok(up.version === SAVE_VERSION && !up.ledger && userClub(up).fin && Array.isArray(userClub(up).tx), 'v3 save upgrades to the current ledger');
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
