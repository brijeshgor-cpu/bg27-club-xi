// Phase 4 visuals: the shot heatmap spreads exactly the xG of the shots, the chance network agrees with the
// engine's key passes, and the season shot book records every shot of your matches and stays small.
import { previewWorld, newCareer, matchConfig, processRound, endSeason, SEASON_END } from '../src/core/career.js';
import { simulate, createMatch, finish } from '../src/core/engine.js';
import { heatGrid, chanceNetwork } from '../src/core/analysis.js';
import { seasonBook, bookShots, partnerships } from '../src/core/shotbook.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const SHOT = new Set(['goal', 'save', 'miss', 'block']);
const w = previewWorld('shotbook-test'), c = newCareer(w, w.clubs.find(x => x.division === 2).id, 'Book');

// Play a season, keeping our own tally of the user's shots.
let matches = 0, shots = 0, forXg = 0, goals = 0, assisted = 0; const results = [];
for (let guard = 0; c.round < SEASON_END && guard < 200 && !c.sacked; guard++) {
  const cfg = matchConfig(c, 'instant');
  if (!cfg) { processRound(c, null); continue; }
  const result = simulate(cfg), u = cfg.userSide;
  const s = processRound(c, { round: c.round, season: c.season, phase: cfg.phase, result });
  if (!s) break;
  matches++; results.push({ result, u, cfg });
  for (const e of result.events) if (SHOT.has(e.type)) { shots++; if (e.side === u) { forXg += e.xg; if (e.type === 'goal') goals++; if (e.kp) assisted++; } }
}
const book = seasonBook(c);
check(book && book.matches === matches, `the book holds every match you played (${book?.matches} of ${matches}, league and cup)`);
check(book && book.shots.length === shots, `and every shot for and against (${book?.shots.length} of ${shots})`);
const bs = bookShots(book), bx = bs.filter(s => s.mine).reduce((t, s) => t + s.xg, 0);
check(Math.abs(bx - forXg) < 0.01 * shots && bs.filter(s => s.mine && s.type === 'goal').length === goals, `your xG (${bx.toFixed(1)}) and goals (${goals}) match the engine`);
const pp = partnerships(book, () => null);
check(pp.filter(p => p.kp).reduce((t, p) => t + p.n, 0) === assisted && pp.reduce((t, p) => t + p.goals, 0) === goals, 'partnerships account for every assisted chance and every goal');
const size = JSON.stringify(c.shotbook).length;
check(size < 45000, `the shot book adds ${(size / 1024).toFixed(1)} KB to the save for a season`);
// Next season: the old book is kept as last season, a new one starts with the first match.
if (!c.sacked) {
  endSeason(c);
  const cfg = matchConfig(c, 'instant');
  if (c.sacked) console.log('  (sacked at the end of the season, so there is no next-season book to check)');
  else if (cfg) { processRound(c, { round: c.round, season: c.season, phase: cfg.phase, result: simulate(cfg) }); check(c.shotbook.cur.season === c.season && c.shotbook.cur.matches === 1 && c.shotbook.prev.matches === matches, 'a new season starts a new book and keeps last season'); }
}

// Heatmap: each side's grid holds exactly that side's xG; yours heats the attacking (right) end.
{
  let ok = 0, ends = 0;
  for (const { result, u } of results) {
    const sh = result.events.filter(e => SHOT.has(e.type)).map(e => ({ x: e.x, y: e.y, xg: e.xg, mine: e.side === u }));
    const g = heatGrid(sh), sum = a => a.reduce((t, v) => t + v, 0);
    const want = [sh.filter(s => s.mine), sh.filter(s => !s.mine)].map(a => a.reduce((t, s) => t + s.xg, 0));
    if (Math.abs(sum(g.mine) - want[0]) < 1e-6 && Math.abs(sum(g.theirs) - want[1]) < 1e-6) ok++;
    const half = (a, right) => { let t = 0; for (let k = 0; k < a.length; k++) if (((k % g.cols) >= g.cols / 2) === right) t += a[k]; return t; };
    if (half(g.mine, false) < 1e-9 && half(g.theirs, true) < 1e-9) ends++;
  }
  check(ok === results.length, `heatmaps spread exactly each side's xG, no more and no less (${ok}/${results.length})`);
  check(ends === results.length, 'your heat sits at the end you attack, theirs at yours');
}
// Chance network: creators and shooters agree with the engine's key passes and shots.
{
  let ok = 0, inside = 0;
  for (const { result, u } of results) {
    const players = result.players.filter(p => p.side === u), net = chanceNetwork(result.events, players, u, result.endTactics[u].formation);
    const byId = new Map(players.map(p => [p.id, p]));
    const good = net.nodes.every(n => n.created === byId.get(n.id).keyPasses && n.shots === byId.get(n.id).shots && n.goals === byId.get(n.id).goals && n.assists === byId.get(n.id).assists);
    const edgeN = net.edges.reduce((t, e) => t + e.n, 0), want = result.events.filter(e => SHOT.has(e.type) && e.side === u && e.kp && net.nodes.some(n => n.id === e.kp) && net.nodes.some(n => n.id === e.pid)).length;
    if (good && edgeN === want && net.nodes.length === players.filter(p => p.mins > 0 || p.in === 0).length) ok++;
    if (net.nodes.every(n => n.x >= 0 && n.x <= 1 && n.y >= 0 && n.y <= 1.1)) inside++;
  }
  check(ok === results.length, `network creators and shooters match the engine's key passes, shots, goals and assists (${ok}/${results.length})`);
  check(inside === results.length, 'every player is placed on the pitch');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
