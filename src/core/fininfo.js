// Finance read-outs for the Finance screen: forecast, financial health, insights, season history and records.
// Everything is computed from the ledger (ledger.js) and the fixture list; nothing is stored here.
import { userClub, clubById, divTable, strengthRank, LEAGUE_ROUNDS, PLAYOFF_SEMI } from './career.js';
import { prizeMoney, weeklyWages } from './finance.js';
import { crowdFor, gateMoney, typicalGame, priceFor, fixtureKey, stDemand, stSold } from './matchday.js';
import { guaranteed, tvPicks, isInstalment, instalments, parachute, TV_SHARE, TV_FEE } from './commercial.js';
import { CUP_ROUNDS } from './cup.js';
import { facilityUpkeep, stadiumUpkeep } from './infra.js';
import { seasonBooks, totals, byMonth, CATS } from './ledger.js';
import { loanDueThisSeason } from './strategy.js';
import { monthOf, monthLabel, seasonLabel } from './calendar.js';
import { DIVISIONS } from './gen.js';

const SUMMER_WEEKS = 14, PAID_ROUNDS = 40; // wages are paid each round (league + play-off weeks) and over the summer

/** A normal year's regular running at today's wages, crowds, deals and league position: income, wages and their ratio. */
export function running(fc) {
  const income = fc.comm + fc.tvYear + fc.stYear + fc.gatePer * 19 + prizeMoney(fc.div, fc.pos) - fc.upkeepYear, wages = fc.wages * (PAID_ROUNDS + SUMMER_WEEKS);
  return { income, wages, net: income - wages, share: income > 0 ? wages / income : Infinity };
}

/** Season-ticket holders this season: sold, or the sale expected at the price set. */
export const holdersFor = (c, club) => (stSold(c, club) ? club.supp.st.n : stDemand(c, club).n);
/** Live TV fees still to come from this season's TV picks (announced in advance). */
function tvFeesLeft(c, club, from = c.round) {
  let n = 0;
  for (let r = from; r < LEAGUE_ROUNDS; r++) if (tvPicks(c, club.division, r).some(f => f.h === club.id || f.a === club.id)) n++;
  return n;
}

/** Home league matches still to play this season. */
function homeLeft(c, club) {
  if (c.round >= LEAGUE_ROUNDS) return 0;
  let n = 0;
  for (let r = c.round; r < LEAGUE_ROUNDS; r++) if (c.fixtures[club.division][r].some(f => f.h === club.id)) n++;
  return n;
}

/**
 * Where the bank balance is heading by the end of the season (after prize money and the summer wage bill).
 * Only money that is already contracted or recurring counts: no cup runs, sales or promotion. Returns the parts.
 */
export function forecast(c) {
  const club = userClub(c), f = club.fin, d = club.division, P = c.world.players;
  // Slots still open before the first match count at their first offer, which your assistant signs if you don't.
  const pend = club.comm?.offers?.s === c.season ? Object.values(club.comm.offers.slots).reduce((t, o) => t + (o[0]?.g || 0), 0) : 0;
  const wages = weeklyWages(club, P), comm = guaranteed(club, c.season) + pend, sponsor = comm / LEAGUE_ROUNDS;
  const H = club.supp ? holdersFor(c, club) : 0;
  const gatePer = club.supp ? typicalGame(c, club, club.supp.price, divTable, H).net : 0; // net matchday money, ordinary game
  const stYear = club.supp ? (stSold(c, club) ? club.supp.st.n * club.supp.st.price : stDemand(c, club).revenue) : 0;
  let inst = 0; for (let r = c.round; r < LEAGUE_ROUNDS; r++) if (isInstalment(r)) inst++;
  const tvShare = TV_SHARE[d] + parachute(club, c.season), feesLeft = tvFeesLeft(c, club), tvYear = tvShare + tvFeesLeft(c, club, 0) * TV_FEE[d];
  const upkeepYear = facilityUpkeep(club) + stadiumUpkeep(club);
  const weeksLeft = Math.max(0, LEAGUE_ROUNDS - c.round), homes = homeLeft(c, club);
  const tbl = divTable(c, d), played = tbl.find(r => r.id === club.id)?.p || 0;
  const pos = played >= 6 ? tbl.findIndex(r => r.id === club.id) + 1 : strengthRank(c);
  const parts = {
    gate: homes * gatePer, stix: stSold(c, club) ? 0 : stYear, sponsor: weeksLeft * sponsor, tv: inst * tvShare / instalments() + feesLeft * TV_FEE[d], upkeep: -inst * upkeepYear / instalments(), wages: -weeksLeft * wages,
    prize: prizeMoney(d, pos), summer: -SUMMER_WEEKS * wages, // both are paid at the end of the season
    loan: -loanDueThisSeason(c, club),
  };
  for (const k of Object.keys(parts)) parts[k] = Math.round(parts[k]);
  const change = Object.values(parts).reduce((t, v) => t + v, 0);
  return { now: Math.round(club.balance), end: Math.round(club.balance + change), change, parts, pos, div: d, gatePer, homes, weeksLeft, wages, sponsor, comm, tvYear, stYear, upkeepYear, inst, feesLeft, holders: H };
}

/**
 * Financial health, from cash reserves, loans and where the season is heading. strategy.js turns a run of bad
 * months into consequences.
 */
export const HEALTH = ['Critical', 'At risk', 'Caution', 'Stable', 'Excellent'];
export function health(c) {
  const club = userClub(c), fc = forecast(c), wk = Math.max(1, fc.wages);
  // Outstanding loans count against reserves (at half: the money is still in the bank) and repayments against income.
  const debt = club.debt?.bal || 0, reserveWeeks = (club.balance - debt * 0.5) / wk, recurring = running(fc).net - (club.debt ? club.debt.pay * instalments() : 0);
  let i, why;
  if (club.balance < 0 && fc.end < 0) { i = 0; why = 'The club is overdrawn and the season will end in the red.'; }
  else if (fc.end < 0) { i = 1; why = `The bank balance is on course to fall below zero by the summer (${money(fc.end)}).`; }
  else if (fc.end < club.balance * 0.75 || reserveWeeks < 12) { i = 2; why = reserveWeeks < 12 ? `Cash covers only ${Math.round(reserveWeeks)} weeks of wages.` : 'Reserves are falling: spending is running ahead of income.'; }
  else if (reserveWeeks >= 52 && recurring >= 0) { i = 4; why = 'Strong cash reserves, and day-to-day income covers the wage bill.'; }
  else { i = 3; why = recurring >= 0 ? 'Income covers the wage bill, with adequate reserves.' : 'Reserves are adequate, but wages cost more than day-to-day income.'; }
  return { i, label: HEALTH[i], why, reserveWeeks, recurring };
}

const money = v => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return a >= 1e6 ? `${s}£${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}m` : a >= 1e3 ? `${s}£${Math.round(a / 1e3)}k` : `${s}£${Math.round(a)}`; };

/** Totals for a period: 'month', 'lastMonth', 'season', 'lastSeason'. Returns { label, cur, tin, tout, net } or null. */
export function period(c, which) {
  const club = userClub(c);
  if (which === 'season' || which === 'lastSeason') {
    const s = which === 'season' ? c.season : c.season - 1, B = seasonBooks(club, s);
    if (!B) return null;
    return { label: seasonLabel(s), cur: B.cur, ...totals(B.cur) };
  }
  const months = byMonth(club), now = monthOf(c.season, c.round);
  const target = which === 'month' ? now : months.filter(m => m.m < now).at(-1)?.m;
  const m = months.find(x => x.m === target);
  if (target == null) return null;
  return { label: monthLabel(target), cur: m?.cur || {}, ...totals(m?.cur || {}) };
}

/** Short insights from the club's own figures (at most four, most useful first). */
export function insights(c) {
  const club = userClub(c), f = club.fin, out = [], fc = forecast(c);
  const cur = seasonBooks(club, c.season)?.cur || {}, prev = seasonBooks(club, c.season - 1)?.cur;
  const run = running(fc);
  if (Number.isFinite(run.share)) out.push(`Wages take ${Math.round(run.share * 100)}% of the club\u2019s regular income (matchday, season tickets, commercial deals, TV and prize money)${run.share > 1 ? ': the rest has to come from cup runs, sales or the bank.' : '.'}`);
  const att = f.att && f.s === c.season ? f.att : null, pAtt = f.hist.find(h => h.s === c.season - 1)?.att;
  let crowds = false;
  if (att?.n >= 3 && pAtt?.n) {
    const d = (att.sum / att.n) / (pAtt.sum / pAtt.n) - 1;
    if (Math.abs(d) >= 0.05) crowds = out.push(`Average home crowds are ${d > 0 ? 'up' : 'down'} ${Math.round(Math.abs(d) * 100)}% on last season.`);
  }
  if (prev && att?.n >= 3 && !crowds) { // net matchday money per home match: crowds, prices, food and shop, less costs
    const md = x => (x.gate || 0) + (x.extras || 0) + (x.ops || 0);
    const g = md(cur) / att.n, pg = md(prev) / Math.max(1, pAtt?.n || 19), d = g / pg - 1;
    if (pg > 0 && Math.abs(d) >= 0.08) out.push(`Matchday income per home match is ${d > 0 ? 'up' : 'down'} ${Math.round(Math.abs(d) * 100)}% on last season.`);
  }
  if (c.round < LEAGUE_ROUNDS) out.push(fc.end >= club.balance ? `On current income and wages the season should end about ${money(fc.end - club.balance)} better off.` : `On current income and wages the season is heading for a ${money(club.balance - fc.end)} fall in the bank balance.`);
  const cr = (f.crowds || []).filter(x => x.s === c.season);
  let streak = 0; for (let i = cr.length - 1; i >= 0 && cr[i].att >= cr[i].cap * 0.9; i--) streak++;
  if (streak >= 3) out.push(`The ground has been at least 90% full for ${streak} home matches in a row: demand may support more seats.`);
  const s = club.supp;
  if (s && s.sat < 35) out.push(`Supporters are unhappy (${Math.round(s.sat)}/100): crowds fall as mood sours. Results and ticket prices both count.`);
  return out.slice(0, 4);
}

/**
 * Your coming home matches with the expected crowd and money at the price set for each: the next drawn home cup
 * tie, league games and a home play-off semi-final. Forecasts leave out the luck of the day.
 */
export function homeMatches(c, n = 6) {
  const club = userClub(c), d = club.division, out = [], H = holdersFor(c, club);
  const add = (fx, round, cup, stage) => {
    const opp = clubById(c, fx.a), key = cup ? fixtureKey(c.season, stage, true) : fixtureKey(c.season, round), price = priceFor(club, key);
    const g = crowdFor(c, club, opp, { divTable, cup, stage, playoff: !cup && round === PLAYOFF_SEMI, price, est: true, holders: cup || round === PLAYOFF_SEMI ? 0 : H });
    const m = gateMoney(club, g.att, price, g.walk);
    out.push({ key, round, cup, mid: cup, opp, price, custom: club.supp.over?.[key] != null, g, m, net: m.tickets + m.extras - m.ops });
  };
  const cup = c.cup?.rounds?.[c.cup.stage], tie = cup?.ties?.find(f => f.h === club.id && !f.neutral);
  if (tie && c.cup.rounds[c.cup.stage].ties.every(f => f.hg == null)) add(tie, CUP_ROUNDS[c.cup.stage].at, true, c.cup.stage);
  if (c.round < LEAGUE_ROUNDS) for (let r = c.round; r < LEAGUE_ROUNDS && out.length < n; r++) { const fx = c.fixtures[d][r].find(f => f.h === club.id && f.hg == null); if (fx) add(fx, r, false, 0); }
  else if (c.round === PLAYOFF_SEMI) { const fx = (c.playoffs[d]?.semi || []).find(f => f.h === club.id && f.hg == null); if (fx) add(fx, PLAYOFF_SEMI, false, 0); }
  return out.sort((a, b) => a.round - b.round || b.mid - a.mid).slice(0, n);
}

/** Season-by-season history for the club, oldest first, including the season in progress. */
export function history(c) {
  const club = userClub(c), f = club.fin, divs = Object.fromEntries((club.history || []).map(h => [h.season, h]));
  const rows = [...f.hist, { s: f.s, open: f.open, close: Math.round(club.balance), cur: f.cur, att: f.att, live: true }];
  return rows.map(h => {
    const t = totals(h.cur), x = divs[h.s];
    return { s: h.s, label: seasonLabel(h.s), div: x ? DIVISIONS[x.div] : h.live ? DIVISIONS[club.division] : null, pos: x?.pos ?? null, live: !!h.live,
      tin: t.tin, tout: t.tout, net: t.net, close: h.close, avgAtt: h.att?.n ? Math.round(h.att.sum / h.att.n) : null, cap: h.att?.cap ?? null,
      bought: -(h.cur.buys || 0), sold: h.cur.sales || 0 };
  });
}

/** Club records kept since the ledger began. */
export function records(c) {
  const f = userClub(c).fin, r = f.rec || {}, H = history(c);
  const best = (k, fn = Math.max) => H.length ? H.reduce((b, h) => (h[k] != null && (b == null || fn(h[k], b[k]) === h[k]) ? h : b), null) : null;
  return {
    att: r.att || null, gate: r.gate || null, sale: r.sale || null,
    revenue: best('tin'), profit: best('net'),
    bought: H.reduce((t, h) => t + h.bought, 0), sold: H.reduce((t, h) => t + h.sold, 0),
  };
}

export { CATS };
