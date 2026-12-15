// Club events (Phase D): frequency, every choice has a cost, the deadline default, promises, facilities, saves.
import { previewWorld, newCareer, quickRound, SEASON_END, endSeason, squad, userClub, SAVE_VERSION } from '../src/core/career.js';
import { EVENTS, eventState, raise, chooseEvent, eventsRound, seasonEvents, DEADLINE } from '../src/core/events.js';
import { squadRoles } from '../src/core/reports.js';
import { benefit } from '../src/core/infra.js';
import { migrate } from '../src/core/save.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const SEASONS = +(process.argv[2] || 2);
const start = seed => { const w = previewWorld(seed); return newCareer(w, w.clubs.filter(x => x.division === 3)[4].id, 'T'); };

// 1. Frequency: 8–10 a season on average, never two at once, mostly answered by the assistant here.
{
  const per = [], keys = new Set();
  for (const seed of ['ev-a', 'ev-b', 'ev-c']) {
    const c = start(seed);
    for (let s = 0; s < SEASONS; s++) {
      while (c.round < SEASON_END) { if (c.sacked) break; quickRound(c); }
      if (c.sacked) break;
      const ev = seasonEvents(c); per.push(ev.length); ev.forEach(e => keys.add(e.key));
      endSeason(c);
    }
  }
  const mean = per.reduce((t, v) => t + v, 0) / per.length;
  console.log(`  events a season: ${per.join(', ')} (mean ${mean.toFixed(1)}); kinds seen: ${[...keys].join(', ')}`);
  check(mean >= 7 && mean <= 11, `about 8–10 events a season (mean ${mean.toFixed(1)})`);
  check(Math.min(...per) >= 4 && Math.max(...per) <= 14, 'no season is empty or flooded');
  check(keys.size >= 6, `variety: ${keys.size} kinds of event in ${per.length} seasons`);
}

// 2. Every choice: an effect, and every choice that does something also costs something.
const metrics = c => {
  const cl = userClub(c), sq = squad(c);
  return { board: c.board.confidence, cash: cl.balance, morale: sq.reduce((t, p) => t + p.morale, 0), fans: cl.supp?.sat ?? 0, fanbase: cl.supp?.fans ?? 0,
    wages: -sq.reduce((t, p) => t + p.wage, 0), talent: sq.reduce((t, p) => t + p.ovr, 0), target: c.board.objective.target, price: cl.supp?.price ?? 0, budget: cl.budget, wageBudget: cl.wageBudget || 0,
    fitness: sq.reduce((t, p) => t + p.fitness, 0), loanTalks: -(c.talks || []).filter(t => t.kind === 'loanOut' && !t.done).length, staff: cl.facDip ? -1 : 0, debt: -(cl.debt?.bal || 0), avail: -sq.filter(p => p.suspended).length };
};
const PREP = {
  transferRequest: c => { c.round = 2; const p = [...squad(c)].sort((a, b) => b.ovr - a.ovr)[0]; p.morale = 30; },
  playingTime: c => { c.round = 2; const roles = squadRoles(squad(c), c.tactics.formation), p = squad(c).find(q => roles[q.id] === 'Rotation'); p.benched = 4; p.morale = 50; },
  payRise: c => { const p = [...squad(c)].sort((a, b) => b.ovr - a.ovr)[0]; p.ratingN = 8; p.ratingSum = 8 * 7.3; p.wage = Math.round(p.wage * 0.7); p.contract = c.season + 2; p.morale = 60; },
  discipline: () => {},
  dressingRoom: c => { for (let i = 0; i < 4; i++) c.results.push({ season: c.season, round: i, r: i ? 'L' : 'D', gf: 0, ga: 1 }); },
  takeover: c => { c.season = 3; c.round = 10; },
  ownerOffer: c => { c.round = 6; c.board.confidence = 65; },
  costCuts: c => { userClub(c).balance = -5e5; },
  fanProtest: c => { userClub(c).supp.sat = 30; },
  sponsor: () => {}, community: () => {}, press: () => {},
  staffPoach: c => { userClub(c).facilities.training = 3; },
};
const NOTHING = new Set(['neutral', 'decline', 'skip', 'calm']);
{
  const base = start('ev-choices');
  for (let r = 0; r < 3; r++) quickRound(base); // a few rounds in: budgets, talks and books are live
  const snap = JSON.stringify(base);
  for (const [key, E] of Object.entries(EVENTS)) {
    const variants = key === 'takeover' ? [true, false] : [null];
    for (const rich of variants) {
      const c0 = JSON.parse(snap); PREP[key](c0); eventState(c0).pending = null;
      const rng = rich == null ? undefined : { chance: () => !rich, pick: a => a[0], next: () => 0.5, int: a => a, range: a => a };
      const ev = raise(c0, key, rng);
      if (!ev?.options?.length) { check(false, `${key}: could not be raised`); continue; }
      const evSnap = JSON.stringify(c0), rows = [];
      for (const o of ev.options) {
        const c = JSON.parse(evSnap), m0 = new Map(squad(c).map(p => [p.id, p.morale])), before = metrics(c), r = chooseEvent(c, o.k), after = metrics(c);
        after.hurt = -squad(c).filter(p => p.morale <= (m0.get(p.id) ?? 99) - 3).length; before.hurt = 0; // anyone made clearly unhappier
        const d = Object.fromEntries(Object.keys(before).map(k => [k, after[k] - before[k]]));
        const up = Object.entries(d).filter(([, v]) => v > 1e-9).map(([k]) => k), down = Object.entries(d).filter(([, v]) => v < -1e-9).map(([k]) => k);
        rows.push({ k: o.k, up, down, ok: r.ok, d: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, +v.toFixed(2)])) });
      }
      const label = `${key}${rich == null ? '' : rich ? ' (rich owner)' : ' (cost-cutter)'}`;
      console.log(`  ${label}: ${rows.map(x => `${x.k} [+${x.up.join(',') || '–'} / −${x.down.join(',') || '–'}]`).join('  ')}`);
      check(rows.every(x => x.ok), `${label}: every choice can be taken`);
      // Deferred costs: a promise costs only if it is broken (checked below); a team meeting with a leader in the room is
      // the payoff for having signed one.
      const LATER = { promise: 'broken later', meeting: ev.data.leader && 'needs a leader' };
      check(rows.every(x => NOTHING.has(x.k) || x.down.length > 0 || LATER[x.k]), `${label}: every choice that does something has a cost${rows.some(x => LATER[x.k] && !x.down.length) ? ` (${rows.filter(x => LATER[x.k] && !x.down.length).map(x => `${x.k}: ${LATER[x.k]}`).join(', ')})` : ''}`);
      check(rows.every(x => !NOTHING.has(x.k) || (!x.up.length && !x.down.length)), `${label}: the do-nothing choice changes nothing`);
      check(new Set(rows.map(x => JSON.stringify(x.d))).size === rows.length, `${label}: the choices differ`);
      if (key === 'takeover') {
        const c = JSON.parse(snap); PREP.takeover(c); const before = metrics(c); raise(c, key, rng); const after = metrics(c);
        check(rich ? after.cash > before.cash && after.target < before.target : after.budget === 0 && after.talent < before.talent, `${label}: the takeover itself is imposed (${rich ? 'money in, higher objective' : 'top earner sold, no budget'})`);
      }
    }
  }
}

// 3. The deadline: unanswered, the assistant takes the cautious choice after DEADLINE rounds.
{
  const c = start('ev-deadline');
  for (let r = 0; r < 4; r++) quickRound(c);
  eventState(c).pending = null; const ev = raise(c, 'sponsor');
  for (let r = 0; r <= DEADLINE; r++) quickRound(c); // raised before round 4 is played: closes when round 4 + DEADLINE is played
  const log = eventState(c).log.find(e => e.id === ev.id);
  check(!eventState(c).pending || eventState(c).pending.id !== ev.id, 'an unanswered event closes at the deadline');
  check(log?.auto && log.choice.startsWith('Turn it down'), `the assistant takes the cautious choice (${log?.choice})`);
  check(chooseEvent(c, 'take').error || eventState(c).pending, 'an event cannot be answered twice');
}

// 4. Promises of starts: kept lifts the player, broken costs him and the board.
{
  for (const keep of [true, false]) {
    const c = start('ev-promise'); c.round = 2;
    PREP.playingTime(c); const ev = raise(c, 'playingTime'), p = c.world.players[ev.data.pid];
    chooseEvent(c, 'promise'); const m0 = p.morale, b0 = c.board.confidence;
    for (let i = 0; i < 6; i++) { c.round = 3 + i; eventsRound(c, { played: true, mins: keep ? { [p.id]: 90 } : {}, started: new Set(keep ? [p.id] : []) }); eventState(c).pending = null; }
    const pr = eventState(c).promises.find(x => x.pid === p.id);
    check(pr?.done === (keep ? 'kept' : 'broken'), `promise ${keep ? 'kept' : 'broken'} is recognised (${pr?.done})`);
    check(keep ? p.morale > m0 - 1 : p.morale < m0 - 10 && c.board.confidence < b0, keep ? 'a kept promise pleases the player' : 'a broken promise costs the player and the board');
  }
}

// 5. Losing a member of staff costs a facility level for half a season.
{
  const c = start('ev-staff'), cl = userClub(c); cl.facilities.training = 3;
  const b0 = benefit(cl, 'training'); cl.facDip = { k: 'training', rounds: 2 };
  check(benefit(cl, 'training') < b0 && benefit(cl, 'scouting') === benefit({ ...cl, facDip: null }, 'scouting'), 'a lost coach lowers that facility only');
  c.round = 5; eventsRound(c, {}); eventsRound(c, {});
  check(!cl.facDip, 'the dip wears off');
}

// 6. Saves: v11 upgrades to v12 with no events; a waiting event survives a save round trip.
{
  const c = start('ev-save'); raise(c, 'press');
  const back = migrate(JSON.parse(JSON.stringify(c)));
  check(back.version === SAVE_VERSION && back.events?.pending?.key === 'press', 'a waiting event survives saving');
  const old = JSON.parse(JSON.stringify(c)); old.version = 11; delete old.events;
  const up = migrate(old);
  check(up.version === SAVE_VERSION && !eventState(up).pending, 'a v11 save upgrades with no events waiting');
}

console.log(fails ? `${fails} FAILED` : 'All event checks passed');
process.exit(fails ? 1 : 0);
