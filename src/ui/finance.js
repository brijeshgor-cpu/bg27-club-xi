// The Finance screen: Overview (balance, budgets, period totals, balance chart, insights, history, records) and
// Infrastructure (facilities and investment). Later finance phases add Matchday, Commercial and Budgets tabs.
// All figures come from the ledger (core/ledger.js) via core/fininfo.js.
import * as C from '../core/career.js';
import * as F from '../core/fininfo.js';
import { CATS, INCOME, SPEND } from '../core/ledger.js';
import { INVEST } from '../core/finance.js';
import { seasonLabel, dayLabel } from '../core/calendar.js';
import { fmtMoney } from '../core/transfers.js';
import { wageBill } from '../core/negotiation.js';
import { icon } from './icons.js';
import { esc } from './util.js';

const sign = v => (v > 0 ? '+' : '') + fmtMoney(v);
const TABS = [['overview', 'Overview'], ['infra', 'Infrastructure']];
const PERIODS = [['month', 'This month'], ['lastMonth', 'Last month'], ['season', 'This season'], ['lastSeason', 'Last season']];

export function viewFinance(S, { header, nav }) {
  const c = S.career, ui = (S.ui.fin ||= { tab: 'overview', period: 'season' });
  const seg = `<div class="seg" style="margin-bottom:12px">${TABS.map(([k, l]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="finTab" data-k="${k}">${l}</button>`).join('')}</div>`;
  const body = ui.tab === 'infra' ? infra(c) : overview(c, ui);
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
}

function forecastCard(fc) {
  const P = fc.parts, row = (l, v, note = '') => `<tr><td>${l}${note ? ` <span class="muted sm">${note}</span>` : ''}</td><td class="num ${v < 0 ? 'red' : ''}">${sign(v)}</td></tr>`;
  return `<div class="h2">Season forecast</div><div class="card"><table class="ledger"><tbody>
    <tr><td>Bank balance now</td><td class="num">${fmtMoney(fc.now)}</td></tr>
    ${row('Home gates', P.gate, `${fc.homes} × ${fmtMoney(fc.gatePer)}`)}${row('Sponsorship', P.sponsor, `${fc.weeksLeft} weeks`)}${row('Wages', P.wages, `${fc.weeksLeft} weeks`)}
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

function infra(c) {
  const cl = C.userClub(c);
  const att = cl.fin.att && cl.fin.s === c.season && cl.fin.att.n ? cl.fin.att : null;
  return `<div class="kv"><div><span>Capacity</span><b>${cl.capacity.toLocaleString('en-GB')}</b></div><div><span>Average crowd</span><b>${att ? Math.round(att.sum / att.n).toLocaleString('en-GB') : '–'}</b>${att ? `<span>${Math.round(att.sum / att.n / cl.capacity * 100)}% full</span>` : ''}</div><div><span>Full houses</span><b>${att ? att.full : 0}</b><span>this season</span></div>
    <div><span>Training</span><b>Level ${cl.facilities.training}</b></div><div><span>Academy</span><b>Level ${cl.facilities.academy}</b></div></div>
  <div class="h2">Invest</div><div class="list">${Object.entries(INVEST).map(([k, v]) => { const lvl = k === 'stadium' ? Math.round(Math.log(cl.capacity / cl.capacity0 || 1) / Math.log(1.15)) + 1 : cl.facilities[k]; const cost = v.cost(lvl); return `<button class="opt" data-act="invest" data-k="${k}" ${cl.balance < cost || lvl >= 5 ? 'disabled' : ''}>${icon(k === 'stadium' ? 'building' : k === 'training' ? 'dumbbell' : 'star')}<div class="grow"><div>${v.label}</div><div class="sm muted" style="font-weight:400">${v.effect}</div></div><span class="val">${lvl >= 5 ? 'Max' : fmtMoney(cost)}</span></button>`; }).join('')}</div>
  <p class="note">Investments come out of the club balance and the transfer budget. Stadium expansion with build times, and four more facilities, come in a later update.</p>`;
}
