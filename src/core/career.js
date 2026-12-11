// Career orchestration: rounds, results, play-offs, season rollover, board, news.
import { stream } from './rng.js';
import { generateWorld, setPidCounter, DIVISIONS, makePlayer } from './gen.js';
const DIV_LEVEL = [72, 64.5, 59, 54], MIX = { GK: 3, CB: 4, FB: 4, DM: 2, CM: 4, AM: 2, WG: 3, ST: 3 };
import { roundRobin, table, zone, LEAGUE_ROUNDS, PLAYOFF_SEMI, PLAYOFF_FINAL, SEASON_END } from './league.js';
import { simulate } from './engine.js';
import { chooseSetup, setupPair, bestXI, available, lineupRatings } from './ai.js';
import { FORMATIONS } from './player.js';
import { DEFAULT_TACTICS, projectXg } from './tactics.js';
import { outcomeProbs } from './review.js';
import { trainRound, seasonAgeing, academyIntake, refresh } from './development.js';
import { roundFinance, prizeMoney, weeklyWages, TICKET } from './finance.js';
import { aiTransfers, WINDOW } from './transfers.js';
import { wageBudgetFor, windowTick, closeWindow, loanReturns, contractExpiries, expiring, DEADLINE, HALF_SEASON, SEASON_OVER } from './negotiation.js';

import { createCup, cupPending, userTie, advanceCup, tieWinner, cupFinish, CUP_ROUNDS, CUP_NAME } from './cup.js';

import { book, moraleRound, trainingReport, devStart } from './reports.js';
import { startReview, finishReview, storeReview, cupBoardBonus } from './season.js';

export const SAVE_VERSION = 5;
export { DIVISIONS };

export function previewWorld(seed) { return generateWorld(seed); }

export function newCareer(world, clubId, manager) {
  const c = {
    version: SAVE_VERSION, id: `car_${Date.now().toString(36)}`, created: Date.now(), seed: world.seed, manager: manager || 'The Gaffer',
    userClubId: clubId, season: 1, round: 0, world, fixtures: {}, playoffs: {}, tactics: { ...DEFAULT_TACTICS },
    lineup: { xi: [], subs: [], captain: null }, training: { focus: 'Passing', intensity: 'Medium' },
    news: [], talks: [], talkSeq: 0, board: { confidence: 60 }, history: [], results: [], scouted: [], shortlist: [], scoutPoints: 3, academy: [], lastMatch: null,
    stats: { played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, trophies: [], promotions: 0 }, sacked: false,
  };
  setupSeason(c);
  const club = userClub(c);
  const auto = chooseSetup(club, squad(c), null, true);
  c.tactics = { ...auto.tactics, mentality: 'Balanced', press: 'Medium' };
  c.lineup = { xi: auto.xi, subs: auto.subs, captain: auto.xi[[...auto.xi].map(id => c.world.players[id]).reduce((bi, p, i, arr) => (p.ovr > arr[bi].ovr ? i : bi), 0)] };
  addNews(c, `Welcome, ${c.manager}. The board expects you to ${c.board.objective.label.toLowerCase()}.`);
  return c;
}

export const userClub = c => clubById(c, c.userClubId);
export const clubById = (c, id) => c.world.clubs.find(x => x.id === id);
export const squad = (c, id = c.userClubId) => clubById(c, id).squad.map(pid => c.world.players[pid]);
export const divClubs = (c, d) => c.world.clubs.filter(x => x.division === d);
export const divTable = (c, d) => table(divClubs(c, d).map(x => x.id), c.fixtures[d]);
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
  const club = userClub(c), d = club.division;
  const ranked = divClubs(c, d).map(x => ({ id: x.id, s: clubStrength(c, x) })).sort((a, b) => b.s - a.s);
  const rank = ranked.findIndex(x => x.id === club.id) + 1;
  let objective;
  if (d === 0) objective = rank <= 3 ? { label: 'Challenge for the title', target: 2 } : rank <= 7 ? { label: 'Finish in the top six', target: 6 } : rank <= 12 ? { label: 'Finish in the top half', target: 10 } : { label: 'Avoid relegation', target: 17 };
  else objective = rank <= 3 ? { label: 'Win promotion', target: 2 } : rank <= 8 ? { label: 'Reach the play-offs', target: 6 } : rank <= 14 ? { label: 'Finish in the top half', target: 10 } : { label: d === 3 ? 'Finish in the top 16' : 'Avoid relegation', target: d === 3 ? 16 : 17 };
  c.board.objective = objective;
  devStart(c, squad(c));
  club.wageBudget = wageBudgetFor(club, c.world.players);
  if (!c.academy.length) c.academy = academyIntake(club, c.season, stream(c.seed, c.season, 'academy'), 3).map(p => { c.world.players[p.id] = p; p.clubId = null; p.academyOf = club.id; return p.id; });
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
  const myR = lineupRatings(squad(c), c.lineup.xi, c.tactics.formation, false);
  const s = chooseSetup(opp, squad(c, oppId), myR, fx.a === c.userClubId && !fx.neutral, stream(c.seed, c.season, c.round, 'opp'));
  return { club: opp, ...s };
}

export function matchConfig(c, mode) {
  ensureLineup(c);
  const fx = userFixture(c);
  if (!fx) return null;
  const opp = opponentSetup(c, fx), me = userClub(c);
  const mine = { club: me, players: squad(c), xi: c.lineup.xi, subs: c.lineup.subs, tactics: { ...c.tactics }, auto: { subs: mode !== 'interactive', tactics: false } };
  const theirs = { club: opp.club, players: squad(c, opp.club.id), xi: opp.xi, subs: opp.subs, tactics: opp.tactics, auto: { subs: true, tactics: true } };
  const userHome = fx.h === c.userClubId;
  return { seed: `${c.seed}|${c.season}|${c.round}|${fx.h}|${fx.a}${fx.cup ? '|cup' : ''}`, phase: fx.cup ? 'cup' : 'league', neutral: !!fx.neutral, home: userHome ? mine : theirs, away: userHome ? theirs : mine, userSide: userHome ? 0 : 1, round: c.round, season: c.season, fx };
}

function aiMatch(c, fx, rng, tag = '') {
  const h = clubById(c, fx.h), a = clubById(c, fx.a);
  const [hs, as] = setupPair(h, squad(c, h.id), a, squad(c, a.id), rng);
  return simulate({ seed: `${c.seed}|${c.season}|${c.round}|${fx.h}|${fx.a}${tag}`, neutral: !!fx.neutral, home: { club: h, players: squad(c, h.id), xi: hs.xi, subs: hs.subs, tactics: hs.tactics }, away: { club: a, players: squad(c, a.id), xi: as.xi, subs: as.subs, tactics: as.tactics } });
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
    const sideGoals = res.score[r.side], oppGoals = res.score[1 - r.side];
    p.morale = Math.max(10, Math.min(98, p.morale + (sideGoals > oppGoals ? 4 : sideGoals < oppGoals ? -4 : 0) + (r.rating >= 7.5 ? 2 : 0)));
    if (r.red) p.suspended = Math.max(p.suspended, rng.int(1, 3) + 1);
    else if (r.yellow) { p.yellows += r.yellow; if (p.yellows >= 5) { p.suspended = 2; p.yellows = 0; } }
  }
  for (const inj of res.injuries) { const p = c.world.players[inj.id]; if (p) p.injury = Math.max(p.injury, inj.matches + 1); }
  return played;
}

function recover(p, playedNow) {
  const sta = p.pos === 'GK' ? 75 : p.attr.sta;
  p.fitness = Math.min(100, Math.round(p.fitness + 3 + (100 - p.fitness) * (0.3 + sta / 1000) + (playedNow ? 0 : 2)));
  if (p.injury > 0) p.injury--;
  if (p.suspended > 0) p.suspended--;
}

function shootout(rng) { const hi = rng.int(4, 5), lo = hi === 5 ? rng.int(2, 4) : rng.int(2, 3); return rng.chance(0.5) ? [hi, lo] : [lo, hi]; }

/** Process a full round. `userRes` is the result of the user's match (if any). Idempotent per round. */
export function processRound(c, userRes) {
  if (c.sacked || c.round >= SEASON_END) return null;
  if (userRes && (userRes.round !== c.round || userRes.season !== c.season)) return null; // stale or duplicate
  const rng = stream(c.seed, c.season, c.round, 'round');
  if (cupPending(c)) {
    if (userTie(c)) return userRes && userRes.phase === 'cup' ? playCupRound(c, userRes) : null;
    playCupRound(c, null); // AI-only cup round, then carry on with the league round
  }
  if (userRes && userRes.phase === 'cup') return null; // stale cup result
  const ufx = userFixture(c);
  if (ufx && !userRes) return null; // user must play their match first
  const lists = [];
  if (c.round < LEAGUE_ROUNDS) for (let d = 0; d < 4; d++) lists.push(...c.fixtures[d][c.round]);
  else for (const po of Object.values(c.playoffs)) { if (c.round === PLAYOFF_SEMI) lists.push(...po.semi); else if (po.final) lists.push(po.final); }
  const playedIds = new Set(), summary = { user: null, round: c.round };
  for (const fx of lists) {
    if (fx.hg != null) continue;
    const isUser = fx.h === c.userClubId || fx.a === c.userClubId;
    const res = isUser ? userRes.result : aiMatch(c, fx, rng);
    if (c.round >= LEAGUE_ROUNDS && res.score[0] === res.score[1]) res.shootout = rng.chance(0.5) ? [5, 4] : [3, 4];
    for (const id of applyResult(c, fx, res, rng)) playedIds.add(id);
    if (isUser) summary.user = { fx, res };
  }
  for (const p of Object.values(c.world.players)) if (p.clubId) recover(p, playedIds.has(p.id));

  const club = userClub(c), d = club.division;
  // Finances (all clubs, simple).
  const tbl = divTable(c, d), pos = tbl.findIndex(r => r.id === club.id) + 1;
  for (const cl of c.world.clubs) {
    const isHome = lists.some(f => f.h === cl.id);
    const t = cl.id === club.id ? tbl : null;
    const led = roundFinance(cl, c.world.players, isHome && c.round < LEAGUE_ROUNDS, t ? (pos - 1) / 19 : 0.5, rng);
    if (cl.id === club.id) { summary.finance = led; book(c, 'gate', led.gate); book(c, 'sponsor', led.sponsor); book(c, 'wages', -led.wages); }
  }
  // Training (user squad).
  const mins = {}; if (summary.user) for (const r of summary.user.res.players) if (r.side === (summary.user.fx.h === club.id ? 0 : 1)) mins[r.id] = r.mins;
  const sq = squad(c), fitBefore = sq.reduce((t, p) => t + p.fitness, 0) / Math.max(1, sq.length), injBefore = new Set(sq.filter(p => p.injury).map(p => p.id)), tlog = [];
  for (const n of trainRound(sq, c.training, club.facilities, mins, rng, tlog)) addNews(c, n);
  trainingReport(c, sq, tlog, sq.filter(p => p.injury && !injBefore.has(p.id)).map(p => p.id), fitBefore);
  { // Morale drivers: playing time, listing, contracts (results are applied with the match).
    let outcome = null; const ratings = {};
    if (summary.user) { const { fx, res } = summary.user, u = fx.h === club.id ? 0 : 1; outcome = res.score[u] > res.score[1 - u] ? 'W' : res.score[u] < res.score[1 - u] ? 'L' : 'D'; for (const r of res.players) if (r.side === u && r.rating != null) ratings[r.id] = r.rating; }
    for (const n of moraleRound(c, sq, mins, outcome, ratings)) addNews(c, n, 'bad');
  }
  // User results, board and news.
  if (summary.user) {
    const { fx, res } = summary.user, u = fx.h === club.id ? 0 : 1, gf = res.score[u], ga = res.score[1 - u];
    const r = gf > ga || (res.shootout && res.shootout[u] > res.shootout[1 - u]) ? 'W' : gf < ga || res.shootout ? 'L' : 'D';
    c.results.push({ season: c.season, round: c.round, opp: u === 0 ? fx.a : fx.h, home: u === 0, gf, ga, r, kind: ufx.kind });
    const st = c.stats; st.played++; st[r.toLowerCase()]++; st.gf += gf; st.ga += ga;
    const px = [projectXg(res.pre[u], res.startTactics[u], res.pre[1 - u], res.startTactics[1 - u]).xg, projectXg(res.pre[1 - u], res.startTactics[1 - u], res.pre[u], res.startTactics[u]).xg];
    const pr = outcomeProbs(px[0], px[1]), exp = pr.w * 3 + pr.d, pts = r === 'W' ? 3 : r === 'D' ? 1 : 0;
    c.board.confidence += (pts - exp) * 2.6;
    const opp = clubById(c, u === 0 ? fx.a : fx.h);
    addNews(c, `${r === 'W' ? 'Win' : r === 'D' ? 'Draw' : 'Defeat'} ${u === 0 ? 'vs' : 'at'} ${opp.name}: ${gf}–${ga}${res.shootout ? ` (pens ${res.shootout[u]}–${res.shootout[1 - u]})` : ''}.`, r === 'W' ? 'good' : r === 'L' ? 'bad' : 'info');
    for (const inj of res.injuries.filter(i => i.side === u)) addNews(c, `${inj.name} injured: out for ${inj.matches} match${inj.matches > 1 ? 'es' : ''}.`, 'bad');
  }
  if (c.round < LEAGUE_ROUNDS) {
    const target = c.board.objective.target;
    c.board.confidence += pos <= target ? 0.4 : pos > target + 4 ? -0.8 : -0.2;
  }
  if (club.balance < 0) c.board.confidence -= 0.8;
  c.board.confidence = Math.max(0, Math.min(100, c.board.confidence));
  // Transfers by AI clubs and listed user players.
  if (WINDOW(c.round)) {
    for (const n of aiTransfers(c.world, club.id, c.season, rng, 5)) if (rng.chance(0.35)) addNews(c, n);
    windowTick(c);
  }
  c.scoutPoints = Math.min(6, c.scoutPoints + (WINDOW(c.round) ? 1 : 0.34));
  if (c.board.confidence < 8 && c.round >= 8) { c.sacked = true; addNews(c, 'The board has lost confidence. You have been relieved of your duties.', 'bad'); }

  summary.pos = pos;
  const wasOpen = WINDOW(c.round);
  c.round++;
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
  const summary = { user: null, round: c.round, cup: true, stage: i };
  const playedIds = new Set();
  for (const fx of c.cup.rounds[i].ties) {
    const isUser = fx.h === club.id || fx.a === club.id;
    const res = isUser ? userRes.result : aiMatch(c, fx, rng, '|cup');
    if (res.score[0] === res.score[1]) res.shootout = shootout(rng);
    for (const id of applyResult(c, fx, res, rng)) playedIds.add(id);
    if (!R.neutral) { const hc = clubById(c, fx.h), g = Math.round(hc.capacity * 0.8) * TICKET[hc.division]; hc.balance += g; if (hc.id === club.id) book(c, 'gate', g); }
    if (isUser) summary.user = { fx, res };
  }
  for (const p of Object.values(c.world.players)) if (p.clubId) recover(p, playedIds.has(p.id));
  if (summary.user) {
    const { fx, res } = summary.user, u = fx.h === club.id ? 0 : 1, gf = res.score[u], ga = res.score[1 - u];
    const won = tieWinner(fx) === club.id, r = gf > ga ? 'W' : gf < ga ? 'L' : won ? 'W' : 'L';
    const opp = clubById(c, u === 0 ? fx.a : fx.h), gap = club.division - opp.division; // > 0: opponent from a higher division
    c.results.push({ season: c.season, round: c.round, opp: opp.id, home: u === 0 && !fx.neutral, gf, ga, r, kind: 'cup' });
    const st = c.stats; st.played++; st[r === 'W' ? 'w' : gf === ga ? 'd' : 'l']++; st.gf += gf; st.ga += ga;
    c.board.confidence = Math.max(0, Math.min(100, c.board.confidence + (won ? 1 + Math.max(0, gap) * 1.5 + (i === CUP_ROUNDS.length - 1 ? 8 : 0) : -(gap < 0 ? 2 - gap : 0.5))));
    addNews(c, `${CUP_NAME} ${R.name.toLowerCase()}: ${won ? 'through' : 'out'} after ${gf}–${ga} ${u === 0 && !fx.neutral ? 'vs' : fx.neutral ? 'v' : 'at'} ${opp.name}${res.shootout ? ` (pens ${res.shootout[u]}–${res.shootout[1 - u]})` : ''}.`, won ? 'good' : 'bad');
    summary.cupResult = { won, next: won && i + 1 < CUP_ROUNDS.length ? CUP_ROUNDS[i + 1].name : null, trophy: won && i === CUP_ROUNDS.length - 1 };
    c.lastMatch = { round: c.round, season: c.season, cup: true };
  }
  const balBefore = club.balance;
  for (const n of advanceCup(c, rng, id => clubById(c, id))) addNews(c, n);
  book(c, 'cup', club.balance - balBefore);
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
  const moves = [], tables = {};
  for (let d = 0; d < 4; d++) tables[d] = divTable(c, d);
  const club = userClub(c), ud = club.division, upos = tables[ud].findIndex(r => r.id === club.id) + 1;
  for (let d = 0; d < 4; d++) {
    tables[d].forEach((r, i) => { const cl = clubById(c, r.id); cl.balance += prizeMoney(d, i + 1) - weeklyWages(cl, c.world.players) * 14; if (cl.id === club.id) { book(c, 'prize', prizeMoney(d, i + 1)); book(c, 'wages', -weeklyWages(cl, c.world.players) * 14); } cl.history.push({ season: c.season, div: d, pos: i + 1, pts: r.pts }); });
    if (d > 0) {
      const up = [tables[d][0].id, tables[d][1].id, playoffWinner(c.playoffs[d]?.final)].filter(Boolean);
      const down = tables[d - 1].slice(-3).map(r => r.id);
      up.forEach(id => { clubById(c, id).division = d - 1; moves.push({ id, from: d, to: d - 1 }); });
      down.forEach(id => { const cl = clubById(c, id); cl.division = d; moves.push({ id, from: d - 1, to: d }); for (const pid of cl.squad) c.world.players[pid].wage = Math.round(c.world.players[pid].wage * 0.7 / 100) * 100; cl.balance += prizeMoney(d - 1, 18) * 0.5; if (cl.id === club.id) book(c, 'prize', prizeMoney(d - 1, 18) * 0.5); });
    }
  }
  const me = moves.find(m => m.id === club.id);
  const met = upos <= c.board.objective.target || !!(me && me.to < me.from);
  const summary = { season: c.season, division: ud, pos: upos, pts: tables[ud][upos - 1].pts, objective: c.board.objective, met, promoted: me && me.to < me.from, relegated: me && me.to > me.from, champion: upos === 1, moves, tables };
  c.history.push({ season: c.season, div: ud, pos: upos, pts: summary.pts, objective: c.board.objective.label, met, promoted: !!summary.promoted, relegated: !!summary.relegated, cup: cupFinish(c.cup, club.id) });
  summary.cup = cupFinish(c.cup, club.id); summary.cupWinner = c.cup?.winner;
  if (upos === 1) c.stats.trophies.push(`${DIVISIONS[ud]} ${c.season}`);
  if (summary.promoted) c.stats.promotions++;
  const confBefore = c.board.confidence;
  c.board.confidence = Math.max(0, Math.min(100, c.board.confidence + (met ? 18 : -22) + (summary.promoted ? 10 : 0) - (summary.relegated ? 15 : 0) + cupBoardBonus(summary.cup)));
  if (c.board.confidence < 15) { c.sacked = true; addNews(c, 'The board has decided to make a change. You have been sacked.', 'bad'); }
  const name = id => clubById(c, id)?.name || '?';
  const review = startReview(c, { club, tables, ud, upos, moves, name, clubDiv: id => clubById(c, id)?.division, objective: c.board.objective, met, promoted: summary.promoted, relegated: summary.relegated });

  // Loans end, then unrenewed contracts expire before players age.
  const loans = loanReturns(c, SEASON_OVER);
  const expired = contractExpiries(c);
  // Ageing, retirement, replacements.
  const pre = squad(c).map(p => ({ id: p.id, name: p.name, before: p.ovr, age: p.age, start: c.dev?.start?.[p.id] ?? p.ovr }));
  const { retired } = seasonAgeing(c.world, c.season, rng, club.id);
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
  c.season++;
  for (const cl of c.world.clubs) {
    if (cl.id === club.id) continue;
    // Clubs in debt cut their highest earners.
    while (cl.balance < 0 && cl.squad.length > 20) {
      const top = cl.squad.map(id => c.world.players[id]).sort((a, b) => b.wage - a.wage)[0];
      const buyer = c.world.clubs.filter(x => x.id !== cl.id && x.id !== club.id && x.balance > top.value * 2 && x.division <= cl.division).sort((a, b) => b.balance - a.balance)[0];
      cl.squad = cl.squad.filter(id => id !== top.id);
      if (buyer) { buyer.squad.push(top.id); top.clubId = buyer.id; buyer.balance -= top.value; cl.balance += top.value; }
      else { top.clubId = null; c.world.freeAgents.push(top.id); cl.balance += top.wage * 20; }
    }
    const need = Math.max(0, 24 - cl.squad.length);
    const level = DIV_LEVEL[cl.division] + (cl.strength - DIV_LEVEL[cl.division]) * 0.5;
    for (let i = 0; i < need; i++) {
      if (rng.chance(0.4)) { const p = academyIntake(cl, c.season, rng, 1)[0]; c.world.players[p.id] = p; cl.squad.push(p.id); continue; }
      const counts = {}; for (const id of cl.squad) { const q = c.world.players[id]; counts[q.pos] = (counts[q.pos] || 0) + 1; }
      const pos = Object.entries(MIX).sort((x, y) => (counts[x[0]] || 0) / x[1] - (counts[y[0]] || 0) / y[1])[0][0];
      const p = makePlayer(rng, { pos, target: level + 0.5 + Math.min(2.5, Math.max(0, cl.balance) / 25e6) + rng.normal(0, 3), age: rng.int(21, 29), season: c.season, clubId: cl.id });
      c.world.players[p.id] = p; cl.squad.push(p.id); cl.balance -= Math.round(p.value * 0.25);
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
  club.budget = Math.max(0, Math.round(club.balance * 0.35 / 1e5) * 1e5);
  // Refresh the free agent pool.
  const fa = Object.values(c.world.players).filter(p => !p.clubId && !p.academyOf);
  if (fa.length < 40) for (let i = fa.length; i < 40; i++) { const p = academyIntake({ division: 3, facilities: { academy: 1 }, id: null }, c.season, rng, 1)[0]; p.age = rng.int(20, 31); p.academy = false; p.clubId = null; refresh(p); c.world.players[p.id] = p; c.world.freeAgents.push(p.id); }
  c.world.freeAgents = Object.values(c.world.players).filter(p => !p.clubId && !p.academyOf).map(p => p.id);
  c.world.pidCounter = Math.max(c.world.pidCounter || 0, ...Object.keys(c.world.players).map(k => +k.slice(1)));
  c.round = 0; c.scoutPoints = 3;
  setupSeason(c);
  ensureLineup(c);
  addNews(c, `Season ${c.season} begins. Board objective: ${c.board.objective.label}.`);
  const nextSquad = squad(c);
  const next = { season: c.season, division: club.division, objective: { ...c.board.objective }, budget: club.budget, wageBudget: club.wageBudget, wageBill: weeklyWages(club, c.world.players), balance: club.balance, squadSize: club.squad.length,
    expiring: nextSquad.filter(p => !p.loan && p.contract <= c.season).map(p => p.name), academy: intake.map(p => ({ name: p.name, pos: p.pos, pot: p.potential })) };
  summary.review = storeReview(c, finishReview(c, review, { expired, loans, development: c.lastSummer, confBefore, confAfter: c.board.confidence, sacked: c.sacked, next: c.sacked ? null : next }));
  return summary;
}

/** Simulate the user's round instantly with the assistant (used for Instant mode in tests). */
export function quickRound(c) {
  const cfg = matchConfig(c, 'instant');
  if (!cfg) return processRound(c, null);
  const result = simulate(cfg);
  return processRound(c, { round: c.round, season: c.season, phase: cfg.phase, result });
}

export function restoreRuntime(c) { setPidCounter(c.world.pidCounter || Object.keys(c.world.players).length + 100); }
export { LEAGUE_ROUNDS, PLAYOFF_SEMI, PLAYOFF_FINAL, SEASON_END, zone, CUP_ROUNDS, CUP_NAME, cupFinish, tieWinner };
