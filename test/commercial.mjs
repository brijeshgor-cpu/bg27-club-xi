// Commercial (F3): season tickets, broadcasting (TV share, live games, merit, parachute), sponsorship deals and
// offers (choice, bonuses, no exploits), and the v8 → v9 save upgrade.
import { previewWorld, newCareer, quickRound, userClub, clubById, divTable, matchConfig, userFixture, gateOf, closePreseason, endSeason, SEASON_END, SAVE_VERSION, LEAGUE_ROUNDS } from '../src/core/career.js';
import { audit, seasonBooks, post } from '../src/core/ledger.js';
import { migrate } from '../src/core/save.js';
import * as M from '../src/core/matchday.js';
import * as CM from '../src/core/commercial.js';
import * as F from '../src/core/fininfo.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const clone = x => JSON.parse(JSON.stringify(x));
const mean = a => a.reduce((t, v) => t + v, 0) / Math.max(1, a.length);

const w = previewWorld('com-test'), c = newCareer(w, w.clubs.find(x => x.division === 3).id, 'C');
const me = userClub(c), ai = c.world.clubs.filter(x => x.id !== me.id);

// Season start: AI clubs have sold season tickets and filled their commercial slots; you have offers.
{
  check(ai.every(cl => cl.supp.st?.s === 1 && cl.supp.st.n > 0) && !M.stSold(c, me), 'AI clubs sell season tickets at the start; yours stay on sale until your first match');
  check(ai.every(cl => CM.SLOTS.every(sl => !!CM.dealsOf(cl, 1).find(x => x.slot === sl.k) === CM.slotOpen(cl, sl))), 'AI clubs have a deal in every slot their fanbase opens, and none in locked slots');
  const val = d => mean(ai.filter(x => x.division === d).map(x => CM.guaranteed(x, 1)));
  check(val(0) > val(1) && val(1) > val(2) && val(2) > val(3), `commercial income falls by division (${[0, 1, 2, 3].map(d => `£${(val(d) / 1e6).toFixed(2)}m`).join(' / ')})`);
  const big = ai.filter(x => x.division === 2).sort((a, b) => b.supp.fans - a.supp.fans), hi = big[0], lo = big.at(-1);
  check(CM.commValue(hi) > CM.commValue(lo), 'a bigger fanbase is worth more to sponsors in the same division');
  const of = CM.offersOpen(c, me);
  check(of && Object.values(of).every(l => l.length === 3 && l[0].kind === 'secure' && l.slice(1).every(o => o.g < l[0].g || o.yrs > 1)), 'three offers per open slot: the first pays most for certain; the others pay less with a bonus or run longer');
  check(Object.values(of).flat().every(o => !o.bonus || o.bonus.a > 0), 'bonus offers state their bonus');
}

// Season tickets: price changes the sale; the sale is made once; holders reserve seats and are not paid twice.
{
  const s = me.supp, base = s.stp;
  const lo = M.stDemand(c, me, Math.round(base * 0.7)), mid = M.stDemand(c, me, base), hi = M.stDemand(c, me, Math.round(base * 1.3));
  check(lo.n > mid.n && mid.n > hi.n, `dearer season tickets sell fewer (${lo.n} / ${mid.n} / ${hi.n})`);
  const noSave = M.stDemand(c, me, M.ST_GAMES * s.price);
  check(noSave.n < mid.n * 0.6, `few buy a season ticket that saves nothing on match tickets (${noSave.n} v ${mid.n})`);
  const revs = [0.5, 0.7, 0.9, 1.1, 1.3, 1.6, 2].map(f => M.stDemand(c, me, Math.round(base * f)).revenue);
  const top = revs.indexOf(Math.max(...revs));
  check(top > 0 && top < revs.length - 1, `season-ticket revenue peaks at a middle price (${revs.map(r => `£${Math.round(r / 1000)}k`).join(', ')})`);
  // Holders guarantee a crowd at a dull game; on a big day they cost the seats a match ticket would sell.
  const opp = ai.find(x => x.division === 3);
  const H = Math.round(me.capacity * 0.5);
  const dull = M.crowdFor(c, me, opp, { divTable, est: true, price: s.price * 2.5, holders: H }), dull0 = M.crowdFor(c, me, opp, { divTable, est: true, price: s.price * 2.5, holders: 0 });
  check(dull.att > dull0.att, `at a poorly attended game, season-ticket holders keep the ground fuller (${dull.att} v ${dull0.att})`);
  const fan = { ...me, supp: { ...s, fans: me.capacity * 3 } }, big = M.crowdFor(c, fan, opp, { divTable, est: true, holders: H });
  check(big.att <= me.capacity && big.walk <= me.capacity - H, 'holders hold their seats: match tickets only fill the rest, and the crowd never exceeds capacity');
  const cup = M.crowdFor(c, me, opp, { divTable, est: true, cup: true, stage: 0, holders: H });
  check(cup.holders === 0 && cup.walk === cup.att, 'cup games are sold separately: season tickets do not cover them');
  const m = M.gateMoney(me, 1000, 20, 400);
  check(m.tickets === 400 * 20 && m.extras === 1000 * M.SPEND[me.division], 'only match tickets earn money on the day; holders still buy food and drink');
}

// Signing: one deal per slot, offers close at the first match, unchosen slots are signed by the assistant.
{
  const slots = Object.keys(CM.offersOpen(c, me));
  const d1 = CM.signOffer(c, me, slots[0], 1), again = CM.signOffer(c, me, slots[0], 0);
  check(d1 && !again && CM.dealsOf(me, 1).filter(x => x.slot === slots[0]).length === 1, 'a slot takes one deal: it cannot be re-signed or swapped');
  check(me.tx.every(t => !t.ref?.startsWith('spon')), 'signing pays nothing up front, so there is nothing to gain by renegotiating');
  const stp = me.supp.stp, bal0 = me.balance;
  const r = closePreseason(c);
  check(r && r.sale && M.stSold(c, me) && me.balance - bal0 === r.sale.revenue && me.tx.some(t => t.ref === 'st:1' && t.a === r.sale.n * stp), `your season tickets are sold before the first match and paid up front (${r?.sale?.n} at £${stp})`);
  check(slots.slice(1).every(k => CM.dealsOf(me, 1).some(x => x.slot === k && x.kind === 'secure')) && !CM.offersOpen(c, me), 'slots left open are signed with the safest offer, and the offers close');
  check(closePreseason(c) === null && me.tx.filter(t => t.ref === 'st:1').length === 1, 'the sale happens once');
}

// A season: TV share, live fees, weekly sponsorship, holders at every home league game, bonuses; books balance.
const tvBefore = new Map(c.world.clubs.map(cl => [cl.id, 0]));
{
  let homeOk = true, homes = 0;
  while (c.round < LEAGUE_ROUNDS) {
    const fx = userFixture(c);
    if (fx && fx.h === me.id && fx.kind === 'league') {
      const g = gateOf(c, fx), r = c.round; quickRound(c);
      const tx = me.tx.find(t => t.ref === `gate:1:${r}`); homes++;
      if (!(g.holders > 0 && g.att === g.holders + g.walk && tx && tx.a === g.walk * g.price)) homeOk = false;
    } else quickRound(c);
  }
  check(homes > 15 && homeOk, `every home league crowd is holders plus match tickets, and only match tickets are paid on the day (${homes} games)`);
  const B = cl => seasonBooks(cl, 1).cur;
  const inst = me.tx.filter(t => t.ref?.startsWith('tv:1:'));
  check(inst.length === CM.instalments() && Math.abs(inst.reduce((t, x) => t + x.a, 0) - CM.TV_SHARE[me.division]) <= CM.instalments(), `the TV share arrives in ${CM.instalments()} monthly payments`);
  const fees = c.world.clubs.reduce((t, cl) => t + (cl.fin.cur.tv || 0) - CM.TV_SHARE[cl.division] - CM.parachute(cl, 1), 0);
  const expFees = [0, 1, 2, 3].reduce((t, d) => t + CM.TV_PICKS[d] * 2 * LEAGUE_ROUNDS * CM.TV_FEE[d], 0);
  check(Math.abs(fees - expFees) < 100, `live TV fees: ${CM.TV_PICKS.join('/')} games a round by division, both clubs paid`);
  const prem = c.world.clubs.filter(x => x.division === 0).map(x => ({ fans: x.supp.fans, tv: B(x).tv || 0 })).sort((a, b) => b.fans - a.fans);
  check(mean(prem.slice(0, 5).map(x => x.tv)) > mean(prem.slice(-5).map(x => x.tv)), 'big clubs are on TV more often and earn more from it');
  const spon = me.tx.filter(t => t.ref?.startsWith('spon:1:')).reduce((t, x) => t + x.a, 0);
  check(Math.abs(spon - CM.guaranteed(me, 1)) < LEAGUE_ROUNDS, 'guaranteed deal money is paid weekly over the league season, in full');
  const wins = c.results.filter(r => r.season === 1 && r.kind === 'league' && r.r === 'W').length, wb = CM.dealsOf(me, 1).find(x => x.bonus?.k === 'win');
  if (wb) check(me.tx.filter(t => t.ref?.startsWith(`bon:win:${wb.slot}:`)).length === wins, `a win bonus is paid for each league win (${wins})`);
  const tvDiv = d => mean(c.world.clubs.filter(x => x.division === d).map(x => B(x).tv || 0));
  check(tvDiv(0) > tvDiv(1) && tvDiv(1) > tvDiv(2) && tvDiv(2) > tvDiv(3), 'TV money falls steeply by division');
  check(audit(c.world).length === 0, 'every club’s books balance');
  while (c.round < SEASON_END) quickRound(c);
}

// Season end: merit payment, parachutes for relegated clubs (stopping if they go straight back up), offers again.
{
  const rel = new Set(c.world.clubs.filter(x => x.division < 3).map(x => x.id));
  const before = new Map(c.world.clubs.map(x => [x.id, x.division]));
  endSeason(c);
  const down = c.world.clubs.filter(x => x.division > before.get(x.id));
  check(down.length === 9 && down.every(x => x.para?.length === 2 && x.para[0].s === 2 && x.para[0].a === Math.round(CM.PARA[0] * (CM.TV_SHARE[before.get(x.id)] - CM.TV_SHARE[x.division]) / 1000) * 1000), 'relegated clubs get two seasons of parachute payments, worth less in the second');
  const x = down.find(z => before.get(z.id) === 0);
  check(x && CM.parachute(x, 2) > 0 && CM.parachute({ ...x, division: 0 }, 2) === 0, 'a parachute stops if the club goes straight back up');
  const up = c.world.clubs.filter(z => z.division < before.get(z.id));
  check(up.every(z => CM.dealsOf(z, 2).every(d => d.from === 2 || d.to >= 2)), 'deals carry across a change of division until they end');
  check(seasonBooks(me, 1).cur.prize > 0, 'the merit payment (league prize money) is paid at the end of the season');
  check(!M.stSold(c, me) && (CM.offersOpen(c, me) == null || Object.values(CM.offersOpen(c, me)).every(l => l.length === 3)), 'a new season: season tickets on sale again, offers for expired deals');
  check(c.news.some(n => /Season tickets are on sale/.test(n.text)), 'news tells you season tickets are on sale');
}

// Forecast includes the new money; save upgrade v8 → v9.
{
  const fc = F.forecast(c);
  check(fc.parts.stix > 0 && fc.parts.tv > 0 && fc.parts.sponsor >= 0, 'the forecast counts season tickets still to sell, TV payments and deals');
  const old = clone(c); old.version = 8; old.round = 5;
  for (const cl of old.world.clubs) { delete cl.comm; delete cl.para; delete cl.supp.st; delete cl.supp.stp; }
  const m = migrate(old), u = m.world.clubs.find(x => x.id === m.userClubId);
  check(m.version === SAVE_VERSION && m.world.clubs.every(x => x.supp.stp > 0 && x.supp.st?.s === m.season && x.comm), `a mid-season v8 save upgrades to v${SAVE_VERSION}: season tickets next summer, deals for every club`);
  check(CM.guaranteed(u, m.season) > 0 && !CM.offersOpen(m, u), 'mid-season, your club’s slots are signed so income carries on');
  check(audit(m.world).length === 0, 'books still balance after the upgrade');
}

// Same seed, same money.
{
  const run = () => { const w2 = previewWorld('com-det'), c2 = newCareer(w2, w2.clubs.find(x => x.division === 3).id, 'D'); for (let i = 0; i < 6; i++) quickRound(c2); return c2.world.clubs.map(x => x.balance).join(','); };
  check(run() === run(), 'the same seed gives the same books');
}

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
