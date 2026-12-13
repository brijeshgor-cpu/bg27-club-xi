// Club finances: simple income and expenditure. Every cash movement is posted through the ledger (ledger.js).
import { post, noteCrowd } from './ledger.js';
export const TICKET = [38, 29, 23, 19], SPONSOR = [110000, 58000, 42000, 39000], PRIZE_TOP = [15e6, 2e6, 7e5, 3e5];

/** Weekly wage bill. Loanees cost their agreed share; players out on loan cost the remainder. */
export function weeklyWages(club, players) {
  let t = 0;
  for (const id of club.squad) { const p = players[id]; if (p) t += p.wage * (p.loan ? p.loan.share : 1); }
  for (const id of club.loanedOut || []) { const p = players[id]; if (p?.loan) t += p.wage * (1 - p.loan.share); }
  return Math.round(t);
}

/** Per-round finances: a home gate, the weekly sponsorship payment and the weekly wage bill. Returns what was posted. */
export function roundFinance(world, club, players, homeGame, posRatio, rng, opp = '') {
  const att = homeGame ? Math.round(club.capacity * Math.min(1, 0.62 + 0.3 * (1 - posRatio) + rng.range(-0.05, 0.08))) : 0;
  const gate = att * TICKET[club.division];
  const sponsor = SPONSOR[club.division];
  const wages = weeklyWages(club, players);
  const { season: s, round: r } = world.clock || { season: 0, round: 0 };
  if (gate) { post(world, club, 'gate', gate, `Home crowd of ${att.toLocaleString('en-GB')}${opp ? ` v ${opp}` : ''}`, `gate:${s}:${r}`); noteCrowd(world, club, att, gate, opp); }
  post(world, club, 'sponsor', sponsor, 'Weekly sponsorship', `spon:${s}:${r}`);
  post(world, club, 'wages', -wages, 'Weekly wages', `wage:${s}:${r}`);
  return { gate, sponsor, wages, attendance: att };
}

export function prizeMoney(division, pos) { return Math.round(PRIZE_TOP[division] * (1 - (pos - 1) / 25) / 1e4) * 1e4; }

export const INVEST = {
  stadium: { label: 'Stadium capacity', cost: lvl => 2.5e6 * lvl, effect: '+15% capacity, more matchday income' },
  training: { label: 'Training facilities', cost: lvl => 1.5e6 * lvl * lvl, effect: 'Faster player development' },
  academy: { label: 'Youth academy', cost: lvl => 1.2e6 * lvl * lvl, effect: 'Better academy prospects' },
};
