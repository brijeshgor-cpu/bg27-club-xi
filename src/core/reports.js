// Club reports: finance ledger, morale drivers, training and development reviews.
// Everything here reads engine data (minutes, results, attribute changes, money movements); nothing is invented.
import { ageGrowth } from './development.js';
import { bestXI } from './ai.js';

// ---------- finance ledger ----------
export const LEDGER_KEYS = {
  income: [['gate', 'Matchday'], ['sponsor', 'Sponsorship'], ['prize', 'League prize money'], ['cup', 'Cup prize money'], ['sales', 'Player sales'], ['loanIn', 'Loan fees received']],
  spend: [['wages', 'Wages'], ['buys', 'Transfer fees'], ['loanOut', 'Loan fees paid'], ['invest', 'Investment']],
};
/** Record money for the user's club in this season's ledger (positive = income, negative = spending). */
export function book(c, key, amount) {
  if (!amount) return;
  c.ledger ||= {};
  const L = (c.ledger[c.season] ||= {});
  L[key] = (L[key] || 0) + Math.round(amount);
  for (const s of Object.keys(c.ledger)) if (+s < c.season - 4) delete c.ledger[s];
}
export function ledgerSummary(c, season = c.season) {
  const L = c.ledger?.[season] || {};
  const income = LEDGER_KEYS.income.map(([k, l]) => ({ k, l, v: L[k] || 0 }));
  const spend = LEDGER_KEYS.spend.map(([k, l]) => ({ k, l, v: -(L[k] || 0) }));
  const tin = income.reduce((t, x) => t + x.v, 0), tout = spend.reduce((t, x) => t + x.v, 0);
  return { income, spend, tin, tout, net: tin - tout, any: Object.keys(L).length > 0 };
}

// ---------- morale ----------
/**
 * Expected role, judged on ability alone for the current formation (fitness, form, morale, injuries and bans ignored):
 * the best XI are key players, the best 7 of the rest are rotation, everyone else is a squad player.
 */
export function squadRoles(players, formation) {
  const fresh = players.map(p => ({ ...p, fitness: 100, morale: 60, form: 6.6, injury: 0, suspended: 0 }));
  const sel = bestXI(fresh, formation, { rest: false }), roles = {};
  for (const id of sel.xi) if (id) roles[id] = 'Key player';
  for (const id of sel.subs) roles[id] ||= 'Rotation';
  for (const p of players) roles[p.id] ||= 'Squad player';
  return roles;
}
function nudge(p, d, why, c) {
  if (!d) return;
  p.morale = Math.max(10, Math.min(98, p.morale + d));
  (p.mlog ||= []).unshift({ s: c.season, r: c.round, d: +d.toFixed(1), why });
  p.mlog = p.mlog.slice(0, 6);
}
/**
 * Weekly morale drivers for the user's squad. `mins` maps player id to minutes this round;
 * `outcome` is 'W' | 'D' | 'L' | null. Results are already applied in the match code; we only log them here.
 */
export function moraleRound(c, players, mins, outcome, ratings) {
  const roles = squadRoles(players, c.tactics.formation), notes = [];
  for (const p of players) {
    const played = (mins[p.id] || 0) > 0, role = roles[p.id];
    if (outcome && played) {
      const d = outcome === 'W' ? 4 : outcome === 'L' ? -4 : 0;
      if (d) (p.mlog ||= []).unshift({ s: c.season, r: c.round, d, why: outcome === 'W' ? 'Won the match' : 'Lost the match' });
      if ((ratings[p.id] || 0) >= 7.5) (p.mlog ||= []).unshift({ s: c.season, r: c.round, d: 2, why: 'Excellent performance' });
    }
    if (played) { if (p.benched >= 3 && role !== 'Key player') nudge(p, 1.5, 'Back in the side', c); p.benched = 0; }
    else if (!p.injury && !p.suspended && outcome) {
      p.benched = (p.benched || 0) + 1;
      if (role === 'Key player') nudge(p, p.benched >= 3 ? -3.5 : -2, p.benched >= 3 ? `Left out ${p.benched} matches running` : 'Left out of the side', c);
      else if (role === 'Rotation' && p.benched >= 3) nudge(p, -1, `No minutes in ${p.benched} matches`, c);
      else if (role === 'Squad player' && p.benched >= 6) nudge(p, -0.6, 'Wants more playing time', c);
    }
    if (p.listed) nudge(p, -1, 'Transfer listed', c);
    if (p.contract <= c.season && c.round >= 19 && !p.loan) nudge(p, -0.5, 'Uncertain about his future', c);
    // Moods settle back toward normal over time (not logged: small and constant).
    p.morale = Math.max(10, Math.min(98, p.morale + (65 - p.morale) * 0.04));
    if (p.mlog) p.mlog = p.mlog.slice(0, 6);
    if (p.morale < 25 && !p.unhappy) { p.unhappy = true; notes.push(`${p.name} is unhappy (morale ${Math.round(p.morale)}). ${moraleReason(p)}`); }
    if (p.morale >= 40) p.unhappy = false;
  }
  return notes;
}
export function blockedMove(c, p, buyer) { nudge(p, -10, `Blocked a move to ${buyer.name}`, c); }
export function moraleReason(p) {
  const neg = (p.mlog || []).filter(m => m.d < 0);
  return neg.length ? `Main concern: ${neg[0].why.toLowerCase()}.` : '';
}
export const moraleLabel = m => (m >= 80 ? 'Delighted' : m >= 65 ? 'Content' : m >= 50 ? 'Steady' : m >= 35 ? 'Frustrated' : 'Unhappy');

// ---------- training and development ----------
/** Snapshot the user's squad at the start of a season (or when a player joins). */
export function devStart(c, players) {
  if (!c.dev || c.dev.season !== c.season) c.dev = { season: c.season, start: {}, gains: {} };
  for (const p of players) if (c.dev.start[p.id] == null) c.dev.start[p.id] = p.ovr;
}
/** Record one week of training. `log` holds { id, attr } gains from trainRound. */
export function trainingReport(c, players, log, injuries, fitBefore) {
  devStart(c, players);
  for (const g of log) { const G = (c.dev.gains[g.id] ||= {}); G[g.attr] = (G[g.attr] || 0) + 1; }
  const fitAfter = players.reduce((t, p) => t + p.fitness, 0) / Math.max(1, players.length);
  c.trainReport = { season: c.season, round: c.round, focus: c.training.focus, intensity: c.training.intensity, gains: log, injuries, fitness: +(fitAfter - fitBefore).toFixed(1) };
}

/** Expected summer change for a player, using the same formula as seasonAgeing (without the random part). */
export function projectedGrowth(p, club, isUser) {
  const age = p.age + 1, fac = club ? 1 + 0.12 * (club.facilities.training - 1) : 1, playF = Math.min(1.3, 0.55 + (p.apps || 0) / 40);
  if (age >= 31) return { delta: -Math.round(0.8 * (age - 29)), playF, note: 'Ageing: expect a decline' };
  if (age > 29 || p.ovr >= p.potential) return { delta: 0, playF, note: p.ovr >= p.potential ? 'At his potential' : 'At his peak' };
  const d = Math.min(p.potential - p.ovr, Math.round((p.potential - p.ovr) * 0.36 * ageGrowth(age - 1) * playF * fac * (isUser ? 0.75 : 1)));
  return { delta: d, playF, note: playF < 0.8 ? 'Needs more minutes to develop' : playF >= 1.2 ? 'Getting the minutes he needs' : 'Developing' };
}

/** Rows for the development review. */
export function devReview(c, players, club) {
  devStart(c, players);
  return players.map(p => {
    const start = c.dev.start[p.id] ?? p.ovr, g = c.dev.gains[p.id] || {}, proj = projectedGrowth(p, club, true);
    return { p, start, change: p.ovr - start, gains: g, trainingPoints: Object.values(g).reduce((t, v) => t + v, 0), proj };
  }).sort((a, b) => b.change - a.change || b.proj.delta - a.proj.delta);
}
