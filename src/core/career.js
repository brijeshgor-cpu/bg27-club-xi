// Career orchestration: rounds, results, play-offs, season rollover, board, news.
import { recordMatch } from './shotbook.js';
import { stream } from './rng.js';
import { generateWorld, setPidCounter, DIVISIONS, makePlayer } from './gen.js';
const DIV_LEVEL = [72, 64.5, 59, 54], MIX = { GK: 3, CB: 4, FB: 4, DM: 2, CM: 4, AM: 2, WG: 3, ST: 3 };
import { roundRobin, table, zone, LEAGUE_ROUNDS, PLAYOFF_SEMI, PLAYOFF_FINAL, SEASON_END } from './league.js';
import { simulate, createMatch, step, finish } from './engine.js';
import { chooseSetup, setupPair, bestXI, available, lineupRatings, managerProfile } from './ai.js';
import { FORMATIONS, setCustomFormation, CUSTOM, setRatingShift, weeklyWage } from './player.js';
import { DEFAULT_TACTICS, projectXg, learnTactics, addChem } from './tactics.js';
import { outcomeProbs } from './review.js';
import { trainRound, seasonAgeing, academyIntake, refresh } from './development.js';
import { roundFinance, postGate, prizeMoney, weeklyWages, TICKET } from './finance.js';
import { crowdFor, priceFor, fixtureKey, seasonStart, afterMatch, seasonEnd, sellSeasonTickets, stSold } from './matchday.js';
import { initFacilities, buildWeeks, summerBuild, upkeepRound, benefit, FAC, projects, expansionOptions, startProject, upgradeCost, level as lvl } from './infra.js';
import { commercialStart, commercialRound, onTV, autoSign, payBonus, relegated, SLOT_LABEL, TV_FEE, isInstalment } from './commercial.js';
import { aiTransfers, WINDOW } from './transfers.js';
import { wageBudgetFor, windowTick, closeWindow, loanReturns, contractExpiries, expiring, DEADLINE, HALF_SEASON, SEASON_OVER } from './negotiation.js';

import { createCup, cupPending, userTie, advanceCup, tieWinner, cupFinish, CUP_ROUNDS, CUP_NAME } from './cup.js';

import { moraleRound, trainingReport, devStart } from './reports.js';
import { post, transfer, setClock, snapshot, itemise, finOf, noteCrowd, seasonBooks, totals } from './ledger.js';
import { startReview, finishReview, storeReview, cupBoardBonus } from './season.js';
import { startRep, seasonRepChange, sackLine, clubNeed, pickOffers, repTier, clamp } from './manager.js';
import { adjust, boardRound } from './board.js';
import { eventsRound, seasonEvents } from './events.js';
import { controlRound, loanRound, deductions, aiPlan, WAGE_ROOM, WAGE_PREMIUM, reserveOf } from './strategy.js';

export const SAVE_VERSION = 12;
export { DIVISIONS };

export function previewWorld(seed) { return generateWorld(seed); }

export function newCareer(world, clubId, manager) {
  const c = {
    version: SAVE_VERSION, id: `car_${Date.now().toString(36)}`, created: Date.now(), seed: world.seed, manager: manager || 'The Gaffer',
    userClubId: clubId, season: 1, round: 0, world, fixtures: {}, playoffs: {}, tactics: { ...DEFAULT_TACTICS },
    lineup: { xi: [], subs: [], captain: null }, training: { focus: 'Passing', intensity: 'Medium' },
    news: [], talks: [], talkSeq: 0, events: null, board: { confidence: 60 }, history: [], results: [], scouted: [], shortlist: [], scoutPoints: 3, academy: [], lastMatch: null,
    stats: { played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, trophies: [], promotions: 0 }, sacked: false,
    rep: startRep(clubById({ world }, clubId).division), repLog: [], offers: null, spells: [{ clubId, name: clubById({ world }, clubId).name, season: 1, round: 0 }],
  };
  setupSeason(c);
  const club = userClub(c);
  setClock(world, 1, 0);
  indexWorld(world, true);
  for (const cl of world.clubs) finOf(cl, 1);
  itemise(club, true, 1);
  const auto = chooseSetup(club, squad(c), null, true);
  c.tactics = { ...auto.tactics, mentality: 'Balanced', press: 'Medium' };
  c.lineup = { xi: auto.xi, subs: auto.subs, captain: auto.xi[[...auto.xi].map(id => c.world.players[id]).reduce((bi, p, i, arr) => (p.ovr > arr[bi].ovr ? i : bi), 0)] };
  addNews(c, `Welcome, ${c.manager}. The board expects you to ${c.board.objective.label.toLowerCase()}.`);
  return c;
}

export const userClub = c => clubById(c, c.userClubId);
export const clubById = (c, id) => c.world.clubs.find(x => x.id === id);
/**
 * The world's rating level: the average of the best 16 players' ratings at Premier Division clubs. Wages and
 * values are priced against how far it has moved since the world began (player.js setRatingShift), so a long
 * career does not inflate them as players develop. `start` records the level the world began at.
 */
export function worldLevel(world) {
  const o = world.clubs.filter(cl => cl.division === 0).flatMap(cl => cl.squad.map(id => world.players[id]?.ovr ?? 0).sort((a, b) => b - a).slice(0, 16));
  return o.length ? o.reduce((t, v) => t + v, 0) / o.length : 0;
}
export function indexWorld(world, start = false) {
  if (start || world.rlv0 == null) world.rlv0 = +worldLevel(world).toFixed(2);
  world.rshift = start ? 0 : +(worldLevel(world) - world.rlv0).toFixed(2);
  setRatingShift(world.rshift);
}
export const squad = (c, id = c.userClubId) => clubById(c, id).squad.map(pid => c.world.players[pid]);
export const divClubs = (c, d) => c.world.clubs.filter(x => x.division === d);
export const divTable = (c, d) => table(divClubs(c, d).map(x => x.id), c.fixtures[d], deductions(c));
export const addNews = (c, text, kind = 'info') => { c.news.unshift({ text, kind, season: c.season, round: c.round }); c.news = c.news.slice(0, 30); };
export const inWindow = c => WINDOW(c.round);

function clubStrength(c, club) {
  const top = squad(c, club.id).filter(available).sort((a, b) => b.ovr - a.ovr).slice(0, 14);
  return top.reduce((t, p) => t + p.ovr, 0) / Math.max(1, top.length);
}

function setupSeason(c) {
  const rng = stream(c.seed, c.season, 'fixtures');
  for (let d = 0; d < 4; d++) c.fixtures[d] = roundRobin(divClubs(c, d).map(x => x.id), rng);
  c.playoffs = {};
  setupCup(c);
  const ranks = new Map(); // expected finish from squad strength: what supporters measure the season against
  for (let d = 0; d < 4; d++) divClubs(c, d).map(x => ({ id: x.id, s: clubStrength(c, x) })).sort((a, b) => b.s - a.s || a.id.localeCompare(b.id)).forEach((x, i) => ranks.set(x.id, i + 1));
  initFacilities(c.world);
  seasonStart(c, cl => ranks.get(cl.id) || 10);
  sellSeasonTickets(c, post, 'ai');
  const open = commercialStart(c);
  const club = userClub(c);
  if (open.length) addNews(c, `Commercial deals: offers for ${open.length === 1 ? 'one open slot' : `${open.length} open slots`} (${open.map(k => SLOT_LABEL[k].toLowerCase()).join(', ')}) are waiting in Finance \u203a Commercial. Choose before the first match, or your assistant signs the safest offer.`);
  addNews(c, `Season tickets are on sale at \u00a3${club.supp.stp}. Set the price in Finance \u203a Matchday: sales close at your first match.`);
  c.board.objective = boardObjective(c);
  devStart(c, squad(c));
  club.wageBudget = wageBudgetFor(club, c.world.players);
  if (!c.academy.length) c.academy = academyIntake(club, c.season, stream(c.seed, c.season, 'academy'), 3).map(p => { c.world.players[p.id] = p; p.clubId = null; p.academyOf = club.id; return p.id; });
}

/** Where a club's squad ranks in its division (1 = strongest). */
export function strengthRank(c, id = c.userClubId) {
  const cl = clubById(c, id);
  return divClubs(c, cl.division).map(x => ({ id: x.id, s: clubStrength(c, x) })).sort((a, b) => b.s - a.s || a.id.localeCompare(b.id)).findIndex(x => x.id === id) + 1;
}

/** The board's objective, from squad strength. Joining mid-season, it is adjusted to where the club is now. */
export function boardObjective(c) {
  const d = userClub(c).division, rank = strengthRank(c);
  let o;
  // Set with a few places of slack, so a squad that plays to its level usually meets it.
  if (d === 0) o = rank <= 2 ? { label: 'Challenge for the title', target: 3 } : rank <= 4 ? { label: 'Finish in the top six', target: 6 } : rank <= 7 ? { label: 'Finish in the top half', target: 10 } : rank <= 11 ? { label: 'Finish in the top 14', target: 14 } : { label: 'Avoid relegation', target: 17 };
  else o = rank <= 1 ? { label: 'Win promotion', target: 2 } : rank <= 4 ? { label: 'Reach the play-offs', target: 6 } : rank <= 7 ? { label: 'Finish in the top half', target: 10 } : rank <= 11 ? { label: 'Finish in the top 14', target: 14 } : d === 3 ? { label: 'Finish in the top 18', target: 18 } : { label: 'Avoid relegation', target: 17 };
  if (c.round >= 6 && c.round < LEAGUE_ROUNDS) {
    const t = divTable(c, d), pos = t.findIndex(r => r.id === c.userClubId) + 1, floor = d === 3 ? 16 : 17;
    const target = Math.max(o.target, Math.min(floor, pos - 2));
    if (target !== o.target) o = { label: target === 17 ? 'Avoid relegation' : `Finish ${ordinal(target)} or higher`, target };
  }
  return o;
}

/** Seed the cup: clubs ranked within each division by last season's finish, else by strength. */
export function setupCup(c) {
  const order = {};
  for (let d = 0; d < 4; d++) {
    const last = x => { const h = x.history[x.history.length - 1]; return h && h.season === c.season - 1 ? (h.div - d) * 30 + h.pos : 100 - clubStrength(c, x); };
    order[d] = divClubs(c, d).sort((a, b) => last(a) - last(b)).map(x => x.id);
  }
  c.cup = createCup(c.season, order, stream(c.seed, c.season, 'cup-draw'));
}

/** The user's fixture this round, or null. A pending cup tie comes before the league match. */
export function userFixture(c) {
  const d = userClub(c).division;
  const tie = userTie(c);
  if (tie) return { ...tie, div: d, kind: `${CUP_NAME}: ${CUP_ROUNDS[c.cup.stage].name}`, cup: true, stage: c.cup.stage };
  if (c.round < LEAGUE_ROUNDS) { const fx = c.fixtures[d][c.round].find(f => f.h === c.userClubId || f.a === c.userClubId); return fx && { ...fx, div: d, kind: 'league' }; }
  const po = c.playoffs[d];
  if (!po) return null;
  const list = c.round === PLAYOFF_SEMI ? po.semi : c.round === PLAYOFF_FINAL && po.final ? [po.final] : [];
  const fx = list.find(f => f.h === c.userClubId || f.a === c.userClubId);
  return fx ? { ...fx, div: d, kind: c.round === PLAYOFF_SEMI ? 'Play-off semi-final' : 'Play-off final', neutral: c.round === PLAYOFF_FINAL } : null;
}

/**
 * The user's next matches in order, as far as they are known: league fixtures (and play-offs once drawn)
 * plus cup ties already drawn. Later cup rounds the club might reach are flagged as `maybe`.
 * Each injured or suspended player misses exactly the club's next N matches.
 */
export function upcomingMatches(c, n = 8) {
  const out = [], club = userClub(c), d = club.division, cup = c.cup;
  const alive = cup && cup.season === c.season && !cup.winner && cup.exit[club.id] == null;
  const mine = f => f.h === club.id || f.a === club.id;
  const add = (round, fx, kind) => out.push({ round, kind, opp: fx ? (fx.h === club.id ? fx.a : fx.h) : null, home: fx ? fx.h === club.id && !fx.neutral : null, maybe: !fx });
  for (let r = c.round; r < LEAGUE_ROUNDS && out.length < n; r++) {
    const s = alive ? CUP_ROUNDS.findIndex(R => R.at === r) : -1;
    if (s >= 0 && s >= cup.stage && !(s === cup.stage && cup.rounds[s].played)) {
      const tie = s === cup.stage ? cup.rounds[s].ties.find(mine) : null;
      // In the current stage with no tie means a bye into a later round (or not entered yet).
      if (tie || s > cup.stage) add(r, tie || null, `${CUP_NAME} ${CUP_ROUNDS[s].name.toLowerCase()}`);
    }
    const fx = c.fixtures[d][r]?.find(mine);
    if (fx && (r > c.round || fx.hg == null)) add(r, fx, 'league');
  }
  if (out.length < n && c.round <= PLAYOFF_FINAL) { const f = userFixture(c); if (f && c.round >= LEAGUE_ROUNDS) add(c.round, f, f.kind); }
  return out.slice(0, n);
}

/** When an unavailable player can play again: { n, back } where back is the first match he is free for. */
export function returnInfo(c, p) {
  const n = Math.max(p.injury || 0, p.suspended || 0);
  if (!n) return null;
  const list = upcomingMatches(c, 12), sure = list.filter(x => !x.maybe);
  const back = sure[n] || null, maybeCup = list.slice(0, list.indexOf(back) < 0 ? list.length : list.indexOf(back)).some(x => x.maybe);
  return { n, why: p.suspended >= (p.injury || 0) ? 'suspended' : 'injured', back, missing: sure.slice(0, n), sooner: maybeCup };
}

/** Validate the user's XI: replace unavailable players with the best available alternatives. */
export function ensureLineup(c) {
  const players = squad(c), byId = new Map(players.map(p => [p.id, p])), notes = [];
  const roles = FORMATIONS[c.tactics.formation];
  const xi = c.lineup.xi.slice(0, 11);
  while (xi.length < 11) xi.push(null);
  const used = new Set();
  for (let i = 0; i < 11; i++) {
    const p = byId.get(xi[i]);
    if (!p || !available(p) || used.has(p.id)) { if (p) notes.push(`${p.name} unavailable`); xi[i] = null; } else used.add(p.id);
  }
  if (xi.includes(null)) {
    const best = bestXI(players.filter(p => !used.has(p.id)), c.tactics.formation, { rest: false });
    for (let i = 0; i < 11; i++) if (!xi[i]) {
      const role = roles[i][0];
      const cand = players.filter(p => available(p) && !used.has(p.id)).sort((a, b) => scoreFor(b, role) - scoreFor(a, role))[0] || null;
      if (cand) { xi[i] = cand.id; used.add(cand.id); }
    }
    void best;
  }
  let subs = c.lineup.subs.filter(id => byId.get(id) && available(byId.get(id)) && !used.has(id));
  if (subs.length < 7) {
    const extra = players.filter(p => available(p) && !used.has(p.id) && !subs.includes(p.id)).sort((a, b) => b.ovr - a.ovr);
    if (!subs.some(id => byId.get(id).pos === 'GK')) { const gk = extra.find(p => p.pos === 'GK'); if (gk) subs.push(gk.id); }
    for (const p of extra) { if (subs.length >= 7) break; if (!subs.includes(p.id)) subs.push(p.id); }
  }
  c.lineup.xi = xi; c.lineup.subs = subs.slice(0, 7);
  if (!xi.includes(c.lineup.captain)) c.lineup.captain = xi.map(id => byId.get(id)).filter(Boolean).sort((a, b) => b.ovr - a.ovr)[0]?.id ?? null;
  return notes;
}
import { roleRating, familiarity } from './player.js';
const scoreFor = (p, role) => roleRating(p, role) * familiarity(p.pos, role) * (0.7 + p.fitness / 330);

export function autoPick(c) {
  const sel = bestXI(squad(c), c.tactics.formation);
  c.lineup.xi = sel.xi; c.lineup.subs = sel.subs;
  ensureLineup(c);
}

/** Opponent setup for the user's next match (deterministic for the round). */
export function opponentSetup(c, fx) {
  const oppId = fx.h === c.userClubId ? fx.a : fx.h, opp = clubById(c, oppId);
  const myR = lineupRatings(squad(c), c.lineup.xi, c.tactics.formation, false, c.tactics.runs);
  const s = chooseSetup(opp, squad(c, oppId), myR, fx.a === c.userClubId && !fx.neutral, stream(c.seed, c.season, c.round, 'opp'));
  return { club: opp, ...s };
}

/**
 * Pre-season closes at your first match (or the first round, if you have none): your season tickets are sold and any
 * commercial slot you left open is signed by your assistant. Idempotent.
 */
export function closePreseason(c) {
  const club = userClub(c);
  if (!club?.supp || stSold(c, club)) return null;
  const deals = autoSign(c, club), sale = sellSeasonTickets(c, post, 'user');
  for (const x of deals) addNews(c, `Your assistant signed ${x.name} (${SLOT_LABEL[x.slot].toLowerCase()}) for \u00a3${Math.round(x.g / 1000)}k a season, as no offer was chosen.`);
  if (sale) {
    const ch = sale.prev ? Math.round((sale.n / sale.prev - 1) * 100) : null;
    addNews(c, `Season tickets: ${sale.n.toLocaleString('en-GB')} sold at \u00a3${sale.price}${ch != null ? ` (${ch >= 0 ? 'up' : 'down'} ${Math.abs(ch)}% on last season)` : ''}, \u00a3${(sale.revenue / 1e6).toFixed(2)}m in the bank.`, ch != null && ch < -5 ? 'bad' : 'good');
  }
  return { deals, sale };
}

export function matchConfig(c, mode) {
  closePreseason(c);
  ensureLineup(c);
  const fx = userFixture(c);
  if (!fx) return null;
  const opp = opponentSetup(c, fx), me = userClub(c);
  const mine = { club: me, players: squad(c), xi: c.lineup.xi, subs: c.lineup.subs, tactics: { ...c.tactics }, auto: { subs: mode !== 'interactive', tactics: false } };
  const theirs = { club: opp.club, players: squad(c, opp.club.id), xi: opp.xi, subs: opp.subs, tactics: opp.tactics, auto: { subs: true, tactics: true } };
  const userHome = fx.h === c.userClubId;
  return { seed: fixtureSeed(c, fx), fill: fillOf(c, fx), phase: fx.cup ? 'cup' : 'league', neutral: !!fx.neutral, home: userHome ? mine : theirs, away: userHome ? theirs : mine, userSide: userHome ? 0 : 1, round: c.round, season: c.season, fx };
}

// AI matches depend only on the two squads and their own seeded stream, so the live view can play them in the
// background while you watch your match (a phase at a time) and processRound picks up the finished results.
/** The seed of the user's match: fixes the match, and with it the referee (engine.refereeOf). */
export const fixtureSeed = (c, fx) => `${c.seed}|${c.season}|${c.round}|${fx.h}|${fx.a}${fx.cup ? '|cup' : ''}`;

/**
 * The crowd for a fixture (matchday.js): demand from the table before the round, form, the visitors, derbies,
 * supporter mood and the ticket price. It sets the gate money and, through cfg.fill, the home-crowd effect.
 */
export function gateOf(c, fx, cup = !!fx.cup) {
  if (fx.neutral) return null;
  if (fx.h === c.userClubId) closePreseason(c);
  const h = clubById(c, fx.h), a = clubById(c, fx.a);
  if (!h?.supp) return null;
  const key = cup ? fixtureKey(c.season, c.cup.stage, true) : fixtureKey(c.season, c.round);
  return crowdFor(c, h, a, { divTable, cup, stage: cup ? c.cup.stage : 0, playoff: !cup && c.round === PLAYOFF_SEMI, price: priceFor(h, key) });
}
const fillOf = (c, fx, cup) => gateOf(c, fx, cup)?.fill ?? 0.77;
const aiKey = (c, fx, tag) => `${c.seed}|${c.season}|${c.round}|${fx.h}|${fx.a}${tag}`;
function aiConfig(c, fx, tag) {
  const h = clubById(c, fx.h), a = clubById(c, fx.a);
  const [hs, as] = setupPair(h, squad(c, h.id), a, squad(c, a.id), stream(c.seed, c.season, c.round, 'setup', fx.h, fx.a, tag));
  return { seed: aiKey(c, fx, tag), fill: fillOf(c, fx, tag === '|cup'), neutral: !!fx.neutral, home: { club: h, players: squad(c, h.id), xi: hs.xi, subs: hs.subs, tactics: hs.tactics }, away: { club: a, players: squad(c, a.id), xi: as.xi, subs: as.subs, tactics: as.tactics } };
}
const aiDone = new Map(); let aiRun = null;
function aiMatch(c, fx, tag = '') {
  const k = aiKey(c, fx, tag), got = aiDone.get(k);
  if (got) { aiDone.delete(k); return got; }
  return simulate(aiConfig(c, fx, tag));
}
/** The AI fixtures processRound will play alongside the user's current match (none if anything must happen first). */
function pendingAi(c) {
  if (c.sacked || c.round >= SEASON_END) return [];
  const notUser = f => f.h !== c.userClubId && f.a !== c.userClubId && f.hg == null;
  if (cupPending(c)) return userTie(c) ? c.cup.rounds[c.cup.stage].ties.filter(notUser).map(fx => [fx, '|cup']) : [];
  const lists = [];
  if (c.round < LEAGUE_ROUNDS) for (let d = 0; d < 4; d++) lists.push(...c.fixtures[d][c.round]);
  else for (const po of Object.values(c.playoffs)) { if (c.round === PLAYOFF_SEMI) lists.push(...po.semi); else if (po.final) lists.push(po.final); }
  return lists.filter(notUser).map(fx => [fx, '']);
}
/** Play AI matches of this round for up to `ms` milliseconds, a five-minute phase at a time. */
export function precomputeAi(c, ms = 3) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    if (!aiRun) {
      const next = pendingAi(c).find(([fx, tag]) => !aiDone.has(aiKey(c, fx, tag)));
      if (!next) return false;
      if (aiDone.size > 200) aiDone.clear();
      aiRun = { k: aiKey(c, ...next), st: createMatch(aiConfig(c, ...next)) };
    }
    step(aiRun.st);
    if (aiRun.st.done) { aiDone.set(aiRun.k, finish(aiRun.st)); aiRun = null; }
  }
  return true;
}

/** Apply a match result to players and the fixture. */
function applyResult(c, fx, res, rng) {
  fx.hg = res.score[0]; fx.ag = res.score[1];
  if (res.shootout) fx.pens = res.shootout;
  const played = new Set();
  for (const r of res.players) {
    const p = c.world.players[r.id]; if (!p) continue;
    played.add(p.id);
    p.fitness = Math.round(r.endFit ?? p.fitness);
    if (r.rating != null) { p.apps++; p.ratingSum += r.rating; p.ratingN++; p.form = +(p.form * 0.65 + r.rating * 0.35).toFixed(2); }
    p.goals += r.goals; p.assists += r.assists;
    if (r.rating != null) addChem(p, r.side === 0 ? fx.h : fx.a);
    const sideGoals = res.score[r.side], oppGoals = res.score[1 - r.side];
    p.morale = Math.max(10, Math.min(98, p.morale + (sideGoals > oppGoals ? 4 : sideGoals < oppGoals ? -4 : 0) + (r.rating >= 7.5 ? 2 : 0)));
    if (r.red) { p.suspended = Math.max(p.suspended, rng.int(1, 3) + 1); p.susWhy = 'red'; }
    else if (r.yellow) { p.yellows += r.yellow; if (p.yellows >= 5) { p.suspended = 2; p.yellows = 0; p.susWhy = 'yellows'; } }
  }
  for (const inj of res.injuries) { const p = c.world.players[inj.id]; if (p) p.injury = Math.max(p.injury, inj.matches + 1); }
  if (res.startTactics) [fx.h, fx.a].forEach((id, k) => {
    const cl = clubById(c, id), t = res.startTactics[k]; if (!cl || !t) return;
    // An AI club has been playing its own setup all along; the user's club starts from the previous manager's.
    learnTactics(cl, t, id === c.userClubId ? { formation: cl.ai?.formation, style: managerProfile(cl).style } : t);
  });
  return played;
}

function recover(p, playedNow) {
  const sta = p.pos === 'GK' ? 75 : p.attr.sta;
  p.fitness = Math.min(100, Math.round(p.fitness + 3 + (100 - p.fitness) * (0.3 + sta / 1000) + (playedNow ? 0 : 2)));
  if (p.injury > 0) p.injury--;
  if (p.suspended > 0) p.suspended--;
}
/** The medical centre (your club): a chance each week that an injured player recovers a week early. */
function medical(c, club) {
  const b = benefit(club, 'medical');
  if (!b) return;
  for (const id of club.squad) { const p = c.world.players[id]; if (p?.injury > 1 && stream(c.seed, c.season, c.round, 'med', id).chance(0.6 * b)) p.injury--; }
}

function shootout(rng) { const hi = rng.int(4, 5), lo = hi === 5 ? rng.int(2, 4) : rng.int(2, 3); return rng.chance(0.5) ? [hi, lo] : [lo, hi]; }

/** Supporters of both sides react to each result; home fans also to the price they paid and the atmosphere. */
function supportersReact(c, fixtures, gates) {
  const st = new Map();
  for (let d = 0; d < 4; d++) divTable(c, d).forEach((r, i) => st.set(r.id, { pos: i + 1, p: r.p }));
  for (const fx of fixtures) {
    if (fx.hg == null) continue;
    const h = clubById(c, fx.h), a = clubById(c, fx.a), g = gates.get(fx.h);
    afterMatch(c, h, a, fx.hg, fx.ag, !fx.neutral, { price: g?.price, fill: g?.fill, pos: st.get(h.id) });
    afterMatch(c, a, h, fx.ag, fx.hg, false, { pos: st.get(a.id) });
  }
}

/** News for your club: sell-outs, derby crowds and big swings in supporter mood. */
function matchdayNews(c, club, g, satBefore) {
  const s = club.supp;
  if (!s) return;
  if (g && g.fill >= 0.98) { if (s.soldS !== c.season) { s.soldS = c.season; addNews(c, `Sold out: ${g.att.toLocaleString('en-GB')} at \u00a3${g.price}, a full house.${g.demand > g.cap * 1.1 ? ' Demand was well above capacity.' : ''}`, 'good'); } }
  else if (g && g.derby) addNews(c, `Derby day: a crowd of ${g.att.toLocaleString('en-GB')} (${Math.round(g.fill * 100)}% full).`);
  const band = x => (x < 30 ? 0 : x < 70 ? 1 : 2);
  if (satBefore != null && band(s.sat) !== band(satBefore)) {
    if (band(s.sat) === 0) addNews(c, `Supporters are turning on the club (mood ${Math.round(s.sat)}/100). Crowds will fall unless results or prices improve.`, 'bad');
    else if (band(s.sat) === 2) addNews(c, `The supporters are delighted (mood ${Math.round(s.sat)}/100): expect bigger crowds.`, 'good');
  }
}

function projectNews(c, p) {
  addNews(c, p.k === 'stadium' ? `Stadium expansion completed: capacity is now ${p.to.toLocaleString('en-GB')}.` : `${FAC[p.k].label} upgrade completed: now level ${p.to}.`, 'good');
}

/** Process a full round. `userRes` is the result of the user's match (if any). Idempotent per round. */
export function processRound(c, userRes) {
  if (c.sacked || c.round >= SEASON_END) return null;
  if (userRes && (userRes.round !== c.round || userRes.season !== c.season)) return null; // stale or duplicate
  const rng = stream(c.seed, c.season, c.round, 'round');
  setClock(c.world, c.season, c.round);
  if (cupPending(c)) {
    if (userTie(c)) return userRes && userRes.phase === 'cup' ? playCupRound(c, userRes) : null;
    playCupRound(c, null); // AI-only cup round, then carry on with the league round
  }
  if (userRes && userRes.phase === 'cup') return null; // stale cup result
  setClock(c.world, c.season, c.round); // a cup round played above sets the midweek clock
  const ufx = userFixture(c);
  if (ufx && !userRes) return null; // user must play their match first
  if (c.offers && !c.sacked) c.offers = null; // unanswered offers lapse once the season is under way
  closePreseason(c);
  const lists = [];
  if (c.round < LEAGUE_ROUNDS) for (let d = 0; d < 4; d++) lists.push(...c.fixtures[d][c.round]);
  else for (const po of Object.values(c.playoffs)) { if (c.round === PLAYOFF_SEMI) lists.push(...po.semi); else if (po.final) lists.push(po.final); }
  const playedIds = new Set(), summary = { user: null, round: c.round };
  const gates = new Map(); // crowds from the table as it stood before this round (as the matches were played)
  for (const fx of lists) if (fx.hg == null) { const g = gateOf(c, fx, false); if (g) gates.set(fx.h, g); }
  for (const fx of lists) {
    if (fx.hg != null) continue;
    const isUser = fx.h === c.userClubId || fx.a === c.userClubId;
    const res = isUser ? userRes.result : aiMatch(c, fx);
    if (c.round >= LEAGUE_ROUNDS && res.score[0] === res.score[1]) res.shootout = rng.chance(0.5) ? [5, 4] : [3, 4];
    for (const id of applyResult(c, fx, res, rng)) playedIds.add(id);
    if (isUser) { summary.user = { fx, res }; recordMatch(c, fx, res); }
  }
  for (const p of Object.values(c.world.players)) if (p.clubId) recover(p, playedIds.has(p.id));

  const club = userClub(c), d = club.division;
  medical(c, club);
  const tbl = divTable(c, d), pos = tbl.findIndex(r => r.id === club.id) + 1;
  // Finances (all clubs): home crowds, wages, sponsorship and TV money; then supporters react to the results.
  const live = onTV(c, lists);
  for (const cl of c.world.clubs) {
    const g = gates.get(cl.id), hfx = g && lists.find(f => f.h === cl.id), mfx = live.has(cl.id) && lists.find(f => f.h === cl.id || f.a === cl.id);
    const led = roundFinance(c.world, cl, c.world.players, g || null, hfx ? clubById(c, hfx.a)?.name : '');
    const com = commercialRound(c, cl, !!mfx, mfx ? clubById(c, mfx.h === cl.id ? mfx.a : mfx.h)?.name : '');
    upkeepRound(c.world, cl, c.season, c.round);
    if (cl.debt && loanRound(c, cl, c.round)?.done && cl.id === club.id) addNews(c, 'The club loan has been paid off.', 'good');
    for (const p of buildWeeks(cl)) if (cl.id === club.id) projectNews(c, p);
    if (cl.id === club.id) summary.finance = { ...led, ...com };
  }
  if (live.has(club.id) && club.comm && club.comm.tvS !== c.season) { club.comm.tvS = c.season; addNews(c, `Live on TV: this week\u2019s match earned a \u00a3${Math.round(TV_FEE[d] / 1000)}k facility fee. The biggest games are picked for TV each round.`); }
  if (isInstalment(c.round) && c.round > 0) controlRound(c); // monthly financial control (strategy.js)
  const satBefore = club.supp?.sat;
  supportersReact(c, lists.filter(fx => fx.hg != null), gates);
  matchdayNews(c, club, gates.get(club.id), satBefore);
  // Training (user squad).
  const mins = {}; if (summary.user) for (const r of summary.user.res.players) if (r.side === (summary.user.fx.h === club.id ? 0 : 1)) mins[r.id] = r.mins;
  const sq = squad(c), fitBefore = sq.reduce((t, p) => t + p.fitness, 0) / Math.max(1, sq.length), injBefore = new Set(sq.filter(p => p.injury).map(p => p.id)), tlog = [];
  for (const n of trainRound(sq, c.training, club.facilities, mins, rng, tlog)) addNews(c, n);
  if (c.training.focus === 'Tactics') { // a week on the training ground: half a match of learning, and new signings settle
    learnTactics(club, c.tactics, null); const f = club.fam; if (f) for (const [m, k] of [[f.f, c.tactics.formation], [f.s, c.tactics.style]]) m[k] = +(m[k] - (1 - m[k]) * 0.04 * (1 - benefit(club, 'training') / 0.42)).toFixed(3); // learnTactics adds 12%; take back up to a third (less with a better training ground)
    for (const p of sq) if (p.chem && p.chem.club === club.id && p.chem.n < 10) p.chem.n += 1;
  }
  trainingReport(c, sq, tlog, sq.filter(p => p.injury && !injBefore.has(p.id)).map(p => p.id), fitBefore);
  { // Morale drivers: playing time, listing, contracts (results are applied with the match).
    let outcome = null; const ratings = {};
    if (summary.user) { const { fx, res } = summary.user, u = fx.h === club.id ? 0 : 1; outcome = res.score[u] > res.score[1 - u] ? 'W' : res.score[u] < res.score[1 - u] ? 'L' : 'D'; for (const r of res.players) if (r.side === u && r.rating != null) ratings[r.id] = r.rating; }
    for (const n of moraleRound(c, sq, mins, outcome, ratings)) addNews(c, n, 'bad');
  }
  // User results, board and news.
  let leaguePts = null;
  if (summary.user) {
    const { fx, res } = summary.user, u = fx.h === club.id ? 0 : 1, gf = res.score[u], ga = res.score[1 - u];
    const r = gf > ga || (res.shootout && res.shootout[u] > res.shootout[1 - u]) ? 'W' : gf < ga || res.shootout ? 'L' : 'D';
    c.results.push({ season: c.season, round: c.round, opp: u === 0 ? fx.a : fx.h, home: u === 0, gf, ga, r, kind: ufx.kind });
    const st = c.stats; st.played++; st[r.toLowerCase()]++; st.gf += gf; st.ga += ga;
    const px = [projectXg(res.pre[u], res.startTactics[u], res.pre[1 - u], res.startTactics[1 - u]).xg, projectXg(res.pre[1 - u], res.startTactics[1 - u], res.pre[u], res.startTactics[u]).xg];
    const pr = outcomeProbs(px[0], px[1]), exp = pr.w * 3 + pr.d, pts = r === 'W' ? 3 : r === 'D' ? 1 : 0;
    adjust(c, 'results', (pts - exp) * 2.2); leaguePts = pts;
    if (r === 'W' && c.round < LEAGUE_ROUNDS) payBonus(c, club, 'win', `${c.season}:${c.round}`, 'Win bonus');
    const opp = clubById(c, u === 0 ? fx.a : fx.h);
    addNews(c, `${r === 'W' ? 'Win' : r === 'D' ? 'Draw' : 'Defeat'} ${u === 0 ? 'vs' : 'at'} ${opp.name}: ${gf}–${ga}${res.shootout ? ` (pens ${res.shootout[u]}–${res.shootout[1 - u]})` : ''}.`, r === 'W' ? 'good' : r === 'L' ? 'bad' : 'info');
    for (const inj of res.injuries.filter(i => i.side === u)) addNews(c, `${inj.name} injured: out for ${inj.matches} match${inj.matches > 1 ? 'es' : ''}.`, 'bad');
  }
  if (c.round < LEAGUE_ROUNDS) {
    const target = c.board.objective.target;
    adjust(c, 'table', pos <= target ? 0.3 : pos <= target + 3 ? -0.1 : -0.4);
  }
  if (club.balance < 0) adjust(c, 'debt', -0.5);
  // Transfers by AI clubs and listed user players.
  if (WINDOW(c.round)) {
    for (const n of aiTransfers(c.world, club.id, c.season, rng, 5)) if (rng.chance(0.35)) addNews(c, n);
    windowTick(c);
  }
  c.scoutPoints = Math.min(6 + 2 * benefit(club, 'scouting') / 0.42, c.scoutPoints + (WINDOW(c.round) ? 1 : 0.34) * (1 + benefit(club, 'scouting')));
  if (c.round < LEAGUE_ROUNDS) {
    const row = divTable(c, club.division).find(r => r.id === club.id);
    const b = boardRound(c, { round: c.round, pos, target: c.board.objective.target, rank: strengthRank(c), div: club.division, leaguePts, rep: c.rep, played: row.p, points: row.pts, balance: club.balance });
    summary.board = b;
    if (b.sacked) sack(c, b.sacked);
  }
  if (c.round < LEAGUE_ROUNDS && !c.sacked) { // club events (events.js): promises, the deadline, maybe a new event
    const started = new Set(summary.user ? summary.user.res.players.filter(r => r.side === (summary.user.fx.h === club.id ? 0 : 1) && r.in === 0).map(r => r.id) : []);
    summary.event = eventsRound(c, { played: !!summary.user, mins, started });
  }

  summary.pos = pos;
  snapshot(c.world, club);
  const wasOpen = WINDOW(c.round);
  c.round++;
  setClock(c.world, c.season, c.round); // business done between rounds is dated with the coming round
  if (wasOpen && !WINDOW(c.round)) closeWindow(c);
  if (DEADLINE(c.round)) addNews(c, 'Deadline day: the transfer window closes after this round.', 'bad');
  if (c.round === HALF_SEASON) loanReturns(c, HALF_SEASON);
  if (c.round === 30) { const ex = expiring(c); if (ex.length) addNews(c, `${ex.length} contract${ex.length > 1 ? 's' : ''} expire${ex.length > 1 ? '' : 's'} this summer: ${ex.slice(0, 4).map(p => p.name).join(', ')}${ex.length > 4 ? '…' : ''}. Renew from the player screen.`, 'bad'); }
  if (c.round === LEAGUE_ROUNDS) setupPlayoffs(c);
  if (c.round === PLAYOFF_FINAL) setupFinals(c);
  c.lastMatch = summary.user ? { round: summary.round, season: c.season } : c.lastMatch;
  return summary;
}

/** Play a midweek cup round. The league round number does not advance. */
function playCupRound(c, userRes) {
  const rng = stream(c.seed, c.season, c.round, 'cup'), i = c.cup.stage, R = CUP_ROUNDS[i], club = userClub(c);
  setClock(c.world, c.season, c.round, true);
  const summary = { user: null, round: c.round, cup: true, stage: i };
  const playedIds = new Set(), cupGates = new Map();
  for (const fx of c.cup.rounds[i].ties) { const g = gateOf(c, fx, true); if (g) cupGates.set(fx.h, g); }
  for (const fx of c.cup.rounds[i].ties) {
    const isUser = fx.h === club.id || fx.a === club.id;
    const res = isUser ? userRes.result : aiMatch(c, fx, '|cup');
    if (isUser) recordMatch(c, fx, res);
    if (res.score[0] === res.score[1]) res.shootout = shootout(rng);
    for (const id of applyResult(c, fx, res, rng)) playedIds.add(id);
    const g = cupGates.get(fx.h);
    if (g) postGate(c.world, clubById(c, fx.h), g, clubById(c, fx.a).name, `${c.season}:${i}`, CUP_NAME);
    if (isUser) summary.user = { fx, res };
  }
  // Only clubs that played a tie this round recover and count down injuries and suspensions;
  // everyone else does that once, in the league round of the same week.
  supportersReact(c, c.cup.rounds[i].ties, cupGates);
  const inCup = new Set(c.cup.rounds[i].ties.flatMap(f => [f.h, f.a]));
  for (const p of Object.values(c.world.players)) if (p.clubId && inCup.has(p.clubId)) recover(p, playedIds.has(p.id));
  if (summary.user) {
    const { fx, res } = summary.user, u = fx.h === club.id ? 0 : 1, gf = res.score[u], ga = res.score[1 - u];
    const won = tieWinner(fx) === club.id, r = gf > ga ? 'W' : gf < ga ? 'L' : won ? 'W' : 'L';
    const opp = clubById(c, u === 0 ? fx.a : fx.h), gap = club.division - opp.division; // > 0: opponent from a higher division
    c.results.push({ season: c.season, round: c.round, opp: opp.id, home: u === 0 && !fx.neutral, gf, ga, r, kind: 'cup' });
    const st = c.stats; st.played++; st[r === 'W' ? 'w' : gf === ga ? 'd' : 'l']++; st.gf += gf; st.ga += ga;
    adjust(c, 'cup', won ? 1 + Math.max(0, gap) * 1.5 + (i === CUP_ROUNDS.length - 1 ? 8 : 0) : -(gap < 0 ? 2 - gap : 0.5));
    addNews(c, `${CUP_NAME} ${R.name.toLowerCase()}: ${won ? 'through' : 'out'} after ${gf}–${ga} ${u === 0 && !fx.neutral ? 'vs' : fx.neutral ? 'v' : 'at'} ${opp.name}${res.shootout ? ` (pens ${res.shootout[u]}–${res.shootout[1 - u]})` : ''}.`, won ? 'good' : 'bad');
    if (won) { const b = payBonus(c, club, 'cup', `${c.season}:${i}`, `${CUP_NAME} bonus`); if (b) addNews(c, `Sponsor bonus: \u00a3${Math.round(b / 1000)}k for reaching the next round.`, 'good'); }
    summary.cupResult = { won, next: won && i + 1 < CUP_ROUNDS.length ? CUP_ROUNDS[i + 1].name : null, trophy: won && i === CUP_ROUNDS.length - 1 };
    c.lastMatch = { round: c.round, season: c.season, cup: true };
  }
  for (const n of advanceCup(c, rng, id => clubById(c, id))) addNews(c, n);
  if (c.cup.winner) {
    const w = clubById(c, c.cup.winner);
    if (w.id === club.id) { c.stats.trophies.push(`${CUP_NAME} ${c.season}`); addNews(c, `${club.name} win the ${CUP_NAME}!`, 'good'); }
    else addNews(c, `${w.name} win the ${CUP_NAME}.`);
  }
  return summary;
}

function setupPlayoffs(c) {
  for (let d = 1; d < 4; d++) {
    const t = divTable(c, d);
    c.playoffs[d] = { semi: [{ h: t[2].id, a: t[5].id }, { h: t[3].id, a: t[4].id }], final: null, seeds: t.slice(2, 6).map(r => r.id) };
  }
  const d = userClub(c).division, t = divTable(c, d), pos = t.findIndex(r => r.id === c.userClubId) + 1;
  addNews(c, `League season complete: ${userClub(c).name} finish ${ordinal(pos)} in the ${DIVISIONS[d]}.`, pos <= c.board.objective.target ? 'good' : 'bad');
}
function setupFinals(c) {
  for (const po of Object.values(c.playoffs)) {
    const w = po.semi.map(f => (f.hg > f.ag || (f.hg === f.ag && f.pens && f.pens[0] > f.pens[1]) ? f.h : f.a));
    po.final = { h: w[0], a: w[1], neutral: true };
  }
}
export const playoffWinner = f => (f && f.hg != null ? (f.hg > f.ag || (f.hg === f.ag && f.pens && f.pens[0] > f.pens[1]) ? f.h : f.a) : null);
export const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

/** Roll over to the next season. Returns a summary for the season review. */
export function endSeason(c) {
  if (c.round < SEASON_END) return null;
  const rng = stream(c.seed, c.season, 'season-end');
  setClock(c.world, c.season, SEASON_END);
  const moves = [], tables = {};
  for (let d = 0; d < 4; d++) tables[d] = divTable(c, d);
  const club = userClub(c), ud = club.division, upos = tables[ud].findIndex(r => r.id === club.id) + 1;
  for (let d = 0; d < 4; d++) {
    tables[d].forEach((r, i) => { const cl = clubById(c, r.id); post(c.world, cl, 'prize', prizeMoney(d, i + 1), `League prize money: ${ordinal(i + 1)} in the ${DIVISIONS[d]}`, `prize:${c.season}`); post(c.world, cl, 'wages', -weeklyWages(cl, c.world.players) * 14, 'Summer wages (14 weeks)', `summer:${c.season}`); cl.history.push({ season: c.season, div: d, pos: i + 1, pts: r.pts }); });
    if (d > 0) {
      const up = [tables[d][0].id, tables[d][1].id, playoffWinner(c.playoffs[d]?.final)].filter(Boolean);
      const down = tables[d - 1].slice(-3).map(r => r.id);
      up.forEach(id => { clubById(c, id).division = d - 1; moves.push({ id, from: d, to: d - 1 }); });
      down.forEach(id => { const cl = clubById(c, id); cl.division = d; moves.push({ id, from: d - 1, to: d }); for (const pid of cl.squad) c.world.players[pid].wage = Math.round(c.world.players[pid].wage * 0.7 / 100) * 100; relegated(cl, d - 1, d, c.season); });
    }
  }
  const me = moves.find(m => m.id === club.id);
  { // Sponsor bonuses for the season's outcome (paid before this season's deals expire).
    let b = 0;
    if (me && me.to < me.from) b += payBonus(c, club, 'promo', c.season, 'Promotion bonus');
    if (ud === 0 && upos <= 6) b += payBonus(c, club, 'top6', c.season, 'Top-six bonus');
    if (b) addNews(c, `Sponsor bonuses: \u00a3${(b / 1e6).toFixed(2)}m for the season\u2019s finish.`, 'good');
  }
  { // Supporters: the fanbase grows or shrinks with the season; your ticket price follows a change of division.
    const champs = new Set(Object.values(tables).map(t => t[0].id));
    for (const cl of c.world.clubs) { const m = moves.find(x => x.id === cl.id); seasonEnd(cl, m ? m.from - m.to : 0, champs.has(cl.id)); }
    if (me && club.supp) {
      const old = club.supp.price, ref = TICKET[me.to], nw = Math.max(1, Math.round(old * ref / TICKET[me.from]));
      club.supp.price = nw; delete club.supp.over;
      if (club.supp.stp) club.supp.stp = Math.max(1, Math.round(club.supp.stp * ref / TICKET[me.from] / 5) * 5);
      addNews(c, `Ticket prices move to the ${DIVISIONS[me.to]} level: \u00a3${old} \u2192 \u00a3${nw} (the division\u2019s normal price is \u00a3${ref}).`);
    }
  }
  const met = upos <= c.board.objective.target || !!(me && me.to < me.from);
  const summary = { season: c.season, division: ud, pos: upos, pts: tables[ud][upos - 1].pts, objective: c.board.objective, met, promoted: me && me.to < me.from, relegated: me && me.to > me.from, champion: upos === 1, moves, tables };
  c.history.push({ season: c.season, div: ud, pos: upos, pts: summary.pts, objective: c.board.objective.label, met, promoted: !!summary.promoted, relegated: !!summary.relegated, cup: cupFinish(c.cup, club.id), club: club.name, clubId: club.id });
  summary.cup = cupFinish(c.cup, club.id); summary.cupWinner = c.cup?.winner;
  if (upos === 1) c.stats.trophies.push(`${DIVISIONS[ud]} ${c.season}`);
  if (summary.promoted) c.stats.promotions++;
  const confBefore = c.board.confidence;
  const gap = c.board.objective.target - upos; // > 0: beat the target by that many places
  adjust(c, 'objective', met ? 10 + Math.min(10, Math.max(0, gap) * 2) : -Math.min(24, 6 + 3 * Math.max(1, -gap)));
  if (summary.promoted || summary.relegated) adjust(c, 'movement', summary.promoted ? 10 : -12);
  if (cupBoardBonus(summary.cup)) adjust(c, 'cup', cupBoardBonus(summary.cup));
  const line = sackLine(c.rep);
  if (c.board.confidence < line) { c.sacked = true; addNews(c, `The board has decided to make a change (confidence ${Math.round(c.board.confidence)}%, needed ${Math.round(line)}%). You have been sacked.`, 'bad'); }
  const repBefore = c.rep, repDelta = seasonRepChange(c.rep, { division: ud, pos: upos, target: c.board.objective.target, met, promoted: !!summary.promoted, relegated: !!summary.relegated, champion: upos === 1, cup: summary.cup, sacked: c.sacked });
  c.rep = +clamp(c.rep + repDelta, 1, 99).toFixed(1);
  c.repLog = [...(c.repLog || []), { season: c.season, before: repBefore, after: c.rep, reason: 'season' }].slice(-20);
  const name = id => clubById(c, id)?.name || '?';
  const review = startReview(c, { club, tables, ud, upos, moves, name, clubDiv: id => clubById(c, id)?.division, objective: c.board.objective, met, promoted: summary.promoted, relegated: summary.relegated });
  review.events = seasonEvents(c).map(e => ({ title: e.title, choice: e.choice, auto: e.auto }));

  // Loans end, then unrenewed contracts expire before players age.
  const loans = loanReturns(c, SEASON_OVER);
  const expired = contractExpiries(c);
  // Ageing, retirement, replacements.
  const pre = squad(c).map(p => ({ id: p.id, name: p.name, before: p.ovr, age: p.age, start: c.dev?.start?.[p.id] ?? p.ovr }));
  indexWorld(c.world); // contracts renewed this summer are priced on last season's world level
  const premium = new Map(c.world.clubs.filter(x => x.id !== club.id).map(x => [x.id, 1 + WAGE_PREMIUM * reserveOf(x, c.world.players)]));
  const { retired } = seasonAgeing(c.world, c.season, rng, club.id, premium);
  c.lastSummer = { season: c.season, rows: pre.map(r => ({ ...r, after: c.world.players[r.id]?.ovr ?? r.before, retired: retired.includes(r.id) })).sort((a, b) => (b.after - b.before) - (a.after - a.before)) };
  summary.development = c.lastSummer;
  { const up = c.lastSummer.rows.filter(r => r.after > r.before).slice(0, 3); if (up.length) addNews(c, `Summer development: ${up.map(r => `${r.name} +${r.after - r.before}`).join(', ')}. See Squad › Development.`, 'good'); }
  for (const id of retired) {
    const p = c.world.players[id], cl = p.clubId && clubById(c, p.clubId);
    if (cl) cl.squad = cl.squad.filter(x => x !== id);
    if (!p.clubId) c.world.freeAgents = c.world.freeAgents.filter(x => x !== id);
    if (cl && cl.id === club.id) addNews(c, `${p.name} has retired.`);
    delete c.world.players[id];
  }
  for (const cl of c.world.clubs) for (const p of summerBuild(cl)) if (cl.id === club.id) projectNews(c, p); // building carries on over the summer
  c.season++;
  setClock(c.world, c.season, 0);
  // Last season's regular income per club (excluding sales, loan fees and rescue money): the base for wage decisions.
  const regInc = cl => { const b = seasonBooks(cl, c.season - 1), pc = b?.cur || {}; return b ? totals(pc).tin - (pc.sales || 0) - (pc.loanIn || 0) - (pc.borrow || 0) - (pc.owner || 0) - (pc.writeoff || 0) : 0; };
  const income = new Map(c.world.clubs.map(cl => [cl.id, regInc(cl)]));
  const canAfford = (x, wk) => { const inc = income.get(x.id); return inc > 0 && (weeklyWages(x, c.world.players) + wk) * 54 <= WAGE_ROOM * inc; };
  for (const cl of c.world.clubs) {
    if (cl.id === club.id) continue;
    // Money first (strategy.js aiPlan): wages against last season's regular income.
    const prev = seasonBooks(cl, c.season - 1);
    const plan = aiPlan(cl, c.world.players, income.get(cl.id));
    // In debt: sell up to three of the highest earners; wages above 90% of income: sell one. A player nobody will buy
    // is released, which saves his future wages but brings in no money.
    const cuts = cl.balance < 0 ? 3 : plan.shed ? 1 : 0;
    for (let n = 0; n < cuts && cl.squad.length > 20 && (n === 0 || cl.balance < 0); n++) {
      const top = cl.squad.map(id => c.world.players[id]).sort((a, b) => b.wage - a.wage)[0];
      // A buyer needs the fee twice over and room for the wages (F6: stops wage problems being passed along a chain).
      const buyer = c.world.clubs.filter(x => x.id !== cl.id && x.id !== club.id && x.balance > top.value * 2 && x.division <= cl.division && canAfford(x, top.wage)).sort((a, b) => b.balance - a.balance)[0];
      cl.squad = cl.squad.filter(id => id !== top.id);
      if (buyer) { buyer.squad.push(top.id); top.clubId = buyer.id; transfer(c.world, buyer, cl, top.value, 'buys', 'sales', `${top.name} (${cl.balance < 0 ? 'debt' : 'wage'} sale)`); }
      else { top.clubId = null; c.world.freeAgents.push(top.id); }
    }
    // Wages well inside income and cash to spare: replace the weakest player with a better signing.
    if (plan.rich && cl.squad.length >= 24) {
      const weak = cl.squad.map(id => c.world.players[id]).sort((a, b) => a.ovr - b.ovr || b.age - a.age)[0];
      cl.squad = cl.squad.filter(id => id !== weak.id); weak.clubId = null; c.world.freeAgents.push(weak.id);
    }
    const need = Math.max(0, 24 - cl.squad.length);
    const level = DIV_LEVEL[cl.division] + (cl.strength - DIV_LEVEL[cl.division]) * 0.5 + (plan.rich ? 1.5 : 0);
    for (let i = 0; i < need; i++) {
      if (rng.chance(0.4)) { const p = academyIntake(cl, c.season, rng, 1)[0]; c.world.players[p.id] = p; cl.squad.push(p.id); continue; }
      const counts = {}; for (const id of cl.squad) { const q = c.world.players[id]; counts[q.pos] = (counts[q.pos] || 0) + 1; }
      const pos = Object.entries(MIX).sort((x, y) => (counts[x[0]] || 0) / x[1] - (counts[y[0]] || 0) / y[1])[0][0];
      // Quality follows what the wage bill can carry, not the cash pile (F6): the cash bonus only while wages are well inside income.
      const target = level + 0.5 + (plan.rich ? Math.min(1, Math.max(0, cl.balance) / 50e6) : 0) + rng.normal(0, 3);
      // Phase C: the price follows the cash pile instead (strategy.js reserveOf): a rich club pays up to the market
      // rate and up to 40% more in wages; it buys a fitting player from a lower-division AI club when one is
      // available (the fee stays in the pyramid), otherwise from abroad. See docs/FINANCE.md section 10.
      const reserve = reserveOf(cl, c.world.players), prem = 1 + WAGE_PREMIUM * reserve;
      if (reserve > 0 && rng.chance(0.5)) {
        const pool = c.world.clubs.filter(x => x.division > cl.division && x.id !== club.id && x.squad.length > 20)
          .flatMap(x => x.squad.map(id => [x, c.world.players[id]]))
          .filter(([, q]) => q && q.pos === pos && !q.loan && q.age >= 20 && q.age <= 29 && Math.abs(q.ovr - target) <= 2 && cl.balance > q.value * 1.5 && canAfford(cl, q.wage));
        if (pool.length) {
          const [from, q] = rng.pick(pool);
          from.squad = from.squad.filter(id => id !== q.id); cl.squad.push(q.id); q.clubId = cl.id; q.listed = false;
          q.contract = c.season + rng.int(2, 4); q.wage = Math.max(q.wage, Math.round(weeklyWage(q) * prem / 100) * 100);
          transfer(c.world, cl, from, q.value, 'buys', 'sales', `${q.name} from ${from.name}`);
          continue;
        }
      }
      const p = makePlayer(rng, { pos, target, age: rng.int(21, 29), season: c.season, clubId: cl.id });
      p.wage = Math.round(p.wage * prem / 100) * 100;
      c.world.players[p.id] = p; cl.squad.push(p.id); post(c.world, cl, 'buys', -Math.round(p.value * (0.25 + 0.5 * reserve)), `${p.name} signed`);
    }
    // One building project a summer when the club can afford it: a bigger ground if last season sold out, otherwise
    // the first facility below level 4 that costs under 15% of the bank balance (commercial ones first).
    if (!projects(cl).length && cl.balance > 0) {
      const occ = prev?.att?.n ? prev.att.sum / prev.att.n / prev.att.cap : 0, o = expansionOptions(cl)[0];
      if (occ > 0.95 && o && o.cost < cl.balance * 0.3) startProject(c.world, cl, 'stadium', o);
      else { const k = ['commercial', 'hospitality', 'training', 'medical', 'academy', 'scouting'].find(k => lvl(cl, k) < 4 && upgradeCost(cl, k) < cl.balance * 0.15); if (k) startProject(c.world, cl, k); }
    }
    cl.budget = Math.max(0, Math.round(cl.balance * 0.35 / 1e5) * 1e5);
  }
  for (const id of c.academy) { const p = c.world.players[id]; if (p) p.age++; }
  const intake = academyIntake(club, c.season, rng, 3);
  for (const p of intake) { c.world.players[p.id] = p; p.clubId = null; p.academyOf = club.id; c.academy.push(p.id); }
  c.academy = c.academy.filter(id => c.world.players[id]).slice(-8);
  // Keep the user's squad playable: academy graduates fill any gap below 18.
  while (club.squad.length < 18 && c.academy.length) {
    const p = c.world.players[c.academy.shift()]; p.academyOf = null; p.clubId = club.id; club.squad.push(p.id);
    addNews(c, `${p.name} steps up from the academy to fill a squad gap.`);
  }
  while (club.squad.length < 18) { const p = academyIntake(club, c.season, rng, 1)[0]; c.world.players[p.id] = p; club.squad.push(p.id); }
  club.budget = Math.max(0, Math.round(club.balance * 0.35 / 1e5) * 1e5); club.shift = 0; // budget moves last one season
  const wagePrev = club.wageBudget;
  // Reset for the new division, wage bill and stadium; raises the board granted carry over.
  club.wageBudget = Math.ceil(wageBudgetFor(club, c.world.players) * (1 + (club.wageBoost || 0)) / 5000) * 5000;
  // Refresh the free agent pool.
  const fa = Object.values(c.world.players).filter(p => !p.clubId && !p.academyOf);
  if (fa.length < 40) for (let i = fa.length; i < 40; i++) { const p = academyIntake({ division: 3, facilities: { academy: 1 }, id: null }, c.season, rng, 1)[0]; p.age = rng.int(20, 31); p.academy = false; p.clubId = null; refresh(p); c.world.players[p.id] = p; c.world.freeAgents.push(p.id); }
  c.world.freeAgents = Object.values(c.world.players).filter(p => !p.clubId && !p.academyOf).map(p => p.id);
  c.world.pidCounter = Math.max(c.world.pidCounter || 0, ...Object.keys(c.world.players).map(k => +k.slice(1)));
  c.round = 0; c.scoutPoints = 3;
  setupSeason(c);
  ensureLineup(c);
  controlRound(c, true); // financial control at the start of the season (strategy.js)
  if (!c.sacked) adjust(c, 'fresh', (55 - c.board.confidence) * 0.3);
  addNews(c, `Season ${c.season} begins. Board objective: ${c.board.objective.label}.`);
  const nextSquad = squad(c);
  const next = { season: c.season, division: club.division, objective: { ...c.board.objective }, budget: club.budget, wageBudget: club.wageBudget, wagePrev, wageBill: weeklyWages(club, c.world.players), balance: club.balance, squadSize: club.squad.length,
    expiring: nextSquad.filter(p => !p.loan && p.contract <= c.season).map(p => p.name), academy: intake.map(p => ({ name: p.name, pos: p.pos, pot: p.potential })) };
  c.offers = { season: c.season, round: 0, sacked: c.sacked, list: jobOffers(c, c.sacked, stream(c.seed, c.season, 'jobs')) };
  if (c.offers.list.length) addNews(c, c.sacked ? `Job offers: ${c.offers.list.map(o => clubById(c, o.id).name).join(', ')}.` : `${c.offers.list.length === 1 ? 'A club wants' : `${c.offers.list.length} clubs want`} you as their manager. Decide before the season starts.`, 'good');
  review.rep = { before: repBefore, after: c.rep, change: +(c.rep - repBefore).toFixed(1), tier: repTier(c.rep) };
  review.offers = c.offers.list.map(o => ({ ...o, name: clubById(c, o.id).name }));
  summary.review = storeReview(c, finishReview(c, review, { expired, loans, development: c.lastSummer, confBefore, confAfter: c.board.confidence, sacked: c.sacked, next: c.sacked ? null : next }));
  return summary;
}

// ---------- jobs ----------
/** Clubs looking for a manager now, with the reputation each needs. */
export function vacancies(c, rng) {
  const out = [];
  for (let d = 0; d < 4; d++) {
    const clubs = divClubs(c, d), ranks = clubs.map(x => ({ id: x.id, s: clubStrength(c, x) })).sort((a, b) => b.s - a.s || a.id.localeCompare(b.id)).map(x => x.id);
    const table = c.round >= 6 && c.round < LEAGUE_ROUNDS ? divTable(c, d).map(r => r.id) : null;
    for (const cl of clubs) {
      if (cl.id === c.userClubId) continue;
      const rank = ranks.indexOf(cl.id) + 1, need = clubNeed(d, rank), last = cl.history?.at(-1);
      let reason = null;
      if (table) { const pos = table.indexOf(cl.id) + 1; if (pos >= rank + 6 && pos >= 12) reason = `sacked their manager with the team ${ordinal(pos)}`; }
      else if (last && last.season === c.season - 1) {
        if (last.div < d) reason = 'sacked their manager after relegation';
        else if (last.div === d && last.pos >= rank + 6 && last.pos >= 10) reason = `sacked their manager after finishing ${ordinal(last.pos)}`;
      }
      if (!reason && rng.chance(table ? 0.015 : 0.06)) reason = 'lost their manager to another club';
      if (reason) out.push({ id: cl.id, division: d, need, reason });
    }
  }
  return out;
}
export function jobOffers(c, sacked, rng) {
  const cur = userClub(c), current = { id: cur.id, division: cur.division, need: clubNeed(cur.division, strengthRank(c)) };
  const fallback = sacked ? [2, 3].filter(d => d >= cur.division).flatMap(d => divClubs(c, d).filter(x => x.id !== cur.id).map(x => ({ id: x.id, division: d, need: clubNeed(d, strengthRank(c, x.id)) }))) : [];
  return pickOffers(vacancies(c, rng), c.rep, current, sacked, fallback);
}

/** Sacked mid-season: reputation drops and offers arrive. */
function sack(c, why) {
  const before = c.rep;
  c.sacked = true;
  c.rep = +clamp(c.rep - 6 * (0.6 + c.rep / 150), 1, 99).toFixed(1);
  c.repLog = [...(c.repLog || []), { season: c.season, before, after: c.rep, reason: 'sacked' }].slice(-20);
  addNews(c, `The board has run out of patience. You have been sacked. ${why}`, 'bad');
  c.offers = { season: c.season, round: c.round, sacked: true, list: jobOffers(c, true, stream(c.seed, c.season, c.round, 'jobs')) };
  addNews(c, `Job offers: ${c.offers.list.map(o => clubById(c, o.id).name).join(', ')}. See Home.`, 'info');
}

/** Take a job: hand back the old club and start at the new one, keeping the manager's record. */
export function takeJob(c, clubId) {
  c.shotbook = null; // the season shot book is per club
  const offer = c.offers?.list.find(o => o.id === clubId);
  if (!offer) return { reason: 'That offer is no longer open.' };
  const old = userClub(c), nw = clubById(c, clubId), P = c.world.players;
  for (const t of c.talks || []) if (t.status === 'open') { t.status = 'expired'; t.log.push({ who: 'note', text: 'Talks ended when you left the club.' }); }
  for (const id of old.squad) if (P[id]) P[id].listed = false;
  for (const id of c.academy) {
    const p = P[id]; if (!p) continue;
    p.academyOf = null;
    if (old.squad.length < 30) { p.clubId = old.id; old.squad.push(id); } else { p.clubId = null; c.world.freeAgents.push(id); }
  }
  const spell = c.spells?.at(-1); if (spell) Object.assign(spell, { endSeason: c.season, endRound: c.round });
  c.academy = []; c.userClubId = nw.id; c.sacked = false; c.offers = null; c.fctl = null; // a new club starts with a clean financial record
  c.results = []; c.lastSummer = null; c.trainReport = null; c.lineup = { xi: [], subs: [], captain: null };
  setClock(c.world, c.season, c.round); itemise(old, false, c.season); itemise(nw, true, c.season);
  c.board = { confidence: clamp(58 + (c.rep - offer.need) * 0.6, 45, 75), drivers: {}, reviews: [], asked: {} };
  c.board.objective = boardObjective(c);
  (c.spells ||= []).push({ clubId: nw.id, name: nw.name, season: c.season, round: c.round });
  devStart(c, squad(c));
  nw.wageBudget = wageBudgetFor(nw, P);
  c.academy = academyIntake(nw, c.season, stream(c.seed, c.season, c.round, 'academy', nw.id), 2).map(p => { P[p.id] = p; p.clubId = null; p.academyOf = nw.id; return p.id; });
  const auto = chooseSetup(nw, squad(c), null, true);
  c.tactics = { ...c.tactics, ...auto.tactics, mentality: 'Balanced', press: 'Medium' };
  c.lineup = { xi: auto.xi, subs: auto.subs, captain: auto.xi.map(id => P[id]).reduce((b, p) => (p.ovr > b.ovr ? p : b)).id };
  ensureLineup(c);
  addNews(c, `${c.manager} is the new manager of ${nw.name}. The board expects you to ${c.board.objective.label.toLowerCase()}.`, 'good');
  return { ok: true, club: nw };
}

/** Simulate the user's round instantly with the assistant (used for Instant mode in tests). */
export function quickRound(c) {
  const cfg = matchConfig(c, 'instant');
  if (!cfg) return processRound(c, null);
  const result = simulate(cfg);
  return processRound(c, { round: c.round, season: c.season, phase: cfg.phase, result });
}

/** Every new career starts in League Two (the fourth tier). */
export const START_DIV = 3;

export function restoreRuntime(c) {
  setPidCounter(c.world.pidCounter || Object.keys(c.world.players).length + 100);
  setCustomFormation(c.customFormation || null);
  if (c.tactics.formation === CUSTOM && !c.customFormation) c.tactics.formation = '4-3-3';
}
export { repTier, sackLine };
export { LEAGUE_ROUNDS, PLAYOFF_SEMI, PLAYOFF_FINAL, SEASON_END, zone, CUP_ROUNDS, CUP_NAME, cupFinish, tieWinner };
