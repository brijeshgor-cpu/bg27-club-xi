// The club finance ledger: the single source of truth for every club's cash.
//
// Every change to a club's bank balance goes through post(). It updates the balance and the club's running totals
// by category for the current season (all clubs), and, for the manager's club, appends an itemised transaction.
// Money is in whole pounds (integers). Budgets (transfer, wage) are spending limits, not cash, and live elsewhere.
//
// Invariant, checked by test/finance.mjs: opening balance + the season's postings = balance, for every club and season.
import { monthOf } from './calendar.js';

/** Categories: [label, +1 income / −1 spending]. Keys match the season reviews written before the ledger existed. */
export const CATS = {
  gate: ['Tickets', 1], stix: ['Season tickets', 1], extras: ['Food, drink & shop', 1], sponsor: ['Sponsorship', 1], tv: ['Broadcasting', 1], prize: ['League prize money', 1], cup: ['Cup prize money', 1],
  sales: ['Player sales', 1], loanIn: ['Loan fees received', 1], otherIn: ['Other income', 1], borrow: ['Loans received', 1], owner: ['Owner funding', 1], writeoff: ['Debts written off', 1],
  wages: ['Wages', -1], ops: ['Matchday costs', -1], upkeep: ['Stadium & facilities upkeep', -1], buys: ['Transfer fees', -1], loanOut: ['Loan fees paid', -1], invest: ['Investment', -1], otherOut: ['Other costs', -1], repay: ['Loan repayments', -1], interest: ['Loan interest', -1],
};
export const INCOME = Object.keys(CATS).filter(k => CATS[k][1] > 0), SPEND = Object.keys(CATS).filter(k => CATS[k][1] < 0);
const KEEP_HIST = 25, KEEP_SNAP = 2; // seasons of totals kept for every club; seasons of itemised detail for yours

/** The game clock the ledger dates postings with. Set by the career at each round, cup round and season end. */
export const setClock = (world, season, round, mid = false) => { world.clock = { season, round, mid }; };
const clockOf = world => world.clock || { season: 1, round: 0, mid: false };

/** A club's finance record, created on first use (new worlds and migrated saves alike). */
export function finOf(club, season = 1) {
  if (!club.fin) club.fin = { s: season, open: Math.round(club.balance), cur: {}, att: null, hist: [], bal: [] };
  return club.fin;
}

/** Close the season's books: totals move to history, and a new season opens at the current balance. */
function roll(club, season) {
  const f = club.fin;
  f.hist.push({ s: f.s, open: f.open, close: Math.round(club.balance), cur: f.cur, att: f.att });
  if (f.hist.length > KEEP_HIST) f.hist.shift();
  f.s = season; f.open = Math.round(club.balance); f.cur = {}; f.att = null;
  if (club.tx) club.tx = club.tx.filter(t => t.s >= season - (KEEP_SNAP - 1));
  f.bal = f.bal.filter(b => b.s >= season - (KEEP_SNAP - 1));
}

/**
 * Move money in (amount > 0) or out (amount < 0) of a club's bank account.
 * `ref` makes a posting idempotent for your club: a second posting with the same ref is ignored.
 * Returns the amount posted (0 if nothing happened).
 */
export function post(world, club, cat, amount, desc = '', ref = null) {
  if (!CATS[cat]) throw new Error(`Unknown finance category ${cat}`);
  amount = Math.round(amount);
  if (!amount) return 0;
  const ck = clockOf(world), f = finOf(club, ck.season);
  if (f.s < ck.season) roll(club, ck.season);
  if (club.tx && ref && club.tx.some(t => t.ref === ref)) return 0;
  club.balance = Math.round(club.balance) + amount;
  f.cur[cat] = (f.cur[cat] || 0) + amount;
  if (club.tx) club.tx.push({ id: club.txSeq = (club.txSeq || 0) + 1, s: ck.season, r: ck.round, mid: ck.mid ? 1 : 0, cat, a: amount, d: desc, ref });
  if (club.tx && cat === 'sales' && amount > (f.rec?.sale?.v || 0)) (f.rec ||= {}).sale = { v: amount, s: ck.season, d: desc };
  return amount;
}

/** Move money between two clubs (a transfer or loan fee): one posting each side, same amount. */
export function transfer(world, from, to, fee, catFrom, catTo, desc = '', ref = null) {
  if (from) post(world, from, catFrom, -fee, desc, ref && `${ref}:out`);
  if (to) post(world, to, catTo, fee, desc, ref && `${ref}:in`);
}

/** Record a home crowd (for averages and records). Call alongside the matchday posting. */
export function noteCrowd(world, club, att, gate, label = '') {
  const ck = clockOf(world), f = finOf(club, ck.season);
  if (f.s < ck.season) roll(club, ck.season);
  const a = (f.att ||= { n: 0, sum: 0, max: 0, cap: club.capacity, full: 0 });
  a.n++; a.sum += att; a.max = Math.max(a.max, att); a.cap = club.capacity; if (att >= club.capacity * 0.98) a.full++;
  if (club.tx) {
    (f.crowds ||= []).push({ s: ck.season, r: ck.round, att, cap: club.capacity, gate });
    if (f.crowds.length > 60) f.crowds.splice(0, f.crowds.length - 60);
    const rec = (f.rec ||= {});
    if (att > (rec.att?.v || 0)) rec.att = { v: att, s: ck.season, d: label };
    if (gate > (rec.gate?.v || 0)) rec.gate = { v: gate, s: ck.season, d: label };
  }
}

/** Snapshot the balance after each round (your club only), for the balance chart. */
export function snapshot(world, club) {
  if (!club.tx) return;
  const ck = clockOf(world), f = finOf(club, ck.season);
  if (f.s < ck.season) roll(club, ck.season);
  const last = f.bal.at(-1);
  if (last && last.s === ck.season && last.r === ck.round) last.b = Math.round(club.balance);
  else f.bal.push({ s: ck.season, r: ck.round, b: Math.round(club.balance) });
}

/** Start or stop itemising a club's transactions (the manager's club is itemised; AI clubs keep totals only). */
export function itemise(club, on, season) {
  const f = finOf(club, season);
  if (f.s < season) roll(club, season);
  // Itemising can start mid-season (a new job, an old save): remember what was already posted this season unitemised.
  if (on && !club.tx) { club.tx = []; club.txSeq ||= 0; club.txOff = { s: f.s, v: Object.values(f.cur).reduce((t, v) => t + v, 0) }; }
  if (!on) { delete club.tx; delete club.txSeq; delete club.txOff; }
}

/** Season totals for a club: { open, close, cur: {cat: amount} } for the current season or one in history. */
export function seasonBooks(club, season) {
  const f = club.fin;
  if (!f) return null;
  if (season === f.s) return { s: f.s, open: f.open, close: Math.round(club.balance), cur: f.cur, att: f.att, live: true };
  return f.hist.find(h => h.s === season) || null;
}

/** Income, spending and net from a {cat: amount} map. */
export function totals(cur = {}) {
  let tin = 0, tout = 0;
  for (const [k, v] of Object.entries(cur)) { if (CATS[k]?.[1] > 0) tin += v; else tout -= v; }
  return { tin, tout, net: tin - tout };
}

/** Your club's postings grouped by calendar month: [{ m, cur: {cat: amount} }], oldest first. */
export function byMonth(club) {
  const out = new Map();
  for (const t of club.tx || []) {
    const m = monthOf(t.s, t.r, !!t.mid);
    if (!out.has(m)) out.set(m, { m, cur: {} });
    const x = out.get(m).cur; x[t.cat] = (x[t.cat] || 0) + t.a;
  }
  return [...out.values()].sort((a, b) => a.m - b.m);
}

/** Check the ledger adds up for every club (used by tests and the diagnostics tool). Returns a list of problems. */
export function audit(world) {
  const bad = [];
  for (const cl of world.clubs) {
    const f = cl.fin; if (!f) continue;
    const sum = Object.values(f.cur).reduce((t, v) => t + v, 0);
    if (f.open + sum !== Math.round(cl.balance)) bad.push(`${cl.name}: opening ${f.open} + postings ${sum} ≠ balance ${Math.round(cl.balance)}`);
    for (let i = 1; i < f.hist.length; i++) if (f.hist[i].open !== f.hist[i - 1].close) bad.push(`${cl.name}: season ${f.hist[i].s} opens at ${f.hist[i].open}, previous closed at ${f.hist[i - 1].close}`);
    if (cl.tx) {
      const ids = new Set(cl.tx.map(t => t.id)); if (ids.size !== cl.tx.length) bad.push(`${cl.name}: duplicate transaction ids`);
      const refs = cl.tx.filter(t => t.ref).map(t => t.ref); if (new Set(refs).size !== refs.length) bad.push(`${cl.name}: a reference was posted twice`);
      const cur = cl.tx.filter(t => t.s === f.s).reduce((t, x) => t + x.a, 0) + (cl.txOff?.s === f.s ? cl.txOff.v : 0);
      if (cur !== sum) bad.push(`${cl.name}: itemised ${cur} ≠ season totals ${sum}`);
    }
  }
  return bad;
}
