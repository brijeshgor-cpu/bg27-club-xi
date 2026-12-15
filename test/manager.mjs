// Reputation, board and job market over long careers played by the assistant (auto-pick, no transfers).
import { previewWorld, newCareer, quickRound, endSeason, SEASON_END, userClub, squad, takeJob, strengthRank, divTable, clubById } from '../src/core/career.js';
import { seasonRepChange, sackLine, pickOffers, clubNeed, repTier } from '../src/core/manager.js';
import { requestState, makeRequest, driverList, boardRound } from '../src/core/board.js';
import { migrate } from '../src/core/save.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const SEASONS = +(process.argv[2] || 8);

const early = { seasons: 0, sacks: 0 };
const tot = { seasons: 0, midSack: 0, endSack: 0, ult: 0, ultPass: 0, moves: 0, stepUps: 0, offersSeen: 0, reviews: 0, noOffer: 0 };
const reps = [];
for (const [seed, div] of [['mgr-a', 3], ['mgr-b', 2], ['mgr-c', 1], ['mgr-d', 0], ['mgr-e', 3], ['mgr-f', 2], ['mgr-g', 1], ['mgr-h', 0]]) {
  const w = previewWorld(seed), cl = w.clubs.filter(x => x.division === div)[7];
  const c = newCareer(w, cl.id, 'Auto');
  const path = [`${repTier(c.rep)} ${c.rep}`];
  for (let s = 0; s < SEASONS; s++) {
    while (c.round < SEASON_END) {
      if (c.sacked) {
        tot.midSack++; if (s < 4) early.sacks++;
        if (!c.offers?.list.length) { tot.noOffer++; break; }
        takeJob(c, c.offers.list[0].id); tot.moves++;
        continue;
      }
      const sum = quickRound(c);
      if (sum?.board?.ultimatum?.issued) tot.ult++;
      if (sum?.board?.ultimatum?.passed) tot.ultPass++;
      if (sum?.board?.review) tot.reviews++;
    }
    if (c.round < SEASON_END) break;
    const sum = endSeason(c); tot.seasons++; if (s < 4) early.seasons++;
    if (c.sacked) { tot.endSack++; if (s < 4) early.sacks++; if (!c.offers.list.length) { tot.noOffer++; break; } takeJob(c, c.offers.list[0].id); tot.moves++; }
    else if (c.offers?.list.length) {
      tot.offersSeen++;
      const o = c.offers.list[0], from = userClub(c).division;
      if (o.division < from) { takeJob(c, o.id); tot.moves++; tot.stepUps++; }
    }
    path.push(`S${sum.season}:${['P', 'C', 'L1', 'L2'][sum.division]}${sum.pos}${c.sacked ? 'x' : ''} ${c.rep.toFixed(0)}`);
  }
  reps.push(c.rep);
  console.log(`  ${seed}: ${path.join(' → ')} | clubs ${c.spells.length}`);
  check(c.spells.length >= 1 && c.spells.every(s => clubById(c, s.clubId)), `${seed}: spells recorded (${c.spells.map(s => s.name).join(', ')})`);
}
const sackRate = (tot.midSack + tot.endSack) / tot.seasons, earlyRate = early.sacks / early.seasons;
console.log('  totals', JSON.stringify(tot), 'sack rate', sackRate.toFixed(2), 'first 4 seasons', earlyRate.toFixed(2));
check(tot.noOffer === 0, 'a sacked manager always has at least one offer');
check(tot.reviews >= tot.seasons * 1.5, `mid-season board reviews happen (${tot.reviews} in ${tot.seasons} seasons)`);
// The assistant never signs players, so its squads decay over time; judge the board on the first four seasons.
// 32 manager-seasons: one sacking moves the rate by 3 points, and at a true rate near 8% none at all happens about
// one run in twelve (0.92^32), so a floor on the early window alone fails on engine reshuffles (it did in 6.3).
// The ceiling stays on the early window; the floor (boards do sack) is judged over all 64 seasons.
check(earlyRate <= 0.35 && sackRate >= 0.03, `auto-manager sacked in ${(earlyRate * 100).toFixed(0)}% of its first four seasons (at most 35%) and ${(sackRate * 100).toFixed(0)}% over all ${tot.seasons} (at least 3%)`);
check(tot.ult > 0, `ultimatums are issued in long careers (${tot.ult}, ${tot.ultPass} passed)`);
// Whether one is passed in these careers is down to a handful of cases, so check both outcomes directly.
{
  const mk = () => { const w = previewWorld('ult-unit'), c = newCareer(w, w.clubs.find(x => x.division === 2).id, 'U'); c.board.confidence = 5; return c; };
  const x = (c, round, leaguePts) => ({ round, rank: 10, div: 2, rep: c.rep, leaguePts, pos: 18, target: 10, played: round + 1, points: round, balance: 1 });
  const a = mk(), issued = boardRound(a, x(a, 10, null)).ultimatum;
  let r = {}; for (let k = 11; k < 17 && !r.ultimatum?.passed && !r.sacked; k++) r = boardRound(a, x(a, k, 3));
  const b = mk(); boardRound(b, x(b, 10, null));
  let q = {}; for (let k = 11; k < 17 && !q.sacked; k++) q = boardRound(b, x(b, k, 0));
  check(issued?.issued && r.ultimatum?.passed && !r.sacked && !!q.sacked, `ultimatum: issued at low confidence (${issued?.need} points from ${issued?.matches}), wins pass it, defeats end in the sack`);
}

// Reputation rules.
const base = { division: 2, pos: 5, target: 6, met: true, promoted: false, relegated: false, champion: false, cup: null, sacked: false };
check(seasonRepChange(30, base) > 0 && seasonRepChange(30, { ...base, pos: 12, met: false }) < 0, 'meeting the objective raises reputation, missing it lowers it');
check(seasonRepChange(30, { ...base, pos: 1, champion: true, promoted: true }) > seasonRepChange(30, base) + 5, 'titles and promotion count for much more');
check(seasonRepChange(80, base) < seasonRepChange(20, base), 'gains shrink as reputation grows');
check(seasonRepChange(40, { ...base, division: 0 }) > seasonRepChange(40, { ...base, division: 3 }), 'success counts for more in higher divisions');
check(sackLine(80) < sackLine(40) && sackLine(10) > sackLine(40), `board patience grows with reputation (${sackLine(10)} / ${sackLine(40)} / ${sackLine(80)})`);
check(clubNeed(0, 1) > clubNeed(0, 20) && clubNeed(0, 20) > clubNeed(1, 1) - 8 && clubNeed(3, 20) < clubNeed(2, 20), 'big clubs need more reputation');
const vac = [{ id: 'a', division: 0, need: 70 }, { id: 'b', division: 1, need: 40 }, { id: 'c', division: 2, need: 30 }];
check(pickOffers(vac, 45, { id: 'x', division: 2, need: 28 }, false).map(o => o.id).join() === 'b', 'not sacked: only reachable step-ups are offered');
check(pickOffers([], 10, { id: 'x', division: 3, need: 12 }, true, [{ id: 'f1', division: 3, need: 9 }, { id: 'f2', division: 3, need: 18 }]).length === 2, 'sacked with no vacancies: fallback offers fill in');

// Job switch keeps the world consistent.
{
  const w = previewWorld('mgr-switch'), cl = w.clubs.filter(x => x.division === 2)[10];
  const c = newCareer(w, cl.id, 'Switch');
  for (let i = 0; i < 14; i++) quickRound(c);
  c.offers = { season: c.season, round: c.round, sacked: true, list: [{ id: w.clubs.filter(x => x.division === 2)[3].id, division: 2, need: 30, reason: 'test' }] };
  c.sacked = true;
  const oldId = c.userClubId, r = takeJob(c, c.offers.list[0].id);
  const user = userClub(c);
  check(r.ok && user.id !== oldId && !c.sacked, `took the job at ${user.name}`);
  check(c.lineup.xi.filter(Boolean).length === 11 && c.lineup.xi.every(id => !id || user.squad.includes(id)), 'new club has a valid line-up');
  check(c.academy.every(id => c.world.players[id]?.academyOf === user.id), 'academy belongs to the new club');
  check((c.talks || []).every(t => t.status !== 'open'), 'old talks closed');
  const row = divTable(c, user.division).findIndex(x => x.id === user.id) + 1;
  check(c.board.objective.target >= Math.min(row - 2, 17) || c.board.objective.target >= 10, `mid-season objective "${c.board.objective.label}" allows for ${row}th place`);
  let err = null; try { while (c.round < SEASON_END) { if (c.sacked) break; quickRound(c); } endSeason(c); } catch (e) { err = e; }
  check(!err, `plays on after the move${err ? ' — ' + err.message : ''}`);
  check(c.history.at(-1).club === user.name, 'season history credits the new club');
}

// Requests to the board.
{
  const w = previewWorld('mgr-req'), cl = w.clubs.filter(x => x.division === 1)[2];
  const c = newCareer(w, cl.id, 'Asker');
  const club = userClub(c);
  const x = { rep: c.rep, balance: club.balance, facility: { cost: 1 } };
  c.board.confidence = 90;
  check(requestState(c, 'budget', x).mood === 'Likely', 'high confidence: budget request likely');
  c.board.confidence = 20;
  check(requestState(c, 'budget', x).mood === 'Unlikely', 'low confidence: budget request unlikely');
  check(!requestState(c, 'patience', x).block, 'patience available below 40%');
  const p = makeRequest(c, 'patience', x);
  check(p.ok && c.board.confidence > 20 && requestState(c, 'patience', x).block, 'patience granted once a season');
  c.board.confidence = 50;
  const r1 = makeRequest(c, 'budget', x);
  check(requestState(c, 'budget', x).block, `budget can be asked once a season (${r1.ok ? 'granted' : 'refused'})`);
  if (!r1.ok) check(!!requestState(c, 'wages', x).block, 'after a refusal the board waits before more requests');
  check(driverList(c).some(d => d.k === 'patience'), 'confidence drivers record the request');
}

// v5 save upgrade adds reputation.
{
  const w = previewWorld('mgr-up'), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'Old');
  delete c.rep; delete c.repLog; delete c.spells; delete c.offers; delete c.board.drivers; c.version = 5; c.history = [{ season: 1, div: 1, pos: 2, met: true, promoted: true }];
  const m = migrate(c);
  check(m.version >= 6 && m.rep > 44 && m.spells.length === 1 && m.offers === null, `v5 → v6 estimates reputation from history (${m.rep})`);
  const s = JSON.parse(JSON.stringify(c)); s.version = 5; delete s.rep; s.sacked = true; delete s.offers;
  check(migrate(s).offers.list.length >= 1, 'a sacked v5 career gets job offers on upgrade');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
