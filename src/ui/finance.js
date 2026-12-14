// The Finance screen: Overview (balance, budgets, period totals, balance chart, insights, history, records),
// Matchday (season tickets, ticket prices, expected crowds, supporters), Commercial (broadcasting and sponsorship
// deals), Facilities (stadium and facilities) and Budgets (budget moves, scenarios, risks, borrowing, restrictions).
// All figures come from the ledger (core/ledger.js) via core/fininfo.js.
import * as C from '../core/career.js';
import * as F from '../core/fininfo.js';
import { CATS, INCOME, SPEND } from '../core/ledger.js';
import * as IF from '../core/infra.js';
import * as M from '../core/matchday.js';
import * as CM from '../core/commercial.js';
import * as ST from '../core/strategy.js';
import { seasonLabel, dayLabel } from '../core/calendar.js';
import { fmtMoney } from '../core/transfers.js';
import { wageBill } from '../core/negotiation.js';
import { icon } from './icons.js';
import { esc } from './util.js';

const sign = v => (v > 0 ? '+' : '') + fmtMoney(v);
const TABS = [['overview', 'Overview'], ['budgets', 'Budgets'], ['matchday', 'Matchday'], ['commercial', 'Commercial'], ['infra', 'Facilities']];
const PERIODS = [['month', 'This month'], ['lastMonth', 'Last month'], ['season', 'This season'], ['lastSeason', 'Last season']];

export function viewFinance(S, { header, nav }) {
  const c = S.career, ui = (S.ui.fin ||= { tab: 'overview', period: 'season' });
  const seg = `<div class="seg sm2" style="margin-bottom:12px">${TABS.map(([k, l]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="finTab" data-k="${k}">${l}</button>`).join('')}</div>`;
  const body = ui.tab === 'budgets' ? budgets(c, ui) : ui.tab === 'infra' ? infra(c) : ui.tab === 'matchday' ? matchday(c, ui) : ui.tab === 'commercial' ? commercial(c) : overview(c, ui);
  return `${header({ title: 'Finance', back: 'finBack', help: 'finance' })}<main>${seg}${body}</main>${nav()}`;
}

function overview(c, ui) {
  const cl = C.userClub(c), fc = F.forecast(c), h = F.health(c), wages = wageBill(c);
  const tone = h.i <= 1 ? 'red' : '';
  const top = `<div class="card fhero">
    <div class="row between"><div><div class="sm muted">Bank balance</div><div class="big ${cl.balance < 0 ? 'red' : ''}">${fmtMoney(cl.balance)}</div></div>
    <div style="text-align:right"><div class="sm muted">Financial health</div><div class="fhealth ${tone}"><span class="dots">${[0, 1, 2, 3, 4].map(i => `<i class="${i <= h.i ? 'on' : ''}"></i>`).join('')}</span> ${h.label}</div></div></div>
    <div class="sm muted" style="margin-top:8px">${esc(h.why)}</div></div>`;
  const kv = `<div class="kv" style="margin-top:12px">
    <div><span>Transfer budget</span><b>${fmtMoney(cl.budget)}</b></div>
    <div><span>Wages / week</span><b class="${wages > cl.wageBudget ? 'red' : ''}">${fmtMoney(wages)}</b><span>of ${fmtMoney(cl.wageBudget || 0)}</span></div>
    <div><span>End of season</span><b class="${fc.end < 0 ? 'red' : ''}">${fmtMoney(fc.end)}</b><span>forecast</span></div></div>`;
  const p = F.period(c, ui.period);
  const pseg = `<div class="seg sm2" style="margin:18px 0 10px">${PERIODS.map(([k, l]) => `<button class="${ui.period === k ? 'on' : ''}" data-act="finPeriod" data-k="${k}">${l}</button>`).join('')}</div>`;
  const ins = F.insights(c);
  return `${top}${kv}
  ${ins.length ? `<div class="h2">Insights</div><div class="card stack">${ins.map(t => `<div class="row" style="align-items:flex-start">${icon('pulse')}<span>${esc(t)}</span></div>`).join('')}</div>` : ''}
  <div class="h2">Income and spending</div>${pseg}${p ? breakdown(p) : '<p class="note">Nothing recorded for this period yet.</p>'}
  <div class="h2">Bank balance</div>${balanceChart(cl)}
  ${forecastCard(fc)}
  ${historyBlock(c)}`;
}

/** Income and spending for a period: one horizontal bar per category, scaled to the largest line. */
function breakdown(p) {
  const rows = (keys, s) => keys.map(k => ({ k, l: CATS[k][0], v: s * (p.cur[k] || 0) })).filter(x => x.v);
  const inc = rows(INCOME, 1), out = rows(SPEND, -1), max = Math.max(1, ...inc.map(x => x.v), ...out.map(x => x.v));
  const line = x => `<div class="fbar"><div class="row between"><span>${esc(x.l)}</span><b class="num">${fmtMoney(x.v)}</b></div><i style="width:${Math.max(1.5, x.v / max * 100).toFixed(1)}%"></i></div>`;
  return `<div class="card"><div class="sm muted" style="margin-bottom:6px">${esc(p.label)}</div>
    <div class="fsec">Income <b class="num">${fmtMoney(p.tin)}</b></div>${inc.map(line).join('') || '<div class="sm muted">None</div>'}
    <div class="fsec">Spending <b class="num">${fmtMoney(p.tout)}</b></div><div class="out">${out.map(line).join('') || '<div class="sm muted">None</div>'}</div>
    <div class="fnet row between"><span>Profit / loss</span><b class="num ${p.net < 0 ? 'red' : ''}">${sign(p.net)}</b></div></div>`;
}

/** Balance after each round, this season and last: one line, a zero line if it crosses, a tap/hover read-out. */
function balanceChart(cl) {
  const pts = (cl.fin.bal || []).map(b => ({ s: b.s, r: b.r, b: b.b }));
  if (pts.length < 2) return '<p class="note">The chart fills in as matches are played.</p>';
  const W = 320, H = 130, L = 8, R = 8, T = 12, B = 20;
  const mn = Math.min(...pts.map(p => p.b)), mx = Math.max(...pts.map(p => p.b)), pad = Math.max(1, (mx - mn) * 0.12, Math.abs(mx) * 0.02);
  const lo = mn - pad, hi = mx + pad, span = hi - lo;
  const x = i => L + i * (W - L - R) / (pts.length - 1), y = v => T + (hi - v) / span * (H - T - B);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.b).toFixed(1)}`).join('');
  const seasons = [...new Set(pts.map(p => p.s))];
  const ticks = seasons.map(s => { const i = pts.findIndex(p => p.s === s); return `<text x="${x(i).toFixed(1)}" y="${H - 4}" class="tk">${seasonLabel(s)}</text>`; }).join('');
  const zero = lo < 0 && hi > 0 ? `<line x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="zero"/>` : '';
  const data = esc(JSON.stringify(pts.map((p, i) => [+x(i).toFixed(1), +y(p.b).toFixed(1), fmtMoney(p.b), dayLabel(p.s, p.r)])));
  const last = pts.at(-1);
  return `<div class="card fchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bank balance after each round, from ${fmtMoney(pts[0].b)} to ${fmtMoney(last.b)}" data-pts="${data}">
    <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis"/>${zero}<path d="${path}" class="ln"/>${ticks}
    <circle class="dot" r="4" cx="${x(pts.length - 1).toFixed(1)}" cy="${y(last.b).toFixed(1)}"/><line class="xh" y1="${T}" y2="${H - B}" x1="-10" x2="-10"/></svg>
    <div class="row between sm muted"><span>High ${fmtMoney(mx)}</span><span class="fread">Now ${fmtMoney(last.b)}</span><span>Low ${fmtMoney(mn)}</span></div></div>`;
}

/** Wire the balance chart's read-out (called after each render). */
export function mountFinance(root) {
  for (const svg of root.querySelectorAll('.fchart svg')) {
    const pts = JSON.parse(svg.dataset.pts || '[]'), dot = svg.querySelector('.dot'), xh = svg.querySelector('.xh'), out = svg.parentNode.querySelector('.fread');
    const show = e => {
      const r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * 320;
      let best = pts[0]; for (const p of pts) if (Math.abs(p[0] - vx) < Math.abs(best[0] - vx)) best = p;
      dot.setAttribute('cx', best[0]); dot.setAttribute('cy', best[1]); xh.setAttribute('x1', best[0]); xh.setAttribute('x2', best[0]);
      out.textContent = `${best[3]}: ${best[2]}`;
    };
    svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
  }
  // Budget slider: live read-out while dragging (the move itself needs the button).
  const sl = root.querySelector('input[data-change="budgetSlide"]'), out = root.querySelector('.fmove');
  if (sl && out) sl.addEventListener('input', () => { out.innerHTML = moveText(+sl.value, +sl.dataset.tb, +sl.dataset.wb, +sl.dataset.wl); });
  const la = root.querySelector('input[data-change="loanAmt"]'), lo = root.querySelector('.floan');
  if (la && lo) la.addEventListener('input', () => { lo.innerHTML = loanText(+la.value, +la.dataset.rate, +la.dataset.yrs, +la.dataset.left); });
}

const moveText = (v, tb, wb, wl) => v === 0 ? 'Drag to move money between the budgets.'
  : `Transfer budget ${fmtMoney(tb)} \u2192 <b>${fmtMoney(tb - v * ST.WEEKS)}</b> \u00b7 wage budget ${fmtMoney(wb)} \u2192 <b>${fmtMoney(wb + v)}</b>/wk<br><span class="muted">${v > 0 ? `If the extra wages are used in full: ${fmtMoney(v * wl)} more spent by the summer (${wl} weeks).` : `${fmtMoney(-v * ST.WEEKS)} more to spend on fees; ${fmtMoney(-v)}/wk less room for new contracts.`}</span>`;
const loanText = (amt, rate, yrs, left) => { const t = ST.loanTerms(amt, rate, yrs); return `${fmtMoney(amt)} over ${yrs} seasons at ${(rate * 100).toFixed(1)}%: <b>${fmtMoney(t.pay)}</b> a month (${t.n} payments) \u00b7 total ${fmtMoney(t.total)}, of which interest ${fmtMoney(t.interest)}<br><span class="muted">This season\u2019s forecast: +${fmtMoney(amt)} now, \u2212${fmtMoney(t.pay * Math.min(left, t.n))} in repayments by the summer.</span>`; };

/** Budgets: health and consequences, the budget slider, three forecasts, commitments, risks and borrowing. */
function budgets(c, ui) {
  const cl = C.userClub(c), h = F.health(c), x = ST.ctl(c), R = ST.budgetRange(c), sc = ST.scenarios(c), cm = ST.commitments(c), rk = ST.risks(c), fc = F.forecast(c);
  const wl = fc.weeksLeft + 14, v = Math.max(-R.down, Math.min(R.up, ui.move || 0));
  const stage = x.stage >= 1 ? `<b class="red">Restrictions in force</b>: transfer budget frozen, wages capped at the current bill, no new building work or loans. They lift when health is back to Caution.`
    : h.i === 0 ? `<b class="red">Critical for ${x.bad} month${x.bad === 1 ? '' : 's'}</b>. Two months in a row brings restrictions; four, emergency owner money (once every three seasons); six, administration and a ${ST.DEDUCTION}-point deduction.`
    : h.i === 1 ? '<b>At risk</b>: no penalties yet, but the board is watching. Act before the balance goes below zero.' : 'No restrictions. The board checks the finances every month.';
  const ded = c.fctl?.ded?.[c.season];
  const top = `<div class="card"><div class="row between"><div class="sm muted">Financial health</div><div class="fhealth ${h.i <= 1 ? 'red' : ''}"><span class="dots">${[0, 1, 2, 3, 4].map(i => `<i class="${i <= h.i ? 'on' : ''}"></i>`).join('')}</span> ${h.label}</div></div>
    <div class="sm" style="margin-top:6px">${esc(h.why)}</div><div class="sm muted" style="margin-top:6px">${stage}${ded ? ` <b class="red">${ded} points deducted this season.</b>` : ''}</div></div>`;
  const slider = R.up || R.down ? `<input type="range" class="frange" min="${-R.down}" max="${R.up}" step="${ST.STEP}" value="${v}" data-change="budgetSlide" data-tb="${cl.budget}" data-wb="${R.wb}" data-wl="${wl}" aria-label="Move money between transfer and wage budgets">
    <div class="row between sm muted"><span>\u2190 more for fees</span><span>more for wages \u2192</span></div>
    <p class="sm fmove" style="min-height:40px">${moveText(v, cl.budget, R.wb, wl)}</p>
    <button class="btn" data-act="budgetMove" ${v ? '' : 'disabled'}>${v ? `Move ${fmtMoney(Math.abs(v * ST.WEEKS))} ${v > 0 ? 'into wages' : 'into transfers'}` : 'Move money'}</button>`
    : `<p class="note">${ST.restricted(c) ? 'Budgets are frozen while restrictions are in force.' : 'Nothing to move: the transfer budget is empty and the wage budget is fully used.'}</p>`;
  const bud = `<div class="h2">Budgets</div><div class="kv">
    <div><span>Bank balance</span><b class="${cl.balance < 0 ? 'red' : ''}">${fmtMoney(cl.balance)}</b><span>the real money</span></div>
    <div><span>Transfer budget</span><b>${fmtMoney(cl.budget)}</b></div>
    <div><span>Wage budget</span><b>${fmtMoney(R.wb)}</b><span>a week</span></div>
    <div><span>Committed wages</span><b class="${R.bill > R.wb ? 'red' : ''}">${fmtMoney(R.bill)}</b><span>a week</span></div>
    <div><span>Room for new wages</span><b>${fmtMoney(Math.max(0, R.wb - R.bill))}</b><span>a week</span></div>
    ${R.shift ? `<div><span>Moved this season</span><b>${fmtMoney(Math.abs(R.shift))}</b><span>a week ${R.shift > 0 ? 'into wages' : 'into transfers'}</span></div>` : ''}</div>
    <div class="card" style="margin-top:10px">${slider}</div>
    <p class="note">\u00a3${ST.WEEKS} of transfer budget buys \u00a31 a week of wage room (a year of wages), at the same rate both ways, so moving money back and forth never creates any. Budgets are limits on spending, not extra cash: everything is paid from the bank balance. Moves last until the summer, when the board sets new budgets. You cannot cut the wage budget below the wages you already pay.</p>`;
  const cell = (s, f) => `<td class="num ${f(s) < 0 ? 'red' : ''}">${fmtMoney(f(s))}</td>`;
  const scen = `<div class="h2">Season forecast: three cases</div><div class="card" style="overflow-x:auto"><table class="ledger"><thead><tr><th style="text-align:left"></th>${sc.map(s => `<th>${s.label}</th>`).join('')}</tr></thead><tbody>
    <tr><td>Bank balance now</td>${sc.map(() => `<td class="num">${fmtMoney(fc.now)}</td>`).join('')}</tr>
    <tr><td>Income to come</td>${sc.map(s => cell(s, s => s.income)).join('')}</tr>
    <tr><td>Spending to come</td>${sc.map(s => cell(s, s => -s.spend)).join('')}</tr>
    <tr><td>Finishing</td>${sc.map(s => `<td class="num">${C.ordinal(s.pos)}</td>`).join('')}</tr>
    <tr class="net"><td>End of season</td>${sc.map(s => cell(s, s => s.end)).join('')}</tr></tbody></table>
    <p class="note" style="margin-bottom:0">Conservative: crowds 12% down and four places lower. Optimistic: crowds 8% up and three places higher. None of them counts promotion, cup runs or player sales.</p></div>`;
  const run = F.running(fc);
  const com = `<div class="h2">Commitments</div><div class="kv">
    <div><span>Regular profit or loss</span><b class="${run.net - (cl.debt ? cl.debt.pay * 10 : 0) < 0 ? 'red' : ''}">${sign(Math.round(run.net - (cl.debt ? cl.debt.pay * 10 : 0)))}</b><span>a normal season at today\u2019s levels</span></div>
    <div><span>Wages on contract</span><b>${fmtMoney(cm.wages)}</b><span>after this season</span></div>
    <div><span>Loan to repay</span><b>${cm.loan ? fmtMoney(cm.loan) : 'None'}</b>${cm.loan ? `<span>${fmtMoney(cm.loanBal)} borrowed still owed</span>` : ''}</div></div>
    ${rk.length ? `<div class="h2">Risks</div><div class="card stack">${rk.map(t => `<div class="row" style="align-items:flex-start">${icon('pulse')}<span>${esc(t)}</span></div>`).join('')}</div>` : ''}`;
  return `${top}${bud}${scen}${com}${loanBlock(c, cl, ui, fc)}`;
}

function loanBlock(c, cl, ui, fc) {
  const L = cl.debt;
  if (L) return `<div class="h2">Club loan</div><div class="kv">
    <div><span>Borrowed</span><b>${fmtMoney(L.amount)}</b><span>${(L.rate * 100).toFixed(1)}% over ${L.years} seasons</span></div>
    <div><span>Still owed</span><b>${fmtMoney(L.bal)}</b></div>
    <div><span>Monthly payment</span><b>${fmtMoney(L.pay)}</b><span>${L.left} to go</span></div>
    <div><span>Left to pay</span><b>${fmtMoney(L.pay * L.left)}</b><span>with interest</span></div></div>
    <button class="btn" style="margin-top:10px" data-act="loanRepay" ${cl.balance < L.bal + ST.repayFee(L) ? 'disabled' : ''}>Repay ${fmtMoney(L.bal + ST.repayFee(L))} now</button>
    <p class="note">Repaying early costs a month\u2019s interest (${fmtMoney(ST.repayFee(L))}) and saves ${fmtMoney(Math.max(0, L.pay * L.left - L.bal - ST.repayFee(L)))} of interest still to come.</p>`;
  const o = ST.loanOffer(c);
  if (!o.ok) return `<div class="h2">Borrowing</div><p class="note">${esc(o.why)} Loans are optional: up to a season\u2019s regular income, one at a time, repaid monthly over two to five seasons.</p>`;
  const yrs = ST.LOAN_TERMS.includes(ui.loanYrs) ? ui.loanYrs : 3, amt = Math.max(1e5, Math.min(o.max, ui.loanAmt || Math.round(o.max / 2 / 1e5) * 1e5)), left = fc.inst;
  return `<div class="h2">Borrowing</div><div class="card">
    <div class="row between sm"><span>Amount</span><span class="muted">up to ${fmtMoney(o.max)} (a season\u2019s regular income)</span></div>
    <input type="range" class="frange" min="100000" max="${o.max}" step="100000" value="${amt}" data-change="loanAmt" data-rate="${o.rate}" data-yrs="${yrs}" data-left="${left}" aria-label="Loan amount">
    <div class="seg sm2" style="margin:8px 0">${ST.LOAN_TERMS.map(y => `<button class="${y === yrs ? 'on' : ''}" data-act="loanYrs" data-v="${y}">${y} seasons</button>`).join('')}</div>
    <p class="sm floan">${loanText(amt, o.rate, yrs, left)}</p>
    <button class="btn" data-act="loanTake" data-v="${amt}" data-y="${yrs}">Borrow ${fmtMoney(amt)}</button></div>
    <p class="note">Rate ${(o.rate * 100).toFixed(1)}% for a club rated ${esc(o.health)} (4.5% Excellent, 6% Stable). Repayments come off automatically each month of the season. Useful for building work that pays for itself; borrowing to pay wages only delays the problem.</p>`;
}

function forecastCard(fc) {
  const P = fc.parts, row = (l, v, note = '') => `<tr><td>${l}${note ? ` <span class="muted sm">${note}</span>` : ''}</td><td class="num ${v < 0 ? 'red' : ''}">${sign(v)}</td></tr>`;
  return `<div class="h2">Season forecast</div><div class="card"><table class="ledger"><tbody>
    <tr><td>Bank balance now</td><td class="num">${fmtMoney(fc.now)}</td></tr>
    ${P.stix ? row('Season tickets', P.stix, `${num(fc.holders)} expected`) : ''}${row('Home matchdays', P.gate, `${fc.homes} × ${fmtMoney(fc.gatePer)}`)}${row('Sponsorship', P.sponsor, `${fc.weeksLeft} weeks`)}
    ${P.tv ? row('Broadcasting', P.tv, `${fc.inst} instalment${fc.inst === 1 ? '' : 's'}${fc.feesLeft ? `, ${fc.feesLeft} live` : ''}`) : ''}${row('Wages', P.wages, `${fc.weeksLeft} weeks`)}${P.upkeep ? row('Stadium & facilities upkeep', P.upkeep, `${fc.inst} instalment${fc.inst === 1 ? '' : 's'}`) : ''}
    ${row('League prize money', P.prize, `if you finish ${C.ordinal(fc.pos)}`)}${row('Summer wages', P.summer, '14 weeks')}
    <tr class="net"><td>End of season</td><td class="num ${fc.end < 0 ? 'red' : ''}">${fmtMoney(fc.end)}</td></tr></tbody></table>
    <p class="note" style="margin-bottom:0">Contracted and recurring money only: cup runs, player sales and signings are not included.</p></div>`;
}

function historyBlock(c) {
  const H = F.history(c), R = F.records(c);
  const rows = H.slice().reverse().map(h => `<tr><td>${h.label}${h.live ? ' <span class="muted sm">so far</span>' : ''}<div class="sm muted">${esc(h.div || '')}${h.pos ? ` · ${C.ordinal(h.pos)}` : ''}</div></td><td class="num">${fmtMoney(h.tin)}</td><td class="num">${fmtMoney(h.tout)}</td><td class="num ${h.net < 0 ? 'red' : ''}">${sign(h.net)}</td><td class="num">${h.close == null ? '–' : fmtMoney(h.close)}</td></tr>`).join('');
  const rec = (l, x, fmt) => x ? `<div><span>${l}</span><b>${fmt(x)}</b>${x.d ? `<span>${esc(x.d)}${x.s ? ` · ${seasonLabel(x.s)}` : ''}</span>` : ''}</div>` : '';
  const recs = [rec('Record crowd', R.att, x => x.v.toLocaleString('en-GB')), rec('Best matchday', R.gate, x => fmtMoney(x.v)), rec('Record sale', R.sale, x => fmtMoney(x.v)),
    rec('Highest income', R.revenue, x => fmtMoney(x.tin)), R.bought || R.sold ? `<div><span>Transfers, all seasons</span><b>${sign(R.sold - R.bought)}</b><span>${fmtMoney(R.sold)} in · ${fmtMoney(R.bought)} out</span></div>` : ''].join('');
  return `<div class="h2">Club history</div><div class="card" style="overflow-x:auto"><table class="ledger fhist"><thead><tr><th style="text-align:left">Season</th><th>Income</th><th>Spending</th><th>Net</th><th>Balance</th></tr></thead><tbody>${rows}</tbody></table></div>
  ${recs ? `<div class="h2">Club records</div><div class="kv">${recs}</div>` : ''}`;
}

/** Facilities: the stadium (expansion options with their investment case) and the six facilities. */
function infra(c) {
  const cl = C.userClub(c), att = cl.fin.att && cl.fin.s === c.season && cl.fin.att.n ? cl.fin.att : null, stP = IF.building(cl, 'stadium');
  const avg = att ? Math.round(att.sum / att.n) : null, cs = IF.expansionOptions(cl).map(o => ({ o, x: IF.expansionCase(c, cl, o, C.divTable) }));
  const unmet = cs[0]?.x.unmet || 0, prog = p => `<div class="ffill"><i style="width:${Math.round((1 - p.left / p.weeks) * 100)}%"></i></div><div class="sm muted">${p.left} week${p.left === 1 ? '' : 's'} to go</div>`;
  const yrs = v => (Number.isFinite(v) ? (v < 1 ? 'under a year' : `${v.toFixed(1)} years`) : 'never at today\u2019s demand');
  const stadium = `<div class="h2" style="margin-top:0">${esc(IF.stadiumName(cl, c.season))}</div><div class="kv">
    <div><span>Capacity</span><b>${num(cl.capacity)}</b>${stP ? `<span>${num(IF.openSeats(cl))} open while building</span>` : ''}</div>
    <div><span>Average crowd</span><b>${avg ? num(avg) : '\u2013'}</b>${avg ? `<span>${Math.round(avg / cl.capacity * 100)}% full</span>` : ''}</div>
    <div><span>Sell-outs</span><b>${att ? att.full : 0}</b><span>this season</span></div>
    <div><span>Unmet demand</span><b>${unmet ? num(unmet) : 'None'}</b><span>ordinary game</span></div>
    <div><span>Upkeep</span><b>${fmtMoney(IF.stadiumUpkeep(cl))}</b><span>a season</span></div></div>
    ${stP ? `<div class="card" style="margin-top:10px"><b>${esc(stP.label)}: ${num(stP.to)} seats</b>${prog(stP)}</div>` : `<div class="list" style="margin-top:10px">${cs.map(({ o, x }, i) => `<button class="opt" data-act="invest" data-k="stadium" data-i="${i}" ${cl.balance < o.cost ? 'disabled' : ''}><div class="grow"><div>${esc(o.label)}: ${num(o.to)} seats <span class="muted sm">(+${num(o.add)})</span></div><div class="sm muted" style="font-weight:400">${o.weeks} weeks, ${Math.round(o.closed * 100)}% of seats closed meanwhile \u00b7 about ${Math.round(x.fillThen * 100)}% full after \u00b7 ${x.net > 0 ? `+${fmtMoney(x.net)} a season, pays back in ${yrs(x.payback)}` : 'no extra income at today\u2019s demand'}</div></div><span class="val">${fmtMoney(o.cost)}</span></button>`).join('')}</div>`}
    <p class="note">The case for each option uses ordinary home league games at today\u2019s prices and crowds, less the upkeep of the extra seats. A bigger ground does not bring more fans by itself: build when demand is already higher than capacity.</p>`;
  const facRows = IF.KEYS.map(k => {
    const F_ = IF.FAC[k], lv = IF.level(cl, k), p = IF.building(cl, k), dots = [1, 2, 3, 4, 5].map(i => `<i class="${i <= lv ? 'on' : ''}"></i>`).join('');
    const gain = lv < 5 ? Math.round((IF.BENEFIT[lv] - IF.BENEFIT[lv - 1]) * 100) : 0;
    const head = `<div class="grow"><div>${esc(F_.label)} <span class="fdots">${dots}</span></div><div class="sm muted" style="font-weight:400">${esc(F_.effect)}${lv < 5 && !p ? ` \u00b7 next level +${gain}% effect, ${IF.upgradeWeeks(cl, k)} weeks, upkeep +${fmtMoney(F_.upkeep)} a season` : ''}</div>${p ? prog(p) : ''}</div>`;
    if (p) return `<div class="opt">${head}<span class="val muted">Level ${p.to}</span></div>`;
    if (lv >= 5) return `<div class="opt">${head}<span class="val muted">Max</span></div>`;
    const cost = IF.upgradeCost(cl, k);
    return `<button class="opt" data-act="invest" data-k="${k}" ${cl.balance < cost ? 'disabled' : ''}>${head}<span class="val">${fmtMoney(cost)}</span></button>`;
  }).join('');
  return `${stadium}<div class="h2">Facilities</div><div class="list">${facRows}</div>
  <div class="kv" style="margin-top:10px"><div><span>Facilities upkeep</span><b>${fmtMoney(IF.facilityUpkeep(cl))}</b><span>a season</span></div></div>
  <p class="note">Each level costs more and adds less than the one before. Building work is paid up front (it also comes off the transfer budget) and continues over the summer. Commercial and hospitality are measured against the usual standard in your division: below it they cost you money, above it they earn more.</p>`;
}

const num = n => Math.round(n).toLocaleString('en-GB');
const stepper = (act, k, price, ref) => `<div class="fstep"><button class="pill" data-act="${act}" data-k="${k}" data-d="-1" ${price <= Math.ceil(ref * M.PRICE_MIN) ? 'disabled' : ''} aria-label="Lower price">−</button><b class="num">£${price}</b><button class="pill" data-act="${act}" data-k="${k}" data-d="1" ${price >= Math.floor(ref * M.PRICE_MAX) ? 'disabled' : ''} aria-label="Raise price">+</button></div>`;
const fillBar = f => `<div class="ffill"><i style="width:${Math.min(100, f * 100).toFixed(1)}%"></i></div>`;

/** Matchday: the next home games (crowd and money at each price), the default price and what it does, the supporters. */
function matchday(c, ui) {
  const cl = C.userClub(c), s = cl.supp, ref = M.refPrice(cl), list = F.homeMatches(c);
  if (!s) return '<p class="note">Matchday details appear once the season is under way.</p>';
  const sel = list.find(x => x.key === ui.mk) || list[0];
  const chips = x => `${x.g.derby ? ' <span class="tag xi">Derby</span>' : ''}${x.cup ? ' <span class="tag">Cup</span>' : ''}`;
  const when = x => C.LEAGUE_ROUNDS > x.round || x.cup ? dayLabel(c.season, x.round, x.mid) : 'Play-off';
  const games = list.length ? `<div class="list">${list.map(x => `<button class="opt ${x === sel ? 'on' : ''}" data-act="finMatch" data-k="${x.key}"><div class="grow"><div>${esc(x.opp.name)}${chips(x)}</div><div class="sm muted" style="font-weight:400">${when(x)} · ${Math.round(x.g.fill * 100)}% full expected</div></div><span class="val">£${x.price}${x.custom ? '<span class="sm muted"> set</span>' : ''}</span></button>`).join('')}</div>` : '<p class="note">No more home matches this season.</p>';
  const detail = sel ? `<div class="card" style="margin-top:12px">
    <div class="row between"><div><div class="sm muted">${when(sel)}${sel.cup ? ' · Cup' : ''}</div><b>v ${esc(sel.opp.name)}</b>${chips(sel)}</div>${stepper('finPrice', sel.key, sel.price, ref)}</div>
    <div class="row between sm" style="margin-top:12px"><span>Expected crowd</span><b class="num">${num(sel.g.att)} <span class="muted">of ${num(cl.capacity)}</span></b></div>${fillBar(sel.g.fill)}
    ${sel.g.demand > cl.capacity ? `<div class="sm muted">Demand is about ${num(sel.g.demand)}: the ground would sell out at a higher price.</div>` : ''}
    <table class="ledger" style="margin-top:8px"><tbody><tr><td>Tickets</td><td class="num">${fmtMoney(sel.m.tickets)}</td></tr><tr><td>Food, drink & shop</td><td class="num">${fmtMoney(sel.m.extras)}</td></tr><tr><td>Matchday costs</td><td class="num red">${sign(-sel.m.ops)}</td></tr><tr class="net"><td>Net</td><td class="num">${fmtMoney(sel.net)}</td></tr></tbody></table>
    <div class="row between sm muted"><span>${sel.custom ? 'Price set for this match' : 'Uses your default price'}</span>${sel.custom ? `<button class="link" data-act="finPriceReset" data-k="${sel.key}">Use default</button>` : ''}</div></div>` : '';
  const opts = [...new Set([0.8, 0.9, 1, 1.1, 1.2].map(f => Math.max(1, Math.round(s.price * f))))];
  const optRows = opts.map(p => { const t = typicalGame(c, cl, p); return `<tr class="${p === s.price ? 'on' : ''}" data-act="finDefault" data-v="${p}"><td>£${p}</td><td class="num">${Math.round(t.fill * 100)}%</td><td class="num">${fmtMoney(t.net)}</td><td>${M.priceMood(cl, p)}</td></tr>`; }).join('');
  const price = `<div class="h2">Default ticket price</div><div class="card">
    <div class="row between"><div><b>Ordinary home game</b><div class="sm muted">Normal ${C.DIVISIONS[cl.division]} price: £${ref}</div></div>${stepper('finDefault', 'base', s.price, ref)}</div>
    <table class="ledger fprice" style="margin-top:10px"><thead><tr><th style="text-align:left">Price</th><th>Full</th><th>Net / match</th><th style="text-align:left">Fans</th></tr></thead><tbody>${optRows}</tbody></table>
    <p class="note" style="margin-bottom:0">Cheaper tickets fill the ground: more food and shop money, happier supporters and a louder crowd behind the team. Dearer tickets earn more per seat until fans stay away. Derbies and big visitors draw more.</p></div>`;
  const drv = M.satDrivers(cl), rivals = (s.rivals || []).map(r => C.clubById(c, r.id)).filter(Boolean);
  const supp = `<div class="h2">Supporters</div><div class="kv">
    <div><span>Mood</span><b>${M.satWord(s.sat)}</b><span>${Math.round(s.sat)}/100</span></div>
    <div><span>Fanbase</span><b>${num(s.fans)}</b>${s.fg ? `<span>${s.fg > 0 ? '+' : ''}${Math.round(s.fg * 100)}% last summer</span>` : ''}</div>
    </div>${rivals.length ? `<p class="sm" style="margin:10px 2px 0"><span class="muted">Rivals:</span> ${rivals.map(r => `<b>${esc(r.name)}</b> <span class="muted">(${C.DIVISIONS[r.division]})</span>`).join(', ')}. Derbies draw bigger crowds, and results against them count double with supporters.</p>` : ''}
    ${drv.length ? `<div class="card stack" style="margin-top:10px">${drv.map(x => `<div class="row">${icon('pulse')}<span>${esc(x.t)}</span></div>`).join('')}</div>` : ''}`;
  return `${seasonTickets(c, cl)}<div class="h2">Home matches</div>${games}${detail}${price}${supp}`;
}

/** Season tickets: price and expected sales until they are sold at the first match, then what was sold. */
function seasonTickets(c, cl) {
  const s = cl.supp, sold = M.stSold(c, cl), ref = M.refPrice(cl) * M.ST_GAMES;
  const disc = d => `${d >= 0 ? Math.round(d * 100) + '% off' : Math.round(-d * 100) + '% dearer than'} 19 match tickets`;
  if (sold) {
    const st = s.st, d = M.stDiscount(cl, st.price);
    return `<div class="h2" style="margin-top:0">Season tickets</div><div class="kv">
      <div><span>Sold</span><b>${num(st.n)}</b><span>${Math.round(st.n / cl.capacity * 100)}% of seats${st.prev ? ` · last season ${num(st.prev)}` : ''}</span></div>
      <div><span>Price</span><b>£${num(st.price)}</b><span>${disc(d)}</span></div>
      <div><span>Revenue</span><b>${fmtMoney(st.n * st.price)}</b><span>paid in the summer</span></div></div>
      <p class="note">Holders have a seat at every home league game (about one in twelve stay away); match tickets sell in the seats left. Cup and play-off games are sold separately. Next summer’s sale opens after the season.</p>`;
  }
  const q = M.stDemand(c, cl), opts = [...new Set([0.85, 1, 1.15].map(f => Math.max(5, Math.round(s.stp * f / 5) * 5)))];
  const rows = opts.map(p => { const x = M.stDemand(c, cl, p); return `<tr class="${p === s.stp ? 'on' : ''}" data-act="finST" data-v="${p}"><td>£${num(p)}</td><td class="num">${num(x.n)}</td><td class="num">${fmtMoney(x.revenue)}</td><td class="num">${Math.round(x.disc * 100)}%</td></tr>`; }).join('');
  const stp = (dd, dis) => `<button class="pill" data-act="finST" data-d="${dd}" ${dis ? 'disabled' : ''} aria-label="${dd < 0 ? 'Lower' : 'Raise'} price">${dd < 0 ? '−' : '+'}</button>`;
  return `<div class="h2" style="margin-top:0">Season tickets <span class="tag">On sale</span></div><div class="card">
    <div class="row between"><div><b>Price for 19 home league games</b><div class="sm muted">${disc(q.disc)} at £${s.price}</div></div>
    <div class="fstep">${stp(-1, s.stp <= Math.ceil(ref * M.PRICE_MIN / 5) * 5)}<b class="num">£${num(s.stp)}</b>${stp(1, s.stp >= Math.floor(ref * M.PRICE_MAX / 5) * 5)}</div></div>
    <div class="kv" style="margin-top:10px"><div><span>Expected sales</span><b>${num(q.n)}</b><span>${Math.round(q.n / cl.capacity * 100)}% of seats</span></div>
    <div><span>Revenue</span><b>${fmtMoney(q.revenue)}</b><span>up front</span></div>
    <div><span>Renewals</span><b>${q.renew == null ? '–' : Math.round(q.renew * 100) + '%'}</b><span>${q.prev ? `of ${num(q.prev)} last season` : 'first sale'}</span></div></div>
    <table class="ledger fprice" style="margin-top:10px"><thead><tr><th style="text-align:left">Price</th><th>Sales</th><th>Revenue</th><th>Discount</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="note" style="margin-bottom:0">Sales close at your first match. Season tickets bring guaranteed money now and a full ground whatever the fixture, but every holder pays less per game than a match ticket, and their seats can’t be sold again on big days. Happy supporters and a good squad sell more.</p></div>`;
}

/** Commercial: broadcasting money (TV deal, live games, parachute, merit payment) and sponsorship deals and offers. */
function commercial(c) {
  const cl = C.userClub(c), d = cl.division, fc = F.forecast(c), B = cl.fin?.s === c.season ? cl.fin.cur : {};
  const txs = (cl.tx || []).filter(t => t.s === c.season);
  const lives = txs.filter(t => t.ref?.startsWith('tvfee:')).length, para = CM.parachute(cl, c.season);
  const next = []; for (let r = c.round; r < C.LEAGUE_ROUNDS && next.length < 3; r++) { const f = CM.tvPicks(c, d, r).find(x => x.h === cl.id || x.a === cl.id); if (f) next.push({ r, opp: C.clubById(c, f.h === cl.id ? f.a : f.h) }); }
  const tv = `<div class="h2" style="margin-top:0">Broadcasting</div><div class="kv">
    <div><span>TV deal</span><b>${fmtMoney(CM.TV_SHARE[d])}</b><span>a season, ${CM.instalments()} monthly payments</span></div>
    <div><span>Live games</span><b>${lives}</b><span>${fmtMoney(CM.TV_FEE[d])} each</span></div>
    <div><span>Received</span><b>${fmtMoney(B.tv || 0)}</b><span>this season</span></div>
    ${para ? `<div><span>Parachute</span><b>${fmtMoney(para)}</b><span>this season</span></div>` : ''}
    <div><span>Merit payment</span><b>${fmtMoney(fc.parts.prize)}</b><span>if you finish ${C.ordinal(fc.pos)}</span></div></div>
    ${next.length ? `<p class="sm" style="margin:10px 2px 0"><span class="muted">Picked for live TV:</span> ${next.map(x => `${esc(x.opp.name)} <span class="muted">(${dayLabel(c.season, x.r)})</span>`).join(', ')}.</p>` : ''}
    <p class="note">Every club in a division gets the same TV share; the most attractive games each round are shown live. League position earns the merit payment at the end of the season. Promotion raises next season’s TV money; a relegated club gets two seasons of parachute payments.</p>`;
  const deals = CM.dealsOf(cl, c.season), offers = CM.offersOpen(c, cl) || {};
  const bonusTxt = b => b ? `+${fmtMoney(b.a)} ${CM.BONUS_TEXT[b.k]}` : 'No bonuses';
  const ends = x => x.to === x.from && x.to === c.season ? 'Ends this season' : `Until ${seasonLabel(x.to)}`;
  const slotRows = CM.SLOTS.map(sl => {
    const x = deals.find(y => y.slot === sl.k), of = offers[sl.k];
    if (x) return `<div class="li"><div class="grow"><div class="t">${esc(sl.label)}</div><div class="s">${esc(x.name)} · ${ends(x)} · ${bonusTxt(x.bonus)}</div></div><span class="val num">${fmtMoney(x.g)}</span></div>`;
    if (of) return `<div class="card" style="margin:8px 0"><div class="row between"><b>${esc(sl.label)}</b><span class="tag">Choose one</span></div>${of.map((o, i) => `<button class="opt" data-act="commSign" data-k="${sl.k}" data-i="${i}" style="margin-top:8px"><div class="grow"><div>${esc(o.name)}</div><div class="sm muted" style="font-weight:400">${o.yrs > 1 ? `${o.yrs} seasons, locked in` : 'One season'} · ${bonusTxt(o.bonus)}</div></div><span class="val">${fmtMoney(o.g)}<span class="sm muted"> /season</span></span></button>`).join('')}</div>`;
    if (!CM.slotOpen(cl, sl)) return `<div class="li"><div class="grow"><div class="t muted">${esc(sl.label)}</div><div class="s">Opens at ${num(sl.fans)} fans (you have ${num(cl.supp?.fans || 0)})</div></div><span class="val muted">Locked</span></div>`;
    return `<div class="li"><div class="grow"><div class="t">${esc(sl.label)}</div><div class="s">New offers next summer</div></div><span class="val muted">–</span></div>`;
  }).join('');
  const g = CM.guaranteed(cl, c.season), open = Object.keys(offers).length;
  return `${tv}<div class="h2">Sponsorship and commercial deals</div>
    <div class="kv"><div><span>Guaranteed</span><b>${fmtMoney(g)}</b><span>this season, paid weekly</span></div><div><span>Bonuses earned</span><b>${fmtMoney(txs.filter(t => t.ref?.startsWith('bon:')).reduce((t, x) => t + x.a, 0))}</b><span>this season</span></div></div>
    ${open ? `<p class="note">Compare security with potential: the first offer pays the most for certain; the others pay less up front with bonuses, or lock a price in for longer. Deals can’t be cancelled. Choose before your first match, or your assistant signs the first offer.</p>` : ''}
    <div class="list" style="margin-top:8px">${slotRows}</div>
    <p class="note">Deals are priced from your division, fanbase, last season and supporter mood, and are paid even after a change of division until they end. Training ground and naming-rights deals open up as the fanbase grows.</p>`;
}
const typicalGame = (c, cl, p) => M.typicalGame(c, cl, p, C.divTable);
