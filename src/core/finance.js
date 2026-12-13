// Club finances: income and expenditure. Every cash movement is posted through the ledger (ledger.js).
import { post, noteCrowd } from './ledger.js';
import { gateMoney } from './matchday.js';
export const TICKET = [38, 29, 23, 19], SPONSOR = [110000, 58000, 42000, 39000], PRIZE_TOP = [15e6, 2e6, 7e5, 3e5];

/** Weekly wage bill. Loanees cost their agreed share; players out on loan cost the remainder. */
export function weeklyWages(club, players) {
  let t = 0;
  for (const id of club.squad) { const p = players[id]; if (p) t += p.wage * (p.loan ? p.loan.share : 1); }
  for (const id of club.loanedOut || []) { const p = players[id]; if (p?.loan) t += p.wage * (1 - p.loan.share); }
  return Math.round(t);
}

/**
 * Per-round finances: the home gate (if any), the weekly sponsorship payment and the weekly wage bill.
 * `gate` is the crowd from matchday.js ({ att, price }) for a home game, else null. Returns what was posted.
 */
export function roundFinance(world, club, players, gate, opp = '') {
  const sponsor = SPONSOR[club.division];
  const wages = weeklyWages(club, players);
  const { season: s, round: r } = world.clock || { season: 0, round: 0 };
  const m = gate ? postGate(world, club, gate, opp, `${s}:${r}`, '') : null;
  post(world, club, 'sponsor', sponsor, 'Weekly sponsorship', `spon:${s}:${r}`);
  post(world, club, 'wages', -wages, 'Weekly wages', `wage:${s}:${r}`);
  return { gate: m ? m.tickets : 0, extras: m ? m.extras : 0, ops: m ? m.ops : 0, sponsor, wages, attendance: gate ? gate.att : 0, price: gate?.price ?? null };
}

/** Post a home crowd's money: tickets, food/drink/shop and the matchday costs. `tag` makes the refs unique. */
export function postGate(world, club, gate, opp, tag, label) {
  const m = gateMoney(club, gate.att, gate.price), n = gate.att.toLocaleString('en-GB'), v = opp ? ` v ${opp}` : '', p = label ? `${label} ` : '';
  post(world, club, 'gate', m.tickets, `${p}crowd of ${n}${v} at \u00a3${gate.price}`.replace(/^c/, 'C'), `${label ? 'cup' : ''}gate:${tag}`);
  post(world, club, 'extras', m.extras, `Food, drink & shop${v}`, `${label ? 'cup' : ''}extra:${tag}`);
  post(world, club, 'ops', -m.ops, `Matchday costs${v}`, `${label ? 'cup' : ''}ops:${tag}`);
  noteCrowd(world, club, gate.att, m.tickets, label ? `${opp} (${label})` : opp);
  return m;
}

export function prizeMoney(division, pos) { return Math.round(PRIZE_TOP[division] * (1 - (pos - 1) / 25) / 1e4) * 1e4; }

export const INVEST = {
  stadium: { label: 'Stadium capacity', cost: lvl => 2.5e6 * lvl, effect: '+15% capacity, more matchday income' },
  training: { label: 'Training facilities', cost: lvl => 1.5e6 * lvl * lvl, effect: 'Faster player development' },
  academy: { label: 'Youth academy', cost: lvl => 1.2e6 * lvl * lvl, effect: 'Better academy prospects' },
};
