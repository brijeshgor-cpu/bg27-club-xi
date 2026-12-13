// National Cup: a knockout for all 80 clubs. League Two and the bottom 12 of League One
// play a qualifying round; the 16 winners join the other 48 clubs in the first round.
// Ties are single matches (penalties if level), drawn at random; the semi-finals and final are at a neutral venue.
import { post } from './ledger.js';

export const CUP_NAME = 'National Cup';
export const CUP_ROUNDS = [
  { key: 'Q', name: 'Qualifying round', at: 3, prize: 25e3 },
  { key: 'R1', name: 'First round', at: 7, prize: 5e4 },
  { key: 'R2', name: 'Second round', at: 12, prize: 9e4 },
  { key: 'R3', name: 'Third round', at: 17, prize: 18e4 },
  { key: 'QF', name: 'Quarter-final', at: 23, prize: 4e5 },
  { key: 'SF', name: 'Semi-final', at: 29, prize: 1e6, neutral: true },
  { key: 'F', name: 'Final', at: 37, prize: 2.5e6, neutral: true, runnerUp: 1.2e6 },
];

/**
 * Build a season's cup. `order` maps division -> club ids ranked best first
 * (last season's finish where known). Returns the cup state with the qualifying draw made.
 */
export function createCup(season, order, rng) {
  const l1 = order[2], qual = [...order[3], ...l1.slice(8)], byes = [...order[0], ...order[1], ...l1.slice(0, 8)];
  const cup = { season, stage: 0, rounds: CUP_ROUNDS.map(() => ({ ties: [], played: false })), byes, exit: {} };
  cup.rounds[0].ties = draw(qual, rng, CUP_ROUNDS[0]);
  return cup;
}

export function draw(ids, rng, round) {
  const pool = rng.shuffle([...ids]), ties = [];
  for (let i = 0; i + 1 < pool.length; i += 2) ties.push({ h: pool[i], a: pool[i + 1], neutral: !!round.neutral });
  return ties;
}

export const tieWinner = f => (f.hg == null ? null : f.hg > f.ag ? f.h : f.ag > f.hg ? f.a : f.pens && f.pens[0] > f.pens[1] ? f.h : f.a);

/** Is a cup round due before the league round `round`? */
export const cupPending = (c) => !!c.cup && c.cup.season === c.season && c.cup.stage < CUP_ROUNDS.length && CUP_ROUNDS[c.cup.stage].at === c.round && !c.cup.rounds[c.cup.stage].played;
export const userTie = (c) => (cupPending(c) ? c.cup.rounds[c.cup.stage].ties.find(f => f.h === c.userClubId || f.a === c.userClubId) || null : null);
export const roundName = i => CUP_ROUNDS[i].name;

/** After a round is played: pay prize money, record exits, draw the next round. Returns news. */
export function advanceCup(c, rng, clubById) {
  const cup = c.cup, i = cup.stage, R = CUP_ROUNDS[i], ties = cup.rounds[i].ties, news = [];
  cup.rounds[i].played = true;
  const winners = [];
  for (const f of ties) {
    const w = tieWinner(f), l = w === f.h ? f.a : f.h;
    winners.push(w); cup.exit[l] = i;
    const wc = clubById(w); post(c.world, wc, 'cup', R.prize, `${CUP_NAME}: through the ${R.name.toLowerCase()}`, `cup:${c.season}:${i}`); wc.budget += Math.round(R.prize * 0.5);
    if (R.runnerUp) { const lc = clubById(l); post(c.world, lc, 'cup', R.runnerUp, `${CUP_NAME}: runners-up`, `cupru:${c.season}`); lc.budget += Math.round(R.runnerUp * 0.5); }
  }
  cup.stage++;
  if (cup.stage === CUP_ROUNDS.length) { cup.winner = winners[0]; cup.exit[winners[0]] = CUP_ROUNDS.length; return news; }
  const entrants = cup.stage === 1 ? [...winners, ...cup.byes] : winners;
  cup.rounds[cup.stage].ties = draw(entrants, rng, CUP_ROUNDS[cup.stage]);
  const mine = cup.rounds[cup.stage].ties.find(f => f.h === c.userClubId || f.a === c.userClubId);
  if (mine) {
    const home = mine.h === c.userClubId, opp = clubById(home ? mine.a : mine.h);
    news.push(`${CUP_NAME} ${CUP_ROUNDS[cup.stage].name.toLowerCase()} draw: ${mine.neutral ? 'v' : home ? 'home to' : 'away at'} ${opp.name}${mine.neutral ? ' at a neutral venue' : ''}.`);
  }
  return news;
}

/** How far a club went: 'Winners', 'Runners-up', a round name, or null if the cup is still alive for them. */
export function cupFinish(cup, id) {
  if (!cup) return null;
  if (cup.winner === id) return 'Winners';
  const e = cup.exit[id];
  if (e == null) return null;
  return e === CUP_ROUNDS.length - 1 ? 'Runners-up' : CUP_ROUNDS[e].name;
}
