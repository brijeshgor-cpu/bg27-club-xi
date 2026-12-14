// Player model: positions, position-weighted overall, positional suitability.
import { stream } from './rng.js';
export const POSITIONS = ['GK', 'CB', 'FB', 'DM', 'CM', 'AM', 'WG', 'ST'];
export const POS_LABEL = { GK: 'Goalkeeper', CB: 'Centre-back', FB: 'Full-back', WB: 'Wing-back', WM: 'Wide midfielder', DM: 'Defensive mid', CM: 'Central mid', AM: 'Attacking mid', WG: 'Winger', ST: 'Striker' };
export const POS_GROUP = { GK: 'GK', CB: 'DEF', FB: 'DEF', DM: 'MID', CM: 'MID', AM: 'MID', WG: 'ATT', ST: 'ATT' };

// Attribute weights per role: att, def, pas, pac, sta
export const ROLE_WEIGHTS = {
  CB: { att: .05, def: .60, pas: .12, pac: .15, sta: .08 },
  FB: { att: .10, def: .38, pas: .15, pac: .25, sta: .12 },
  WB: { att: .18, def: .26, pas: .16, pac: .26, sta: .14 },
  WM: { att: .22, def: .14, pas: .26, pac: .24, sta: .14 },
  DM: { att: .05, def: .42, pas: .30, pac: .08, sta: .15 },
  CM: { att: .15, def: .20, pas: .40, pac: .10, sta: .15 },
  AM: { att: .42, def: .03, pas: .35, pac: .15, sta: .05 },
  WG: { att: .32, def: .05, pas: .20, pac: .35, sta: .08 },
  ST: { att: .62, def: .02, pas: .10, pac: .20, sta: .06 },
};

// Suitability of a player of position P playing role R (row P, col R).
const FAM = {
  GK: { GK: 1 },
  CB: { CB: 1, FB: .88, DM: .88, CM: .75, WB: .76 },
  FB: { FB: 1, WB: .97, WM: .82, CB: .85, WG: .85, DM: .8, CM: .78 },
  DM: { DM: 1, CM: .94, CB: .86, FB: .78, AM: .8, WB: .76 },
  CM: { CM: 1, DM: .93, AM: .92, WG: .82, FB: .76, WB: .8, WM: .88 },
  AM: { AM: 1, CM: .92, WG: .9, ST: .88, WB: .76, WM: .88 },
  WG: { WG: 1, WM: .95, AM: .9, ST: .86, FB: .78, CM: .8, WB: .9 },
  ST: { ST: 1, AM: .86, WG: .85 },
};
export function familiarity(pos, role) {
  if (pos === role) return 1;
  if (pos === 'GK' || role === 'GK') return 0.3;
  return FAM[pos][role] ?? 0.68;
}

/** Ability of a player in a given role (attributes only, 1–99). */
export function roleRating(p, role) {
  if (role === 'GK') return p.pos === 'GK' ? p.gk : Math.min(30, p.gk);
  if (p.pos === 'GK') return 25;
  const w = ROLE_WEIGHTS[role], a = p.attr;
  return a.att * w.att + a.def * w.def + a.pas * w.pas + a.pac * w.pac + a.sta * w.sta;
}
export const overall = p => Math.round(roleRating(p, p.pos));

// Form is a rolling average of match ratings (6.0–8.0 typical). Map to −1..1.
export const formIndex = p => Math.max(-1, Math.min(1, (p.form - 6.6) / 0.8));

/** Condition multiplier used by the match engine (fitness, morale, form). */
export function conditionMult(fitness, morale, form) {
  const t = 1 - Math.min(100, fitness) / 100, fit = 1 - 0.18 * t * (0.6 + 1.5 * t); // 100 → 1.00, 72 → 0.95, 55 → 0.87: mirrors what tiredness costs on the pitch (sim.js eff)
  const mor = 1 + (morale - 60) / 100 * 0.08;                  // ±~3%
  const frm = 1 + form * 0.02;                                  // ±2%
  return fit * mor * frm;
}

// Engine 6.0: wages and values are priced on a player's rating against the world's level, not on the raw number.
// Players develop, so the average rating drifts up over a long career; without this every contract signed later
// costs more for the same standing in the game (docs/FINANCE.md section 9). career.js sets the shift each summer.
let RSHIFT = 0;
export const setRatingShift = x => { RSHIFT = Number.isFinite(x) ? x : 0; };
export const ratingShift = () => RSHIFT;
const priced = p => overall(p) - RSHIFT;
export function marketValue(p) {
  const o = priced(p);
  const ageF = p.age <= 21 ? 1.35 : p.age <= 25 ? 1.2 : p.age <= 28 ? 1 : p.age <= 31 ? 0.7 : 0.4;
  const potF = 1 + Math.max(0, p.potential - (o + RSHIFT)) / 40;
  return Math.round(Math.pow(1.21, o - 50) * 14000 * ageF * potF / 10000) * 10000 + 25000;
}
export const weeklyWage = p => Math.round(Math.pow(1.14, priced(p) - 50) * 1250 / 100) * 100 + 400;

// Formations: slots with role and pitch coords (x across 0..1, y from own goal 0..1).
export const FORMATIONS = {
  '4-3-3': [['GK', .5, .05], ['FB', .12, .26], ['CB', .37, .2], ['CB', .63, .2], ['FB', .88, .26], ['CM', .3, .46], ['DM', .5, .4], ['CM', .7, .46], ['WG', .15, .72], ['ST', .5, .8], ['WG', .85, .72]],
  '4-4-2': [['GK', .5, .05], ['FB', .12, .26], ['CB', .37, .2], ['CB', .63, .2], ['FB', .88, .26], ['WM', .12, .52], ['CM', .38, .46], ['CM', .62, .46], ['WM', .88, .52], ['ST', .38, .8], ['ST', .62, .8]],
  '4-2-3-1': [['GK', .5, .05], ['FB', .12, .26], ['CB', .37, .2], ['CB', .63, .2], ['FB', .88, .26], ['DM', .38, .38], ['DM', .62, .38], ['WG', .15, .62], ['AM', .5, .6], ['WG', .85, .62], ['ST', .5, .82]],
  '3-5-2': [['GK', .5, .05], ['CB', .25, .2], ['CB', .5, .18], ['CB', .75, .2], ['WB', .08, .5], ['CM', .33, .44], ['DM', .5, .36], ['CM', .67, .44], ['WB', .92, .5], ['ST', .38, .8], ['ST', .62, .8]],
  '5-3-2': [['GK', .5, .05], ['FB', .08, .3], ['CB', .28, .2], ['CB', .5, .18], ['CB', .72, .2], ['FB', .92, .3], ['CM', .3, .46], ['DM', .5, .4], ['CM', .7, .46], ['ST', .38, .78], ['ST', .62, .78]],
  '4-5-1': [['GK', .5, .05], ['FB', .12, .26], ['CB', .37, .2], ['CB', .63, .2], ['FB', .88, .26], ['WM', .12, .55], ['CM', .32, .46], ['DM', .5, .4], ['CM', .68, .46], ['WM', .88, .55], ['ST', .5, .8]],
};
export const FORMATION_NAMES = Object.keys(FORMATIONS);
export const slotRoles = f => FORMATIONS[f].map(s => s[0]);

// ---------- custom formation ----------
// Players can be moved only inside their area. The role follows from where they stand.
export const CUSTOM = 'Custom';
export const ZONE_OF = { GK: 'gk', CB: 'def', FB: 'def', WB: 'mid', DM: 'mid', CM: 'mid', WM: 'mid', AM: 'mid', WG: 'att', ST: 'att' };
export const ZONES = { gk: [0.05, 0.05], def: [0.12, 0.32], mid: [0.33, 0.62], att: [0.63, 0.86] };
export function roleAt(zone, x, y) {
  const wide = x < 0.22 || x > 0.78;
  if (zone === 'gk') return 'GK';
  if (zone === 'def') return wide ? 'FB' : 'CB';
  if (zone === 'mid') return wide ? (y < 0.52 ? 'WB' : 'WM') : y < 0.41 ? 'DM' : y < 0.53 ? 'CM' : 'AM';
  return x < 0.3 || x > 0.7 ? 'WG' : 'ST';
}
/** Clamp a dragged position into its area; returns [role, x, y]. */
export function placeIn(zone, x, y) {
  if (zone === 'gk') return ['GK', 0.5, 0.05];
  const [lo, hi] = ZONES[zone], cx = Math.max(0.06, Math.min(0.94, x)), cy = Math.max(lo, Math.min(hi, y));
  return [roleAt(zone, cx, cy), +cx.toFixed(3), +cy.toFixed(3)];
}
/** Name a shape the usual way: back line, then midfield lines, then the front. */
export function shapeName(slots) {
  const t = [0, 0, 0, 0, 0];
  for (const [r, , y] of slots) {
    if (r === 'GK') continue;
    t[r === 'CB' || r === 'FB' ? 0 : r === 'DM' ? 1 : r === 'CM' || r === 'WM' || r === 'WB' ? 2 : r === 'AM' ? 3 : r === 'WG' ? (y < 0.68 ? 3 : 4) : 4]++;
  }
  let parts = (t[1] <= 1 && t[3] === 0 ? [t[0], t[1] + t[2], t[4]] : t).filter(v => v > 0);
  // Never more than four numbers: merge the thinnest pair of neighbouring midfield lines.
  while (parts.length > 4) {
    let bi = 1; for (let i = 1; i < parts.length - 2; i++) if (parts[i] + parts[i + 1] < parts[bi] + parts[bi + 1]) bi = i;
    parts = [...parts.slice(0, bi), parts[bi] + parts[bi + 1], ...parts.slice(bi + 2)];
  }
  return parts.join('-');
}
/** Register (or clear) the custom shape so every FORMATIONS lookup sees it. */
export function setCustomFormation(slots) { if (slots && slots.length === 11) FORMATIONS[CUSTOM] = slots.map(s => [...s]); else delete FORMATIONS[CUSTOM]; }
export const formationLabel = (f, slots = FORMATIONS[f]) => (f === CUSTOM && slots ? `Custom ${shapeName(slots)}` : f);

/**
 * Internal attributes the match engine reads for specific actions; never shown as numbers. Each is built from the
 * visible attributes plus a persistent personal offset, so a player's identity (a target man, a tidy dribbler, a
 * nervous finisher) survives development: as his visible attributes grow, these grow with them.
 *   fin finishing · dri dribbling and close control · hea heading and aerial timing · str strength
 *   com composure under pressure · ant anticipation and positioning (reading the game) · wor work rate
 * The offsets come from a stream seeded by the player's id, so they are the same every time without being stored.
 */
export const EX_KEYS = ['fin', 'dri', 'hea', 'str', 'com', 'ant', 'wor'];
// Typical offset by position (the spread of each one is in EX_SD).
const EX_POS = {
  GK: { fin: -20, dri: -20, hea: -10, str: 0, com: 0, ant: 0, wor: -5 },
  CB: { fin: -8, dri: -10, hea: 9, str: 8, com: 0, ant: 3, wor: 0 },
  FB: { fin: -8, dri: 0, hea: -5, str: -2, com: -1, ant: 0, wor: 3 },
  DM: { fin: -6, dri: -4, hea: 2, str: 4, com: 2, ant: 4, wor: 3 },
  CM: { fin: -2, dri: 0, hea: -4, str: 0, com: 2, ant: 2, wor: 2 },
  AM: { fin: 0, dri: 5, hea: -10, str: -6, com: 3, ant: 1, wor: -2 },
  WG: { fin: -3, dri: 7, hea: -12, str: -8, com: 0, ant: 0, wor: 0 },
  ST: { fin: 3, dri: 0, hea: 4, str: 3, com: 1, ant: 1, wor: -2 },
};
const EX_SD = { fin: 7, dri: 7, hea: 11, str: 9, com: 8, ant: 6, wor: 9 };
const exCache = new Map();
function exOffsets(p) {
  const k = `${p.id}|${p.pos}`; let o = exCache.get(k);
  if (!o) {
    const r = stream('ex', p.id), pos = EX_POS[p.pos] || EX_POS.CM; o = {};
    for (const x of EX_KEYS) o[x] = pos[x] + r.normal(0, EX_SD[x]);
    o.hea += 0.35 * (o.str - pos.str); // strong players tend to be good in the air
    if (exCache.size > 20000) exCache.clear();
    exCache.set(k, o);
  }
  return o;
}
const cl99 = v => Math.max(5, Math.min(97, v));
/** A player's internal attributes now (from his current visible attributes). */
export function exAttr(p) {
  const a = p.attr || { att: 40, def: 40, pas: 40, pac: 40, sta: 40 }, o0 = exOffsets(p), b = p.exb; // exb: what training has added (development.js)
  const o = b ? Object.fromEntries(Object.keys(o0).map(k => [k, o0[k] + (b[k] || 0)])) : o0;
  return {
    fin: cl99(a.att + o.fin), dri: cl99(0.6 * a.att + 0.4 * a.pac + o.dri), hea: cl99(0.5 * a.att + 0.5 * a.def + o.hea),
    str: cl99(0.5 * a.def + 0.5 * a.sta + o.str), com: cl99((p.pos === 'GK' ? 0.6 * (p.gk || 60) + 0.4 * a.pas : 0.4 * a.pas + 0.3 * a.att + 0.3 * a.def) + o.com),
    ant: cl99(0.5 * a.def + 0.25 * a.pas + 0.25 * a.att + o.ant), wor: cl99(a.sta + o.wor),
  };
}

// ---------- personality traits (Phase 4b) ----------
// Persistent match traits. Most change how a player plays or how reliable he is, not how good he is, so each has a
// cost or only shows in some situations. Fixed per player (derived from his id, so old saves get them too) unless
// `p.traits` is set explicitly. About four players in ten have one, one in twelve has two.
export const TRAITS = {
  consistent: { label: 'Consistent', desc: 'Rarely has an off day, rarely a great one.' },
  erratic: { label: 'Erratic', desc: 'Brilliant one week, anonymous the next.' },
  clutch: { label: 'Big-moment player', desc: 'Sharper decisions late in close games.' },
  flair: { label: 'Flair', desc: 'Takes players on and tries the unexpected: more magic, more lost balls.' },
  hothead: { label: 'Hot-headed', desc: 'Dives in: more fouls and cards.' },
  fragile: { label: 'Injury-prone', desc: 'Picks up knocks more often.' },
  tireless: { label: 'Tireless', desc: 'Tires more slowly.' },
  leader: { label: 'Leader', desc: 'Steadies the side after a setback.' },
};
const TRAIT_KEYS = Object.keys(TRAITS);
const EXCLUSIVE = { consistent: 'erratic', erratic: 'consistent' };
const traitCache = new Map();
/** A player's traits (array of keys). */
export function traitsOf(p) {
  if (!p) return [];
  if (Array.isArray(p.traits)) return p.traits;
  let t = traitCache.get(p.id);
  if (t) return t;
  const r = stream('trait', p.id); t = [];
  const n = r.chance(0.42) ? (r.chance(0.2) ? 2 : 1) : 0;
  while (t.length < n) {
    const k = r.pick(p.pos === 'GK' ? ['consistent', 'erratic', 'leader', 'fragile', 'clutch'] : TRAIT_KEYS);
    if (!t.includes(k) && !t.includes(EXCLUSIVE[k])) t.push(k);
  }
  traitCache.set(p.id, t);
  return t;
}
export const hasTrait = (p, k) => traitsOf(p).includes(k);
