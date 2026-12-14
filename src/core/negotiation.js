// Negotiations: transfer fees, player terms, loans, incoming bids and contract renewals.
// Every deal goes back and forth: the other side has hidden limits and limited patience.
import { stream } from './rng.js';
import { weeklyWage } from './player.js';
import { joinMargin } from './manager.js';
import { askingPrice, willJoin, fmtMoney, WINDOW, MAX_SQUAD, MIN_SQUAD } from './transfers.js';
import { weeklyWages, SPONSOR, TICKET } from './finance.js';
import { blockedMove } from './reports.js';
import { transfer, post } from './ledger.js';

export const HALF_SEASON = 19, SEASON_OVER = 40;
export const DEADLINE = r => r === 4 || r === 22;
const windowId = r => (r <= 4 ? 'summer' : 'january');
const r10k = v => Math.round(v / 1e4) * 1e4;
const r100 = v => Math.round(v / 100) * 100;

// ---------- helpers ----------
const clubOf = (c, id) => c.world.clubs.find(x => x.id === id);
const user = c => clubOf(c, c.userClubId);
const sq = (c, cl) => cl.squad.map(id => c.world.players[id]).filter(Boolean);
const rngFor = (c, t, tag = '') => stream(c.seed, c.season, c.round, 'talk', t ? t.id : 'x', t ? t.log.length : 0, tag);
const prefYears = p => (p.age <= 23 ? 4 : p.age <= 28 ? 3 : p.age <= 31 ? 2 : 1);
const say = (t, who, text) => t.log.push({ who, text });
export const openTalks = c => (c.talks || []).filter(t => t.status === 'open');
export const talkFor = (c, pid) => openTalks(c).find(t => t.pid === pid);

/** The board's weekly wage limit for a club, based on income and the current bill. */
export function wageBudgetFor(cl, players) {
  const bill = weeklyWages(cl, players);
  const income = SPONSOR[cl.division] + cl.capacity * 0.75 * TICKET[cl.division] * 0.5;
  return Math.ceil(Math.max(bill * 1.08, income * 0.8) / 5000) * 5000;
}
export const wageBill = c => weeklyWages(user(c), c.world.players);
/** What a player would cost the user per week (loanees cost their share). */
const userCost = p => p.wage * (p.loan ? p.loan.share : 1);

/** Is the player central to his club? (best at his position, or well above the squad average) */
export function isCore(c, p) {
  const cl = p.clubId && clubOf(c, p.clubId); if (!cl) return false;
  const s = sq(c, cl), same = s.filter(x => x.pos === p.pos).sort((a, b) => b.ovr - a.ovr);
  const top14 = [...s].sort((a, b) => b.ovr - a.ovr).slice(0, 14), avg = top14.reduce((t, x) => t + x.ovr, 0) / Math.max(1, top14.length);
  return same[0] === p || p.ovr >= avg + 3;
}

function blocked(c, pid, kind) {
  return (c.talks || []).some(t => t.pid === pid && t.kind === kind && t.status === 'failed' && t.season === c.season &&
    (kind === 'renew' ? c.round - t.round < 6 : t.window === windowId(t.round) && windowId(c.round) === t.window && WINDOW(c.round)));
}

function newTalk(c, kind, p, other, extra) {
  c.talks ||= []; c.talkSeq = (c.talkSeq || 0) + 1;
  const t = { id: `t${c.talkSeq}`, kind, pid: p.id, other, stage: 'fee', status: 'open', season: c.season, round: c.round, window: windowId(c.round), patience: 3, log: [], ...extra };
  c.talks.push(t);
  return t;
}

// ---------- opening talks ----------
/** Start talks to buy a player (fee with the club, then terms with the player). Free agents go straight to terms. */
export function openBuy(c, pid) {
  const p = c.world.players[pid], cl = user(c);
  if (!WINDOW(c.round)) return { reason: 'The transfer window is closed.' };
  if (talkFor(c, pid)) return { talk: talkFor(c, pid) };
  if (p.loan) return { reason: `${p.name} is on loan and cannot be bought until he returns to his club.` };
  if (cl.squad.length >= MAX_SQUAD) return { reason: 'Your squad is full (32).' };
  if (!willJoin(p, cl, c.world, joinMargin(c.rep ?? 40))) return { reason: `${p.name} is not interested in joining a club at your level.` };
  if (blocked(c, pid, 'buy')) return { reason: 'Talks broke down earlier in this window. Try again next window.' };
  const rng = rngFor(c, null, `buy${pid}`);
  if (!p.clubId) {
    const t = newTalk(c, 'buy', p, null, { stage: 'terms', fee: 0 });
    startTerms(c, t, rng, 1.05);
    return { talk: t };
  }
  const seller = clubOf(c, p.clubId);
  if (seller.squad.length <= 20) return { reason: `${seller.name} are short of players and will not sell.` };
  const V = askingPrice(p, c.world), core = isCore(c, p);
  const floor = V * (core ? 0.95 : p.listed ? 0.85 : 0.88) * (seller.balance < 0 ? 0.9 : 1) * rng.range(0.97, 1.05);
  const t = newTalk(c, 'buy', p, seller.id, { ask: r10k(Math.max(floor * 1.04, V * rng.range(1, 1.08))), h: { min: floor }, patience: 3 + (p.listed ? 1 : 0) + (seller.balance < 0 ? 1 : 0) });
  say(t, 'them', `${seller.name} value ${p.name} at ${fmtMoney(t.ask)}.${core ? ' He is a key player for them.' : p.listed ? ' He is on their transfer list.' : ''}`);
  return { talk: t };
}

/** Start talks to loan a player in. Any player, any club, if he is willing to drop down. */
export function openLoan(c, pid, duration = 'season') {
  const p = c.world.players[pid], cl = user(c);
  if (!WINDOW(c.round)) return { reason: 'The transfer window is closed.' };
  if (talkFor(c, pid)) return { talk: talkFor(c, pid) };
  if (!p.clubId) return { reason: 'Free agents can be signed outright, not loaned.' };
  if (p.loan) return { reason: `${p.name} is already out on loan.` };
  if (cl.squad.length >= MAX_SQUAD) return { reason: 'Your squad is full (32).' };
  const top = Math.max(...sq(c, cl).map(x => x.ovr));
  if (p.ovr > top + 9) return { reason: `${p.name} will not drop that far for a loan.` };
  if (blocked(c, pid, 'loan')) return { reason: 'Loan talks broke down earlier in this window.' };
  const parent = clubOf(c, p.clubId);
  if (parent.squad.length <= 20) return { reason: `${parent.name} cannot spare any players.` };
  const rng = rngFor(c, null, `loan${pid}`), core = isCore(c, p);
  const until = c.round < HALF_SEASON && duration === 'half' ? HALF_SEASON : SEASON_OVER;
  const part = until === HALF_SEASON ? 0.55 : c.round >= HALF_SEASON ? 0.55 : 1;
  const fee = p.value * (core ? 0.22 : 0.07) * part * rng.range(0.9, 1.1);
  const minShare = core ? 1 : Math.round(rng.range(0.5, 0.75) * 20) / 20;
  const t = newTalk(c, 'loan', p, parent.id, { until, ask: r10k(fee * 1.12) + 0, share: Math.min(1, minShare + (core ? 0 : 0.15)), h: { min: fee * 0.85, minShare }, patience: 3 });
  say(t, 'them', `${parent.name} will loan ${p.name} ${until === HALF_SEASON ? 'until January' : 'for the season'} for ${fmtMoney(t.ask)}, with you paying ${Math.round(t.share * 100)}% of his ${fmtMoney(p.wage)}/wk wage.`);
  return { talk: t };
}

/** Ask the player about a new contract. */
export function openRenew(c, pid) {
  const p = c.world.players[pid];
  if (p.clubId !== c.userClubId || p.loan) return { reason: 'Only your own players can be offered new contracts.' };
  if (talkFor(c, pid)) return { talk: talkFor(c, pid) };
  if (p.contract > c.season + 2) return { reason: `${p.name} is happy with his current deal (to S${p.contract}).` };
  if (p.morale < 30) return { reason: `${p.name} is unhappy and will not discuss a new contract.` };
  if (blocked(c, pid, 'renew')) return { reason: `${p.name} wants a break from talks. Try again in a few weeks.` };
  const t = newTalk(c, 'renew', p, c.userClubId, { stage: 'terms', fee: 0 });
  const s = sq(c, user(c)).sort((a, b) => b.ovr - a.ovr), star = s.indexOf(p) < 3;
  startTerms(c, t, rngFor(c, t), (star ? 1.15 : 1.05) * (p.morale >= 70 ? 0.97 : 1));
  return { talk: t };
}

/** Offer a squad player out on loan: an AI club makes a proposal. */
export function openLoanOut(c, pid, duration = 'season') {
  const p = c.world.players[pid], cl = user(c);
  if (!WINDOW(c.round)) return { reason: 'The transfer window is closed.' };
  if (talkFor(c, pid)) return { talk: talkFor(c, pid) };
  if (p.clubId !== cl.id || p.loan) return { reason: 'Only your own players can be loaned out.' };
  if (cl.squad.length <= MIN_SQUAD) return { reason: `You need at least ${MIN_SQUAD} players.` };
  const rng = rngFor(c, null, `lo${pid}`);
  const takers = c.world.clubs.filter(x => x.id !== cl.id && x.squad.length < 28).filter(x => {
    const s = sq(c, x).sort((a, b) => b.ovr - a.ovr); return p.ovr >= (s[10]?.ovr ?? 0) - 2 && p.ovr <= s[0].ovr + 9;
  }).sort((a, b) => b.balance - a.balance).slice(0, 6);
  if (!takers.length) return { reason: `No club is interested in taking ${p.name} on loan right now.` };
  const x = rng.pick(takers), until = c.round < HALF_SEASON && duration === 'half' ? HALF_SEASON : SEASON_OVER;
  const part = until === HALF_SEASON || c.round >= HALF_SEASON ? 0.55 : 1, rich = x.balance > 5e6;
  const t = newTalk(c, 'loanOut', p, x.id, { incoming: true, until, ask: r10k(p.value * 0.04 * part * rng.range(0.7, 1.2)), share: Math.round(rng.range(rich ? 0.75 : 0.5, rich ? 1 : 0.8) * 20) / 20, patience: 3 });
  t.h = { max: t.ask * rng.range(1.3, 1.8) + 2e4, maxShare: Math.min(1, t.share + rng.range(0.05, 0.25)) };
  say(t, 'them', `${x.name} offer ${fmtMoney(t.ask)} to take ${p.name} ${until === HALF_SEASON ? 'until January' : 'for the season'}, paying ${Math.round(t.share * 100)}% of his wage.`);
  return { talk: t };
}

/** Ask clubs for bids on a player now (during a window). */
export function inviteBids(c, pid) {
  const p = c.world.players[pid];
  if (!WINDOW(c.round)) return { reason: 'The transfer window is closed.' };
  if (talkFor(c, pid)) return { talk: talkFor(c, pid) };
  if (user(c).squad.length <= MIN_SQUAD) return { reason: `You need at least ${MIN_SQUAD} players.` };
  const t = makeBid(c, p, rngFor(c, null, `inv${pid}`), true);
  return t ? { talk: t } : { reason: `No club can afford ${p.name} right now.` };
}

function startTerms(c, t, rng, mult) {
  const p = c.world.players[t.pid];
  const base = Math.max(t.kind === 'renew' ? p.wage * 1.05 : p.wage * 1.1, weeklyWage(p));
  t.stage = 'terms';
  t.years = prefYears(p);
  t.ask = r100(base * mult * rng.range(1.0, 1.1));
  t.h = { ...(t.h || {}), minWage: base * mult * rng.range(0.88, 0.95) };
  t.patience = 3;
  say(t, 'player', `${p.name} wants ${fmtMoney(t.ask)}/wk on a ${t.years}-year deal.`);
}

/** An AI club bids for a user player. */
function makeBid(c, p, rng, invited) {
  const cl = user(c);
  const buyers = c.world.clubs.filter(x => x.id !== cl.id && x.squad.length < 28 && x.budget >= p.value * 0.9).filter(x => {
    const s = sq(c, x).sort((a, b) => b.ovr - a.ovr); return p.ovr <= s[0].ovr + 5 && p.ovr >= (s[10]?.ovr ?? 0) - 1;
  }).sort((a, b) => b.budget - a.budget).slice(0, 5);
  if (!buyers.length) return null;
  const b = rng.pick(buyers), soft = p.listed || invited;
  const offer = r10k(p.value * (soft ? rng.range(0.75, 0.9) : rng.range(0.85, 1.0)));
  const max = Math.min(b.budget, p.value * (soft ? rng.range(0.95, 1.12) : rng.range(1.08, 1.35)));
  const t = newTalk(c, 'sell', p, b.id, { incoming: true, ask: Math.min(offer, r10k(max)), h: { max }, patience: 3 });
  say(t, 'them', `${b.name} bid ${fmtMoney(t.ask)} for ${p.name}.`);
  return t;
}

// ---------- responding ----------
/**
 * Respond to a negotiation. action: 'offer' | 'accept' | 'walk'.
 * offer is { fee } for fee stages, { wage, years } for terms, { fee, share } for loans.
 * Returns { ok, done, failed, message }.
 */
export function respond(c, id, action, offer = {}) {
  const t = (c.talks || []).find(x => x.id === id);
  if (!t || t.status !== 'open') return { message: 'These talks are over.' };
  const p = c.world.players[t.pid];
  const stale = staleReason(c, t, p);
  if (stale) { close(t, 'failed', stale); return { failed: true, message: stale }; }
  if (action === 'walk') {
    close(t, 'failed', t.incoming ? 'You rejected the offer.' : 'You walked away.'); t.walked = true;
    const buyer = clubOf(c, t.other);
    if (t.kind === 'sell' && buyer && buyer.division < user(c).division) { blockedMove(c, p, buyer); say(t, 'note', `${p.name} is unhappy that you blocked the move.`); }
    return { failed: true, message: 'Talks ended' };
  }
  const rng = rngFor(c, t);
  if (t.stage === 'terms') return terms(c, t, p, action, offer, rng);
  if (t.kind === 'buy') return feeBuy(c, t, p, action, offer, rng);
  if (t.kind === 'sell') return feeSell(c, t, p, action, offer, rng);
  if (t.kind === 'loan') return loanIn(c, t, p, action, offer, rng);
  if (t.kind === 'loanOut') return loanOut(c, t, p, action, offer, rng);
  return { message: 'Unknown talks.' };
}

function staleReason(c, t, p) {
  if (!p || p.retired) return 'The player is no longer available.';
  if (t.kind !== 'renew' && !WINDOW(c.round)) return 'The transfer window has closed.';
  if ((t.kind === 'buy' || t.kind === 'loan') && (p.clubId || null) !== t.other) return `${p.name} has moved elsewhere.`;
  if ((t.kind === 'sell' || t.kind === 'loanOut' || t.kind === 'renew') && p.clubId !== c.userClubId) return `${p.name} is no longer at the club.`;
  return null;
}
function close(t, status, text) { t.status = status; if (text) say(t, 'note', text); }

/** Shared haggling: `dir` +1 when the other side's ask falls toward us, -1 when their offer rises toward us. */
function haggle(t, A, limit, dir, step = 0.45) {
  const K = t.ask;
  if (dir > 0 ? A >= K : A <= K) return { agree: A };
  const insult = dir > 0 ? A < limit * 0.65 : A > limit * 1.3;
  t.patience -= insult ? 2 : 1;
  const next = dir > 0 ? Math.max(limit, K - step * (K - A)) : Math.min(limit, K + step * (A - K));
  const within = dir > 0 ? A >= limit : A <= limit;
  if (within && (Math.abs(next - A) <= 0.03 * Math.max(A, 1) || t.patience <= 0)) return { agree: A, reluctant: t.patience <= 0 };
  if (t.patience <= 0) return { fail: true };
  t.ask = next;
  return { counter: next, insult };
}

function feeBuy(c, t, p, action, offer, rng) {
  const seller = clubOf(c, t.other), cl = user(c);
  const A = action === 'accept' ? t.ask : r10k(+offer.fee || 0);
  if (A > 0 && c.fctl?.stage >= 1) return { message: 'Financial restrictions: no transfer fees until the club\u2019s health recovers to Caution.' };
  if (A > cl.budget) return { message: `That is more than your budget (${fmtMoney(cl.budget)}).` };
  say(t, 'you', action === 'accept' ? `You accept ${fmtMoney(A)}.` : `You offer ${fmtMoney(A)}.`);
  const r = haggle(t, A, t.h.min, +1);
  if (r.fail) { close(t, 'failed', `${seller.name} end talks.`); return { failed: true, message: `${seller.name} have ended talks.` }; }
  if (r.counter != null) { t.ask = r10k(r.counter); say(t, 'them', r.insult ? `${seller.name} are insulted. They still want ${fmtMoney(t.ask)}.` : `${seller.name} come back at ${fmtMoney(t.ask)}.`); return { ok: true, message: 'Counter-offer received' }; }
  t.fee = r.agree;
  say(t, 'them', `${seller.name} accept ${fmtMoney(t.fee)}${r.reluctant ? ', reluctantly' : ''}. Now agree terms with ${p.name}.`);
  startTerms(c, t, rng, seller.division > cl.division ? 1.0 : seller.division < cl.division ? 1.12 : 1.05);
  return { ok: true, message: 'Fee agreed: now agree personal terms' };
}

function terms(c, t, p, action, offer, rng) {
  void rng;
  const cl = user(c);
  const wage = action === 'accept' ? t.ask : r100(+offer.wage || 0), years = Math.max(1, Math.min(5, +(offer.years || t.years)));
  const current = t.kind === 'renew' ? p.wage : 0, budget = cl.wageBudget || wageBudgetFor(cl, c.world.players);
  if (wageBill(c) - current + wage > budget) return { message: `That would take your wage bill over the board's limit of ${fmtMoney(budget)}/wk.` };
  if (t.kind === 'buy' && t.fee > cl.budget) return { message: 'You can no longer afford the fee.' };
  say(t, 'you', `You offer ${fmtMoney(wage)}/wk for ${years} year${years > 1 ? 's' : ''}.`);
  const eff = wage * (1 - 0.04 * Math.abs(years - prefYears(p)));
  const r = action === 'accept' ? { agree: wage } : haggle(t, eff, t.h.minWage, +1, 0.4);
  if (r.fail) { close(t, 'failed', `${p.name} has ended talks.`); return { failed: true, message: `${p.name} turned you down.` }; }
  if (r.counter != null) {
    t.ask = r100(r.counter);
    say(t, 'player', `${p.name} wants ${fmtMoney(t.ask)}/wk${years !== prefYears(p) ? ` and would prefer ${prefYears(p)} year${prefYears(p) > 1 ? 's' : ''}` : ''}.`);
    return { ok: true, message: 'Counter-offer received' };
  }
  // Deal done.
  if (t.kind === 'renew') {
    p.wage = wage; p.contract = c.season + years; p.morale = Math.min(95, p.morale + 5);
    close(t, 'done', `${p.name} signs a new ${years}-year contract.`);
    return { ok: true, done: true, message: `${p.name} signs until S${p.contract}` };
  }
  const seller = t.other && clubOf(c, t.other);
  if (cl.budget < t.fee || cl.squad.length >= MAX_SQUAD) { close(t, 'failed', 'The deal could not be completed.'); return { failed: true, message: 'Deal could not be completed' }; }
  cl.budget -= t.fee; transfer(c.world, cl, seller, t.fee, 'buys', 'sales', `${p.name}${seller ? ` from ${seller.name}` : ' (free)'}`, `buy:${t.id}`);
  if (seller) { seller.squad = seller.squad.filter(id => id !== p.id); seller.budget += Math.round(t.fee * 0.6); }
  else c.world.freeAgents = c.world.freeAgents.filter(id => id !== p.id);
  p.clubId = cl.id; cl.squad.push(p.id); p.listed = false; p.wage = wage; p.contract = c.season + years; p.morale = Math.min(90, p.morale + 8);
  c.shortlist = (c.shortlist || []).filter(x => x !== p.id);
  close(t, 'done', `${p.name} signs${seller ? ` from ${seller.name} for ${fmtMoney(t.fee)}` : ' on a free'}.`);
  news(c, `${p.name} signs${seller ? ` from ${seller.name} for ${fmtMoney(t.fee)}` : ' on a free transfer'} on ${fmtMoney(wage)}/wk until S${p.contract}.`, 'good');
  return { ok: true, done: true, message: `${p.name} signed` };
}

function feeSell(c, t, p, action, offer, rng) {
  void rng;
  const b = clubOf(c, t.other), cl = user(c);
  if (cl.squad.length <= MIN_SQUAD) return { message: `You need at least ${MIN_SQUAD} players.` };
  const A = action === 'accept' ? t.ask : r10k(+offer.fee || 0);
  say(t, 'you', action === 'accept' ? `You accept ${fmtMoney(A)}.` : `You ask for ${fmtMoney(A)}.`);
  const r = haggle(t, A, t.h.max, -1, 0.5);
  if (r.fail) { close(t, 'failed', `${b.name} withdraw their bid.`); return { failed: true, message: `${b.name} withdrew their bid` }; }
  if (r.counter != null) { t.ask = r10k(r.counter); say(t, 'them', r.insult ? `${b.name} think you are dreaming, but raise their bid to ${fmtMoney(t.ask)}.` : `${b.name} raise their bid to ${fmtMoney(t.ask)}.`); return { ok: true, message: 'Improved bid received' }; }
  const fee = r.agree;
  removeFromLineup(c, p.id);
  cl.squad = cl.squad.filter(id => id !== p.id); b.squad.push(p.id); p.clubId = b.id; p.listed = false;
  b.budget = Math.max(0, b.budget - fee); transfer(c.world, b, cl, fee, 'buys', 'sales', `${p.name} to ${b.name}`, `sell:${t.id}`); cl.budget += fee;
  if (p.wage < weeklyWage(p)) p.wage = weeklyWage(p);
  close(t, 'done', `${p.name} joins ${b.name} for ${fmtMoney(fee)}.`);
  news(c, `${p.name} sold to ${b.name} for ${fmtMoney(fee)}.`, 'good');
  return { ok: true, done: true, message: `Sold to ${b.name}` };
}

/** Express a loan offer as a fee at the club's minimum wage share. */
const loanEquiv = (c, t, p, fee, share) => fee + (share - t.h.minShare) * p.wage * loanWeeks(c, t);
const loanWeeks = (c, t) => Math.max(1, (t.until === HALF_SEASON ? HALF_SEASON : 38) - c.round);

function loanIn(c, t, p, action, offer, rng) {
  void rng;
  const parent = clubOf(c, t.other), cl = user(c);
  const fee = action === 'accept' ? t.ask : r10k(+offer.fee || 0), share = action === 'accept' ? t.share : Math.max(0, Math.min(1, Math.round((+offer.share || 0) * 20) / 20));
  if (fee > 0 && c.fctl?.stage >= 1) return { message: 'Financial restrictions: no loan fees until the club\u2019s health recovers to Caution.' };
  if (fee > cl.budget) return { message: `That is more than your budget (${fmtMoney(cl.budget)}).` };
  const budget = cl.wageBudget || wageBudgetFor(cl, c.world.players);
  if (wageBill(c) + p.wage * share > budget) return { message: `His wage share would take you over the board's limit of ${fmtMoney(budget)}/wk.` };
  say(t, 'you', `You offer ${fmtMoney(fee)} and ${Math.round(share * 100)}% of wages.`);
  if (action !== 'accept' && share < t.h.minShare) {
    t.patience -= 1;
    if (t.patience <= 0) { close(t, 'failed', `${parent.name} end talks.`); return { failed: true, message: `${parent.name} ended talks` }; }
    say(t, 'them', `${parent.name} insist you pay at least ${Math.round(t.h.minShare * 100)}% of his wages.`);
    t.share = Math.max(t.share, t.h.minShare);
    return { ok: true, message: 'They want a bigger wage share' };
  }
  if (action !== 'accept') {
    const askEq = loanEquiv(c, t, p, t.ask, t.share), A = loanEquiv(c, t, p, fee, share);
    t.ask = askEq;
    const r = haggle(t, A, t.h.min, +1);
    if (r.fail) { close(t, 'failed', `${parent.name} end talks.`); return { failed: true, message: `${parent.name} ended talks` }; }
    if (r.counter != null) {
      t.share = share; t.ask = r10k(Math.max(0, r.counter - (share - t.h.minShare) * p.wage * loanWeeks(c, t)));
      if (t.ask <= fee) t.ask = r10k(fee + 1e4);
      say(t, 'them', `${parent.name} want ${fmtMoney(t.ask)} with ${Math.round(share * 100)}% of wages.`);
      return { ok: true, message: 'Counter-offer received' };
    }
  }
  if (cl.squad.length >= MAX_SQUAD) return { message: 'Your squad is full (32).' };
  cl.budget -= fee; transfer(c.world, cl, parent, fee, 'loanOut', 'loanIn', `${p.name} on loan from ${parent.name}`, `loanin:${t.id}`);
  parent.squad = parent.squad.filter(id => id !== p.id); (parent.loanedOut ||= []).push(p.id);
  cl.squad.push(p.id); p.clubId = cl.id; p.listed = false;
  p.loan = { from: parent.id, share, until: t.until };
  close(t, 'done', `${p.name} joins on loan.`);
  news(c, `${p.name} joins on loan from ${parent.name} ${t.until === HALF_SEASON ? 'until January' : 'for the season'} (${fmtMoney(fee)}, ${Math.round(share * 100)}% of wages).`, 'good');
  return { ok: true, done: true, message: `${p.name} joins on loan` };
}

function loanOut(c, t, p, action, offer, rng) {
  void rng;
  const x = clubOf(c, t.other), cl = user(c);
  if (cl.squad.length <= MIN_SQUAD) return { message: `You need at least ${MIN_SQUAD} players.` };
  const fee = action === 'accept' ? t.ask : r10k(+offer.fee || 0), share = action === 'accept' ? t.share : Math.max(0, Math.min(1, Math.round((+offer.share || 0) * 20) / 20));
  say(t, 'you', `You ask for ${fmtMoney(fee)} and ${Math.round(share * 100)}% of wages.`);
  if (action !== 'accept') {
    if (share > t.h.maxShare) {
      t.patience -= 1;
      if (t.patience <= 0) { close(t, 'failed', `${x.name} lose interest.`); return { failed: true, message: `${x.name} lost interest` }; }
      say(t, 'them', `${x.name} will pay at most ${Math.round(t.h.maxShare * 100)}% of his wages.`);
      t.share = t.h.maxShare;
      return { ok: true, message: 'They have a wage limit' };
    }
    const w = p.wage * loanWeeks(c, t);
    const askEq = t.ask + (t.share - share) * w, A = fee;
    const maxFee = t.h.max + (t.h.maxShare - share) * w;
    t.ask = askEq;
    const r = haggle(t, A, maxFee, -1, 0.5);
    if (r.fail) { close(t, 'failed', `${x.name} lose interest.`); return { failed: true, message: `${x.name} lost interest` }; }
    if (r.counter != null) { t.share = share; t.ask = r10k(r.counter); say(t, 'them', `${x.name} offer ${fmtMoney(t.ask)} with ${Math.round(share * 100)}% of wages.`); return { ok: true, message: 'Improved offer received' }; }
  }
  removeFromLineup(c, p.id);
  cl.squad = cl.squad.filter(id => id !== p.id); (cl.loanedOut ||= []).push(p.id);
  x.squad.push(p.id); p.clubId = x.id; p.listed = false; transfer(c.world, x, cl, fee, 'loanOut', 'loanIn', `${p.name} on loan to ${x.name}`, `loanout:${t.id || p.id + ':' + c.season}`); cl.budget += fee;
  p.loan = { from: cl.id, share, until: t.until };
  close(t, 'done', `${p.name} goes on loan to ${x.name}.`);
  news(c, `${p.name} loaned to ${x.name} ${t.until === HALF_SEASON ? 'until January' : 'for the season'} (${fmtMoney(fee)}, they pay ${Math.round(share * 100)}% of wages).`, 'good');
  return { ok: true, done: true, message: `${p.name} loaned to ${x.name}` };
}

// ---------- round hooks (called by career.js) ----------
function news(c, text, kind = 'info') { c.news.unshift({ text, kind, season: c.season, round: c.round }); c.news = c.news.slice(0, 30); }
export function removeFromLineup(c, pid) {
  c.lineup.xi = c.lineup.xi.map(id => (id === pid ? null : id)); c.lineup.subs = c.lineup.subs.filter(id => id !== pid);
  if (c.lineup.captain === pid) c.lineup.captain = null;
}

/** During a window round: AI bids arrive for listed and in-demand players. */
export function windowTick(c) {
  const cl = user(c), rng = stream(c.seed, c.season, c.round, 'bids'), dl = DEADLINE(c.round);
  if (cl.squad.length <= MIN_SQUAD) return;
  const busy = new Set(openTalks(c).map(t => t.pid));
  const mine = sq(c, cl).filter(p => !p.loan && !busy.has(p.id));
  for (const p of mine.filter(p => p.listed)) if (rng.chance(dl ? 0.55 : 0.35) && !blockedBid(c, p.id)) { const t = makeBid(c, p, rng, false); if (t) { busy.add(p.id); news(c, `${clubOf(c, t.other).name} bid ${fmtMoney(t.ask)} for ${p.name}. See Transfers › Talks.`); } }
  if (rng.chance(dl ? 0.4 : 0.2)) {
    const sorted = mine.filter(p => !busy.has(p.id) && !p.listed).sort((a, b) => b.ovr - a.ovr), top = sorted.slice(0, 8);
    if (top.length) { const p = rng.pick(top); if (!blockedBid(c, p.id)) { const t = makeBid(c, p, rng, false); if (t) news(c, `${clubOf(c, t.other).name} bid ${fmtMoney(t.ask)} for ${p.name}. See Transfers › Talks.`); } }
  }
}
const blockedBid = (c, pid) => (c.talks || []).some(t => t.pid === pid && t.kind === 'sell' && t.season === c.season && t.window === windowId(c.round) && t.walked);

/** When a window closes, unfinished talks lapse. Keep the history short. */
export function closeWindow(c) {
  for (const t of openTalks(c)) if (t.kind !== 'renew') close(t, 'expired', 'The window closed before a deal was done.');
  c.talks = (c.talks || []).filter(t => t.status === 'open' || t.season === c.season).slice(-40);
}

/** Return loans that end now (`until` is HALF_SEASON or SEASON_OVER). */
export function loanReturns(c, until) {
  const out = [];
  for (const p of Object.values(c.world.players)) {
    if (!p.loan || p.loan.until > until) continue;
    const from = clubOf(c, p.loan.from), at = clubOf(c, p.clubId);
    if (at) { at.squad = at.squad.filter(id => id !== p.id); if (at.id === c.userClubId) removeFromLineup(c, p.id); }
    if (from) { from.loanedOut = (from.loanedOut || []).filter(id => id !== p.id); from.squad.push(p.id); p.clubId = from.id; }
    else { p.clubId = null; c.world.freeAgents.push(p.id); }
    if (from?.id === c.userClubId || at?.id === c.userClubId) out.push(`${p.name} ${from?.id === c.userClubId ? 'returns from his loan at' : 'returns to'} ${from?.id === c.userClubId ? at?.name : from?.name}.`);
    delete p.loan;
  }
  for (const n of out) news(c, n);
  return out;
}

/** End of season: the user's players whose contracts run out leave on a free. */
export function contractExpiries(c) {
  const cl = user(c), gone = [];
  for (const p of sq(c, cl)) {
    if (p.loan || p.contract > c.season) continue;
    if (cl.squad.length - gone.length <= MIN_SQUAD) { p.contract = c.season + 1; news(c, `${p.name} agrees a one-year extension to keep the squad at ${MIN_SQUAD}.`); continue; }
    gone.push(p);
  }
  for (const p of gone) {
    cl.squad = cl.squad.filter(id => id !== p.id); removeFromLineup(c, p.id);
    p.clubId = null; p.listed = false; c.world.freeAgents.push(p.id);
    p.contract = c.season + 1; p.wage = weeklyWage(p);
    news(c, `${p.name} leaves on a free transfer as his contract expires.`, 'bad');
  }
  return gone;
}

/** Players whose contracts expire at the end of this season. */
export const expiring = c => sq(c, user(c)).filter(p => !p.loan && p.contract <= c.season);

/** Upgrade a v1 save. */
export function upgradeV2(data) {
  data.talks ||= []; data.talkSeq ||= 0;
  for (const cl of data.world.clubs) cl.loanedOut ||= [];
  const cl = data.world.clubs.find(x => x.id === data.userClubId);
  if (!cl.wageBudget) cl.wageBudget = wageBudgetFor(cl, data.world.players);
  data.version = 2;
  return data;
}
