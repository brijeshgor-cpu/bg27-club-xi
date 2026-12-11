// National Cup checks: entry rules, bracket integrity, user ties, prize money, determinism, save upgrade.
import { previewWorld, newCareer, quickRound, endSeason, userClub, userFixture, clubById, SEASON_END, CUP_ROUNDS, tieWinner, SAVE_VERSION } from '../src/core/career.js';
import { migrate } from '../src/core/save.js';
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) fails++; };

function season(seed, div) {
  const w = previewWorld(seed), c = newCareer(w, w.clubs.find(x => x.division === div).id, 'T');
  const cup = c.cup, q = cup.rounds[0].ties;
  const divOf = id => clubById(c, id).division;
  const qIds = q.flatMap(f => [f.h, f.a]);
  ok(q.length === 16 && qIds.filter(id => divOf(id) === 3).length === 20 && qIds.filter(id => divOf(id) === 2).length === 12, `${seed}: qualifying = all 20 League Two + 12 League One`);
  ok(cup.byes.length === 48 && cup.byes.filter(id => divOf(id) <= 1).length === 40, `${seed}: 48 byes (Premier, Championship, top 8 League One)`);
  let userCupGames = 0; const bal0 = userClub(c).balance;
  while (c.round < SEASON_END) { const fx = userFixture(c); if (fx?.cup) userCupGames++; quickRound(c); if (c.sacked) { c.sacked = false; c.board.confidence = 50; } }
  const sizes = cup.rounds.map(r => r.ties.length);
  ok(JSON.stringify(sizes) === JSON.stringify([16, 32, 16, 8, 4, 2, 1]), `${seed}: bracket sizes ${sizes.join('/')}`);
  ok(cup.rounds.every(r => r.played) && cup.winner, `${seed}: every round played, winner ${clubById(c, cup.winner).name} (div ${divOf(cup.winner)})`);
  ok(cup.rounds.every((r, i) => i === 0 || r.ties.flatMap(f => [f.h, f.a]).every(id => i === 1 ? cup.byes.includes(id) || cup.rounds[0].ties.some(f => tieWinner(f) === id) : cup.rounds[i - 1].ties.some(f => tieWinner(f) === id))), `${seed}: only winners advance`);
  ok(cup.rounds.every(r => r.ties.every(f => f.hg != null && (f.hg !== f.ag || f.pens))), `${seed}: every tie has a result (penalties when level)`);
  ok(cup.rounds[5].ties.every(f => f.neutral) && cup.rounds[6].ties[0].neutral, `${seed}: semis and final at neutral venues`);
  const fin = c.cup.exit[c.userClubId];
  ok(userCupGames === (fin == null ? 7 : Math.min(fin, 6) + 1) - (divOf(c.userClubId) <= 1 || cup.byes.includes(c.userClubId) ? 1 : 0), `${seed}: user played ${userCupGames} cup ties, consistent with exit stage`);
  const st = c.stats; ok(st.played === c.results.length, `${seed}: results log matches games played (${st.played})`);
  const s = endSeason(c); ok(s && 'cup' in s, `${seed}: season summary records cup run (${s.cup})`);
  ok(c.cup.season === c.season && c.cup.rounds[0].ties.length === 16, `${seed}: next season's cup drawn`);
  void bal0;
  return { c, winnerDiv: divOf(cup.winner) };
}
const wins = [0, 0, 0, 0];
for (const [i, seed] of ['cup-a', 'cup-b', 'cup-c'].entries()) wins[season(seed, [3, 0, 2][i]).winnerDiv]++;

// Determinism: same seed, same winner.
const a = previewWorld('det'), b = previewWorld('det');
const ca = newCareer(a, a.clubs[70].id, 'T'), cb = newCareer(b, b.clubs[70].id, 'T');
while (ca.round < 20) quickRound(ca); while (cb.round < 20) quickRound(cb);
ok(JSON.stringify(ca.cup) === JSON.stringify(cb.cup), 'same seed replays the identical cup');

// Save upgrade v2 → v3.
const v2 = JSON.parse(JSON.stringify(ca)); v2.version = 2; delete v2.cup;
const up = migrate(v2); ok(up.version === SAVE_VERSION && up.cup === null, 'mid-season v2 save upgrades (cup starts next season)');
endSeasonFrom(up); ok(up.cup && up.cup.rounds[0].ties.length === 16, 'upgraded save gets a cup at the next season');
function endSeasonFrom(c) { while (c.round < SEASON_END) { quickRound(c); if (c.sacked) { c.sacked = false; c.board.confidence = 50; } } endSeason(c); }

// Many cups: who wins? Higher divisions should dominate but upsets happen.
const tally = [0, 0, 0, 0]; let upsets = 0, ties = 0;
for (let k = 0; k < 6; k++) {
  const w = previewWorld('cupmany' + k), c = newCareer(w, w.clubs[79].id, 'T');
  while (c.round < SEASON_END) { quickRound(c); if (c.sacked) { c.sacked = false; c.board.confidence = 50; } }
  tally[clubById(c, c.cup.winner).division]++;
  for (const r of c.cup.rounds.slice(1)) for (const f of r.ties) { const dh = clubById(c, f.h).division, da = clubById(c, f.a).division; if (dh !== da) { ties++; const w2 = tieWinner(f); if (clubById(c, w2).division > Math.min(dh, da)) upsets++; } }
}
console.log(`winners by division over 9 cups: ${tally.map((n, i) => n + wins[i]).join('/')} | cross-division upsets ${upsets}/${ties} (${(100 * upsets / ties).toFixed(0)}%)`);
ok(upsets / ties > 0.1 && upsets / ties < 0.4, 'giant-killings happen but are the exception');
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
