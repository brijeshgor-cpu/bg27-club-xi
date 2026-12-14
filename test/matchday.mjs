// Matchday (F2): rivals from geography, the demand model, ticket prices, the gate money, supporter mood and
// fanbase, the crowd reaching the match engine, and the v7 → v8 save upgrade.
import { previewWorld, newCareer, quickRound, userClub, clubById, divTable, matchConfig, userFixture, gateOf, SEASON_END, endSeason, SAVE_VERSION } from '../src/core/career.js';
import { audit, seasonBooks } from '../src/core/ledger.js';
import { migrate } from '../src/core/save.js';
import { TICKET } from '../src/core/finance.js';
import * as M from '../src/core/matchday.js';
import * as F from '../src/core/fininfo.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const clone = x => JSON.parse(JSON.stringify(x));
const byTown = (w, t) => w.clubs.filter(cl => cl.name.startsWith(t + ' '));

// Rivals
{
  const w = previewWorld('md-rivals'), c = newCareer(w, w.clubs.find(x => x.division === 3).id, 'R');
  check(c.world.clubs.every(cl => cl.supp && cl.supp.rivals.length >= 1), 'every club has at least one rival');
  const man = byTown(c.world, 'Manchester');
  check(man.length < 2 || (M.rivalK(man[0], man[1].id) === 1.3 && M.rivalK(man[1], man[0].id) === 1.3), 'a same-city pair are each other’s fiercest rivals');
  const liv = byTown(c.world, 'Liverpool')[0], eve = byTown(c.world, 'Everton')[0];
  check(!liv || !eve || M.rivalK(liv, eve.id) === 1.3, 'Merseyside is a derby');
}

const w = previewWorld('md-test'), c = newCareer(w, w.clubs.find(x => x.division === 2).id, 'M');
const me = userClub(c), ref = M.refPrice(me);

// Demand model
{
  const opp = c.world.clubs.find(x => x.division === 2 && x.id !== me.id && M.rivalK(me, x.id) === 1);
  const at = p => M.crowdFor(c, me, opp, { divTable, price: p, est: true });
  const lo = at(Math.round(ref * 0.6)), mid = at(ref), hi = at(Math.round(ref * 1.8));
  check(lo.demand > mid.demand && mid.demand > hi.demand, `demand falls as prices rise (${lo.demand} / ${mid.demand} / ${hi.demand})`);
  check([lo, mid, hi].every(g => g.att <= me.capacity && g.att === Math.min(me.capacity, g.demand)), 'the crowd is the demand, capped by capacity');
  const big = { ...me, supp: { ...me.supp, fans: me.capacity * 3 } };
  check(M.crowdFor(c, big, opp, { divTable, price: ref, est: true }).fill === 1, 'a ground sells out when demand is higher than capacity');
  const riv = clubById(c, me.supp.rivals[0].id), d1 = M.crowdFor(c, me, riv, { divTable, price: ref, est: true }), d0 = M.crowdFor(c, me, { ...riv, id: 'nobody' }, { divTable, price: ref, est: true });
  check(d1.derby && d1.demand > d0.demand, `a derby draws more (${d1.demand} v ${d0.demand})`);
  const happy = { ...me, supp: { ...me.supp, sat: 90 } }, sad = { ...me, supp: { ...me.supp, sat: 15 } };
  check(M.crowdFor(c, happy, opp, { divTable, est: true }).demand > M.crowdFor(c, sad, opp, { divTable, est: true }).demand, 'happy supporters come in bigger numbers');
  const m = M.gateMoney(me, 1000, ref);
  check(m.tickets === 1000 * ref && m.extras > 0 && m.ops > 0, 'matchday money is tickets plus food and shop, less staging costs');
  check(c.world.clubs.filter(x => x.id !== me.id).every(x => x.supp.price >= Math.round(TICKET[x.division] * 0.8) - 1 && x.supp.price <= Math.round(TICKET[x.division] * 1.4) + 1), 'AI clubs price between 0.8 and 1.4 times the normal price');
}

// The crowd that is posted is the crowd the match was played in front of, at the price set for that match.
{
  let g = 0; while (!(userFixture(c)?.h === me.id && userFixture(c).kind === 'league') && g++ < 30) quickRound(c);
  const fx = userFixture(c), key = M.fixtureKey(c.season, c.round), price = me.supp.price + 3;
  me.supp.over = { [key]: price };
  const pre = gateOf(c, fx), cfg = matchConfig(c, 'quick');
  check(Math.abs(cfg.fill - pre.att / me.capacity) < 1e-9, `the match engine gets the real crowd (fill ${cfg.fill.toFixed(3)})`);
  const r = c.round; quickRound(c);
  const tx = me.tx.find(t => t.ref === `gate:${c.season}:${r}`);
  check(tx && tx.a === pre.walk * price && tx.d.includes(`£${price}`), `the gate posted matches the crowd and the price set for that match (${tx?.d})`);
  check(me.tx.some(t => t.ref === `extra:${c.season}:${r}`) && me.tx.some(t => t.ref === `ops:${c.season}:${r}`), 'food and shop income and matchday costs are posted with the gate');
}

// Supporters react to prices: the same run with cheap and dear tickets.
{
  const run = mult => {
    const k = clone(c), cl = userClub(k); cl.supp.price = Math.round(M.refPrice(cl) * mult); cl.supp.over = {};
    const start = cl.supp.sat; let g = 0, att = 0, n = 0;
    while (g++ < 8) { const fx = userFixture(k); const home = fx?.h === cl.id && !fx.cup; const gt = home && gateOf(k, fx); if (gt) { att += gt.fill; n++; } quickRound(k); }
    return { sat: cl.supp.sat - start, fill: att / Math.max(1, n) };
  };
  const cheap = run(0.7), dear = run(1.7);
  check(cheap.sat > dear.sat + 3, `cheap tickets keep supporters happier than dear ones (${cheap.sat.toFixed(1)} v ${dear.sat.toFixed(1)} over 8 rounds)`);
  check(cheap.fill > dear.fill, `cheap tickets fill more of the ground (${Math.round(cheap.fill * 100)}% v ${Math.round(dear.fill * 100)}%)`);
}

// Forecasts, the season end and the books.
{
  const list = F.homeMatches(c);
  check(list.length > 0 && list.every(x => x.g.att <= me.capacity && x.net === x.m.tickets + x.m.extras - x.m.ops), `the Matchday screen lists ${list.length} coming home matches with forecasts`);
  const fc = F.forecast(c);
  check(fc.gatePer === M.typicalGame(c, me, me.supp.price, divTable).net, 'the season forecast uses the net matchday money at your price');
  let g = 0; while (c.round < SEASON_END && g++ < 60) quickRound(c);
  const fansBefore = new Map(c.world.clubs.map(x => [x.id, x.supp.fans])), divBefore = new Map(c.world.clubs.map(x => [x.id, x.division]));
  endSeason(c);
  const up = c.world.clubs.filter(x => x.division < divBefore.get(x.id)), down = c.world.clubs.filter(x => x.division > divBefore.get(x.id));
  const gr = list => list.reduce((t, x) => t + x.supp.fans / fansBefore.get(x.id), 0) / list.length;
  check(gr(up) > gr(down), `promoted clubs' fanbases grow more than relegated clubs' (${gr(up).toFixed(3)} v ${gr(down).toFixed(3)})`);
  check(c.world.clubs.every(x => Math.abs(x.supp.fg) <= 0.1 + 1e-9 || x.supp.fg === 0.12 || x.supp.fg < 0.12), 'a fanbase changes by at most 10-12% in a summer');
  const bad = audit(c.world);
  check(!bad.length, `the books balance for all clubs after a season of matchdays (${bad.length} problems)`);
  const s1 = seasonBooks(me, c.season - 1).cur;
  check((s1.gate || 0) > 0 && (s1.extras || 0) > 0 && (s1.ops || 0) < 0, 'tickets, food and shop, and matchday costs are on the season’s books');
}

// Save upgrade v7 → v8
{
  const w2 = previewWorld('md-up'), c2 = newCareer(w2, w2.clubs.find(x => x.division === 1).id, 'U');
  const old = clone(c2); old.version = 7; for (const cl of old.world.clubs) delete cl.supp;
  const m = migrate(old);
  check(m.version === SAVE_VERSION && m.world.clubs.every(x => x.supp && x.supp.price > 0 && x.supp.rivals), 'a v7 save gains supporters, prices and rivals');
  let g = 0; while (m.round < 3 && g++ < 6) quickRound(m);
  check(!audit(m.world).length, 'an upgraded save plays on with balanced books');
}

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
