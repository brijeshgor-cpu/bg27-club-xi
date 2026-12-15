// The board: what moves its confidence, mid-season reviews, ultimatums and requests from the manager.
import { stream } from './rng.js';
import { sackLine, clamp } from './manager.js';

export const REVIEW_ROUNDS = [12, 25]; // reviews after the 13th and 26th league matches
export const ULT_MATCHES = 6;
export const ULT_MARGIN = 12; // an ultimatum comes this far above the sacking line (engine 6.4: 8 → 12, boards had grown too patient)

export const DRIVERS = {
  results: 'Results against expectations', table: 'League position', debt: 'Club in debt', objective: 'Season objective',
  movement: 'Promotion or relegation', fresh: 'New-season reset', cup: 'Cup run', events: 'Club events', request: 'Your requests', ultimatum: 'Ultimatum', patience: 'Asked for patience',
};

/** Change confidence and remember why, per season. */
export function adjust(c, key, delta) {
  const b = c.board, before = b.confidence;
  b.confidence = clamp(before + delta, 0, 100);
  const d = (b.drivers ||= {}), s = (d[c.season] ||= {});
  s[key] = +((s[key] || 0) + (b.confidence - before)).toFixed(2);
  for (const k of Object.keys(d)) if (+k < c.season - 1) delete d[k];
}

export const driverList = (c, season = c.season) => Object.entries(c.board.drivers?.[season] || {}).filter(([, v]) => Math.abs(v) >= 0.5).map(([k, v]) => ({ k, label: DRIVERS[k] || k, v })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));

/** Points per game the board expects, from where the squad ranks in the division (1 = strongest). */
// The range follows how spread out each division is (real points-per-game spread: PL 0.50, Championship 0.33, League
// One 0.39, League Two 0.29), so a strong squad in a tight league is not expected to run away with it.
const PPG_RANGE = [0.8, 0.53, 0.62, 0.46];
export const expectedPpg = (rank, div = 0) => +(1.4 + (PPG_RANGE[div] ?? 0.8) * (10.5 - rank) / 19).toFixed(2);

function status(conf, line) {
  return conf >= 75 ? 'Delighted' : conf >= 55 ? 'Satisfied' : conf >= line + ULT_MARGIN + 10 ? 'Patient' : conf >= line + ULT_MARGIN ? 'Concerned' : 'Losing patience';
}

/**
 * Board checks after each round. `x`: { round (league round index just played), pos, target, rank, leaguePts (user's points from a league match this round, else null), rep }.
 * Returns { sacked, review, ultimatum } for the round summary.
 */
export function boardRound(c, x) {
  const b = c.board, line = sackLine(x.rep), out = {};
  const u = b.ultimatum;
  if (u && u.season === c.season && !u.done && x.leaguePts != null) {
    u.pts += x.leaguePts; u.played++;
    if (u.pts >= u.need) { u.done = 'passed'; adjust(c, 'ultimatum', Math.max(0, line + ULT_MARGIN + 14 - b.confidence) + 4); out.ultimatum = { passed: true, ...u }; news(c, `Ultimatum met: ${u.pts} points from ${u.played} matches. The board is reassured, for now.`, 'good'); }
    else if (u.played >= u.matches || u.pts + (u.matches - u.played) * 3 < u.need) { u.done = 'failed'; out.ultimatum = { passed: false, ...u }; out.sacked = `You needed ${u.need} points from ${u.matches} matches and took ${u.pts}${u.played < u.matches ? ' with the target already out of reach' : ''}.`; }
    else out.ultimatum = { ...u };
  } else if (x.round >= 5 && x.round <= 37 - 3 && b.confidence < line + ULT_MARGIN && !(u && u.season === c.season)) {
    const matches = Math.min(ULT_MATCHES, 37 - x.round);
    const need = Math.round(matches * expectedPpg(x.rank, x.div) * 0.85); // a real improvement, not just avoiding collapse
    b.ultimatum = { season: c.season, from: x.round + 1, matches, need, pts: 0, played: 0, done: null };
    out.ultimatum = { ...b.ultimatum, issued: true };
    news(c, `Board ultimatum: take ${need} points from the next ${matches} league matches or you will be sacked.`, 'bad');
  } else if (u && u.season === c.season && u.done === 'passed' && b.confidence < line - 6) {
    out.sacked = 'Results fell away again after the ultimatum.';
  }
  if (!out.sacked && b.confidence < line + ULT_MARGIN + 10 && b.warned !== c.season && !(b.ultimatum?.season === c.season)) {
    b.warned = c.season;
    news(c, `The board is concerned about results. Confidence is ${Math.round(b.confidence)}%; below ${Math.round(line + ULT_MARGIN)}% they will set an ultimatum.`, 'bad');
  }
  if (REVIEW_ROUNDS.includes(x.round)) {
    const ppg = x.played ? x.points / x.played : 0, exp = expectedPpg(x.rank, x.div);
    const st = status(b.confidence, line);
    const lines = [
      x.pos <= x.target ? `${ord(x.pos)} is on course for the objective (top ${x.target}).` : `${ord(x.pos)} is ${x.pos - x.target} place${x.pos - x.target === 1 ? '' : 's'} below the objective (top ${x.target}).`,
      `${ppg.toFixed(2)} points per game against an expected ${exp.toFixed(2)} for this squad.`,
    ];
    if (x.balance < 0) lines.push('The club is in debt, which the board wants fixed.');
    const top = driverList(c)[0];
    if (top) lines.push(`Biggest factor so far: ${top.label.toLowerCase()} (${top.v > 0 ? '+' : ''}${top.v.toFixed(0)}).`);
    out.review = { season: c.season, round: x.round, conf: Math.round(b.confidence), status: st, lines, pos: x.pos, target: x.target };
    b.reviews = [...(b.reviews || []), out.review].slice(-4);
    news(c, `Board review: ${st.toLowerCase()}. ${lines[0]}`, st === 'Delighted' || st === 'Satisfied' ? 'good' : st === 'Patient' ? 'info' : 'bad');
  }
  return out;
}

// ---------- requests ----------
export const REQUESTS = {
  budget: { label: 'More transfer money', th: 58, text: 'Ask for extra transfer budget.' },
  wages: { label: 'Raise the wage limit', th: 62, text: 'Ask for 10% more room in the wage budget.' },
  facility: { label: 'Fund a facility upgrade', th: 70, text: 'Ask the board to pay for the next training or academy upgrade.' },
  patience: { label: 'Ask for patience', th: 0, text: 'Buy time when results are poor. Once a season, and it costs reputation.' },
};
const REFUSAL_COOLDOWN = 4;

/** What a request would give, before asking. */
export function requestOffer(type, club, facilityCost) {
  if (type === 'budget') return { amount: clamp(Math.round(Math.max(0, club.balance) * 0.12 / 1e5) * 1e5, 2e5, 2e7) };
  if (type === 'wages') return { amount: Math.round((club.wageBudget || 0) * 0.1 / 100) * 100 };
  if (type === 'facility') return facilityCost;
  return { confidence: 8, rep: 3 };
}

/** The board's mood towards a request: score, chance and whether it can be asked now. */
export function requestState(c, type, x) {
  const b = c.board, asked = b.asked?.[c.season] || {};
  const R = REQUESTS[type];
  const form = (c.results || []).filter(r => r.season === c.season).slice(-6);
  const ppg = form.length ? form.reduce((t, r) => t + (r.r === 'W' ? 3 : r.r === 'D' ? 1 : 0), 0) / form.length : 1.4;
  const score = b.confidence + (x.rep - 40) * 0.4 + (x.balance < 0 ? -25 : 0) + (ppg - 1.4) * 8;
  const chance = type === 'patience' ? 1 : clamp((score - R.th + 15) / 30, 0.05, 0.95);
  let block = null;
  if (c.sacked) block = 'You are not in a job.';
  else if (asked[type]) block = 'Already asked this season.';
  else if (b.refusedAt != null && b.refusedSeason === c.season && c.round - b.refusedAt < REFUSAL_COOLDOWN) block = `The board will not discuss more requests for ${REFUSAL_COOLDOWN - (c.round - b.refusedAt)} more round${REFUSAL_COOLDOWN - (c.round - b.refusedAt) === 1 ? '' : 's'}.`;
  else if (type === 'patience' && b.confidence >= 40) block = 'Only when confidence is below 40%.';
  else if (type === 'facility' && !x.facility) block = 'Training and academy are both at the top level.';
  else if (type === 'budget' && x.balance <= 0) block = 'The club has no money to give.';
  return { chance, mood: chance >= 0.7 ? 'Likely' : chance >= 0.35 ? 'Possible' : 'Unlikely', block };
}

/** Ask. Returns { ok, text, effect } and records the outcome; the caller applies money changes. */
export function makeRequest(c, type, x) {
  const st = requestState(c, type, x);
  if (st.block) return { ok: false, blocked: true, text: st.block };
  const b = c.board;
  ((b.asked ||= {})[c.season] ||= {})[type] = true;
  for (const k of Object.keys(b.asked)) if (+k < c.season) delete b.asked[k];
  if (type === 'patience') { adjust(c, 'patience', 8); return { ok: true, text: 'The board agrees to give you more time. Your standing in the game takes a knock.', rep: -3 }; }
  const ok = stream(c.seed, c.season, c.round, 'request', type).next() < st.chance;
  if (!ok) { adjust(c, 'request', -2); b.refusedAt = c.round; b.refusedSeason = c.season; return { ok: false, text: 'The board turns the request down and is not pleased to have been asked.' }; }
  adjust(c, 'request', -3);
  return { ok: true, text: 'The board agrees, and will expect results in return.' };
}

function news(c, text, kind) { c.news.unshift({ text, kind, season: c.season, round: c.round }); c.news = c.news.slice(0, 30); }
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
