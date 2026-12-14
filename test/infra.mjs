// Infrastructure (F4): facility costs and diminishing benefits, building projects with time and upkeep, the stadium
// (options, closed seats, the investment case, no free fans), each facility's effect on the existing mechanics, the
// board's gift, and the v9 → v10 save upgrade.
import { previewWorld, newCareer, quickRound, userClub, divTable, endSeason, SEASON_END, SAVE_VERSION, LEAGUE_ROUNDS } from '../src/core/career.js';
import { audit, post } from '../src/core/ledger.js';
import { migrate } from '../src/core/save.js';
import { trainRound } from '../src/core/development.js';
import { potentialRange } from '../src/core/transfers.js';
import { RNG } from '../src/core/rng.js';
import * as IF from '../src/core/infra.js';
import * as M from '../src/core/matchday.js';
import * as CM from '../src/core/commercial.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const clone = x => JSON.parse(JSON.stringify(x));

const w = previewWorld('infra-test'), c = newCareer(w, w.clubs.find(x => x.division === 3).id, 'I');
const me = userClub(c);
me.balance += 60e6; // enough to build anything in these checks (not posted: audit below uses its own career)

// Costs and benefits
{
  const costs = [1, 2, 3, 4].map(l => IF.upgradeCost({ ...me, facilities: { ...me.facilities, training: l } }, 'training'));
  const gains = [1, 2, 3, 4].map(l => IF.BENEFIT[l] - IF.BENEFIT[l - 1]);
  check(costs.every((v, i) => !i || v > costs[i - 1]), `each training upgrade costs more (${costs.map(v => `£${(v / 1e6).toFixed(1)}m`).join(', ')})`);
  check(gains.every((v, i) => !i || v < gains[i - 1]), `and adds less (${gains.map(v => `+${Math.round(v * 100)}%`).join(', ')})`);
  check(c.world.clubs.every(cl => IF.KEYS.every(k => cl.facilities[k] >= 1)), 'every club has all six facilities');
  const prem = c.world.clubs.find(x => x.division === 0 && x.id !== me.id);
  check(Math.abs(IF.facMult(prem, 'commercial') - 1) < 1e-9 && Math.abs(IF.facMult(prem, 'hospitality') - 1) < 1e-9, 'an AI club at its division’s usual commercial and hospitality level gets the normal rate');
}

// Projects: paid up front, take time, finish, upkeep follows
{
  const bal = me.balance, lv = me.facilities.hospitality, cost = IF.upgradeCost(me, 'hospitality'), wk = IF.upgradeWeeks(me, 'hospitality');
  const p = IF.startProject(c.world, me, 'hospitality');
  check(!p.error && me.balance === bal - cost && IF.building(me, 'hospitality'), `an upgrade is paid when building starts (£${(cost / 1e6).toFixed(2)}m, ${wk} weeks)`);
  check(IF.startProject(c.world, me, 'hospitality').error, 'one project per facility at a time');
  check(IF.startProject(c.world, { ...me, balance: 0, projects: [] }, 'training').error, 'no building without the money');
  IF.buildWeeks(me, wk - 1);
  check(me.facilities.hospitality === lv, 'nothing changes until the work is finished');
  const done = IF.buildWeeks(me, 1);
  check(done.length === 1 && me.facilities.hospitality === lv + 1 && !IF.building(me, 'hospitality'), 'the new level arrives when the work is done');
  check(IF.upkeepOf(me, 'hospitality') === IF.FAC.hospitality.upkeep * lv, 'a higher level costs more upkeep');
  const max = { ...me, facilities: { ...me.facilities, scouting: 5 }, projects: [] };
  check(IF.startProject(c.world, max, 'scouting').error, 'level 5 is the top');
}

// Effects on existing mechanics
{
  const g = me.supp ? M.gateMoney(me, 1000, 15) : null, base = { ...me, facilities: { ...me.facilities, hospitality: 1 } };
  check(g.extras > M.gateMoney(base, 1000, 15).extras, 'better hospitality: more spending per head');
  const rich = { ...me, facilities: { ...me.facilities, commercial: 4 } };
  check(CM.commValue(rich) > CM.commValue(me), 'a better commercial operation: bigger sponsorship deals');
  const sq = Object.values(c.world.players).filter(p => p.clubId && p.age <= 21 && p.ovr < p.potential - 5).slice(0, 60);
  const grow = lvl => { const ps = clone(sq), before = ps.reduce((t, p) => t + p.ovr, 0); for (let i = 0; i < 40; i++) trainRound(ps, { focus: 'Attack', intensity: 'Medium' }, { training: lvl, medical: 1 }, {}, new RNG(`tr${i}`)); return ps.reduce((t, p) => t + p.ovr, 0) - before; };
  const g1 = grow(1), g3 = grow(3), g5 = grow(5);
  check(g5 > g3 && g3 > g1 && (g5 - g3) < (g3 - g1) * 1.5, `a better training ground develops players faster, with diminishing returns (${g1} / ${g3} / ${g5} OVR over 40 weeks)`);
  const knocks = med => { const ps = clone(sq); let n = 0; for (let i = 0; i < 200; i++) { for (const p of ps) p.injury = 0; trainRound(ps, { focus: 'Attack', intensity: 'High' }, { training: 1, medical: med }, {}, new RNG(`kn${i}`)); n += ps.filter(p => p.injury).length; } return n; };
  const k1 = knocks(1), k5 = knocks(5);
  check(k5 < k1 * 0.85, `a better medical centre: fewer training knocks (${k1} → ${k5})`);
  const p = sq[0], r0 = potentialRange(p, false, 0), r5 = potentialRange(p, false, IF.BENEFIT[4]);
  check(r5[1] - r5[0] < r0[1] - r0[0] || r0[1] - r0[0] <= 2, `a better scouting network narrows potential estimates (${r0.join('–')} → ${r5.join('–')})`);
}

// Stadium: options, seats closed while building, the investment case, no new fans
{
  const opts = IF.expansionOptions(me);
  check(opts.length === 2 && opts[0].to < opts[1].to && opts[0].cost < opts[1].cost && opts[1].weeks > opts[0].weeks, `two options: ${opts.map(o => `${o.label} to ${o.to} for £${(o.cost / 1e6).toFixed(2)}m in ${o.weeks} weeks`).join('; ')}`);
  const full = { ...me, supp: { ...me.supp, fans: me.capacity * 2 } }, empty = { ...me, supp: { ...me.supp, fans: Math.round(me.capacity * 0.4) } };
  const xf = IF.expansionCase(c, full, opts[0], divTable), xe = IF.expansionCase(c, empty, opts[0], divTable);
  check(xf.net > 0 && xf.unmet > 0 && Number.isFinite(xf.payback), `with demand above capacity it pays back (${xf.payback.toFixed(1)} years)`);
  check(xe.net < 0 && xe.payback === Infinity, 'with empty seats already, more seats only add upkeep');
  const fans = me.supp.fans, cap = me.capacity, up = IF.stadiumUpkeep(me);
  const p = IF.startProject(c.world, me, 'stadium', opts[0]);
  check(IF.openSeats(me) < cap && M.crowdFor(c, full, null, { generic: true, divTable }).cap === IF.openSeats(full), 'part of the ground is closed while building');
  IF.buildWeeks(me, p.weeks);
  check(me.capacity === opts[0].to && me.supp.fans === fans && IF.stadiumUpkeep(me) > up, 'the new capacity arrives; the fanbase does not grow by itself; upkeep rises');
}

// A season with projects: upkeep paid 10 times, building carries over the summer, books balance
{
  const w2 = previewWorld('infra-season'), c2 = newCareer(w2, w2.clubs.find(x => x.division === 2).id, 'S'), u = userClub(c2);
  u.facilities.training = 2; // a level above 1 so upkeep is due
  while (c2.round < 30) quickRound(c2);
  post(c2.world, u, 'otherIn', 20e6, 'Test funds');
  const long = IF.startProject(c2.world, u, 'stadium', IF.expansionOptions(u)[1]); // 34 weeks from round 30: spans the summer
  while (c2.round < SEASON_END) quickRound(c2);
  const ups = u.tx.filter(t => t.ref?.startsWith('upkeep:1:'));
  check(ups.length === 10 && Math.abs(ups.reduce((t, x) => t + x.a, 0) + IF.facilityUpkeep(u) + IF.stadiumUpkeep(u)) < 20, 'upkeep is paid in ten instalments over the season');
  check(c2.world.clubs.every(cl => cl.fin.cur.upkeep < 0), 'every club pays upkeep on its ground');
  const left = IF.building(u, 'stadium')?.left;
  endSeason(c2);
  check(!long.error && left > 0 && (IF.building(u, 'stadium')?.left ?? 0) === Math.max(0, left - 14), `building continues over the summer (${left} weeks left at the end of the season, ${IF.building(u, 'stadium')?.left ?? 0} after it)`);
  check(audit(c2.world).length === 0, 'every club’s books balance');
}

// Board gift and save upgrade
{
  const bal = me.balance, lv = IF.level(me, 'medical');
  const p = IF.startProject(c.world, me, 'medical', null, true);
  check(!p.error && me.balance === bal && p.to === lv + 1, 'a board-funded upgrade costs the club nothing, but still takes time');
  const old = clone(c); old.version = 9; for (const cl of old.world.clubs) { cl.facilities = { training: cl.facilities.training, academy: cl.facilities.academy }; delete cl.projects; }
  const m = migrate(old);
  check(m.version === SAVE_VERSION && m.world.clubs.every(cl => IF.KEYS.every(k => cl.facilities[k] >= 1)), `a v9 save upgrades to v${SAVE_VERSION} with six facilities`);
}

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
