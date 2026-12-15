// Financial strategy (finance F5): moving money between the transfer and wage budgets, three-scenario forecasts,
// borrowing, and what happens to a club that keeps running out of money.
//
// Budgets are spending limits, not cash (ledger.js). Moving money between them uses one fixed rate, 52 weeks of wages
// for each pound a week, in both directions, so a round trip returns exactly what was moved: no reallocation, however
// often repeated, makes money. The transfer budget can never be raised above the cash in the bank this way.
//
// Consequences for your club build up slowly, one step a month (every fourth league round), and lift as soon as the
// club is back to Caution or better:
//   1st month in trouble (At risk or Critical): a warning.
//   2 months Critical in a row: restrictions. Transfer budget frozen at zero, wage budget capped at the current bill,
//     no new building work, no new loans.
//   4 months Critical in a row, overdrawn: the owner puts in emergency money, once every three seasons, and the board
//     loses confidence.
//   6 months Critical in a row, overdrawn by more than a quarter of a year's regular income, with the owner's money
//     already used: administration. A 10-point deduction (this season, or next if it happens in the summer), debts
//     written off to a zero balance, loans cancelled, and a large loss of board confidence. Fictional game rules.
import { userClub, divTable, divClubs, LEAGUE_ROUNDS, addNews } from './career.js';
import { forecast, health, running, HEALTH } from './fininfo.js';
import { prizeMoney, weeklyWages } from './finance.js';
import { isInstalment, instalments } from './commercial.js';
import { post } from './ledger.js';
import { adjust } from './board.js';

export const WEEKS = 52, STEP = 1000; // the reallocation rate (£ of transfer budget per £1 a week of wages) and slider step
export const LOAN_TERMS = [2, 3, 4, 5], LOAN_RATE = { 4: 0.045, 3: 0.06 }; // health index → annual interest
export const DEDUCTION = 10;
// AI wage discipline (F6): sell above 80% of regular income; a buyer keeps its wages within 75% after a signing.
export const SHED = 0.8, WAGE_ROOM = 0.75;
const money = v => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return a >= 1e6 ? `${s}£${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}m` : a >= 1e3 ? `${s}£${Math.round(a / 1e3)}k` : `${s}£${Math.round(a)}`; };

/** The club's financial-control record (your club only), created on first use. */
export function ctl(c) { return (c.fctl ||= { bad: 0, risk: 0, stage: 0, owner: null, admin: null, band: null, warned: null, ded: {} }); }
export const restricted = c => ctl(c).stage >= 1;

// ---------------------------------------------------------------------------------------------------------------
// Budget reallocation

/** The slider's range, in £ a week: how far wages can rise (paid from the transfer budget) or fall (into it). */
export function budgetRange(c) {
  const cl = userClub(c), bill = weeklyWages(cl, c.world.players), wb = cl.wageBudget || 0;
  if (restricted(c)) return { up: 0, down: 0, bill, wb, shift: cl.shift || 0 };
  const up = Math.max(0, Math.floor(cl.budget / WEEKS / STEP) * STEP);
  const room = Math.max(0, wb - bill), cash = Math.max(0, Math.max(0, cl.balance) - cl.budget) / WEEKS; // never above the cash in the bank
  const down = Math.max(0, Math.floor(Math.min(room, cash) / STEP) * STEP);
  return { up, down, bill, wb, shift: cl.shift || 0 };
}

/** Move `weekly` £ a week into wages (positive, from the transfer budget) or out of them (negative). Returns the move. */
export function reallocate(c, weekly) {
  const cl = userClub(c), R = budgetRange(c);
  weekly = Math.round(weekly / STEP) * STEP;
  if (weekly > R.up) weekly = R.up;
  if (-weekly > R.down) weekly = -R.down;
  if (!weekly) return null;
  cl.budget -= weekly * WEEKS; cl.wageBudget += weekly; cl.shift = (cl.shift || 0) + weekly;
  return { weekly, transfer: -weekly * WEEKS, budget: cl.budget, wageBudget: cl.wageBudget };
}

// ---------------------------------------------------------------------------------------------------------------
// Borrowing (your club only)

/** Instalment for a loan: an annuity over 10 instalments a season. */
export function loanTerms(amount, rate, years) {
  const n = years * instalments(), i = rate / instalments();
  const pay = Math.round(amount * i / (1 - (1 + i) ** -n));
  return { amount, rate, years, n, pay, total: pay * n, interest: pay * n - amount };
}

/** Whether the club can borrow, the most it can borrow and at what rate; `why` explains a refusal. */
export function loanOffer(c) {
  const cl = userClub(c), h = health(c), inc = running(forecast(c)).income;
  if (cl.debt) return { ok: false, why: 'Only one loan at a time: repay the current one first.' };
  if (restricted(c)) return { ok: false, why: 'Lenders will not deal with a club under financial restrictions.' };
  if (h.i < 3) return { ok: false, why: `Only clubs rated Stable or Excellent can borrow (you are ${h.label}).` };
  const max = Math.floor(Math.max(0, inc) / 1e5) * 1e5;
  if (max < 2e5) return { ok: false, why: 'Regular income is too small to borrow against.' };
  return { ok: true, max, rate: LOAN_RATE[h.i], health: h.label };
}

/** Take a loan. The money arrives at once; repayments come off at each instalment round. */
export function borrow(c, amount, years) {
  const cl = userClub(c), o = loanOffer(c);
  if (!o.ok) return { error: o.why };
  amount = Math.round(Math.min(amount, o.max) / 1e5) * 1e5;
  if (amount < 1e5 || !LOAN_TERMS.includes(years)) return { error: 'Choose an amount and a term.' };
  const t = loanTerms(amount, o.rate, years);
  cl.debt = { amount, rate: o.rate, years, n: t.n, left: t.n, bal: amount, pay: t.pay, s: c.season, r: c.round };
  post(c.world, cl, 'borrow', amount, `Loan: ${money(amount)} over ${years} seasons at ${(o.rate * 100).toFixed(1)}%`);
  return cl.debt;
}

/** One instalment, if due (all clubs with a loan; in practice only yours). */
export function loanRound(c, cl, round) {
  const L = cl.debt;
  if (!L || !isInstalment(round) || (L.s === c.season && L.r === round)) return null; // none in the round it was taken
  const i = L.rate / instalments(), interest = Math.round(L.bal * i), principal = Math.min(L.bal, L.pay - interest);
  post(c.world, cl, 'interest', -interest, 'Loan interest');
  post(c.world, cl, 'repay', -principal, 'Loan repayment');
  L.bal -= principal; L.left--;
  if (L.left <= 0 || L.bal <= 0) { cl.debt = null; return { done: true }; }
  return { interest, principal };
}

/** Early-repayment fee: a month's interest on the balance (F6: stops borrowing and repaying between instalments for free). */
export const repayFee = L => Math.round(L.bal * L.rate / instalments());
/** Repay the whole balance now, plus a month's interest; the rest of the interest still to come is saved. */
export function repayLoan(c) {
  const cl = userClub(c), L = cl.debt;
  if (!L) return { error: 'No loan to repay.' };
  const fee = repayFee(L);
  if (cl.balance < L.bal + fee) return { error: `You need ${money(L.bal + fee)} in the bank to repay the loan.` };
  post(c.world, cl, 'repay', -L.bal, 'Loan repaid early');
  post(c.world, cl, 'interest', -fee, 'Early repayment: a month\u2019s interest');
  const saved = L.pay * L.left - L.bal - fee;
  cl.debt = null;
  return { saved, fee };
}

/** Repayments due in the rest of this season. */
export function loanDueThisSeason(c, cl) {
  const L = cl.debt; if (!L) return 0;
  let n = 0; for (let r = c.round; r < LEAGUE_ROUNDS; r++) if (isInstalment(r) && !(L.s === c.season && L.r === r)) n++;
  return Math.min(n, L.left) * L.pay;
}

// ---------------------------------------------------------------------------------------------------------------
// Forecast scenarios, commitments and risks

/**
 * Three versions of the season forecast. Conservative: crowds 12% down, unsold season tickets 10% down, four places
 * lower. Optimistic: crowds 8% up, season tickets 5% up, three places higher. Neither counts promotion, cup runs
 * or player sales: uncertain money is never treated as income.
 */
export function scenarios(c) {
  const fc = forecast(c), n = divClubs(c, fc.div).length;
  const mk = (k, label, g, st, dp) => {
    const pos = Math.max(1, Math.min(n, fc.pos + dp)), parts = { ...fc.parts, gate: Math.round(fc.parts.gate * g), stix: Math.round(fc.parts.stix * st), prize: prizeMoney(fc.div, pos) };
    const change = Object.values(parts).reduce((t, v) => t + v, 0);
    return { k, label, pos, parts, end: fc.now + change, income: Object.values(parts).filter(v => v > 0).reduce((t, v) => t + v, 0), spend: -Object.values(parts).filter(v => v < 0).reduce((t, v) => t + v, 0) };
  };
  return [mk('low', 'Conservative', 0.88, 0.9, 4), { ...mk('mid', 'Expected', 1, 1, 0) }, mk('high', 'Optimistic', 1.08, 1.05, -3)];
}

/** Money the club has already promised beyond this season: contracts and loans. */
export function commitments(c) {
  const cl = userClub(c), P = c.world.players;
  let wages = 0;
  for (const id of cl.squad) { const p = P[id]; if (!p || p.loan) continue; wages += p.wage * WEEKS * Math.max(0, (p.contract || c.season) - c.season); }
  return { wages, loan: cl.debt ? cl.debt.pay * cl.debt.left : 0, loanBal: cl.debt?.bal || 0 };
}

/** Plain-English risks, most serious first. */
export function risks(c) {
  const cl = userClub(c), fc = forecast(c), run = running(fc), sc = scenarios(c), out = [];
  if (fc.end < 0) out.push(`On current form the bank will be overdrawn by the summer (${money(fc.end)}).`);
  else if (sc[0].end < 0) out.push(`A poor run would leave the club overdrawn by the summer (${money(sc[0].end)} in the conservative case).`);
  if (run.share > 0.8) out.push(`Wages take ${Math.round(run.share * 100)}% of regular income: above 80% leaves no margin.`);
  else if (run.share > 0.65) out.push(`Wages take ${Math.round(run.share * 100)}% of regular income.`);
  if (weeklyWages(cl, c.world.players) > (cl.wageBudget || 0)) out.push('The wage bill is above the board’s wage budget.');
  if (cl.debt) out.push(`Loan repayments of ${money(cl.debt.pay * instalments())} a season (${cl.debt.left} monthly payments left).`);
  const t = divTable(c, fc.div), pos = t.findIndex(r => r.id === cl.id) + 1, n = t.length;
  if (fc.div < 3 && c.round >= 6 && pos > n - 4) out.push('Relegation would cut broadcasting and sponsorship income sharply next season.');
  if (restricted(c)) out.push('The club is under financial restrictions until its health recovers to Caution.');
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Monthly financial control (your club)

/** Run at each instalment round of the league season, and at the start of each season (`summer`). Returns news lines. */
export function controlRound(c, summer = false) {
  const cl = userClub(c), x = ctl(c), h = health(c), news = [];
  const say = (t, tone = 'bad') => { addNews(c, t, tone); news.push(t); };
  if (x.band != null && h.i < x.band) say(`Financial health has fallen to ${h.label}. ${h.why}`);
  else if (x.band != null && h.i > x.band && h.i >= 3) say(`Financial health has improved to ${h.label}.`, 'good');
  x.band = h.i;
  x.bad = h.i === 0 ? x.bad + 1 : 0;
  x.risk = h.i <= 1 ? x.risk + 1 : 0;
  if (x.stage >= 1 && h.i >= 2) { x.stage = 0; x.bad = 0; say('Financial restrictions lifted: the club’s finances are back under control.', 'good'); return news; }
  if (x.risk === 1 && x.stage === 0) say('Warning from the board: the club is heading for financial trouble. Cut wages, sell players or raise income. Two months in the red brings restrictions.');
  if (x.bad >= 2 && x.stage < 1) { x.stage = 1; say('Financial restrictions: the transfer budget is frozen, the wage budget is capped at the current bill and no new building work can start until health recovers to Caution. Selling players is the quickest way out.'); }
  if (x.stage >= 1) { cl.budget = 0; cl.wageBudget = Math.min(cl.wageBudget || 0, weeklyWages(cl, c.world.players)); }
  const inc = Math.max(1, running(forecast(c)).income), wk = weeklyWages(cl, c.world.players);
  if (x.bad >= 4 && cl.balance < 0 && x.stage < 2 && !(x.owner != null && c.season - x.owner < 3)) {
    const amt = Math.min(Math.max(inc, 1e5), Math.round((-cl.balance + 8 * wk) / 1e4) * 1e4);
    post(c.world, cl, 'owner', amt, 'Emergency funding from the owner');
    x.owner = c.season; x.bad = 0; adjust(c, 'finance', -15);
    say(`The owner has put in ${money(amt)} of emergency funding. It will not happen again for three seasons, and the board’s confidence has taken a knock.`);
  } else if (x.bad >= 6 && cl.balance < -0.25 * inc && !(x.admin != null && x.admin === c.season)) {
    const s = c.season; // the season being played (in the summer, the one about to start)
    x.ded[s] = (x.ded[s] || 0) + DEDUCTION; x.admin = c.season; x.bad = 0; x.stage = 1;
    post(c.world, cl, 'writeoff', -Math.round(cl.balance), 'Debts written off in administration');
    cl.debt = null; adjust(c, 'finance', -25);
    say(`The club has gone into administration. Debts have been written off, but the league has deducted ${DEDUCTION} points and restrictions stay until the finances recover.`);
  }
  if (!summer && x.warned !== c.season && wk > (cl.wageBudget || 0) * 1.05 && x.stage === 0) { x.warned = c.season; say(`The wage bill (${money(wk)} a week) is above the board’s budget (${money(cl.wageBudget || 0)}). Expect pressure to trim the squad.`); }
  return news;
}

/** League points deducted from a club this season (administration). */
export const deductions = (c, season = c.season) => (c.fctl?.ded?.[season] ? { [c.userClubId]: c.fctl.ded[season] } : null);

// ---------------------------------------------------------------------------------------------------------------
// AI clubs in the summer

/** How an AI club handles money each summer: wage ratio against last season's income, debt sales, investment. */
/**
 * Phase C: how much cash an AI club holds beyond its needs, 0 to 1: nothing below half a year's wages in the bank,
 * all of it at two years'. Rich clubs spend it the way real ones do: they pay more for the same players, in fees
 * (career.js summer signings) and in wages (up to WAGE_PREMIUM more on contracts they sign or renew).
 */
export const WAGE_PREMIUM = 0.4;
export function reserveOf(cl, players) {
  const wy = weeklyWages(cl, players) * 54;
  return wy > 0 ? Math.max(0, Math.min(1, (cl.balance - 0.5 * wy) / (1.5 * wy))) : 0;
}

export function aiPlan(cl, players, lastIncome) {
  const wagesYear = weeklyWages(cl, players) * 54, ratio = lastIncome > 0 ? wagesYear / lastIncome : 1;
  return { ratio, wagesYear, rich: ratio < 0.6 && cl.balance > wagesYear * 0.5, shed: ratio > SHED || cl.balance < 0 };
}
