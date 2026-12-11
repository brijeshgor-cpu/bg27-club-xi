// Season review: a compact, saveable record of one season, built while the season rolls over.
import { CUP_ROUNDS, cupFinish, tieWinner } from './cup.js';
import { ledgerSummary } from './reports.js';

export const REVIEWS_KEPT = 12;
const CUP_BONUS = { Winners: 10, 'Runners-up': 6, 'Semi-final': 4, 'Quarter-final': 2 };

/** Extra board confidence for a cup run (league objective decides the rest). */
export const cupBoardBonus = finish => CUP_BONUS[finish] || 0;

const playerLine = p => ({ id: p.id, name: p.name, pos: p.pos, age: p.age, apps: p.apps || 0, goals: p.goals || 0, assists: p.assists || 0, avg: p.ratingN ? +(p.ratingSum / p.ratingN).toFixed(2) : null });

/**
 * Season awards from the user's squad. Minimum games so one good cameo doesn't win:
 * player of the season and young player need 10 rated games (or the most-used player if nobody has 10).
 */
export function awards(lines) {
  const by = (k, min = 1) => lines.filter(p => p[k] >= min).sort((a, b) => b[k] - a[k] || b.apps - a.apps)[0] || null;
  const rated = lines.filter(p => p.avg != null && p.apps >= 10);
  const pool = rated.length ? rated : lines.filter(p => p.avg != null).sort((a, b) => b.apps - a.apps).slice(0, 3);
  const best = pool.slice().sort((a, b) => b.avg - a.avg)[0] || null;
  const young = rated.filter(p => p.age <= 21).sort((a, b) => b.avg - a.avg)[0] || null;
  return { player: best, scorer: by('goals'), assists: by('assists'), apps: by('apps'), young: young && young.id !== best?.id ? young : null };
}

/** The user's cup run, round by round, from the cup bracket. */
export function cupRun(cup, id, name) {
  if (!cup) return [];
  const out = [];
  cup.rounds.forEach((r, i) => {
    const f = r.ties.find(t => t.h === id || t.a === id);
    if (!f || f.hg == null) return;
    const home = f.h === id, gf = home ? f.hg : f.ag, ga = home ? f.ag : f.hg;
    out.push({ round: CUP_ROUNDS[i].name, opp: name(home ? f.a : f.h), venue: f.neutral ? 'N' : home ? 'H' : 'A', score: `${gf}–${ga}`, pens: f.pens ? `${home ? f.pens[0] : f.pens[1]}–${home ? f.pens[1] : f.pens[0]}` : null, won: tieWinner(f) === id });
  });
  return out;
}

/** The user's play-off path, if they were in it. */
export function playoffRun(po, id, name) {
  if (!po || !po.seeds?.includes(id)) return null;
  const res = f => { const home = f.h === id, gf = home ? f.hg : f.ag, ga = home ? f.ag : f.hg; return { opp: name(home ? f.a : f.h), venue: f.neutral ? 'N' : home ? 'H' : 'A', score: `${gf}–${ga}`, pens: f.pens ? `${home ? f.pens[0] : f.pens[1]}–${home ? f.pens[1] : f.pens[0]}` : null }; };
  const semi = po.semi.find(f => f.h === id || f.a === id), fin = po.final && (po.final.h === id || po.final.a === id) ? po.final : null;
  const won = f => f && f.hg != null && (f.hg > f.ag || (f.hg === f.ag && f.pens && f.pens[0] > f.pens[1]) ? f.h : f.a) === id;
  return { semi: semi && semi.hg != null ? { ...res(semi), won: won(semi) } : null, final: fin && fin.hg != null ? { ...res(fin), won: won(fin) } : null };
}

/**
 * The board's verdict. Grades follow the league objective first, then promotion/relegation, the cup and the money.
 * Confidence changes are computed by the career (this only explains them).
 */
export function boardVerdict(v) {
  const { pos, target, met, promoted, relegated, champion, cup, net, balance, before, after, sacked, division } = v;
  let grade, title;
  if (sacked) { grade = 'F'; title = 'Sacked'; }
  else if (champion || (promoted && pos <= 2)) { grade = 'A+'; title = 'Outstanding'; }
  else if (promoted) { grade = 'A'; title = 'Excellent'; }
  else if (relegated) { grade = 'E'; title = 'Unacceptable'; }
  else if (met && pos <= target - 3) { grade = 'A'; title = 'Excellent'; }
  else if (met) { grade = 'B'; title = 'Good'; }
  else if (pos <= target + 2) { grade = 'C'; title = 'Disappointing'; }
  else { grade = 'D'; title = 'Poor'; }
  const lines = [];
  if (champion) lines.push(division === 0 ? 'Champions of the Premier Division. The board is delighted.' : 'Champions, and promoted as winners of the division.');
  else if (promoted) lines.push('Promotion brings bigger crowds, better sponsors and a step up in quality.');
  else if (relegated) lines.push('Relegation hurts the club’s finances and standing: wages were cut by 30% and the board expects an immediate response.');
  else lines.push(met ? `The objective was a top-${target} finish and you came ${ord(pos)}.` : `The objective was a top-${target} finish; ${ord(pos)} fell ${pos - target} place${pos - target === 1 ? '' : 's'} short.`);
  if (cup && CUP_BONUS[cup]) lines.push(cup === 'Winners' ? 'Winning the National Cup is a major achievement.' : `Reaching the ${cup === 'Runners-up' ? 'final' : cup.toLowerCase()} of the National Cup was welcome.`);
  else if (cup && /Qualifying|First round/.test(cup) && division <= 1) lines.push(`An early cup exit (${cup.toLowerCase()}) was noted.`);
  if (net < 0 && balance < 0) lines.push('The club is in debt. The board wants the wage bill brought under control.');
  else if (net < -Math.max(2e6, Math.abs(balance) * 0.25)) lines.push('Spending ran well ahead of income this season.');
  else if (net > 0) lines.push('The books balanced, with a profit on the season.');
  return { grade, title, lines, before: Math.round(before), after: Math.round(after), change: Math.round(after - before), sacked: !!sacked };
}
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

/** Starts a review from end-of-season state (tables, squad stats, cup, money), before loans end and players age. */
export function startReview(c, s) {
  const { club, tables, ud, upos, moves, name, clubDiv } = s;
  const row = tables[ud][upos - 1];
  const lines = club.squad.map(id => c.world.players[id]).filter(Boolean).map(playerLine);
  const led = ledgerSummary(c, c.season);
  const elsewhere = [0, 1, 2, 3].map(d => ({
    div: d, champion: name(tables[d][0].id),
    up: moves.filter(m => m.from === d && m.to < d).map(m => name(m.id)),
    down: moves.filter(m => m.from === d && m.to > d).map(m => name(m.id)),
  }));
  return {
    season: c.season, club: club.name, division: ud, pos: upos, pts: row.pts,
    record: { p: row.p, w: row.w, d: row.d, l: row.l, gf: row.gf, ga: row.ga },
    objective: { ...s.objective }, met: s.met, promoted: !!s.promoted, relegated: !!s.relegated, champion: upos === 1,
    table: tables[ud].map((r, i) => ({ pos: i + 1, id: r.id, name: name(r.id), p: r.p, gd: r.gd, pts: r.pts, user: r.id === club.id })),
    playoff: playoffRun(c.playoffs?.[ud], club.id, name),
    cup: { finish: cupFinish(c.cup, club.id), run: cupRun(c.cup, club.id, name), winner: c.cup?.winner ? name(c.cup.winner) : null, winnerDiv: c.cup?.winner ? clubDiv(c.cup.winner) : null },
    awards: awards(lines),
    squadStats: lines.filter(p => p.apps > 0).sort((a, b) => b.apps - a.apps || b.goals - a.goals),
    finance: { income: led.income.filter(x => x.v), spend: led.spend.filter(x => x.v), tin: led.tin, tout: led.tout, net: led.net, balance: club.balance },
    elsewhere,
  };
}

/** Completes the review with departures, summer development, the board's verdict and the new season. */
export function finishReview(c, rv, x) {
  const rows = x.development?.rows || [];
  rv.departures = { expired: x.expired.map(p => ({ name: p.name, pos: p.pos, age: p.age, ovr: p.ovr })), loans: x.loans, retired: rows.filter(r => r.retired).map(r => r.name) };
  rv.development = {
    up: rows.filter(r => !r.retired && r.after > r.before).slice(0, 5).map(r => ({ name: r.name, before: r.before, after: r.after, start: r.start })),
    down: rows.filter(r => !r.retired && r.after < r.before).slice(-3).reverse().map(r => ({ name: r.name, before: r.before, after: r.after, start: r.start })),
    avg: rows.length ? +(rows.filter(r => !r.retired).reduce((t, r) => t + r.after - r.before, 0) / Math.max(1, rows.filter(r => !r.retired).length)).toFixed(2) : 0,
  };
  rv.board = boardVerdict({ pos: rv.pos, target: rv.objective.target, met: rv.met, promoted: rv.promoted, relegated: rv.relegated, champion: rv.champion, cup: rv.cup.finish, net: rv.finance.net, balance: rv.finance.balance, before: x.confBefore, after: x.confAfter, sacked: x.sacked, division: rv.division });
  rv.next = x.next || null;
  return rv;
}

/** Keeps the most recent reviews in the save. */
export function storeReview(c, rv) {
  c.reviews = [...(c.reviews || []).filter(r => r.season !== rv.season), rv].slice(-REVIEWS_KEPT);
  return rv;
}
