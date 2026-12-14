// Financial strategy (F5): budget moves that never create money, three-scenario forecasts, borrowing and repayment,
// progressive consequences (warning, restrictions, owner funding, administration and a points deduction), AI
// clubs' summer money rules, and the v10 → v11 save upgrade.
import { previewWorld, newCareer, quickRound, userClub, divTable, endSeason, SEASON_END, SAVE_VERSION, LEAGUE_ROUNDS } from '../src/core/career.js';
import { audit, post, seasonBooks } from '../src/core/ledger.js';
import { migrate } from '../src/core/save.js';
import { weeklyWages } from '../src/core/finance.js';
import * as F from '../src/core/fininfo.js';
import * as ST from '../src/core/strategy.js';
import * as N from '../src/core/negotiation.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const clone = x => JSON.parse(JSON.stringify(x));
// A round, carrying on as caretaker if the board sacks the manager (a cash crisis costs confidence).
const qr = c => { if (c.sacked) { c.sacked = false; c.offers = null; } const r = c.round; quickRound(c); if (c.round === r && c.sacked) { c.sacked = false; quickRound(c); } };
const fresh = (name, div = 2) => { const w = previewWorld(name), c = newCareer(w, w.clubs.find(x => x.division === div).id, 'S'); return { c, me: userClub(c) }; };

// Budget moves
{
  const { c, me } = fresh('strat-budget');
  me.budget = 2e6; me.wageBudget = weeklyWages(me, c.world.players) + 20000;
  const b0 = me.budget, w0 = me.wageBudget, cash0 = me.balance, R = ST.budgetRange(c);
  check(R.up === Math.floor(2e6 / 52 / 1000) * 1000 && R.down <= 20000, `the slider runs from −${R.down} to +${R.up} a week (up to the transfer budget / 52, down to the spare wage room)`);
  const m = ST.reallocate(c, 5000);
  check(m.weekly === 5000 && me.budget === b0 - 260000 && me.wageBudget === w0 + 5000, '£5,000 a week more for wages costs £260,000 of transfer budget');
  ST.reallocate(c, -5000);
  check(me.budget === b0 && me.wageBudget === w0 && me.balance === cash0, 'moving it back restores both budgets exactly, and the bank balance never moves');
  for (let i = 0; i < 50; i++) { ST.reallocate(c, 3000); ST.reallocate(c, -3000); }
  check(me.budget === b0 && me.wageBudget === w0, 'fifty round trips create no money');
  ST.reallocate(c, -1e6);
  check(me.wageBudget >= weeklyWages(me, c.world.players), 'the wage budget cannot be cut below the wages already paid');
  check(me.budget <= Math.max(b0, me.balance), 'the transfer budget is never raised above the cash in the bank');
  ST.reallocate(c, 1e9);
  check(me.budget >= 0 && me.budget < 52000, 'moving more than the transfer budget holds stops at the budget');
}

// Scenarios, commitments and risks
{
  const { c } = fresh('strat-scen');
  for (let i = 0; i < 8; i++) qr(c);
  const sc = ST.scenarios(c), fc = F.forecast(c);
  check(sc.length === 3 && sc[0].end <= sc[1].end && sc[1].end <= sc[2].end, `conservative ≤ expected ≤ optimistic (${sc.map(s => Math.round(s.end / 1e3) + 'k').join(' / ')})`);
  check(sc[1].end === fc.end, 'the expected case is the season forecast');
  check(sc.every(s => s.parts.wages === fc.parts.wages && s.parts.summer === fc.parts.summer), 'every case pays the same wages: only income is uncertain');
  check(sc.every(s => !('sales' in s.parts) && !('cup' in s.parts)), 'no case counts player sales or cup runs');
  const cm = ST.commitments(c);
  check(cm.wages > 0 && cm.loan === 0, `contract wages after this season are counted (£${Math.round(cm.wages / 1e6)}m)`);
  const me = userClub(c); me.balance = -3e6;
  check(ST.risks(c).some(t => /overdrawn/.test(t)), 'an overdrawn club is told so under Risks');
}

// Borrowing
{
  const { c, me } = fresh('strat-loan', 1);
  post(c.world, me, 'otherIn', 30e6, 'test money');
  const o = ST.loanOffer(c);
  check(o.ok && o.max > 0 && o.rate === (F.health(c).i === 4 ? 0.045 : 0.06), `a healthy club can borrow up to its regular income (${Math.round(o.max / 1e6)}m at ${(o.rate * 100).toFixed(1)}%)`);
  const t = ST.loanTerms(1e6, 0.06, 2);
  check(t.n === 20 && t.total > 1e6 && t.total < 1.07e6, `£1m over two seasons at 6%: 20 payments of £${t.pay}, £${t.interest} interest`);
  const bal0 = me.balance, L = ST.borrow(c, 1e6, 2);
  check(!L.error && me.balance === bal0 + 1e6 && me.debt.bal === 1e6, 'the loan arrives in the bank at once');
  check(!ST.loanOffer(c).ok, 'only one loan at a time');
  const fc = F.forecast(c);
  check(fc.parts.loan < 0 && fc.parts.loan === -ST.loanDueThisSeason(c, me), 'repayments due this season appear in the forecast');
  let paid = 0;
  for (let i = 0; i < 12; i++) { const before = me.balance; qr(c); void before; }
  const books = seasonBooks(me, c.season).cur;
  paid = -(books.repay || 0) - (books.interest || 0);
  check(paid > 0 && me.debt && me.debt.left < 20, `repayments come off automatically (${20 - me.debt.left} paid so far, £${paid})`);
  const owed = me.debt.bal, b1 = me.balance, r = ST.repayLoan(c);
  check(!r.error && me.balance === b1 - owed - r.fee && r.fee > 0 && !me.debt && r.saved > 0, `early repayment clears the balance plus a month’s interest (£${r.fee}) and saves £${r.saved} of interest`);
  check(audit(c.world).length === 0, 'the ledger balances after borrowing and repaying');
  // Weak clubs cannot borrow.
  me.balance = -1e6;
  check(!ST.loanOffer(c).ok, 'a club rated below Stable cannot borrow');
}

// Consequences: progressive, and recoverable
{
  const { c, me } = fresh('strat-crisis', 2);
  for (let i = 0; i < 2; i++) qr(c);
  post(c.world, me, 'otherOut', -(me.balance + 40e6), 'test: wiped out');
  const seen = [], heard = new Set();
  while (c.round < LEAGUE_ROUNDS) { qr(c); for (const n of c.news) heard.add(n.text); const x = ST.ctl(c); seen.push({ r: c.round, bad: x.bad, stage: x.stage, owner: x.owner, admin: x.admin, bal: me.balance }); }
  const first = k => seen.find(s => s[k] != null && (k !== 'stage' || s.stage >= 1));
  const restr = seen.find(s => s.stage >= 1), own = seen.find(s => s.owner != null), adm = seen.find(s => s.admin != null);
  check([...heard].some(t => /Warning from the board/.test(t)), 'a first bad month brings a warning, nothing more');
  check(restr && restr.r >= 8, `restrictions only after two months in the red (round ${restr?.r})`);
  check(own && own.r > restr.r && [...heard].some(t => /emergency funding/.test(t)), `the owner steps in later (round ${own?.r})`);
  check(!adm || adm.r > own.r, `administration only after the owner's money (${adm ? `round ${adm.r}` : 'not reached'})`);
  void first;
  // Administration directly.
  const { c: c2, me: m2 } = fresh('strat-admin', 2);
  for (let i = 0; i < 4; i++) qr(c2);
  const x2 = ST.ctl(c2); x2.owner = c2.season; x2.bad = 5;
  post(c2.world, m2, 'otherOut', -(m2.balance + 30e6), 'test: wiped out');
  const ptsBefore = divTable(c2, m2.division).find(r => r.id === m2.id).pts;
  while (c2.round % 4 !== 0) qr(c2);
  qr(c2); while (c2.round % 4 !== 1) qr(c2);
  const row = divTable(c2, m2.division).find(r => r.id === m2.id);
  check(x2.admin === c2.season && row.ded === ST.DEDUCTION, `administration deducts ${ST.DEDUCTION} points (table shows ${row.pts} after ${ptsBefore})`);
  check(m2.balance > -2e6 && !m2.debt, 'debts are written off, so the club can recover');
  check(audit(c2.world).length === 0, 'the write-off goes through the ledger');
  // Restrictions block fees and building.
  check(ST.restricted(c2) && m2.budget === 0, 'under restrictions the transfer budget is frozen at zero');
  check(ST.budgetRange(c2).up === 0 && ST.budgetRange(c2).down === 0, 'and budgets cannot be moved');
  // Recovery lifts restrictions.
  post(c2.world, m2, 'otherIn', 40e6, 'test: rescued');
  while (c2.round % 4 !== 0) qr(c2);
  qr(c2);
  check(!ST.restricted(c2) && c2.news.some(n => /restrictions lifted/.test(n.text)), 'restrictions lift at the next monthly check once health is back to Caution or better');
}

// AI clubs in the summer: no money from nowhere, and they invest
{
  const { c } = fresh('strat-ai', 0);
  const rich = c.world.clubs.filter(cl => cl.id !== c.userClubId).sort((a, b) => b.balance - a.balance)[0];
  const poor = c.world.clubs.filter(cl => cl.id !== c.userClubId && cl.division === 3)[0];
  while (c.round < SEASON_END) qr(c);
  poor.balance -= 5e6; // not posted: the summer rule must not post money back
  const other0 = poor.fin.cur.otherIn || 0;
  endSeason(c);
  const pb = seasonBooks(poor, c.season)?.cur || {};
  check(!(pb.otherIn > 0) && other0 === (seasonBooks(poor, c.season - 1)?.cur.otherIn || 0), 'a club in debt gets no "wages saved" income: it sells or releases players instead');
  check(c.world.clubs.some(cl => cl.id !== c.userClubId && (cl.projects || []).length), `AI clubs start building work when they can afford it (${c.world.clubs.filter(cl => (cl.projects || []).length).length} projects)`);
  void rich; void N;
}

// Save upgrade
{
  const { c } = fresh('strat-save');
  const old = clone(c); old.version = 10; delete old.fctl;
  const m = migrate(old);
  check(m.version === SAVE_VERSION && SAVE_VERSION === 11, `a v10 save upgrades to v${SAVE_VERSION}`);
}

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
