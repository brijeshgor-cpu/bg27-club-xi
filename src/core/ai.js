// AI manager: line-up selection, tactical choice, in-match adjustments. Also used as the user's "assistant".
import { FORMATIONS, FORMATION_NAMES, roleRating, familiarity, conditionMult, formIndex } from './player.js';

import { teamRatings, projectXg } from './tactics.js';

const SLOT_ORDER = ['GK', 'CB', 'FB', 'WB', 'DM', 'WM', 'ST', 'AM', 'WG', 'CM'];
export const available = p => !p.injury && !p.suspended;

/** Score of a player for a slot. `rest` lowers tired players so the AI rotates. */
function slotScore(p, role, rest = true) {
  const base = roleRating(p, role) * familiarity(p.pos, role) * conditionMult(p.fitness, p.morale, formIndex(p));
  return rest && p.fitness < 80 ? base * (0.88 + p.fitness / 700) : base;
}

/** Greedy best XI for a formation. Returns { xi: ids by slot, subs: ids, score }. */
export function bestXI(players, formation, opts = {}) {
  const pool = players.filter(available);
  const slots = FORMATIONS[formation].map((s, i) => ({ i, role: s[0] }));
  const order = [...slots].sort((a, b) => SLOT_ORDER.indexOf(a.role) - SLOT_ORDER.indexOf(b.role));
  const used = new Set(), xi = new Array(slots.length).fill(null);
  let score = 0;
  for (const s of order) {
    let best = null, bv = -1;
    for (const p of pool) {
      if (used.has(p.id)) continue;
      const v = slotScore(p, s.role, opts.rest !== false);
      if (v > bv) { bv = v; best = p; }
    }
    if (best) { used.add(best.id); xi[s.i] = best.id; score += bv; }
  }
  const subs = pickBench(pool.filter(p => !used.has(p.id)));
  return { xi, subs, score };
}

function pickBench(rest) {
  // One keeper, then best by overall with a spread of positions; 7 subs.
  const bench = [], byOvr = [...rest].sort((a, b) => b.ovr - a.ovr);
  const gk = byOvr.find(p => p.pos === 'GK');
  if (gk) bench.push(gk);
  for (const grp of [['CB', 'FB'], ['DM', 'CM', 'AM'], ['WG', 'ST']]) {
    const p = byOvr.find(x => grp.includes(x.pos) && !bench.includes(x));
    if (p) bench.push(p);
  }
  for (const p of byOvr) { if (bench.length >= 7) break; if (!bench.includes(p) && p.pos !== 'GK') bench.push(p); }
  return bench.map(p => p.id);
}

export function lineupRatings(players, xi, formation, home = false, runs = null) {
  const byId = new Map(players.map(p => [p.id, p]));
  return teamRatings(FORMATIONS[formation].map((s, i) => ({ p: byId.get(xi[i]), role: s[0], fit: byId.get(xi[i])?.fitness ?? 0, run: runs?.[i] || undefined })).filter(s => s.p), home);
}

/** Pick formation + tactics for an AI club against a given opponent rating. */
export function chooseSetup(club, players, oppRatings, home, rng) {
  const style0 = club.ai || { bias: 'balanced' };
  // Pick the shape with the best projected xG balance against this opponent (or a typical one).
  let best = null;
  const t0 = { mentality: 'Balanced', style: 'Possession', press: 'Medium', width: 'Balanced' };
  const cands = FORMATION_NAMES.map(f => { const sel = bestXI(players, f); return { f, sel, R: lineupRatings(players, sel.xi, f, false) }; });
  const typical = oppRatings || (() => { const m = cands.reduce((t, c) => t + (c.R.att + c.R.mid + c.R.def) / 3, 0) / cands.length; return { ...cands[0].R, att: m, mid: m, def: m }; })();
  for (const c of cands) {
    const v = projectXg(c.R, { ...t0, formation: c.f }, typical, t0).xg - projectXg(typical, t0, c.R, { ...t0, formation: c.f }).xg + (c.f === style0.formation ? 0.06 : 0);
    if (!best || v > best.v) best = { v, ...c };
  }
  const R = best.R, gap = oppRatings ? (R.att + R.mid + R.def) / 3 - (oppRatings.att + oppRatings.mid + oppRatings.def) / 3 : 0;
  const t = { formation: best.f, mentality: 'Balanced', style: 'Possession', press: 'Medium', width: 'Balanced' };
  if (gap > 5 || (home && gap > 3)) t.mentality = 'Attacking';
  else if (gap < -5 || (!home && gap < -3.5)) t.mentality = 'Defensive';
  if (R.atkPace >= 70 && gap < 1) t.style = 'Counter';
  else if (R.passing >= 64 && gap > -3) t.style = 'Possession';
  else if (R.atkPace >= 66) t.style = 'Direct';
  else t.style = gap < 0 ? 'Counter' : 'Possession';
  if (R.stamina >= 68 && gap > -2) t.press = 'High';
  else if (gap < -4) t.press = 'Low';
  if (R.wideCount >= 3 && R.wide >= 64) t.width = 'Wide';
  else if (R.wideCount <= 2) t.width = 'Narrow';
  // Personality and a little unpredictability.
  if (style0.bias === 'attack' && t.mentality === 'Balanced') t.mentality = 'Attacking';
  if (style0.bias === 'defend' && t.mentality === 'Balanced') t.mentality = 'Defensive';
  if (style0.bias === 'press') t.press = 'High';
  if (rng && rng.chance(0.15)) t.style = rng.pick(['Possession', 'Direct', 'Counter']);
  // Exploit: if the opponent leaves space, prefer counters when we are quick.
  return { tactics: t, xi: best.sel.xi, subs: best.sel.subs, ratings: R };
}

/** In-match policy: returns a list of actions for one side at the end of a segment. */
export function inMatchPolicy(side, opp, minute, rng, { tactics = true } = {}) {
  const acts = [];
  const diff = side.goals - opp.goals;
  if (tactics) {
    const t = { ...side.tactics };
    if (minute >= 60 && diff < 0) { t.mentality = 'Attacking'; if (minute >= 75) t.press = 'High'; if (side.tactics.style === 'Possession' && minute >= 80) t.style = 'Direct'; }
    else if (minute >= 70 && diff === 1) { t.mentality = 'Defensive'; t.press = minute >= 80 ? 'Low' : t.press; }
    else if (minute >= 55 && diff >= 2) { t.mentality = 'Balanced'; t.press = 'Low'; }
    if (JSON.stringify(t) !== JSON.stringify(side.tactics)) acts.push({ type: 'tactics', tactics: t });
  }
  // Substitutions: only when the fresh player is genuinely better right now.
  if (minute >= 55 && side.subsUsed < 5) {
    const eff = (p, role, fit) => roleRating(p, role) * familiarity(p.pos, role) * conditionMult(fit, p.morale, 0);
    const cands = side.onPitch.filter(s => s.role !== 'GK' && s.fit < 82).sort((a, b) => a.fit - b.fit);
    let made = 0;
    for (const s of cands) {
      if (side.subsUsed + made >= 5 || made >= 2) break;
      const inP = bestBench(side, s.role);
      if (!inP) continue;
      const gain = eff(inP, s.role, inP.fitness) / eff(s.p, s.role, s.fit);
      const booked = s.yellow && ['CB', 'FB', 'WB', 'DM'].includes(s.role) && minute < 80;
      if (gain > (minute >= 75 ? 0.97 : 1.0) || (booked && gain > 0.95)) {
        acts.push({ type: 'sub', outId: s.p.id, inId: inP.id, reason: booked && gain <= 1.01 ? 'booked' : 'tired', role: s.role }); made++;
        side._reserved = (side._reserved || new Set()).add(inP.id);
      }
    }
    // Chasing late: swap the weakest defensive midfielder for an attacker.
    if (diff < 0 && minute >= 70 && side.subsUsed + made < 5 && !acts.some(a => a.reason === 'chasing')) {
      const dm = side.onPitch.find(s => s.role === 'DM' && !acts.some(a => a.outId === s.p.id));
      const att = dm && bestBench(side, 'AM');
      if (att && eff(att, 'AM', att.fitness) > eff(dm.p, 'DM', dm.fit) * 0.95) acts.push({ type: 'sub', outId: dm.p.id, inId: att.id, reason: 'chasing', role: 'AM' });
    }
    side._reserved = null;
  }
  return acts;
}

export function bestBench(side, role) {
  let best = null, bv = -1;
  for (const p of side.bench) {
    if (side.usedBench.has(p.id) || side._reserved?.has(p.id) || p.injury) continue;
    const v = roleRating(p, role) * familiarity(p.pos, role) * conditionMult(p.fitness, p.morale, 0);
    if (v > bv) { bv = v; best = p; }
  }
  return best;
}

export { projectXg };

/** Both AI managers pick with knowledge of each other's likely strength. */
export function setupPair(h, hp, a, ap, rng) {
  const h0 = chooseSetup(h, hp, null, true), a0 = chooseSetup(a, ap, null, false);
  return [chooseSetup(h, hp, a0.ratings, true, rng), chooseSetup(a, ap, h0.ratings, false, rng)];
}
