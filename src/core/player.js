// Player model: positions, position-weighted overall, positional suitability.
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
  const fit = 0.6 + 0.4 * Math.min(100, fitness) / 100;        // 100 → 1.00, 70 → 0.88
  const mor = 1 + (morale - 60) / 100 * 0.08;                  // ±~3%
  const frm = 1 + form * 0.02;                                  // ±2%
  return fit * mor * frm;
}

export function marketValue(p) {
  const o = overall(p);
  const ageF = p.age <= 21 ? 1.35 : p.age <= 25 ? 1.2 : p.age <= 28 ? 1 : p.age <= 31 ? 0.7 : 0.4;
  const potF = 1 + Math.max(0, p.potential - o) / 40;
  return Math.round(Math.pow(1.21, o - 50) * 14000 * ageF * potF / 10000) * 10000 + 25000;
}
export const weeklyWage = p => Math.round(Math.pow(1.14, overall(p) - 50) * 1250 / 100) * 100 + 400;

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
