// Infrastructure (finance F4): the stadium and six club facilities.
//
// Facilities (levels 1-5): training, youth academy, medical, scouting, commercial, hospitality. Each upgrade costs
// more than the last, takes weeks to build, adds a yearly upkeep, and gives less than the one before (diminishing
// returns, BENEFIT below). The effects plug into existing mechanics:
//   training     player development (training.js/development.js) and tactical learning
//   academy      the quality of each summer's academy intake (development.js, as before)
//   medical      faster recovery from injury, fewer training knocks (your club)
//   scouting     more scouting points, a higher cap and narrower potential estimates (your club)
//   commercial   commercial deal values and shop spending, against the usual level for the division
//   hospitality  food, drink and premium spending per head, against the usual level for the division
// AI clubs keep level 1 training, academy, medical and scouting (the world's development balance is unchanged) and
// the usual commercial and hospitality level for their division, so those two only pay off above the norm.
//
// Stadium: two expansion options at a time (a small infill of about 20% and the next major size), priced per seat,
// built over weeks with part of the ground closed meanwhile. Every seat costs upkeep each season. An expansion
// does not grow the fanbase: the investment forecast shows whether there is demand to fill it.
import { post } from './ledger.js';
import { typicalGame, TYPICAL_CAP } from './matchday.js';
import { stream } from './rng.js';

export const BENEFIT = [0, 0.15, 0.27, 0.36, 0.42]; // effect at levels 1-5: each step adds less
export const FAC = {
  training: { label: 'Training ground', base: 1.2e6, upkeep: 120000, effect: 'Faster player development and quicker tactical learning' },
  academy: { label: 'Youth academy', base: 1.0e6, upkeep: 100000, effect: 'Better academy prospects each summer' },
  medical: { label: 'Medical centre', base: 0.8e6, upkeep: 80000, effect: 'Faster injury recovery, fewer training knocks' },
  scouting: { label: 'Scouting network', base: 0.5e6, upkeep: 60000, effect: 'More scouting reports and sharper potential estimates' },
  commercial: { label: 'Commercial operation', base: 0.9e6, upkeep: 70000, effect: 'Bigger sponsorship deals and shop sales' },
  hospitality: { label: 'Hospitality', base: 1.1e6, upkeep: 90000, effect: 'More spending per head on matchdays' },
};
export const KEYS = Object.keys(FAC);
const TYP = { commercial: [3, 2, 1, 1], hospitality: [3, 2, 1, 1] }; // the usual level in each division
export const SEAT_UPKEEP = [12, 8, 6, 5]; // £ per seat per season: maintenance, insurance, safety
const UPKEEP_EVERY = 4, LEAGUE = 38, SUMMER_WEEKS = 14;

export const level = (club, k) => club.facilities?.[k] || (TYP[k] ? TYP[k][club.division] : 1);
export const benefit = (club, k) => BENEFIT[Math.max(1, Math.min(5, level(club, k)) - (club.facDip?.k === k ? 1 : 0)) - 1]; // facDip: staff lost to a rival (events.js)
/** Effect relative to the division's usual level (commercial, hospitality) or to level 1 (the rest). */
export function facMult(club, k, scale = 1) {
  const typ = TYP[k] ? BENEFIT[TYP[k][club.division] - 1] : 0;
  return (1 + scale * benefit(club, k)) / (1 + scale * typ);
}
export const upgradeCost = (club, k) => Math.round(FAC[k].base * Math.pow(level(club, k), 1.6) / 10000) * 10000;
export const upgradeWeeks = (club, k) => 4 + 4 * level(club, k);
export const upkeepOf = (club, k) => FAC[k].upkeep * (level(club, k) - 1);
export const facilityUpkeep = club => KEYS.reduce((t, k) => t + (club.facilities?.[k] ? upkeepOf(club, k) : 0), 0);
export const stadiumUpkeep = club => Math.round(club.capacity * SEAT_UPKEEP[club.division]);

/** A stadium name from the town, unless a naming-rights deal renames it. */
export function stadiumName(club, season) {
  const deal = (club.comm?.deals || []).find(x => x.slot === 'naming' && x.from <= season && x.to >= season);
  if (deal) return `${deal.name} Stadium`;
  if (!club.ground) { const r = stream(club.id, 'ground'); club.ground = `${club.name.replace(/ \S+$/, '')} ${r.pick(['Park', 'Road', 'Lane', 'Ground', 'Meadow', 'Common', 'Stadium', 'Fields'])}`; }
  return club.ground;
}

// ---------- stadium expansion ----------
const TIERS = [3000, 5000, 8000, 12000, 18000, 25000, 40000, 60000];
const PER_SEAT = [300, 375, 500, 750, 1000, 1430, 1670, 3000]; // £ per new seat, by the size reached
const perSeat = cap => PER_SEAT[Math.max(0, TIERS.findIndex(t => t >= cap))] ?? 3000;
const round = (v, to = 100) => Math.round(v / to) * to;

/** Expansion options: a quick infill (+20%) and the next major size. Cost, weeks, seats closed while building. */
export function expansionOptions(club) {
  const cap = club.capacity, out = [];
  const small = round(cap * 1.2), major = TIERS.find(t => t >= cap * 1.4) ?? round(cap * 1.5, 1000);
  out.push({ kind: 'infill', label: 'Corner infill', to: small, add: small - cap, cost: Math.round((small - cap) * perSeat(small) / 1e4) * 1e4, weeks: 16, closed: 0.05 });
  if (major > small) out.push({ kind: 'stand', label: 'New stand', to: major, add: major - cap, cost: Math.round((major - cap) * perSeat(major) * 1.15 / 1e4) * 1e4, weeks: 34, closed: 0.12 });
  return out;
}

/**
 * The investment case for an option: extra yearly matchday money (19 ordinary home games at today's prices, with
 * season tickets as now) less the extra upkeep, the payback in years, and how full the ground would be.
 */
export function expansionCase(c, club, opt, divTable) {
  const now = typicalGame(c, club, club.supp.price, divTable);
  const big = { ...club, capacity: opt.to };
  const then = typicalGame(c, big, club.supp.price, divTable);
  const extraRev = (then.net - now.net) * 19, extraUpkeep = opt.add * SEAT_UPKEEP[club.division], net = extraRev - extraUpkeep;
  return { extraRev, extraUpkeep, net, payback: net > 0 ? opt.cost / net : Infinity, fillNow: now.fill, fillThen: then.fill, unmet: Math.max(0, now.demand - club.capacity) };
}

// ---------- projects ----------
export const projects = club => club.projects || [];
export const building = (club, k) => projects(club).find(p => p.k === k);
/** Usable capacity now: seats closed while a stand is built. */
export const openSeats = club => { const p = building(club, 'stadium'); return p ? Math.round(club.capacity * (1 - p.closed)) : club.capacity; };

/**
 * Start a project (paid in full now unless `free`, e.g. the board's gift). k: a facility key or 'stadium' with an
 * option. Returns the project or a reason it cannot start.
 */
export function startProject(world, club, k, opt = null, free = false) {
  if (building(club, k)) return { error: 'Already being built' };
  let p;
  if (k === 'stadium') { if (!opt) return { error: 'No option' }; p = { k, to: opt.to, left: opt.weeks, weeks: opt.weeks, cost: opt.cost, closed: opt.closed, label: opt.label }; }
  else { if (level(club, k) >= 5) return { error: 'At the top level' }; p = { k, to: level(club, k) + 1, left: upgradeWeeks(club, k), weeks: upgradeWeeks(club, k), cost: upgradeCost(club, k) }; }
  if (!free && club.balance < p.cost) return { error: 'Not enough money in the bank' };
  if (!free) post(world, club, 'invest', -p.cost, k === 'stadium' ? `Stadium: ${p.label.toLowerCase()} to ${p.to.toLocaleString('en-GB')}` : `${FAC[k].label}: level ${p.to}`, null);
  (club.projects ||= []).push(p);
  return p;
}

/** A week (or `weeks`) of building. Returns the projects finished. */
export function buildWeeks(club, weeks = 1) {
  const done = [];
  for (const p of projects(club)) {
    p.left -= weeks;
    if (p.left > 0) continue;
    if (p.k === 'stadium') { club.capacity0 ||= club.capacity; club.capacity = p.to; } else (club.facilities ||= {})[p.k] = p.to;
    done.push(p);
  }
  if (done.length) club.projects = projects(club).filter(p => p.left > 0);
  return done;
}
export const summerBuild = club => buildWeeks(club, SUMMER_WEEKS);

/** Upkeep in ten instalments (every fourth league round): facilities above level 1 and every seat. */
export function upkeepRound(world, club, season, round) {
  if (round >= LEAGUE || round % UPKEEP_EVERY) return 0;
  const n = Math.ceil(LEAGUE / UPKEEP_EVERY), a = (facilityUpkeep(club) + stadiumUpkeep(club)) / n;
  return post(world, club, 'upkeep', -a, `Stadium and facilities upkeep (${round / UPKEEP_EVERY + 1} of ${n})`, `upkeep:${season}:${round}`);
}

/** Facilities for every club (new careers and upgraded saves): AI clubs at their division's usual levels. */
export function initFacilities(world) {
  for (const cl of world.clubs) {
    const f = (cl.facilities ||= {});
    f.training ||= 1; f.academy ||= 1; f.medical ||= 1; f.scouting ||= 1;
    f.commercial ||= TYP.commercial[cl.division]; f.hospitality ||= TYP.hospitality[cl.division];
    stadiumName(cl, 0);
  }
}
export const typicalCap = d => TYPICAL_CAP[d];
