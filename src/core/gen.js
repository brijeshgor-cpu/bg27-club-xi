// Procedural generation of the football world (seeded).
import { stream } from './rng.js';
import { FIRST, LAST, TOWN_A, TOWN_B, CLUB_SUFFIX, REAL_TOWNS, REAL_SUFFIX } from './names.js';
import { overall, marketValue, weeklyWage, ROLE_WEIGHTS, setRatingShift } from './player.js';

export const DIVISIONS = ['Premier Division', 'Championship', 'League One', 'League Two'];
const DIV_BASE = [72, 64.5, 59, 54], DIV_SPREAD = [5.4, 1.6, 2.6, 1.0], DIV_NOISE = [1.2, 0.7, 1.0, 0.6]; // calibrated to real points-per-game spread (docs/ENGINE.md)
const SQUAD_MIX = { GK: 3, CB: 4, FB: 4, DM: 2, CM: 4, AM: 2, WG: 3, ST: 3 };
// Typical attribute shape per position (offsets from the target level).
const SHAPE = {
  CB: { att: -22, def: 8, pas: -6, pac: -3, sta: 0 },
  FB: { att: -12, def: 3, pas: -3, pac: 4, sta: 3 },
  DM: { att: -16, def: 5, pas: 2, pac: -6, sta: 3 },
  CM: { att: -5, def: -5, pas: 5, pac: -4, sta: 3 },
  AM: { att: 4, def: -24, pas: 4, pac: 0, sta: -4 },
  WG: { att: 2, def: -24, pas: -2, pac: 6, sta: -2 },
  ST: { att: 6, def: -30, pas: -8, pac: 2, sta: -6 },
};
const clamp = v => Math.max(1, Math.min(99, Math.round(v)));

export function makeAttributes(rng, pos, target) {
  if (pos === 'GK') {
    const out = { att: clamp(rng.normal(25, 6)), def: clamp(rng.normal(35, 6)), pas: clamp(rng.normal(target - 18, 6)), pac: clamp(rng.normal(target - 20, 7)), sta: clamp(rng.normal(target - 10, 6)) };
    return { attr: out, gk: clamp(target + rng.normal(0, 1)) };
  }
  const sh = SHAPE[pos], a = {};
  for (const k of ['att', 'def', 'pas', 'pac', 'sta']) a[k] = target + sh[k] + rng.normal(0, 6);
  for (let it = 0; it < 3; it++) {
    const w = ROLE_WEIGHTS[pos];
    const o = a.att * w.att + a.def * w.def + a.pas * w.pas + a.pac * w.pac + a.sta * w.sta;
    for (const k in a) a[k] = Math.max(1, Math.min(99, a[k] + (target - o)));
  }
  for (const k in a) a[k] = clamp(a[k]);
  return { attr: a, gk: clamp(rng.normal(12, 4)) };
}

let pidCounter = 0;
export function makePlayer(rng, { pos, target, age, season, clubId, academy = false }) {
  const { attr, gk } = makeAttributes(rng, pos, target);
  const p = {
    id: `p${++pidCounter}`, name: `${rng.pick(FIRST)} ${rng.pick(LAST)}`, pos, age, attr, gk, clubId,
    fitness: 100, morale: 65 + Math.round(rng.normal(0, 6)), form: 6.6, injury: 0, suspended: 0, yellows: 0,
    contract: season + rng.int(1, 4), apps: 0, goals: 0, assists: 0, ratingSum: 0, ratingN: 0, listed: false, academy,
  };
  p.ovr = overall(p);
  const youth = Math.max(0, 24 - age);
  p.potential = Math.min(94, Math.max(p.ovr, Math.round(p.ovr + youth * rng.range(0.6, 2.6) + rng.normal(0, 2))));
  p.value = marketValue(p); p.wage = weeklyWage(p);
  return p;
}

export function clubName(rng, used) {
  for (let i = 0; i < 200; i++) {
    const town = rng.pick(TOWN_A) + rng.pick(TOWN_B);
    const name = `${town} ${rng.pick(CLUB_SUFFIX)}`;
    if (!used.has(town)) { used.add(town); return { name, town }; }
  }
  return { name: `Club ${used.size}`, town: `Club ${used.size}` };
}

/**
 * Club names for a world: real towns from each division with an invented second word, from their own seeded
 * stream. Which 20 of the 24 towns appear, and which club is strongest, changes with the seed.
 */
export function realClubNames(seed) {
  const rng = stream(seed, 'club-names'), taken = new Set();
  return REAL_TOWNS.map(list => {
    const pick = [...list];
    for (let i = pick.length - 1; i > 0; i--) { const j = rng.int(0, i); [pick[i], pick[j]] = [pick[j], pick[i]]; }
    return pick.slice(0, 20).map(({ town, avoid }) => {
      const ok = REAL_SUFFIX.filter(([sfx]) => !avoid.includes(sfx) && !taken.has(`${town} ${sfx}`));
      const name = `${town} ${rng.weighted(ok, ([, w]) => w)[0]}`;
      taken.add(name);
      return { name, town };
    });
  });
}

export function generateWorld(seed) {
  const rng = stream(seed, 'world');
  pidCounter = 0; setRatingShift(0); // a new world prices players on its own level
  const used = new Set(), clubs = [], players = {};
  const badges = ['shield', 'round', 'crest', 'diamond', 'hex'], patterns = ['plain', 'stripe', 'half', 'band', 'chevron'], tones = ['#111111', '#E60023', '#8E8E93', '#111111'];
  const biases = ['balanced', 'balanced', 'attack', 'defend', 'press'], real = realClubNames(seed);
  DIVISIONS.forEach((div, d) => {
    for (let i = 0; i < 20; i++) {
      clubName(rng, used); // still drawn, so players and strengths for a seed are as before
      const { name, town } = real[d][i];
      const strength = DIV_BASE[d] + DIV_SPREAD[d] * (1 - (2 * i) / 19) + rng.normal(0, DIV_NOISE[d]);
      const club = {
        id: `c${clubs.length + 1}`, name, short: town.slice(0, 3).toUpperCase(), division: d, strength,
        badge: { shape: rng.pick(badges), pattern: rng.pick(patterns), tone: rng.pick(tones) },
        ai: { bias: rng.pick(biases), formation: rng.pick(['4-3-3', '4-4-2', '4-2-3-1', '3-5-2', '4-5-1', '5-3-2']) },
        balance: Math.round(Math.pow(1.6, 3 - d) * 4e6 * rng.range(0.7, 1.3) / 1e5) * 1e5,
        capacity: Math.round([40000, 19000, 11000, 6500][d] * rng.range(0.7, 1.3) / 500) * 500,
        facilities: { training: 1, academy: 1 }, squad: [], history: [],
      };
      club.budget = Math.round(club.balance * 0.4 / 1e5) * 1e5;
      for (const [pos, n] of Object.entries(SQUAD_MIX)) {
        for (let k = 0; k < n; k++) {
          const age = Math.max(17, Math.min(35, Math.round(rng.normal(26, 4.3))));
          let target = strength + rng.normal(0, 3.5) - (k >= Math.ceil(n / 2) ? 3 : 0);
          if (age < 22) target -= (22 - age) * 2.2;
          if (age > 31) target -= (age - 31) * 1.2;
          const p = makePlayer(rng, { pos, target, age, season: 1, clubId: club.id });
          players[p.id] = p; club.squad.push(p.id);
        }
      }
      clubs.push(club);
    }
  });
  // Free agents for the market.
  const freeAgents = [];
  for (let i = 0; i < 40; i++) {
    const pos = rng.pick(Object.keys(SQUAD_MIX)), age = rng.int(19, 33);
    const p = makePlayer(rng, { pos, target: rng.range(48, 64), age, season: 1, clubId: null });
    players[p.id] = p; freeAgents.push(p.id);
  }
  return { seed, clubs, players, freeAgents, pidCounter };
}
export const setPidCounter = n => { pidCounter = n; };
