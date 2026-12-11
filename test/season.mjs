// Season review: its numbers must agree with the league table, ledger, cup bracket and board.
import { previewWorld, newCareer, quickRound, endSeason, SEASON_END, userClub, divTable } from '../src/core/career.js';
import { boardVerdict, awards, REVIEWS_KEPT } from '../src/core/season.js';
import { ledgerSummary } from '../src/core/reports.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };

const w = previewWorld('season-review');
const c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'Reviewer');
const grades = {};
let checked = 0;
for (let s = 0; s < 14; s++) {
  while (c.round < SEASON_END) { quickRound(c); if (c.sacked) { c.sacked = false; c.board.confidence = 50; } }
  const table = divTable(c, userClub(c).division), conf = c.board.confidence, season = c.season;
  const sum = endSeason(c), rv = sum.review;
  const sacked = rv.board.sacked;
  if (sacked) { check(rv.next === null && rv.board.grade === 'F', `S${season}: sacked review has verdict F and no next season`); c.sacked = false; c.board.confidence = 50; }
  grades[rv.board.grade] = (grades[rv.board.grade] || 0) + 1;
  {
    checked++;
    const row = table.find(r => r.id === rv.table.find(t => t.user).id);
    check(rv.season === season && rv.pos === sum.pos && rv.pts === row.pts, `S${season}: position ${rv.pos} and ${rv.pts} pts match the table`);
    check(rv.record.w * 3 + rv.record.d === rv.pts && rv.record.p === 38 && rv.record.gf === row.gf, `S${season}: record ${rv.record.w}-${rv.record.d}-${rv.record.l} adds up`);
    check(rv.table.length === 20 && rv.table.filter(t => t.user).length === 1, `S${season}: full division table with the user marked`);
    const led = ledgerSummary(c, season);
    check(rv.finance.net === led.net && rv.finance.tin === led.tin, `S${season}: finance net ${Math.round(rv.finance.net / 1e3)}k matches the ledger`);
    check(rv.board.before === Math.round(conf) && (sacked || rv.board.after === Math.round(c.board.confidence)), `S${season}: board ${rv.board.before} → ${rv.board.after}`);
    const won = rv.cup.run.filter(r => r.won).length;
    check(rv.cup.run.length === 0 ? rv.cup.finish == null || rv.cup.finish === 'Qualifying round' || rv.cup.run.length === 0 : (rv.cup.finish === 'Winners') === (won === rv.cup.run.length && rv.cup.run.at(-1).round === 'Final'), `S${season}: cup run (${rv.cup.run.map(r => `${r.score}${r.won ? 'W' : 'L'}`).join(' ')}) agrees with "${rv.cup.finish}"`);
    check(rv.cup.run.slice(0, -1).every(r => r.won), `S${season}: every cup tie before the last was won`);
    const a = rv.awards, apps = rv.squadStats;
    check(!a.scorer || a.scorer.goals === Math.max(...apps.map(p => p.goals)), `S${season}: top scorer ${a.scorer?.name} (${a.scorer?.goals})`);
    check(!a.player || a.player.apps >= 10 || apps.every(p => p.apps < 10), `S${season}: player of the season ${a.player?.name} played ${a.player?.apps}`);
    if (!sacked) check(rv.next && rv.next.season === season + 1 && rv.next.objective.label === c.board.objective.label && rv.next.budget === userClub(c).budget, `S${season}: next season objective "${rv.next?.objective.label}"`);
    check(rv.elsewhere.length === 4 && rv.elsewhere.slice(1).every(e => e.up.length === 3) && rv.elsewhere.slice(0, 3).every(e => e.down.length === 3), `S${season}: promotions and relegations in every division`);
    if (!sacked) check((rv.promoted || rv.relegated) === (rv.next.division !== rv.division), `S${season}: division change ${rv.division} → ${rv.next.division}`);
  }
}
check(c.reviews.length === REVIEWS_KEPT && c.reviews.at(-1).season === c.season - 1, `keeps the last ${REVIEWS_KEPT} reviews (S${c.reviews[0].season}–S${c.reviews.at(-1).season})`);
const kb = JSON.stringify(c.reviews).length / 1024;
check(kb < 120, `reviews take ${kb.toFixed(0)} KB of the save`);
console.log('checked seasons', checked, 'grades', JSON.stringify(grades));

// Verdict rules.
const base = { pos: 5, target: 6, met: true, promoted: false, relegated: false, champion: false, cup: null, net: 1e5, balance: 5e6, before: 50, after: 68, sacked: false, division: 1 };
check(boardVerdict(base).grade === 'B', 'met objective by one place: B');
check(boardVerdict({ ...base, pos: 2 }).grade === 'A', 'beat the target by four: A');
check(boardVerdict({ ...base, pos: 1, champion: true, promoted: true }).grade === 'A+', 'champions: A+');
check(boardVerdict({ ...base, pos: 8, met: false }).grade === 'C', 'missed by two: C');
check(boardVerdict({ ...base, pos: 13, met: false }).grade === 'D', 'missed by seven: D');
check(boardVerdict({ ...base, pos: 19, met: false, relegated: true }).grade === 'E', 'relegated: E');
check(boardVerdict({ ...base, sacked: true }).grade === 'F', 'sacked: F');
check(boardVerdict({ ...base, net: -3e6, balance: -1e6 }).lines.some(l => /debt/.test(l)), 'debt is mentioned');
check(boardVerdict({ ...base, cup: 'Winners' }).lines.some(l => /Cup/.test(l)), 'a cup win is mentioned');
// Awards ignore short cameos.
const aw = awards([{ id: 'a', name: 'Cameo', age: 25, apps: 2, goals: 0, assists: 0, avg: 8.5 }, { id: 'b', name: 'Regular', age: 20, apps: 30, goals: 9, assists: 4, avg: 7.0 }, { id: 'c', name: 'Vet', age: 31, apps: 25, goals: 1, assists: 7, avg: 7.2 }]);
check(aw.player.name === 'Vet' && aw.young.name === 'Regular' && aw.scorer.name === 'Regular' && aw.assists.name === 'Vet', 'awards: minimum games, young player, scorers');
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
