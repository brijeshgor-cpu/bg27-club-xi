// Developer-only finance diagnostics: the long-run economy of the game world. Not reachable from the UI.
//
//   node tools/econ.mjs run [seasons=10] [careers=4] [label]     simulate independent careers (all 80 clubs), headless
//   node tools/econ.mjs compare <a.json> <b.json>                 compare two runs (e.g. two economic model versions)
//
// Each career starts a fresh world in League Two with the assistant managing your club (Instant matches), and plays
// `seasons` seasons. Every club's books come from the ledger (src/core/ledger.js), so the figures are what the game
// recorded, not estimates. Output: a table per division, plus econ-out/<label>.json and .csv. Runs one career per core.
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { cpus } from 'os';
import { mkdirSync, writeFileSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { previewWorld, newCareer, quickRound, endSeason, SEASON_END, SAVE_VERSION } from '../src/core/career.js';
import { seasonBooks, totals, audit } from '../src/core/ledger.js';
import { TICKET } from '../src/core/finance.js';
import { overall } from '../src/core/player.js';

export const ECON_VERSION = 'F6'; // bump when the economic model changes, so runs can be compared
const DIVS = ['Premier', 'Championship', 'League One', 'League Two'];

// Squad strength: the average rating of a club's best 16 players (F6: watches for rating and wage inflation).
const top16 = (world, cl) => { const o = cl.squad.map(id => world.players[id]).filter(Boolean).map(overall).sort((a, b) => b - a).slice(0, 16); return o.length ? o.reduce((t, v) => t + v, 0) / o.length : 0; };

/** One career: per season, one row per club. */
function career(seed, seasons) {
  const w = previewWorld(`econ-${seed}`), c = newCareer(w, w.clubs.filter(x => x.division === 3)[seed % 20].id, 'Econ');
  const rows = [], problems = [];
  for (let s = 0; s < seasons; s++) {
    const season = c.season, start = Object.fromEntries(c.world.clubs.map(cl => [cl.id, cl.division]));
    let guard = 0;
    while (c.round < SEASON_END && guard++ < 100) { if (c.sacked) { c.sacked = false; c.offers = null; } quickRound(c); } // a sacked manager's assistant carries on as caretaker
    const sup = new Map(c.world.clubs.map(cl => [cl.id, { price: cl.supp.price, sat: cl.supp.sat, fans: cl.supp.fans, st: cl.supp.st?.s === season ? cl.supp.st.n : 0 }])); // before the summer
    endSeason(c);
    for (const cl of c.world.clubs) {
      const B = seasonBooks(cl, season); if (!B) continue;
      const t = totals(B.cur), att = B.att, d = start[cl.id];
      rows.push({ seed, season, club: cl.id, user: cl.id === c.userClubId, div: d, nextDiv: cl.division,
        tin: t.tin, tout: t.tout, net: t.net, close: B.close ?? Math.round(cl.balance), wages: -(B.cur.wages || 0), gate: B.cur.gate || 0, sponsor: B.cur.sponsor || 0,
        prize: (B.cur.prize || 0) + (B.cur.cup || 0), buys: -(B.cur.buys || 0), sales: B.cur.sales || 0,
        att: att?.n ? att.sum / att.n : null, occ: att?.n ? att.sum / att.n / att.cap : null, cap: cl.capacity, extras: B.cur.extras || 0, ops: -(B.cur.ops || 0),
        stix: B.cur.stix || 0, tv: B.cur.tv || 0, league: B.cur.prize || 0, stPerSeat: sup.get(cl.id).st / cl.capacity, upkeep: -(B.cur.upkeep || 0), invest: -(B.cur.invest || 0), facAvg: cl.facilities ? Object.values(cl.facilities).reduce((t, v) => t + (+v || 0), 0) / Object.keys(cl.facilities).length : 0,
        ovr: top16(c.world, cl), pwage: cl.squad.length ? cl.squad.reduce((t, id) => t + (c.world.players[id]?.wage || 0), 0) / cl.squad.length : 0, price: sup.get(cl.id).price, priceRel: sup.get(cl.id).price / TICKET[d], sat: sup.get(cl.id).sat, fans: sup.get(cl.id).fans, fanGrowth: cl.supp.fg });
    }
    problems.push(...audit(c.world).map(p => `season ${season}: ${p}`));
  }
  return { rows, problems };
}

const mean = a => (a.length ? a.reduce((t, v) => t + v, 0) / a.length : NaN);
const q = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
function gini(a) { const s = a.map(v => Math.max(0, v)).sort((x, y) => x - y), n = s.length, sum = s.reduce((t, v) => t + v, 0); if (!sum) return 0; let g = 0; s.forEach((v, i) => { g += (2 * (i + 1) - n - 1) * v; }); return g / (n * sum); }

/** Aggregate rows: per division, early (first two seasons) and late (last two), plus world-wide wealth measures. */
export function summarise(rows, seasons) {
  const out = { byDiv: [], world: [], moves: {} };
  const last = Math.max(...rows.map(r => r.season)), early = r => r.season <= 2, late = r => r.season > last - 2;
  for (let d = 0; d < 4; d++) for (const [phase, f] of [['early', early], ['late', late]]) {
    const R = rows.filter(r => r.div === d && f(r));
    out.byDiv.push({ div: DIVS[d], phase, n: R.length,
      revenue: mean(R.map(r => r.tin)), spend: mean(R.map(r => r.tout)), net: mean(R.map(r => r.net)),
      wageRatio: mean(R.filter(r => r.tin > 0).map(r => r.wages / r.tin)), gateShare: mean(R.filter(r => r.tin > 0).map(r => (r.gate + (r.stix || 0)) / r.tin)),
      price: mean(R.map(r => r.price)), att: mean(R.filter(r => r.att).map(r => r.att)), occ: mean(R.filter(r => r.occ).map(r => r.occ)),
      sponsor: mean(R.map(r => r.sponsor)), buys: mean(R.map(r => r.buys)),
      matchday: mean(R.map(r => r.gate + (r.extras || 0) - (r.ops || 0))), priceRel: mean(R.map(r => r.priceRel ?? 1)), sat: mean(R.map(r => r.sat ?? 55)),
      satLow: mean(R.map(r => ((r.sat ?? 55) < 30 ? 1 : 0))), fanGrowth: mean(R.map(r => r.fanGrowth ?? 0)), fansPerSeat: mean(R.map(r => (r.fans ?? r.cap) / r.cap)),
      mdShare: mean(R.filter(r => r.tin > 0).map(r => (r.gate + (r.stix || 0) + (r.extras || 0)) / r.tin)), comShare: mean(R.filter(r => r.tin > 0).map(r => r.sponsor / r.tin)),
      tvShare: mean(R.filter(r => r.tin > 0).map(r => ((r.tv || 0) + (r.league ?? r.prize)) / r.tin)), tv: mean(R.map(r => r.tv || 0)), stix: mean(R.map(r => r.stix || 0)), stPerSeat: mean(R.map(r => r.stPerSeat || 0)), upkeep: mean(R.map(r => r.upkeep || 0)), invest: mean(R.map(r => r.invest || 0)), facAvg: mean(R.map(r => r.facAvg || 0)), capAvg: mean(R.map(r => r.cap)),
      balMed: q(R.map(r => r.close), 0.5), balP10: q(R.map(r => r.close), 0.1), balP90: q(R.map(r => r.close), 0.9), debt: mean(R.map(r => (r.close < 0 ? 1 : 0))) });
  }
  for (let s = 1; s <= last; s++) {
    const R = rows.filter(r => r.season === s), bals = R.map(r => r.close), sorted = [...bals].sort((a, b) => b - a), tot = bals.reduce((t, v) => t + Math.max(0, v), 0);
    const dv = d => R.filter(r => r.div === d);
    out.world.push({ season: s, ovr: [0, 3].map(d => mean(dv(d).map(r => r.ovr || 0))), pwage: [0, 3].map(d => mean(dv(d).map(r => r.pwage || 0))), wr: [0, 3].map(d => mean(dv(d).filter(r => r.tin > 0).map(r => r.wages / r.tin))), total: bals.reduce((t, v) => t + v, 0) / Math.max(1, new Set(R.map(r => r.seed)).size), gini: gini(bals),
      top10: tot ? sorted.slice(0, Math.ceil(sorted.length / 10)).reduce((t, v) => t + Math.max(0, v), 0) / tot : 0, debt: mean(bals.map(b => (b < 0 ? 1 : 0))) });
  }
  // Promotion and relegation: change in revenue the season after a move, against clubs that stayed in the same division.
  const key = r => `${r.seed}:${r.club}`, next = new Map(rows.map(r => [`${key(r)}:${r.season}`, r]));
  for (const kind of ['promoted', 'relegated', 'stayed']) {
    const ch = rows.filter(r => (kind === 'promoted' ? r.nextDiv < r.div : kind === 'relegated' ? r.nextDiv > r.div : r.nextDiv === r.div)).map(r => { const n = next.get(`${key(r)}:${r.season + 1}`); return n && r.tin > 0 ? n.tin / r.tin - 1 : null; }).filter(v => v != null);
    out.moves[kind] = { n: ch.length, revenueChange: mean(ch) };
  }
  out.seasons = seasons;
  return out;
}

const m = v => (Number.isFinite(v) ? (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}m` : `${Math.round(v / 1e3)}k`) : '–');
const pc = v => (Number.isFinite(v) ? `${(v * 100).toFixed(0)}%` : '–');
function print(S, label) {
  console.log(`\nEconomy ${label} (model ${S.version}, save v${SAVE_VERSION}): ${S.careers} careers × ${S.seasons} seasons, ${S.rows} club-seasons\n`);
  console.log('Division      phase   revenue   spend     net      wages/rev tix share  price att     full  sponsor  fees out  bal p10 / median / p90       in debt');
  for (const r of S.sum.byDiv) console.log(`${r.div.padEnd(13)} ${r.phase.padEnd(7)} ${m(r.revenue).padStart(8)} ${m(r.spend).padStart(8)} ${m(r.net).padStart(8)}  ${pc(r.wageRatio).padStart(8)} ${pc(r.gateShare).padStart(9)}  £${r.price.toFixed(0).padStart(3)} ${String(Math.round(r.att || 0)).padStart(6)} ${pc(r.occ).padStart(5)} ${m(r.sponsor).padStart(8)} ${m(r.buys).padStart(8)}  ${m(r.balP10).padStart(7)} / ${m(r.balMed).padStart(7)} / ${m(r.balP90).padStart(7)}  ${pc(r.debt).padStart(6)}`);
  console.log('\nMatchday (F2)  phase   net matchday  price/normal  mood  mood<30  fans/seat  fan growth');
  for (const r of S.sum.byDiv) console.log(`${r.div.padEnd(13)}  ${r.phase.padEnd(6)} ${m(r.matchday).padStart(12)}  ${(r.priceRel ?? 1).toFixed(2).padStart(12)}  ${(r.sat ?? 55).toFixed(0).padStart(4)}  ${pc(r.satLow).padStart(7)}  ${(r.fansPerSeat ?? 1).toFixed(2).padStart(9)}  ${(r.fanGrowth >= 0 ? '+' : '') + pc(r.fanGrowth)}`);
  console.log('\nCommercial (F3) phase   season tix  per seat  sponsorship  TV money   income mix: matchday / commercial / TV+merit');
  for (const r of S.sum.byDiv) console.log(`${r.div.padEnd(13)}  ${r.phase.padEnd(6)} ${m(r.stix).padStart(10)}  ${pc(r.stPerSeat).padStart(8)}  ${m(r.sponsor).padStart(11)}  ${m(r.tv).padStart(8)}   ${pc(r.mdShare).padStart(8)} / ${pc(r.comShare).padStart(10)} / ${pc(r.tvShare).padStart(8)}`);
  console.log('\nFacilities (F4) phase   upkeep   invested  avg facility level  capacity');
  for (const r of S.sum.byDiv) console.log(`${r.div.padEnd(13)}  ${r.phase.padEnd(6)} ${m(r.upkeep).padStart(8)} ${m(r.invest).padStart(10)}  ${(r.facAvg ?? 0).toFixed(2).padStart(18)}  ${String(Math.round(r.capAvg || 0)).padStart(8)}`);
  console.log('\nSeason  world cash per career  Gini   top 10% share  clubs in debt   rating P / L2   wage a player P / L2   wages/rev P / L2');
  for (const w of S.sum.world) console.log(`${String(w.season).padStart(6)}  ${m(w.total).padStart(20)}  ${w.gini.toFixed(2)}  ${pc(w.top10).padStart(13)}  ${pc(w.debt).padStart(13)}   ${(w.ovr || []).map(v => v.toFixed(1)).join(' / ').padStart(13)}   ${(w.pwage || []).map(v => '£' + Math.round(v)).join(' / ').padStart(20)}   ${(w.wr || []).map(pc).join(' / ').padStart(16)}`);
  console.log('\nRevenue the season after:', Object.entries(S.sum.moves).map(([k, v]) => `${k} ${v.revenueChange >= 0 ? '+' : ''}${pc(v.revenueChange)} (n=${v.n})`).join(' · '));
  console.log(S.problems.length ? `\nLEDGER PROBLEMS (${S.problems.length}):\n  ${S.problems.slice(0, 10).join('\n  ')}` : '\nLedger: every club’s books balance in every season (opening + postings = closing).');
}

if (!isMainThread) {
  const { seed, seasons } = workerData;
  parentPort.postMessage(career(seed, seasons));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode = 'run', a, b, c] = process.argv.slice(2);
  if (mode === 'compare') {
    const A = JSON.parse(readFileSync(a, 'utf8')), B = JSON.parse(readFileSync(b, 'utf8'));
    console.log(`Compare ${A.label} (${A.version}) → ${B.label} (${B.version})`);
    for (const x of A.sum.byDiv) {
      const y = B.sum.byDiv.find(r => r.div === x.div && r.phase === x.phase); if (!y) continue;
      console.log(`${x.div.padEnd(13)} ${x.phase.padEnd(6)} revenue ${m(x.revenue)} → ${m(y.revenue)}  net ${m(x.net)} → ${m(y.net)}  wages/rev ${pc(x.wageRatio)} → ${pc(y.wageRatio)}  median balance ${m(x.balMed)} → ${m(y.balMed)}  in debt ${pc(x.debt)} → ${pc(y.debt)}`);
    }
  } else {
    const seasons = +(a || 10), careers = +(b || 4), label = c || `${ECON_VERSION}-${seasons}x${careers}`;
    const t0 = Date.now(), par = Math.min(careers, Math.max(1, cpus().length));
    const results = []; let next = 0;
    await Promise.all(Array.from({ length: par }, async () => {
      while (next < careers) { const seed = next++; results.push(await new Promise((ok, bad) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { seed, seasons } }); w.on('message', ok); w.on('error', bad); })); }
    }));
    const rows = results.flatMap(r => r.rows), problems = results.flatMap(r => r.problems);
    const S = { label, version: ECON_VERSION, seasons, careers, rows: rows.length, secs: Math.round((Date.now() - t0) / 1000), sum: summarise(rows, seasons), problems };
    print(S, label);
    console.log(`\n${S.secs} s`);
    mkdirSync('econ-out', { recursive: true });
    writeFileSync(`econ-out/${label}.json`, JSON.stringify(S, null, 1));
    const cols = Object.keys(rows[0] || {});
    writeFileSync(`econ-out/${label}.csv`, [cols.join(','), ...rows.map(r => cols.map(k => r[k] ?? '').join(','))].join('\n'));
    console.log(`Wrote econ-out/${label}.json and econ-out/${label}.csv`);
  }
}
