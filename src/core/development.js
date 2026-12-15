import { BENEFIT } from './infra.js';
// Player development: training, ageing, retirement and academy intake.
import { overall, marketValue, weeklyWage, ratingShift } from './player.js';
import { makePlayer } from './gen.js';

export const TRAINING = {
  Attack: { attr: ['att'], desc: 'Improves attacking development' },
  Defence: { attr: ['def'], desc: 'Improves defensive development' },
  Passing: { attr: ['pas'], desc: 'Improves midfield development' },
  Fitness: { attr: ['sta'], desc: 'Improves stamina over time' },
  Finishing: { attr: [], ex: ['fin', 'com'], desc: 'Sharper finishing and composure in front of goal' },
  Tactics: { attr: [], desc: 'Learns your formation and style faster; new signings settle quicker' },
  Recovery: { attr: [], desc: 'Restores additional fitness' },
  Bonding: { attr: [], desc: 'Improves morale and chemistry' },
};
export const INTENSITY = { Low: { grow: 0.5, tire: 0, injury: 0.5 }, Medium: { grow: 1, tire: 2, injury: 1 }, High: { grow: 1.6, tire: 4.5, injury: 1.8 } };

export const ageGrowth = a => (a <= 20 ? 1.5 : a <= 23 ? 1.15 : a <= 27 ? 0.6 : a <= 30 ? 0.25 : 0.05);
// Phase C: ratings are measured against the world. When the world's level (career.js indexWorld) has risen since it
// began, the bar for every rating point is higher, so summer development slows by the same measure: 30% slower for
// each point of rise, at most half. New players (signings, intakes) are made at fixed levels and anchor the world.
// Better facilities still put a club ahead of its rivals, but no longer lift the whole world (docs/FINANCE.md 10).
export const worldDamp = () => Math.max(0.5, 1 - 0.3 * Math.max(0, ratingShift()));
export const refresh = p => { p.ovr = overall(p); p.value = marketValue(p); p.wage ||= weeklyWage(p); }; // wages change only when a contract is signed

/** Apply one round of training to the user's squad. Returns notable changes. */
export function trainRound(players, training, facilities, minutesById, rng, log = []) {
  const I = INTENSITY[training.intensity], T = TRAINING[training.focus], notes = [];
  for (const p of players) {
    // Fitness effects
    if (training.focus === 'Recovery') p.fitness = Math.min(100, p.fitness + 6);
    else p.fitness = Math.max(30, Math.round(p.fitness - I.tire * (minutesById[p.id] ? 0.6 : 1)));
    if (training.focus === 'Bonding') p.morale = Math.min(95, Math.round(p.morale + 2.5));
    if (!p.injury && rng.chance(0.004 * I.injury * (p.fitness < 75 ? 1.6 : 1) * (1 - 0.6 * BENEFIT[(facilities.medical || 1) - 1]))) { p.injury = rng.int(1, 3); notes.push(`${p.name} picked up a knock in training (${p.injury} match${p.injury > 1 ? 'es' : ''}).`); }
    // Development
    if (T.ex && p.pos !== 'GK') {
      // Finishing work: the hidden attributes behind shooting. Capped, and young players learn fastest.
      const play = minutesById[p.id] ? 1 : 0.7, fac = 1 + BENEFIT[(facilities.training || 1) - 1], k = rng.pick(T.ex);
      p.exb ||= {};
      if ((p.exb[k] || 0) < 8 && rng.chance(0.07 * I.grow * Math.max(0.3, ageGrowth(p.age)) * play * fac)) { p.exb[k] = (p.exb[k] || 0) + 1; log.push({ id: p.id, attr: k }); }
      continue;
    }
    if (p.ovr >= p.potential || !T.attr.length || p.pos === 'GK' && training.focus !== 'Fitness') {
      if (p.pos === 'GK' && p.ovr < p.potential && rng.chance(0.05 * I.grow * ageGrowth(p.age))) { p.gk = Math.min(99, p.gk + 1); refresh(p); log.push({ id: p.id, attr: 'gk' }); }
      continue;
    }
    const play = minutesById[p.id] ? 1 : 0.7, fac = 1 + BENEFIT[(facilities.training || 1) - 1];
    if (rng.chance(0.07 * I.grow * ageGrowth(p.age) * play * fac)) {
      const k = rng.pick(T.attr); const before = p.ovr;
      p.attr[k] = Math.min(99, p.attr[k] + 1); refresh(p); log.push({ id: p.id, attr: k });
      if (p.ovr > before && p.age <= 21 && rng.chance(0.3)) notes.push(`${p.name} is improving quickly in training (OVR ${p.ovr}).`);
    }
  }
  return notes;
}

/** End-of-season ageing for all players. Returns { retired: [ids] }. */
export function seasonAgeing(world, season, rng, userClubId, premium = new Map()) { // premium: AI club id → wage factor (strategy.js reserveOf)
  const retired = [], damp = worldDamp();
  for (const p of Object.values(world.players)) {
    if (p.retired) continue;
    p.age++;
    const club = world.clubs.find(c => c.id === p.clubId);
    const fac = club ? 1 + 0.8 * BENEFIT[(club.facilities.training || 1) - 1] : 1;
    const playF = Math.min(1.3, 0.55 + (p.apps || 0) / 40);
    let delta = 0;
    if (p.age <= 29 && p.ovr < p.potential) delta = Math.min(p.potential - p.ovr, Math.round((p.potential - p.ovr) * 0.36 * ageGrowth(p.age - 1) * playF * fac * damp * (p.clubId === userClubId ? 0.75 : 1) + rng.normal(0, 1)));
    if (p.age >= 31) delta = -Math.max(0, Math.round(rng.range(0, 1.6) * (p.age - 29)));
    applyDelta(p, delta, rng);
    if (p.age >= 33 && rng.chance(0.25 + (p.age - 33) * 0.22) || p.age >= 38) { p.retired = true; retired.push(p.id); }
    p.apps = 0; p.goals = 0; p.assists = 0; p.ratingSum = 0; p.ratingN = 0; p.yellows = 0;
    p.fitness = 100; p.injury = 0; p.suspended = 0; p.form = 6.6;
    if (!p.retired && p.contract <= season && p.clubId !== userClubId) { p.contract = season + rng.int(1, 3); p.wage = Math.round(weeklyWage(p) * (premium.get(p.clubId) || 1) / 100) * 100; } // AI clubs and free agents renew automatically
  }
  return { retired };
}

function applyDelta(p, delta, rng) {
  if (!delta) return refresh(p);
  if (p.pos === 'GK') { p.gk = Math.max(20, Math.min(99, p.gk + delta)); p.attr.pac = Math.max(10, p.attr.pac + Math.min(0, delta)); return refresh(p); }
  const keys = delta > 0 ? ['att', 'def', 'pas', 'pac', 'sta'] : ['pac', 'sta', 'pac', 'att', 'def'];
  for (let i = 0; i < Math.abs(delta) * 2; i++) {
    const k = rng.pick(keys);
    p.attr[k] = Math.max(5, Math.min(99, p.attr[k] + Math.sign(delta)));
  }
  refresh(p);
}

/** Generate academy prospects for a club. */
export function academyIntake(club, season, rng, n = 3) {
  const lvl = club.facilities.academy, out = [];
  for (let i = 0; i < n; i++) {
    const pos = rng.pick(['GK', 'CB', 'CB', 'FB', 'DM', 'CM', 'CM', 'AM', 'WG', 'ST', 'ST']);
    const base = [62, 55, 50, 46][club.division] - 10 + lvl * 2;
    const p = makePlayer(rng, { pos, target: base + rng.normal(0, 4), age: rng.int(16, 18), season, clubId: club.id, academy: true });
    p.potential = Math.min(92, Math.max(p.ovr + 8, Math.round(p.ovr + rng.range(10, 24) + lvl * 2)));
    p.contract = season + 3; p.wage = Math.round(p.wage * 0.5 / 100) * 100;
    out.push(p);
  }
  return out;
}
